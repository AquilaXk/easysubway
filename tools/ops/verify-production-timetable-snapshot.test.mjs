import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import test, { afterEach } from "node:test";
import { fileURLToPath } from "node:url";
import { createSandboxRegistry, installK3sTestStub } from "./k3s-test-helpers.mjs";

const SCRIPT = fileURLToPath(new URL("./verify-production-timetable-snapshot.sh", import.meta.url));
const sandboxes = createSandboxRegistry();

afterEach(() => {
  sandboxes.cleanup();
});

function createK3sSandbox() {
  const root = sandboxes.createRoot("verify-timetable-k3s-");
  const deployRoot = path.join(root, "deploy");
  const sharedDir = path.join(deployRoot, "shared");
  const binDir = path.join(root, "bin");
  mkdirSync(sharedDir, { recursive: true });
  mkdirSync(binDir, { recursive: true });

  const sha = "a".repeat(40);
  const digest = "b".repeat(64);
  const image = `ghcr.io/aquilaxk/easysubway-backend@sha256:${digest}`;
  writeFileSync(
    path.join(sharedDir, "active-release.env"),
    `EASYSUBWAY_DEPLOY_SHA=${sha}\nEASYSUBWAY_BACKEND_IMAGE=${image}\n`,
    { mode: 0o600 },
  );

  const evidenceFile = path.join(root, "evidence.json");
  const evidence = {
    snapshotSha256: "c".repeat(64),
    snapshotId: "server-timetable-snapshot-20261213",
    schemaIdentity: "timetable-v3",
    sourceArtifact: {
      id: "artifact-1",
      sha256: "d".repeat(64),
      completenessEvidenceSha256: "e".repeat(64),
    },
    canonicalPackIdentity: {
      sha256: "f".repeat(64),
      sqliteSha256: "1".repeat(64),
    },
    canonicalStationSet: {
      version: "v2026.12",
      sha256: "2".repeat(64),
      memberCount: 777,
    },
    sourceLineageSha256: "3".repeat(64),
    evidenceHash: "4".repeat(64),
    rowCounts: {
      calendars: 3,
      routes: 23,
      trips: 1000,
      stopTimes: 20000,
      subwayTrips: 950,
      subwayStopTimes: 19000,
      itxTrips: 50,
      itxStopTimes: 1000,
      routeServiceEvidence: 1,
    },
    freshUntil: "2027-01-01T00:00:00.000Z",
  };
  writeFileSync(evidenceFile, JSON.stringify(evidence));
  const expectedRow = [
    evidence.snapshotSha256,
    evidence.snapshotId,
    evidence.schemaIdentity,
    evidence.sourceArtifact.id,
    evidence.sourceArtifact.sha256,
    evidence.sourceArtifact.completenessEvidenceSha256,
    evidence.canonicalPackIdentity.sha256,
    evidence.canonicalPackIdentity.sqliteSha256,
    evidence.canonicalStationSet.version,
    evidence.canonicalStationSet.sha256,
    evidence.canonicalStationSet.memberCount,
    evidence.sourceLineageSha256,
    evidence.evidenceHash,
    3,
    23,
    1000,
    20000,
    950,
    19000,
    50,
    1000,
    1,
    "2027-01-01T00:00:00Z",
  ].join("|");

  const { kubeconfig, k3sStub, k3sLog } = installK3sTestStub({
    root,
    binDir,
    bodyLines: [
      'if [[ "$*" == *"containers[0].image"* && "$*" == *"get deployment backend"* ]]; then',
      '  printf "%s" "${K3S_RUNTIME_IMAGE}"',
      "  exit 0",
      "fi",
      'if [[ "$*" == *"status.observedGeneration"* ]]; then',
      '  printf "%s" "${K3S_ROLLOUT_STATE:-2|2|1|1|1|1|}"',
      "  exit 0",
      "fi",
      'if [[ "$*" == *"get pods -l app.kubernetes.io/name=backend"* ]]; then',
      '  printf "%s\\t%s\\t%s\\n" "${K3S_POD_IMAGE:-${K3S_RUNTIME_IMAGE}}" "${K3S_POD_PHASE:-Running}" "${K3S_POD_READY:-true}"',
      "  exit 0",
      "fi",
      'if [[ "$*" == *"exec statefulset/postgres"* ]]; then',
      '  printf "%s" "${K3S_IDENTITY_ROW}"',
      "  exit 0",
      "fi",
      'echo "unexpected k3s call: $*" >&2; exit 99',
    ],
  });
  return { root, deployRoot, sha, image, evidenceFile, expectedRow, kubeconfig, k3sStub, k3sLog };
}

test("verify-production-timetable-snapshot.sh supports EASYSUBWAY_RUNTIME=k3s and fails closed on permission, image, or identity drift", () => {
  assert.equal(spawnSync("bash", ["-n", SCRIPT]).status, 0);
  const sb = createK3sSandbox();
  const baseEnv = {
    ...process.env,
    EASYSUBWAY_RUNTIME: "k3s",
    DEPLOY_ROOT: sb.deployRoot,
    EXPECTED_DEPLOYED_SHA: sb.sha,
    EASYSUBWAY_TIMETABLE_EVIDENCE_FILE: sb.evidenceFile,
    K3S_BINARY: sb.k3sStub,
    KUBECONFIG: sb.kubeconfig,
    K3S_LOG_FILE: sb.k3sLog,
    K3S_RUNTIME_IMAGE: sb.image,
    K3S_IDENTITY_ROW: sb.expectedRow,
  };

  const badRuntime = spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: { ...baseEnv, EASYSUBWAY_RUNTIME: "invalid" },
  });
  assert.equal(badRuntime.status, 2);

  const denied = spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: { ...baseEnv, K3S_CAN_EXEC: "no" },
  });
  assert.notEqual(denied.status, 0);
  assert.match(denied.stderr, /lacks pods\/exec permission/u);

  const imageMismatch = spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: { ...baseEnv, K3S_RUNTIME_IMAGE: `ghcr.io/aquilaxk/easysubway-backend@sha256:${"0".repeat(64)}` },
  });
  assert.notEqual(imageMismatch.status, 0);
  assert.match(imageMismatch.stderr, /image digest mismatch/u);

  const stuckRollout = spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: { ...baseEnv, K3S_ROLLOUT_STATE: "3|3|1|0|1|1|1" },
  });
  assert.notEqual(stuckRollout.status, 0);
  assert.match(stuckRollout.stderr, /rollout has not converged/u);

  const staleGeneration = spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: { ...baseEnv, K3S_ROLLOUT_STATE: "3|2|1|1|1|1|" },
  });
  assert.notEqual(staleGeneration.status, 0);
  assert.match(staleGeneration.stderr, /rollout has not converged/u);

  const oldPodRunning = spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: { ...baseEnv, K3S_POD_IMAGE: `ghcr.io/aquilaxk/easysubway-backend@sha256:${"0".repeat(64)}` },
  });
  assert.notEqual(oldPodRunning.status, 0);
  assert.match(oldPodRunning.stderr, /no Running Ready backend pod matching expected image digest/u);

  const symlinkEvidence = path.join(sb.root, "evidence-link.json");
  symlinkSync(sb.evidenceFile, symlinkEvidence);
  const badEvidenceLink = spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: { ...baseEnv, EASYSUBWAY_TIMETABLE_EVIDENCE_FILE: symlinkEvidence },
  });
  assert.notEqual(badEvidenceLink.status, 0);

  const identityMismatch = spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: { ...baseEnv, K3S_IDENTITY_ROW: "wrong|identity" },
  });
  assert.notEqual(identityMismatch.status, 0);
  assert.match(identityMismatch.stderr, /does not match checked-in evidence/u);

  const ok = spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: baseEnv,
  });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /k3s production timetable snapshot verified/u);
  assert.match(readFileSync(sb.k3sLog, "utf8"), /exec statefulset\/postgres/u);
});

test("verify-production-timetable-snapshot.sh mounts PostgreSQL 18 clone volume at /var/lib/postgresql", () => {
  const scriptContent = readFileSync(SCRIPT, "utf8");
  assert.match(scriptContent, /-v "\$\{volume\}:\/var\/lib\/postgresql"/u);
  assert.doesNotMatch(scriptContent, /\/var\/lib\/postgresql\/data\b/u);
});

test("verify-production-timetable-snapshot.sh does not reference retired Route V2 tables, secrets, or endpoints", () => {
  const scriptContent = readFileSync(SCRIPT, "utf8");
  for (const forbidden of [
    /route_v2_sessions/u,
    /route_v2_states/u,
    /EASYSUBWAY_ROUTE_V2_ORIGIN_SECRET/u,
    /\/api\/v2\/routes\/search/u,
    /route V2 timetable cache/u,
  ]) {
    assert.doesNotMatch(scriptContent, forbidden, `retired Route V2 pattern found: ${forbidden}`);
  }
});
