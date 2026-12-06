import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, win32 } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import {
  DOCUMENTATION_REPOSITORIES,
  validateDocumentationRecord,
  validateDocumentationRelations,
} from "../documentation-inventory.mjs";
import { validateSchema } from "./json-schema-lite.mjs";

// 실측·보안 예산 상한: Git blob 읽기 및 문서 fragment 크기·배열 상한 (check-contracts.mjs 기존 계약 그대로 유지)
export const DOCUMENTATION_GIT_MAX_BUFFER = 64 * 1024 * 1024;
const DOCUMENTATION_FRAGMENT_MAX_BYTES = 1024 * 1024;
const DOCUMENTATION_MAX_ARRAY_ITEMS = 256;
const DOCUMENTATION_MAX_RESOURCES = 256;
const DOCUMENTATION_ZERO_SHA = "0".repeat(40);

function loadJsonFile(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

export function validateDocumentationSystemCatalog(catalog, schema, errors, { requireActiveResolution = true } = {}) {
  const result = validateSchema(schema, catalog);
  errors.push(...result.errors.map((error) => `documentation-system-catalog: ${error}`));
  if (result.ok) validateDocumentationSystemCatalogSemantics(catalog, errors, "documentation-system-catalog", requireActiveResolution);
}

export function validateDocumentationSystemCatalogSemantics(catalog, errors, label, requireActiveResolution = true) {
  const expected = [...DOCUMENTATION_REPOSITORIES].sort(codepointCompare);
  const actual = catalog.repositories.map(({ repository }) => repository);
  if (!isDeepStrictEqual(actual, expected)) errors.push(`${label}: repositories는 정렬된 정본 저장소와 정확히 일치해야 한다`);
  for (const entry of catalog.repositories) {
    if (entry.status === "PROPOSED" && entry.fragment !== null) {
      errors.push(`${label}: ${entry.repository} PROPOSED fragment는 null이어야 한다`);
    }
    if (entry.status === "ACTIVE" && entry.fragment === null) {
      errors.push(`${label}: ${entry.repository} ACTIVE fragment가 필요하다`);
      continue;
    }
    if (entry.status === "ACTIVE" && requireActiveResolution) {
      errors.push(`${label}: ${entry.repository} ACTIVE fragment resolution contract가 필요하다`);
    }
    if (entry.fragment !== null) {
      if (!safeDocumentationPath(entry.fragment.path)) errors.push(`${label}: ${entry.repository} fragment path가 안전하지 않다`);
      if (!isCanonicalUtc(entry.fragment.lastVerifiedAt)) errors.push(`${label}: ${entry.repository} fragment lastVerifiedAt은 canonical UTC여야 한다`);
      validateDocumentationEvidence(entry.fragment.verificationEvidence, `${label}: ${entry.repository} fragment verificationEvidence`, errors);
    }
  }
}

function documentationTransportError(errors, message) {
  errors.push(`documentation fragment transport: ${message}`);
}

function loadDocumentationFragmentWorkspace(path, activeRepositories, errors) {
  if (path == null) {
    documentationTransportError(errors, "ACTIVE fragment workspace가 필요하다");
    return null;
  }
  let workspace;
  try { workspace = loadJsonFile(path); } catch {
    documentationTransportError(errors, "유효한 local workspace JSON이 필요하다");
    return null;
  }
  if (workspace == null || typeof workspace !== "object" || Array.isArray(workspace)
      || workspace.schemaVersion !== 1 || !Array.isArray(workspace.repositories)
      || Object.keys(workspace).length !== 2) {
    documentationTransportError(errors, "local workspace shape가 유효하지 않다");
    return null;
  }
  const mappings = new Map();
  for (const item of workspace.repositories) {
    if (item == null || typeof item !== "object" || Array.isArray(item)
        || Object.keys(item).length !== 2 || typeof item.repository !== "string"
        || typeof item.root !== "string" || !isAbsolute(item.root) || mappings.has(item.repository)) {
      documentationTransportError(errors, "local workspace mapping이 유효하지 않다");
      return null;
    }
    mappings.set(item.repository, item.root);
  }
  const actual = [...mappings.keys()];
  if (!isDeepStrictEqual(actual, activeRepositories)) {
    documentationTransportError(errors, "local workspace mapping이 ACTIVE repository 집합과 일치하지 않는다");
    return null;
  }
  return mappings;
}

function validateDocumentationGitRoot(root, runGit) {
  try {
    if (lstatSync(root).isSymbolicLink() || realpathSync(root) !== root) return false;
    if (runGit(root, ["rev-parse", "--show-toplevel"], "utf8").trim() !== root) return false;
    return runGit(root, ["rev-parse", "--show-object-format=storage"], "utf8").trim() === "sha1";
  } catch { return false; }
}

function resolveDocumentationBlob(
  root, commit, path, runGit,
  { readBytes = true, maxBytes = DOCUMENTATION_GIT_MAX_BUFFER } = {},
) {
  if (!/^[0-9a-f]{40}$/.test(commit) || !safeDocumentationPath(path)) return null;
  try {
    const effectiveCommit = commit === DOCUMENTATION_ZERO_SHA ? "HEAD" : commit;
    if (runGit(root, ["cat-file", "-t", effectiveCommit], "utf8").trim() !== "commit") return null;
    const raw = runGit(root, ["ls-tree", "-z", effectiveCommit, "--", path]);
    const entries = raw.toString("utf8").split("\0").filter(Boolean);
    if (entries.length !== 1) return null;
    const match = /^(\d+) (\w+) ([0-9a-f]{40})\t(.+)$/.exec(entries[0]);
    if (match == null || match[1] === "120000" || match[2] !== "blob" || match[4] !== path) return null;
    const size = runGit(root, ["cat-file", "-s", match[3]], "utf8").trim();
    if (!/^\d+$/.test(size)) return null;
    const byteLength = BigInt(size);
    if (byteLength > BigInt(maxBytes)) return { oid: match[3], byteLength, tooLarge: true };
    return {
      oid: match[3], byteLength,
      bytes: readBytes ? runGit(root, ["cat-file", "blob", match[3]]) : null,
    };
  } catch { return null; }
}

function hasOversizedDocumentationArray(value) {
  const pending = [value];
  while (pending.length > 0) {
    const current = pending.pop();
    if (Array.isArray(current)) {
      if (current.length > DOCUMENTATION_MAX_ARRAY_ITEMS) return true;
      for (const item of current) pending.push(item);
    } else if (current != null && typeof current === "object") {
      for (const item of Object.values(current)) pending.push(item);
    }
  }
  return false;
}

export function resolveActiveDocumentationFragments(catalog, workspacePath, errors, schemaPaths, runGit) {
  const active = catalog.repositories.filter(({ status }) => status === "ACTIVE");
  if (active.length === 0) return;
  const repositories = active.map(({ repository }) => repository).sort(codepointCompare);
  const roots = loadDocumentationFragmentWorkspace(workspacePath, repositories, errors);
  if (roots == null) return;
  let fragmentSchema;
  let resourceSchema;
  try {
    fragmentSchema = loadJsonFile(schemaPaths.fragmentSchema);
    resourceSchema = loadJsonFile(schemaPaths.resourceSchema);
  } catch {
    documentationTransportError(errors, "fragment schema를 읽을 수 없다");
    return;
  }
  const resolvedFragments = [];
  let failed = false;
  let resourceCount = 0;
  for (const entry of active) {
    if (entry.fragment == null) { failed = true; continue; }
    const root = roots.get(entry.repository);
    if (!validateDocumentationGitRoot(root, runGit)) {
      documentationTransportError(errors, `${entry.repository} Git root가 유효하지 않다`);
      failed = true;
      continue;
    }
    const fragmentBlob = resolveDocumentationBlob(root, entry.fragment.gitSha, entry.fragment.path, runGit, {
      maxBytes: DOCUMENTATION_FRAGMENT_MAX_BYTES,
    });
    if (fragmentBlob?.tooLarge) {
      documentationTransportError(errors, `${entry.repository} fragment blob은 1 MiB 이하여야 한다`);
      failed = true;
      continue;
    }
    if (fragmentBlob == null) {
      documentationTransportError(errors, `${entry.repository} fragment blob을 확인할 수 없다`);
      failed = true;
      continue;
    }
    const expectedBlob = entry.fragment.blobSha.length === 40
      ? fragmentBlob.oid : createHash("sha256").update(fragmentBlob.bytes).digest("hex");
    if (expectedBlob !== entry.fragment.blobSha) {
      documentationTransportError(errors, `${entry.repository} fragment blob identity가 일치하지 않는다`);
      failed = true;
      continue;
    }
    let fragment;
    try { fragment = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(fragmentBlob.bytes)); } catch {
      documentationTransportError(errors, `${entry.repository} fragment JSON이 유효하지 않다`);
      failed = true;
      continue;
    }
    if (Array.isArray(fragment?.resources) && fragment.resources.length > DOCUMENTATION_MAX_ARRAY_ITEMS) {
      documentationTransportError(errors, `${entry.repository} fragment resources는 256개 이하여야 한다`);
      failed = true;
      continue;
    }
    if (hasOversizedDocumentationArray(fragment)) {
      documentationTransportError(errors, `${entry.repository} fragment 배열은 256개 항목 이하여야 한다`);
      failed = true;
      continue;
    }
    const fragmentErrors = [];
    try {
      validateDocumentationFragment(
        fragment,
        fragmentSchema, resourceSchema,
        fragmentErrors,
      );
    } catch {
      documentationTransportError(errors, "fragment schema가 유효하지 않다");
      return;
    }
    if (fragmentErrors.length > 0) {
      failed = true;
      for (const error of fragmentErrors) errors.push(`documentation fragment transport: ${entry.repository}: ${error}`);
      continue;
    }
    resourceCount += fragment.resources.length;
    if (resourceCount > DOCUMENTATION_MAX_RESOURCES) {
      documentationTransportError(errors, `${entry.repository} resources는 전체 256개 이하여야 한다`);
      failed = true;
      continue;
    }
    resolvedFragments.push({ entry, root, fragment });
  }
  if (failed) return;
  const records = [];
  let trackedDigestBytes = 0n;
  for (const { entry, root, fragment } of resolvedFragments) {
    const fragmentErrors = [];
    if (fragment.repository !== entry.repository || fragment.status !== "ACTIVE"
        || fragment.lastVerifiedAt !== entry.fragment.lastVerifiedAt
        || !isDeepStrictEqual(fragment.verificationEvidence, entry.fragment.verificationEvidence)) {
      fragmentErrors.push("catalog fragment header 불일치");
    }
    try {
      const sourceCommit = fragment.sourceSha === DOCUMENTATION_ZERO_SHA ? "HEAD" : fragment.sourceSha;
      const targetCommit = entry.fragment.gitSha === DOCUMENTATION_ZERO_SHA ? "HEAD" : entry.fragment.gitSha;
      if (runGit(root, ["cat-file", "-t", sourceCommit], "utf8").trim() !== "commit") {
        fragmentErrors.push("inner commit relation 불일치");
      } else {
        runGit(root, ["merge-base", "--is-ancestor", sourceCommit, targetCommit]);
      }
    } catch { fragmentErrors.push("inner commit relation 불일치"); }
    const trackedRecords = fragment.resources.filter(({ sourceSurface }) => sourceSurface === "TRACKED");
    for (const record of trackedRecords) {
      const identity = /^git:([0-9a-f]{40}):([^:]+):([0-9a-f]{40}|[0-9a-f]{64})$/.exec(record.canonicalIdentity);
      const sourceBlob = identity != null && identity[1] === fragment.sourceSha
        ? resolveDocumentationBlob(root, fragment.sourceSha, identity[2], runGit, { readBytes: false }) : null;
      const currentBlob = identity != null
        ? resolveDocumentationBlob(root, entry.fragment.gitSha, identity[2], runGit, { readBytes: false }) : null;
      if (sourceBlob?.tooLarge || currentBlob?.tooLarge) {
        fragmentErrors.push("TRACKED resource blob은 64 MiB 이하여야 한다");
        continue;
      }
      let sourceActual = sourceBlob?.oid ?? null;
      if (sourceBlob != null && identity[3].length === 64) {
        if (trackedDigestBytes + sourceBlob.byteLength > BigInt(DOCUMENTATION_GIT_MAX_BUFFER)) {
          fragmentErrors.push("TRACKED resource SHA-256 payload 합계는 64 MiB 이하여야 한다");
          break;
        }
        trackedDigestBytes += sourceBlob.byteLength;
        try { sourceActual = createHash("sha256").update(runGit(root, ["cat-file", "blob", sourceBlob.oid])).digest("hex"); }
        catch { sourceActual = null; }
      }
      if (sourceActual !== identity?.[3]) {
        fragmentErrors.push("TRACKED resource source blob identity가 일치하지 않는다");
        continue;
      }
      let currentActual = currentBlob?.oid ?? null;
      if (currentBlob != null && identity[3].length === 64) {
        if (currentBlob.oid === sourceBlob?.oid) currentActual = sourceActual;
        else if (trackedDigestBytes + currentBlob.byteLength > BigInt(DOCUMENTATION_GIT_MAX_BUFFER)) {
          fragmentErrors.push("TRACKED resource SHA-256 payload 합계는 64 MiB 이하여야 한다");
          break;
        } else {
          trackedDigestBytes += currentBlob.byteLength;
          try { currentActual = createHash("sha256").update(runGit(root, ["cat-file", "blob", currentBlob.oid])).digest("hex"); }
          catch { currentActual = null; }
        }
      }
      if (currentActual !== identity?.[3]) fragmentErrors.push("TRACKED resource current blob identity가 일치하지 않는다");
    }
    if (fragmentErrors.length > 0) {
      failed = true;
      for (const error of fragmentErrors) errors.push(`documentation fragment transport: ${entry.repository}: ${error}`);
    } else records.push(...fragment.resources);
  }
  if (failed) return;
  try { validateDocumentationRelations(records); } catch {
    documentationTransportError(errors, "ACTIVE fragment relation이 유효하지 않다");
  }
}

export function validateDocumentationFragment(fragment, fragmentSchema, resourceSchema, errors) {
  const result = validateSchema(fragmentSchema, fragment);
  errors.push(...result.errors.map((error) => `documentation-fragment: ${error}`));
  if (!result.ok) return;
  if (fragment.status === "ACTIVE") {
    if (fragment.verificationEvidence.length === 0) {
      errors.push("documentation-fragment: ACTIVE verificationEvidence가 필요하다");
    }
    if (fragment.lastVerifiedAt === null) {
      errors.push("documentation-fragment: ACTIVE lastVerifiedAt이 필요하다");
    }
  }
  validateDocumentationEvidence(fragment.verificationEvidence, "documentation-fragment: verificationEvidence", errors);
  if (fragment.lastVerifiedAt !== null && !isCanonicalUtc(fragment.lastVerifiedAt)) {
    errors.push("documentation-fragment: lastVerifiedAt은 canonical UTC여야 한다");
  }
  const resourceIds = fragment.resources.map(({ resource }) => resource);
  if (resourceIds.some((resource) => typeof resource !== "string")
      || !isDeepStrictEqual(resourceIds, [...new Set(resourceIds)].sort(codepointCompare))) {
    errors.push("documentation-fragment: resources는 resource ID 기준 sorted-unique여야 한다");
  }
  const validRecords = [];
  for (const record of fragment.resources) {
    const resourceResult = validateSchema(resourceSchema, record);
    errors.push(...resourceResult.errors.map((error) => `documentation-fragment resource: ${error}`));
    if (!resourceResult.ok) continue;
    try {
      validateDocumentationRecord(record, {
        ownerRepository: fragment.repository,
        gitSha: fragment.sourceSha,
        tracked: record.sourceSurface === "TRACKED",
      });
      if (record.sourceSurface === "TRACKED") {
        const prefix = `${fragment.repository}:`;
        const identity = /^git:[0-9a-f]{40}:([^:]+):(?:[0-9a-f]{40}|[0-9a-f]{64})$/.exec(record.canonicalIdentity);
        if (!record.resource.startsWith(prefix) || identity?.[1] !== record.resource.slice(prefix.length)) {
          throw new Error("tracked fragment identity mismatch");
        }
      }
      validRecords.push(record);
    } catch (error) {
      errors.push(`documentation-fragment resource: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  try {
    validateDocumentationFragmentRelations(validRecords);
  } catch (error) {
    errors.push(`documentation-fragment resource: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function validateDocumentationFragmentRelations(records) {
  const byResource = new Map(records.map((record) => [record.resource, record]));
  const duplicateGroups = new Map();
  for (const record of records) {
    if (record.duplicateGroup !== null) {
      duplicateGroups.set(record.duplicateGroup, [...(duplicateGroups.get(record.duplicateGroup) ?? []), record]);
    }
  }
  for (const group of duplicateGroups.values()) {
    if (group.filter((record) => record.disposition === "RETAIN_CANONICAL").length > 1
        || group.some((record) => record.currentConsumers.length === 0
          || record.disposition !== "RETAIN_CANONICAL" && record.deletePrerequisite.length === 0)) {
      throw new Error("fragment duplicate group contradiction");
    }
  }
  for (const record of records) {
    if (record.supersededBy === record.resource || record.supersedes.includes(record.resource)
        || (record.status === "SUPERSEDED") !== (record.supersededBy !== null)) {
      throw new Error("fragment lifecycle contradiction");
    }
    if (record.status === "INVALIDATED") {
      const replacement = byResource.get(record.invalidatedBy);
      if (replacement !== undefined && (replacement.resourceClass !== "EVIDENCE"
          || ["INVALIDATED", "REVOKED"].includes(replacement.status)
          || replacement.mutationPolicy !== "EVIDENCE_IMMUTABLE"
          || !replacement.supersedes.includes(record.resource))) {
        throw new Error("fragment relation contradiction");
      }
    }
    if (record.status === "SUPERSEDED") {
      const successor = byResource.get(record.supersededBy);
      if (successor !== undefined && !successor.supersedes.includes(record.resource)) {
        throw new Error("fragment relation contradiction");
      }
    }
    for (const predecessorResource of record.supersedes) {
      const predecessor = byResource.get(predecessorResource);
      if (predecessor !== undefined
          && (predecessor.status === "INVALIDATED" && predecessor.invalidatedBy !== record.resource
            || predecessor.status !== "INVALIDATED"
              && (predecessor.status !== "SUPERSEDED" || predecessor.supersededBy !== record.resource))) {
        throw new Error("fragment relation contradiction");
      }
    }
  }
  for (const start of records) {
    const seen = new Set();
    let current = start;
    while (current !== undefined && current.supersededBy !== null) {
      if (seen.has(current.resource)) throw new Error("fragment supersession cycle");
      seen.add(current.resource);
      current = byResource.get(current.supersededBy);
    }
  }
}

function safeDocumentationPath(value) {
  return typeof value === "string" && value.length > 0
    && !isAbsolute(value) && !win32.isAbsolute(value)
    && !value.split(/[\\/]/).includes("..") && !/[\x00-\x1f\x7f]/.test(value);
}

function validateDocumentationEvidence(values, label, errors) {
  if (!isDeepStrictEqual(values, [...new Set(values)].sort(codepointCompare))) {
    errors.push(`${label}는 sorted-unique여야 한다`);
  }
  if (values.some((value) => !safeDocumentationIdentifier(value))) {
    errors.push(`${label}에 안전한 identity가 필요하다`);
  }
}

function safeDocumentationIdentifier(value) {
  if (typeof value !== "string" || value.length === 0 || value !== value.trim()
      || /[\x00-\x1f\x7f]/.test(value) || isAbsolute(value) || win32.isAbsolute(value)
      || value.split(/[\\/]/).includes("..") || !value.includes(":")) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    if (!value.startsWith("https://")) return false;
    try {
      const url = new URL(value);
      return !url.username && !url.password && !url.search && !url.hash;
    } catch {
      return false;
    }
  }
  return !value.includes("?");
}

function isCanonicalUtc(value) {
  if (typeof value !== "string") return false;
  const millis = Date.parse(value);
  return Number.isFinite(millis) && new Date(millis).toISOString() === value;
}
