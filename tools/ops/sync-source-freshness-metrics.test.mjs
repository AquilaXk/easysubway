import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT_PATH = fileURLToPath(new URL("./sync-source-freshness-metrics.sh", import.meta.url));
const NOW = "2027-01-02T00:00:00.000Z";
const NOW_EPOCH = Math.floor(Date.parse(NOW) / 1000);

function writeFixtureLedger(dir, entries) {
  const ledgerPath = path.join(dir, "ledger.json");
  writeFileSync(ledgerPath, `${JSON.stringify(entries, null, 2)}\n`, "utf8");
  return ledgerPath;
}

test("sync-source-freshness-metrics.sh passes bash -n and writes validated Prometheus textfile atomically even on critical freshness (exit 1)", () => {
  assert.equal(spawnSync("bash", ["-n", SCRIPT_PATH]).status, 0);

  const dir = mkdtempSync(path.join(tmpdir(), "sync-source-freshness-"));
  try {
    const textfileDir = path.join(dir, "textfile");
    mkdirSync(textfileDir, { recursive: true });
    const ledgerPath = writeFixtureLedger(dir, [
      {
        sourceId: "capital-route-topology",
        snapshotId: "capital-20261201",
        retrievedAt: "2026-12-01T00:00:00.000Z",
        freshnessExpiresAt: "2027-01-01T00:00:00.000Z",
      },
      {
        sourceId: "kric-station-convenience-standard",
        snapshotId: "kric-20261201",
        retrievedAt: "2026-12-01T00:00:00.000Z",
        freshnessExpiresAt: "2027-02-20T00:00:00.000Z",
      },
    ]);

    const run = spawnSync(
      "bash",
      [
        SCRIPT_PATH,
        "--repo-dir", REPO_ROOT,
        "--ledger", ledgerPath,
        "--coverage-contract", path.join(dir, "absent-contract.json"),
        "--now", NOW,
        "--textfile-dir", textfileDir,
      ],
      { encoding: "utf8" },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /warning_exit=1/u);

    const promPath = path.join(textfileDir, "source-freshness.prom");
    const promText = readFileSync(promPath, "utf8");
    assert.match(promText, new RegExp(`easysubway_source_freshness_last_evaluated_timestamp_seconds ${NOW_EPOCH}`, "u"));
    assert.match(promText, /easysubway_source_layer_min_remaining_seconds\{layer="L1_TOPOLOGY_MAP"\} -86400/u);
    assert.match(promText, /easysubway_source_soft_ttl_count\{stage="HARD_EXPIRED"\} 1/u);
    assert.deepEqual(readdirSync(textfileDir), ["source-freshness.prom"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sync-source-freshness-metrics.sh applies k3s ConfigMap with fake k3s binary and fails closed on invalid ledger or unknown flags", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sync-source-freshness-k3s-"));
  try {
    const binDir = path.join(dir, "bin");
    mkdirSync(binDir, { recursive: true });
    const appliedPath = path.join(dir, "applied.yaml");
    const fakeK3s = path.join(binDir, "k3s");
    writeFileSync(
      fakeK3s,
      `#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == *"create configmap source-freshness-metrics"* ]]; then
  for arg in "$@"; do
    case "$arg" in
      --from-file=source-freshness.prom=*)
        prom_file="\${arg#--from-file=source-freshness.prom=}"
        printf 'apiVersion: v1\\nkind: ConfigMap\\nmetadata:\\n  name: source-freshness-metrics\\n  namespace: easysubway\\ndata:\\n  source-freshness.prom: |\\n'
        sed 's/^/    /' "\${prom_file}"
        exit 0
        ;;
    esac
  done
  exit 2
fi
if [[ "$*" == *"apply -f -"* ]]; then
  cat > "${appliedPath}"
  exit 0
fi
exit 2
`,
      "utf8",
    );
    chmodSync(fakeK3s, 0o755);
    const kubeconfig = path.join(dir, "kubeconfig.yaml");
    writeFileSync(kubeconfig, "apiVersion: v1\nkind: Config\n", "utf8");

    const ok = spawnSync(
      "bash",
      [SCRIPT_PATH, "--repo-dir", REPO_ROOT, "--now", NOW],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          K3S_BINARY: fakeK3s,
          KUBECONFIG: kubeconfig,
        },
      },
    );
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /configmap\/source-freshness-metrics in namespace easysubway/u);
    const applied = readFileSync(appliedPath, "utf8");
    assert.match(applied, /name: source-freshness-metrics/u);
    assert.match(applied, new RegExp(`easysubway_source_freshness_last_evaluated_timestamp_seconds ${NOW_EPOCH}`, "u"));

    // 손상된 원장은 Fail-Closed로 거부하고 기존 textfile을 덮어쓰지 않는다.
    const badLedger = path.join(dir, "bad.json");
    writeFileSync(badLedger, "[]\n", "utf8");
    const textfileDir = path.join(dir, "textfile");
    mkdirSync(textfileDir, { recursive: true });
    const existingProm = path.join(textfileDir, "source-freshness.prom");
    writeFileSync(existingProm, "# preserved\n", "utf8");
    const failRun = spawnSync(
      "bash",
      [SCRIPT_PATH, "--repo-dir", REPO_ROOT, "--ledger", badLedger, "--textfile-dir", textfileDir],
      { encoding: "utf8" },
    );
    assert.notEqual(failRun.status, 0);
    assert.equal(readFileSync(existingProm, "utf8"), "# preserved\n");

    const unknownArg = spawnSync("bash", [SCRIPT_PATH, "--unknown-flag"], { encoding: "utf8" });
    assert.equal(unknownArg.status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
