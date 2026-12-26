// 후보 결속 경로 단일 목록. RC가 고정하는 후보 입력과 체인이 main 이동을 허용할지 판정하는 경로가 같아야 한다.
// 입력 매니페스트의 files[].path를 그대로 읽어 하드코딩 복제 드리프트를 막는다.
// 이 목록과 prefix는 tools/datapack/candidate-bound-paths.mjs CLI로 workflow의 git diff에도 그대로 공급한다.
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

export const CANDIDATE_BOUND_TRIGGER_PATTERNS = Object.freeze([
  ...CANDIDATE_BOUND_PATHS,
  ...CANDIDATE_BOUND_PREFIXES.map((prefix) => `${prefix}/**`),
]);

export function isCandidateBoundPath(filename) {
  if (typeof filename !== "string" || filename.length === 0) return false;
  return CANDIDATE_BOUND_PATHS.includes(filename)
    || CANDIDATE_BOUND_PREFIXES.some((prefix) => filename === prefix || filename.startsWith(`${prefix}/`));
}
