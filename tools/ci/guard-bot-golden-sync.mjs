#!/usr/bin/env node
// 봇 데이터 커밋의 골든 동시 갱신과 허용 경로 경계를 검증하는 CI 가드.
//
// 사용:
//   node tools/ci/guard-bot-golden-sync.mjs --current-only [--repo-root <dir>] [--json]
//   node tools/ci/guard-bot-golden-sync.mjs --base-ref <ref> [--head-ref <ref>] [--repo-root <dir>] [--require-bot-scope] [--json]
//   node tools/ci/guard-bot-golden-sync.mjs --commit <ref> [--repo-root <dir>] [--require-bot-scope] [--json]
//
// 검사 항목:
//   1. official-source-coverage: source-inventory.json 또는 capital-pilot-production-source-input.json이
//      buildFixture 출력 해시를 바꿀 때 tools/datapack/testdata/official-source-coverage.sha256 동시 갱신·일치 검증.
//   2. itx-topology-evidence: itx-cheongchun-coverage-contract.json의 sourceTimetableArtifact 변경 시
//      itx-cheongchun-topology-evidence.json·버전별 증거·5권역 alignment fixture 동시 갱신·일치 검증.
//   3. mobile-consumer-snapshots: consumer-snapshots.sha256 대상 계약 픽스처 변경 시 매니페스트 동시 갱신·일치 검증.
//   4. bot-commit-scope: 봇 작성 커밋이 허용된 데이터·골든 경로 바깥을 수정하면 BOT_OUTSIDE_ALLOWED_PATHS로 거부.

import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildFixture } from "../datapack/import-official-sources.mjs";
import { NATIONWIDE_CANDIDATE_REFRESH_OUTPUTS } from "../datapack/refresh-nationwide-candidate.mjs";
import { sha256 } from "../lib/hash.mjs";
import { isMainModule } from "../lib/is-main-module.mjs";
import { isObject } from "../lib/is-object.mjs";
import {
  SOURCE_REVERIFICATION_COVERAGE_GOLDEN_OUTPUTS,
  SOURCE_REVERIFICATION_DAEGU_STATION_EXIT_LEDGER_OUTPUTS,
  SOURCE_REVERIFICATION_REGISTRATION_OUTPUTS,
  SOURCE_REVERIFICATION_SCHEDULE_PROVENANCE_OUTPUTS,
} from "./source-reverification-paths.mjs";

const GIT = "/usr/bin/git";
const DEFAULT_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// 실측·안전 제약 상한: check-boundaries.mjs의 64 MiB 파일 상한과 동일(source-inventory ~400 KiB, canonical pack ~27 MiB).
const MAX_JSON_BYTES = 64 * 1024 * 1024;
// 실측·안전 제약 상한: sha256·ITX 증거 골든 파일은 4 KiB 미만이며 64 KiB 초과는 비정상 입력으로 거부한다.
const MAX_GOLDEN_FILE_BYTES = 64 * 1024;
// 임의(휴리스틱) 상한: 단일 push/PR 범위의 커밋별 검사 무한 순회를 막기 위한 상한.
const MAX_COMMITS_PER_RANGE = 500;

const HEX64 = /^[0-9a-f]{64}$/u;
const SAFE_GIT_REF = /^[A-Za-z0-9][A-Za-z0-9._/@^~-]*$/u;
const ITX_ARTIFACT_ID = /^itx-cheongchun-source-timetable-([0-9]{17})$/u;
const CONSUMER_SNAPSHOT_LINE = /^([0-9a-f]{64})  ([^\0\r\n]+)$/u;

export const COVERAGE_GOLDEN_PATH = "tools/datapack/testdata/official-source-coverage.sha256";
export const COVERAGE_INPUT_PATHS = Object.freeze([
  "tools/datapack/source-inventory.json",
  "tools/datapack/inputs/capital-pilot-production-source-input.json",
]);
export const ITX_CONTRACT_PATH = "tools/datapack/itx-cheongchun-coverage-contract.json";
export const ITX_TOPOLOGY_EVIDENCE_PATH = "tools/datapack/itx-cheongchun-topology-evidence.json";
export const ITX_ALIGNMENT_FIXTURE_PATHS = Object.freeze(
  ["busan", "daegu", "daejeon", "gwangju", "seoul"].map(
    (region) => `tools/route-map/route-map-defs/${region}-alignment-fixture.json`,
  ),
);
export const MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH = "contracts/mobile/consumer-snapshots.sha256";

export const GOLDEN_RULES = Object.freeze([
  Object.freeze({
    id: "official-source-coverage",
    dataInputs: COVERAGE_INPUT_PATHS,
    goldenPaths: Object.freeze([COVERAGE_GOLDEN_PATH]),
    description: "Official source coverage fixture digest (buildFixture(source-inventory, capital-pilot-input))",
  }),
  Object.freeze({
    id: "itx-topology-evidence",
    dataInputs: Object.freeze([ITX_CONTRACT_PATH]),
    goldenPaths: Object.freeze([ITX_TOPOLOGY_EVIDENCE_PATH, ...ITX_ALIGNMENT_FIXTURE_PATHS]),
    description: "ITX-Cheongchun topology evidence and 5-region route-map alignment fixtures bound to sourceTimetableArtifact",
  }),
  Object.freeze({
    id: "mobile-consumer-snapshots",
    dataInputs: Object.freeze(["apps/mobile/test/fixtures/contracts/**"]),
    goldenPaths: Object.freeze([MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH]),
    description: "Mobile contract consumer snapshot SHA-256 manifest",
  }),
]);

// 봇 데이터 워크플로가 쓰는 정확한 데이터·골든 출력 경로와 GitOps 런타임 갱신 출력 경로 정본.
const ALLOWED_BOT_EXACT_PATHS = new Set([
  ...SOURCE_REVERIFICATION_REGISTRATION_OUTPUTS,
  ...SOURCE_REVERIFICATION_SCHEDULE_PROVENANCE_OUTPUTS,
  ...SOURCE_REVERIFICATION_DAEGU_STATION_EXIT_LEDGER_OUTPUTS,
  ...SOURCE_REVERIFICATION_COVERAGE_GOLDEN_OUTPUTS,
  ...NATIONWIDE_CANDIDATE_REFRESH_OUTPUTS,
  ITX_CONTRACT_PATH,
  ITX_TOPOLOGY_EVIDENCE_PATH,
  ...ITX_ALIGNMENT_FIXTURE_PATHS,
  "tools/datapack/release/capital-production-canonical-pack.json",
  "tools/datapack/release/capital-production-reviewed-pack.json",
  "tools/datapack/release/current-busan-transfer-metrics.json",
  "tools/datapack/release/current-seoul-measured-transfer-metrics.json",
  "tools/datapack/release/current-transfer-topology-metrics.json",
  "tools/datapack/release/current-capital-transfer-topology-applicability.json",
  "infra/gitops/base/journey-runtime-configmap.yaml",
  "infra/gitops/base/kustomization.yaml",
]);

const ALLOWED_BOT_PATH_PATTERNS = Object.freeze([
  /^tools\/datapack\/sources\/[A-Za-z0-9][A-Za-z0-9._-]*\.json$/u,
  /^tools\/datapack\/release\/capital-topology-reverification-[0-9]{8}(?:T[0-9]{9}Z)?\.json$/u,
  /^tools\/datapack\/itx-cheongchun-topology-evidence-[0-9]{17}\.json$/u,
]);

function isSafeRepoRelativePath(relativePath) {
  if (typeof relativePath !== "string" || relativePath.length === 0) return false;
  if (relativePath.startsWith("/") || relativePath.includes("\\") || /[\u0000-\u001f\u007f]/u.test(relativePath)) {
    return false;
  }
  const segments = relativePath.split("/");
  return !segments.some((segment) => segment === "" || segment === "." || segment === "..");
}

export function isBotAuthor({ name = "", email = "" } = {}) {
  const safeName = typeof name === "string" ? name.trim() : "";
  const safeEmail = typeof email === "string" ? email.trim() : "";
  return /\[bot\]$/iu.test(safeName) || /\[bot\]@users\.noreply\.github\.com$/iu.test(safeEmail);
}

export function isAllowedBotDataPath(relativePath) {
  if (!isSafeRepoRelativePath(relativePath)) return false;
  if (ALLOWED_BOT_EXACT_PATHS.has(relativePath)) return true;
  return ALLOWED_BOT_PATH_PATTERNS.some((pattern) => pattern.test(relativePath));
}

export function computeCoverageGoldenHash(inventory, capitalPilotInput) {
  const fixture = buildFixture(inventory, capitalPilotInput);
  return sha256(Buffer.from(`${JSON.stringify(fixture, null, 2)}\n`, "utf8"));
}

function parseJsonOrViolation(rawText, label, maxBytes) {
  if (rawText === null || rawText === undefined) {
    return { value: null, error: `${label} is missing` };
  }
  const byteLength = Buffer.byteLength(rawText, "utf8");
  if (byteLength > maxBytes) {
    return { value: null, error: `${label} exceeds max byte limit (${byteLength} > ${maxBytes})` };
  }
  try {
    return { value: JSON.parse(rawText), error: null };
  } catch (error) {
    return { value: null, error: `${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
}

function parseCoverageGoldenDigest(rawText) {
  if (rawText === null || rawText === undefined) {
    return { digest: null, error: `${COVERAGE_GOLDEN_PATH} is missing` };
  }
  const byteLength = Buffer.byteLength(rawText, "utf8");
  if (byteLength > MAX_GOLDEN_FILE_BYTES) {
    return { digest: null, error: `${COVERAGE_GOLDEN_PATH} exceeds max golden file size` };
  }
  const trimmed = rawText.trim();
  if (!HEX64.test(trimmed)) {
    return { digest: null, error: `${COVERAGE_GOLDEN_PATH} must contain a 64-hex lowercase SHA-256 digest` };
  }
  return { digest: trimmed, error: null };
}

function evaluateCoverageGolden({ changedSet, baseReader, headReader, hasBase, isBotCommit, checkUntouchedParity }) {
  const touchedInputs = COVERAGE_INPUT_PATHS.filter((p) => changedSet.has(p));
  const goldenTouched = changedSet.has(COVERAGE_GOLDEN_PATH);
  if (!checkUntouchedParity && touchedInputs.length === 0 && !goldenTouched) return [];

  const violations = [];
  const headGolden = parseCoverageGoldenDigest(headReader.readText(COVERAGE_GOLDEN_PATH));
  if (headGolden.error) {
    violations.push({
      code: "GOLDEN_INVALID",
      rule: "official-source-coverage",
      goldenPath: COVERAGE_GOLDEN_PATH,
      detail: headGolden.error,
    });
    return violations;
  }

  const headInv = parseJsonOrViolation(headReader.readText(COVERAGE_INPUT_PATHS[0]), COVERAGE_INPUT_PATHS[0], MAX_JSON_BYTES);
  const headCap = parseJsonOrViolation(headReader.readText(COVERAGE_INPUT_PATHS[1]), COVERAGE_INPUT_PATHS[1], MAX_JSON_BYTES);
  if (headInv.error || headCap.error) {
    violations.push({
      code: "GOLDEN_INVALID",
      rule: "official-source-coverage",
      goldenPath: COVERAGE_GOLDEN_PATH,
      detail: headInv.error ?? headCap.error,
    });
    return violations;
  }

  const headExpected = computeCoverageGoldenHash(headInv.value, headCap.value);
  let reportedMissingCoUpdate = false;

  if (hasBase && baseReader && (touchedInputs.length > 0 || (isBotCommit && goldenTouched))) {
    const baseInv = parseJsonOrViolation(baseReader.readText(COVERAGE_INPUT_PATHS[0]), COVERAGE_INPUT_PATHS[0], MAX_JSON_BYTES);
    const baseCap = parseJsonOrViolation(baseReader.readText(COVERAGE_INPUT_PATHS[1]), COVERAGE_INPUT_PATHS[1], MAX_JSON_BYTES);
    if (!baseInv.error && !baseCap.error) {
      const baseExpected = computeCoverageGoldenHash(baseInv.value, baseCap.value);
      const baseGolden = parseCoverageGoldenDigest(baseReader.readText(COVERAGE_GOLDEN_PATH));
      if (baseExpected !== headExpected && !goldenTouched) {
        reportedMissingCoUpdate = true;
        violations.push({
          code: "GOLDEN_MISSING_COUPDATE",
          rule: "official-source-coverage",
          goldenPath: COVERAGE_GOLDEN_PATH,
          dataPaths: touchedInputs,
          detail: `Data inputs (${touchedInputs.join(", ")}) changed coverage digest ${baseExpected.slice(0, 12)} -> ${headExpected.slice(0, 12)}, but ${COVERAGE_GOLDEN_PATH} was not updated in the same change`,
        });
      } else if (isBotCommit && goldenTouched && baseExpected === headExpected && baseGolden.digest === baseExpected) {
        violations.push({
          code: "BOT_UNEXPECTED_GOLDEN_CHANGE",
          rule: "official-source-coverage",
          goldenPath: COVERAGE_GOLDEN_PATH,
          detail: `Bot commit modified ${COVERAGE_GOLDEN_PATH} even though the coverage digest remained ${headExpected.slice(0, 12)}`,
        });
      }
    }
  }

  if (!reportedMissingCoUpdate && headGolden.digest !== headExpected) {
    violations.push({
      code: "GOLDEN_STALE",
      rule: "official-source-coverage",
      goldenPath: COVERAGE_GOLDEN_PATH,
      detail: `${COVERAGE_GOLDEN_PATH} holds ${headGolden.digest.slice(0, 12)}, expected ${headExpected.slice(0, 12)}; run node tools/datapack/refresh-coverage-golden.mjs --update`,
    });
  }

  return violations;
}

function extractItxArtifactFields(contract) {
  const artifact = contract?.sourceTimetableArtifact;
  if (!isObject(artifact)) return null;
  const match = ITX_ARTIFACT_ID.exec(artifact.artifactId ?? "");
  if (!match) return null;
  return {
    artifactId: artifact.artifactId,
    stamp: match[1],
    sha256: artifact.sha256,
    completenessEvidenceSha256: artifact.completenessEvidenceSha256,
    freshUntil: artifact.freshUntil,
  };
}

function sameItxArtifact(left, right) {
  return (
    left.artifactId === right.artifactId &&
    left.sha256 === right.sha256 &&
    left.completenessEvidenceSha256 === right.completenessEvidenceSha256 &&
    left.freshUntil === right.freshUntil
  );
}

function evidenceMatchesArtifact(evidence, artifact) {
  const source = evidence?.sourceArtifact;
  if (!isObject(source)) return false;
  return (
    source.id === artifact.artifactId &&
    source.sha256 === artifact.sha256 &&
    source.completenessEvidenceSha256 === artifact.completenessEvidenceSha256 &&
    source.freshUntil === artifact.freshUntil
  );
}

function evaluateItxTopologyGolden({ changedSet, baseReader, headReader, hasBase, checkUntouchedParity }) {
  const contractTouched = changedSet.has(ITX_CONTRACT_PATH);
  const evidenceTouched =
    changedSet.has(ITX_TOPOLOGY_EVIDENCE_PATH) ||
    ITX_ALIGNMENT_FIXTURE_PATHS.some((p) => changedSet.has(p)) ||
    [...changedSet].some((p) => /^tools\/datapack\/itx-cheongchun-topology-evidence-[0-9]{17}\.json$/u.test(p));
  if (!checkUntouchedParity && !contractTouched && !evidenceTouched) return [];

  const violations = [];
  const headContractParsed = parseJsonOrViolation(headReader.readText(ITX_CONTRACT_PATH), ITX_CONTRACT_PATH, MAX_JSON_BYTES);
  if (headContractParsed.error) {
    violations.push({
      code: "GOLDEN_INVALID",
      rule: "itx-topology-evidence",
      goldenPath: ITX_TOPOLOGY_EVIDENCE_PATH,
      detail: headContractParsed.error,
    });
    return violations;
  }

  const headArtifact = extractItxArtifactFields(headContractParsed.value);
  if (!headArtifact) {
    violations.push({
      code: "GOLDEN_INVALID",
      rule: "itx-topology-evidence",
      goldenPath: ITX_TOPOLOGY_EVIDENCE_PATH,
      detail: `${ITX_CONTRACT_PATH} lacks a valid sourceTimetableArtifact identity`,
    });
    return violations;
  }

  const versionedEvidencePath = `tools/datapack/itx-cheongchun-topology-evidence-${headArtifact.stamp}.json`;
  const missingCoUpdates = new Set();

  if (hasBase && baseReader && contractTouched) {
    const baseContractParsed = parseJsonOrViolation(baseReader.readText(ITX_CONTRACT_PATH), ITX_CONTRACT_PATH, MAX_JSON_BYTES);
    const baseArtifact = baseContractParsed.error ? null : extractItxArtifactFields(baseContractParsed.value);
    if (baseArtifact && !sameItxArtifact(baseArtifact, headArtifact)) {
      const headEvidenceText = headReader.readText(ITX_TOPOLOGY_EVIDENCE_PATH);
      const baseVersionedText = baseReader.readText(versionedEvidencePath);
      const headVersionedText = headReader.readText(versionedEvidencePath);
      const reusedImmutableVersionedEvidence =
        baseVersionedText !== null && baseVersionedText !== undefined &&
        headVersionedText !== null && headVersionedText !== undefined &&
        baseVersionedText === headVersionedText &&
        headEvidenceText === headVersionedText;
      const requiredGoldens = [ITX_TOPOLOGY_EVIDENCE_PATH, versionedEvidencePath, ...ITX_ALIGNMENT_FIXTURE_PATHS];
      for (const goldenPath of requiredGoldens) {
        if (goldenPath === versionedEvidencePath && reusedImmutableVersionedEvidence) continue;
        if (!changedSet.has(goldenPath)) {
          missingCoUpdates.add(goldenPath);
          violations.push({
            code: "GOLDEN_MISSING_COUPDATE",
            rule: "itx-topology-evidence",
            goldenPath,
            dataPaths: [ITX_CONTRACT_PATH],
            detail: `${ITX_CONTRACT_PATH} updated sourceTimetableArtifact to ${headArtifact.artifactId}, but ${goldenPath} was not updated in the same change`,
          });
        }
      }
    }
  }

  const headEvidenceParsed = parseJsonOrViolation(
    headReader.readText(ITX_TOPOLOGY_EVIDENCE_PATH),
    ITX_TOPOLOGY_EVIDENCE_PATH,
    MAX_GOLDEN_FILE_BYTES,
  );
  if (headEvidenceParsed.error) {
    if (!missingCoUpdates.has(ITX_TOPOLOGY_EVIDENCE_PATH)) {
      violations.push({
        code: "GOLDEN_INVALID",
        rule: "itx-topology-evidence",
        goldenPath: ITX_TOPOLOGY_EVIDENCE_PATH,
        detail: headEvidenceParsed.error,
      });
    }
  } else if (!evidenceMatchesArtifact(headEvidenceParsed.value, headArtifact) && !missingCoUpdates.has(ITX_TOPOLOGY_EVIDENCE_PATH)) {
    violations.push({
      code: "GOLDEN_STALE",
      rule: "itx-topology-evidence",
      goldenPath: ITX_TOPOLOGY_EVIDENCE_PATH,
      detail: `${ITX_TOPOLOGY_EVIDENCE_PATH} sourceArtifact (${String(headEvidenceParsed.value?.sourceArtifact?.id)}) does not match ${ITX_CONTRACT_PATH} (${headArtifact.artifactId})`,
    });
  }

  const versionedParsed = parseJsonOrViolation(
    headReader.readText(versionedEvidencePath),
    versionedEvidencePath,
    MAX_GOLDEN_FILE_BYTES,
  );
  if (versionedParsed.error) {
    if (!missingCoUpdates.has(versionedEvidencePath)) {
      violations.push({
        code: "GOLDEN_STALE",
        rule: "itx-topology-evidence",
        goldenPath: versionedEvidencePath,
        detail: versionedParsed.error,
      });
    }
  } else if (!evidenceMatchesArtifact(versionedParsed.value, headArtifact) && !missingCoUpdates.has(versionedEvidencePath)) {
    violations.push({
      code: "GOLDEN_STALE",
      rule: "itx-topology-evidence",
      goldenPath: versionedEvidencePath,
      detail: `${versionedEvidencePath} sourceArtifact does not match ${ITX_CONTRACT_PATH} (${headArtifact.artifactId})`,
    });
  }

  return violations;
}

function parseConsumerSnapshotEntries(rawText) {
  if (rawText === null || rawText === undefined) {
    return { entries: null, error: `${MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH} is missing` };
  }
  const byteLength = Buffer.byteLength(rawText, "utf8");
  if (byteLength > MAX_GOLDEN_FILE_BYTES) {
    return { entries: null, error: `${MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH} exceeds max golden file size` };
  }
  const lines = rawText.split(/\r?\n/u).filter((line) => line.length > 0);
  if (lines.length === 0) {
    return { entries: null, error: `${MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH} is empty` };
  }
  const entries = [];
  for (const line of lines) {
    const match = CONSUMER_SNAPSHOT_LINE.exec(line);
    if (!match || !isSafeRepoRelativePath(match[2])) {
      return { entries: null, error: `${MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH} contains invalid entry: ${line}` };
    }
    entries.push({ expectedSha256: match[1], filePath: match[2] });
  }
  return { entries, error: null };
}

function evaluateMobileConsumerSnapshotsGolden({ changedSet, baseReader, headReader, hasBase, checkUntouchedParity }) {
  const manifestTouched = changedSet.has(MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH);
  const parsed = parseConsumerSnapshotEntries(headReader.readText(MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH));
  if (parsed.error) {
    if (!checkUntouchedParity && !manifestTouched) return [];
    return [{
      code: "GOLDEN_INVALID",
      rule: "mobile-consumer-snapshots",
      goldenPath: MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH,
      detail: parsed.error,
    }];
  }

  const touchedInputs = parsed.entries.map((entry) => entry.filePath).filter((p) => changedSet.has(p));
  if (!checkUntouchedParity && touchedInputs.length === 0 && !manifestTouched) return [];

  const violations = [];
  const staleInputs = [];
  for (const { expectedSha256, filePath } of parsed.entries) {
    const headBytes = headReader.readBytes(filePath);
    if (headBytes === null) {
      violations.push({
        code: "GOLDEN_INVALID",
        rule: "mobile-consumer-snapshots",
        goldenPath: MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH,
        detail: `Referenced snapshot fixture is missing: ${filePath}`,
      });
      continue;
    }
    const actualSha256 = sha256(headBytes);
    if (actualSha256 !== expectedSha256) {
      staleInputs.push({ filePath, expectedSha256, actualSha256 });
    }
  }

  if (staleInputs.length > 0) {
    const missingCoUpdatePaths = [];
    if (hasBase && baseReader && !manifestTouched) {
      for (const item of staleInputs) {
        if (!changedSet.has(item.filePath)) continue;
        const baseBytes = baseReader.readBytes(item.filePath);
        if (baseBytes === null || sha256(baseBytes) !== item.actualSha256) {
          missingCoUpdatePaths.push(item.filePath);
        }
      }
    }
    if (missingCoUpdatePaths.length > 0) {
      violations.push({
        code: "GOLDEN_MISSING_COUPDATE",
        rule: "mobile-consumer-snapshots",
        goldenPath: MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH,
        dataPaths: missingCoUpdatePaths,
        detail: `Contract snapshot fixture(s) (${missingCoUpdatePaths.join(", ")}) changed without updating ${MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH}`,
      });
    } else {
      const summary = staleInputs
        .map((item) => `${item.filePath} (expected ${item.expectedSha256.slice(0, 12)}, got ${item.actualSha256.slice(0, 12)})`)
        .join("; ");
      violations.push({
        code: "GOLDEN_STALE",
        rule: "mobile-consumer-snapshots",
        goldenPath: MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH,
        detail: `${MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH} is out of date: ${summary}`,
      });
    }
  }

  return violations;
}

export function evaluateBotCommitScope({ author, changedPaths, enforceBotScope = false }) {
  if (!enforceBotScope && !isBotAuthor(author)) return [];
  const forbidden = changedPaths.filter((relativePath) => !isAllowedBotDataPath(relativePath));
  if (forbidden.length === 0) return [];
  return [{
    code: "BOT_OUTSIDE_ALLOWED_PATHS",
    rule: "bot-commit-scope",
    paths: forbidden,
    detail: `Bot commit modified path(s) outside allowed data/golden scope: ${forbidden.join(", ")}`,
  }];
}

export function evaluateGoldenSync({
  changedPaths = [],
  baseReader = null,
  headReader,
  hasBase = false,
  isBotCommit = false,
  checkUntouchedParity = true,
}) {
  const changedSet = new Set(changedPaths);
  return [
    ...evaluateCoverageGolden({ changedSet, baseReader, headReader, hasBase, isBotCommit, checkUntouchedParity }),
    ...evaluateItxTopologyGolden({ changedSet, baseReader, headReader, hasBase, checkUntouchedParity }),
    ...evaluateMobileConsumerSnapshotsGolden({ changedSet, baseReader, headReader, hasBase, checkUntouchedParity }),
  ];
}

// ---------------------------------------------------------------------------
// Git & Filesystem Readers
// ---------------------------------------------------------------------------

function assertSafeGitRef(ref, label) {
  if (typeof ref !== "string" || !SAFE_GIT_REF.test(ref)) {
    throw new Error(`INVALID_GIT_REF: ${label} must be a valid git ref`);
  }
}

function runGit(repoRoot, args, { encoding = "utf8" } = {}) {
  return execFileSync(GIT, args, {
    cwd: repoRoot,
    encoding,
    maxBuffer: MAX_JSON_BYTES,
  });
}

function createFilesystemReader(repoRoot) {
  return {
    readBytes(relativePath) {
      if (!isSafeRepoRelativePath(relativePath)) return null;
      const fullPath = path.join(repoRoot, ...relativePath.split("/"));
      if (!existsSync(fullPath)) return null;
      const stat = lstatSync(fullPath);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_JSON_BYTES) return null;
      return readFileSync(fullPath);
    },
    readText(relativePath) {
      const bytes = this.readBytes(relativePath);
      return bytes === null ? null : bytes.toString("utf8");
    },
  };
}

function createGitTreeReader(repoRoot, ref) {
  assertSafeGitRef(ref, "git tree ref");
  const cache = new Map();
  return {
    readBytes(relativePath) {
      if (!isSafeRepoRelativePath(relativePath)) return null;
      if (cache.has(relativePath)) return cache.get(relativePath);
      try {
        const bytes = runGit(repoRoot, ["show", `${ref}:${relativePath}`], { encoding: "buffer" });
        cache.set(relativePath, bytes);
        return bytes;
      } catch {
        cache.set(relativePath, null);
        return null;
      }
    },
    readText(relativePath) {
      const bytes = this.readBytes(relativePath);
      return bytes === null ? null : bytes.toString("utf8");
    },
  };
}

function readGitDiffPaths(repoRoot, baseRef, headRef) {
  assertSafeGitRef(baseRef, "baseRef");
  assertSafeGitRef(headRef, "headRef");
  const raw = runGit(repoRoot, ["diff", "--name-only", "-z", baseRef, headRef]);
  return raw.split("\0").filter(Boolean);
}

function readGitCommitMeta(repoRoot, sha) {
  assertSafeGitRef(sha, "commit sha");
  const raw = runGit(repoRoot, ["show", "-s", "--format=%an%x00%ae%x00%P", sha]);
  const [name = "", email = "", parentsRaw = ""] = raw.trimEnd().split("\0");
  const parents = parentsRaw.split(" ").filter(Boolean);
  return { name, email, parents };
}

export function runGuard({
  repoRoot = DEFAULT_REPO_ROOT,
  baseRef = null,
  headRef = "HEAD",
  currentOnly = false,
  requireBotScope = false,
} = {}) {
  const violations = [];
  let checkedBotCommits = 0;

  if (currentOnly) {
    const fsReader = createFilesystemReader(repoRoot);
    violations.push(
      ...evaluateGoldenSync({
        changedPaths: [],
        baseReader: null,
        headReader: fsReader,
        hasBase: false,
        isBotCommit: false,
        checkUntouchedParity: true,
      }),
    );
    return { ok: violations.length === 0, mode: "current-only", checkedBotCommits, violations };
  }

  assertSafeGitRef(baseRef, "--base-ref");
  assertSafeGitRef(headRef, "--head-ref");

  const rangeChangedPaths = readGitDiffPaths(repoRoot, baseRef, headRef);
  const baseReader = createGitTreeReader(repoRoot, baseRef);
  const headReader = createGitTreeReader(repoRoot, headRef);

  const commitsRaw = runGit(repoRoot, ["rev-list", "--no-merges", "--reverse", `${baseRef}..${headRef}`]).trim();
  const commits = commitsRaw ? commitsRaw.split("\n").filter(Boolean) : [];
  if (commits.length > MAX_COMMITS_PER_RANGE) {
    throw new Error(`COMMIT_RANGE_TOO_LARGE: ${commits.length} commits exceeds limit ${MAX_COMMITS_PER_RANGE}`);
  }

  const perCommitReportedKeys = new Set();
  for (const sha of commits) {
    const meta = readGitCommitMeta(repoRoot, sha);
    const bot = isBotAuthor(meta);
    if (!bot && !requireBotScope) continue;
    checkedBotCommits += 1;

    const parent = meta.parents[0] ?? null;
    const commitChangedPaths = parent
      ? readGitDiffPaths(repoRoot, parent, sha)
      : runGit(repoRoot, ["diff-tree", "--no-commit-id", "--name-only", "-r", "--root", "-z", sha])
        .split("\0")
        .filter(Boolean);

    const scopeViolations = evaluateBotCommitScope({
      author: meta,
      changedPaths: commitChangedPaths,
      enforceBotScope: requireBotScope || bot,
    });
    for (const v of scopeViolations) {
      violations.push({ ...v, commit: sha });
    }

    const commitGoldenViolations = evaluateGoldenSync({
      changedPaths: commitChangedPaths,
      baseReader: parent ? createGitTreeReader(repoRoot, parent) : null,
      headReader: createGitTreeReader(repoRoot, sha),
      hasBase: parent !== null,
      isBotCommit: bot,
      checkUntouchedParity: false,
    });
    for (const v of commitGoldenViolations) {
      perCommitReportedKeys.add(`${v.code}\0${v.rule}\0${v.goldenPath ?? ""}`);
      violations.push({ ...v, commit: sha });
    }
  }

  const rangeViolations = evaluateGoldenSync({
    changedPaths: rangeChangedPaths,
    baseReader,
    headReader,
    hasBase: true,
    isBotCommit: false,
    checkUntouchedParity: true,
  });
  for (const v of rangeViolations) {
    const key = `${v.code}\0${v.rule}\0${v.goldenPath ?? ""}`;
    if (!perCommitReportedKeys.has(key)) {
      violations.push(v);
    }
  }

  return {
    ok: violations.length === 0,
    mode: "range",
    baseRef,
    headRef,
    checkedCommits: commits.length,
    checkedBotCommits,
    violations,
  };
}

function parseCliArgs(argv) {
  const options = {
    repoRoot: DEFAULT_REPO_ROOT,
    baseRef: null,
    headRef: "HEAD",
    commit: null,
    currentOnly: false,
    requireBotScope: false,
    json: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--current-only") {
      options.currentOnly = true;
    } else if (arg === "--require-bot-scope") {
      options.requireBotScope = true;
    } else if (arg === "--json") {
      options.json = true;
    } else if (arg === "--repo-root" || arg === "--base-ref" || arg === "--head-ref" || arg === "--commit") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`Missing value for ${arg}`);
      }
      index += 1;
      if (arg === "--repo-root") options.repoRoot = path.resolve(value);
      else if (arg === "--base-ref") options.baseRef = value;
      else if (arg === "--head-ref") options.headRef = value;
      else if (arg === "--commit") options.commit = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (options.commit) {
    assertSafeGitRef(options.commit, "--commit");
    options.baseRef = `${options.commit}^`;
    options.headRef = options.commit;
  }
  if (!options.currentOnly && !options.baseRef) {
    throw new Error("Specify either --current-only, --commit <ref>, or --base-ref <ref>");
  }
  return options;
}

function formatViolation(v) {
  const prefix = v.commit ? `[${v.code}] (${v.commit.slice(0, 9)})` : `[${v.code}]`;
  return `  ${prefix} ${v.rule}: ${v.detail}`;
}

export function main(argv = process.argv.slice(2)) {
  const options = parseCliArgs(argv);
  const result = runGuard(options);
  if (options.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else if (result.ok) {
    const scope = result.mode === "current-only"
      ? "current tree"
      : `${result.baseRef}..${result.headRef} (${result.checkedBotCommits} bot commit(s))`;
    process.stdout.write(`bot golden sync guard passed: ${scope}\n`);
  } else {
    process.stderr.write(`bot golden sync guard failed with ${result.violations.length} violation(s):\n`);
    for (const v of result.violations) {
      process.stderr.write(`${formatViolation(v)}\n`);
    }
  }
  process.exitCode = result.ok ? 0 : 1;
  return result;
}

if (isMainModule(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
