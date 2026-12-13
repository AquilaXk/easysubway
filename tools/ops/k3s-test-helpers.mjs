import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Tracks temporary test sandbox directories and cleans them up in `afterEach`.
 */
export function createSandboxRegistry() {
  const sandboxes = [];
  return {
    createRoot(prefix) {
      const root = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
      sandboxes.push(root);
      return root;
    },
    cleanup() {
      for (const directory of sandboxes.splice(0)) {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  };
}

/**
 * Installs a minimal 0600 kubeconfig fixture and executable bash `k3s` stub
 * that logs invocations to `${K3S_LOG_FILE}` and optionally handles
 * `auth can-i create pods/exec`.
 */
export function installK3sTestStub({
  root,
  binDir,
  logName = "k3s.log",
  kubeconfigName = "k3s.yaml",
  includeCanExecCheck = true,
  bodyLines = [],
}) {
  const k3sLog = path.join(root, logName);
  const kubeconfig = path.join(root, kubeconfigName);
  writeFileSync(kubeconfig, "apiVersion: v1\nkind: Config\n", { mode: 0o600 });

  const lines = [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'printf "%s\\n" "$*" >> "${K3S_LOG_FILE}"',
  ];
  if (includeCanExecCheck) {
    lines.push(
      'if [[ "$*" == *"auth can-i create pods/exec"* ]]; then',
      '  printf "%s\\n" "${K3S_CAN_EXEC:-yes}"',
      "  exit 0",
      "fi",
    );
  }
  lines.push(...bodyLines, "");

  const k3sStub = path.join(binDir, "k3s");
  writeFileSync(k3sStub, lines.join("\n"));
  chmodSync(k3sStub, 0o755);

  return { k3sLog, kubeconfig, k3sStub };
}
