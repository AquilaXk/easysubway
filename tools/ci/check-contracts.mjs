#!/usr/bin/env node
import { isMainModule } from "../lib/is-main-module.mjs";
import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { basename, dirname, join, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { validateSourceGovernancePolicy } from "../datapack/source-governance-policy.mjs";
import { validateDocumentationInventoryAuditScope as validateDocumentationInventoryAuditInventory } from "../repo/audit-documentation-inventory.mjs";
import { validateSchema } from "./lib/json-schema-lite.mjs";
import {
  validateCleanCheckoutReproducibilityAuditReportSchema,
  validateCleanCheckoutReproducibilityAuditScope,
  validateCleanCheckoutReproducibilityAuditScopeSchema,
  validateCleanCheckoutReproducibilityOwnerContractSchema,
  validateCleanCheckoutReproducibilityOwnerReceiptSchema,
  validateDocumentationInventoryAuditReportSchema,
  validateExternalTerminalLocatorAuditReportSchema,
  validateExternalTerminalLocatorAuditScope,
  validatePlanDocExecutionAuditReportSchema,
  validatePlanDocExecutionAuditScope,
  validatePostGoBoundaryAuditReportSchema,
  validatePostGoBoundaryAuditScope,
  validatePublicSensitivityAuditReportSchema,
  validatePublicSensitivityAuditScope,
  validatePublicSensitivityOwnerReceiptSchema,
  validateReferenceAuditReportSchema,
  validateReferenceAuditScope,
} from "./lib/documentation-audit-contracts.mjs";
import {
  validateRepositoryContractionInventory,
  validateRepositorySplitIssueAmendments,
  validateRepositorySplitIssueLedger,
} from "./lib/repository-split-contracts.mjs";
import {
  loadProductClaimInput,
  readProductClaimReadme,
  validateProductClaimCatalog,
} from "./lib/product-claim-contracts.mjs";
import {
  architectureDecisionSchemaSnapshots,
  loadArchitectureDecisionAtRef,
  validateArchitectureDecision,
  validateArchitectureDecisionChain,
  validateArchitectureDecisionSchema,
  validateArchitectureDecisionTransition,
  validateArchitectureDecisionWorkspaceTransition,
} from "./lib/architecture-decision-contracts.mjs";
import {
  resolveActiveDocumentationFragments,
  validateDocumentationFragment,
  validateDocumentationSystemCatalog,
  validateDocumentationSystemCatalogSemantics,
} from "./lib/documentation-system-contracts.mjs";
import {
  validateDatapackIndex,
  validateDatapackManifest,
  validateSourceInventory,
} from "./lib/datapack-inventory-contracts.mjs";
import {
  validateBoundaries,
  validateBoundariesPayload,
  validateCompatibilityMatrix,
  validateCompatibilityMatrixPayload,
  validateEnvScopeMap,
  validateGateIndex,
  validateOpenApiFixtures,
} from "./lib/workspace-surface-contracts.mjs";

const DEFAULT_WORKSPACE_PATH = "contracts/workspaces/hub.json";
const DOCUMENTATION_GIT_ENV = Object.freeze({
  GIT_NO_REPLACE_OBJECTS: "1",
  GIT_GRAFT_FILE: "/dev/null",
  GIT_NO_LAZY_FETCH: "1",
  GIT_TERMINAL_PROMPT: "0",
  GIT_LITERAL_PATHSPECS: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_ATTR_NOSYSTEM: "1",
});
const DOCUMENTATION_GIT_UNSET = Object.freeze(["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG_COUNT", "GIT_CONFIG_PARAMETERS", "GIT_NAMESPACE", "GIT_SHALLOW_FILE", "GIT_QUARANTINE_PATH", "GIT_CEILING_DIRECTORIES", "GIT_GLOB_PATHSPECS", "GIT_NOGLOB_PATHSPECS", "GIT_ICASE_PATHSPECS"]);
// 실측·보안 예산 상한: Git 명령 출력 버퍼 64 MiB
const DOCUMENTATION_GIT_MAX_BUFFER = 64 * 1024 * 1024;

function documentationGit(root, args, encoding = "buffer") {
  const env = { ...process.env, ...DOCUMENTATION_GIT_ENV };
  for (const key of DOCUMENTATION_GIT_UNSET) delete env[key];
  return execFileSync("/usr/bin/git", ["-C", root, ...args], {
    encoding,
    env,
    maxBuffer: DOCUMENTATION_GIT_MAX_BUFFER,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export function loadJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function loadWorkspace(workspacePath = DEFAULT_WORKSPACE_PATH) {
  const absoluteWorkspacePath = resolve(workspacePath);
  if (!existsSync(absoluteWorkspacePath)) throw new Error(`${workspacePath}: workspace 누락`);
  let workspace;
  try {
    workspace = loadJson(absoluteWorkspacePath);
  } catch {
    throw new Error(`${workspacePath}: 유효한 JSON이 필요하다`);
  }
  if (workspace == null || typeof workspace !== "object" || Array.isArray(workspace)) {
    throw new Error(`${workspacePath}: 객체가 필요하다`);
  }
  const required = ["contracts", "gateDirectories", "datapackIndex", "sourceInventory", "governancePolicy", "freshnessPolicy", "architectureDecision", "documentationSystemCatalog", "productClaimCatalog"];
  for (const field of required) {
    if (!Object.hasOwn(workspace, field)) throw new Error(`${workspacePath}: ${field} 필수`);
  }
  if (workspace.gateDirectories == null || typeof workspace.gateDirectories !== "object" || Array.isArray(workspace.gateDirectories)) {
    throw new Error(`${workspacePath}: gateDirectories 객체가 필요하다`);
  }
  for (const ownerComponent of ["hub", "mobile"]) {
    if (typeof workspace.gateDirectories[ownerComponent] !== "string" || workspace.gateDirectories[ownerComponent].trim() === "") {
      throw new Error(`${workspacePath}: gateDirectories.${ownerComponent} 필수`);
    }
  }
  for (const field of ["contracts", "datapackIndex", "sourceInventory", "governancePolicy", "freshnessPolicy", "architectureDecision", "documentationSystemCatalog", "productClaimCatalog"]) {
    if (typeof workspace[field] !== "string" || workspace[field].trim() === "") {
      throw new Error(`${workspacePath}: ${field}은 비어 있지 않은 경로가 필요하다`);
    }
  }
  const workspaceDirectory = dirname(absoluteWorkspacePath);
  const resolveWorkspacePath = (value) => relative(process.cwd(), resolve(workspaceDirectory, value)) || ".";
  return {
    contracts: resolveWorkspacePath(workspace.contracts),
    gateDirectories: Object.fromEntries(Object.entries(workspace.gateDirectories).map(
      ([ownerComponent, directory]) => [ownerComponent, resolveWorkspacePath(directory)],
    )),
    datapackIndex: resolveWorkspacePath(workspace.datapackIndex),
    sourceInventory: resolveWorkspacePath(workspace.sourceInventory),
    governancePolicy: resolveWorkspacePath(workspace.governancePolicy),
    freshnessPolicy: resolveWorkspacePath(workspace.freshnessPolicy),
    architectureDecision: resolveWorkspacePath(workspace.architectureDecision),
    documentationSystemCatalog: resolveWorkspacePath(workspace.documentationSystemCatalog),
    productClaimCatalog: resolveWorkspacePath(workspace.productClaimCatalog),
    referenceAuditScope: workspace.referenceAuditScope == null ? null : resolveWorkspacePath(workspace.referenceAuditScope),
    referenceAuditReportSchema: workspace.referenceAuditReportSchema == null ? null : resolveWorkspacePath(workspace.referenceAuditReportSchema),
    publicSensitivityAuditScope: workspace.publicSensitivityAuditScope == null ? null : resolveWorkspacePath(workspace.publicSensitivityAuditScope),
    publicSensitivityOwnerReceiptSchema: workspace.publicSensitivityOwnerReceiptSchema == null ? null : resolveWorkspacePath(workspace.publicSensitivityOwnerReceiptSchema),
    publicSensitivityAuditReportSchema: workspace.publicSensitivityAuditReportSchema == null ? null : resolveWorkspacePath(workspace.publicSensitivityAuditReportSchema),
    planDocExecutionAuditScope: workspace.planDocExecutionAuditScope == null ? null : resolveWorkspacePath(workspace.planDocExecutionAuditScope),
    planDocExecutionAuditReportSchema: workspace.planDocExecutionAuditReportSchema == null ? null : resolveWorkspacePath(workspace.planDocExecutionAuditReportSchema),
    externalTerminalLocatorAuditScope: workspace.externalTerminalLocatorAuditScope == null ? null : resolveWorkspacePath(workspace.externalTerminalLocatorAuditScope),
    externalTerminalLocatorAuditReportSchema: workspace.externalTerminalLocatorAuditReportSchema == null ? null : resolveWorkspacePath(workspace.externalTerminalLocatorAuditReportSchema),
    postGoBoundaryAuditScope: workspace.postGoBoundaryAuditScope == null ? null : resolveWorkspacePath(workspace.postGoBoundaryAuditScope),
    postGoBoundaryAuditReportSchema: workspace.postGoBoundaryAuditReportSchema == null ? null : resolveWorkspacePath(workspace.postGoBoundaryAuditReportSchema),
    cleanCheckoutReproducibilityAuditScope: workspace.cleanCheckoutReproducibilityAuditScope == null ? null : resolveWorkspacePath(workspace.cleanCheckoutReproducibilityAuditScope),
    cleanCheckoutReproducibilityOwnerContractSchema: workspace.cleanCheckoutReproducibilityOwnerContractSchema == null ? null : resolveWorkspacePath(workspace.cleanCheckoutReproducibilityOwnerContractSchema),
    cleanCheckoutReproducibilityOwnerReceiptSchema: workspace.cleanCheckoutReproducibilityOwnerReceiptSchema == null ? null : resolveWorkspacePath(workspace.cleanCheckoutReproducibilityOwnerReceiptSchema),
    cleanCheckoutReproducibilityAuditReportSchema: workspace.cleanCheckoutReproducibilityAuditReportSchema == null ? null : resolveWorkspacePath(workspace.cleanCheckoutReproducibilityAuditReportSchema),
    documentationInventoryAuditScope: workspace.documentationInventoryAuditScope == null ? null : resolveWorkspacePath(workspace.documentationInventoryAuditScope),
    documentationInventoryAuditReportSchema: workspace.documentationInventoryAuditReportSchema == null ? null : resolveWorkspacePath(workspace.documentationInventoryAuditReportSchema),
  };
}

export function collectContractErrors(
  workspacePath = DEFAULT_WORKSPACE_PATH,
  {
    previousArchitectureDecision = null,
    documentationFragmentWorkspacePath = null,
    documentationFragmentResolution = "REQUIRED",
  } = {},
) {
  const errors = [];
  if (!["REQUIRED", "LOCAL_CONTRACTS_ONLY"].includes(documentationFragmentResolution)) {
    errors.push("documentation fragment transport: resolution mode가 유효하지 않다");
    return errors;
  }
  if (documentationFragmentResolution === "LOCAL_CONTRACTS_ONLY"
      && documentationFragmentWorkspacePath != null) {
    errors.push("documentation fragment transport: local contracts mode는 workspace를 사용할 수 없다");
    return errors;
  }
  let workspace;
  try {
    workspace = loadWorkspace(workspacePath);
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
    return errors;
  }
  const contract = (path) => join(workspace.contracts, path);
  const repositoryRoot = dirname(workspace.contracts);
  validateJson(contract("datapack/datapack-index.schema.json"), workspace.datapackIndex, errors);
  validateJson(
    contract("datapack/source-inventory.schema.json"),
    workspace.sourceInventory,
    errors,
  );
  validateJson(
    contract("datapack/source-governance-policy.schema.json"),
    workspace.governancePolicy,
    errors,
  );
  validateJson(
    contract("datapack/canonical-number-contract.schema.json"),
    contract("datapack/canonical-number-contract.json"),
    errors,
  );
  validateJson(
    contract("datapack/pack-app-schema-parity-allowlist.schema.json"),
    contract("datapack/pack-app-schema-parity-allowlist.json"),
    errors,
  );
  const architectureDecisionValid = validateJson(
    contract("documentation/architecture-decision.schema.json"),
    workspace.architectureDecision,
    errors,
  );
  const documentationSystemCatalogSchema = contract("documentation/documentation-system-catalog.schema.json");
  if (validateJson(documentationSystemCatalogSchema, workspace.documentationSystemCatalog, errors)) {
    const catalog = loadJson(workspace.documentationSystemCatalog);
    validateDocumentationSystemCatalogSemantics(catalog, errors, workspace.documentationSystemCatalog, false);
    if (documentationFragmentResolution === "REQUIRED") {
      resolveActiveDocumentationFragments(catalog, documentationFragmentWorkspacePath, errors, {
        fragmentSchema: contract("documentation/documentation-fragment.schema.json"),
        resourceSchema: contract("documentation/documentation-resource.schema.json"),
      }, documentationGit);
    }
  }
  const productClaimCatalogSchema = contract("documentation/product-claim-catalog.schema.json");
  if (validateJson(productClaimCatalogSchema, workspace.productClaimCatalog, errors)) {
    const releaseDecision = loadProductClaimInput(join(workspace.gateDirectories.hub, "production-datapack-scope.json"), "production-datapack-scope", errors);
    const forbiddenClaims = loadProductClaimInput(join(workspace.gateDirectories.hub, "forbidden-release-claims.json"), "forbidden-release-claims", errors);
    if (releaseDecision != null && forbiddenClaims != null) {
      validateProductClaimCatalog(loadJson(workspace.productClaimCatalog), loadJson(productClaimCatalogSchema), errors, {
        releaseDecision,
        forbiddenClaims,
        publicCopy: {
          en: readProductClaimReadme(join(repositoryRoot, "README.md"), "README.md", errors),
          ko: readProductClaimReadme(join(repositoryRoot, "README.ko.md"), "README.ko.md", errors),
        },
      });
    }
  }
  if (workspace.referenceAuditScope != null || workspace.referenceAuditReportSchema != null) {
    if (workspace.referenceAuditScope == null || workspace.referenceAuditReportSchema == null) {
      errors.push("reference audit workspace entries는 함께 필요하다");
    } else {
      const referenceAuditScopeValid = validateJson(contract("documentation/reference-audit-scope.schema.json"), workspace.referenceAuditScope, errors);
      if (referenceAuditScopeValid) validateReferenceAuditScope(loadJson(workspace.referenceAuditScope), errors, workspace.referenceAuditScope);
      if (!existsSync(workspace.referenceAuditReportSchema)) errors.push(`${workspace.referenceAuditReportSchema} 누락`);
      else {
        try { validateReferenceAuditReportSchema(loadJson(workspace.referenceAuditReportSchema), errors, workspace.referenceAuditReportSchema); }
        catch { errors.push(`${workspace.referenceAuditReportSchema}: 유효한 JSON이 필요하다`); }
      }
    }
  }
  const publicSensitivityEntries = [workspace.publicSensitivityAuditScope, workspace.publicSensitivityOwnerReceiptSchema, workspace.publicSensitivityAuditReportSchema];
  if (publicSensitivityEntries.some((entry) => entry != null)) {
    if (publicSensitivityEntries.some((entry) => entry == null)) {
      errors.push("public sensitivity workspace entries는 함께 필요하다");
    } else {
      const scopeValid = validateJson(contract("documentation/public-sensitivity-audit-scope.schema.json"), workspace.publicSensitivityAuditScope, errors);
      if (scopeValid) validatePublicSensitivityAuditScope(loadJson(workspace.publicSensitivityAuditScope), errors, workspace.publicSensitivityAuditScope);
      for (const [label, path] of [["owner receipt", workspace.publicSensitivityOwnerReceiptSchema], ["report", workspace.publicSensitivityAuditReportSchema]]) {
        if (!existsSync(path)) errors.push(`${path} 누락`);
        else {
          try {
            const schema = loadJson(path);
            if (label === "owner receipt") validatePublicSensitivityOwnerReceiptSchema(schema, errors, path);
            else validatePublicSensitivityAuditReportSchema(schema, errors, path);
          } catch { errors.push(`${path}: 유효한 JSON이 필요하다`); }
        }
      }
    }
  }
  const planDocAuditEntries = [workspace.planDocExecutionAuditScope, workspace.planDocExecutionAuditReportSchema];
  if (planDocAuditEntries.some((entry) => entry != null)) {
    if (planDocAuditEntries.some((entry) => entry == null)) errors.push("plan-doc execution audit workspace entries는 함께 필요하다");
    else {
      const scopeValid = validateJson(contract("documentation/plan-doc-execution-audit-scope.schema.json"), workspace.planDocExecutionAuditScope, errors);
      if (scopeValid) validatePlanDocExecutionAuditScope(loadJson(workspace.planDocExecutionAuditScope), errors, workspace.planDocExecutionAuditScope);
      if (!existsSync(workspace.planDocExecutionAuditReportSchema)) errors.push(`${workspace.planDocExecutionAuditReportSchema} 누락`);
      else { try { validatePlanDocExecutionAuditReportSchema(loadJson(workspace.planDocExecutionAuditReportSchema), errors, workspace.planDocExecutionAuditReportSchema); } catch { errors.push(`${workspace.planDocExecutionAuditReportSchema}: 유효한 JSON이 필요하다`); } }
    }
  }
  const postGoEntries = [workspace.postGoBoundaryAuditScope, workspace.postGoBoundaryAuditReportSchema];
  if (postGoEntries.some((entry) => entry != null)) {
    if (postGoEntries.some((entry) => entry == null)) errors.push("post-GO boundary audit workspace entries는 함께 필요하다");
    else {
      const scopeValid = validateJson(contract("documentation/post-go-boundary-audit-scope.schema.json"), workspace.postGoBoundaryAuditScope, errors);
      if (scopeValid) validatePostGoBoundaryAuditScope(loadJson(workspace.postGoBoundaryAuditScope), errors, workspace.postGoBoundaryAuditScope);
      if (!existsSync(workspace.postGoBoundaryAuditReportSchema)) errors.push(`${workspace.postGoBoundaryAuditReportSchema} 누락`);
      else { try { validatePostGoBoundaryAuditReportSchema(loadJson(workspace.postGoBoundaryAuditReportSchema), errors, workspace.postGoBoundaryAuditReportSchema); } catch { errors.push(`${workspace.postGoBoundaryAuditReportSchema}: 유효한 JSON이 필요하다`); } }
    }
  }
  const externalTerminalEntries = [workspace.externalTerminalLocatorAuditScope, workspace.externalTerminalLocatorAuditReportSchema];
  if (externalTerminalEntries.some((entry) => entry != null)) {
    if (externalTerminalEntries.some((entry) => entry == null)) errors.push("external terminal locator audit workspace entries는 함께 필요하다");
    else {
      const scopeValid = validateJson(contract("documentation/external-terminal-locator-audit-scope.schema.json"), workspace.externalTerminalLocatorAuditScope, errors);
      if (scopeValid) validateExternalTerminalLocatorAuditScope(loadJson(workspace.externalTerminalLocatorAuditScope), errors, workspace.externalTerminalLocatorAuditScope);
      if (!existsSync(workspace.externalTerminalLocatorAuditReportSchema)) errors.push(`${workspace.externalTerminalLocatorAuditReportSchema} 누락`);
      else { try { validateExternalTerminalLocatorAuditReportSchema(loadJson(workspace.externalTerminalLocatorAuditReportSchema), errors, workspace.externalTerminalLocatorAuditReportSchema); } catch { errors.push(`${workspace.externalTerminalLocatorAuditReportSchema}: 유효한 JSON이 필요하다`); } }
    }
  }
  const reproducibilityEntries = [workspace.cleanCheckoutReproducibilityAuditScope, workspace.cleanCheckoutReproducibilityOwnerContractSchema, workspace.cleanCheckoutReproducibilityOwnerReceiptSchema, workspace.cleanCheckoutReproducibilityAuditReportSchema];
  if (reproducibilityEntries.some((entry) => entry != null)) {
    if (reproducibilityEntries.some((entry) => entry == null)) errors.push("clean checkout reproducibility audit workspace entries는 함께 필요하다");
    else {
      const reproducibilityScopeSchemaPath = contract("documentation/clean-checkout-reproducibility-audit-scope.schema.json");
      const scopeValid = validateJson(reproducibilityScopeSchemaPath, workspace.cleanCheckoutReproducibilityAuditScope, errors);
      if (!existsSync(reproducibilityScopeSchemaPath)) errors.push(`${reproducibilityScopeSchemaPath} 누락`);
      else {
        try { validateCleanCheckoutReproducibilityAuditScopeSchema(loadJson(reproducibilityScopeSchemaPath), errors, reproducibilityScopeSchemaPath); }
        catch { errors.push(`${reproducibilityScopeSchemaPath}: 유효한 JSON이 필요하다`); }
      }
      if (scopeValid) validateCleanCheckoutReproducibilityAuditScope(loadJson(workspace.cleanCheckoutReproducibilityAuditScope), errors, workspace.cleanCheckoutReproducibilityAuditScope);
      for (const [kind, path] of [["owner contract", workspace.cleanCheckoutReproducibilityOwnerContractSchema], ["owner receipt", workspace.cleanCheckoutReproducibilityOwnerReceiptSchema], ["report", workspace.cleanCheckoutReproducibilityAuditReportSchema]]) {
        if (!existsSync(path)) errors.push(`${path} 누락`);
        else {
          try {
            const schema = loadJson(path);
            if (kind === "owner contract") validateCleanCheckoutReproducibilityOwnerContractSchema(schema, errors, path);
            else if (kind === "owner receipt") validateCleanCheckoutReproducibilityOwnerReceiptSchema(schema, errors, path);
            else validateCleanCheckoutReproducibilityAuditReportSchema(schema, errors, path);
          } catch { errors.push(`${path}: 유효한 JSON이 필요하다`); }
        }
      }
    }
  }
  const documentationInventoryAuditEntries = [workspace.documentationInventoryAuditScope, workspace.documentationInventoryAuditReportSchema];
  if (documentationInventoryAuditEntries.some((entry) => entry != null)) {
    if (documentationInventoryAuditEntries.some((entry) => entry == null)) errors.push("documentation inventory audit workspace entries는 함께 필요하다");
    else {
      const scopeValid = validateJson(contract("documentation/documentation-inventory-audit-scope.schema.json"), workspace.documentationInventoryAuditScope, errors);
      if (scopeValid) errors.push(...validateDocumentationInventoryAuditInventory(loadJson(workspace.documentationInventoryAuditScope)).map((error) => `${workspace.documentationInventoryAuditScope}: ${error}`));
      if (!existsSync(workspace.documentationInventoryAuditReportSchema)) errors.push(`${workspace.documentationInventoryAuditReportSchema} 누락`);
      else { try { validateDocumentationInventoryAuditReportSchema(loadJson(workspace.documentationInventoryAuditReportSchema), errors, workspace.documentationInventoryAuditReportSchema); } catch { errors.push(`${workspace.documentationInventoryAuditReportSchema}: 유효한 JSON이 필요하다`); } }
    }
  }
  let currentArchitectureDecisions = [];
  const currentArchitectureDecisionCandidates = new Map();
  if (architectureDecisionValid) {
    const currentArchitectureDecision = loadJson(workspace.architectureDecision);
    if (currentArchitectureDecision.id !== "ADR-HUB-0001") {
      errors.push(`${workspace.architectureDecision}: workspace architectureDecision은 ADR-HUB-0001 root여야 한다`);
    } else {
      currentArchitectureDecisions = validateArchitectureDecisionChain(
        contract("documentation/architecture-decision.schema.json"),
        workspace.architectureDecision,
        currentArchitectureDecision,
        errors,
        currentArchitectureDecisionCandidates,
        validateJson,
      );
    }
  }
  if (previousArchitectureDecision != null && currentArchitectureDecisions.length > 0) {
    const previousArchitectureDecisions = Array.isArray(previousArchitectureDecision)
      ? previousArchitectureDecision : [previousArchitectureDecision];
    const previousById = new Map();
    for (const previous of previousArchitectureDecisions) {
      const candidates = previousById.get(previous.id) ?? [];
      candidates.push(previous);
      previousById.set(previous.id, candidates);
    }
    const previousChainIds = new Set();
    let previousMember = previousById.get("ADR-HUB-0001")?.[0];
    while (previousMember != null && !previousChainIds.has(previousMember.id)) {
      previousChainIds.add(previousMember.id);
      if (previousMember.status !== "superseded") break;
      const successors = previousById.get(previousMember.supersededBy) ?? [];
      if (successors.length !== 1) break;
      [previousMember] = successors;
    }
    const currentById = new Map(currentArchitectureDecisions.map((member) => [member.adr.id, member]));
    for (const [previousId, previousCandidates] of previousById) {
      if (previousCandidates.length !== 1) {
        errors.push(`${workspace.architectureDecision}: base ADR ${previousId} 중복`);
        continue;
      }
      const [previous] = previousCandidates;
      const currentCandidates = currentArchitectureDecisionCandidates.get(previousId) ?? [];
      if (currentCandidates.length > 1) {
        errors.push(`${workspace.architectureDecision}: current ADR ${previousId} 중복`);
        continue;
      }
      const current = currentById.get(previousId) ?? (currentCandidates.length === 1
        ? { path: currentCandidates[0][0], adr: currentCandidates[0][1] } : null);
      if (current == null) {
        if (previousChainIds.has(previousId)) {
          errors.push(`${workspace.architectureDecision}: base ADR ${previousId}가 current chain에서 삭제되었다`);
        } else {
          errors.push(`${workspace.architectureDecision}: base ADR ${previousId}가 current catalog에서 삭제되었다`);
        }
        continue;
      }
      const transitionErrors = validateArchitectureDecisionTransition(previous, current.adr);
      errors.push(...transitionErrors
        .map((error) => `${current.path}: ${error}`));
      const previousDecisionSchema = architectureDecisionSchemaSnapshots.get(previous);
      const finalizingProposal = previous.status === "proposed"
        && ["accepted", "rejected", "withdrawn"].includes(current.adr.status);
      if (transitionErrors.length === 0 && previousDecisionSchema !== undefined
        && (previous.status !== "proposed" || finalizingProposal)) {
        let currentDecisionSchema;
        try {
          currentDecisionSchema = loadJson(resolve(dirname(current.path), current.adr.decisionSchema));
        } catch {
          currentDecisionSchema = undefined;
        }
        if (currentDecisionSchema !== undefined
          && !isDeepStrictEqual(previousDecisionSchema, currentDecisionSchema)) {
          errors.push(finalizingProposal
            ? `${current.path}: proposed ADR의 종결 전환은 decision schema도 status-only여야 한다`
            : `${current.path}: accepted/terminal ADR decision schema는 in-place 변경할 수 없고 새 ADR로 supersede해야 한다`);
        }
      }
      if (transitionErrors.length === 0
        && previous.status === "accepted" && current.adr.status === "superseded") {
        const successors = currentArchitectureDecisionCandidates.get(current.adr.supersededBy) ?? [];
        if (successors.length === 0) {
          errors.push(`${current.path}: successor ADR 누락`);
        } else if (successors.length > 1) {
          errors.push(`${current.path}: successor ADR 중복`);
        } else if (!successors[0][2]) {
          errors.push(`${successors[0][0]}: successor ADR는 schema와 semantic 검증을 통과해야 한다`);
        } else if (successors[0][1].status !== "accepted") {
          errors.push(`${current.path}: accepted ADR의 direct successor는 accepted 상태여야 한다`);
        } else if (!successors[0][1].supersedes.includes(current.adr.id)) {
          errors.push(`${successors[0][0]}: supersedes reciprocal link가 필요하다`);
        }
      }
    }
  }
  validateJson(contract("datapack/catalog-raw-sql-tables.schema.json"), contract("datapack/catalog-raw-sql-tables.json"), errors);
  const repositorySplitIssuesPath = join(repositoryRoot, "release/migrations/repository-split-issues.json");
  const repositorySplitIssueLedgerValid = validateJson(
    contract("repository-split-issues.schema.json"),
    repositorySplitIssuesPath,
    errors,
  );
  if (repositorySplitIssueLedgerValid) {
    errors.push(...validateRepositorySplitIssueLedger(loadJson(repositorySplitIssuesPath)).map(
      (error) => `${repositorySplitIssuesPath}: ${error}`,
    ));
  }
  const repositoryContractionInventoryPath = join(repositoryRoot, "release/migrations/repository-contraction-inventory.json");
  const repositoryContractionInventoryValid = validateJson(
    contract("repository-contraction-inventory.schema.json"),
    repositoryContractionInventoryPath,
    errors,
  );
  if (repositoryContractionInventoryValid) {
    errors.push(...validateRepositoryContractionInventory(loadJson(repositoryContractionInventoryPath), repositoryRoot).map(
      (error) => `${repositoryContractionInventoryPath}: ${error}`,
    ));
  }
  const amendmentsPath = join(repositoryRoot, "release/migrations/repository-split-issues-amendments.json");
  const amendmentsValid = validateJson(
    contract("repository-split-issue-amendments.schema.json"),
    amendmentsPath,
    errors,
  );
  if (repositorySplitIssueLedgerValid && amendmentsValid) {
    errors.push(...validateRepositorySplitIssueAmendments(
      loadJson(amendmentsPath),
      loadJson(repositorySplitIssuesPath),
    ).map((error) => `${amendmentsPath}: ${error}`));
  }
  if (!existsSync(workspace.freshnessPolicy)) errors.push(`${workspace.freshnessPolicy} 누락`);
  if ([workspace.sourceInventory, workspace.governancePolicy, workspace.freshnessPolicy].every(existsSync)) {
    validateSourceGovernanceContracts({
      inventory: loadJson(workspace.sourceInventory),
      governancePolicy: loadJson(workspace.governancePolicy),
      freshnessPolicy: loadJson(workspace.freshnessPolicy),
      governancePolicyBytes: readFileSync(workspace.governancePolicy),
    }, errors);
  }
  validateBoundaries(errors, contract("boundaries.json"));
  validateOpenApiFixtures(errors, workspace.contracts);
  validateCompatibilityMatrix(errors, contract("datapack/compatibility-matrix.json"), workspace.datapackIndex);
  validateGateIndex(errors, contract("release/gate-index.json"), workspace.gateDirectories);
  validateEnvScopeMap(errors, join(workspace.contracts, "env/env-scope-map.json"), join(repositoryRoot, ".env.example"));
  return errors;
}

export {
  loadArchitectureDecisionAtRef,
  validateArchitectureDecision,
  validateArchitectureDecisionTransition,
  validateArchitectureDecisionWorkspaceTransition,
  validateBoundariesPayload,
  validateCleanCheckoutReproducibilityAuditReportSchema,
  validateCleanCheckoutReproducibilityAuditScope,
  validateCleanCheckoutReproducibilityAuditScopeSchema,
  validateCleanCheckoutReproducibilityOwnerContractSchema,
  validateCleanCheckoutReproducibilityOwnerReceiptSchema,
  validateCompatibilityMatrixPayload,
  validateDatapackIndex,
  validateDatapackManifest,
  validateDocumentationFragment,
  validateDocumentationInventoryAuditReportSchema,
  validateDocumentationSystemCatalog,
  validateEnvScopeMap,
  validateExternalTerminalLocatorAuditReportSchema,
  validateExternalTerminalLocatorAuditScope,
  validateGateIndex,
  validatePlanDocExecutionAuditReportSchema,
  validatePlanDocExecutionAuditScope,
  validatePostGoBoundaryAuditReportSchema,
  validatePostGoBoundaryAuditScope,
  validateProductClaimCatalog,
  validatePublicSensitivityAuditReportSchema,
  validatePublicSensitivityAuditScope,
  validatePublicSensitivityOwnerReceiptSchema,
  validateReferenceAuditReportSchema,
  validateReferenceAuditScope,
  validateRepositoryContractionInventory,
  validateRepositorySplitIssueAmendments,
  validateRepositorySplitIssueLedger,
  validateSourceInventory,
};

export function validateSourceGovernanceContracts(
  { governancePolicy, inventory, freshnessPolicy, governancePolicyBytes = undefined },
  errors,
) {
  try {
    validateSourceGovernancePolicy({
      policy: governancePolicy,
      inventory,
      freshnessPolicy,
      policyBytes: governancePolicyBytes,
      enforceLineage: governancePolicyBytes !== undefined || governancePolicy?.registrationLineage !== undefined,
    });
  } catch (error) {
    errors.push(`source-governance: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function validateJson(schemaPath, valuePath, errors) {
  let missing = false;
  if (!existsSync(schemaPath)) {
    errors.push(`${schemaPath} 누락`);
    missing = true;
  }
  if (!existsSync(valuePath)) {
    errors.push(`${valuePath} 누락`);
    missing = true;
  }
  if (missing) return false;
  let schema;
  let value;
  try {
    schema = loadJson(schemaPath);
  } catch {
    errors.push(`${schemaPath}: 유효한 JSON이 필요하다`);
    return false;
  }
  try {
    value = loadJson(valuePath);
  } catch {
    errors.push(`${valuePath}: 유효한 JSON이 필요하다`);
    return false;
  }
  const result = validateSchema(schema, value);
  errors.push(...result.errors.map((error) => `${valuePath}: ${error}`));
  let semanticErrors = [];
  let referencedSchemaValid = true;
  switch (basename(schemaPath)) {
    case "architecture-decision.schema.json":
      referencedSchemaValid = validateArchitectureDecisionSchema(value, valuePath, errors);
      if (result.errors.length === 0 && referencedSchemaValid) {
        semanticErrors = validateArchitectureDecision(value);
        errors.push(...semanticErrors.map((error) => `${valuePath}: ${error}`));
      }
      break;
    case "datapack-manifest.schema.json":
      validateDatapackManifest(value, valuePath, errors);
      break;
    case "datapack-index.schema.json":
      validateDatapackIndex(value, valuePath, errors);
      break;
    case "source-inventory.schema.json":
      validateSourceInventory(value, valuePath, errors);
      break;
    default:
      break;
  }
  return result.errors.length === 0 && referencedSchemaValid && semanticErrors.length === 0;
}

if (isMainModule(import.meta.url)) {
  const args = process.argv.slice(2);
  const isValue = (value) => typeof value === "string" && value.trim() !== "" && !value.startsWith("--");
  const hasWorkspace = args[0] === "--workspace" && isValue(args[1]);
  const hasBaseRef = args[2] === "--base-ref" && isValue(args[3])
    && (args.length === 4 || (args.length === 6
      && args[4] === "--documentation-fragment-workspace" && isValue(args[5])));
  const isCurrentOnly = args[2] === "--current-only"
    && (args.length === 3 || (args.length === 5
      && args[3] === "--documentation-fragment-workspace" && isValue(args[4]))
      || (args.length === 4 && args[3] === "--local-contracts-only"));
  const validArgs = hasWorkspace && (hasBaseRef || isCurrentOnly);
  if (!validArgs) {
    console.error("사용법: node tools/ci/check-contracts.mjs --workspace <workspace.json> ((--base-ref <40-hex-sha>|--current-only) [--documentation-fragment-workspace <local-json>]|--current-only --local-contracts-only)");
    process.exit(1);
  }
  const fragmentWorkspaceIndex = args.indexOf("--documentation-fragment-workspace");
  const localContractsOnly = args.length === 4 && args[3] === "--local-contracts-only";
  let previousArchitectureDecision = null;
  try {
    if (hasBaseRef) previousArchitectureDecision = loadArchitectureDecisionAtRef(args[1], args[3]);
  } catch (error) {
    console.error(`- ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  const errors = collectContractErrors(args[1], {
    previousArchitectureDecision,
    documentationFragmentWorkspacePath: fragmentWorkspaceIndex === -1 ? null : args[fragmentWorkspaceIndex + 1],
    documentationFragmentResolution: localContractsOnly ? "LOCAL_CONTRACTS_ONLY" : "REQUIRED",
  });
  if (errors.length) {
    console.error(errors.map((error) => `- ${error}`).join("\n")); // NOSONAR
    process.exit(1);
  }
}
