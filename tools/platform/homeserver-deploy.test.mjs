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
const deployScriptPath = fileURLToPath(new URL("tools/deploy/homeserver-deploy.sh", root));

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
  const composeRaw = read("infra/homeserver/docker-compose.homeserver.yml");
  const digest = createHash("sha256").update(policyRaw, "utf8").digest("hex");

  assert.equal(digest, "6fdecdfb0f7f00ff1987969b63045186e08bf43917757643ceda670394e6a4a2");
  assert.match(composeRaw, new RegExp(`EASYSUBWAY_JOURNEY_PROFILE_RESOURCE_POLICY_SHA256:\\s*${digest}`));
  assert.equal((composeRaw.match(/<<:\s*\*homeserver-backend-environment/g) ?? []).length, 2);
});

test("infra/homeserver/docker-compose.homeserver.yml pins OCI digests, avoids tunnel interpolation failures, and hides TUNNEL_TOKEN from argv", () => {
  const composeRaw = read("infra/homeserver/docker-compose.homeserver.yml");
  const imageLines = [...composeRaw.matchAll(/^\s+image:\s*(\S+)\s*$/gm)].map((match) => match[1]);
  assert.equal(imageLines.length, 2, "caddy and cloudflared images must be declared");
  for (const image of imageLines) {
    assert.match(image, /@sha256:[a-f0-9]{64}$/, `image must be digest pinned: ${image}`);
  }
  assert.match(composeRaw, /"127\.0\.0\.1:\$\{EASYSUBWAY_CADDY_HTTP_PORT:-80\}:80"/);
  assert.doesNotMatch(composeRaw, /0\.0\.0\.0/);
  assert.doesNotMatch(composeRaw, /--token/);
  assert.match(composeRaw, /TUNNEL_TOKEN:\s*\$\{EASYSUBWAY_CF_TUNNEL_TOKEN:-\}/);
  assert.match(composeRaw, /EASYSUBWAY_JOURNEY_V3_READINESS_INSTANCE_ID:\s*backend\b/);
  assert.match(composeRaw, /EASYSUBWAY_JOURNEY_V3_READINESS_INSTANCE_ID:\s*backend-standby\b/);
});

test("infra/homeserver/caddy/Caddyfile restricts CF-Connecting-IP to Docker bridge peer and blocks internal/actuator routes", () => {
  const caddyfile = read("infra/homeserver/caddy/Caddyfile");
  assert.match(caddyfile, /auto_https off/);
  assert.match(caddyfile, /remote_ip 172\.18\.0\.0\/16/);
  assert.match(caddyfile, /@publicHealth path \/actuator\/health\/readiness \/actuator\/health\/liveness/);
  assert.match(caddyfile, /@denyActuator path \/actuator \/actuator\/\*/);
  assert.match(caddyfile, /@denyInternal path \/internal \/internal\/\*/);
  assert.match(caddyfile, /request_header -X-Forwarded-For/);
  assert.match(caddyfile, /X-Content-Type-Options "nosniff"/);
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
});

test("tools/deploy/homeserver-deploy.sh passes bash syntax check and references readiness + Journey activation", () => {
  const syntax = spawnSync("bash", ["-n", deployScriptPath], { encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);
  const script = read("tools/deploy/homeserver-deploy.sh");
  assert.match(script, /\/actuator\/health\/readiness/);
  assert.match(script, /activate-journey/);
  assert.match(script, /ensure-minio-bucket/);
  assert.match(script, /compose\.env\.prev/);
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

    // Verify docker compose config --quiet succeeds WITHOUT EASYSUBWAY_CF_TUNNEL_TOKEN when docker CLI is available
    const dockerCheck = spawnSync("docker", ["compose", "version"], { encoding: "utf8" });
    if (dockerCheck.status === 0) {
      const composeEnvPath = join(dir, "compose.env");
      writeFileSync(
        composeEnvPath,
        [
          "EASYSUBWAY_POSTGRES_DB=easysubway",
          "EASYSUBWAY_POSTGRES_USER=easysubway",
          "EASYSUBWAY_POSTGRES_PASSWORD=test-password",
          "EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY=test-access",
          "EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY=test-secret",
        ].join("\n") + "\n",
        "utf8",
      );
      const composeCheck = spawnSync(
        "bash",
        [
          "-c",
          `set -euo pipefail; source "${join(outDir, "journey-runtime.sh")}"; ` +
            `EASYSUBWAY_BACKEND_IMAGE="${image}" EASYSUBWAY_BACKEND_ENV_FILE="${backendEnvPath}" ` +
            `docker compose --env-file "${composeEnvPath}" ` +
            `-f "${join(rootDir, "infra/docker-compose.yml")}" ` +
            `-f "${join(rootDir, "infra/homeserver/docker-compose.homeserver.yml")}" config --quiet`,
        ],
        { encoding: "utf8" },
      );
      assert.equal(composeCheck.status, 0, composeCheck.stderr);
    }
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
