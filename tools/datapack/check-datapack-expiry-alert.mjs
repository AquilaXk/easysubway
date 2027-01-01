#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseIsoDurationMs } from "../lib/iso-duration.mjs";

function argValue(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

function parseTime(value, name) {
  const millis = Date.parse(value ?? "");
  if (!Number.isFinite(millis)) throw new Error(`${name} must be ISO date-time`);
  return millis;
}

function parseUtcInstant(value, name) {
  const millis = parseTime(value, name);
  if (new Date(millis).toISOString() !== value) throw new Error(`${name} must be an exact UTC instant`);
  return millis;
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

function evaluateExpiry({ expiresAtMillis, now, thresholdSeconds }) {
  const secondsUntilExpiry = Math.floor((expiresAtMillis - now) / 1000);
  const shouldAlert = secondsUntilExpiry <= thresholdSeconds;
  const severity = secondsUntilExpiry <= 0 ? "critical" : shouldAlert ? "warning" : "none";
  return { shouldAlert, severity, secondsUntilExpiry };
}

async function main() {
  const args = process.argv.slice(2);
  const manifestPath = argValue(args, "--manifest");
  const bundledIndexPath = argValue(args, "--bundled-index") ?? path.resolve(import.meta.dirname, "../../apps/mobile/assets/datapacks/index.json");
  const outputPath = argValue(args, "--output");
  const policyPath = argValue(args, "--policy") ?? "release/product-gates/datapack-freshness-sla.json";
  const now = parseTime(argValue(args, "--now") ?? new Date().toISOString(), "now");
  if (!manifestPath || !outputPath) throw new Error("--manifest and --output are required");

  const [manifestRaw, bundledIndexRaw, policy] = await Promise.all([
    readFile(manifestPath, "utf8"),
    readFile(bundledIndexPath, "utf8"),
    readJson(policyPath),
  ]);
  const manifest = JSON.parse(manifestRaw);
  const bundledIndex = JSON.parse(bundledIndexRaw);
  if (!bundledIndex || typeof bundledIndex !== "object" || Array.isArray(bundledIndex)) {
    throw new Error("bundled datapack index must be an object");
  }
  const thresholdSeconds = parseIsoDurationMs(policy.monitoring?.alertBeforePackExpiry, "alertBeforePackExpiry") / 1_000;
  const manifestExpiresAtMillis = parseTime(manifest.expiresAt, "manifest.expiresAt");
  const bundledExpiresAtMillis = parseUtcInstant(bundledIndex.freshnessExpiresAt, "bundled index freshnessExpiresAt");
  const manifestExpiry = evaluateExpiry({ expiresAtMillis: manifestExpiresAtMillis, now, thresholdSeconds });
  const bundledExpiry = evaluateExpiry({ expiresAtMillis: bundledExpiresAtMillis, now, thresholdSeconds });
  const shouldAlert = manifestExpiry.shouldAlert || bundledExpiry.shouldAlert;
  const severity = [manifestExpiry.severity, bundledExpiry.severity].includes("critical")
    ? "critical"
    : shouldAlert ? "warning" : "none";
  const secondsUntilExpiry = Math.min(manifestExpiry.secondsUntilExpiry, bundledExpiry.secondsUntilExpiry);
  const firingReasons = [
    ...(manifestExpiry.shouldAlert ? ["Data pack manifest is near expiry"] : []),
    ...(bundledExpiry.shouldAlert ? ["Bundled datapack is near expiry"] : []),
  ];
  const summary = firingReasons.length > 0
    ? firingReasons.join("; ")
    : "Data pack manifest and bundled datapack freshness are within SLA";

  const evidence = {
    schemaVersion: 1,
    artifactKind: "datapack-expiry-alert-evidence",
    policy: {
      path: policyPath,
      alertBeforePackExpiry: policy.monitoring.alertBeforePackExpiry,
      thresholdSeconds,
    },
    manifest: {
      path: manifestPath,
      sha256: createHash("sha256").update(manifestRaw).digest("hex"),
      channel: manifest.channel,
      releaseSequence: manifest.releaseSequence,
      publishedAt: manifest.publishedAt,
      expiresAt: manifest.expiresAt,
      alert: {
        status: manifestExpiry.shouldAlert ? "FIRING" : "OK",
        severity: manifestExpiry.severity,
        secondsUntilExpiry: manifestExpiry.secondsUntilExpiry,
      },
    },
    bundledDatapack: {
      path: bundledIndexPath,
      sha256: createHash("sha256").update(bundledIndexRaw).digest("hex"),
      freshnessExpiresAt: bundledIndex.freshnessExpiresAt,
      qualityAsOf: bundledIndex.qualityAsOf ?? null,
      alert: {
        status: bundledExpiry.shouldAlert ? "FIRING" : "OK",
        severity: bundledExpiry.severity,
        secondsUntilExpiry: bundledExpiry.secondsUntilExpiry,
      },
    },
    alert: {
      status: shouldAlert ? "FIRING" : "OK",
      severity,
      secondsUntilExpiry,
      summary,
    },
    checkedAt: new Date(now).toISOString(),
  };
  await writeFile(outputPath, `${JSON.stringify(evidence, null, 2)}\n`);
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
