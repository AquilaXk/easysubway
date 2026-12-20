import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const WORKFLOW_URL = new URL("../../.github/workflows/actions-storage-cleanup.yml", import.meta.url);

function extractGhcrPruneScript(workflowText) {
  const marker = "      - name: Keep the latest 10 backend image versions";
  const start = workflowText.indexOf(marker);
  assert.notEqual(start, -1, "GHCR cleanup step missing");
  const runMarker = "\n        run: |\n";
  const runStart = workflowText.indexOf(runMarker, start);
  assert.notEqual(runStart, -1, "GHCR cleanup run block missing");
  const body = workflowText.slice(runStart + runMarker.length);
  return body
    .split("\n")
    .map((line) => (line.startsWith("          ") ? line.slice(10) : line))
    .join("\n");
}

async function runPruneScript(script, stubGhBody) {
  const binDir = await mkdtemp(join(tmpdir(), "ghcr-cleanup-test-"));
  const ghPath = join(binDir, "gh");
  const logPath = join(binDir, "deletes.log");
  try {
    await writeFile(ghPath, `#!/usr/bin/env bash\nset -euo pipefail\n${stubGhBody}\n`, "utf8");
    await chmod(ghPath, 0o755);
    const result = spawnSync("bash", ["-c", script], {
      encoding: "utf8",
      env: {
        PATH: `${binDir}:${process.env.PATH ?? "/usr/bin:/bin"}`,
        OWNER: "aquilaxk",
        PACKAGE: "easysubway-backend",
        DELETE_LOG: logPath,
      },
    });
    let deleted = [];
    try {
      deleted = (await readFile(logPath, "utf8")).trim().split("\n").filter(Boolean);
    } catch {
      deleted = [];
    }
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, deleted };
  } finally {
    await rm(binDir, { recursive: true, force: true });
  }
}

test("actions-storage-cleanup uses only built-in github.token with least-privilege permissions and timeouts", async () => {
  const text = await readFile(WORKFLOW_URL, "utf8");
  assert.match(text, /^permissions:\s*\{\}$/m);
  assert.doesNotMatch(text, /GHCR_CLEANUP_PAT/);
  assert.doesNotMatch(text, /secrets\./);
  assert.equal((text.match(/GH_TOKEN: \$\{\{ github\.token \}\}/g) ?? []).length, 2);
  assert.equal((text.match(/^\s{4}timeout-minutes:\s+\d+$/gm) ?? []).length, 2);
  assert.match(text, /cleanup-pr-caches:[\s\S]*?permissions:\s*\n\s*actions: write/);
  assert.match(text, /cleanup-ghcr-backend-images:[\s\S]*?permissions:\s*\n\s*packages: write/);
});

test("actions-storage-cleanup fails loudly on GHCR API errors instead of swallowing failures", async () => {
  const text = await readFile(WORKFLOW_URL, "utf8");
  assert.doesNotMatch(text, /\|\|\s*true\b/);
  assert.match(text, /::error title=GHCR cleanup::versions 조회 실패:/);
  assert.match(text, /::error title=GHCR cleanup::failed to delete /);
  assert.match(text, /if \[ "\$\{failed\}" -gt 0 \]; then[\s\S]*?exit 1/);
  assert.match(text, /if \[ "\$\{index\}" -le 10 \]; then/);
});

test("GHCR cleanup script keeps newest 10 versions and deletes older versions", async () => {
  const script = extractGhcrPruneScript(await readFile(WORKFLOW_URL, "utf8"));
  const result = await runPruneScript(
    script,
    `if [[ "$1" == "api" && "$2" == "-X" && "$3" == "DELETE" ]]; then
  echo "$4" >> "$DELETE_LOG"
  exit 0
fi
printf '%s\\n' 112 111 110 109 108 107 106 105 104 103 102 101`,
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(result.deleted, [
    "/users/aquilaxk/packages/container/easysubway-backend/versions/102",
    "/users/aquilaxk/packages/container/easysubway-backend/versions/101",
  ]);
});

test("GHCR cleanup script exits 0 with notice when no versions exist", async () => {
  const script = extractGhcrPruneScript(await readFile(WORKFLOW_URL, "utf8"));
  const result = await runPruneScript(script, "exit 0");
  assert.equal(result.status, 0);
  assert.match(result.stdout, /::notice title=GHCR cleanup::no easysubway-backend versions to prune\./);
  assert.deepEqual(result.deleted, []);
});

test("GHCR cleanup script fails non-zero on versions list API error", async () => {
  const script = extractGhcrPruneScript(await readFile(WORKFLOW_URL, "utf8"));
  const result = await runPruneScript(script, `echo "gh: Forbidden (HTTP 403)" >&2; exit 1`);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /::error title=GHCR cleanup::versions 조회 실패:.*HTTP 403/);
});

test("GHCR cleanup script tolerates 404 delete races but fails on non-404 delete errors", async () => {
  const script = extractGhcrPruneScript(await readFile(WORKFLOW_URL, "utf8"));
  const raceResult = await runPruneScript(
    script,
    `if [[ "$1" == "api" && "$2" == "-X" && "$3" == "DELETE" ]]; then
  echo "gh: Not Found (HTTP 404)" >&2
  exit 1
fi
printf '%s\\n' 11 10 9 8 7 6 5 4 3 2 1`,
  );
  assert.equal(raceResult.status, 0);
  assert.match(raceResult.stdout, /::notice title=GHCR cleanup::easysubway-backend version 1 already deleted/);

  const errorResult = await runPruneScript(
    script,
    `if [[ "$1" == "api" && "$2" == "-X" && "$3" == "DELETE" ]]; then
  if [[ "$4" == */versions/2 ]]; then
    echo "gh: Forbidden (HTTP 403)" >&2
    exit 1
  fi
  echo "$4" >> "$DELETE_LOG"
  exit 0
fi
printf '%s\\n' 12 11 10 9 8 7 6 5 4 3 2 1`,
  );
  assert.equal(errorResult.status, 1);
  assert.match(errorResult.stdout, /::error title=GHCR cleanup::failed to delete easysubway-backend version 2:.*HTTP 403/);
  assert.match(errorResult.stdout, /::error title=GHCR cleanup::1 version deletion\(s\) failed\./);
  assert.deepEqual(errorResult.deleted, [
    "/users/aquilaxk/packages/container/easysubway-backend/versions/1",
  ]);
});
