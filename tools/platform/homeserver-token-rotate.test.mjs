import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = new URL("../..", import.meta.url);
const rotateScriptPath = fileURLToPath(new URL("tools/deploy/rotate-homeserver-deployer-token.sh", root));
const deployScriptPath = fileURLToPath(new URL("tools/deploy/homeserver-k8s-deploy.sh", root));
const workflowPath = fileURLToPath(new URL(".github/workflows/homeserver-token-rotate.yml", root));

const FAKE_CA_PEM = "-----BEGIN CERTIFICATE-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAw==\n-----END CERTIFICATE-----\n";
const FAKE_CA_B64 = Buffer.from(FAKE_CA_PEM, "utf8").toString("base64");

function makeKubeconfigYaml(token, server = "https://127.0.0.1:6443", caB64 = FAKE_CA_B64) {
  return [
    "apiVersion: v1",
    "kind: Config",
    "clusters:",
    "  - name: easysubway",
    "    cluster:",
    `      server: ${server}`,
    `      certificate-authority-data: ${caB64}`,
    "users:",
    "  - name: homeserver-deployer",
    "    user:",
    `      token: ${token}`,
    "contexts:",
    "  - name: easysubway",
    "    context: {cluster: easysubway, user: homeserver-deployer, namespace: easysubway}",
    "current-context: easysubway",
    "",
  ].join("\n");
}

function isoDaysAgo(days) {
  return new Date(Date.now() - days * 86400 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function setupFixture({
  initialToken = "old-token-secret-value-0001",
  secrets = [],
  canI = "yes",
  getNewSecretExit = 0,
  newToken = "new-token-secret-value-0002",
  newCaB64 = FAKE_CA_B64,
  emptyPolls = 1,
  flockFail = false,
  deployLockFail = false,
  existingCrontab = null,
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "homeserver-token-rotate-test-"));
  const homeDir = join(dir, "home");
  const kubeDir = join(homeDir, ".kube");
  const binDir = join(dir, "bin");
  const stateDir = join(dir, "k3s-state");
  mkdirSync(kubeDir, { recursive: true, mode: 0o700 });
  mkdirSync(binDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });

  const kubeconfigPath = join(kubeDir, "easysubway.yaml");
  writeFileSync(kubeconfigPath, makeKubeconfigYaml(initialToken), { mode: 0o600 });

  const secretsFile = join(stateDir, "secrets.json");
  writeFileSync(secretsFile, JSON.stringify({ apiVersion: "v1", kind: "List", items: secrets }));
  const logFile = join(stateDir, "k3s.log");
  const flockLogFile = join(stateDir, "flock.log");
  const pollCounterFile = join(stateDir, "poll.count");
  const crontabFile = join(stateDir, "user.crontab");
  if (existingCrontab !== null) {
    writeFileSync(crontabFile, existingCrontab, "utf8");
  }

  // Record flock order (deploy.lock fd 8 before token-rotate.lock fd 9) and simulate contention cleanly
  const flockPath = join(binDir, "flock");
  writeFileSync(
    flockPath,
    [
      "#!/usr/bin/env bash",
      `printf '%s\\n' "$*" >> ${JSON.stringify(flockLogFile)}`,
      'fd="${!#}"',
      `if [[ ${JSON.stringify(deployLockFail ? "1" : "0")} == "1" && "\${fd}" == "8" ]]; then exit 1; fi`,
      `if [[ ${JSON.stringify(flockFail ? "1" : "0")} == "1" && "\${fd}" == "9" ]]; then exit 1; fi`,
      "exit 0",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );

  // Stub sleep to keep polling tests sub-second
  const sleepPath = join(binDir, "sleep");
  writeFileSync(sleepPath, "#!/usr/bin/env bash\nexit 0\n", { mode: 0o755 });

  // Fake crontab preserving user entries across calls
  const crontabPath = join(binDir, "crontab");
  writeFileSync(
    crontabPath,
    [
      "#!/usr/bin/env python3",
      "import os, sys",
      `CRON_FILE = ${JSON.stringify(crontabFile)}`,
      "args = sys.argv[1:]",
      "if args == ['-l']:",
      "    if os.environ.get('LC_ALL') != 'C':",
      "        sys.stderr.write(f\"expected LC_ALL=C for crontab -l, got {os.environ.get('LC_ALL')}\\n\")",
      "        sys.exit(2)",
      "    if not os.path.exists(CRON_FILE):",
      "        sys.stderr.write('no crontab for aquila\\n')",
      "        sys.exit(1)",
      "    sys.stdout.write(open(CRON_FILE, 'r', encoding='utf-8').read())",
      "    sys.exit(0)",
      "if args == ['-']:",
      "    data = sys.stdin.read()",
      "    with open(CRON_FILE, 'w', encoding='utf-8') as f:",
      "        f.write(data)",
      "    sys.exit(0)",
      "sys.stderr.write(f'unexpected crontab args: {args}\\n')",
      "sys.exit(2)",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );

  // Stateful fake k3s binary validating kubeconfig token, Secret metadata, RBAC verification, and cleanup
  const k3sPath = join(binDir, "k3s");
  writeFileSync(
    k3sPath,
    [
      "#!/usr/bin/env python3",
      "import base64, json, os, re, sys",
      `SECRETS_FILE = ${JSON.stringify(secretsFile)}`,
      `LOG_FILE = ${JSON.stringify(logFile)}`,
      `POLL_FILE = ${JSON.stringify(pollCounterFile)}`,
      `INITIAL_TOKEN = ${JSON.stringify(initialToken)}`,
      `NEW_TOKEN = ${JSON.stringify(newToken)}`,
      `NEW_CA_B64 = ${JSON.stringify(newCaB64)}`,
      `EMPTY_POLLS = ${Number(emptyPolls)}`,
      `CAN_I_ANSWER = ${JSON.stringify(canI)}`,
      `GET_NEW_SECRET_EXIT = ${Number(getNewSecretExit)}`,
      "args = sys.argv[1:]",
      "with open(LOG_FILE, 'a', encoding='utf-8') as lf:",
      "    lf.write(' '.join(args) + '\\n')",
      "if not args or args[0] != 'kubectl':",
      "    sys.exit(2)",
      "kubeconfig_path = os.environ.get('KUBECONFIG', '')",
      "if not kubeconfig_path or not os.path.exists(kubeconfig_path):",
      "    sys.stderr.write('missing KUBECONFIG\\n')",
      "    sys.exit(1)",
      "kc_text = open(kubeconfig_path, 'r', encoding='utf-8').read()",
      "m_tok = re.search(r'^\\s*token:\\s*(\\S+)\\s*$', kc_text, re.M)",
      "active_token = m_tok.group(1) if m_tok else ''",
      "rest = args[1:]",
      "ns = None",
      "filtered = []",
      "i = 0",
      "while i < len(rest):",
      "    if rest[i] == '-n' and i + 1 < len(rest):",
      "        ns = rest[i + 1]",
      "        i += 2",
      "    else:",
      "        filtered.append(rest[i])",
      "        i += 1",
      "if ns != 'easysubway':",
      "    sys.stderr.write(f'unexpected namespace: {ns}\\n')",
      "    sys.exit(1)",
      "def load_items():",
      "    return json.load(open(SECRETS_FILE, 'r', encoding='utf-8'))['items']",
      "def save_items(items):",
      "    json.dump({'apiVersion': 'v1', 'kind': 'List', 'items': items}, open(SECRETS_FILE, 'w', encoding='utf-8'))",
      "if filtered == ['get', 'secrets', '-o', 'json']:",
      "    sys.stdout.write(json.dumps({'apiVersion': 'v1', 'kind': 'List', 'items': load_items()}))",
      "    sys.exit(0)",
      "if len(filtered) == 3 and filtered[0] == 'create' and filtered[1] == '-f':",
      "    obj = json.load(open(filtered[2], 'r', encoding='utf-8'))",
      "    items = load_items()",
      "    name = obj['metadata']['name']",
      "    if any(it['metadata']['name'] == name for it in items):",
      "        sys.stderr.write(f'AlreadyExists: {name}\\n')",
      "        sys.exit(1)",
      "    items.append(obj)",
      "    save_items(items)",
      "    sys.stdout.write(f'secret/{name} created\\n')",
      "    sys.exit(0)",
      "if len(filtered) >= 3 and filtered[0] == 'get' and filtered[1] == 'secret':",
      "    name = filtered[2]",
      "    items = load_items()",
      "    found = next((it for it in items if it['metadata']['name'] == name), None)",
      "    if found is None:",
      "        sys.stderr.write(f'NotFound: {name}\\n')",
      "        sys.exit(1)",
      "    if filtered[3:] == ['-o', 'json']:",
      "        if 'data' not in found:",
      "            n = int(open(POLL_FILE).read()) if os.path.exists(POLL_FILE) else 0",
      "            n += 1",
      "            open(POLL_FILE, 'w').write(str(n))",
      "            if n > EMPTY_POLLS:",
      "                data = {}",
      "                if NEW_TOKEN:",
      "                    data['token'] = base64.b64encode(NEW_TOKEN.encode('utf-8')).decode('ascii')",
      "                if NEW_CA_B64:",
      "                    data['ca.crt'] = NEW_CA_B64",
      "                found['data'] = data",
      "                save_items(items)",
      "        sys.stdout.write(json.dumps(found))",
      "        sys.exit(0)",
      "    if active_token != NEW_TOKEN or GET_NEW_SECRET_EXIT != 0:",
      "        sys.stderr.write('Unauthorized or simulated get secret failure\\n')",
      "        sys.exit(GET_NEW_SECRET_EXIT or 1)",
      "    sys.stdout.write(f'NAME   TYPE\\n{name}   kubernetes.io/service-account-token\\n')",
      "    sys.exit(0)",
      "if filtered[:3] == ['auth', 'can-i', 'get'] and 'deployments' in filtered:",
      "    if active_token != NEW_TOKEN:",
      "        sys.stdout.write('no\\n')",
      "        sys.exit(1)",
      "    sys.stdout.write(CAN_I_ANSWER + '\\n')",
      "    sys.exit(0 if CAN_I_ANSWER == 'yes' else 1)",
      "if len(filtered) >= 3 and filtered[0] == 'delete' and filtered[1] == 'secret':",
      "    name = filtered[2]",
      "    items = load_items()",
      "    new_items = [it for it in items if it['metadata']['name'] != name]",
      "    save_items(new_items)",
      "    sys.stdout.write(f'secret \"{name}\" deleted\\n')",
      "    sys.exit(0)",
      "sys.stderr.write(f'unexpected kubectl args: {filtered}\\n')",
      "sys.exit(2)",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );

  return {
    dir,
    homeDir,
    kubeDir,
    kubeconfigPath,
    binDir,
    k3sPath,
    secretsFile,
    logFile,
    flockLogFile,
    crontabFile,
    env: {
      ...process.env,
      HOME: homeDir,
      PATH: `${binDir}:${process.env.PATH}`,
      K3S_BINARY: k3sPath,
      KUBECONFIG: kubeconfigPath,
      NAMESPACE: "easysubway",
      SERVICE_ACCOUNT: "homeserver-deployer",
      TOKEN_WAIT_SECONDS: "5",
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

function makeSaSecret(name, token, ageDays, extra = {}) {
  return {
    apiVersion: "v1",
    kind: "Secret",
    metadata: {
      name,
      namespace: "easysubway",
      creationTimestamp: isoDaysAgo(ageDays),
      annotations: {
        "kubernetes.io/service-account.name": "homeserver-deployer",
      },
      ...extra.metadata,
    },
    type: "kubernetes.io/service-account-token",
    data: {
      token: Buffer.from(token, "utf8").toString("base64"),
      "ca.crt": FAKE_CA_B64,
    },
  };
}

test("tools/deploy/rotate-homeserver-deployer-token.sh passes bash -n and shellcheck with zero warnings", () => {
  assert.notEqual(statSync(rotateScriptPath).mode & 0o111, 0, "script must be executable");
  const bashSyntax = spawnSync("bash", ["-n", rotateScriptPath], { encoding: "utf8" });
  assert.equal(bashSyntax.status, 0, bashSyntax.stderr);
  const scCheck = spawnSync("shellcheck", [rotateScriptPath], { encoding: "utf8" });
  assert.equal(scCheck.status, 0, `shellcheck failed:\n${scCheck.stdout}\n${scCheck.stderr}`);
});

test("skips rotation when active Secret age is below threshold and never leaks tokens", () => {
  const initialToken = "old-token-secret-value-0001";
  const fx = setupFixture({
    initialToken,
    secrets: [makeSaSecret("homeserver-deployer-token", initialToken, 10)],
  });
  try {
    const before = readFileSync(fx.kubeconfigPath, "utf8");
    const run = spawnSync("bash", [rotateScriptPath, "--max-age-days", "25"], { env: fx.env, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout.trim(), /^homeserver deployer token rotation skipped: secret=homeserver-deployer-token age_days=10 threshold=25$/);
    assert.equal(readFileSync(fx.kubeconfigPath, "utf8"), before);
    assert.doesNotMatch(`${run.stdout}\n${run.stderr}`, new RegExp(initialToken));
    const log = readFileSync(fx.logFile, "utf8");
    assert.doesNotMatch(log, /\bcreate\b|\bdelete\b/);
    assert.doesNotMatch(log, new RegExp(initialToken));
  } finally {
    fx.cleanup();
  }
});

test("rotates token atomically when age >= max-age-days or --force, verifies new kubeconfig, deletes old SA secrets only, and hides token values", () => {
  for (const mode of ["expired", "forced"]) {
    const initialToken = "old-token-secret-value-0001";
    const staleToken = "very-old-token-secret-0000";
    const newToken = "new-token-secret-value-0002";
    const ageDays = mode === "expired" ? 26 : 3;
    const fx = setupFixture({
      initialToken,
      newToken,
      emptyPolls: 1,
      secrets: [
        makeSaSecret("homeserver-deployer-token-20261001-aaaaaa", staleToken, 60),
        makeSaSecret("homeserver-deployer-token", initialToken, ageDays),
        // Non-SA or missing-annotation or name-prefix-lookalike secrets must NEVER be deleted
        {
          apiVersion: "v1",
          kind: "Secret",
          metadata: {
            name: "homeserver-deployer-token-no-annotation",
            namespace: "easysubway",
            creationTimestamp: isoDaysAgo(90),
          },
          type: "kubernetes.io/service-account-token",
          data: { token: Buffer.from("other-token", "utf8").toString("base64") },
        },
        {
          apiVersion: "v1",
          kind: "Secret",
          metadata: {
            name: "homeserver-deployer-token-empty-type",
            namespace: "easysubway",
            creationTimestamp: isoDaysAgo(90),
            annotations: { "kubernetes.io/service-account.name": "homeserver-deployer" },
          },
          type: "",
          data: { token: Buffer.from("other-token", "utf8").toString("base64") },
        },
        {
          apiVersion: "v1",
          kind: "Secret",
          metadata: {
            name: "homeserver-deployer-tokenfoo",
            namespace: "easysubway",
            creationTimestamp: isoDaysAgo(90),
            annotations: { "kubernetes.io/service-account.name": "homeserver-deployer" },
          },
          type: "kubernetes.io/service-account-token",
          data: { token: Buffer.from("other-token", "utf8").toString("base64") },
        },
        {
          apiVersion: "v1",
          kind: "Secret",
          metadata: { name: "backend-env-1234567890ab", namespace: "easysubway", creationTimestamp: isoDaysAgo(40) },
          type: "Opaque",
          data: { FOO: "YmFy" },
        },
      ],
    });
    try {
      const deployLockPath = join(fx.dir, "deploy.lock");
      const args = mode === "forced"
        ? ["--force", "--max-age-days", "25", "--deploy-lock-file", deployLockPath]
        : ["--max-age-days", "25", "--deploy-lock-file", deployLockPath];
      const run = spawnSync("bash", [rotateScriptPath, ...args], { env: fx.env, encoding: "utf8" });
      assert.equal(run.status, 0, `${mode} failed:\n${run.stderr}`);
      const m = run.stdout.trim().match(/^homeserver deployer token rotated: secret=(homeserver-deployer-token-\d{8}-[a-f0-9]{6}) deleted=(\d+)$/);
      assert.ok(m, `unexpected stdout for ${mode}: ${run.stdout}`);
      const newSecretName = m[1];
      assert.equal(m[2], "2");

      // Lock order must be deploy.lock (fd 8) before token-rotate.lock (fd 9)
      const flockLines = readFileSync(fx.flockLogFile, "utf8").trim().split("\n");
      assert.equal(flockLines.length, 2);
      assert.match(flockLines[0], /\b8$/);
      assert.match(flockLines[1], /\b9$/);

      // New kubeconfig must be a regular 0600 file containing the new token
      assert.equal(lstatSync(fx.kubeconfigPath).isSymbolicLink(), false);
      assert.equal(statSync(fx.kubeconfigPath).mode & 0o777, 0o600);
      const updatedKc = readFileSync(fx.kubeconfigPath, "utf8");
      assert.match(updatedKc, new RegExp(`token:\\s*${newToken}`));
      assert.doesNotMatch(updatedKc, new RegExp(initialToken));

      // Secret list keeps new SA secret + unrelated/unqualified secrets, and marks labels/annotations
      const remaining = JSON.parse(readFileSync(fx.secretsFile, "utf8")).items;
      assert.deepEqual(
        remaining.map((it) => it.metadata.name).sort(),
        [
          "backend-env-1234567890ab",
          "homeserver-deployer-token-empty-type",
          "homeserver-deployer-token-no-annotation",
          "homeserver-deployer-tokenfoo",
          newSecretName,
        ].sort(),
      );
      const created = remaining.find((it) => it.metadata.name === newSecretName);
      assert.equal(created.type, "kubernetes.io/service-account-token");
      assert.equal(created.metadata.annotations["kubernetes.io/service-account.name"], "homeserver-deployer");
      assert.equal(created.metadata.labels["app.kubernetes.io/part-of"], "easysubway");
      assert.equal(created.metadata.labels["app.kubernetes.io/managed-by"], "easysubway-token-rotate");

      // Zero secret leakage in stdout, stderr, or k3s argv log
      const combined = `${run.stdout}\n${run.stderr}\n${readFileSync(fx.logFile, "utf8")}`;
      assert.doesNotMatch(combined, new RegExp(`${initialToken}|${staleToken}|${newToken}`));
      assert.match(readFileSync(fx.logFile, "utf8"), /auth can-i get deployments/);
      assert.match(readFileSync(fx.logFile, "utf8"), new RegExp(`get secret ${newSecretName}`));
    } finally {
      fx.cleanup();
    }
  }
});

test("fails closed and preserves original kubeconfig + cleans up new secret on every failure mode", () => {
  const initialToken = "old-token-secret-value-0001";
  const newToken = "new-token-secret-value-0002";

  // 1. Timeout waiting for tokens-controller to populate data.token / ca.crt
  {
    const fx = setupFixture({
      initialToken,
      emptyPolls: 99,
      secrets: [makeSaSecret("homeserver-deployer-token", initialToken, 30)],
    });
    try {
      const before = readFileSync(fx.kubeconfigPath, "utf8");
      const run = spawnSync("bash", [rotateScriptPath], {
        env: { ...fx.env, TOKEN_WAIT_SECONDS: "1" },
        encoding: "utf8",
      });
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /E_TOKEN_ROTATE_TIMEOUT/);
      assert.equal(readFileSync(fx.kubeconfigPath, "utf8"), before);
      const remaining = JSON.parse(readFileSync(fx.secretsFile, "utf8")).items;
      assert.deepEqual(remaining.map((it) => it.metadata.name), ["homeserver-deployer-token"]);
      assert.doesNotMatch(`${run.stdout}\n${run.stderr}`, new RegExp(`${initialToken}|${newToken}`));
    } finally {
      fx.cleanup();
    }
  }

  // 2. New token matches old token -> E_TOKEN_ROTATE_UNCHANGED
  {
    const fx = setupFixture({
      initialToken,
      newToken: initialToken,
      emptyPolls: 0,
      secrets: [makeSaSecret("homeserver-deployer-token", initialToken, 30)],
    });
    try {
      const before = readFileSync(fx.kubeconfigPath, "utf8");
      const run = spawnSync("bash", [rotateScriptPath], { env: fx.env, encoding: "utf8" });
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /E_TOKEN_ROTATE_UNCHANGED/);
      assert.equal(readFileSync(fx.kubeconfigPath, "utf8"), before);
      const remaining = JSON.parse(readFileSync(fx.secretsFile, "utf8")).items;
      assert.deepEqual(remaining.map((it) => it.metadata.name), ["homeserver-deployer-token"]);
    } finally {
      fx.cleanup();
    }
  }

  // 3. New kubeconfig fails auth can-i get deployments -> cleans up temp & new secret, preserves original kubeconfig
  {
    const fx = setupFixture({
      initialToken,
      newToken,
      canI: "no",
      emptyPolls: 0,
      secrets: [makeSaSecret("homeserver-deployer-token", initialToken, 30)],
    });
    try {
      const before = readFileSync(fx.kubeconfigPath, "utf8");
      const run = spawnSync("bash", [rotateScriptPath], { env: fx.env, encoding: "utf8" });
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /E_TOKEN_ROTATE_VERIFY_CAN_I/);
      assert.equal(readFileSync(fx.kubeconfigPath, "utf8"), before);
      const remaining = JSON.parse(readFileSync(fx.secretsFile, "utf8")).items;
      assert.deepEqual(remaining.map((it) => it.metadata.name), ["homeserver-deployer-token"]);
    } finally {
      fx.cleanup();
    }
  }

  // 4. New kubeconfig fails get secret <new-secret> -> cleans up temp & new secret, preserves original kubeconfig
  {
    const fx = setupFixture({
      initialToken,
      newToken,
      canI: "yes",
      getNewSecretExit: 1,
      emptyPolls: 0,
      secrets: [makeSaSecret("homeserver-deployer-token", initialToken, 30)],
    });
    try {
      const before = readFileSync(fx.kubeconfigPath, "utf8");
      const run = spawnSync("bash", [rotateScriptPath], { env: fx.env, encoding: "utf8" });
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /E_TOKEN_ROTATE_VERIFY_GET_SECRET/);
      assert.equal(readFileSync(fx.kubeconfigPath, "utf8"), before);
      const remaining = JSON.parse(readFileSync(fx.secretsFile, "utf8")).items;
      assert.deepEqual(remaining.map((it) => it.metadata.name), ["homeserver-deployer-token"]);
    } finally {
      fx.cleanup();
    }
  }

  // 5. Rejects invalid args, symlinked kubeconfig, and flock lock contention
  {
    const fx = setupFixture({
      initialToken,
      secrets: [makeSaSecret("homeserver-deployer-token", initialToken, 30)],
    });
    try {
      for (const badAge of ["0", "366", "abc", ""]) {
        const bad = spawnSync("bash", [rotateScriptPath, "--max-age-days", badAge], { env: fx.env, encoding: "utf8" });
        assert.notEqual(bad.status, 0);
        assert.match(bad.stderr, /E_TOKEN_ROTATE_ARGS/);
      }
      const symLinkKc = join(fx.kubeDir, "symlink.yaml");
      symlinkSync(fx.kubeconfigPath, symLinkKc);
      const symRun = spawnSync("bash", [rotateScriptPath, "--kubeconfig", symLinkKc], { env: fx.env, encoding: "utf8" });
      assert.notEqual(symRun.status, 0);
      assert.match(symRun.stderr, /E_TOKEN_ROTATE_KUBECONFIG/);
    } finally {
      fx.cleanup();
    }
  }

  {
    const fx = setupFixture({
      initialToken,
      flockFail: true,
      secrets: [makeSaSecret("homeserver-deployer-token", initialToken, 30)],
    });
    try {
      const locked = spawnSync("bash", [rotateScriptPath, "--force"], { env: fx.env, encoding: "utf8" });
      assert.notEqual(locked.status, 0);
      assert.match(locked.stderr, /E_TOKEN_ROTATE_LOCKED/);
    } finally {
      fx.cleanup();
    }
  }

  // 6. Rejects deploy.lock contention (E_TOKEN_ROTATE_DEPLOY_LOCKED) and control chars / '%' in paths
  {
    const fx = setupFixture({
      initialToken,
      deployLockFail: true,
      secrets: [makeSaSecret("homeserver-deployer-token", initialToken, 30)],
    });
    try {
      const deployLockPath = join(fx.dir, "deploy.lock");
      const deployLocked = spawnSync("bash", [rotateScriptPath, "--force", "--deploy-lock-file", deployLockPath], {
        env: fx.env,
        encoding: "utf8",
      });
      assert.notEqual(deployLocked.status, 0);
      assert.match(deployLocked.stderr, /E_TOKEN_ROTATE_DEPLOY_LOCKED/);

      for (const badPath of ["/tmp/evil%name.yaml", "/tmp/evil\nname.yaml", "/tmp/evil\rname.yaml"]) {
        const badKc = spawnSync("bash", [rotateScriptPath, "--kubeconfig", badPath], { env: fx.env, encoding: "utf8" });
        assert.notEqual(badKc.status, 0);
        assert.match(badKc.stderr, /E_TOKEN_ROTATE_ARGS/);

        const badLock = spawnSync("bash", [rotateScriptPath, "--deploy-lock-file", badPath], { env: fx.env, encoding: "utf8" });
        assert.notEqual(badLock.status, 0);
        assert.match(badLock.stderr, /E_TOKEN_ROTATE_ARGS/);

        const badCronLock = spawnSync("bash", [rotateScriptPath, "--cron-deploy-lock-file", badPath], { env: fx.env, encoding: "utf8" });
        assert.notEqual(badCronLock.status, 0);
        assert.match(badCronLock.stderr, /E_TOKEN_ROTATE_ARGS/);
      }

      for (const badHome of ["/tmp/home%pct", "/tmp/home\nline"]) {
        const badHomeRun = spawnSync("bash", [rotateScriptPath], {
          env: { ...fx.env, HOME: badHome },
          encoding: "utf8",
        });
        assert.notEqual(badHomeRun.status, 0);
        assert.match(badHomeRun.stderr, /E_TOKEN_ROTATE_/);
      }
    } finally {
      fx.cleanup();
    }
  }
});

test("--install-user-cron installs 0700 ~/.local/bin copy, propagates --deploy-lock-file, uses LC_ALL=C crontab -l, and stays idempotent", () => {
  const initialToken = "old-token-secret-value-0001";
  // 1. Fresh user with no existing crontab and --deploy-lock-file inheritance
  {
    const fxEmpty = setupFixture({
      initialToken,
      secrets: [makeSaSecret("homeserver-deployer-token", initialToken, 5)],
      existingCrontab: null,
    });
    try {
      const deployLockPath = join(fxEmpty.dir, "deploy.lock");
      const fresh = spawnSync(
        "bash",
        [rotateScriptPath, "--max-age-days", "25", "--deploy-lock-file", deployLockPath, "--install-user-cron"],
        { env: fxEmpty.env, encoding: "utf8" },
      );
      assert.equal(fresh.status, 0, fresh.stderr);
      const stableBin = join(fxEmpty.homeDir, ".local", "bin", "easysubway-rotate-deployer-token.sh");
      assert.equal(lstatSync(stableBin).isSymbolicLink(), false);
      assert.equal(statSync(stableBin).mode & 0o777, 0o700);
      assert.equal(readFileSync(stableBin, "utf8"), readFileSync(rotateScriptPath, "utf8"));

      const cronFresh = readFileSync(fxEmpty.crontabFile, "utf8");
      assert.equal((cronFresh.match(/# easysubway-deployer-token-rotate$/gm) ?? []).length, 1);
      assert.match(
        cronFresh,
        /^23 4 1,15 \* \* .*\.local\/bin\/easysubway-rotate-deployer-token\.sh --max-age-days 25 --kubeconfig .* --deploy-lock-file .*deploy\.lock >> .*# easysubway-deployer-token-rotate$/m,
      );
    } finally {
      fxEmpty.cleanup();
    }
  }

  // 2. Existing crontab with explicit --cron-deploy-lock-file (without holding deploy.lock during call)
  const fx = setupFixture({
    initialToken,
    secrets: [makeSaSecret("homeserver-deployer-token", initialToken, 5)],
    existingCrontab: "0 2 * * * /usr/local/bin/other-user-job\n",
  });
  try {
    const cronDeployLock = join(fx.dir, "easysubway-deploy.lock");
    const first = spawnSync(
      "bash",
      [rotateScriptPath, "--max-age-days", "25", "--install-user-cron", "--cron-deploy-lock-file", cronDeployLock],
      { env: fx.env, encoding: "utf8" },
    );
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /homeserver deployer token rotation skipped:/);

    const stateDir = join(fx.homeDir, ".local", "state");
    assert.equal(statSync(stateDir).mode & 0o777, 0o700);
    const binDir = join(fx.homeDir, ".local", "bin");
    assert.equal(statSync(binDir).mode & 0o777, 0o700);

    const cronAfterFirst = readFileSync(fx.crontabFile, "utf8");
    assert.match(cronAfterFirst, /^0 2 \* \* \* \/usr\/local\/bin\/other-user-job$/m);
    assert.equal((cronAfterFirst.match(/# easysubway-deployer-token-rotate$/gm) ?? []).length, 1);
    assert.match(
      cronAfterFirst,
      /^23 4 1,15 \* \* .*\.local\/bin\/easysubway-rotate-deployer-token\.sh --max-age-days 25 --kubeconfig .* --deploy-lock-file .*easysubway-deploy\.lock >> .*# easysubway-deployer-token-rotate$/m,
    );
    assert.doesNotMatch(cronAfterFirst, /\bsudo\b/);

    // Second invocation must remain idempotent with zero duplicate entries
    const second = spawnSync(
      "bash",
      [rotateScriptPath, "--max-age-days", "25", "--install-user-cron", "--cron-deploy-lock-file", cronDeployLock],
      { env: fx.env, encoding: "utf8" },
    );
    assert.equal(second.status, 0, second.stderr);
    const cronAfterSecond = readFileSync(fx.crontabFile, "utf8");
    assert.equal(cronAfterSecond, cronAfterFirst);
    assert.equal((cronAfterSecond.match(/# easysubway-deployer-token-rotate$/gm) ?? []).length, 1);
  } finally {
    fx.cleanup();
  }
});

test(".github/workflows/homeserver-token-rotate.yml enforces #244 workflow_dispatch actor gate, zero-sudo git-show staging, deploy.lock, classified secrets, and actionlint cleanliness", () => {
  const workflow = readFileSync(workflowPath, "utf8");
  assert.match(workflow, /^on:\n  workflow_dispatch:\n/m);
  assert.doesNotMatch(workflow, /^\s+(schedule|push|pull_request|pull_request_target|workflow_run):/m);
  assert.match(workflow, /environment: production-deploy/);
  assert.match(workflow, /if: github\.ref == 'refs\/heads\/main' && github\.run_attempt == 1 && github\.triggering_actor == 'AquilaXk'/);
  assert.match(workflow, /uses: tailscale\/github-action@[a-f0-9]{40}/);
  assert.match(workflow, /oauth-client-id: \$\{\{ secrets\.TS_OAUTH_CLIENT_ID \}\}/);
  assert.match(workflow, /oauth-secret: \$\{\{ secrets\.TS_OAUTH_SECRET \}\}/);
  assert.match(workflow, /HOME_SSH_KEY: \$\{\{ secrets\.HOME_SSH_KEY \}\}/);
  assert.match(workflow, /HOME_KNOWN_HOSTS: \$\{\{ secrets\.HOME_KNOWN_HOSTS \}\}/);
  assert.match(workflow, /HOME_SSH_USER: \$\{\{ secrets\.HOME_SSH_USER \}\}/);
  assert.match(workflow, /HOME_SSH_PORT: \$\{\{ secrets\.HOME_SSH_PORT \|\| '22' \}\}/);
  assert.match(workflow, /HOME_APP_DIR: \$\{\{ secrets\.HOME_APP_DIR \}\}/);
  assert.match(workflow, /SLACK_CI_WEBHOOK_URL: \$\{\{ secrets\.SLACK_CI_WEBHOOK_URL \}\}/);
  assert.match(workflow, /HOME_TAILSCALE_HOST: \$\{\{ vars\.HOME_TAILSCALE_HOST \}\}/);
  assert.match(workflow, /StrictHostKeyChecking=yes/);
  assert.doesNotMatch(workflow, /ssh-keyscan/);
  assert.doesNotMatch(workflow, /\bsudo\b/);
  assert.doesNotMatch(workflow, /checkout --force/);
  assert.doesNotMatch(workflow, /clean -fd/);
  assert.match(workflow, /Clean up ephemeral SSH credentials[\s\S]*if: always\(\)/);
  assert.match(workflow, /git -C "\$\{HOME_APP_DIR\}\/repo" fetch --prune origin main/);
  assert.match(workflow, /git -C "\$\{HOME_APP_DIR\}\/repo" show "\$\{TARGET_SHA\}:tools\/deploy\/rotate-homeserver-deployer-token\.sh"/);
  assert.match(workflow, /--deploy-lock-file "\$\{HOME_APP_DIR\}\/deploy\.lock"/);
  assert.match(workflow, /bash "\$\{ROTATE_STAGE\}\/rotate-homeserver-deployer-token\.sh"/);

  // actionlint 바이너리는 러너에 미리 깔려 있지 않다. Platform CI가 공식
  // 다운로드 스크립트로 받아 ACTIONLINT_BIN으로 넘긴다. 없으면 조용히
  // null status로 떨어지지 않고 어디서 받아야 하는지 명시적으로 실패한다.
  const actionlintBin = process.env.ACTIONLINT_BIN ?? "actionlint";
  const lint = spawnSync(actionlintBin, [workflowPath], { encoding: "utf8" });
  if (lint.error?.code === "ENOENT") {
    throw new Error(`actionlint binary not found: ${actionlintBin} (Platform CI downloads it before the test step; set ACTIONLINT_BIN)`);
  }
  assert.equal(lint.status, 0, `actionlint failed:\n${lint.stdout}\n${lint.stderr}`);
});

test("tools/deploy/homeserver-k8s-deploy.sh validates SKIP_DEPLOYER_TOKEN_ROTATE, stages rotate script, and passes --cron-deploy-lock-file without nested --deploy-lock-file", () => {
  const script = readFileSync(deployScriptPath, "utf8");
  assert.match(script, /"tools\/deploy\/rotate-homeserver-deployer-token\.sh"/);
  assert.match(script, /SKIP_DEPLOYER_TOKEN_ROTATE/);
  assert.match(script, /invalid SKIP_DEPLOYER_TOKEN_ROTATE/);
  const hookMatch = script.match(/if \[\[ "\$\{SKIP_DEPLOYER_TOKEN_ROTATE\}" != "true" \]\]; then[\s\S]*?\nfi/);
  assert.ok(hookMatch, "deployer token rotate hook missing in homeserver-k8s-deploy.sh");
  const deploySucceededAt = script.indexOf("DEPLOY_SUCCEEDED=1");
  const rotateInvokeAt = script.indexOf('bash "${REPO_DIR}/tools/deploy/rotate-homeserver-deployer-token.sh"');
  assert.ok(deploySucceededAt > 0 && rotateInvokeAt > deploySucceededAt, "token rotation must run after DEPLOY_SUCCEEDED=1");

  // Extract and execute the actual deploy hook block against fake repo/k3s/crontab to verify opt-out and cron lock passing
  const dir = mkdtempSync(join(tmpdir(), "homeserver-deploy-hook-"));
  try {
    const repoDir = join(dir, "repo");
    const fakeBin = join(dir, "bin");
    const fakeCronBin = join(dir, "bin-cron");
    const traceFile = join(dir, "rotate.trace");
    mkdirSync(join(repoDir, "tools", "deploy"), { recursive: true });
    mkdirSync(fakeBin, { recursive: true });
    mkdirSync(fakeCronBin, { recursive: true });
    writeFileSync(
      join(repoDir, "tools", "deploy", "rotate-homeserver-deployer-token.sh"),
      `#!/usr/bin/env bash\nprintf 'K3S=%s KUBECONFIG=%s ARGS=%s\\n' "\${K3S_BINARY:-}" "\${KUBECONFIG:-}" "$*" >> ${JSON.stringify(traceFile)}\n`,
      { mode: 0o755 },
    );
    writeFileSync(join(fakeCronBin, "crontab"), "#!/usr/bin/env bash\nexit 0\n", { mode: 0o755 });

    // "crontab 없음" 케이스는 PATH에 bash만 두고 crontab이 없어야 한다.
    // PATH에 /bin을 넣으면 Linux 러너에서 /bin → /usr/bin 심링크를 타
    // crontab이 발견돼 케이스 2가 실패한다(macOS에서는 /bin에 crontab이
    // 없어 로컬만 통과하던 함정). 훅이 부르는 bash는 심링크로 넣어 둔다.
    symlinkSync("/bin/bash", join(fakeBin, "bash"));

    const runHook = (skipVal, withCrontab) =>
      spawnSync(
        "/bin/bash",
        ["-euo", "pipefail", "-c", hookMatch[0]],
        {
          encoding: "utf8",
          env: {
            PATH: withCrontab ? `${fakeCronBin}:/bin` : fakeBin,
            REPO_DIR: repoDir,
            K3S_BINARY: "/custom/k3s",
            KUBECONFIG: "/tmp/custom.kubeconfig",
            LOCK_FILE: "/tmp/app/deploy.lock",
            SKIP_DEPLOYER_TOKEN_ROTATE: skipVal,
          },
        },
      );

    // 1. SKIP_DEPLOYER_TOKEN_ROTATE=true skips invocation
    const skipped = runHook("true", true);
    assert.equal(skipped.status, 0, skipped.stderr);
    assert.throws(() => readFileSync(traceFile, "utf8"));

    // 2. false without crontab invokes without --install-user-cron or --deploy-lock-file
    const withoutCron = runHook("false", false);
    assert.equal(withoutCron.status, 0, withoutCron.stderr);
    const traceNoCron = readFileSync(traceFile, "utf8");
    assert.match(traceNoCron, /^K3S=\/custom\/k3s KUBECONFIG=\/tmp\/custom\.kubeconfig ARGS=--max-age-days 25$/m);

    // 3. false with crontab passes --install-user-cron --cron-deploy-lock-file without nested --deploy-lock-file
    const withCron = runHook("false", true);
    assert.equal(withCron.status, 0, withCron.stderr);
    const traceWithCron = readFileSync(traceFile, "utf8");
    assert.match(
      traceWithCron,
      /^K3S=\/custom\/k3s KUBECONFIG=\/tmp\/custom\.kubeconfig ARGS=--max-age-days 25 --install-user-cron --cron-deploy-lock-file \/tmp\/app\/deploy\.lock$/m,
    );
    assert.doesNotMatch(traceWithCron, /(?:^| )--deploy-lock-file /);

    // 4. Invalid SKIP_DEPLOYER_TOKEN_ROTATE value fails closed (exit 2)
    const skipGuardMatch = script.match(/if \[\[ "\$\{SKIP_DEPLOYER_TOKEN_ROTATE\}" != "true" && "\$\{SKIP_DEPLOYER_TOKEN_ROTATE\}" != "false" \]\]; then[\s\S]*?\nfi/);
    assert.ok(skipGuardMatch, "SKIP_DEPLOYER_TOKEN_ROTATE validation guard missing");
    const badSkip = spawnSync("/bin/bash", ["-euo", "pipefail", "-c", skipGuardMatch[0]], {
      encoding: "utf8",
      env: { PATH: "/bin", SKIP_DEPLOYER_TOKEN_ROTATE: "maybe" },
    });
    assert.equal(badSkip.status, 2);
    assert.match(badSkip.stderr, /invalid SKIP_DEPLOYER_TOKEN_ROTATE/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
