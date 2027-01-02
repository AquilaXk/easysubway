import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
import { createHash, generateKeyPairSync } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = new URL("../..", import.meta.url);
const rootDir = fileURLToPath(root);
const read = (relativePath) => readFileSync(new URL(relativePath, root), "utf8");
const helperPath = fileURLToPath(new URL("tools/deploy/homeserver-journey-helper.py", root));

function canonicalJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const entries = Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

function makeDescriptor({ activeFrom, freshUntil, keyId = "production-v1" }) {
  const payload = {
    schemaVersion: 2,
    artifactKind: "server-route-bundle-publication-descriptor",
    manifest: {
      activeFrom,
      freshUntil,
      keyId,
      releaseSequence: 196,
      bundleId: "nationwide-route-bundle-1",
    },
    publicationReceipt: {
      candidate: {
        signedManifestRawSha256: "a".repeat(64),
      },
      locator: {
        publicBaseUrl: "https://datapack.aquilaxk.site",
      },
    },
  };
  const descriptorSha256 = createHash("sha256").update(canonicalJson(payload), "utf8").digest("hex");
  return { ...payload, descriptorSha256 };
}

test("infra/homeserver/journey-profile-resource-policy.json matches the canonical RAPTOR resource policy SHA-256", () => {
  const policyRaw = read("infra/homeserver/journey-profile-resource-policy.json");
  const backendManifest = read("infra/homeserver/k3s/20-backend.yaml");
  const digest = createHash("sha256").update(policyRaw, "utf8").digest("hex");

  assert.equal(digest, "6fdecdfb0f7f00ff1987969b63045186e08bf43917757643ceda670394e6a4a2");
  assert.match(
    backendManifest,
    new RegExp(`name:\\s*EASYSUBWAY_JOURNEY_PROFILE_RESOURCE_POLICY_SHA256,\\s*value:\\s*${digest}`),
  );
});

test(".github/workflows/homeserver-deploy.yml enforces GitOps single-path commit deploy, fail-closed digest resolution, zero SSH/override, and Flux edge verification", () => {
  const workflow = read(".github/workflows/homeserver-deploy.yml");
  assert.match(workflow, /^permissions: \{\}$/m);
  assert.match(workflow, /\n    permissions:\n      actions: read\n      contents: write\n/);
  assert.match(workflow, /fetch-depth: 0/);
  assert.match(workflow, /persist-credentials: false/);
  assert.doesNotMatch(workflow, /tailscale\/github-action/);
  assert.doesNotMatch(workflow, /StrictHostKeyChecking|ssh-keyscan|\bssh\b|\bscp\b/);
  assert.doesNotMatch(workflow, /HOME_TAILSCALE_HOST|HOME_SSH_USER|HOME_SSH_PORT|HOME_SSH_KEY|HOME_KNOWN_HOSTS|HOME_APP_DIR|HOME_SERVER_ENV|HOME_GHCR_USERNAME|HOME_GHCR_TOKEN/);
  assert.doesNotMatch(workflow, /homeserver-k8s-deploy\.sh/);
  assert.doesNotMatch(workflow, /allow_flux_override|EASYSUBWAY_ALLOW_FLUX_OVERRIDE/);
  assert.doesNotMatch(workflow, /observability_enabled|EASYSUBWAY_K3S_OBSERVABILITY_ENABLED/);
  assert.match(workflow, /\^ghcr\\\.io\/aquilaxk\/easysubway-backend@sha256:\[a-f0-9\]\{64\}\$/);
  assert.match(workflow, /\/\/ empty/);
  assert.match(workflow, /options:\n\s+- "deploy"\n\s+- "rollback"/);
  assert.match(workflow, /\^\(main\|sha-\[a-f0-9\]\{40\}\)\$/);
  assert.match(workflow, /specify either non-default image_ref or explicit backend_image, not both/);
  assert.match(workflow, /route_bundle_descriptor_url cannot be combined with action=rollback/);
  assert.doesNotMatch(workflow, /if \[\[ "\$\{TRIGGERING_ACTOR\}" != "github-actions\[bot\]" \]\]; then/);
  assert.doesNotMatch(workflow, /TRIGGERING_ACTOR.*!= "github-actions\[bot\]" && "\$\{INPUT_ACTION\}" == "deploy"/);
  assert.match(workflow, /workflows\/backend-ci\.yml\/runs\?branch=main&status=success&head_sha=[\s\S]*?\.status == null or \.status == "completed"[\s\S]*?\.conclusion == "success"/);
  assert.match(workflow, /workflows\/security-scan\.yml\/runs\?branch=main&status=success&head_sha=[\s\S]*?\.status == null or \.status == "completed"[\s\S]*?\.conclusion == "success"/);
  assert.match(workflow, /workflows\/backend-release-artifacts\.yml\/runs\?branch=main&status=success&head_sha=[\s\S]*?\.status == null or \.status == "completed"[\s\S]*?\.conclusion == "success"/);
  assert.doesNotMatch(workflow, /EASYSUBWAY_RELEASE_ARTIFACTS_READ_TOKEN/);
  assert.match(workflow, /- name: Resolve immutable backend image digest[\s\S]*?GH_TOKEN: \$\{\{ github\.token \}\}/);
  assert.match(workflow, /node tools\/ci\/refresh-gitops-journey-runtime\.mjs --resolve-previous-digest --repo-root \./);
  assert.match(workflow, /"tools\/ci\/refresh-gitops-journey-runtime\.mjs"/);
  assert.match(workflow, /node tools\/platform\/validate-gitops-manifests\.mjs/);
  assert.match(workflow, /GH_TOKEN: \$\{\{ secrets\.AUTOMATION_PUSH_TOKEN \}\}/);
  assert.match(workflow, /git push origin HEAD:main/);
  assert.match(workflow, /Wait for Flux reconciliation and verify live production edge/);
  assert.match(workflow, /FLUX_RECONCILE_SETTLE_SECONDS: "150"/);
  assert.match(workflow, /grep -Eq '"status"\[\[:space:\]\]\*:\[\[:space:\]\]\*"UP"'/);
  assert.match(workflow, /for blocked_path in "\/actuator\/prometheus" "\/actuator" "\/internal\/probe"; do/);
  assert.match(workflow, /Clean up temporary release metadata[\s\S]*if: always\(\)/);
});

test(".github/workflows/homeserver-deploy.yml Resolve step enforces backend-ci and security-scan on image_ref and blocks unverified bot backend_image bypass", () => {
  const workflow = read(".github/workflows/homeserver-deploy.yml");
  const stepStart = workflow.indexOf("      - name: Resolve immutable backend image digest\n");
  assert.notEqual(stepStart, -1, "Resolve step missing");
  const nextStep = workflow.indexOf("\n      - name: ", stepStart + 1);
  const stepBody = workflow.slice(stepStart, nextStep === -1 ? workflow.length : nextStep);
  const runMarker = "\n        run: |\n";
  const runStart = stepBody.indexOf(runMarker);
  assert.notEqual(runStart, -1, "Resolve run block missing");
  const resolveScript = stepBody
    .slice(runStart + runMarker.length)
    .split("\n")
    .map((line) => line.replace(/^ {10}/u, ""))
    .join("\n");

  const targetSha = "a".repeat(40);
  const ancestorSha = "b".repeat(40);
  const targetDigest = `ghcr.io/aquilaxk/easysubway-backend@sha256:${"1".repeat(64)}`;
  const ancestorDigest = `ghcr.io/aquilaxk/easysubway-backend@sha256:${"2".repeat(64)}`;
  const unknownDigest = `ghcr.io/aquilaxk/easysubway-backend@sha256:${"f".repeat(64)}`;

  const runResolve = ({
    actor = "github-actions[bot]",
    action = "deploy",
    imageRef = `sha-${targetSha}`,
    backendImage = "",
    ciBySha = { [targetSha]: [{ id: 101, head_sha: targetSha, head_branch: "main", status: "completed", conclusion: "success" }] },
    secBySha = { [targetSha]: [{ id: 201, head_sha: targetSha, head_branch: "main", status: "completed", conclusion: "success" }] },
    producerBySha = { [targetSha]: [{ id: 301, head_sha: targetSha, head_branch: "main", status: "completed", conclusion: "success" }] },
    recentProducers = [{ id: 302, head_sha: ancestorSha, head_branch: "main", status: "completed", conclusion: "success" }],
    imageByRunId = { 301: targetDigest, 302: ancestorDigest },
  } = {}) => {
    const dir = mkdtempSync(join(tmpdir(), "homeserver-resolve-step-"));
    try {
      const binDir = join(dir, "bin");
      const tempDir = join(dir, "temp");
      const outputFile = join(dir, "github-output");
      const stateFile = join(dir, "state.json");
      const ghDriver = join(dir, "gh-driver.mjs");
      mkdirSync(binDir, { recursive: true });
      mkdirSync(tempDir, { recursive: true });
      writeFileSync(outputFile, "", "utf8");
      writeFileSync(
        stateFile,
        JSON.stringify({ ciBySha, secBySha, producerBySha, recentProducers, imageByRunId }),
        "utf8",
      );
      writeFileSync(
        ghDriver,
        `import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const state = JSON.parse(readFileSync(process.env.MOCK_STATE, "utf8"));
const args = process.argv.slice(2);
if (args[0] !== "api") process.exit(2);
const endpoint = args[1] ?? "";
const jqIdx = args.indexOf("--jq");
const jqFilter = jqIdx === -1 ? null : args[jqIdx + 1];

const respondJson = (obj) => {
  const raw = JSON.stringify(obj);
  if (!jqFilter) {
    process.stdout.write(raw);
    return;
  }
  const jq = spawnSync("jq", ["-r", jqFilter], { input: raw, encoding: "utf8" });
  if (jq.status !== 0) {
    process.stderr.write(jq.stderr);
    process.exit(jq.status ?? 1);
  }
  process.stdout.write(jq.stdout);
};

const shaMatch = /head_sha=([a-f0-9]{40})/u.exec(endpoint);
const sha = shaMatch ? shaMatch[1] : "";
if (endpoint.includes("/workflows/backend-ci.yml/runs")) {
  respondJson({ workflow_runs: state.ciBySha[sha] ?? [] });
} else if (endpoint.includes("/workflows/security-scan.yml/runs")) {
  respondJson({ workflow_runs: state.secBySha[sha] ?? [] });
} else if (endpoint.includes("/workflows/backend-release-artifacts.yml/runs")) {
  respondJson({ workflow_runs: sha ? (state.producerBySha[sha] ?? []) : state.recentProducers });
} else if (/\\/actions\\/runs\\/(\\d+)\\/artifacts$/u.test(endpoint)) {
  const runId = endpoint.match(/\\/actions\\/runs\\/(\\d+)\\/artifacts$/u)[1];
  const hasImg = Boolean(state.imageByRunId[runId]);
  respondJson({
    artifacts: hasImg
      ? [{ id: Number(runId) * 10, name: "easysubway-backend-release-" + runId, expired: false }]
      : [],
  });
} else if (/\\/actions\\/artifacts\\/(\\d+)\\/zip$/u.test(endpoint)) {
  const artifactId = Number(endpoint.match(/\\/actions\\/artifacts\\/(\\d+)\\/zip$/u)[1]);
  const runId = String(Math.floor(artifactId / 10));
  process.stdout.write("image=" + (state.imageByRunId[runId] ?? "") + "\\n");
} else {
  process.stderr.write("unexpected endpoint: " + endpoint + "\\n");
  process.exit(2);
}
`,
        "utf8",
      );
      writeFileSync(join(binDir, "gh"), `#!/bin/sh\nexec "${process.execPath}" "${ghDriver}" "$@"\n`, "utf8");
      writeFileSync(join(binDir, "unzip"), '#!/bin/sh\n# -p <zip> release-metadata.txt\ncat "$2"\n', "utf8");
      chmodSync(join(binDir, "gh"), 0o755);
      chmodSync(join(binDir, "unzip"), 0o755);

      const res = spawnSync("bash", ["-c", resolveScript], {
        encoding: "utf8",
        env: {
          PATH: `${binDir}:${process.env.PATH}`,
          GITHUB_REPOSITORY: "AquilaXk/easysubway",
          GITHUB_SHA: targetSha,
          GITHUB_OUTPUT: outputFile,
          RUNNER_TEMP: tempDir,
          MOCK_STATE: stateFile,
          TRIGGERING_ACTOR: actor,
          INPUT_ACTION: action,
          INPUT_IMAGE_REF: imageRef,
          INPUT_BACKEND_IMAGE: backendImage,
        },
      });
      const output = readFileSync(outputFile, "utf8");
      return { res, output };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  // 1. image_ref with both backend-ci and security-scan passing resolves digest cleanly.
  const ok = runResolve();
  assert.equal(ok.res.status, 0, ok.res.stderr);
  assert.match(ok.output, new RegExp(`^backend_image=${targetDigest}$`, "m"));

  // 2. image_ref fails closed when backend-ci is missing, failed, or in_progress.
  for (const [label, runs] of [
    ["missing", []],
    ["failed", [{ id: 102, head_sha: targetSha, head_branch: "main", status: "completed", conclusion: "failure" }]],
    ["in_progress", [{ id: 103, head_sha: targetSha, head_branch: "main", status: "in_progress", conclusion: null }]],
  ]) {
    const blocked = runResolve({ ciBySha: { [targetSha]: runs } });
    assert.notEqual(blocked.res.status, 0, `backend-ci ${label} must fail`);
    assert.match(blocked.res.stderr, /no successful Backend CI run found/, label);
  }

  // 3. image_ref fails closed when security-scan is missing, failed, or in_progress.
  for (const [label, runs] of [
    ["missing", []],
    ["failed", [{ id: 202, head_sha: targetSha, head_branch: "main", status: "completed", conclusion: "failure" }]],
    ["in_progress", [{ id: 203, head_sha: targetSha, head_branch: "main", status: "in_progress", conclusion: null }]],
  ]) {
    const blocked = runResolve({ secBySha: { [targetSha]: runs } });
    assert.notEqual(blocked.res.status, 0, `security-scan ${label} must fail`);
    assert.match(blocked.res.stderr, /no successful Security Scan run found/, label);
  }

  // 4. Bot explicit backend_image succeeds only when matched to a main producer run whose backend-ci & security-scan succeeded.
  const botVerified = runResolve({
    actor: "github-actions[bot]",
    imageRef: "main",
    backendImage: ancestorDigest,
    ciBySha: { [ancestorSha]: [{ id: 111, head_sha: ancestorSha, head_branch: "main", status: "completed", conclusion: "success" }] },
    secBySha: { [ancestorSha]: [{ id: 211, head_sha: ancestorSha, head_branch: "main", status: "completed", conclusion: "success" }] },
  });
  assert.equal(botVerified.res.status, 0, botVerified.res.stderr);
  assert.match(botVerified.output, new RegExp(`^backend_image=${ancestorDigest}$`, "m"));

  // 5. Bot explicit backend_image fails closed if producer commit lacks passing backend-ci or security-scan, or digest is unknown.
  const botNoCi = runResolve({
    actor: "github-actions[bot]",
    imageRef: "main",
    backendImage: ancestorDigest,
    ciBySha: { [ancestorSha]: [] },
    secBySha: { [ancestorSha]: [{ id: 211, head_sha: ancestorSha, head_branch: "main", status: "completed", conclusion: "success" }] },
  });
  assert.notEqual(botNoCi.res.status, 0);
  assert.match(botNoCi.res.stderr, /no successful Backend CI run found/);

  const botNoSec = runResolve({
    actor: "github-actions[bot]",
    imageRef: "main",
    backendImage: ancestorDigest,
    ciBySha: { [ancestorSha]: [{ id: 111, head_sha: ancestorSha, head_branch: "main", status: "completed", conclusion: "success" }] },
    secBySha: { [ancestorSha]: [{ id: 212, head_sha: ancestorSha, head_branch: "main", status: "completed", conclusion: "failure" }] },
  });
  assert.notEqual(botNoSec.res.status, 0);
  assert.match(botNoSec.res.stderr, /no successful Security Scan run found/);

  const botUnknown = runResolve({
    actor: "github-actions[bot]",
    imageRef: "main",
    backendImage: unknownDigest,
  });
  assert.notEqual(botUnknown.res.status, 0);
  assert.match(botUnknown.res.stderr, /did not match any recent verified Backend Immutable Image Producer run/);

  // 6. Owner explicit backend_image remains allowed as documented emergency override with audit notice.
  const ownerOverride = runResolve({
    actor: "AquilaXk",
    imageRef: "main",
    backendImage: unknownDigest,
  });
  assert.equal(ownerOverride.res.status, 0, ownerOverride.res.stderr);
  assert.match(ownerOverride.res.stdout, /Explicit digest override/);
  assert.match(ownerOverride.output, new RegExp(`^backend_image=${unknownDigest}$`, "m"));

  // 7. Default rollback (action=rollback, image_ref=main, backend_image="") resolves previous distinct digest from git history.
  // 실제 저장소 이력에 기대지 않는다: CI 얕은 체크아웃(fetch-depth 1)에서는 직전 다이제스트가 없어
  // GITOPS_ROLLBACK_TARGET_MISSING으로 깨졌다. 다이제스트 2개를 커밋한 임시 git 픽스처로 고정한다.
  const fixtureDir = mkdtempSync(join(tmpdir(), "homeserver-rollback-fixture-"));
  const rollbackOutput = join(fixtureDir, "github-output");
  try {
    const kustomizationRel = join("infra", "gitops", "base", "kustomization.yaml");
    mkdirSync(join(fixtureDir, "infra", "gitops", "base"), { recursive: true });
    mkdirSync(join(fixtureDir, "tools", "ci"), { recursive: true });
    mkdirSync(join(fixtureDir, "tools", "lib"), { recursive: true });
    cpSync(join(rootDir, "tools/ci/refresh-gitops-journey-runtime.mjs"), join(fixtureDir, "tools/ci/refresh-gitops-journey-runtime.mjs"));
    cpSync(join(rootDir, "tools/lib/is-main-module.mjs"), join(fixtureDir, "tools/lib/is-main-module.mjs"));
    const git = (...args) => {
      const r = spawnSync("git", args, { cwd: fixtureDir, encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
    };
    git("init", "--quiet");
    git("config", "user.email", "fixture@example.invalid");
    git("config", "user.name", "fixture");
    const writeDigest = (hex) => writeFileSync(join(fixtureDir, kustomizationRel),
      `images:\n  - name: __BACKEND_IMAGE__\n    newName: ghcr.io/aquilaxk/easysubway-backend\n    digest: sha256:${hex.repeat(64)}\n`, "utf8");
    writeDigest("3");
    git("add", ".");
    git("commit", "--quiet", "-m", "pin previous digest");
    writeDigest("4");
    git("add", ".");
    git("commit", "--quiet", "-m", "pin current digest");
    writeFileSync(rollbackOutput, "", "utf8");
    const rollbackRes = spawnSync("bash", ["-c", resolveScript], {
      cwd: fixtureDir,
      encoding: "utf8",
      env: {
        PATH: `${process.execPath.replace(/\/[^/]+$/, "")}:${process.env.PATH}`,
        GITHUB_REPOSITORY: "AquilaXk/easysubway",
        GITHUB_SHA: targetSha,
        GITHUB_OUTPUT: rollbackOutput,
        RUNNER_TEMP: fixtureDir,
        TRIGGERING_ACTOR: "AquilaXk",
        INPUT_ACTION: "rollback",
        INPUT_IMAGE_REF: "main",
        INPUT_BACKEND_IMAGE: "",
      },
    });
    assert.equal(rollbackRes.status, 0, rollbackRes.stderr);
    const rbOut = readFileSync(rollbackOutput, "utf8");
    assert.match(rbOut, /^deploy_action=rollback$/m);
    assert.match(rbOut, new RegExp(`^backend_image=ghcr\\.io/aquilaxk/easysubway-backend@sha256:${"3".repeat(64)}$`, "m"));
  } finally {
    rmSync(fixtureDir, { recursive: true, force: true });
  }
});

test(".github/workflows/homeserver-deploy.yml Wait for Flux reconciliation step verifies consecutive readiness UP + blocked 404 and fails closed on timeout or exposed path", async () => {
  const workflow = read(".github/workflows/homeserver-deploy.yml");
  const stepStart = workflow.indexOf("      - name: Wait for Flux reconciliation and verify live production edge\n");
  assert.notEqual(stepStart, -1, "Flux wait step missing");
  const nextStep = workflow.indexOf("\n      - name: ", stepStart + 1);
  const stepBody = workflow.slice(stepStart, nextStep === -1 ? workflow.length : nextStep);
  const runMarker = "\n        run: |\n";
  const waitScript = stepBody
    .slice(stepBody.indexOf(runMarker) + runMarker.length)
    .split("\n")
    .map((line) => line.replace(/^ {10}/u, ""))
    .join("\n");

  let mode = "ok";
  let readinessHits = 0;
  const server = createServer((req, res) => {
    if (req.url === "/actuator/health/readiness") {
      readinessHits += 1;
      if (mode === "flaky-then-ok" && readinessHits === 1) {
        res.writeHead(503, { "cache-control": "no-store" });
        res.end(JSON.stringify({ status: "OUT_OF_SERVICE" }));
        return;
      }
      if (mode === "down") {
        res.writeHead(503, { "cache-control": "no-store" });
        res.end(JSON.stringify({ status: "DOWN" }));
        return;
      }
      res.writeHead(200, { "cache-control": "public, max-age=1" });
      res.end(JSON.stringify({ status: "UP" }));
      return;
    }
    if (mode === "exposed-prom" && req.url === "/actuator/prometheus") {
      res.writeHead(200);
      res.end("leaked");
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const dir = mkdtempSync(join(tmpdir(), "homeserver-flux-probe-"));
  try {
    const runProbe = async (nextMode) => {
      mode = nextMode;
      readinessHits = 0;
      const summaryFile = join(dir, `summary-${nextMode}.md`);
      writeFileSync(summaryFile, "", "utf8");
      return execFileAsync("bash", ["-c", waitScript], {
        encoding: "utf8",
        env: {
          ...process.env,
          RUNNER_TEMP: dir,
          GITHUB_STEP_SUMMARY: summaryFile,
          DEPLOY_ACTION: "deploy",
          BACKEND_IMAGE: `ghcr.io/aquilaxk/easysubway-backend@sha256:${"a".repeat(64)}`,
          RELEASE_SEQUENCE: "259",
          RUNTIME_HASH: "b".repeat(64),
          GITOPS_PUSHED: "true",
          GITOPS_COMMIT_SHA: "c".repeat(40),
          PUBLIC_API_BASE_URL: `http://127.0.0.1:${port}`,
          FLUX_RECONCILE_SETTLE_SECONDS: "0",
          READINESS_MAX_ATTEMPTS: "4",
          READINESS_POLL_INTERVAL_SECONDS: "0",
          READINESS_REQUIRED_CONSECUTIVE: "2",
        },
      }).then(
        (ok) => ({ status: 0, stdout: ok.stdout, stderr: ok.stderr, summary: readFileSync(summaryFile, "utf8") }),
        (err) => ({ status: err.code ?? 1, stdout: err.stdout ?? "", stderr: err.stderr ?? "", summary: readFileSync(summaryFile, "utf8") }),
      );
    };

    const ok = await runProbe("flaky-then-ok");
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(readinessHits, 3);
    assert.match(ok.stdout, /production-probe ok: action=deploy/);
    assert.match(ok.summary, /Home Server GitOps Deploy \(deploy\)/);

    const down = await runProbe("down");
    assert.notEqual(down.status, 0);
    assert.match(down.stderr, /did not sustain 2 consecutive HTTP 200 UP/);

    const exposed = await runProbe("exposed-prom");
    assert.notEqual(exposed.status, 0);
    assert.match(exposed.stderr, /blocked path \/actuator\/prometheus returned HTTP 200/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tools/deploy/homeserver-journey-helper.py injects Journey defaults and prepares validated prod env (and fails closed on expired descriptors)", () => {
  const dir = mkdtempSync(join(tmpdir(), "homeserver-helper-test-"));
  try {
    const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = publicKey.export({ type: "spki", format: "pem" }).toString().trim();
    const pemEscaped = pem.replace(/\n/g, "\\n");
    const cert = "c".repeat(43);
    const serviceToken = "s".repeat(48);

    const deploymentEnvPath = join(dir, "deployment.env");
    writeFileSync(
      deploymentEnvPath,
      [
        `EASYSUBWAY_ROUTE_V2_PLAY_INTEGRITY_CERTIFICATE_SHA256=${cert}`,
        `EASYSUBWAY_JOURNEY_READINESS_SERVICE_TOKEN=${serviceToken}`,
        `EASYSUBWAY_DATAPACK_SIGNING_KEY_ID=production-v1`,
        `EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM="${pemEscaped}"`,
      ].join("\n") + "\n",
      "utf8",
    );

    const inject = spawnSync("python3", [helperPath, "inject-defaults", deploymentEnvPath], { encoding: "utf8" });
    assert.equal(inject.status, 0, inject.stderr);
    const injected = readFileSync(deploymentEnvPath, "utf8");
    assert.match(injected, /^EASYSUBWAY_JOURNEY_SEARCH_TIMEOUT=PT2S$/m);
    assert.match(injected, /^EASYSUBWAY_JOURNEY_MAX_SEARCHES_PER_SESSION=12$/m);
    assert.match(injected, new RegExp(`^EASYSUBWAY_JOURNEY_SESSION_CERTIFICATE_SHA256=${cert}$`, "m"));

    const backendEnvPath = join(dir, "backend.env");
    writeFileSync(backendEnvPath, "EASYSUBWAY_DATASOURCE_USERNAME=easysubway\n", "utf8");
    const sharedDir = join(dir, "shared");
    const outDir = join(dir, "out");
    const contractsDir = join(rootDir, "contracts/api");
    const image = `ghcr.io/aquilaxk/easysubway-backend@sha256:${"b".repeat(64)}`;
    const deploySha = "d".repeat(40);

    const freshDescriptor = makeDescriptor({
      activeFrom: "2026-12-08T00:00:00.000+09:00",
      freshUntil: "2026-12-15T00:00:00.000+09:00",
    });
    const freshDescPath = join(dir, "fresh-descriptor.json");
    writeFileSync(freshDescPath, canonicalJson(freshDescriptor), "utf8");
    spawnSync("mkdir", ["-p", sharedDir]);

    const ok = spawnSync(
      "python3",
      [
        helperPath,
        "prepare-journey-env",
        "--deployment-env", deploymentEnvPath,
        "--backend-env", backendEnvPath,
        "--contracts-dir", contractsDir,
        "--backend-image", image,
        "--deploy-sha", deploySha,
        "--shared-dir", sharedDir,
        "--output-root", dir,
        "--out-dir", outDir,
        "--descriptor-file", freshDescPath,
        "--now", "2026-12-08T05:00:00Z",
      ],
      { encoding: "utf8" },
    );
    assert.equal(ok.status, 0, ok.stderr);
    const meta = JSON.parse(readFileSync(join(outDir, "journey-runtime.json"), "utf8"));
    assert.equal(meta.trafficGeneration, 1);
    assert.equal(meta.candidateManifestSha256, "a".repeat(64));
    assert.notEqual(meta.controlToken, meta.serviceToken);

    // Expired descriptor must fail closed
    const expiredDescriptor = makeDescriptor({
      activeFrom: "2026-11-08T00:00:00.000+09:00",
      freshUntil: "2026-11-14T00:00:00.000+09:00",
    });
    const expiredDescPath = join(dir, "expired-descriptor.json");
    writeFileSync(expiredDescPath, canonicalJson(expiredDescriptor), "utf8");
    const expired = spawnSync(
      "python3",
      [
        helperPath,
        "prepare-journey-env",
        "--deployment-env", deploymentEnvPath,
        "--backend-env", backendEnvPath,
        "--contracts-dir", contractsDir,
        "--backend-image", image,
        "--deploy-sha", deploySha,
        "--shared-dir", sharedDir,
        "--output-root", dir,
        "--out-dir", join(dir, "out-expired"),
        "--descriptor-file", expiredDescPath,
        "--now", "2026-12-08T05:00:00Z",
      ],
      { encoding: "utf8" },
    );
    assert.notEqual(expired.status, 0);
    assert.match(expired.stderr, /outside validity window/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tools/deploy/homeserver-journey-helper.py rejects path traversal, symlinks, oversized env files, and creates MinIO bucket over loopback HTTP", async () => {
  const dir = mkdtempSync(join(tmpdir(), "homeserver-helper-sec-"));
  const minioRequests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      minioRequests.push({
        method: req.method,
        url: req.url,
        body: Buffer.concat(chunks).toString("utf8"),
        authorization: req.headers.authorization ?? "",
        contentType: req.headers["content-type"] ?? "",
      });
      if (req.method === "PUT" && req.url === "/easysubway-reports") {
        res.writeHead(200);
        res.end();
        return;
      }
      if (req.method === "PUT" && req.url === "/existing-bucket") {
        res.writeHead(409);
        res.end("<Error><Code>BucketAlreadyOwnedByYou</Code></Error>");
        return;
      }
      if (req.method === "PUT" && req.url === "/easysubway-datapacks") {
        res.writeHead(200);
        res.end();
        return;
      }
      if (req.method === "PUT" && req.url === "/easysubway-datapacks?policy=") {
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.method === "PUT" && req.url === "/easysubway-map-catalog") {
        res.writeHead(200);
        res.end();
        return;
      }
      res.writeHead(500);
      res.end("unexpected");
    });
  });
  try {
    const validEnv = join(dir, "deployment.env");
    writeFileSync(validEnv, `EASYSUBWAY_JOURNEY_SESSION_CERTIFICATE_SHA256=${"c".repeat(43)}\n`, "utf8");

    // Traversal segment must fail closed
    const traversal = spawnSync("python3", [helperPath, "inject-defaults", `${dir}/../${dir.split("/").pop()}/deployment.env`], { encoding: "utf8" });
    assert.notEqual(traversal.status, 0);
    assert.match(traversal.stderr, /traversal/i);

    // Symlink must fail closed
    const linkPath = join(dir, "link.env");
    symlinkSync(validEnv, linkPath);
    const symRun = spawnSync("python3", [helperPath, "inject-defaults", linkPath], { encoding: "utf8" });
    assert.notEqual(symRun.status, 0);
    assert.match(symRun.stderr, /regular file/i);

    // Oversized env file (>256 KiB) must fail closed
    const hugeEnv = join(dir, "huge.env");
    writeFileSync(hugeEnv, "A".repeat(256 * 1024 + 16), "utf8");
    const hugeRun = spawnSync("python3", [helperPath, "inject-defaults", hugeEnv], { encoding: "utf8" });
    assert.notEqual(hugeRun.status, 0);
    assert.match(hugeRun.stderr, /size limit/i);

    // ensure-minio-bucket works over loopback HTTPConnection (both 200 and 409 BucketAlreadyOwnedByYou)
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const composeEnv = join(dir, "compose.env");
    writeFileSync(composeEnv, `EASYSUBWAY_OBJECT_STORAGE_PORT=${port}\n`, "utf8");
    const backendEnv = join(dir, "backend.env");
    writeFileSync(
      backendEnv,
      [
        "EASYSUBWAY_REPORT_UPLOAD_BUCKET=easysubway-reports",
        "EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY=test-access",
        "EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY=test-secret",
      ].join("\n") + "\n",
      "utf8",
    );
    const created = await execFileAsync("python3", [helperPath, "ensure-minio-bucket", composeEnv, backendEnv], { encoding: "utf8" });
    assert.equal(created.stderr, "");
    assert.doesNotMatch(`${created.stdout}\n${created.stderr}`, /test-access|test-secret/);
    const createdUrls = minioRequests.map((request) => `${request.method} ${request.url}`);
    assert.deepEqual(createdUrls, [
      "PUT /easysubway-reports",
      "PUT /easysubway-datapacks",
      "PUT /easysubway-datapacks?policy=",
      "PUT /easysubway-map-catalog",
    ]);
    for (const request of minioRequests) {
      assert.match(request.authorization, /^AWS4-HMAC-SHA256 Credential=test-access\//);
    }
    const policyRequest = minioRequests.find((request) => request.url === "/easysubway-datapacks?policy=");
    assert.equal(policyRequest.contentType, "application/json");
    assert.ok(Buffer.byteLength(policyRequest.body) <= 20 * 1024, "bucket policy must fit MinIO 20KiB limit");
    const policy = JSON.parse(policyRequest.body);
    assert.deepEqual(policy.Statement.map((statement) => statement.Effect).sort(), ["Allow", "Deny"]);
    const denyList = policy.Statement.find((statement) => statement.Effect === "Deny");
    assert.deepEqual(denyList.Action, ["s3:ListBucket"]);
    assert.deepEqual(denyList.Resource, ["arn:aws:s3:::easysubway-datapacks"]);
    const allowRead = policy.Statement.find((statement) => statement.Effect === "Allow");
    assert.deepEqual(allowRead.Action, ["s3:GetObject"]);
    assert.deepEqual(allowRead.Resource, [
      "arn:aws:s3:::easysubway-datapacks/catalog/*",
      "arn:aws:s3:::easysubway-datapacks/candidate-inputs/sha256/*",
      "arn:aws:s3:::easysubway-datapacks/server-route-bundles/*",
      "arn:aws:s3:::easysubway-datapacks/server-route-bundle-publication-descriptors/*",
    ]);
    assert.doesNotMatch(policyRequest.body, /source-raw|s3:PutObject|s3:\*/);
    assert.doesNotMatch(policyRequest.body, /easysubway-datapacks\/candidate-inputs\/\*/);
    assert.equal(minioRequests.filter((request) => request.url.startsWith("/easysubway-map-catalog")).length, 1);
    assert.equal(minioRequests.filter((request) => request.url === "/easysubway-map-catalog?policy=").length, 0);

    writeFileSync(
      backendEnv,
      [
        "EASYSUBWAY_REPORT_UPLOAD_BUCKET=existing-bucket",
        "EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY=test-access",
        "EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY=test-secret",
      ].join("\n") + "\n",
      "utf8",
    );
    const existing = await execFileAsync("python3", [helperPath, "ensure-minio-bucket", composeEnv, backendEnv], { encoding: "utf8" });
    assert.equal(existing.stderr, "");
    assert.deepEqual(
      minioRequests.slice(4).map((request) => `${request.method} ${request.url}`),
      [
        "PUT /existing-bucket",
        "PUT /easysubway-datapacks",
        "PUT /easysubway-datapacks?policy=",
        "PUT /easysubway-map-catalog",
      ],
    );
    assert.equal(minioRequests.filter((request) => request.url === "/easysubway-datapacks?policy=").length, 2);

    // Symlink at readiness-control.token must fail closed without overwriting target
    const sharedDir = join(dir, "shared-sym");
    const outDir = join(dir, "out-sym");
    const contractsDir = join(dir, "contracts-sym");
    const victimFile = join(dir, "victim.txt");
    writeFileSync(victimFile, "untouched\n", "utf8");
    mkdirSync(sharedDir, { recursive: true });
    mkdirSync(contractsDir, { recursive: true });
    for (const name of [
      "journey-v3-error-catalog.json",
      "journey-v3-error-disposition.json",
      "journey-v3-session-integrity.json",
      "journey-v3.openapi.yaml",
    ]) {
      writeFileSync(join(contractsDir, name), "{}\n", "utf8");
    }
    symlinkSync(victimFile, join(sharedDir, "readiness-control.token"));
    const depEnv = join(dir, "deploy-sym.env");
    writeFileSync(
      depEnv,
      `EASYSUBWAY_JOURNEY_V3_READINESS_SERVICE_TOKEN=${"s".repeat(40)}\n`,
      "utf8",
    );
    const symTokenRun = spawnSync(
      "python3",
      [
        helperPath,
        "prepare-journey-env",
        "--deployment-env", depEnv,
        "--backend-env", backendEnv,
        "--contracts-dir", contractsDir,
        "--backend-image", `ghcr.io/aquilaxk/easysubway-backend@sha256:${"a".repeat(64)}`,
        "--deploy-sha", "b".repeat(40),
        "--shared-dir", sharedDir,
        "--output-root", dir,
        "--out-dir", outDir,
      ],
      { encoding: "utf8" },
    );
    assert.notEqual(symTokenRun.status, 0);
    assert.match(symTokenRun.stderr, /symlink/i);
    assert.equal(readFileSync(victimFile, "utf8"), "untouched\n");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test("render-k8s-secrets는 --output-root 안의 경로만 허용하고 절대경로·상위 경로·심볼릭 링크 탈출을 거부한다", () => {
  const dir = mkdtempSync(join(tmpdir(), "homeserver-secret-root-"));
  const outsideDir = mkdtempSync(join(tmpdir(), "homeserver-secret-outside-"));
  try {
    writeFileSync(join(dir, "compose.env"), [
      "EASYSUBWAY_POSTGRES_PASSWORD=pgpass-unit",
      "EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY=minio-user-unit",
      "EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY=minio-secret-unit",
      "",
    ].join("\n"), { mode: 0o600 });
    writeFileSync(join(dir, "backend.env"), "FOO=bar\n", { mode: 0o600 });
    writeFileSync(join(dir, "journey.json"), JSON.stringify({ EASYSUBWAY_JOURNEY_V3_ACTIVE: "true" }), { mode: 0o600 });
    const render = (extra) => spawnSync(
      "python3",
      [
        helperPath,
        "render-k8s-secrets",
        join(dir, "compose.env"),
        join(dir, "backend.env"),
        join(dir, "journey.json"),
        ...extra,
      ],
      { encoding: "utf8" },
    );

    // Allowlist 기준 디렉터리 안의 상대 경로와 절대 경로는 정상 동작한다.
    const relative = render(["--output-root", dir, "--out", "combined.json"]);
    assert.equal(relative.status, 0, relative.stderr);
    assert.ok(existsSync(join(dir, "combined.json")));
    const inRootAbsolute = render(["--output-root", dir, "--mutable-out", join(dir, "mutable.json")]);
    assert.equal(inRootAbsolute.status, 0, inRootAbsolute.stderr);
    assert.ok(existsSync(join(dir, "mutable.json")));

    // 기준 디렉터리 밖 절대 경로는 거부하고 파일을 만들지 않는다.
    const escapedAbsolute = join(outsideDir, "escaped.json");
    const absoluteRun = render(["--output-root", dir, "--out", escapedAbsolute]);
    assert.notEqual(absoluteRun.status, 0);
    assert.match(absoluteRun.stderr, /escapes allowed output root/i);
    assert.equal(existsSync(escapedAbsolute), false);

    // 상위 경로(..)는 기준 디렉터리 안으로 되돌아오더라도 거부한다.
    const traversalRun = render(["--output-root", dir, "--out", `${dir}/../${dir.split("/").pop()}/traversed.json`]);
    assert.notEqual(traversalRun.status, 0);
    assert.match(traversalRun.stderr, /traversal/i);
    assert.equal(existsSync(join(dir, "traversed.json")), false);

    // 기준 디렉터리 안 심볼릭 링크를 통해 밖으로 나가는 경로는 거부한다.
    mkdirSync(join(outsideDir, "nested"), { recursive: true });
    symlinkSync(outsideDir, join(dir, "linkdir"));
    const symlinkRun = render(["--output-root", dir, "--out", join(dir, "linkdir", "nested", "escaped.json")]);
    assert.notEqual(symlinkRun.status, 0);
    assert.match(symlinkRun.stderr, /escapes allowed output root/i);
    assert.equal(existsSync(join(outsideDir, "nested", "escaped.json")), false);

    // 허용 기준 디렉터리 선언이 없으면 출력하지 않고 거부한다.
    const missingRoot = render(["--out", join(dir, "no-root.json")]);
    assert.notEqual(missingRoot.status, 0);
    assert.equal(existsSync(join(dir, "no-root.json")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  }
});

test("tools/deploy/homeserver-k8s-deploy.sh --print-staged-sha256 and --check-staged enforce path-independent staging integrity", () => {
  const deployScriptPath = fileURLToPath(new URL("tools/deploy/homeserver-k8s-deploy.sh", root));
  assert.equal(spawnSync("bash", ["-n", deployScriptPath]).status, 0);

  const shaRun = spawnSync("bash", [deployScriptPath, "--print-staged-sha256"], {
    cwd: rootDir,
    encoding: "utf8",
  });
  assert.equal(shaRun.status, 0, shaRun.stderr);
  const stagedSha = shaRun.stdout.trim();
  assert.match(stagedSha, /^[a-f0-9]{64}$/);

  const dir = mkdtempSync(join(tmpdir(), "homeserver-staged-check-"));
  try {
    const repoCopy = join(dir, "host-repo");
    for (const rel of [
      "contracts/api/journey-v3-error-catalog.json",
      "contracts/api/journey-v3-error-disposition.json",
      "contracts/api/journey-v3-session-integrity.json",
      "contracts/api/journey-v3.openapi.yaml",
      "infra/alertmanager/alertmanager.local.yml",
      "infra/alertmanager/templates/email.tmpl",
      "infra/grafana/provisioning/dashboards/dashboards-k3s.yml",
      "infra/grafana/provisioning/dashboards/json/error-ops.json",
      "infra/grafana/provisioning/dashboards/json/homeserver-ops.json",
      "infra/grafana/provisioning/dashboards/json/journey-latency-slo.json",
      "infra/grafana/provisioning/datasources/loki.yml",
      "infra/grafana/provisioning/datasources/prometheus.yml",
      "infra/homeserver/journey-profile-resource-policy.json",
      "infra/homeserver/k3s/10-data.yaml",
      "infra/homeserver/k3s/20-backend.yaml",
      "infra/homeserver/k3s/30-caddy.yaml",
      "infra/homeserver/k3s/40-cloudflared.yaml",
      "infra/homeserver/k3s/50-network-policy.yaml",
      "infra/homeserver/k3s/60-backup-cronjobs.yaml",
      "infra/homeserver/k3s/70-observability.yaml",
      "infra/homeserver/k3s/Caddyfile",
      "infra/homeserver/k3s/alerts.yml",
      "infra/homeserver/k3s/alloy.river",
      "infra/homeserver/k3s/prometheus.yml",
      "infra/loki/loki.yml",
      "tools/deploy/backend-app-env.allowlist",
      "tools/deploy/compose-server-env.allowlist",
      "tools/deploy/homeserver-journey-helper.py",
      "tools/deploy/homeserver-k8s-deploy.sh",
      "tools/deploy/lib/inspect-alertmanager-receiver.py",
      "tools/deploy/prepare-deployment-env.sh",
      "tools/deploy/rotate-homeserver-deployer-token.sh",
    ]) {
      mkdirSync(join(repoCopy, rel, ".."), { recursive: true });
      cpSync(join(rootDir, rel), join(repoCopy, rel));
    }

    assert.equal(spawnSync("git", ["-C", repoCopy, "init", "-q"]).status, 0);
    assert.equal(spawnSync("git", ["-C", repoCopy, "config", "user.email", "test@example.invalid"]).status, 0);
    assert.equal(spawnSync("git", ["-C", repoCopy, "config", "user.name", "Test"]).status, 0);
    assert.equal(spawnSync("git", ["-C", repoCopy, "add", "."]).status, 0);
    assert.equal(spawnSync("git", ["-C", repoCopy, "commit", "-q", "-m", "staged"]).status, 0);
    const headSha = spawnSync("git", ["-C", repoCopy, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();

    // Path-independent match passes on clean checkout
    const pass = spawnSync("bash", [join(repoCopy, "tools/deploy/homeserver-k8s-deploy.sh"), "--check-staged", stagedSha], {
      env: { ...process.env, REPO_DIR: repoCopy, DEPLOY_SHA: headSha },
      encoding: "utf8",
    });
    assert.equal(pass.status, 0, pass.stderr);
    assert.match(pass.stdout, new RegExp(`staged consistency verified: sha256=${stagedSha}`));

    // Wrong DEPLOY_SHA fails closed
    const badHead = spawnSync("bash", [join(repoCopy, "tools/deploy/homeserver-k8s-deploy.sh"), "--check-staged", stagedSha], {
      env: { ...process.env, REPO_DIR: repoCopy, DEPLOY_SHA: "0".repeat(40) },
      encoding: "utf8",
    });
    assert.notEqual(badHead.status, 0);
    assert.match(badHead.stderr, /E_STAGED_HEAD_MISMATCH/);

    // Invalid digest fails closed
    const badDigest = spawnSync("bash", [join(repoCopy, "tools/deploy/homeserver-k8s-deploy.sh"), "--check-staged", "not-a-sha"], {
      env: { ...process.env, REPO_DIR: repoCopy, DEPLOY_SHA: headSha },
      encoding: "utf8",
    });
    assert.notEqual(badDigest.status, 0);
    assert.match(badDigest.stderr, /E_STAGED_INVALID_DIGEST/);

    // Untracked dirty file fails closed
    writeFileSync(join(repoCopy, "untracked.tmp"), "dirty\n", "utf8");
    const dirtyRun = spawnSync("bash", [join(repoCopy, "tools/deploy/homeserver-k8s-deploy.sh"), "--check-staged", stagedSha], {
      env: { ...process.env, REPO_DIR: repoCopy, DEPLOY_SHA: headSha },
      encoding: "utf8",
    });
    assert.notEqual(dirtyRun.status, 0);
    assert.match(dirtyRun.stderr, /E_STAGED_DIRTY_WORKTREE/);
    rmSync(join(repoCopy, "untracked.tmp"));

    // Symlinked staged manifest fails closed
    const nonGitCopy = join(dir, "non-git-stage");
    cpSync(repoCopy, nonGitCopy, { recursive: true });
    rmSync(join(nonGitCopy, ".git"), { recursive: true, force: true });
    rmSync(join(nonGitCopy, "infra/homeserver/k3s/Caddyfile"));
    symlinkSync(join(rootDir, "infra/homeserver/k3s/Caddyfile"), join(nonGitCopy, "infra/homeserver/k3s/Caddyfile"));
    const symStage = spawnSync("bash", [join(nonGitCopy, "tools/deploy/homeserver-k8s-deploy.sh"), "--check-staged", stagedSha], {
      env: { ...process.env, REPO_DIR: nonGitCopy },
      encoding: "utf8",
    });
    assert.notEqual(symStage.status, 0);
    assert.match(symStage.stderr, /E_STAGED_MISSING_FILE/);

    // Tampered contract file committed to repo fails closed on digest mismatch
    writeFileSync(join(repoCopy, "contracts/api/journey-v3.openapi.yaml"), "# tampered\n", "utf8");
    assert.equal(spawnSync("git", ["-C", repoCopy, "commit", "-q", "-am", "tamper"]).status, 0);
    const tamperedHead = spawnSync("git", ["-C", repoCopy, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
    const mismatch = spawnSync("bash", [join(repoCopy, "tools/deploy/homeserver-k8s-deploy.sh"), "--check-staged", stagedSha], {
      env: { ...process.env, REPO_DIR: repoCopy, DEPLOY_SHA: tamperedHead },
      encoding: "utf8",
    });
    assert.notEqual(mismatch.status, 0);
    assert.match(mismatch.stderr, /E_STAGED_MISMATCH/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tools/deploy/homeserver-journey-helper.py verify-active-journey enforces servingReady=true, retries transient 503, and rejects symlinks/non-loopback", async () => {
  const dir = mkdtempSync(join(tmpdir(), "homeserver-verify-active-"));
  const token = "t".repeat(48);
  const tokenPath = join(dir, "service.token");
  writeFileSync(tokenPath, `${token}\n`, { mode: 0o600 });
  const symTokenPath = join(dir, "service-link.token");
  symlinkSync(tokenPath, symTokenPath);

  let mode = "ready";
  let hits = 0;
  const server = createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401);
      res.end("unauthorized");
      return;
    }
    hits += 1;
    if (mode === "flaky" && hits === 1) {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ servingReady: false }));
      return;
    }
    if (mode === "degraded") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ servingReady: false }));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        instanceId: "backend",
        bundleId: "nationwide-route-bundle-1",
        bundleReleaseSequence: 201,
        generation: 1,
        trafficGeneration: 9,
        servingReady: true,
        freshUntil: "2026-12-19T15:00:00Z",
      }),
    );
  });

  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    const ok = await execFileAsync("python3", [helperPath, "verify-active-journey", baseUrl, tokenPath, "--max-wait", "0"], { encoding: "utf8" });
    assert.equal(JSON.parse(ok.stdout).servingReady, true);
    assert.equal(JSON.parse(ok.stdout).bundleReleaseSequence, 201);

    mode = "flaky";
    hits = 0;
    const recovered = await execFileAsync("python3", [helperPath, "verify-active-journey", baseUrl, tokenPath, "--max-wait", "5"], { encoding: "utf8" });
    assert.equal(JSON.parse(recovered.stdout).servingReady, true);
    assert.equal(hits, 2);

    mode = "degraded";
    await assert.rejects(
      execFileAsync("python3", [helperPath, "verify-active-journey", baseUrl, tokenPath, "--max-wait", "0"], { encoding: "utf8" }),
      /E_ROLLBACK_JOURNEY_NOT_READY/,
    );

    await assert.rejects(
      execFileAsync("python3", [helperPath, "verify-active-journey", "https://example.invalid", tokenPath, "--max-wait", "0"], { encoding: "utf8" }),
      /direct loopback/,
    );

    await assert.rejects(
      execFileAsync("python3", [helperPath, "verify-active-journey", baseUrl, symTokenPath, "--max-wait", "0"], { encoding: "utf8" }),
      /regular file/,
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test("homeserver-k8s-deploy.sh blocks Flux ownership conflicts before any mutation across deploy and rollback, preserves static backend-env Secret on prune, and allows rollback to backend-env", async () => {
  const deployScriptPath = fileURLToPath(new URL("tools/deploy/homeserver-k8s-deploy.sh", root));
  const script = read("tools/deploy/homeserver-k8s-deploy.sh");
  assert.match(script, /E_FLUX_OWNERSHIP_CONFLICT/);
  assert.match(script, /kustomize\\\.toolkit\\\.fluxcd\\\.io\/name/);
  assert.match(script, /kustomize\\\.toolkit\\\.fluxcd\\\.io\/reconcile/);
  assert.match(script, /EASYSUBWAY_ALLOW_FLUX_OVERRIDE/);
  assert.match(script, /\^backend-env\(-\[a-f0-9\]\{12\}\)\?\$/);

  // Verify stale secret pruning preserves static Flux Secret/backend-env while pruning oldest backend-env-<12hex>.
  const awkMatch = script.match(/awk -v active="\$\{BACKEND_ENV_SECRET_NAME\}" '([^']+)'/);
  assert.ok(awkMatch, "stale secret pruning awk filter missing");
  const sampleSecrets = [
    "backend-env",
    "backend-env-111111111111",
    "backend-env-222222222222",
    "backend-env-333333333333",
    "backend-env-444444444444",
    "backend-env-555555555555",
  ].join("\n") + "\n";
  const pruned = spawnSync(
    "awk",
    ["-v", "active=backend-env-555555555555", awkMatch[1]],
    { input: sampleSecrets, encoding: "utf8" },
  );
  assert.equal(pruned.status, 0, pruned.stderr);
  assert.deepEqual(
    pruned.stdout.trim().split("\n").filter(Boolean),
    ["backend-env-111111111111"],
    "static Flux Secret/backend-env must never be pruned and latest 4 hashed secrets must remain",
  );

  // Execute homeserver-k8s-deploy.sh against a fake k3s binary to verify zero mutations occur on Flux conflict.
  const dir = mkdtempSync(join(tmpdir(), "homeserver-flux-guard-"));
  const pickFreePort = async () => {
    const s = createServer();
    await new Promise((resolve) => s.listen(0, "127.0.0.1", resolve));
    const { port } = s.address();
    await new Promise((resolve) => s.close(resolve));
    return port;
  };
  const activationPort = await pickFreePort();
  const smokePort = await pickFreePort();
  try {
    const fakeBin = join(dir, "bin");
    const appDir = join(dir, "app");
    const sharedDir = join(appDir, "shared");
    const kubeconfig = join(dir, "kubeconfig.yaml");
    const stagedEnv = join(dir, "home-server.env");
    const k3sLog = join(dir, "k3s.log");
    mkdirSync(fakeBin, { recursive: true });
    mkdirSync(sharedDir, { recursive: true });
    writeFileSync(kubeconfig, "apiVersion: v1\nkind: Config\n", "utf8");
    writeFileSync(stagedEnv, "EASYSUBWAY_DUMMY=1\n", { mode: 0o600 });

    const flockPath = join(fakeBin, "flock");
    writeFileSync(flockPath, "#!/usr/bin/env bash\nexit 0\n", "utf8");
    chmodSync(flockPath, 0o755);

    const pinnedImage = `ghcr.io/aquilaxk/easysubway-backend@sha256:${"7".repeat(64)}`;
    const serviceToken = "f".repeat(48);
    const serviceTokenB64 = Buffer.from(serviceToken, "utf8").toString("base64");
    const k3sPath = join(fakeBin, "k3s");
    writeFileSync(
      k3sPath,
      [
        "#!/usr/bin/env bash",
        "set -euo pipefail",
        `printf '%s\\n' "$*" >> "${k3sLog}"`,
        'case "$*" in',
        '  *"get deployments"*) exit 0 ;;',
        '  *"get ${FAKE_FLUX_RESOURCE:-deployment/backend}"*"kustomize\\.toolkit\\.fluxcd\\.io/name"*)',
        '    printf "%s" "${FAKE_FLUX_OWNER:-}"',
        "    exit 0 ;;",
        '  *"get ${FAKE_FLUX_RESOURCE:-deployment/backend}"*"kustomize\\.toolkit\\.fluxcd\\.io/reconcile"*)',
        '    printf "%s" "${FAKE_FLUX_RECONCILE:-}"',
        "    exit 0 ;;",
        '  *"kustomize\\.toolkit\\.fluxcd\\.io/"*)',
        '    if [[ "$*" == *"get ${FAKE_FLUX_RESOURCE:-deployment/backend}"* ]]; then',
        '      if [[ "$*" == *"fluxcd\\.io/name"* ]]; then printf "%s" "${FAKE_FLUX_OWNER:-}"; fi',
        '      if [[ "$*" == *"fluxcd\\.io/reconcile"* ]]; then printf "%s" "${FAKE_FLUX_RECONCILE:-}"; fi',
        "    fi",
        "    exit 0 ;;",
        '  *"rollout history deployment/backend"*)',
        '    printf "deployment.apps/backend\\nREVISION  CHANGE-CAUSE\\n1         <none>\\n2         <none>\\n"',
        "    exit 0 ;;",
        '  *"rollout undo deployment/backend"*) exit 0 ;;',
        '  *"rollout status deployment/backend"*) exit 0 ;;',
        '  *"get deployment backend"*"envFrom[0].secretRef.name"*)',
        '    printf "backend-env"',
        "    exit 0 ;;",
        '  *"get deployment backend"*"containers[0].image"*)',
        `    printf '%s' "${pinnedImage}"`,
        "    exit 0 ;;",
        '  *"get secret backend-env"*)',
        `    printf '%s' "${serviceTokenB64}"`,
        "    exit 0 ;;",
        '  *"port-forward"*"svc/backend"*)',
        `    exec python3 -c 'import http.server, json, socketserver, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/internal/v1/journey/readiness/active" and self.headers.get("Authorization") == "Bearer ${serviceToken}":
            self.send_response(200); self.end_headers()
            self.wfile.write(json.dumps({"instanceId":"backend","bundleId":"nationwide-route-bundle-1","bundleReleaseSequence":258,"generation":1,"trafficGeneration":52,"servingReady":True,"freshUntil":"2027-01-10T00:00:00Z"}).encode())
        else:
            self.send_response(401); self.end_headers()
    def log_message(self, *a): pass
socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(("127.0.0.1", int(sys.argv[1])), H) as s:
    s.serve_forever()
' "${activationPort}" ;;`,
        '  *"port-forward"*"svc/caddy"*)',
        `    exec python3 -c 'import http.server, socketserver, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/actuator/health/readiness":
            self.send_response(200); self.end_headers(); self.wfile.write(b"{\\"status\\":\\"UP\\"}")
        else:
            self.send_response(404); self.end_headers()
    def log_message(self, *a): pass
socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(("127.0.0.1", int(sys.argv[1])), H) as s:
    s.serve_forever()
' "${smokePort}" ;;`,
        "  *) exit 0 ;;",
        "esac",
      ].join("\n") + "\n",
      "utf8",
    );
    chmodSync(k3sPath, 0o755);

    const runScript = async (extraEnv) => {
      writeFileSync(k3sLog, "", "utf8");
      const result = await execFileAsync("bash", [deployScriptPath], {
        env: {
          ...process.env,
          PATH: `${fakeBin}:${process.env.PATH}`,
          HOME_APP_DIR: appDir,
          REPO_DIR: rootDir,
          DEPLOY_SHA: "a".repeat(40),
          BACKEND_IMAGE: pinnedImage,
          STAGED_ENV_FILE: stagedEnv,
          K3S_BINARY: k3sPath,
          KUBECONFIG: kubeconfig,
          ACTIVATION_LOCAL_PORT: String(activationPort),
          SMOKE_LOCAL_PORT: String(smokePort),
          ROLLBACK_JOURNEY_WAIT_SECONDS: "0",
          ...extraEnv,
        },
        encoding: "utf8",
      }).then(
        (ok) => ({ status: 0, stdout: ok.stdout, stderr: ok.stderr }),
        (err) => ({ status: err.code ?? 1, stdout: err.stdout ?? "", stderr: err.stderr ?? "" }),
      );
      const calls = readFileSync(k3sLog, "utf8");
      return { ...result, calls };
    };

    // 1. Invalid EASYSUBWAY_ALLOW_FLUX_OVERRIDE fails closed with exit 2 before any k3s call.
    const badOverride = await runScript({ DEPLOY_ACTION: "deploy", EASYSUBWAY_ALLOW_FLUX_OVERRIDE: "yes" });
    assert.equal(badOverride.status, 2);
    assert.match(badOverride.stderr, /invalid EASYSUBWAY_ALLOW_FLUX_OVERRIDE/);
    assert.equal(badOverride.calls, "");

    // 2. Active Flux ownership on deployment/backend blocks deploy BEFORE any apply/create/delete/rollout.
    const deployBlockedBackend = await runScript({
      DEPLOY_ACTION: "deploy",
      FAKE_FLUX_RESOURCE: "deployment/backend",
      FAKE_FLUX_OWNER: "easysubway-workloads",
    });
    assert.equal(deployBlockedBackend.status, 1);
    assert.match(deployBlockedBackend.stderr, /E_FLUX_OWNERSHIP_CONFLICT: deployment\/backend is actively reconciled by Flux Kustomization easysubway-workloads/);
    assert.doesNotMatch(deployBlockedBackend.calls, /\b(apply|create|delete|patch|rollout)\b/);

    // 3. Active Flux ownership on another managed workload (deployment/caddy) also blocks deploy pre-mutation.
    const deployBlockedCaddy = await runScript({
      DEPLOY_ACTION: "deploy",
      FAKE_FLUX_RESOURCE: "deployment/caddy",
      FAKE_FLUX_OWNER: "easysubway-workloads",
    });
    assert.equal(deployBlockedCaddy.status, 1);
    assert.match(deployBlockedCaddy.stderr, /E_FLUX_OWNERSHIP_CONFLICT: deployment\/caddy is actively reconciled by Flux Kustomization easysubway-workloads/);
    assert.doesNotMatch(deployBlockedCaddy.calls, /\b(apply|create|delete|patch|rollout)\b/);

    // 4. Active Flux ownership on deployment/backend blocks rollback BEFORE rollout undo.
    const rollbackBlocked = await runScript({
      DEPLOY_ACTION: "rollback",
      FAKE_FLUX_RESOURCE: "deployment/backend",
      FAKE_FLUX_OWNER: "easysubway-workloads",
    });
    assert.equal(rollbackBlocked.status, 1);
    assert.match(rollbackBlocked.stderr, /E_FLUX_OWNERSHIP_CONFLICT: deployment\/backend is actively reconciled by Flux Kustomization easysubway-workloads/);
    assert.doesNotMatch(rollbackBlocked.calls, /rollout undo/);

    // 5. Reconcile=disabled allows rollback to Flux's static backend-env Secret.
    const rollbackDisabled = await runScript({
      DEPLOY_ACTION: "rollback",
      FAKE_FLUX_RESOURCE: "deployment/backend",
      FAKE_FLUX_OWNER: "easysubway-workloads",
      FAKE_FLUX_RECONCILE: "disabled",
    });
    assert.equal(rollbackDisabled.status, 0, rollbackDisabled.stderr);
    assert.match(rollbackDisabled.stdout, /homeserver k3s rollback complete/);
    assert.match(rollbackDisabled.calls, /get secret backend-env/);

    // 6. Explicit EASYSUBWAY_ALLOW_FLUX_OVERRIDE=true allows rollback even with active Flux label.
    const rollbackOverride = await runScript({
      DEPLOY_ACTION: "rollback",
      FAKE_FLUX_RESOURCE: "deployment/backend",
      FAKE_FLUX_OWNER: "easysubway-workloads",
      EASYSUBWAY_ALLOW_FLUX_OVERRIDE: "true",
    });
    assert.equal(rollbackOverride.status, 0, rollbackOverride.stderr);
    assert.match(rollbackOverride.stdout, /homeserver k3s rollback complete/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tools/deploy/homeserver-k8s-deploy.sh DEPLOY_ACTION=rollback fails closed without prior revision or when Journey V3 is degraded, and verifies undo rollout + Journey V3 + edge checks", async () => {
  const deployScriptPath = fileURLToPath(new URL("tools/deploy/homeserver-k8s-deploy.sh", root));
  const dir = mkdtempSync(join(tmpdir(), "homeserver-rollback-test-"));
  const pickFreePort = async () => {
    const s = createServer();
    await new Promise((resolve) => s.listen(0, "127.0.0.1", resolve));
    const { port } = s.address();
    await new Promise((resolve) => s.close(resolve));
    return port;
  };
  const activationPort = await pickFreePort();
  const smokePort = await pickFreePort();
  try {
    const fakeBin = join(dir, "bin");
    const appDir = join(dir, "app");
    const sharedDir = join(appDir, "shared");
    const kubeconfig = join(dir, "kubeconfig.yaml");
    const k3sLog = join(dir, "k3s.log");
    mkdirSync(fakeBin, { recursive: true });
    mkdirSync(sharedDir, { recursive: true });
    writeFileSync(kubeconfig, "apiVersion: v1\nkind: Config\n", "utf8");
    writeFileSync(join(sharedDir, "active-release.env"), "EASYSUBWAY_TRAFFIC_GENERATION=42\n", "utf8");

    const flockPath = join(fakeBin, "flock");
    writeFileSync(flockPath, "#!/usr/bin/env bash\nexit 0\n", "utf8");
    chmodSync(flockPath, 0o755);

    const rolledBackImage = `ghcr.io/aquilaxk/easysubway-backend@sha256:${"9".repeat(64)}`;
    const rolledBackSecret = "backend-env-1234567890ab";
    const serviceToken = "r".repeat(48);
    const serviceTokenB64 = Buffer.from(serviceToken, "utf8").toString("base64");
    const k3sPath = join(fakeBin, "k3s");
    writeFileSync(
      k3sPath,
      [
        "#!/usr/bin/env bash",
        "set -euo pipefail",
        `printf '%s\\n' "$*" >> "${k3sLog}"`,
        'case "$*" in',
        '  *"get deployments"*) exit 0 ;;',
        '  *"rollout history deployment/backend"*)',
        '    printf "deployment.apps/backend\\nREVISION  CHANGE-CAUSE\\n1         <none>\\n"',
        '    if [[ "${FAKE_REVISIONS:-2}" -ge 2 ]]; then printf "2         <none>\\n"; fi',
        "    exit 0 ;;",
        '  *"rollout undo deployment/backend"*) exit 0 ;;',
        '  *"rollout status deployment/backend"*) exit 0 ;;',
        '  *"get deployment backend"*"envFrom[0].secretRef.name"*)',
        `    printf '%s' "${rolledBackSecret}"`,
        "    exit 0 ;;",
        '  *"get deployment backend"*"containers[0].image"*)',
        `    printf '%s' "${rolledBackImage}"`,
        "    exit 0 ;;",
        `  *"get secret ${rolledBackSecret}"*)`,
        `    printf '%s' "${serviceTokenB64}"`,
        "    exit 0 ;;",
        '  *"port-forward"*"svc/backend"*)',
        `    exec python3 -c 'import http.server, json, os, socketserver, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/internal/v1/journey/readiness/active" and self.headers.get("Authorization") == "Bearer ${serviceToken}":
            if os.environ.get("FAKE_JOURNEY_READY", "1") == "1":
                self.send_response(200); self.end_headers()
                self.wfile.write(json.dumps({"instanceId":"backend","bundleId":"nationwide-route-bundle-1","bundleReleaseSequence":200,"generation":1,"trafficGeneration":41,"servingReady":True,"freshUntil":"2026-12-20T00:00:00Z"}).encode())
            else:
                self.send_response(503); self.end_headers()
                self.wfile.write(b"{\\"servingReady\\":false}")
        else:
            self.send_response(401); self.end_headers()
    def log_message(self, *a): pass
socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(("127.0.0.1", int(sys.argv[1])), H) as s:
    s.serve_forever()
' "${activationPort}" ;;`,
        '  *"port-forward"*"svc/caddy"*)',
        `    exec python3 -c 'import http.server, socketserver, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/actuator/health/readiness":
            self.send_response(200); self.end_headers(); self.wfile.write(b"{\\"status\\":\\"UP\\"}")
        else:
            self.send_response(404); self.end_headers()
    def log_message(self, *a): pass
socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(("127.0.0.1", int(sys.argv[1])), H) as s:
    s.serve_forever()
' "${smokePort}" ;;`,
        "  *) exit 0 ;;",
        "esac",
      ].join("\n") + "\n",
      "utf8",
    );
    chmodSync(k3sPath, 0o755);

    const baseEnv = {
      ...process.env,
      PATH: `${fakeBin}:${process.env.PATH}`,
      HOME_APP_DIR: appDir,
      REPO_DIR: rootDir,
      DEPLOY_SHA: "a".repeat(40),
      DEPLOY_ACTION: "rollback",
      K3S_BINARY: k3sPath,
      KUBECONFIG: kubeconfig,
      ACTIVATION_LOCAL_PORT: String(activationPort),
      SMOKE_LOCAL_PORT: String(smokePort),
      ROLLBACK_JOURNEY_WAIT_SECONDS: "0",
    };

    // Fail closed when fewer than 2 revisions exist
    const noPrev = await execFileAsync("bash", [deployScriptPath], {
      env: { ...baseEnv, FAKE_REVISIONS: "1" },
      encoding: "utf8",
    }).then(() => ({ ok: true }), (err) => ({ ok: false, stderr: err.stderr }));
    assert.equal(noPrev.ok, false);
    assert.match(noPrev.stderr, /E_ROLLBACK_NO_PREVIOUS_REVISION/);

    // Fail closed when rolled-back backend is in degraded mode (Journey V3 503 despite readiness 200 UP)
    const degraded = await execFileAsync("bash", [deployScriptPath], {
      env: { ...baseEnv, FAKE_REVISIONS: "2", FAKE_JOURNEY_READY: "0" },
      encoding: "utf8",
    }).then(() => ({ ok: true }), (err) => ({ ok: false, stderr: err.stderr }));
    assert.equal(degraded.ok, false);
    assert.match(degraded.stderr, /E_ROLLBACK_JOURNEY_NOT_READY/);
    assert.doesNotMatch(readFileSync(join(sharedDir, "active-release.env"), "utf8"), /EASYSUBWAY_DEPLOY_ACTION=rollback/);

    // Succeed when >= 2 revisions exist and Journey V3 active readiness + edge smoke both pass
    const ok = await execFileAsync("bash", [deployScriptPath], {
      env: { ...baseEnv, FAKE_REVISIONS: "2", FAKE_JOURNEY_READY: "1" },
      encoding: "utf8",
    });
    assert.match(ok.stdout, /backend Journey V3 active after rollback:.*"servingReady":\s*true/);
    assert.match(ok.stdout, new RegExp(`homeserver k3s rollback complete: sha=${"a".repeat(40)} image=${rolledBackImage}`));
    assert.doesNotMatch(ok.stdout + ok.stderr, new RegExp(serviceToken));
    const state = readFileSync(join(sharedDir, "active-release.env"), "utf8");
    assert.match(state, new RegExp(`^EASYSUBWAY_BACKEND_IMAGE=${rolledBackImage}$`, "m"));
    assert.match(state, /^EASYSUBWAY_DEPLOY_ACTION=rollback$/m);
    assert.match(state, /^EASYSUBWAY_TRAFFIC_GENERATION=42$/m);
    assert.doesNotMatch(state, new RegExp(serviceToken));
    const invocations = readFileSync(k3sLog, "utf8");
    assert.match(invocations, /rollout undo deployment\/backend/);
    assert.match(invocations, /rollout status deployment\/backend/);
    assert.match(invocations, /port-forward --address 127\.0\.0\.1 svc\/backend/);
    assert.match(invocations, /port-forward --address 127\.0\.0\.1 svc\/caddy/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tools/deploy/homeserver-k8s-deploy.sh MinIO 백업 스위치는 pvc·hostpath 두 모드를 렌더하고 잘못된 대상은 Fail-Closed exit 2로 거부한다", () => {
  const script = read("tools/deploy/homeserver-k8s-deploy.sh");
  const blockMatch = script.match(
    /MINIO_BACKUP_ENABLED="\$\{EASYSUBWAY_MINIO_BACKUP_ENABLED:-\}"[\s\S]*?MINIO_BACKUP_SUSPEND="true"\n\tMINIO_BACKUP_VOLUME_SPEC="persistentVolumeClaim: \{claimName: object-storage-backups\}"\nfi/,
  );
  assert.ok(blockMatch, "MINIO backup resolution block missing");
  const sedMatch = script.match(
    /sed \\\n\t-e "s#__MINIO_BACKUP_SUSPEND__#\$\{MINIO_BACKUP_SUSPEND\}#g" \\\n\t-e "s#__MINIO_BACKUP_TARGET__#\$\{MINIO_BACKUP_TARGET\}#g" \\\n\t-e "s#__MINIO_BACKUP_VOLUME_SPEC__: \{\}#\$\{MINIO_BACKUP_VOLUME_SPEC\}#g" \\\n\t"\$\{K8S_DIR\}\/60-backup-cronjobs\.yaml" > "\$\{WORKDIR\}\/60-backup-cronjobs\.yaml"/,
  );
  assert.ok(sedMatch, "MINIO backup manifest render sed block missing");

  const dir = mkdtempSync(join(tmpdir(), "homeserver-minio-backup-switch-"));
  try {
    const depEnv = join(dir, "deployment.env");
    const runBlock = (env = {}, deploymentEnv = "") => {
      writeFileSync(depEnv, deploymentEnv, "utf8");
      return spawnSync(
        "bash",
        [
          "-euo",
          "pipefail",
          "-c",
          `${blockMatch[0]}\nprintf '%s|%s|%s|%s\\n' "\${MINIO_BACKUP_ENABLED}" "\${MINIO_BACKUP_TARGET}" "\${MINIO_BACKUP_SUSPEND}" "\${MINIO_BACKUP_VOLUME_SPEC}"`,
        ],
        { encoding: "utf8", env: { PATH: process.env.PATH, WORKDIR: dir, ...env } },
      );
    };

    const defaults = runBlock();
    assert.equal(defaults.status, 0, defaults.stderr);
    assert.equal(
      defaults.stdout.trim(),
      "true|object-storage-backups|false|persistentVolumeClaim: {claimName: object-storage-backups}",
    );

    const fromDeploymentEnv = runBlock({}, 'EASYSUBWAY_MINIO_BACKUP_ENABLED="true"\nEASYSUBWAY_MINIO_BACKUP_TARGET="pvc:object-storage-backups-2"\r\n');
    assert.equal(fromDeploymentEnv.status, 0, fromDeploymentEnv.stderr);
    assert.equal(
      fromDeploymentEnv.stdout.trim(),
      "true|object-storage-backups-2|false|persistentVolumeClaim: {claimName: object-storage-backups-2}",
    );

    const hostpathFromEnv = runBlock({ EASYSUBWAY_MINIO_BACKUP_TARGET: "hostpath:/mnt/backup" });
    assert.equal(hostpathFromEnv.status, 0, hostpathFromEnv.stderr);
    assert.equal(
      hostpathFromEnv.stdout.trim(),
      "true|object-storage-backups|false|hostPath: {path: /mnt/backup, type: Directory}",
    );

    const hostpathFromDeploymentEnv = runBlock({}, "EASYSUBWAY_MINIO_BACKUP_TARGET=hostpath:/mnt/backup\n");
    assert.equal(hostpathFromDeploymentEnv.status, 0, hostpathFromDeploymentEnv.stderr);
    assert.equal(
      hostpathFromDeploymentEnv.stdout.trim(),
      "true|object-storage-backups|false|hostPath: {path: /mnt/backup, type: Directory}",
    );

    const disabled = runBlock({ EASYSUBWAY_MINIO_BACKUP_ENABLED: "false" });
    assert.equal(disabled.status, 0, disabled.stderr);
    assert.equal(
      disabled.stdout.trim(),
      "false||true|persistentVolumeClaim: {claimName: object-storage-backups}",
    );

    const disabledFromEnv = runBlock({}, "EASYSUBWAY_MINIO_BACKUP_ENABLED=false\n");
    assert.equal(disabledFromEnv.status, 0, disabledFromEnv.stderr);
    assert.equal(
      disabledFromEnv.stdout.trim(),
      "false||true|persistentVolumeClaim: {claimName: object-storage-backups}",
    );

    for (const [label, env, deploymentEnv] of [
      ["explicit empty target", { EASYSUBWAY_MINIO_BACKUP_TARGET: "" }, ""],
      ["empty target in deployment.env", {}, "EASYSUBWAY_MINIO_BACKUP_TARGET=\n"],
      ["legacy unprefixed target", { EASYSUBWAY_MINIO_BACKUP_TARGET: "object-storage-backups" }, ""],
      ["unknown mode", { EASYSUBWAY_MINIO_BACKUP_TARGET: "s3:bucket" }, ""],
      ["path-like target", { EASYSUBWAY_MINIO_BACKUP_TARGET: "bad/target" }, ""],
      ["uppercase target", { EASYSUBWAY_MINIO_BACKUP_TARGET: "Object-Storage" }, ""],
      ["leading hyphen target", { EASYSUBWAY_MINIO_BACKUP_TARGET: "-backups" }, ""],
      ["empty pvc name", { EASYSUBWAY_MINIO_BACKUP_TARGET: "pvc:" }, ""],
      ["invalid pvc name", { EASYSUBWAY_MINIO_BACKUP_TARGET: "pvc:Object_Storage" }, ""],
      ["empty hostpath", { EASYSUBWAY_MINIO_BACKUP_TARGET: "hostpath:" }, ""],
      ["relative hostpath", { EASYSUBWAY_MINIO_BACKUP_TARGET: "hostpath:backup" }, ""],
      ["dot relative hostpath", { EASYSUBWAY_MINIO_BACKUP_TARGET: "hostpath:./backup" }, ""],
      ["dotdot hostpath", { EASYSUBWAY_MINIO_BACKUP_TARGET: "hostpath:/mnt/../etc" }, ""],
      ["hostpath with sed delimiter", { EASYSUBWAY_MINIO_BACKUP_TARGET: "hostpath:/mnt/back#up" }, ""],
    ]) {
      const bad = runBlock(env, deploymentEnv);
      assert.equal(bad.status, 2, label);
      assert.match(bad.stderr, /EASYSUBWAY_MINIO_BACKUP_TARGET must be pvc:<valid-name> or hostpath:<absolute-path>|EASYSUBWAY_MINIO_BACKUP_TARGET hostpath target must be an absolute mount path/, label);
    }

    const badEnabled = runBlock({ EASYSUBWAY_MINIO_BACKUP_ENABLED: "yes" });
    assert.equal(badEnabled.status, 2);
    assert.match(badEnabled.stderr, /invalid EASYSUBWAY_MINIO_BACKUP_ENABLED/);

    const k8sDir = fileURLToPath(new URL("infra/homeserver/k3s", root));
    const render = (suspend, target, volumeSpec) => {
      const run = spawnSync("bash", ["-euo", "pipefail", "-c", sedMatch[0]], {
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          WORKDIR: dir,
          K8S_DIR: k8sDir,
          MINIO_BACKUP_SUSPEND: suspend,
          MINIO_BACKUP_TARGET: target,
          MINIO_BACKUP_VOLUME_SPEC: volumeSpec,
        },
      });
      assert.equal(run.status, 0, run.stderr);
      return readFileSync(join(dir, "60-backup-cronjobs.yaml"), "utf8");
    };

    const renderedPvc = render(
      "false",
      "object-storage-backups",
      "persistentVolumeClaim: {claimName: object-storage-backups}",
    );
    assert.doesNotMatch(renderedPvc, /__MINIO_BACKUP_(SUSPEND|TARGET|VOLUME_SPEC)__/);
    assert.equal((renderedPvc.match(/suspend: false/g) ?? []).length, 2);
    assert.equal((renderedPvc.match(/MINIO_BACKUP_TARGET, value: "object-storage-backups"/g) ?? []).length, 2);
    assert.equal((renderedPvc.match(/persistentVolumeClaim: \{claimName: object-storage-backups\}/g) ?? []).length, 2);
    assert.doesNotMatch(renderedPvc, /hostPath:/);

    const renderedHostpath = render(
      "false",
      "object-storage-backups",
      "hostPath: {path: /mnt/backup, type: Directory}",
    );
    assert.doesNotMatch(renderedHostpath, /__MINIO_BACKUP_(SUSPEND|TARGET|VOLUME_SPEC)__/);
    assert.equal((renderedHostpath.match(/suspend: false/g) ?? []).length, 2);
    assert.equal((renderedHostpath.match(/MINIO_BACKUP_TARGET, value: "object-storage-backups"/g) ?? []).length, 2);
    assert.equal((renderedHostpath.match(/hostPath: \{path: \/mnt\/backup, type: Directory\}/g) ?? []).length, 2);
    assert.doesNotMatch(renderedHostpath, /claimName: object-storage-backups/);
    for (const rendered of [renderedPvc, renderedHostpath]) {
      assert.match(rendered, /mc mirror --preserve --remove source\/easysubway-datapacks "\$\{backup_dir\}"/);
      assert.match(rendered, /verify_mc_diff source\/easysubway-datapacks "\$\{backup_dir\}" "object storage backup"/);
      assert.match(rendered, /retention_days=30 rpo_hours=24/);
    }

    const renderedDisabled = render(
      "true",
      "",
      "persistentVolumeClaim: {claimName: object-storage-backups}",
    );
    assert.doesNotMatch(renderedDisabled, /__MINIO_BACKUP_(SUSPEND|TARGET|VOLUME_SPEC)__/);
    assert.equal((renderedDisabled.match(/suspend: true/g) ?? []).length, 2);
    assert.equal((renderedDisabled.match(/MINIO_BACKUP_TARGET, value: ""/g) ?? []).length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Alertmanager Slack webhook auto-provisioning synthesizes alertmanager-receiver-config K8s Secret without leaking the webhook URL and fails closed on malformed/non-HTTPS URLs", () => {
  // homeserver-deploy.yml은 GitOps 단일 경로라 SSH·Slack 시크릿을 호스트로 전달하지 않는다.
  // 비상 수동 도구(homeserver-k8s-deploy.sh + inspect-alertmanager-receiver.py)의 시크릿 합성·실패 닫힘 계약만 검증한다.
  const workflow = read(".github/workflows/homeserver-deploy.yml");
  assert.doesNotMatch(workflow, /SLACK_RELEASE_WEBHOOK_URL|SLACK_SECURITY_WEBHOOK_URL|alertmanager-slack-webhook\.url/);

  const inspectorPath = fileURLToPath(new URL("tools/deploy/lib/inspect-alertmanager-receiver.py", root));
  const dir = mkdtempSync(join(tmpdir(), "homeserver-am-slack-"));
  const outsideDir = mkdtempSync(join(tmpdir(), "homeserver-am-slack-outside-"));
  try {
    const secretToken = "T00000000/B00000000/SUPERSECRETWEBHOOKTOKEN12345";
    const webhookUrl = `https://hooks.slack.com/services/${secretToken}`;
    const webhookFile = join(dir, "webhook.url");
    const amOut = join(dir, "alertmanager.yml");
    const secretOut = join(dir, "alertmanager-secret.json");
    writeFileSync(webhookFile, `${webhookUrl}\n`, { mode: 0o600 });

    const synth = spawnSync(
      "python3",
      [
        inspectorPath,
        "--render-slack-secret",
        "--webhook-file",
        webhookFile,
        "--output-root",
        dir,
        "--alertmanager-out",
        amOut,
        "--secret-out",
        secretOut,
      ],
      { encoding: "utf8" },
    );
    assert.equal(synth.status, 0, synth.stderr);
    assert.equal(synth.stdout.trim(), "configured");
    assert.doesNotMatch(`${synth.stdout}\n${synth.stderr}`, /SUPERSECRETWEBHOOKTOKEN12345|hooks\.slack\.com/);

    const inspectRun = spawnSync("python3", [inspectorPath, amOut], { encoding: "utf8" });
    assert.equal(inspectRun.status, 0, inspectRun.stderr);
    assert.equal(inspectRun.stdout.trim(), "configured");

    const renderedYaml = readFileSync(amOut, "utf8");
    assert.match(renderedYaml, /receiver: operations-slack/);
    assert.match(renderedYaml, /severity = critical/);
    assert.match(renderedYaml, /send_resolved: true/);
    assert.match(renderedYaml, /slack_configs:/);

    const k8sSecret = JSON.parse(readFileSync(secretOut, "utf8"));
    assert.equal(k8sSecret.kind, "Secret");
    assert.equal(k8sSecret.metadata.name, "alertmanager-receiver-config");
    assert.equal(k8sSecret.metadata.namespace, "easysubway");
    assert.equal(k8sSecret.type, "Opaque");
    assert.equal(k8sSecret.stringData["alertmanager.yml"], renderedYaml);

    // Fail-Closed rejection of malformed, non-HTTPS, IP-literal, userinfo, control-char, and symlink inputs
    const badCases = [
      ["http scheme", "http://hooks.slack.com/services/T0/B0/SECRET"],
      ["no path", "https://hooks.slack.com/"],
      ["ip literal", "https://169.254.169.254/latest/meta-data"],
      ["loopback ip", "https://127.0.0.1/services/T0/B0/SECRET"],
      ["localhost", "https://localhost/services/T0/B0/SECRET"],
      ["local domain", "https://hooks.local/services/T0/B0/SECRET"],
      ["userinfo", "https://user:pass@hooks.slack.com/services/T0/B0/SECRET"],
      ["non-443 port", "https://hooks.slack.com:8443/services/T0/B0/SECRET"],
      ["multiline injection", "https://hooks.slack.com/services/A\ninjected: true"],
      ["quote injection", 'https://hooks.slack.com/services/"bad'],
      ["empty", "\n"],
    ];
    for (const [label, badUrl] of badCases) {
      const badFile = join(dir, `bad-${label.replace(/[^a-z0-9]/gi, "-")}.url`);
      writeFileSync(badFile, `${badUrl}\n`, { mode: 0o600 });
      const res = spawnSync(
        "python3",
        [
          inspectorPath,
          "--render-slack-secret",
          "--webhook-file",
          badFile,
          "--output-root",
          dir,
          "--alertmanager-out",
          join(dir, "should-not-exist.yml"),
          "--secret-out",
          join(dir, "should-not-exist.json"),
        ],
        { encoding: "utf8" },
      );
      assert.equal(res.status, 2, `expected exit 2 for ${label}`);
      assert.match(res.stderr, /E_ALERTMANAGER_WEBHOOK_/, label);
      assert.doesNotMatch(`${res.stdout}\n${res.stderr}`, /SECRET|pass@/, `must not echo bad webhook for ${label}`);
    }

    const symWebhook = join(dir, "sym-webhook.url");
    symlinkSync(webhookFile, symWebhook);
    const symRes = spawnSync(
      "python3",
      [
        inspectorPath,
        "--render-slack-secret",
        "--webhook-file",
        symWebhook,
        "--output-root",
        dir,
        "--alertmanager-out",
        join(dir, "sym-out.yml"),
        "--secret-out",
        join(dir, "sym-out.json"),
      ],
      { encoding: "utf8" },
    );
    assert.equal(symRes.status, 2);
    assert.match(symRes.stderr, /E_ALERTMANAGER_WEBHOOK_FILE/);

    const symlinkTarget = join(dir, "symlink-target.yml");
    writeFileSync(symlinkTarget, "sentinel\n");
    const symlinkOutput = join(dir, "sym-output.yml");
    symlinkSync(symlinkTarget, symlinkOutput);
    for (const [label, alertmanagerOut, expected] of [
      ["output outside root", join(outsideDir, "escaped.yml"), /escapes allowed output root/],
      ["output traversal", `${dir}/../${basename(dir)}/traversed.yml`, /traversal or NUL bytes/],
      ["output symlink", symlinkOutput, /refusing to write through symlink/],
    ]) {
      const res = spawnSync(
        "python3",
        [
          inspectorPath,
          "--render-slack-secret",
          "--webhook-file",
          webhookFile,
          "--output-root",
          dir,
          "--alertmanager-out",
          alertmanagerOut,
          "--secret-out",
          join(dir, "should-not-exist.json"),
        ],
        { encoding: "utf8" },
      );
      assert.equal(res.status, 2, `expected exit 2 for ${label}`);
      assert.match(res.stderr, expected, label);
    }
    assert.equal(readFileSync(symlinkTarget, "utf8"), "sentinel\n");
    assert.equal(existsSync(join(outsideDir, "escaped.yml")), false);
    assert.equal(existsSync(join(dir, "should-not-exist.json")), false);

    // Execute the Alertmanager Slack provisioning + strict enforcement block from homeserver-k8s-deploy.sh directly
    const deployScript = read("tools/deploy/homeserver-k8s-deploy.sh");
    const blockMatch = deployScript.match(
      /ALERTMANAGER_SLACK_PROVISIONED="false"[\s\S]*?ERROR: EASYSUBWAY_REQUIRE_ALERTMANAGER_RECEIVER=true blocks deploying a null-only Alertmanager config\\n' >&2\n\t\t\texit 1\n\t\tfi\n\tfi/,
    );
    assert.ok(blockMatch, "Alertmanager Slack provisioning block missing in homeserver-k8s-deploy.sh");

    const runProvisionBlock = (extraEnv = {}, kcBody = "exit 0") => {
      const workdir = mkdtempSync(join(dir, "work-"));
      const kcLog = join(workdir, "kc.log");
      const appliedSecretCopy = join(workdir, "applied-secret.json");
      const harness = [
        "set -Eeuo pipefail",
        `WORKDIR=${JSON.stringify(workdir)}`,
        `REPO_DIR=${JSON.stringify(rootDir)}`,
        `HOME_APP_DIR=${JSON.stringify(join(workdir, "app"))}`,
        `ALERTMANAGER_INSPECTOR_PY=${JSON.stringify(inspectorPath)}`,
        'NS="easysubway"',
        "kc() {",
        `  printf '%s\\n' "$*" >> ${JSON.stringify(kcLog)}`,
        '  if [[ "$1" == "apply" && "$*" == *"alertmanager-receiver-secret.json"* ]]; then',
        `    cp "\${WORKDIR}/alertmanager-receiver-secret.json" ${JSON.stringify(appliedSecretCopy)}`,
        "    return 0",
        "  fi",
        `  ${kcBody}`,
        "}",
        blockMatch[0],
        'printf "ORIGIN=%s|STATUS=%s|REQ=%s\\n" "${ALERTMANAGER_CONFIG_ORIGIN}" "${ALERTMANAGER_RECEIVER_STATUS}" "${REQUIRE_ALERTMANAGER_RECEIVER}"',
      ].join("\n");
      const result = spawnSync("bash", ["-c", harness], {
        encoding: "utf8",
        env: { PATH: process.env.PATH, ...extraEnv },
      });
      return { result, kcLog, appliedSecretCopy, workdir };
    };

    // 1. Slack webhook provided -> applies alertmanager-receiver-config Secret, enforces REQUIRE=true, zero secret leak
    const withWebhook = runProvisionBlock({ EASYSUBWAY_ALERTMANAGER_SLACK_WEBHOOK_FILE: webhookFile });
    assert.equal(withWebhook.result.status, 0, withWebhook.result.stderr);
    assert.equal(
      withWebhook.result.stdout.trim(),
      "ORIGIN=k8s-secret:alertmanager-receiver-config|STATUS=configured|REQ=true",
    );
    assert.doesNotMatch(`${withWebhook.result.stdout}\n${withWebhook.result.stderr}`, /SUPERSECRETWEBHOOKTOKEN12345|hooks\.slack\.com/);
    assert.match(readFileSync(withWebhook.kcLog, "utf8"), /apply --server-side=true --field-manager=easysubway-deploy --force-conflicts -f .*alertmanager-receiver-secret\.json/);
    const appliedSecret = JSON.parse(readFileSync(withWebhook.appliedSecretCopy, "utf8"));
    assert.equal(appliedSecret.metadata.name, "alertmanager-receiver-config");
    assert.match(appliedSecret.stringData["alertmanager.yml"], /send_resolved: true/);
    assert.equal(existsSync(join(withWebhook.workdir, "alertmanager-receiver-secret.json")), false, "temp secret manifest must be deleted immediately after apply");

    // 2. Neither host file nor secret -> dry-run default passes with null_only warning unless REQUIRE=true
    const dryRun = runProvisionBlock();
    assert.equal(dryRun.result.status, 0, dryRun.result.stderr);
    assert.equal(dryRun.result.stdout.trim(), "ORIGIN=repo-local-default|STATUS=null_only|REQ=false");
    assert.match(dryRun.result.stderr, /WARNING: alertmanager config/);

    // 3. Existing null-only K8s Secret automatically sets REQUIRE=true and fails closed
    const nullOnlyB64 = Buffer.from("route:\n  receiver: operations-null\nreceivers:\n  - name: operations-null\n", "utf8").toString("base64");
    const nullSecret = runProvisionBlock({}, `if [[ "$1" == "get" && "$2" == "secret" ]]; then printf '%s' ${JSON.stringify(nullOnlyB64)}; fi; return 0`);
    assert.equal(nullSecret.result.status, 1);
    assert.match(nullSecret.result.stderr, /EASYSUBWAY_REQUIRE_ALERTMANAGER_RECEIVER=true blocks deploying a null-only Alertmanager config/);

    // 4. Malformed webhook URL fails closed with exit 2 and never leaks value
    const badEnv = runProvisionBlock({ EASYSUBWAY_ALERTMANAGER_SLACK_WEBHOOK_URL: "http://hooks.slack.com/services/T0/B0/LEAKME" });
    assert.equal(badEnv.result.status, 2);
    assert.match(badEnv.result.stderr, /E_ALERTMANAGER_WEBHOOK_INVALID/);
    assert.doesNotMatch(`${badEnv.result.stdout}\n${badEnv.result.stderr}`, /LEAKME/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  }
});
