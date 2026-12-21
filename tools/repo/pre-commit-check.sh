#!/usr/bin/env bash

# ==============================================================================
# EasySubway Pre-commit Hook & Documentation Fragment Synchronization Guard
# ==============================================================================
# Verifies that changes to tracked documentation resources (11 documentation families)
# are properly synchronized with contracts/documentation/documentation-fragment.json.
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

# 2. Check if documentation fragment tool and file exist
if [[ ! -f "${FRAGMENT_TOOL}" || ! -f "${FRAGMENT_FILE}" ]]; then
  exit 0
fi

# 3. Check if any tracked documentation files were modified in staged or working tree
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

# 4. Check for documentation fragment drift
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
