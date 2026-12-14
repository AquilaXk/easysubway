import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
import { createHash, generateKeyPairSync } from "node:crypto";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
        publicBaseUrl: "https://objectstorage.ap-seoul-1.oraclecloud.com/n/axvym6vk8g7i/b/easysubway-datapacks/o",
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

test(".github/workflows/homeserver-deploy.yml enforces Tailscale OAuth, strict known_hosts, fail-closed digest resolution, and immutable deploys", () => {
  const workflow = read(".github/workflows/homeserver-deploy.yml");
  assert.match(workflow, /uses: tailscale\/github-action@[a-f0-9]{40}/);
  assert.match(workflow, /oauth-client-id: \$\{\{ secrets\.TS_OAUTH_CLIENT_ID \}\}/);
  assert.match(workflow, /oauth-secret: \$\{\{ secrets\.TS_OAUTH_SECRET \}\}/);
  assert.match(workflow, /StrictHostKeyChecking=yes/);
  assert.doesNotMatch(workflow, /ssh-keyscan/);
  assert.match(workflow, /\\\.ts\\\.net\$/);
  assert.match(workflow, /\^ghcr\\\.io\/aquilaxk\/easysubway-backend@sha256:\[a-f0-9\]\{64\}\$/);
  assert.match(workflow, /\/\/ empty/);
  assert.match(workflow, /HOME_APP_DIR.*== \*\.\.\*/);
  assert.match(workflow, /bash "\$\{HOME_APP_DIR\}\/repo\/tools\/deploy\/homeserver-k8s-deploy\.sh"/);
  assert.match(workflow, /"\$\(sh_quote "\$\{HOME_GHCR_USERNAME\}"\)"/);
  assert.match(workflow, /"\$\(sh_quote "\$\{INPUT_DESCRIPTOR_URL\}"\)"/);
  assert.match(workflow, /"\$\(sh_quote "\$\{OBSERVABILITY_ENABLED\}"\)"/);
  assert.match(workflow, /"\$\(sh_quote "\$\{DEPLOY_ACTION\}"\)"/);
  assert.match(workflow, /"\$\(sh_quote "\$\{STAGED_SHA256\}"\)"/);
  assert.match(workflow, /HOME_GHCR_USERNAME="\$\{5:-\}"/);
  assert.match(workflow, /ROUTE_BUNDLE_DESCRIPTOR_URL="\$\{6:-\}"/);
  assert.match(workflow, /OBSERVABILITY_ENABLED="\$\{7:-\}"/);
  assert.match(workflow, /DEPLOY_ACTION="\$\{8:-deploy\}"/);
  assert.match(workflow, /EXPECTED_STAGED_SHA256="\$\{9:-\}"/);
  assert.match(workflow, /VAR_OBSERVABILITY_ENABLED: \$\{\{ vars\.EASYSUBWAY_K3S_OBSERVABILITY_ENABLED \}\}/);
  assert.match(workflow, /EASYSUBWAY_K3S_OBSERVABILITY_ENABLED="\$\{OBSERVABILITY_ENABLED\}"/);
  assert.match(workflow, /options:\n\s+- "deploy"\n\s+- "rollback"/);
  assert.match(workflow, /\^\(main\|sha-\[a-f0-9\]\{40\}\)\$/);
  assert.match(workflow, /workflows\/backend-ci\.yml\/runs\?branch=main&status=success&head_sha=/);
  assert.match(workflow, /workflows\/backend-release-artifacts\.yml\/runs\?branch=main&status=success&head_sha=/);
  assert.match(workflow, /--print-staged-sha256/);
  assert.match(workflow, /--check-staged "\$\{EXPECTED_STAGED_SHA256\}"/);
  assert.match(workflow, /Verify live production edge probe/);
  assert.match(workflow, /Clean up ephemeral SSH and registry credentials[\s\S]*if: always\(\)/);

  // OpenSSH는 원격 명령 argv를 공백으로 이어 원격 sh -c로 넘긴다. 워크플로의 실제 sh_quote를 실행해
  // 빈 HOME_GHCR_USERNAME·INPUT_DESCRIPTOR_URL·OBSERVABILITY_ENABLED 조합에서 위치 인자 밀림·unbound variable이 없는지 실측 검증한다.
  const quoteFnMatch = workflow.match(/sh_quote\(\) \{[\s\S]*?\n          \}/);
  assert.ok(quoteFnMatch, "sh_quote helper must exist in homeserver-deploy.yml");
  const quoteFn = quoteFnMatch[0].replace(/^          /gm, "");
  const cases = [
    ["", "", ""],
    ["", "https://objectstorage.ap-seoul-1.oraclecloud.com/n/ns/b/bkt/o/server-route-bundle-publication-descriptors/v2/" + "a".repeat(64) + ".json", "true"],
    ["aquilaxk", "", "false"],
    ["aquilaxk", "https://objectstorage.ap-seoul-1.oraclecloud.com/n/ns/b/bkt/o/server-route-bundle-publication-descriptors/v2/" + "b".repeat(64) + ".json", ""],
    ["user'name", "", "true"],
  ];
  for (const [ghcrUser, descUrl, obsEnabled] of cases) {
    const sim = spawnSync(
      "bash",
      [
        "-euo",
        "pipefail",
        "-c",
        [
          quoteFn,
          'cmd="bash -s -- $(sh_quote "$1") $(sh_quote "$2") $(sh_quote "$3") $(sh_quote "$4") $(sh_quote "$5") $(sh_quote "$6") $(sh_quote "$7")"',
          'sh -c "${cmd}" <<\'REMOTE\'',
          "set -euo pipefail",
          'printf "%s|%s|%s|%s|%s|%s|%s\\n" "$1" "$2" "$3" "$4" "${5:-}" "${6:-}" "${7:-}"',
          "REMOTE",
        ].join("\n"),
        "--",
        "/opt/easysubway",
        "d".repeat(40),
        `ghcr.io/aquilaxk/easysubway-backend@sha256:${"e".repeat(64)}`,
        "/tmp/easysubway-deploy.123456",
        ghcrUser,
        descUrl,
        obsEnabled,
      ],
      { encoding: "utf8" },
    );
    assert.equal(sim.status, 0, `ssh arg simulation failed for (${ghcrUser}, ${descUrl}, ${obsEnabled}): ${sim.stderr}`);
    assert.equal(
      sim.stdout.trim(),
      `/opt/easysubway|${"d".repeat(40)}|ghcr.io/aquilaxk/easysubway-backend@sha256:${"e".repeat(64)}|/tmp/easysubway-deploy.123456|${ghcrUser}|${descUrl}|${obsEnabled}`,
    );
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
  const server = createServer((req, res) => {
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
    res.writeHead(500);
    res.end("unexpected");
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
      "infra/alertmanager/alertmanager.local.yml",
      "infra/alertmanager/templates/email.tmpl",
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
      "tools/deploy/prepare-deployment-env.sh",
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

    // Tampered manifest committed to repo fails closed on digest mismatch
    writeFileSync(join(repoCopy, "infra/homeserver/k3s/Caddyfile"), "# tampered\n", "utf8");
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

test("tools/deploy/homeserver-k8s-deploy.sh DEPLOY_ACTION=rollback fails closed without prior revision and verifies undo rollout + edge checks", async () => {
  const deployScriptPath = fileURLToPath(new URL("tools/deploy/homeserver-k8s-deploy.sh", root));
  const dir = mkdtempSync(join(tmpdir(), "homeserver-rollback-test-"));
  // Pick a free ephemeral loopback port and release it before start_port_forward claims it via fake k3s.
  const probeServer = createServer();
  await new Promise((resolve) => probeServer.listen(0, "127.0.0.1", resolve));
  const { port } = probeServer.address();
  await new Promise((resolve) => probeServer.close(resolve));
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
        '  *"port-forward"*)',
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
' "${port}" ;;`,
        '  *"get deployment backend"*)',
        `    printf '%s' "${rolledBackImage}"`,
        "    exit 0 ;;",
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
      SMOKE_LOCAL_PORT: String(port),
    };

    // Fail closed when fewer than 2 revisions exist
    const noPrev = await execFileAsync("bash", [deployScriptPath], {
      env: { ...baseEnv, FAKE_REVISIONS: "1" },
      encoding: "utf8",
    }).then(() => ({ ok: true }), (err) => ({ ok: false, stderr: err.stderr }));
    assert.equal(noPrev.ok, false);
    assert.match(noPrev.stderr, /E_ROLLBACK_NO_PREVIOUS_REVISION/);

    // Succeed when >= 2 revisions exist, executing undo + status + edge smoke + state file update
    const ok = await execFileAsync("bash", [deployScriptPath], {
      env: { ...baseEnv, FAKE_REVISIONS: "2" },
      encoding: "utf8",
    });
    assert.match(ok.stdout, new RegExp(`homeserver k3s rollback complete: sha=${"a".repeat(40)} image=${rolledBackImage}`));
    const state = readFileSync(join(sharedDir, "active-release.env"), "utf8");
    assert.match(state, new RegExp(`^EASYSUBWAY_BACKEND_IMAGE=${rolledBackImage}$`, "m"));
    assert.match(state, /^EASYSUBWAY_DEPLOY_ACTION=rollback$/m);
    assert.match(state, /^EASYSUBWAY_TRAFFIC_GENERATION=42$/m);
    const invocations = readFileSync(k3sLog, "utf8");
    assert.match(invocations, /rollout undo deployment\/backend/);
    assert.match(invocations, /rollout status deployment\/backend/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
