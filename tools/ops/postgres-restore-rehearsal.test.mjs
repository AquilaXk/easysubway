import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import test, { afterEach } from "node:test";
import { fileURLToPath } from "node:url";
import { createSandboxRegistry, installK3sTestStub } from "./k3s-test-helpers.mjs";

const REHEARSAL_SCRIPT = fileURLToPath(new URL("./postgres-restore-rehearsal.sh", import.meta.url));
const WORKFLOW_PATH = fileURLToPath(new URL("../../.github/workflows/postgres-restore-rehearsal.yml", import.meta.url));
const DUMP_NAME = "easysubway-postgres-20261106T010203Z.abc123.dump";
const DUMP_BYTES = Buffer.from("PGDMP-rehearsal-fixture-payload");
const sandboxes = createSandboxRegistry();

afterEach(() => {
  sandboxes.cleanup();
});

function createSandbox() {
  const root = sandboxes.createRoot("postgres-rehearsal-");
  const backupDir = path.join(root, "backups");
  const binDir = path.join(root, "bin");
  const dockerLog = path.join(root, "docker.log");
  const dockerStdin = path.join(root, "docker.stdin");
  const envDir = path.join(root, "shared", "current-env");
  const envFile = path.join(envDir, "compose.env");
  mkdirSync(backupDir, { recursive: true });
  mkdirSync(binDir, { recursive: true });
  mkdirSync(envDir, { recursive: true });
  writeFileSync(envFile, "EASYSUBWAY_POSTGRES_DB=easysubway\n", { mode: 0o600 });

  const dockerStub = path.join(binDir, "docker");
  writeFileSync(
    dockerStub,
    [
      "#!/usr/bin/env bash",
      "set -euo pipefail",
      'printf "%s\\n" "$*" >> "${DOCKER_LOG_FILE}"',
      'cat > "${DOCKER_STDIN_FILE}"',
      "",
    ].join("\n"),
  );
  chmodSync(dockerStub, 0o755);

  return { root, backupDir, binDir, envFile, dockerLog, dockerStdin };
}

function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function writeBackupFixture(backupDir, fileName = DUMP_NAME, bytes = DUMP_BYTES) {
  const dumpPath = path.join(backupDir, fileName);
  const digest = sha256Hex(bytes);
  writeFileSync(dumpPath, bytes);
  writeFileSync(`${dumpPath}.sha256`, `${digest}  ${dumpPath}\n`);
  return dumpPath;
}

function runRehearsal(sandbox, backupFileArg, extraEnv = {}) {
  return spawnSync("bash", [REHEARSAL_SCRIPT, backupFileArg], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${sandbox.binDir}:${process.env.PATH}`,
      EASYSUBWAY_BACKUP_DIR: sandbox.backupDir,
      EASYSUBWAY_ENV_FILE: sandbox.envFile,
      DOCKER_LOG_FILE: sandbox.dockerLog,
      DOCKER_STDIN_FILE: sandbox.dockerStdin,
      ...extraEnv,
    },
  });
}

function extractWorkflowStepRun(workflowText) {
  const marker = "- name: Rehearse database backup restoration\n";
  const stepStart = workflowText.indexOf(marker);
  assert.notEqual(stepStart, -1);
  const stepBody = workflowText.slice(stepStart);
  const runMarker = "        run: |\n";
  const runStart = stepBody.indexOf(runMarker);
  assert.notEqual(runStart, -1);
  return stepBody
    .slice(runStart + runMarker.length)
    .split("\n")
    .map((line) => line.replace(/^ {10}/u, ""))
    .join("\n");
}

test("postgres-restore-rehearsal workflow passes backup_file via env and delegates boundary checks to postgres-restore-rehearsal.sh", () => {
  const workflow = readFileSync(WORKFLOW_PATH, "utf8");
  const runScript = extractWorkflowStepRun(workflow);

  assert.doesNotMatch(runScript, /\$\{\{\s*github\.event\.inputs/u);
  assert.match(workflow, /BACKUP_FILE_INPUT:\s*\$\{\{\s*github\.event\.inputs\.backup_file\s*\}\}/u);
  assert.doesNotMatch(workflow, /EASYSUBWAY_BACKUP_DIR:\s*\/opt\/easysubway\/backups/u);
  assert.doesNotMatch(runScript, /\bexit 0\b/u);
  assert.match(runScript, /bash tools\/ops\/postgres-restore-rehearsal\.sh "\$\{BACKUP_FILE_INPUT:-\}"/u);

  const missingDirSandbox = createSandbox();
  const missingDirPath = path.join(missingDirSandbox.root, "missing-backups");
  const missingDirResult = spawnSync("bash", ["-c", runScript], {
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${missingDirSandbox.binDir}:${process.env.PATH}`,
      EASYSUBWAY_BACKUP_DIR: missingDirPath,
      BACKUP_FILE_INPUT: "",
      DOCKER_LOG_FILE: missingDirSandbox.dockerLog,
      DOCKER_STDIN_FILE: missingDirSandbox.dockerStdin,
    },
  });
  assert.equal(missingDirResult.status, 1);
  assert.match(missingDirResult.stderr + missingDirResult.stdout, /Invalid backup directory:/u);

  const emptyDirSandbox = createSandbox();
  const emptyDirResult = spawnSync("bash", ["-c", runScript], {
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${emptyDirSandbox.binDir}:${process.env.PATH}`,
      EASYSUBWAY_BACKUP_DIR: emptyDirSandbox.backupDir,
      BACKUP_FILE_INPUT: "",
      DOCKER_LOG_FILE: emptyDirSandbox.dockerLog,
      DOCKER_STDIN_FILE: emptyDirSandbox.dockerStdin,
    },
  });
  assert.equal(emptyDirResult.status, 1);
  assert.match(emptyDirResult.stderr + emptyDirResult.stdout, /No PostgreSQL backup dump found in /u);

  const autoSelectSandbox = createSandbox();
  const olderBytes = Buffer.from("PGDMP-older-legacy-payload");
  const newerBytes = Buffer.from("PGDMP-newer-easysubway-payload");
  writeBackupFixture(autoSelectSandbox.backupDir, "postgres-20260701T000000Z.dump", olderBytes);
  writeFileSync(path.join(autoSelectSandbox.backupDir, "postgres-test.dump"), "not-a-valid-timestamped-dump");
  writeBackupFixture(autoSelectSandbox.backupDir, DUMP_NAME, newerBytes);
  const autoSelectResult = spawnSync("bash", ["-c", runScript], {
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${autoSelectSandbox.binDir}:${process.env.PATH}`,
      DEPLOY_ROOT: autoSelectSandbox.root,
      EASYSUBWAY_BACKUP_DIR: "",
      BACKUP_FILE_INPUT: "",
      DOCKER_LOG_FILE: autoSelectSandbox.dockerLog,
      DOCKER_STDIN_FILE: autoSelectSandbox.dockerStdin,
    },
  });
  assert.equal(autoSelectResult.status, 0, autoSelectResult.stderr);
  assert.equal(readFileSync(autoSelectSandbox.dockerStdin).equals(newerBytes), true);

  const bareNameSandbox = createSandbox();
  writeBackupFixture(bareNameSandbox.backupDir, DUMP_NAME);
  const bareNameResult = runRehearsal(bareNameSandbox, DUMP_NAME);
  assert.equal(bareNameResult.status, 0, bareNameResult.stderr);
  assert.equal(readFileSync(bareNameSandbox.dockerStdin).equals(DUMP_BYTES), true);
});

test("postgres-restore-rehearsal.sh rejects path traversal and files outside EASYSUBWAY_BACKUP_DIR", () => {
  const sandbox = createSandbox();
  const outsideDump = writeBackupFixture(sandbox.root, DUMP_NAME);

  const relativeTraversal = runRehearsal(sandbox, "../secret.dump");
  assert.notEqual(relativeTraversal.status, 0);
  assert.match(relativeTraversal.stderr, /traversal/iu);
  assert.equal(existsSync(sandbox.dockerLog), false);

  const parentEscape = runRehearsal(sandbox, `${sandbox.backupDir}/../${DUMP_NAME}`);
  assert.notEqual(parentEscape.status, 0);
  assert.match(parentEscape.stderr, /traversal/iu);
  assert.equal(existsSync(sandbox.dockerLog), false);

  const outsideDirect = runRehearsal(sandbox, outsideDump);
  assert.notEqual(outsideDirect.status, 0);
  assert.match(outsideDirect.stderr, /reside directly inside/iu);
  assert.equal(existsSync(sandbox.dockerLog), false);
});

test("postgres-restore-rehearsal.sh rejects a symlinked dump file", () => {
  const sandbox = createSandbox();
  const outsideDump = writeBackupFixture(sandbox.root, DUMP_NAME);
  const symlinkDump = path.join(sandbox.backupDir, DUMP_NAME);
  symlinkSync(outsideDump, symlinkDump);
  writeFileSync(`${symlinkDump}.sha256`, `${sha256Hex(DUMP_BYTES)}  ${symlinkDump}\n`);

  const result = runRehearsal(sandbox, symlinkDump);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /symlink/iu);
  assert.equal(existsSync(sandbox.dockerLog), false);
});

test("postgres-restore-rehearsal.sh rejects an invalid filename pattern", () => {
  const sandbox = createSandbox();
  const invalidDump = writeBackupFixture(sandbox.backupDir, "unexpected-backup.dump");

  const result = runRehearsal(sandbox, invalidDump);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /filename|pattern/iu);
  assert.equal(existsSync(sandbox.dockerLog), false);
});

test("postgres-restore-rehearsal.sh rejects a missing or symlinked .sha256 companion file", () => {
  const sandbox = createSandbox();
  const dumpPath = writeBackupFixture(sandbox.backupDir, DUMP_NAME);
  rmSync(`${dumpPath}.sha256`);

  const missingResult = runRehearsal(sandbox, dumpPath);
  assert.notEqual(missingResult.status, 0);
  assert.match(missingResult.stderr, /checksum|sha256/iu);
  assert.equal(existsSync(sandbox.dockerLog), false);

  const outsideSha = path.join(sandbox.root, "outside.sha256");
  writeFileSync(outsideSha, `${sha256Hex(DUMP_BYTES)}  ${dumpPath}\n`);
  symlinkSync(outsideSha, `${dumpPath}.sha256`);

  const symlinkResult = runRehearsal(sandbox, dumpPath);
  assert.notEqual(symlinkResult.status, 0);
  assert.match(symlinkResult.stderr, /checksum|sha256/iu);
  assert.equal(existsSync(sandbox.dockerLog), false);
});

test("postgres-restore-rehearsal.sh rejects a mismatched .sha256 digest", () => {
  const sandbox = createSandbox();
  const dumpPath = writeBackupFixture(sandbox.backupDir, DUMP_NAME);
  writeFileSync(`${dumpPath}.sha256`, `${"0".repeat(64)}  ${dumpPath}\n`);

  const result = runRehearsal(sandbox, dumpPath);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /mismatch/iu);
  assert.equal(existsSync(sandbox.dockerLog), false);
});

test("postgres-restore-rehearsal.sh succeeds for valid backup dumps and matching .sha256", () => {
  for (const fileName of [DUMP_NAME, "postgres-20261106T010203Z.dump"]) {
    const sandbox = createSandbox();
    const dumpPath = writeBackupFixture(sandbox.backupDir, fileName);

    const result = runRehearsal(sandbox, dumpPath);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /restore rehearsal succeeded: easysubway_restore_rehearsal/u);
    assert.equal(readFileSync(sandbox.dockerStdin).equals(DUMP_BYTES), true);
    assert.match(readFileSync(sandbox.dockerLog, "utf8"), /compose .* exec -T -e RESTORE_DB=easysubway_restore_rehearsal postgres sh -lc/u);
  }
});

test("Platform CI runs postgres-restore-rehearsal.test.mjs", () => {
  const ciWorkflow = readFileSync(new URL("../../.github/workflows/platform-ci.yml", import.meta.url), "utf8");
  assert.match(ciWorkflow, /^\s*node --test tools\/ops\/postgres-restore-rehearsal\.test\.mjs$/mu);
});

test("postgres-restore-rehearsal.sh fails closed without falling back to .env.example when environment file is missing", () => {
  const sandbox = createSandbox();
  const dumpPath = writeBackupFixture(sandbox.backupDir, DUMP_NAME);
  const missingEnvPath = path.join(sandbox.root, "nonexistent.env");

  const result = runRehearsal(sandbox, dumpPath, { EASYSUBWAY_ENV_FILE: missingEnvPath });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /required environment file/iu);
  assert.equal(existsSync(sandbox.dockerLog), false);
});

test("easysubway_export_compose_parse_env allows docker compose config to parse infra/docker-compose.yml with compose.env only", () => {
  const sandbox = createSandbox();
  const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
  const check = spawnSync(
    "bash",
    [
      "-euo",
      "pipefail",
      "-c",
      'source tools/ops/backup-path-guard.sh && easysubway_export_compose_parse_env && docker compose --env-file "$1" -f infra/docker-compose.yml config --quiet',
      "_",
      sandbox.envFile,
    ],
    {
      cwd: repoRoot,
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: process.env.HOME },
    },
  );
  assert.equal(check.status, 0, check.stderr);
});

test("postgres-restore-rehearsal.sh supports EASYSUBWAY_RUNTIME=k3s with operator kubeconfig and fails closed without pods/exec permission", () => {
  const sandbox = createSandbox();
  const dumpPath = writeBackupFixture(sandbox.backupDir, DUMP_NAME);
  const k3sStdin = path.join(sandbox.root, "k3s.stdin");
  const { k3sLog, kubeconfig, k3sStub } = installK3sTestStub({
    root: sandbox.root,
    binDir: sandbox.binDir,
    bodyLines: ['cat > "${K3S_STDIN_FILE}"'],
  });

  const denied = runRehearsal(sandbox, dumpPath, {
    EASYSUBWAY_RUNTIME: "k3s",
    K3S_BINARY: k3sStub,
    KUBECONFIG: kubeconfig,
    K3S_LOG_FILE: k3sLog,
    K3S_STDIN_FILE: k3sStdin,
    K3S_CAN_EXEC: "no",
  });
  assert.notEqual(denied.status, 0);
  assert.match(denied.stderr, /lacks pods\/exec permission/u);
  assert.equal(existsSync(k3sStdin), false);

  const badRuntime = runRehearsal(sandbox, dumpPath, { EASYSUBWAY_RUNTIME: "unknown" });
  assert.equal(badRuntime.status, 2);

  const badRuntimeMissingDir = runRehearsal(sandbox, "", {
    EASYSUBWAY_RUNTIME: "unknown",
    EASYSUBWAY_BACKUP_DIR: path.join(sandbox.root, "nonexistent-dir"),
  });
  assert.equal(badRuntimeMissingDir.status, 2);

  const badDb = runRehearsal(sandbox, dumpPath, { EASYSUBWAY_RESTORE_DB: "bad;db" });
  assert.equal(badDb.status, 2);

  const ok = runRehearsal(sandbox, dumpPath, {
    EASYSUBWAY_RUNTIME: "k3s",
    K3S_BINARY: k3sStub,
    KUBECONFIG: kubeconfig,
    K3S_LOG_FILE: k3sLog,
    K3S_STDIN_FILE: k3sStdin,
    K3S_CAN_EXEC: "yes",
  });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /restore rehearsal succeeded: easysubway_restore_rehearsal/u);
  assert.equal(readFileSync(k3sStdin).equals(DUMP_BYTES), true);
  assert.match(readFileSync(k3sLog, "utf8"), /exec -i statefulset\/postgres -- sh -lc/u);
  assert.equal(existsSync(sandbox.dockerLog), false);
});

test("postgres-restore-rehearsal workflow dispatches k3s CronJob when runtime=k3s without backup_file and fails closed on Job failure", () => {
  const workflow = readFileSync(WORKFLOW_PATH, "utf8");
  const runScript = extractWorkflowStepRun(workflow);
  const sandbox = createSandbox();
  const { k3sLog, kubeconfig, k3sStub } = installK3sTestStub({
    root: sandbox.root,
    binDir: sandbox.binDir,
    logName: "workflow-k3s.log",
    kubeconfigName: "deployer.yaml",
    includeCanExecCheck: false,
    bodyLines: [
      'if [[ "$*" == *"create job --from=cronjob/postgres-restore-rehearsal"* ]]; then exit 0; fi',
      'if [[ "$*" == *"jsonpath={.status.succeeded}"* ]]; then printf "%s" "${K3S_JOB_SUCCEEDED:-}"; exit 0; fi',
      'if [[ "$*" == *"jsonpath={.status.failed}"* ]]; then printf "%s" "${K3S_JOB_FAILED:-}"; exit 0; fi',
      'if [[ "$*" == *"logs job/"* ]]; then echo "rehearsal pod log"; exit 0; fi',
      'if [[ "$*" == *"delete job "* ]]; then exit 0; fi',
      'echo "unexpected k3s call: $*" >&2; exit 99',
    ],
  });

  const ok = spawnSync("bash", ["-c", runScript], {
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    encoding: "utf8",
    env: {
      ...process.env,
      EASYSUBWAY_RUNTIME: "k3s",
      BACKUP_FILE_INPUT: "",
      GITHUB_RUN_ID: "12345",
      GITHUB_RUN_ATTEMPT: "1",
      K3S_BINARY: k3sStub,
      KUBECONFIG: kubeconfig,
      K3S_LOG_FILE: k3sLog,
      K3S_JOB_SUCCEEDED: "1",
    },
  });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /rehearsal pod log/u);
  const okLog = readFileSync(k3sLog, "utf8");
  assert.match(okLog, /create job --from=cronjob\/postgres-restore-rehearsal postgres-restore-rehearsal-dispatch-12345-1/u);
  assert.match(okLog, /delete job postgres-restore-rehearsal-dispatch-12345-1 --ignore-not-found/u);

  const failed = spawnSync("bash", ["-c", runScript], {
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    encoding: "utf8",
    env: {
      ...process.env,
      EASYSUBWAY_RUNTIME: "k3s",
      BACKUP_FILE_INPUT: "",
      GITHUB_RUN_ID: "12346",
      GITHUB_RUN_ATTEMPT: "1",
      K3S_BINARY: k3sStub,
      KUBECONFIG: kubeconfig,
      K3S_LOG_FILE: k3sLog,
      K3S_JOB_FAILED: "1",
    },
  });
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /did not succeed \(status=failed\)/u);
});

test("postgres-restore-rehearsal workflow supports homeserver-k3s over Tailscale SSH with optional one-shot backup and Fail-Closed cleanup", () => {
  const workflow = readFileSync(WORKFLOW_PATH, "utf8");
  assert.match(workflow, /- homeserver-k3s/u);
  assert.match(workflow, /run_backup_first:/u);
  assert.match(workflow, /uses: tailscale\/github-action@[a-f0-9]{40}/u);
  assert.match(workflow, /StrictHostKeyChecking=yes/u);
  assert.doesNotMatch(workflow, /ssh-keyscan/u);

  const remoteMatch = workflow.match(/<<'REMOTE'\n([\s\S]*?)\n          REMOTE/u);
  assert.ok(remoteMatch, "homeserver-k3s REMOTE heredoc script missing");
  const remoteScript = remoteMatch[1].replace(/^          /gmu, "");

  const sandbox = createSandbox();
  const retryCounterFile = path.join(sandbox.root, "retry-poll.count");
  const { k3sLog, kubeconfig, k3sStub } = installK3sTestStub({
    root: sandbox.root,
    binDir: sandbox.binDir,
    logName: "homeserver-k3s.log",
    kubeconfigName: "deployer.yaml",
    includeCanExecCheck: false,
    bodyLines: [
      'if [[ "$*" == *"create job --from=cronjob/postgres-backup"* ]]; then exit 0; fi',
      'if [[ "$*" == *"create job --from=cronjob/postgres-restore-rehearsal"* ]]; then exit 0; fi',
      'if [[ "$*" == *"type==\\"Complete\\""* ]]; then',
      '  if [[ "$*" == *"${K3S_FAIL_TARGET:-__none__}"* ]]; then exit 0; fi',
      '  if [[ -n "${K3S_RETRY_TARGET:-}" && "$*" == *"${K3S_RETRY_TARGET}"* ]]; then',
      `    n=0; [[ -f "${retryCounterFile}" ]] && n="$(cat "${retryCounterFile}")"; n=$((n + 1)); printf "%s" "$n" > "${retryCounterFile}"`,
      '    if (( n < 2 )); then exit 0; fi',
      '  fi',
      '  printf "True"; exit 0',
      'fi',
      'if [[ "$*" == *"type==\\"Failed\\""* ]]; then if [[ "$*" == *"${K3S_FAIL_TARGET:-__none__}"* ]]; then printf "True"; fi; exit 0; fi',
      'if [[ "$*" == *"jsonpath={.status.succeeded}"* ]]; then exit 0; fi',
      'if [[ "$*" == *"logs job/"* ]]; then echo "job-log:$*"; exit 0; fi',
      'if [[ "$*" == *"get job "* && "$*" == *"-o wide"* ]]; then echo "job-wide:$*"; exit 0; fi',
      'if [[ "$*" == *"get pods -l job-name="* && "$*" == *"-o wide"* ]]; then echo "pods-wide:$*"; exit 0; fi',
      'if [[ "$*" == *"get pods -l job-name="* && "$*" == *"jsonpath="* ]]; then printf "pod-fail-1\\n"; exit 0; fi',
      'if [[ "$*" == *"get events "* ]]; then echo "events:$*"; exit 0; fi',
      'if [[ "$*" == *"get statefulset postgres -o wide"* ]]; then echo "sts-wide:$*"; exit 0; fi',
      'if [[ "$*" == *"get pods -l app.kubernetes.io/name=postgres -o wide"* ]]; then echo "pg-pods-wide:$*"; exit 0; fi',
      'if [[ "$*" == *"get pods -l app.kubernetes.io/name=postgres -o jsonpath="* ]]; then printf "postgres-0\\n"; exit 0; fi',
      'if [[ "$*" == *"get svc postgres -o wide"* ]]; then echo "svc-wide:$*"; exit 0; fi',
      'if [[ "$*" == *"get endpoints postgres -o wide"* ]]; then echo "endpoints-wide:$*"; exit 0; fi',
      'if [[ "$*" == *"get networkpolicy -o wide"* ]]; then echo "netpol-wide:$*"; exit 0; fi',
      'if [[ "$*" == *"get networkpolicy allow-postgres allow-backup-egress -o yaml"* ]]; then echo "netpol-yaml:$*"; exit 0; fi',
      'if [[ "$*" == *"delete job "* ]]; then exit 0; fi',
      'echo "unexpected k3s call: $*" >&2; exit 99',
    ],
  });
  const remoteFastSleep = `sleep() { :; }\n${remoteScript}`;

  // 1. run_backup_first=true + backoffLimit:1 일시 실패 후 재시도 성공: 1차 폴링 미완료 시 중단하지 않고 Complete=True까지 대기
  const withBackup = spawnSync("bash", ["-c", remoteFastSleep, "--", "true", "555-1"], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      K3S_BINARY: k3sStub,
      KUBECONFIG: kubeconfig,
      K3S_LOG_FILE: k3sLog,
      K3S_RETRY_TARGET: "postgres-backup-dispatch-555-1",
    },
  });
  assert.equal(withBackup.status, 0, withBackup.stderr);
  assert.equal(readFileSync(retryCounterFile, "utf8"), "2");
  assert.match(withBackup.stdout, /=== postgres-backup logs \(postgres-backup-dispatch-555-1\) ===/u);
  assert.match(withBackup.stdout, /=== postgres-restore-rehearsal logs \(postgres-restore-rehearsal-dispatch-555-1\) ===/u);
  const logWithBackup = readFileSync(k3sLog, "utf8");
  assert.match(logWithBackup, /create job --from=cronjob\/postgres-backup postgres-backup-dispatch-555-1/u);
  assert.match(logWithBackup, /create job --from=cronjob\/postgres-restore-rehearsal postgres-restore-rehearsal-dispatch-555-1/u);
  assert.match(logWithBackup, /delete job postgres-backup-dispatch-555-1 --ignore-not-found/u);
  assert.match(logWithBackup, /delete job postgres-restore-rehearsal-dispatch-555-1 --ignore-not-found/u);

  // 2. run_backup_first=false: backup Job 없이 restore-rehearsal Job만 실행
  writeFileSync(k3sLog, "");
  const rehearsalOnly = spawnSync("bash", ["-c", remoteFastSleep, "--", "false", "556-1"], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      K3S_BINARY: k3sStub,
      KUBECONFIG: kubeconfig,
      K3S_LOG_FILE: k3sLog,
    },
  });
  assert.equal(rehearsalOnly.status, 0, rehearsalOnly.stderr);
  const logRehearsalOnly = readFileSync(k3sLog, "utf8");
  assert.doesNotMatch(logRehearsalOnly, /cronjob\/postgres-backup/u);
  assert.match(logRehearsalOnly, /create job --from=cronjob\/postgres-restore-rehearsal postgres-restore-rehearsal-dispatch-556-1/u);

  // 3. backup Job Failed=True 시 restore-rehearsal로 진행하지 않고 진단(Job/Pod/Event) 출력 후 Fail-Closed 실패 및 생성 Job 정리
  writeFileSync(k3sLog, "");
  const backupFailed = spawnSync("bash", ["-c", remoteFastSleep, "--", "true", "557-1"], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      K3S_BINARY: k3sStub,
      KUBECONFIG: kubeconfig,
      K3S_LOG_FILE: k3sLog,
      K3S_FAIL_TARGET: "postgres-backup-dispatch-557-1",
    },
  });
  assert.notEqual(backupFailed.status, 0);
  assert.match(backupFailed.stderr, /=== job diagnostics \(postgres-backup-dispatch-557-1\) ===/u);
  assert.match(backupFailed.stderr, /pods-wide:/u);
  assert.match(backupFailed.stderr, /events:.*pod-fail-1/u);
  assert.match(backupFailed.stderr, /=== postgres & network diagnostics ===/u);
  assert.match(backupFailed.stderr, /sts-wide:.*get statefulset postgres -o wide/u);
  assert.match(backupFailed.stderr, /pg-pods-wide:.*get pods -l app\.kubernetes\.io\/name=postgres -o wide/u);
  assert.match(backupFailed.stderr, /events:.*involvedObject\.name=postgres-0/u);
  assert.match(backupFailed.stderr, /svc-wide:.*get svc postgres -o wide/u);
  assert.match(backupFailed.stderr, /endpoints-wide:.*get endpoints postgres -o wide/u);
  assert.match(backupFailed.stderr, /netpol-wide:.*get networkpolicy -o wide/u);
  assert.match(backupFailed.stderr, /netpol-yaml:.*get networkpolicy allow-postgres allow-backup-egress -o yaml/u);
  assert.match(backupFailed.stderr, /postgres-backup-dispatch-557-1 \(from cronjob\/postgres-backup\) did not succeed/u);
  const logBackupFailed = readFileSync(k3sLog, "utf8");
  assert.doesNotMatch(logBackupFailed, /cronjob\/postgres-restore-rehearsal/u);
  assert.match(logBackupFailed, /delete job postgres-backup-dispatch-557-1 --ignore-not-found/u);
});
