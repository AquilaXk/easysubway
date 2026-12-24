#!/usr/bin/env bash

# ==============================================================================
# EasySubway Pre-commit Hook & Release/Documentation Synchronization Guard
# ==============================================================================
# Verifies that changes to tracked documentation resources (11 documentation families)
# are synchronized with contracts/documentation/documentation-fragment.json.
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
