#!/usr/bin/env bash

# ==============================================================================
# EasySubway Pre-commit Hook & Release/Documentation Synchronization Guard
# ==============================================================================
# Verifies that changes to:
#   1. Post-launch refresh-bound release files & governance inventory inputs
#      are synchronized with release/product-gates/post-launch-operations-review-gate.json
#      and contracts/release/system-release-governance-inventory.json.
#   2. Tracked documentation resources (11 documentation families)
#      are synchronized with contracts/documentation/documentation-fragment.json.
#
# Usage:
#   tools/repo/pre-commit-check.sh [--fix]
# Install as git hook:
#   ln -sf ../../tools/repo/pre-commit-check.sh .git/hooks/pre-commit
# ==============================================================================

set -euo pipefail

if [[ $# -gt 1 || ( $# -eq 1 && "${1}" != "--fix" ) ]]; then
  echo "❌ [PRE-COMMIT] Unsupported argument(s): $*" >&2
  echo "Usage: tools/repo/pre-commit-check.sh [--fix]" >&2
  exit 2
fi

AUTO_FIX="${1:-}"

# 1. Locate repository root
REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "${REPO_ROOT}"

POST_LAUNCH_GATE_FILE="release/product-gates/post-launch-operations-review-gate.json"
GOVERNANCE_INVENTORY_FILE="contracts/release/system-release-governance-inventory.json"
SYNC_BINDINGS_TOOL="tools/release/sync-post-launch-refresh-bindings.mjs"
BUILD_GOVERNANCE_TOOL="tools/release/build-system-release-governance-inventory.mjs"

FRAGMENT_FILE="contracts/documentation/documentation-fragment.json"
CATALOG_FILE="contracts/documentation/documentation-system-catalog.json"
FRAGMENT_TOOL="tools/repo/refresh-documentation-fragment.mjs"

# Filter newline-separated candidate files by regex. grep exit 1 means no match;
# any other failure must abort instead of silently skipping a guard.
filter_matching_files() {
  local pattern="$1"
  local files="$2"
  local matches=""
  local status=0
  if [[ -z "${files}" ]]; then
    return 0
  fi
  matches="$(grep -E "${pattern}" <<< "${files}")" || status=$?
  if [[ ${status} -eq 1 ]]; then
    return 0
  fi
  if [[ ${status} -ne 0 ]]; then
    echo "❌ [PRE-COMMIT] candidate file filtering failed (grep exit ${status}) for pattern: ${pattern}" >&2
    exit "${status}"
  fi
  printf '%s\n' "${matches}"
}

# 2. Guard release refresh-bindings and governance inventory synchronization
if [[ -f "${SYNC_BINDINGS_TOOL}" && -f "${POST_LAUNCH_GATE_FILE}" ]]; then
  if ! command -v node >/dev/null 2>&1; then
    echo "❌ [PRE-COMMIT] node is required to verify post-launch release binding synchronization." >&2
    exit 1
  fi

  MODIFIED_RELEASE_BOUND=$(node --input-type=module -e '
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { collectPostLaunchRefreshBindingPaths, POST_LAUNCH_GATE_PATH } from "./tools/release/sync-post-launch-refresh-bindings.mjs";

const boundFiles = new Set([
  POST_LAUNCH_GATE_PATH,
  "contracts/release/system-release-governance-inventory.json",
  ...collectPostLaunchRefreshBindingPaths({ repositoryRoot: process.cwd() }),
]);

if (existsSync("tools/release/validate-system-release-manifest.mjs")) {
  const { governanceInventoryPaths } = await import("./tools/release/validate-system-release-manifest.mjs");
  for (const entryPath of governanceInventoryPaths) {
    boundFiles.add(entryPath);
  }
}

let candidateFiles = execFileSync("git", ["-c", "core.quotepath=false", "diff", "--cached", "--name-only"], { encoding: "utf8" })
  .split("\n")
  .map((s) => s.trim())
  .filter(Boolean);

if (candidateFiles.length === 0) {
  let hasHead = false;
  try {
    execFileSync("git", ["rev-parse", "--verify", "HEAD"], { stdio: "ignore" });
    hasHead = true;
  } catch {
    hasHead = false;
  }
  if (hasHead) {
    candidateFiles = execFileSync("git", ["-c", "core.quotepath=false", "diff", "--name-only", "HEAD"], { encoding: "utf8" })
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
  }
}

const modifiedBound = candidateFiles.filter((f) => boundFiles.has(f));
if (modifiedBound.length > 0) {
  console.log(modifiedBound.join(" "));
}
')

  if [[ -n "${MODIFIED_RELEASE_BOUND}" || "${AUTO_FIX}" == "--fix" ]]; then
    if [[ -n "${MODIFIED_RELEASE_BOUND}" ]]; then
      echo "🔍 [PRE-COMMIT] Release-bound file(s) modified: ${MODIFIED_RELEASE_BOUND}"
    fi

    RELEASE_DRIFT=false
    RELEASE_CHECK_OUTPUT=""
    if ! CHECK_OUT="$(node "${SYNC_BINDINGS_TOOL}" --check 2>&1)"; then
      RELEASE_DRIFT=true
      RELEASE_CHECK_OUTPUT="${CHECK_OUT}"
    fi
    if [[ -f "${BUILD_GOVERNANCE_TOOL}" && -f "${GOVERNANCE_INVENTORY_FILE}" ]]; then
      if ! GOV_OUT="$(node "${BUILD_GOVERNANCE_TOOL}" --check 2>&1)"; then
        RELEASE_DRIFT=true
        if [[ -n "${RELEASE_CHECK_OUTPUT}" ]]; then
          RELEASE_CHECK_OUTPUT="${RELEASE_CHECK_OUTPUT}"$'\n'"${GOV_OUT}"
        else
          RELEASE_CHECK_OUTPUT="${GOV_OUT}"
        fi
      fi
    fi

    if [[ "${RELEASE_DRIFT}" == "true" ]]; then
      echo "⚠️  [PRE-COMMIT] Release evidence binding / governance inventory drift detected!"
      AUTO_REFRESH_RELEASE="${EASYSUBWAY_AUTO_REFRESH_RELEASE_BINDINGS:-${EASYSUBWAY_AUTO_REFRESH_FRAGMENT:-true}}"
      if [[ "${AUTO_FIX}" == "--fix" || "${AUTO_REFRESH_RELEASE}" == "true" ]]; then
        UNSTAGED_BOUND=$(node --input-type=module -e '
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { collectPostLaunchRefreshBindingPaths } from "./tools/release/sync-post-launch-refresh-bindings.mjs";

const inputFiles = new Set(collectPostLaunchRefreshBindingPaths({ repositoryRoot: process.cwd() }));
if (existsSync("tools/release/validate-system-release-manifest.mjs")) {
  const { governanceInventoryPaths } = await import("./tools/release/validate-system-release-manifest.mjs");
  for (const entryPath of governanceInventoryPaths) {
    if (entryPath !== "release/product-gates/post-launch-operations-review-gate.json") {
      inputFiles.add(entryPath);
    }
  }
}
const unstaged = execFileSync("git", ["-c", "core.quotepath=false", "diff", "--name-only"], { encoding: "utf8" })
  .split("\n")
  .map((s) => s.trim())
  .filter((f) => inputFiles.has(f));
if (unstaged.length > 0) {
  console.log(unstaged.join(" "));
}
')
        if [[ -n "${UNSTAGED_BOUND}" ]]; then
          echo "❌ [PRE-COMMIT] Refusing to auto-sync release bindings while bound input file(s) have unstaged changes: ${UNSTAGED_BOUND}" >&2
          echo "❌ [PRE-COMMIT] Stage your changes first (or run npm run sync:release-bindings before staging)." >&2
          exit 1
        fi

        echo "🔄 [PRE-COMMIT] Auto-synchronizing release refresh bindings and governance inventory..."
        node "${SYNC_BINDINGS_TOOL}" --write
        if [[ -f "${BUILD_GOVERNANCE_TOOL}" && -f "${GOVERNANCE_INVENTORY_FILE}" ]]; then
          node "${BUILD_GOVERNANCE_TOOL}" --write
        fi
        node "${SYNC_BINDINGS_TOOL}" --check
        if [[ -f "${BUILD_GOVERNANCE_TOOL}" && -f "${GOVERNANCE_INVENTORY_FILE}" ]]; then
          node "${BUILD_GOVERNANCE_TOOL}" --check
        fi
        if [[ -f "${GOVERNANCE_INVENTORY_FILE}" ]]; then
          git add -- "${POST_LAUNCH_GATE_FILE}" "${GOVERNANCE_INVENTORY_FILE}"
        else
          git add -- "${POST_LAUNCH_GATE_FILE}"
        fi
        echo "✅ [PRE-COMMIT] Release refresh bindings and governance inventory synchronized and staged."
      else
        if [[ -n "${RELEASE_CHECK_OUTPUT}" ]]; then
          echo "${RELEASE_CHECK_OUTPUT}" >&2
        fi
        echo "❌ [PRE-COMMIT] Commit blocked. Run: npm run sync:release-bindings (or tools/repo/pre-commit-check.sh --fix)" >&2
        exit 1
      fi
    fi
  fi
fi

# 2b. Guard mobile Dart formatting and widget test part wiring
MOBILE_CANDIDATE_FILES="$(git -c core.quotepath=false diff --cached --name-only)"
if [[ -z "${MOBILE_CANDIDATE_FILES}" ]] && git rev-parse --verify HEAD >/dev/null 2>&1; then
  MOBILE_CANDIDATE_FILES="$(git -c core.quotepath=false diff --name-only HEAD)"
fi
MOBILE_DART_CHANGED="$(filter_matching_files '^apps/mobile/.*\.dart$' "${MOBILE_CANDIDATE_FILES}")"

if [[ -n "${MOBILE_DART_CHANGED}" ]]; then
  if [[ -n "${FLUTTER_ROOT:-}" ]]; then
    DART_BIN="${FLUTTER_ROOT}/bin/dart"
  elif [[ -x "${REPO_ROOT}/.fvm/flutter_sdk/bin/dart" ]]; then
    DART_BIN="${REPO_ROOT}/.fvm/flutter_sdk/bin/dart"
  elif [[ -x "${REPO_ROOT}/apps/mobile/.fvm/flutter_sdk/bin/dart" ]]; then
    DART_BIN="${REPO_ROOT}/apps/mobile/.fvm/flutter_sdk/bin/dart"
  elif command -v dart >/dev/null 2>&1; then
    DART_BIN="$(command -v dart)"
  else
    echo "❌ [PRE-COMMIT] dart executable not found for mobile Dart format check." >&2
    echo "❌ [PRE-COMMIT] Set FLUTTER_ROOT, provide an FVM SDK, or add dart to PATH." >&2
    exit 1
  fi
  if [[ ! -x "${DART_BIN}" ]]; then
    echo "❌ [PRE-COMMIT] dart executable is not runnable: ${DART_BIN}" >&2
    exit 1
  fi
  if ! (cd "${REPO_ROOT}/apps/mobile" && "${DART_BIN}" format --output=none --set-exit-if-changed lib test); then
    echo "❌ [PRE-COMMIT] Unformatted mobile Dart files. Run: cd apps/mobile && dart format lib test" >&2
    exit 1
  fi

  WIDGET_TEST_FILE="${REPO_ROOT}/apps/mobile/test/widget_test.dart"
  if [[ -f "${WIDGET_TEST_FILE}" ]]; then
    MISSING_WIDGET_PARTS=""
    for part_path in "${REPO_ROOT}"/apps/mobile/test/support/widget_test_*.dart; do
      [[ -e "${part_path}" ]] || continue
      part_relative="${part_path#${REPO_ROOT}/apps/mobile/test/}"
      if ! grep -Fq "part '${part_relative}';" "${WIDGET_TEST_FILE}"; then
        MISSING_WIDGET_PARTS="${MISSING_WIDGET_PARTS} apps/mobile/test/${part_relative}"
      fi
    done
    if [[ -n "${MISSING_WIDGET_PARTS}" ]]; then
      echo "❌ [PRE-COMMIT] Split widget test parts are not declared in widget_test.dart:${MISSING_WIDGET_PARTS}" >&2
      exit 1
    fi
  fi
fi

# 2c. Guard critical backend Java changes against local JaCoCo ratchet regressions
BACKEND_CANDIDATE_FILES="$(git -c core.quotepath=false diff --cached --name-only)"
if [[ -z "${BACKEND_CANDIDATE_FILES}" ]] && git rev-parse --verify HEAD >/dev/null 2>&1; then
  BACKEND_CANDIDATE_FILES="$(git -c core.quotepath=false diff --name-only HEAD)"
fi
BACKEND_JAVA_CHANGED="$(filter_matching_files '^backend/src/(main|test)/java/.*\.java$' "${BACKEND_CANDIDATE_FILES}")"

if [[ -n "${BACKEND_JAVA_CHANGED}" ]]; then
  if ! command -v node >/dev/null 2>&1; then
    echo "❌ [PRE-COMMIT] node is required to verify backend critical coverage guard." >&2
    exit 1
  fi
  if [[ ! -f "${REPO_ROOT}/tools/ci/backend-coverage-local-guard.mjs" ]]; then
    echo "❌ [PRE-COMMIT] backend critical coverage guard script is missing." >&2
    exit 1
  fi
  if ! BACKEND_COVERAGE_GUARD_OUTPUT="$(cd "${REPO_ROOT}" && node tools/ci/backend-coverage-local-guard.mjs 2>&1)"; then
    echo "${BACKEND_COVERAGE_GUARD_OUTPUT}" >&2
    echo "❌ [PRE-COMMIT] Critical backend Java or test changes must keep local JaCoCo coverage at or above the reviewed baseline." >&2
    exit 1
  fi
fi

# 3. Check if documentation fragment tool and file exist
if [[ ! -f "${FRAGMENT_TOOL}" || ! -f "${FRAGMENT_FILE}" ]]; then
  exit 0
fi

# 4. Check if any tracked documentation files were modified in staged or working tree
if ! command -v node >/dev/null 2>&1; then
  echo "❌ [PRE-COMMIT] node is required to verify documentation-fragment.json synchronization." >&2
  exit 1
fi

MODIFIED_TRACKED=$(node -e '
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const fragmentPath = "contracts/documentation/documentation-fragment.json";
const fragment = JSON.parse(readFileSync(fragmentPath, "utf8"));
const trackedPrefix = `${fragment.repository}:`;
const trackedFiles = new Set(
  fragment.resources
    .filter(r => r.sourceSurface === "TRACKED")
    .map(r => r.resource.startsWith(trackedPrefix) ? r.resource.slice(trackedPrefix.length) : r.resource.split(":").slice(1).join(":"))
);

let staged = execFileSync("git", ["-c", "core.quotepath=false", "diff", "--cached", "--name-only"], { encoding: "utf8" })
  .split("\n")
  .map(s => s.trim())
  .filter(Boolean);

if (staged.length === 0) {
  let hasHead = false;
  try {
    execFileSync("git", ["rev-parse", "--verify", "HEAD"], { stdio: "ignore" });
    hasHead = true;
  } catch {
    hasHead = false;
  }
  if (hasHead) {
    staged = execFileSync("git", ["-c", "core.quotepath=false", "diff", "--name-only", "HEAD"], { encoding: "utf8" })
      .split("\n")
      .map(s => s.trim())
      .filter(Boolean);
  }
}

const modifiedTracked = staged.filter(f => trackedFiles.has(f));
if (modifiedTracked.length > 0) {
  console.log(modifiedTracked.join(" "));
}
')

if [[ -z "${MODIFIED_TRACKED}" && "${AUTO_FIX}" != "--fix" ]]; then
  # No tracked documentation resources modified
  exit 0
fi

if [[ -n "${MODIFIED_TRACKED}" ]]; then
  echo "🔍 [PRE-COMMIT] Tracked documentation resource(s) modified: ${MODIFIED_TRACKED}"
fi

# 5. Check for documentation fragment drift
CHECK_OUTPUT=""
if ! CHECK_OUTPUT="$(node "${FRAGMENT_TOOL}" --worktree --check 2>&1)"; then
  echo "⚠️  [PRE-COMMIT] documentation-fragment.json drift detected for tracked files!"

  if [[ "${AUTO_FIX}" == "--fix" || "${EASYSUBWAY_AUTO_REFRESH_FRAGMENT:-true}" == "true" ]]; then
    echo "🔄 [PRE-COMMIT] Auto-synchronizing documentation-fragment.json..."
    node "${FRAGMENT_TOOL}" --worktree
    if [[ -f "${CATALOG_FILE}" ]]; then
      git add -- "${FRAGMENT_FILE}" "${CATALOG_FILE}"
    else
      git add -- "${FRAGMENT_FILE}"
    fi
    echo "✅ [PRE-COMMIT] documentation-fragment.json synchronized and staged."
  else
    if [[ -n "${CHECK_OUTPUT}" ]]; then
      echo "${CHECK_OUTPUT}" >&2
    fi
    echo "❌ [PRE-COMMIT] Commit blocked. Run: node tools/repo/refresh-documentation-fragment.mjs --worktree" >&2
    exit 1
  fi
fi

exit 0
