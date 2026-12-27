// 후보 결속 경로 단일 목록. RC가 고정하는 후보 입력과 체인이 main 이동을 허용할지 판정하는 경로가 같아야 한다.
// 입력 매니페스트의 files[].path를 그대로 읽어 하드코딩 복제 드리프트를 막는다.
// 이 목록과 prefix는 tools/datapack/candidate-bound-paths.mjs CLI로 workflow의 git diff에도 그대로 공급한다.
// workflow on.push.paths는 날짜·해시 스냅샷 파일명이 회전할 때마다 드리프트하지 않도록
// deriveCandidateBoundTriggerPatterns로 동적 디렉터리와 날짜 접미사 파일을 안정 glob으로 접어 단일 원천에서 파생한다.
import { readFileSync } from "node:fs";

export const CANDIDATE_INPUT_MANIFEST_PATH = "tools/datapack/release/nationwide-candidate-input-manifest.json";
const CANDIDATE_INPUT_MANIFEST_URL = new URL("../release/nationwide-candidate-input-manifest.json", import.meta.url);

const EXTRA_BOUND_PATHS = Object.freeze([
  "tools/datapack/release/candidate-build-spec.json",
  "tools/datapack/release/release-request.json",
  "tools/datapack/release/android-evidence-summary.json",
  "tools/datapack/release/strict-route-regression-report.json",
  "tools/datapack/release/nationwide-candidate-input-manifest.json",
  "tools/datapack/release/hash-evidence.json",
  "tools/datapack/release/nationwide-candidate-preparation.json",
  "tools/datapack/release/nationwide-station-line-input.json",
  "tools/datapack/release/nationwide-route-edge-input.json",
  "tools/datapack/release/source-snapshots.json",
  "tools/datapack/release/nationwide-public-api-coverage-search-plan-20260725.json",
  "tools/datapack/release/nationwide-public-api-coverage-resolutions-20260725.json",
  "release/product-gates/production-datapack-scope.json",
  "release/product-gates/datapack-freshness-sla.json",
  "release/product-gates/route-edge-evaluation-policy.json",
  "tools/datapack/source-inventory.json",
  "tools/datapack/source-governance-policy.json",
]);

export const VOLATILE_TRIGGER_DIRECTORY_PREFIXES = Object.freeze([
  "tools/datapack/release",
  "tools/datapack/sources",
]);

const VOLATILE_FILENAME_TOKEN = /(?:-[a-f0-9]{16,}|-\d{8}(?:\d{9}|T\d{6,9}Z)?)/gu;
const VOLATILE_PATTERN_CHECK = /(?:^|[-/])(?:\d{8}(?:\d{9}|T\d{6,9}Z)?|[a-f0-9]{16,})(?=[.-/]|$)/u;

function manifestBoundPaths() {
  const manifest = JSON.parse(readFileSync(CANDIDATE_INPUT_MANIFEST_URL, "utf8"));
  if (!Array.isArray(manifest?.files)) {
    throw new Error("candidate input manifest files must be an array");
  }
  return manifest.files.map((entry) => {
    const relative = entry?.path;
    if (typeof relative !== "string" || relative.length === 0 || relative.startsWith("/") || relative.includes("\\")
      || relative.split("/").includes("..")) {
      throw new Error(`candidate input manifest path is invalid: ${String(relative)}`);
    }
    return relative;
  });
}

const compare = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

export const CANDIDATE_BOUND_PATHS = Object.freeze(
  [...new Set([...EXTRA_BOUND_PATHS, ...manifestBoundPaths()])].sort(compare),
);

export const CANDIDATE_BOUND_PREFIXES = Object.freeze(["build/contracts/datapack"]);

export const CANDIDATE_BOUND_PATHSPECS = Object.freeze([
  ...CANDIDATE_BOUND_PATHS,
  ...CANDIDATE_BOUND_PREFIXES.map((prefix) => `${prefix}/`),
]);

function collapseVolatilePathToTriggerPattern(relativePath) {
  for (const directoryPrefix of VOLATILE_TRIGGER_DIRECTORY_PREFIXES) {
    if (relativePath === directoryPrefix || relativePath.startsWith(`${directoryPrefix}/`)) {
      return `${directoryPrefix}/**`;
    }
  }
  const slashIndex = relativePath.lastIndexOf("/");
  const directory = slashIndex === -1 ? "" : relativePath.slice(0, slashIndex + 1);
  const basename = slashIndex === -1 ? relativePath : relativePath.slice(slashIndex + 1);
  if (!VOLATILE_PATTERN_CHECK.test(basename)) {
    return relativePath;
  }
  const generalized = basename.replace(VOLATILE_FILENAME_TOKEN, "-*").replace(/(?:-\*)+/gu, "-*");
  return `${directory}${generalized}`;
}

export function deriveCandidateBoundTriggerPatterns(
  boundPaths = CANDIDATE_BOUND_PATHS,
  prefixes = CANDIDATE_BOUND_PREFIXES,
) {
  const patterns = new Set();
  for (const relativePath of boundPaths) {
    patterns.add(collapseVolatilePathToTriggerPattern(relativePath));
  }
  for (const prefix of prefixes) {
    patterns.add(`${prefix}/**`);
  }
  return Object.freeze([...patterns].sort(compare));
}

export function hasVolatileSnapshotToken(pattern) {
  return typeof pattern === "string" && VOLATILE_PATTERN_CHECK.test(pattern);
}

export function matchesTriggerPattern(filename, pattern) {
  if (typeof filename !== "string" || typeof pattern !== "string" || filename.length === 0 || pattern.length === 0) {
    return false;
  }
  if (pattern.endsWith("/**")) {
    const prefix = pattern.slice(0, -3);
    return filename === prefix || filename.startsWith(`${prefix}/`);
  }
  if (!pattern.includes("*")) {
    return filename === pattern;
  }
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/gu, "\\$&").replace(/\*/gu, "[^/]+");
  return new RegExp(`^${escaped}$`, "u").test(filename);
}

export function validateCandidateBoundTriggerCoverage(
  boundPaths = CANDIDATE_BOUND_PATHS,
  triggerPatterns = CANDIDATE_BOUND_TRIGGER_PATTERNS,
  prefixes = CANDIDATE_BOUND_PREFIXES,
) {
  const volatilePatterns = triggerPatterns.filter((pattern) => hasVolatileSnapshotToken(pattern));
  const uncoveredPaths = boundPaths.filter(
    (boundPath) => !triggerPatterns.some((pattern) => matchesTriggerPattern(boundPath, pattern)),
  );
  const missingPrefixes = prefixes
    .map((prefix) => `${prefix}/**`)
    .filter((pattern) => !triggerPatterns.includes(pattern));
  return {
    ok: volatilePatterns.length === 0 && uncoveredPaths.length === 0 && missingPrefixes.length === 0,
    volatilePatterns,
    uncoveredPaths,
    missingPrefixes,
  };
}

export const CANDIDATE_BOUND_TRIGGER_PATTERNS = deriveCandidateBoundTriggerPatterns(
  CANDIDATE_BOUND_PATHS,
  CANDIDATE_BOUND_PREFIXES,
);

export function isCandidateBoundPath(filename) {
  if (typeof filename !== "string" || filename.length === 0) return false;
  return CANDIDATE_BOUND_PATHS.includes(filename)
    || CANDIDATE_BOUND_PREFIXES.some((prefix) => filename === prefix || filename.startsWith(`${prefix}/`));
}
