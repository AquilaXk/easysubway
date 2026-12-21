import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

import { collectContractErrors, loadJson } from "../check-contracts.mjs";

export const DOCUMENTATION_FRAGMENT_SCHEMA_URI =
  "https://raw.githubusercontent.com/AquilaXk/easysubway/32ce139789b97ce1f0c9bb059966cfc19f497480/contracts/documentation/documentation-fragment.schema.json";

const FIXTURE_GIT_UNSET = ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG_COUNT", "GIT_CONFIG_PARAMETERS", "GIT_NAMESPACE", "GIT_SHALLOW_FILE", "GIT_QUARANTINE_PATH", "GIT_CEILING_DIRECTORIES", "GIT_GLOB_PATHSPECS", "GIT_NOGLOB_PATHSPECS", "GIT_ICASE_PATHSPECS"];

export function fixtureGit(args, options = {}) {
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  for (const key of FIXTURE_GIT_UNSET) delete env[key];
  const command = args[0] === "init" ? ["init", "--template=", ...args.slice(1)] : args;
  return execFileSync("/usr/bin/git", ["-c", "commit.gpgSign=false", "-c", "core.hooksPath=/dev/null", ...command], {
    ...options,
    env,
  });
}

export function initializeHubInventoryFixtureRepository(directory) {
  fixtureGit(["init"], { cwd: directory, stdio: "ignore" });
  fixtureGit(["config", "user.email", "test@example.com"], { cwd: directory, stdio: "ignore" });
  fixtureGit(["config", "user.name", "Test"], { cwd: directory, stdio: "ignore" });
  fixtureGit(["remote", "add", "origin", "https://github.com/AquilaXk/easysubway.git"], {
    cwd: directory,
    stdio: "ignore",
  });
  fixtureGit(["add", "README.md"], { cwd: directory, stdio: "ignore" });
  fixtureGit(["commit", "-m", "inventory base"], { cwd: directory, stdio: "ignore" });
  const inventoryBaseHead = fixtureGit(["rev-parse", "HEAD"], {
    cwd: directory,
    encoding: "utf8",
  }).trim();
  const inventoryPath = join(directory, "release/migrations/repository-contraction-inventory.json");
  const inventory = loadJson(inventoryPath);
  inventory.inventoryBaseHead = inventoryBaseHead;
  writeFileSync(inventoryPath, JSON.stringify(inventory));
  return inventoryBaseHead;
}

export function createExternalWorkspace() {
  const directory = mkdtempSync(join(tmpdir(), "gate-ownership-workspace-"));
  mkdirSync(join(directory, "inputs"), { recursive: true });
  const copy = (source, target) => cpSync(source, join(directory, target), { recursive: true });
  copy("apps/mobile/assets/datapacks/index.json", "inputs/datapack-index.json");
  copy("tools/datapack/source-inventory.json", "inputs/source-inventory.json");
  copy("tools/datapack/source-governance-policy.json", "inputs/governance-policy.json");
  copy("release/product-gates/datapack-freshness-sla.json", "inputs/freshness-policy.json");
  copy("release/product-gates", "gates/hub");
  copy("apps/mobile/release", "gates/mobile");
  mkdirSync(join(directory, "release/migrations"), { recursive: true });
  copy("release/migrations/repository-split-issues.json", "release/migrations/repository-split-issues.json");
  copy("release/migrations/repository-split-issues-amendments.json", "release/migrations/repository-split-issues-amendments.json");
  copy("release/migrations/repository-contraction-inventory.json", "release/migrations/repository-contraction-inventory.json");
  const workspacePath = join(directory, "hub.json");
  writeFileSync(workspacePath, JSON.stringify({
    contracts: relative(directory, resolve("contracts")),
    gateDirectories: { hub: "gates/hub", mobile: "gates/mobile" },
    datapackIndex: "inputs/datapack-index.json",
    sourceInventory: "inputs/source-inventory.json",
    governancePolicy: "inputs/governance-policy.json",
    freshnessPolicy: "inputs/freshness-policy.json",
    architectureDecision: "inputs/architecture-decision.json",
    documentationSystemCatalog: "inputs/documentation-system-catalog.json",
    productClaimCatalog: "inputs/product-claim-catalog.json",
  }));
  copy("contracts/documentation/ADR-HUB-0001.json", "inputs/architecture-decision.json");
  copy("contracts/documentation/ADR-HUB-0001-decision.schema.json", "inputs/ADR-HUB-0001-decision.schema.json");
  copy("contracts/documentation/documentation-system-catalog.json", "inputs/documentation-system-catalog.json");
  const fixtureCatalogPath = join(directory, "inputs/documentation-system-catalog.json");
  const fixtureCatalog = loadJson(fixtureCatalogPath);
  for (const entry of fixtureCatalog.repositories) {
    entry.status = "PROPOSED";
    entry.fragment = null;
  }
  writeFileSync(fixtureCatalogPath, JSON.stringify(fixtureCatalog));
  copy("contracts/documentation/product-claim-catalog.json", "inputs/product-claim-catalog.json");
  return { directory, workspacePath };
}

export function bindRootDecisionSchema(directory, adr) {
  const schemaName = `${adr.id}-decision.schema.json`;
  adr.decisionSchema = `./${schemaName}`;
  cpSync("contracts/documentation/ADR-HUB-0001-decision.schema.json", join(directory, schemaName));
}

export function documentationCatalogRecord(repository, innerSha, blobSha, path = "docs/resource.txt") {
  const resource = `${repository}:${path}`;
  const canonicalIdentity = `git:${innerSha}:${path}:${blobSha}`;
  return {
    resource, resourceClass: "CANONICAL_RESOURCE", documentationFamily: "ARCHITECTURE",
    kindCandidate: "DOCUMENTATION_RESOURCE", sourceSurface: "TRACKED", canonicalIdentity,
    status: "ACTIVE", ownerRepository: repository, ownerIssue: null,
    currentConsumers: ["consumer:documentation"], releaseReachability: "NONE",
    publicSurfaceReachability: [], assertionState: "REQUIRED_FINAL_PRODUCTION_BEHAVIOR",
    sensitivity: "INTERNAL", duplicateGroup: null, disposition: "RETAIN_CANONICAL",
    deletePrerequisite: [], supersedes: [], supersededBy: null, invalidatedBy: null,
    invalidationReason: null, invalidationEvidence: [], mutationPolicy: "CURRENT_STATE_WITH_CHANGE",
    reviewPolicyId: "EVENT_ONLY", reviewTrigger: ["event:change"],
    lastVerifiedAt: "2026-08-05T00:00:00.000Z", lastVerifiedIdentity: canonicalIdentity,
    verificationMethod: "contract-test", verificationEvidence: ["evidence:fixture"],
    nextReviewAtOrSemanticExpiry: null, implementationPlan: "PLAN-DOC", workloadClass: null,
    orchestrationProfile: null, stateClass: null, configurationDelivery: null,
    healthContract: null, availabilityContract: null, securityContract: null, releaseContract: null,
    portabilityOwner: null, portabilityEvidence: [], portabilityGap: [],
  };
}

export function createDocumentationCatalogWorkspace({ activeIndexes = null, digestAlgorithm = "sha1" } = {}) {
  const { directory, workspacePath } = createExternalWorkspace();
  const catalogPath = join(directory, "inputs/documentation-system-catalog.json");
  const catalog = loadJson(catalogPath);
  const active = activeIndexes ?? catalog.repositories.map((_, index) => index);
  const repositories = [];
  try {
    for (const [index, entry] of catalog.repositories.entries()) {
      if (!active.includes(index)) {
        entry.status = "PROPOSED";
        entry.fragment = null;
        continue;
      }
      const root = join(directory, `repository-${index}`);
      mkdirSync(join(root, "docs"), { recursive: true });
      for (const args of [["init"], ["config", "user.email", "test@example.com"], ["config", "user.name", "Test"]]) {
        fixtureGit(args, { cwd: root, stdio: "ignore" });
      }
      writeFileSync(join(root, "docs/resource.txt"), `resource-${index}\n`);
      fixtureGit(["add", "."], { cwd: root, stdio: "ignore" });
      fixtureGit(["commit", "-m", "inner"], { cwd: root, stdio: "ignore" });
      const innerSha = fixtureGit(["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
      const resourceBlob = fixtureGit(["rev-parse", "HEAD:docs/resource.txt"], { cwd: root, encoding: "utf8" }).trim();
      const resourceDigest = createHash("sha256").update(readFileSync(join(root, "docs/resource.txt"))).digest("hex");
      const useSha256 = digestAlgorithm === "sha256" || index > 0;
      const resourceIdentity = useSha256 ? resourceDigest : resourceBlob;
      const fragment = {
        $schema: DOCUMENTATION_FRAGMENT_SCHEMA_URI, schemaVersion: 1,
        repository: entry.repository, sourceSha: innerSha, status: "ACTIVE",
        lastVerifiedAt: "2026-08-05T00:00:00.000Z", verificationEvidence: ["evidence:fixture"],
        resources: [documentationCatalogRecord(entry.repository, innerSha, resourceIdentity)],
      };
      writeFileSync(join(root, "docs/fragment.json"), JSON.stringify(fragment));
      fixtureGit(["add", "."], { cwd: root, stdio: "ignore" });
      fixtureGit(["commit", "-m", "outer"], { cwd: root, stdio: "ignore" });
      const outerSha = fixtureGit(["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
      const fragmentBlob = fixtureGit(["rev-parse", "HEAD:docs/fragment.json"], { cwd: root, encoding: "utf8" }).trim();
      entry.status = "ACTIVE";
      entry.fragment = {
        gitSha: outerSha, path: "docs/fragment.json", blobSha: useSha256
          ? createHash("sha256").update(readFileSync(join(root, "docs/fragment.json"))).digest("hex")
          : fragmentBlob,
        lastVerifiedAt: fragment.lastVerifiedAt, verificationEvidence: fragment.verificationEvidence,
      };
      repositories.push({ repository: entry.repository, root: realpathSync(root) });
    }
    writeFileSync(catalogPath, JSON.stringify(catalog));
    const fragmentWorkspacePath = join(directory, "documentation-fragment-workspace.json");
    writeFileSync(fragmentWorkspacePath, JSON.stringify({ schemaVersion: 1, repositories }));
    return { directory, workspacePath, fragmentWorkspacePath, catalogPath, repositories };
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}

export function createSingleDocumentationCatalogWorkspace() {
  return createDocumentationCatalogWorkspace({ activeIndexes: [0] });
}

export function documentationCatalogErrors(fixture) {
  return collectContractErrors(fixture.workspacePath, {
    documentationFragmentWorkspacePath: fixture.fragmentWorkspacePath,
  });
}

export function assertDocumentationCatalogFailure(fixture, expected) {
  const errors = documentationCatalogErrors(fixture);
  assert.ok(errors.some((error) => error.includes(expected)), errors.join("\n"));
  for (const { root } of fixture.repositories) assert.ok(errors.every((error) => !error.includes(root)), errors.join("\n"));
}

export function updateDocumentationCatalogWorkspace(fixture, mutate) {
  const workspace = loadJson(fixture.fragmentWorkspacePath);
  mutate(workspace);
  writeFileSync(fixture.fragmentWorkspacePath, JSON.stringify(workspace));
}

export function commitDocumentationCatalogFragment(fixture, index, value, mutateCatalog = () => {}) {
  const root = fixture.repositories[index].root;
  writeFileSync(join(root, "docs/fragment.json"), value);
  fixtureGit(["add", "."], { cwd: root, stdio: "ignore" });
  fixtureGit(["commit", "-m", "mutate fragment"], { cwd: root, stdio: "ignore" });
  const catalog = loadJson(fixture.catalogPath);
  const fragment = catalog.repositories[index].fragment;
  fragment.gitSha = fixtureGit(["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  fragment.blobSha = fixtureGit(["rev-parse", "HEAD:docs/fragment.json"], { cwd: root, encoding: "utf8" }).trim();
  mutateCatalog(catalog.repositories[index]);
  writeFileSync(fixture.catalogPath, JSON.stringify(catalog));
}

export function rebindDocumentationCatalogFragment(fixture, index, path, blobSha) {
  const root = fixture.repositories[index].root;
  const catalog = loadJson(fixture.catalogPath);
  catalog.repositories[index].fragment = {
    ...catalog.repositories[index].fragment,
    gitSha: fixtureGit(["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
    path,
    blobSha,
  };
  writeFileSync(fixture.catalogPath, JSON.stringify(catalog));
}

export function rewriteDocumentationFragmentInnerCommit(fragment, innerSha, resourcePath = "docs/resource.txt", blobSha = null) {
  const record = fragment.resources[0];
  const identity = blobSha ?? record.canonicalIdentity.split(":").at(-1);
  record.resource = `${fragment.repository}:${resourcePath}`;
  record.canonicalIdentity = `git:${innerSha}:${resourcePath}:${identity}`;
  record.lastVerifiedIdentity = record.canonicalIdentity;
  fragment.sourceSha = innerSha;
}

export function documentationExternalRecord(record, resource) {
  const output = structuredClone(record);
  output.resource = resource;
  output.sourceSurface = "EXTERNAL";
  output.canonicalIdentity = `sha256:${"a".repeat(64)}`;
  output.lastVerifiedIdentity = output.canonicalIdentity;
  return output;
}

export function commitDocumentationCatalogResources(fixture, index, mutate) {
  const root = fixture.repositories[index].root;
  const fragment = loadJson(join(root, "docs/fragment.json"));
  mutate(fragment.resources);
  commitDocumentationCatalogFragment(fixture, index, JSON.stringify(fragment));
}
