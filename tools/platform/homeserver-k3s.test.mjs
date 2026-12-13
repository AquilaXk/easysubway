import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const helperPath = fileURLToPath(new URL("tools/deploy/homeserver-journey-helper.py", root));
const K8S = "infra/homeserver/k3s";
const MANIFESTS = ["00-namespace-rbac.yaml", "10-data.yaml", "20-backend.yaml", "30-caddy.yaml", "40-cloudflared.yaml"];

test("k3s 매니페스트의 외부 이미지는 모두 sha256 다이제스트로 고정한다(백엔드는 배포 시 치환)", () => {
  for (const name of MANIFESTS) {
    for (const line of read(`${K8S}/${name}`).split("\n").filter((l) => /^\s+image:/.test(l))) {
      const value = line.replace(/^\s+image:\s*/, "").trim();
      if (value === "__BACKEND_IMAGE__") continue;
      assert.match(value, /@sha256:[a-f0-9]{64}$/, `${name}: ${value}`);
    }
  }
  assert.match(read(`${K8S}/20-backend.yaml`), /image: __BACKEND_IMAGE__/);
});

test("k3s 매니페스트와 설정에는 시크릿 값이 없고 호스트 포트·hostNetwork를 쓰지 않는다", () => {
  for (const name of [...MANIFESTS, "config.yaml", "Caddyfile"]) {
    const text = read(`${K8S}/${name}`);
    assert.doesNotMatch(text, /hostPort|hostNetwork:\s*true|privileged:\s*true/u, name);
    assert.doesNotMatch(text, /(password|secret|token)\s*[:=]\s*["']?[A-Za-z0-9+/=_-]{16,}/iu, name);
  }
  assert.doesNotMatch(read(`${K8S}/config.yaml`), /^bind-address:/m);
  assert.match(read(`${K8S}/config.yaml`), /- traefik/);
  assert.match(read(`${K8S}/config.yaml`), /- servicelb/);
});

test("k3s Caddyfile은 파드 CIDR(10.42.0.0/16)의 cloudflared만 CF-Connecting-IP를 신뢰하고 내부 경로를 404로 막는다", () => {
  const caddy = read(`${K8S}/Caddyfile`);
  assert.match(caddy, /^:8080 \{/m);
  assert.match(caddy, /10\.42\.0\.0\/16/);
  assert.match(caddy, /\/actuator\/\*/);
  assert.match(caddy, /\/internal\/\*/);
});

test("k3s 모든 컨테이너는 ephemeral-storage 상한을 선언하고 Caddy는 비특권 포트·최소 권한으로 실행된다", () => {
  for (const name of ["10-data.yaml", "20-backend.yaml", "30-caddy.yaml", "40-cloudflared.yaml"]) {
    const manifest = read(`${K8S}/${name}`);
    const limitBlocks = [...manifest.matchAll(/limits:\s*\{[^}]+\}/g)];
    assert.ok(limitBlocks.length >= 1, `${name}: resource limits block missing`);
    for (const [block] of limitBlocks) {
      assert.match(block, /ephemeral-storage:/, `${name}: missing ephemeral-storage limit in ${block}`);
    }
  }
  const caddyManifest = read(`${K8S}/30-caddy.yaml`);
  assert.match(caddyManifest, /containerPort: 8080/);
  assert.match(caddyManifest, /runAsNonRoot: true/);
  assert.match(caddyManifest, /capabilities: \{drop: \["ALL"\]\}/);
  assert.match(caddyManifest, /name: strip-caddy-filecap/);
  assert.match(caddyManifest, /rm -f \/caddy-bin\/caddy \/caddy-bin\/caddy\.tmp && cp \/usr\/bin\/caddy \/caddy-bin\/caddy\.tmp && chmod 0555 \/caddy-bin\/caddy\.tmp && mv -f \/caddy-bin\/caddy\.tmp \/caddy-bin\/caddy/);
  assert.match(caddyManifest, /command: \["\/caddy-bin\/caddy"\]/);
  assert.match(caddyManifest, /mountPath: \/caddy-bin, readOnly: true/);
  const caddyImages = caddyManifest
    .split("\n")
    .filter((line) => /^\s+image:/.test(line))
    .map((line) => line.replace(/^\s+image:\s*/, "").trim());
  assert.equal(caddyImages.length, 2, "strip-caddy-filecap initContainer와 caddy 본 컨테이너가 모두 이미지를 선언해야 한다");
  assert.equal(new Set(caddyImages).size, 1, "strip-caddy-filecap initContainer와 caddy 본 컨테이너는 동일 다이제스트를 공유해야 한다");
  assert.doesNotMatch(caddyManifest, /NET_BIND_SERVICE/);
  assert.doesNotMatch(caddyManifest, /emptyDir:\s*\{\s*\}/);
});

test("백엔드 Deployment는 Journey active readiness를 요구하고 무중단 롤링이다", () => {
  const backend = read(`${K8S}/20-backend.yaml`);
  assert.match(backend, /maxUnavailable: 0/);
  assert.match(backend, /maxSurge: 1/);
  assert.match(backend, /\/actuator\/health\/readiness/);
  assert.match(backend, /\/internal\/v1\/journey\/readiness\/active/);
  assert.match(backend, /"__BACKEND_ENV_SHA256__"/);
});

test("RBAC는 easysubway 네임스페이스 Role로 한정하고 클러스터 권한을 주지 않는다", () => {
  const rbac = read(`${K8S}/00-namespace-rbac.yaml`);
  assert.doesNotMatch(rbac, /kind:\s*ClusterRole/u);
  assert.match(rbac, /kind: Role\b/);
  assert.match(rbac, /pods\/portforward/);
});

test("부트스트랩 스크립트는 고정 버전·SHA-256·x86_64·루트 전제를 Fail-Closed로 검사한다", () => {
  const script = read("tools/platform/bootstrap-homeserver-k3s.sh");
  const service = read(`${K8S}/easysubway-k3s.service`);
  assert.match(service, /ExecStart=\/usr\/local\/bin\/k3s server --config \/etc\/rancher\/k3s\/config\.yaml/);
  assert.match(script, /K3S_SERVICE_SOURCE="\$\{ROOT_DIR\}\/infra\/homeserver\/k3s\/easysubway-k3s\.service"/);
  assert.match(script, /K3S_VERSION="v1\.36\.3\+k3s1"/);
  assert.match(script, /K3S_BINARY_SHA256="[a-f0-9]{64}"/);
  assert.match(script, /E_K3S_ARCH expected x86_64/);
  assert.match(script, /E_K3S_ROOT/);
  assert.match(script, /E_K3S_DOWNLOAD_DIGEST/);
  assert.match(script, /E_K3S_RBAC_CLUSTER_SCOPE/);
  assert.match(script, /ufw allow from 10\.42\.0\.0\/16/);
  assert.match(script, /ufw allow from 10\.43\.0\.0\/16/);
  assert.equal(spawnSync("bash", ["-n", fileURLToPath(new URL("tools/platform/bootstrap-homeserver-k3s.sh", root))]).status, 0);
});

test("k3s 배포 스크립트는 다이제스트만 받고 롤백·활성화·에지 보안 검사를 포함한다", () => {
  const path = fileURLToPath(new URL("tools/deploy/homeserver-k8s-deploy.sh", root));
  assert.equal(spawnSync("bash", ["-n", path]).status, 0);
  const script = read("tools/deploy/homeserver-k8s-deploy.sh");
  assert.ok(script.includes("^ghcr\\.io/aquilaxk/easysubway-backend@sha256:[a-f0-9]{64}$"));
  assert.match(script, /rollout undo deployment\/backend/);
  assert.match(script, /easysubway\\\.io\/backend-env-sha256/);
  assert.match(script, /\$4 == sha/);
  assert.match(script, /activate-journey/);
  assert.match(script, /ensure-minio-bucket/);
  assert.match(script, /render-k8s-secrets/);
  assert.match(script, /kc delete -f "\$\{WORKDIR\}\/secrets\.json" --ignore-not-found/);
  assert.match(script, /kc create -f "\$\{WORKDIR\}\/secrets\.json"/);
  assert.doesNotMatch(script, /kc apply -f "\$\{WORKDIR\}\/secrets\.json"/);
  assert.match(script, /--address 127\.0\.0\.1/);
  assert.match(script, /"\$\{K3S_BINARY\}" kubectl -n "\$\{NS\}" port-forward .* 9>&- &/);
  assert.match(script, /already in use by a stale listener/);
  assert.match(script, /kc wait --for=jsonpath=.\{\.status\.containerStatuses\[0\]\.started\}.=true/);
  assert.match(script, /seq 1 60/);
  assert.match(script, /port-forward to %s did not open/);
  for (const blocked of ["/actuator/prometheus", "/internal/probe"]) assert.ok(script.includes(blocked), blocked);
  assert.doesNotMatch(script, /docker compose/);
});

test("render-k8s-secrets는 k8s 서비스 DNS·신뢰 프록시를 주입하고 값을 stdout JSON에만 쓴다", () => {
  const dir = mkdtempSync(join(tmpdir(), "k8s-secrets-"));
  try {
    writeFileSync(join(dir, "compose.env"), [
      "EASYSUBWAY_POSTGRES_PASSWORD=pgpass-unit",
      "EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY=minio-user-unit",
      "EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY=minio-secret-unit",
      "EASYSUBWAY_CF_TUNNEL_TOKEN=tunnel-unit",
      "",
    ].join("\n"), { mode: 0o600 });
    writeFileSync(join(dir, "backend.env"), "EASYSUBWAY_DATASOURCE_URL=jdbc:postgresql://old:5432/x\nFOO=bar\n", { mode: 0o600 });
    writeFileSync(join(dir, "journey.json"), JSON.stringify({ EASYSUBWAY_JOURNEY_V3_ACTIVE: "true" }), { mode: 0o600 });
    const run = spawnSync("python3", [helperPath, "render-k8s-secrets", join(dir, "compose.env"), join(dir, "backend.env"), join(dir, "journey.json")], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stderr, /^backend-env-sha256=[a-f0-9]{64}\n$/);
    assert.doesNotMatch(run.stderr, /pgpass-unit|minio-secret-unit|tunnel-unit/);
    const list = JSON.parse(run.stdout);
    const byName = Object.fromEntries(list.items.map((item) => [item.metadata.name, item.stringData]));
    assert.deepEqual(Object.keys(byName).sort(), ["backend-env", "data-credentials", "edge-secrets", "object-storage-credentials"]);
    assert.equal(byName["backend-env"].EASYSUBWAY_DATASOURCE_URL, "jdbc:postgresql://postgres:5432/easysubway");
    assert.equal(byName["backend-env"].EASYSUBWAY_TRUSTED_PROXY_CIDRS, "10.42.0.0/16");
    assert.equal(byName["backend-env"].EASYSUBWAY_JOURNEY_V3_ACTIVE, "true");
    assert.equal(byName["backend-env"].FOO, "bar");
    assert.equal(byName["edge-secrets"]["tunnel-token"], "tunnel-unit");
    const missing = spawnSync("python3", [helperPath, "render-k8s-secrets", join(dir, "backend.env"), join(dir, "backend.env"), join(dir, "journey.json")], { encoding: "utf8" });
    assert.notEqual(missing.status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("inject-defaults는 백엔드가 기동을 거부하는 폐기 관리자 키를 배포 env에서 제거한다", () => {
  const dir = mkdtempSync(join(tmpdir(), "k8s-legacy-env-"));
  try {
    const envPath = join(dir, "deployment.env");
    writeFileSync(envPath, [
      "EASYSUBWAY_ROUTE_V2_PLAY_INTEGRITY_CERTIFICATE_SHA256=" + "c".repeat(43),
      "EASYSUBWAY_ADMIN_PLATFORM_FLAGS_RBAC_ENFORCEMENT=false",
      "EASYSUBWAY_ADMIN_BREAK_GLASS_PASSWORD=unit-only",
      "KEEP_ME=1",
      "",
    ].join("\n"), { mode: 0o600 });
    const run = spawnSync("python3", [helperPath, "inject-defaults", envPath], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    const text = readFileSync(envPath, "utf8");
    assert.doesNotMatch(text, /EASYSUBWAY_ADMIN_PLATFORM_FLAGS_RBAC_ENFORCEMENT|EASYSUBWAY_ADMIN_BREAK_GLASS_PASSWORD/);
    assert.match(text, /^KEEP_ME=1$/m);
    const guard = readFileSync(new URL("backend/src/main/java/com/easysubway/admin/transition/AdminPlatformTransitionLegacyConfigurationGuard.java", root), "utf8");
    for (const key of guard.match(/"EASYSUBWAY_ADMIN_[A-Z_]+"/g)) {
      assert.ok(readFileSync(helperPath, "utf8").includes(key), `${key} must be stripped by the helper`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
