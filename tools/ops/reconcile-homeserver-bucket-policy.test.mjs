import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test, { afterEach } from "node:test";
import { fileURLToPath } from "node:url";
import { createSandboxRegistry, installK3sTestStub } from "./k3s-test-helpers.mjs";

const SCRIPT_PATH = fileURLToPath(new URL("./reconcile-homeserver-bucket-policy.sh", import.meta.url));
const HELPER_PY = fileURLToPath(new URL("../deploy/homeserver-journey-helper.py", import.meta.url));
const sandboxes = createSandboxRegistry();

afterEach(() => {
  sandboxes.cleanup();
});

function installMcStub(binDir, stateDir) {
  const mcPath = path.join(binDir, "mc");
  const mcLog = path.join(stateDir, "mc.log");
  const mcHostLog = path.join(stateDir, "mc-host.log");
  const policyCopy = path.join(stateDir, "applied-policy.json");
  writeFileSync(
    mcPath,
    [
      "#!/bin/sh",
      "set -eu",
      `printf '%s\\n' "$*" >> ${JSON.stringify(mcLog)}`,
      `printf '%s\\n' "\${MC_HOST_target:-}" >> ${JSON.stringify(mcHostLog)}`,
      'case "${1:-}" in',
      "  alias)",
      '    echo "mc alias CLI credential args are forbidden" >&2',
      '    exit 99 ;;',
      "  mb)",
      '    exit 0 ;;',
      "  anonymous)",
      '    if [ "${2:-}" = "set-json" ]; then',
      `      cp "$3" ${JSON.stringify(policyCopy)}`,
      "      exit 0",
      "    fi",
      '    if [ "${2:-}" = "get-json" ]; then',
      '      if [ -n "${MC_GET_JSON_OVERRIDE:-}" ]; then',
      '        printf "%s\\n" "${MC_GET_JSON_OVERRIDE}"',
      "        exit 0",
      "      fi",
      `      cat ${JSON.stringify(policyCopy)}`,
      "      exit 0",
      "    fi",
      "    exit 1 ;;",
      "  *) exit 1 ;;",
      "esac",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  return { mcLog, mcHostLog, policyCopy };
}

test("reconcile-homeserver-bucket-policy.sh passes bash -n and matches homeserver-journey-helper canonical policy", () => {
  assert.equal(spawnSync("bash", ["-n", SCRIPT_PATH], { encoding: "utf8" }).status, 0);

  const root = sandboxes.createRoot("bucket-policy-direct-");
  const binDir = path.join(root, "bin");
  mkdirSync(binDir, { recursive: true });
  const { mcLog, mcHostLog, policyCopy } = installMcStub(binDir, root);

  const run = spawnSync("bash", [SCRIPT_PATH], {
    encoding: "utf8",
    env: {
      PATH: `${binDir}:/usr/bin:/bin`,
      TMPDIR: root,
      EASYSUBWAY_RUNTIME: "direct",
      EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: "http://127.0.0.1:9000",
      MINIO_ROOT_USER: "homeserver-admin",
      MINIO_ROOT_PASSWORD: "super-secret@minio:pass/word%1",
    },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /homeserver datapack bucket policy reconciled: bucket=easysubway-datapacks private_map_catalog=easysubway-map-catalog/);
  assert.doesNotMatch(`${run.stdout}\n${run.stderr}`, /super-secret@minio:pass\/word%1/);

  const appliedPolicy = JSON.parse(readFileSync(policyCopy, "utf8"));
  const helperPolicyRun = spawnSync(
    "python3",
    [
      "-B",
      "-c",
      `import importlib.util, sys
spec = importlib.util.spec_from_file_location("helper", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
sys.stdout.buffer.write(mod.build_datapack_bucket_policy())`,
      HELPER_PY,
    ],
    { encoding: "utf8" },
  );
  assert.equal(helperPolicyRun.status, 0, helperPolicyRun.stderr);
  assert.deepEqual(appliedPolicy, JSON.parse(helperPolicyRun.stdout));

  const log = readFileSync(mcLog, "utf8");
  assert.doesNotMatch(log, /\balias\b/, "mc alias CLI 인자로 자격증명을 전달하면 안 된다");
  assert.doesNotMatch(log, /super-secret/, "비밀번호가 mc CLI 인자에 노출되면 안 된다");
  assert.match(
    readFileSync(mcHostLog, "utf8"),
    /^http:\/\/homeserver-admin:super-secret@minio:pass\/word%1@127\.0\.0\.1:9000$/m,
    "MC_HOST_target 환경변수에 mc가 URL-decoding하지 않는 raw 자격증명이 전달되어야 한다",
  );
  assert.match(log, /mb --ignore-existing target\/easysubway-datapacks/);
  assert.match(log, /mb --ignore-existing target\/easysubway-map-catalog/);
  assert.match(log, /anonymous set-json .* target\/easysubway-datapacks/);
  assert.doesNotMatch(log, /anonymous set-json .* easysubway-map-catalog/);
});

test("reconcile-homeserver-bucket-policy.sh fails closed on bad read-back, invalid args, and missing k3s pods/exec permission", () => {
  const root = sandboxes.createRoot("bucket-policy-fail-");
  const binDir = path.join(root, "bin");
  mkdirSync(binDir, { recursive: true });
  installMcStub(binDir, root);

  const missingPrefix = spawnSync("bash", [SCRIPT_PATH], {
    encoding: "utf8",
    env: {
      PATH: `${binDir}:/usr/bin:/bin`,
      TMPDIR: root,
      EASYSUBWAY_RUNTIME: "direct",
      MINIO_ROOT_USER: "homeserver-admin",
      MINIO_ROOT_PASSWORD: "super-secret-minio-password",
      MC_GET_JSON_OVERRIDE: '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["s3:GetObject"],"Resource":["arn:aws:s3:::easysubway-datapacks/catalog/*"]}]}',
    },
  });
  assert.notEqual(missingPrefix.status, 0);
  assert.match(missingPrefix.stderr, /missing required resource: arn:aws:s3:::easysubway-datapacks\/candidate-inputs\/sha256\/\*/);

  const exposedWrite = spawnSync("bash", [SCRIPT_PATH], {
    encoding: "utf8",
    env: {
      PATH: `${binDir}:/usr/bin:/bin`,
      TMPDIR: root,
      EASYSUBWAY_RUNTIME: "direct",
      MINIO_ROOT_USER: "homeserver-admin",
      MINIO_ROOT_PASSWORD: "super-secret-minio-password",
      MC_GET_JSON_OVERRIDE: '{"Version":"2012-10-17","Statement":[{"Effect":"Deny","Action":["s3:ListBucket"],"Resource":["arn:aws:s3:::easysubway-datapacks"]},{"Effect":"Allow","Action":["s3:GetObject","s3:PutObject"],"Resource":["arn:aws:s3:::easysubway-datapacks/catalog/*","arn:aws:s3:::easysubway-datapacks/candidate-inputs/sha256/*","arn:aws:s3:::easysubway-datapacks/server-route-bundles/*","arn:aws:s3:::easysubway-datapacks/server-route-bundle-publication-descriptors/*"]}]}',
    },
  });
  assert.notEqual(exposedWrite.status, 0);
  assert.match(exposedWrite.stderr, /forbidden prefix or write permission/);

  const badRuntime = spawnSync("bash", [SCRIPT_PATH], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, EASYSUBWAY_RUNTIME: "oci" },
  });
  assert.equal(badRuntime.status, 2);

  const badBucket = spawnSync("bash", [SCRIPT_PATH], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, EASYSUBWAY_RUNTIME: "direct", EASYSUBWAY_DATAPACK_BUCKET: "Bad_Bucket" },
  });
  assert.equal(badBucket.status, 2);

  const { k3sLog, kubeconfig, k3sStub } = installK3sTestStub({
    root,
    binDir,
    bodyLines: ['printf "k3s-exec-ok\\n"'],
  });
  const denied = spawnSync("bash", [SCRIPT_PATH], {
    encoding: "utf8",
    env: {
      PATH: `${binDir}:${process.env.PATH}`,
      EASYSUBWAY_RUNTIME: "k3s",
      K3S_BINARY: k3sStub,
      KUBECONFIG: kubeconfig,
      K3S_LOG_FILE: k3sLog,
      K3S_CAN_EXEC: "no",
    },
  });
  assert.notEqual(denied.status, 0);
  assert.match(denied.stderr, /lacks pods\/exec permission/);

  const k3sOk = spawnSync("bash", [SCRIPT_PATH], {
    encoding: "utf8",
    env: {
      PATH: `${binDir}:${process.env.PATH}`,
      EASYSUBWAY_RUNTIME: "k3s",
      K3S_BINARY: k3sStub,
      KUBECONFIG: kubeconfig,
      K3S_LOG_FILE: k3sLog,
      K3S_CAN_EXEC: "yes",
    },
  });
  assert.equal(k3sOk.status, 0, k3sOk.stderr);
  assert.match(readFileSync(k3sLog, "utf8"), /exec deployment\/object-storage -- sh -c/);
});
