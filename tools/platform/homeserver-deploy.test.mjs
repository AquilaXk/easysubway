import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  assert.match(workflow, /HOME_GHCR_USERNAME="\$\{5:-\}"/);
  assert.match(workflow, /ROUTE_BUNDLE_DESCRIPTOR_URL="\$\{6:-\}"/);
  assert.match(workflow, /OBSERVABILITY_ENABLED="\$\{7:-\}"/);
  assert.match(workflow, /VAR_OBSERVABILITY_ENABLED: \$\{\{ vars\.EASYSUBWAY_K3S_OBSERVABILITY_ENABLED \}\}/);
  assert.match(workflow, /EASYSUBWAY_K3S_OBSERVABILITY_ENABLED="\$\{OBSERVABILITY_ENABLED\}"/);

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
    const { mkdirSync } = await import("node:fs");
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
