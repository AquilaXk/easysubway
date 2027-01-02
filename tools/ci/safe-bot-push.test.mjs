import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  SAFE_BOT_PUSH_ERROR_CODES,
  SafeBotPushError,
  parseBoundPaths,
  parseSafeBotPushArgs,
  resolveGitExecutable,
  safeBotPush,
} from "./safe-bot-push.mjs";

const CLI_PATH = fileURLToPath(new URL("./safe-bot-push.mjs", import.meta.url));
const GIT = resolveGitExecutable();

function git(cwd, ...args) {
  const res = spawnSync(GIT, args, { cwd, encoding: "utf8" });
  assert.equal(res.status, 0, `git ${args.join(" ")} failed: ${res.stderr}`);
  return res.stdout.trim();
}

function writeRel(root, rel, content) {
  const full = path.join(root, rel);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content, "utf8");
}

function createRepoFixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), "safe-bot-push-"));
  const remote = path.join(root, "remote.git");
  const bot = path.join(root, "bot");
  const peer = path.join(root, "peer");
  mkdirSync(remote, { recursive: true });
  git(remote, "init", "--bare", "-q", "-b", "main");

  git(root, "clone", "-q", remote, bot);
  git(bot, "config", "user.name", "bot");
  git(bot, "config", "user.email", "bot@example.invalid");
  writeRel(bot, "tools/datapack/release/source-snapshots.json", '[{"id":"snap-1"}]\n');
  writeRel(bot, "tools/datapack/source-inventory.json", '{"sources":[]}\n');
  writeRel(bot, "infra/gitops/base/deployment.yaml", "image: v1\n");
  writeRel(bot, "apps/mobile/README.md", "mobile v1\n");
  git(bot, "add", ".");
  git(bot, "commit", "-q", "-m", "initial commit");
  git(bot, "push", "-q", "origin", "HEAD:main");

  git(root, "clone", "-q", remote, peer);
  git(peer, "config", "user.name", "peer");
  git(peer, "config", "user.email", "peer@example.invalid");

  const baseSha = git(bot, "rev-parse", "HEAD");
  return { root, remote, bot, peer, baseSha };
}

test("parseSafeBotPushArgs validates inputs and rejects malformed SHAs, pathspecs, and bounds", () => {
  const sha = "a".repeat(40);
  const parsed = parseSafeBotPushArgs([
    "--base-sha",
    sha,
    "--bound-paths",
    "tools/datapack/sources,tools/datapack/release/source-snapshots.json",
    "--max-attempts",
    "3",
    "--backoff-base-ms",
    "0",
  ]);
  assert.equal(parsed.baseSha, sha);
  assert.deepEqual(parsed.boundPaths, [
    "tools/datapack/release/source-snapshots.json",
    "tools/datapack/sources",
  ]);
  assert.equal(parsed.maxAttempts, 3);
  assert.equal(parsed.backoffBaseMs, 0);

  assert.throws(
    () => parseSafeBotPushArgs(["--base-sha", "not-a-sha", "--bound-paths", "a"]),
    (err) => err instanceof SafeBotPushError && err.code === SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS,
  );
  assert.throws(
    () => parseBoundPaths("../escape.json"),
    (err) => err instanceof SafeBotPushError && err.code === SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS,
  );
  assert.throws(
    () => parseBoundPaths("tools/a;rm -rf /"),
    (err) => err instanceof SafeBotPushError && err.code === SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS,
  );
  assert.throws(
    () => parseSafeBotPushArgs(["--base-sha", sha, "--bound-paths", "a", "--max-attempts", "99"]),
    (err) => err instanceof SafeBotPushError && err.code === SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS,
  );
});

test("pushes directly when origin/main matches baseSha", async () => {
  const { root, remote, bot, baseSha } = createRepoFixture();
  try {
    writeRel(bot, "tools/datapack/release/source-snapshots.json", '[{"id":"snap-1"},{"id":"snap-2"}]\n');
    git(bot, "add", "tools/datapack/release/source-snapshots.json");
    git(bot, "commit", "-q", "-m", "bot update");
    const outputFile = path.join(root, "github-output.txt");
    const reverifyMarker = path.join(root, "reverify-ran.txt");

    const result = await safeBotPush({
      baseSha,
      boundPaths: ["tools/datapack/release/source-snapshots.json"],
      reverifyCmd: `echo ran > "${reverifyMarker}"`,
      githubOutput: outputFile,
      backoffBaseMs: 0,
      cwd: bot,
    });

    assert.equal(result.pushed, true);
    assert.equal(result.rebased, false);
    assert.equal(result.reason, "PUSHED");
    assert.equal(result.attempts, 1);
    assert.equal(result.baseSha, baseSha);
    assert.equal(git(remote, "rev-parse", "refs/heads/main"), result.headSha);

    const ghOut = readFileSync(outputFile, "utf8");
    assert.match(ghOut, /^pushed=true$/mu);
    assert.match(ghOut, /^rebased=false$/mu);
    assert.match(ghOut, /^reason=PUSHED$/mu);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("rebases, runs reverify-cmd + allowed-paths check, and pushes when origin/main moves on disjoint paths", async () => {
  const { root, remote, bot, peer, baseSha } = createRepoFixture();
  try {
    // Bot commits its bound update based on baseSha
    writeRel(bot, "tools/datapack/release/source-snapshots.json", '[{"id":"snap-1"},{"id":"snap-2"}]\n');
    git(bot, "add", "tools/datapack/release/source-snapshots.json");
    git(bot, "commit", "-q", "-m", "bot update");

    // Concurrent unrelated commit lands on origin/main (e.g., infra/gitops/** and apps/mobile/**)
    writeRel(peer, "infra/gitops/base/deployment.yaml", "image: v2\n");
    writeRel(peer, "apps/mobile/README.md", "mobile v2\n");
    git(peer, "add", "infra/gitops/base/deployment.yaml", "apps/mobile/README.md");
    git(peer, "commit", "-q", "-m", "unrelated gitops and mobile update");
    git(peer, "push", "-q", "origin", "HEAD:main");
    const newMainSha = git(peer, "rev-parse", "HEAD");

    const allowedFile = path.join(root, "allowed.txt");
    writeFileSync(allowedFile, "tools/datapack/release/source-snapshots.json\n", "utf8");
    const reverifyLog = path.join(root, "reverify.env");
    const outputFile = path.join(root, "github-output.txt");

    const cli = spawnSync(
      process.execPath,
      [
        CLI_PATH,
        "--base-sha",
        baseSha,
        "--bound-paths",
        "tools/datapack/release/source-snapshots.json,tools/datapack/source-inventory.json,tools/datapack/sources",
        "--allowed-paths-file",
        allowedFile,
        "--reverify-cmd",
        `printf '%s|%s|%s\\n' "$SAFE_BOT_PUSH_ORIGINAL_BASE_SHA" "$SAFE_BOT_PUSH_BASE_SHA" "$SAFE_BOT_PUSH_HEAD_SHA" > "${reverifyLog}"`,
        "--github-output",
        outputFile,
        "--backoff-base-ms",
        "0",
      ],
      { cwd: bot, encoding: "utf8" },
    );

    assert.equal(cli.status, 0, cli.stderr);
    const result = JSON.parse(cli.stdout);
    assert.equal(result.pushed, true);
    assert.equal(result.rebased, true);
    assert.equal(result.reason, "REBASED_AND_PUSHED");
    assert.equal(result.baseSha, newMainSha);
    assert.equal(git(remote, "rev-parse", "refs/heads/main"), result.headSha);
    assert.equal(git(bot, "rev-parse", "HEAD~1"), newMainSha);

    const [origSha, rebasedBase, rebasedHead] = readFileSync(reverifyLog, "utf8").trim().split("|");
    assert.equal(origSha, baseSha);
    assert.equal(rebasedBase, newMainSha);
    assert.equal(rebasedHead, result.headSha);

    const ghOut = readFileSync(outputFile, "utf8");
    assert.match(ghOut, /^pushed=true$/mu);
    assert.match(ghOut, /^rebased=true$/mu);
    assert.match(ghOut, /^reason=REBASED_AND_PUSHED$/mu);
    assert.match(ghOut, new RegExp(`^base_sha=${newMainSha}$`, "mu"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("fails closed (pushed=false, BOUND_PATHS_CHANGED) without rebasing when origin/main changed any bound path", async () => {
  const { root, remote, bot, peer, baseSha } = createRepoFixture();
  try {
    writeRel(bot, "tools/datapack/release/source-snapshots.json", '[{"id":"snap-bot"}]\n');
    git(bot, "add", "tools/datapack/release/source-snapshots.json");
    git(bot, "commit", "-q", "-m", "bot update");
    const botHead = git(bot, "rev-parse", "HEAD");

    // Another workflow updates a bound path on origin/main
    writeRel(peer, "tools/datapack/source-inventory.json", '{"sources":["new"]}\n');
    git(peer, "add", "tools/datapack/source-inventory.json");
    git(peer, "commit", "-q", "-m", "inventory update on main");
    git(peer, "push", "-q", "origin", "HEAD:main");
    const peerHead = git(peer, "rev-parse", "HEAD");

    const outputFile = path.join(root, "github-output.txt");
    const result = await safeBotPush({
      baseSha,
      boundPaths: [
        "tools/datapack/release/source-snapshots.json",
        "tools/datapack/source-inventory.json",
        "tools/datapack/sources",
      ],
      githubOutput: outputFile,
      backoffBaseMs: 0,
      cwd: bot,
    });

    assert.equal(result.pushed, false);
    assert.equal(result.rebased, false);
    assert.equal(result.reason, "BOUND_PATHS_CHANGED:tools/datapack/source-inventory.json");
    assert.deepEqual(result.changedBoundPaths, ["tools/datapack/source-inventory.json"]);
    assert.equal(git(bot, "rev-parse", "HEAD"), botHead, "must not rebase when bound paths changed");
    assert.equal(git(remote, "rev-parse", "refs/heads/main"), peerHead, "remote main must remain untouched");

    const ghOut = readFileSync(outputFile, "utf8");
    assert.match(ghOut, /^pushed=false$/mu);
    assert.match(ghOut, /^reason=BOUND_PATHS_CHANGED:tools\/datapack\/source-inventory\.json$/mu);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("aborts rebase cleanly and returns REBASE_CONFLICT when disjoint-path rebase conflicts", async () => {
  const { root, remote, bot, peer, baseSha } = createRepoFixture();
  try {
    // Bot edits an unbound file that also changes on origin/main (conflict!)
    writeRel(bot, "apps/mobile/README.md", "bot version\n");
    git(bot, "add", "apps/mobile/README.md");
    git(bot, "commit", "-q", "-m", "bot edit");

    writeRel(peer, "apps/mobile/README.md", "peer conflicting version\n");
    git(peer, "add", "apps/mobile/README.md");
    git(peer, "commit", "-q", "-m", "peer conflicting edit");
    git(peer, "push", "-q", "origin", "HEAD:main");
    const peerHead = git(peer, "rev-parse", "HEAD");

    const result = await safeBotPush({
      baseSha,
      boundPaths: ["tools/datapack/release/source-snapshots.json"],
      backoffBaseMs: 0,
      cwd: bot,
    });

    assert.equal(result.pushed, false);
    assert.equal(result.rebased, false);
    assert.equal(result.reason, "REBASE_CONFLICT");
    assert.equal(git(bot, "status", "--porcelain"), "", "working tree must be clean after rebase --abort");
    assert.equal(git(remote, "rev-parse", "refs/heads/main"), peerHead);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("fails closed with error when reverify-cmd fails or allowed-paths is violated after rebase", async () => {
  const { root, remote, bot, peer, baseSha } = createRepoFixture();
  try {
    writeRel(bot, "tools/datapack/release/source-snapshots.json", '[{"id":"snap-bot"}]\n');
    git(bot, "add", "tools/datapack/release/source-snapshots.json");
    git(bot, "commit", "-q", "-m", "bot update");

    writeRel(peer, "infra/gitops/base/deployment.yaml", "image: v3\n");
    git(peer, "add", "infra/gitops/base/deployment.yaml");
    git(peer, "commit", "-q", "-m", "disjoint peer commit");
    git(peer, "push", "-q", "origin", "HEAD:main");
    const peerHead = git(peer, "rev-parse", "HEAD");

    // 1. Disallowed path triggers ALLOWED_PATHS_VIOLATION before push
    await assert.rejects(
      () => safeBotPush({
        baseSha,
        boundPaths: ["tools/datapack/release/source-snapshots.json"],
        allowedPaths: ["tools/datapack/source-inventory.json"],
        backoffBaseMs: 0,
        cwd: bot,
      }),
      (err) => err instanceof SafeBotPushError && err.code === SAFE_BOT_PUSH_ERROR_CODES.ALLOWED_PATHS_VIOLATION,
    );
    assert.equal(git(remote, "rev-parse", "refs/heads/main"), peerHead);

    // 2. Failing reverifyCmd triggers REVERIFY_FAILED before push
    writeRel(peer, "infra/gitops/base/deployment.yaml", "image: v4\n");
    git(peer, "add", "infra/gitops/base/deployment.yaml");
    git(peer, "commit", "-q", "-m", "second disjoint commit");
    git(peer, "push", "-q", "origin", "HEAD:main");
    const peerHead2 = git(peer, "rev-parse", "HEAD");

    await assert.rejects(
      () => safeBotPush({
        baseSha,
        boundPaths: ["tools/datapack/release/source-snapshots.json"],
        reverifyCmd: 'echo "gate rejected" >&2; exit 1',
        backoffBaseMs: 0,
        cwd: bot,
      }),
      (err) => err instanceof SafeBotPushError && err.code === SAFE_BOT_PUSH_ERROR_CODES.REVERIFY_FAILED,
    );
    assert.equal(git(remote, "rev-parse", "refs/heads/main"), peerHead2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("retries push race when a concurrent disjoint commit lands between rebase and push", async () => {
  const { root, remote, bot, peer, baseSha } = createRepoFixture();
  try {
    writeRel(bot, "tools/datapack/release/source-snapshots.json", '[{"id":"snap-race"}]\n');
    git(bot, "add", "tools/datapack/release/source-snapshots.json");
    git(bot, "commit", "-q", "-m", "bot commit");

    // Pre-receive hook on bare remote injects one concurrent disjoint commit on the first push attempt
    const markerFile = path.join(root, "race-once.done");
    const hooksDir = path.join(remote, "hooks");
    mkdirSync(hooksDir, { recursive: true });
    git(remote, "config", "core.hooksPath", hooksDir);
    const hookPath = path.join(hooksDir, "pre-receive");
    writeFileSync(
      hookPath,
      `#!/bin/bash
set -euo pipefail
if [[ ! -f "${markerFile}" ]]; then
  touch "${markerFile}"
  (
    unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_OBJECT_DIRECTORY GIT_QUARANTINE_PATH
    cd "${peer}"
    printf 'race-move\\n' > infra/gitops/base/deployment.yaml
    "${GIT}" add infra/gitops/base/deployment.yaml
    "${GIT}" commit -q -m "concurrent race commit"
    "${GIT}" push -q origin HEAD:main
  )
  echo "simulated concurrent non-fast-forward rejection" >&2
  exit 1
fi
exit 0
`,
      "utf8",
    );
    chmodSync(hookPath, 0o755);

    const result = await safeBotPush({
      baseSha,
      boundPaths: ["tools/datapack/release/source-snapshots.json"],
      maxAttempts: 5,
      backoffBaseMs: 0,
      cwd: bot,
    });

    assert.equal(result.pushed, true);
    assert.equal(result.rebased, true);
    assert.equal(result.reason, "REBASED_AND_PUSHED");
    assert.equal(result.attempts, 2);
    assert.equal(git(remote, "rev-parse", "refs/heads/main"), result.headSha);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
