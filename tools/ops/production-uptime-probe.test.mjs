import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import http from "node:http";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { jobBlock, runScript, stepBlock } from "../ci/lib/workflow-blocks.mjs";

import {
  BLOCKED_PATHS,
  DEFAULT_PUBLIC_API_BASE_URL,
  MAX_PROBE_BODY_BYTES,
  READINESS_PATH,
  parseCliArgs,
  renderProbeSummaryMarkdown,
  runProductionUptimeProbe,
  validateBaseUrl,
} from "./production-uptime-probe.mjs";

const execFileAsync = promisify(execFile);
const root = path.resolve(import.meta.dirname, "../..");
const scriptPath = path.join(root, "tools/ops/production-uptime-probe.mjs");
const readRepo = (rel) => readFileSync(path.join(root, rel), "utf8");

async function withEdgeServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    return await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("validateBaseUrl enforces https by default and rejects credentials, query, and non-loopback http", () => {
  assert.equal(validateBaseUrl("https://easysubway-api.aquilaxk.site/"), "https://easysubway-api.aquilaxk.site");
  assert.equal(
    validateBaseUrl("http://127.0.0.1:8080/", { allowLoopbackHttp: true }),
    "http://127.0.0.1:8080",
  );
  assert.throws(() => validateBaseUrl("http://127.0.0.1:8080"), /E_PROBE_INVALID_URL/);
  assert.throws(() => validateBaseUrl("http://example.invalid", { allowLoopbackHttp: true }), /E_PROBE_INVALID_URL/);
  assert.throws(() => validateBaseUrl("https://user:pass@easysubway-api.aquilaxk.site"), /userinfo/);
  assert.throws(() => validateBaseUrl("https://easysubway-api.aquilaxk.site?x=1"), /query or fragment/);
  assert.throws(() => validateBaseUrl(""), /non-empty URL/);
});

test("production-uptime-probe CLI passes on healthy readiness + 404 blocked paths and writes report and summary", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "uptime-probe-pass-"));
  try {
    await withEdgeServer((req, res) => {
      if (req.url === READINESS_PATH) {
        res.writeHead(200, {
          "content-type": "application/json",
          "cache-control": "public, max-age=1",
        });
        res.end(JSON.stringify({ status: "UP" }));
        return;
      }
      if (BLOCKED_PATHS.includes(req.url)) {
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("Not Found");
        return;
      }
      res.writeHead(500);
      res.end("unexpected");
    }, async (baseUrl) => {
      const outputPath = path.join(dir, "report.json");
      const summaryPath = path.join(dir, "summary.md");
      const { stdout } = await execFileAsync(
        process.execPath,
        [
          scriptPath,
          "--base-url",
          baseUrl,
          "--allow-loopback-http",
          "--retries",
          "2",
          "--retry-delay-ms",
          "0",
          "--timeout-ms",
          "2000",
          "--output",
          outputPath,
          "--summary",
          summaryPath,
        ],
        { encoding: "utf8" },
      );
      const report = JSON.parse(readFileSync(outputPath, "utf8"));
      assert.equal(report.status, "PASS");
      assert.equal(report.readiness.ok, true);
      assert.equal(report.readiness.httpStatus, 200);
      assert.equal(report.readiness.cacheControl, "public, max-age=1");
      assert.equal(report.blockedChecks.length, 3);
      assert.ok(report.blockedChecks.every((check) => check.ok && check.httpStatus === 404));
      assert.equal(JSON.parse(stdout).status, "PASS");
      const summary = readFileSync(summaryPath, "utf8");
      assert.match(summary, /Production Uptime Probe \(PASS\)/);
      assert.match(summary, /\/actuator\/prometheus/);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("runProductionUptimeProbe retries transient 503 readiness and transient 502 blocked path responses", async () => {
  const hits = new Map();
  await withEdgeServer((req, res) => {
    const count = (hits.get(req.url) ?? 0) + 1;
    hits.set(req.url, count);
    if (req.url === READINESS_PATH) {
      if (count === 1) {
        res.writeHead(503, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "DOWN" }));
        return;
      }
      res.writeHead(200, {
        "content-type": "application/json",
        "cache-control": "public, max-age=1",
      });
      res.end(JSON.stringify({ status: "UP" }));
      return;
    }
    if (req.url === "/actuator/prometheus" && count === 1) {
      res.writeHead(502);
      res.end("bad gateway");
      return;
    }
    res.writeHead(404);
    res.end("not found");
  }, async (baseUrl) => {
    const report = await runProductionUptimeProbe({
      baseUrl,
      allowLoopbackHttp: true,
      retries: 3,
      retryDelayMs: 0,
      timeoutMs: 2000,
    });
    assert.equal(report.status, "PASS");
    assert.equal(report.readiness.attempts, 2);
    assert.equal(report.blockedChecks[0].attempts, 2);
  });
});

test("runProductionUptimeProbe fails closed on non-UP status, wrong Cache-Control, malformed JSON, oversized body, or exposed blocked path", async () => {
  const failureCases = [
    {
      name: "readiness DOWN",
      handler: (req, res) => {
        if (req.url === READINESS_PATH) {
          res.writeHead(200, { "cache-control": "public, max-age=1" });
          res.end(JSON.stringify({ status: "DOWN" }));
        } else {
          res.writeHead(404);
          res.end();
        }
      },
      pattern: /expected readiness status 'UP'/,
    },
    {
      name: "missing Cache-Control",
      handler: (req, res) => {
        if (req.url === READINESS_PATH) {
          res.writeHead(200, { "cache-control": "no-store" });
          res.end(JSON.stringify({ status: "UP" }));
        } else {
          res.writeHead(404);
          res.end();
        }
      },
      pattern: /expected Cache-Control 'public, max-age=1'/,
    },
    {
      name: "malformed JSON",
      handler: (req, res) => {
        if (req.url === READINESS_PATH) {
          res.writeHead(200, { "cache-control": "public, max-age=1" });
          res.end("{not-json");
        } else {
          res.writeHead(404);
          res.end();
        }
      },
      pattern: /not valid JSON/,
    },
    {
      name: "oversized response body",
      handler: (req, res) => {
        if (req.url === READINESS_PATH) {
          res.writeHead(200, { "cache-control": "public, max-age=1" });
          res.end("A".repeat(MAX_PROBE_BODY_BYTES + 256));
        } else {
          res.writeHead(404);
          res.end();
        }
      },
      pattern: /E_PROBE_BODY_TOO_LARGE/,
    },
    {
      name: "exposed /actuator/prometheus returns 200",
      handler: (req, res) => {
        if (req.url === READINESS_PATH) {
          res.writeHead(200, { "cache-control": "public, max-age=1" });
          res.end(JSON.stringify({ status: "UP" }));
        } else if (req.url === "/actuator/prometheus") {
          res.writeHead(200);
          res.end("# HELP jvm_memory");
        } else {
          res.writeHead(404);
          res.end();
        }
      },
      pattern: /blocked path returned HTTP 200/,
    },
  ];

  for (const scenario of failureCases) {
    await withEdgeServer(scenario.handler, async (baseUrl) => {
      const report = await runProductionUptimeProbe({
        baseUrl,
        allowLoopbackHttp: true,
        retries: 1,
        retryDelayMs: 0,
        timeoutMs: 2000,
      });
      assert.equal(report.status, "FAIL", scenario.name);
      const summary = renderProbeSummaryMarkdown(report);
      assert.match(summary, scenario.pattern, scenario.name);
    });
  }
});

test("production-uptime-probe.yml aligns off-minute schedule, kill switches, minimal permissions, and homeserver-deploy edge parity", () => {
  const uptimeWorkflow = readRepo(".github/workflows/production-uptime-probe.yml");
  const deployWorkflow = readRepo(".github/workflows/homeserver-deploy.yml");

  assert.match(uptimeWorkflow, /cron:\s*"17 \*\/2 \* \* \*"/);
  assert.match(uptimeWorkflow, /workflow_dispatch:/);
  assert.match(uptimeWorkflow, /^permissions: \{\}$/m);
  assert.match(uptimeWorkflow, /group: production-uptime-probe\n  cancel-in-progress: false/);
  assert.match(uptimeWorkflow, /vars\.MONOREPO_SCHEDULED_AUTOMATION_ENABLED == 'true'/);
  assert.match(uptimeWorkflow, /vars\.PRODUCTION_UPTIME_PROBE_ENABLED != 'false'/);
  assert.match(uptimeWorkflow, /node tools\/ops\/production-uptime-probe\.mjs/);
  assert.match(uptimeWorkflow, new RegExp(`--base-url "${DEFAULT_PUBLIC_API_BASE_URL.replaceAll(".", "\\.")}"`));
  assert.match(uptimeWorkflow, /SLACK_CI_WEBHOOK_URL: \$\{\{ secrets\.SLACK_CI_WEBHOOK_URL \}\}/);
  assert.match(uptimeWorkflow, /if: \$\{\{ failure\(\) && env\.SLACK_CI_WEBHOOK_URL != '' \}\}/);
  assert.doesNotMatch(uptimeWorkflow, /if:[^\n]*secrets\./);

  // homeserver-deploy.yml의 배포 직후 라이브 프로브와 상시 uptime 프로브의 경로·기준 일치 확인
  assert.ok(deployWorkflow.includes(DEFAULT_PUBLIC_API_BASE_URL));
  assert.ok(deployWorkflow.includes(READINESS_PATH));
  for (const blockedPath of BLOCKED_PATHS) {
    assert.ok(deployWorkflow.includes(`"${blockedPath}"`), `homeserver-deploy.yml missing blocked path ${blockedPath}`);
  }

  // datapack CDN Cache Rule 스모크 계약 배선(수동 workflow_dispatch 또는 DATAPACK_CDN_CACHE_RULE_ENABLED 변수)
  assert.match(uptimeWorkflow, /check_datapack_cdn_cache:/);
  assert.match(uptimeWorkflow, /vars\.DATAPACK_CDN_CACHE_RULE_ENABLED == 'true'/);
  assert.match(uptimeWorkflow, /node tools\/ops\/datapack-cdn-cache-smoke\.mjs/);
  assert.match(uptimeWorkflow, /--base-url "https:\/\/datapack\.aquilaxk\.site"/);
  assert.doesNotMatch(uptimeWorkflow, /--observe-only/);
  assert.match(uptimeWorkflow, /datapack-cdn-cache-smoke\.json/);
});

test("probeBlockedPath fails immediately on intermittent 200 exposure without retrying, parseCliArgs rejects missing flag values, and markdown escapes pipes/newlines", async () => {
  let prometheusHits = 0;
  await withEdgeServer((req, res) => {
    if (req.url === READINESS_PATH) {
      res.writeHead(200, { "cache-control": "public, max-age=1" });
      res.end(JSON.stringify({ status: "UP" }));
      return;
    }
    if (req.url === "/actuator/prometheus") {
      prometheusHits += 1;
      // 1회차 노출(200) 후 2회차 404가 반환되더라도 재시도로 노출을 은폐하면 안 된다.
      res.writeHead(prometheusHits === 1 ? 200 : 404);
      res.end(prometheusHits === 1 ? "exposed" : "not found");
      return;
    }
    res.writeHead(404);
    res.end();
  }, async (baseUrl) => {
    const report = await runProductionUptimeProbe({
      baseUrl,
      allowLoopbackHttp: true,
      retries: 3,
      retryDelayMs: 0,
      timeoutMs: 2000,
    });
    assert.equal(report.status, "FAIL");
    assert.equal(prometheusHits, 1, "200 exposure on blocked path must fail on first attempt without retrying");
    assert.equal(report.blockedChecks[0].attempts, 1);
    assert.equal(report.blockedChecks[0].httpStatus, 200);
  });

  assert.throws(() => parseCliArgs(["--output"]), /E_PROBE_INVALID_ARG/);
  assert.throws(() => parseCliArgs(["--output", "--summary", "out.md"]), /E_PROBE_INVALID_ARG/);
  assert.throws(() => parseCliArgs(["--base-url", "--retries", "1"]), /E_PROBE_INVALID_ARG/);

  const summary = renderProbeSummaryMarkdown({
    status: "FAIL",
    baseUrl: DEFAULT_PUBLIC_API_BASE_URL,
    checkedAt: "2026-12-14T00:00:00.000Z",
    readiness: {
      path: READINESS_PATH,
      ok: false,
      httpStatus: 502,
      latencyMs: 12,
      attempts: 1,
      error: "bad | pipe\nnewline",
    },
    blockedChecks: [],
  });
  assert.match(summary, /bad \\\| pipe newline/);
});

test("backend-release-artifacts.yml separates sha-<commit> prebuild from CI-gated :main promotion without rebuilding", () => {
  const workflow = readRepo(".github/workflows/backend-release-artifacts.yml");

  assert.match(workflow, /promote_main:\n\s+description:/);
  assert.match(workflow, /sha_tag="\$\{repository\}:sha-\$\{GITHUB_SHA\}"/);
  assert.match(workflow, /echo "shaTag=\$\{sha_tag\}"/);
  assert.match(workflow, /name: Tag verified commit image \(sha-<commit>\)/);
  assert.ok(
    workflow.indexOf("name: Scan published backend OCI image with Trivy") <
      workflow.indexOf("name: Tag verified commit image (sha-<commit>)"),
    "sha-<commit> tag must only be published after Trivy image scan succeeds",
  );
  assert.match(workflow, /\n  promote-verified-image:\n/);
  assert.match(workflow, /needs: backend-release/);
  assert.match(workflow, /timeout-minutes:\s*85/);
  assert.match(workflow, /group: backend-image-promote-main\n\s+cancel-in-progress: false/);
  assert.match(workflow, /jq -r --arg sha "\$\{GITHUB_SHA\}"/);
  assert.doesNotMatch(workflow, /select\(\.head_sha == "'"\$\{GITHUB_SHA\}"'"/);
  assert.match(workflow, /superseded="true"/);
  assert.match(workflow, /check_workflow_status "backend-ci\.yml"/);
  assert.match(workflow, /check_workflow_status "security-scan\.yml"/);
  assert.match(workflow, /promotion blocked: backend-ci\.yml failed/);
  assert.match(workflow, /promotion blocked: security-scan\.yml failed/);
  assert.match(workflow, /git\/ref\/heads\/main/);
  assert.match(workflow, /docker buildx imagetools create --tag "\$\{main_tag\}" "\$\{IMAGE_SUBJECT\}"/);
  assert.match(workflow, /promoted :main digest mismatch/);
});

const EXPECTED_TAG_DIGEST = "sha256:e90dfa6377980e02a7c156bd13bf4fda112df856c8ba8f5544b35945c4c40aa4";
const TAG_SHA = "45a5d4e7f5cac4b90d38e70affb33cc22c3c5dca";
const TAG_WORKFLOW = readRepo(".github/workflows/backend-release-artifacts.yml");
const TAG_STEP_SCRIPT = runScript(
  stepBlock(jobBlock(TAG_WORKFLOW, "backend-release"), "Tag verified commit image (sha-<commit>)"),
);
const PROMOTE_STEP_SCRIPT = runScript(
  stepBlock(jobBlock(TAG_WORKFLOW, "promote-verified-image"), "Promote verified digest to :main alias"),
);

function runOciTagStep(script, failMode, { attempts = 3 } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "oci-tag-digest-"));
  try {
    const bin = path.join(root, "bin");
    mkdirSync(bin);
    const state = path.join(root, "state");
    mkdirSync(state);
    const calls = path.join(root, "docker-calls.log");
    writeFileSync(calls, "");
    writeFileSync(
      path.join(bin, "docker"),
      `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "$DOCKER_CALL_LOG"
if [ "$3" = "create" ]; then exit 0; fi
if [ "$3" != "inspect" ]; then echo "unexpected docker args: $*" >&2; exit 2; fi
tag=""
for arg in "$@"; do tag="$arg"; done
key="$(printf '%s' "$tag" | tr '/:' '__')"
count_file="$DOCKER_STATE_DIR/$key.count"
count=0
if [ -f "$count_file" ]; then count="$(cat "$count_file")"; fi
count=$((count + 1))
printf '%s\\n' "$count" > "$count_file"
case "$DOCKER_FAIL_MODE" in
  always_not_found) echo "ERROR: $tag: not found" >&2; exit 1 ;;
  main_always_mismatch)
    case "$tag" in
      *:main) printf '%s\\n' "sha256:0000000000000000000000000000000000000000000000000000000000000000"; exit 0 ;;
    esac ;;
esac
case "$tag" in
  *:sha-*)
    if [ "$count" -eq 1 ]; then echo "ERROR: $tag: not found" >&2; exit 1; fi
    printf '%s\\n' "$EXPECTED_DIGEST" ;;
  *:main)
    if [ "$count" -eq 1 ] && [ "$DOCKER_FAIL_MODE" = "recover" ]; then printf '%s\\n' "sha256:1111111111111111111111111111111111111111111111111111111111111111"; exit 0; fi
    printf '%s\\n' "$EXPECTED_DIGEST" ;;
  *) echo "unexpected tag $tag" >&2; exit 2 ;;
esac
`,
    );
    chmodSync(path.join(bin, "docker"), 0o755);
    const result = spawnSync("bash", ["-c", script], {
      cwd: root,
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH ?? "/usr/bin:/bin"}`,
        DOCKER_CALL_LOG: calls,
        DOCKER_STATE_DIR: state,
        DOCKER_FAIL_MODE: failMode,
        EXPECTED_DIGEST: EXPECTED_TAG_DIGEST,
        IMAGE_SUBJECT: `ghcr.io/aquilaxk/easysubway-backend@${EXPECTED_TAG_DIGEST}`,
        IMAGE_DIGEST: EXPECTED_TAG_DIGEST,
        SHA_TAG: `ghcr.io/aquilaxk/easysubway-backend:sha-${TAG_SHA}`,
        OCI_TAG_INSPECT_ATTEMPTS: String(attempts),
        OCI_TAG_INSPECT_INTERVAL_SECONDS: "0",
      },
      encoding: "utf8",
    });
    const dockerCalls = readFileSync(calls, "utf8").trimEnd().split("\n").filter(Boolean);
    return { result, dockerCalls };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("sha 태그와 :main 승격은 GHCR 태그 전파 지연을 bounded 재시도로 통과한다", () => {
  const tagRun = runOciTagStep(TAG_STEP_SCRIPT, "recover");
  assert.equal(tagRun.result.status, 0, tagRun.result.stderr);
  assert.match(tagRun.result.stdout, new RegExp(`tagged verified commit image: .*sha-${TAG_SHA} -> ${EXPECTED_TAG_DIGEST}`));
  assert.match(tagRun.result.stderr, /tag inspect failed for .*not found/);
  assert.equal(tagRun.dockerCalls.length, 3);

  const promoteRun = runOciTagStep(PROMOTE_STEP_SCRIPT, "recover");
  assert.equal(promoteRun.result.status, 0, promoteRun.result.stderr);
  assert.match(promoteRun.result.stdout, new RegExp(`promoted verified digest: .*:main -> ${EXPECTED_TAG_DIGEST}`));
  assert.match(promoteRun.result.stderr, /promoted :main digest mismatch/);
  assert.equal(promoteRun.dockerCalls.length, 5);
});

test("sha 태그와 :main 승격은 재시도 뒤에도 불일치면 fail-closed로 실패한다", () => {
  const missing = runOciTagStep(TAG_STEP_SCRIPT, "always_not_found", { attempts: 3 });
  assert.notEqual(missing.result.status, 0);
  assert.match(missing.result.stderr, /tag digest verification failed for .*expected sha256:/);
  assert.equal(missing.dockerCalls.length, 4);

  const mismatch = runOciTagStep(PROMOTE_STEP_SCRIPT, "main_always_mismatch", { attempts: 3 });
  assert.notEqual(mismatch.result.status, 0);
  assert.match(mismatch.result.stderr, /promoted :main digest mismatch/);
  assert.match(mismatch.result.stderr, /tag digest verification failed for .*:main/);
  assert.equal(mismatch.dockerCalls.length, 6);
});
