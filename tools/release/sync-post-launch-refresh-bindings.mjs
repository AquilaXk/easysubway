#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { codepointCompare } from "../lib/codepoint-compare.mjs";
import {
  isSafeRelativePath,
  readRegularFile,
  replaceRegularFileAtomically,
} from "../lib/read-regular-file.mjs";

export const POST_LAUNCH_GATE_PATH = "release/product-gates/post-launch-operations-review-gate.json";
export const GOVERNANCE_INVENTORY_PATH = "contracts/release/system-release-governance-inventory.json";

// 실측·안전 제약 상한: 제품 게이트 JSON(현재 ~15 KiB)과 결속 대상 파일(현재 워크플로·계약·스크립트 < 1 MiB)의
// 비신뢰/비정상 비대화 입력을 차단하기 위한 Fail-Closed 상한.
const MAX_GATE_BYTES = 2 * 1024 * 1024;
const MAX_BOUND_FILE_BYTES = 16 * 1024 * 1024;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function parseRefreshBindingStructure(gate) {
  const finalRcBinding = gate?.preLaunchReadiness?.finalRcBinding;
  const expectedRefreshOn = finalRcBinding?.evidenceValidity?.refreshOn;
  const refreshBindings = finalRcBinding?.refreshBindings;
  if (!Array.isArray(expectedRefreshOn) || expectedRefreshOn.length === 0) {
    throw new Error("post-launch gate: evidenceValidity.refreshOn must be a non-empty array");
  }
  if (!Array.isArray(refreshBindings) || refreshBindings.length === 0) {
    throw new Error("post-launch gate: refreshBindings must be a non-empty array");
  }
  const actualRefreshOn = refreshBindings.map((entry) => entry?.refreshOn);
  if (
    actualRefreshOn.length !== expectedRefreshOn.length
    || actualRefreshOn.some((name, index) => typeof name !== "string" || name !== expectedRefreshOn[index])
  ) {
    throw new Error("post-launch gate: refreshBindings.refreshOn must exactly match evidenceValidity.refreshOn");
  }
  for (const binding of refreshBindings) {
    if (!Array.isArray(binding.files) || binding.files.length === 0) {
      throw new Error(`post-launch gate: ${binding.refreshOn} files must be a non-empty array`);
    }
    const seenInBinding = new Set();
    for (const file of binding.files) {
      if (!file || typeof file !== "object" || Array.isArray(file)) {
        throw new Error(`post-launch gate: ${binding.refreshOn} file entry must be an object`);
      }
      if (!isSafeRelativePath(file.path)) {
        throw new Error(`post-launch gate: unsafe bound path in ${binding.refreshOn}: ${String(file.path)}`);
      }
      if (seenInBinding.has(file.path)) {
        throw new Error(`post-launch gate: duplicate bound path in ${binding.refreshOn}: ${file.path}`);
      }
      seenInBinding.add(file.path);
      if (typeof file.sha256 !== "string" || !SHA256_HEX_PATTERN.test(file.sha256)) {
        throw new Error(`post-launch gate: invalid sha256 for ${binding.refreshOn}: ${file.path}`);
      }
    }
  }
  return refreshBindings;
}

export function collectPostLaunchRefreshBindingPaths({
  repositoryRoot,
  gateRelativePath = POST_LAUNCH_GATE_PATH,
} = {}) {
  if (typeof repositoryRoot !== "string" || repositoryRoot.length === 0) {
    throw new Error("repositoryRoot is required");
  }
  if (!isSafeRelativePath(gateRelativePath)) {
    throw new Error("gateRelativePath is unsafe");
  }
  const gatePath = path.join(path.resolve(repositoryRoot), gateRelativePath);
  const raw = readFileSync(gatePath, "utf8");
  if (Buffer.byteLength(raw, "utf8") > MAX_GATE_BYTES) {
    throw new Error(`post-launch gate exceeds max bytes (${MAX_GATE_BYTES})`);
  }
  const gate = JSON.parse(raw);
  const refreshBindings = parseRefreshBindingStructure(gate);
  const uniquePaths = new Set();
  for (const binding of refreshBindings) {
    for (const file of binding.files) {
      uniquePaths.add(file.path);
    }
  }
  return [...uniquePaths].sort(codepointCompare);
}

export function collectReleaseBoundPaths({
  repositoryRoot,
  gateRelativePath = POST_LAUNCH_GATE_PATH,
  inventoryRelativePath = GOVERNANCE_INVENTORY_PATH,
} = {}) {
  const uniquePaths = new Set(
    collectPostLaunchRefreshBindingPaths({ repositoryRoot, gateRelativePath }),
  );
  if (!isSafeRelativePath(inventoryRelativePath)) {
    throw new Error("inventoryRelativePath is unsafe");
  }
  const inventoryPath = path.join(path.resolve(repositoryRoot), inventoryRelativePath);
  if (existsSync(inventoryPath)) {
    const raw = readFileSync(inventoryPath, "utf8");
    if (Buffer.byteLength(raw, "utf8") > MAX_GATE_BYTES) {
      throw new Error(`governance inventory exceeds max bytes (${MAX_GATE_BYTES})`);
    }
    const inventory = JSON.parse(raw);
    if (!Array.isArray(inventory?.files)) {
      throw new Error("governance inventory: files must be an array");
    }
    for (const entry of inventory.files) {
      if (!isSafeRelativePath(entry?.path)) {
        throw new Error(`governance inventory: unsafe path: ${String(entry?.path)}`);
      }
      uniquePaths.add(entry.path);
    }
  }
  return [...uniquePaths].sort(codepointCompare);
}

export async function inspectPostLaunchRefreshBindings({
  repositoryRoot,
  gateRelativePath = POST_LAUNCH_GATE_PATH,
} = {}) {
  if (typeof repositoryRoot !== "string" || repositoryRoot.length === 0) {
    throw new Error("repositoryRoot is required");
  }
  const root = path.resolve(repositoryRoot);
  const rawBytes = await readRegularFile(root, gateRelativePath, {
    label: "post-launch gate",
    maxBytes: MAX_GATE_BYTES,
  });
  const rawText = rawBytes.toString("utf8");
  const gate = JSON.parse(rawText);
  const refreshBindings = parseRefreshBindingStructure(gate);

  const uniquePaths = [...new Set(refreshBindings.flatMap((binding) => binding.files.map((file) => file.path)))];
  const digestByPath = new Map();
  await Promise.all(uniquePaths.map(async (relativePath) => {
    const fileBytes = await readRegularFile(root, relativePath, {
      label: `refresh binding input (${relativePath})`,
      maxBytes: MAX_BOUND_FILE_BYTES,
    });
    digestByPath.set(relativePath, sha256(fileBytes));
  }));

  const drifts = [];
  for (const binding of refreshBindings) {
    for (const file of binding.files) {
      const actualSha256 = digestByPath.get(file.path);
      if (file.sha256 !== actualSha256) {
        drifts.push({
          refreshOn: binding.refreshOn,
          path: file.path,
          recordedSha256: file.sha256,
          actualSha256,
        });
      }
    }
  }

  return {
    gateRelativePath,
    rawText,
    gate,
    drifts,
    boundPaths: uniquePaths.sort(codepointCompare),
    digestByPath,
  };
}

function buildUpdatedGateText(rawText, gate, drifts, digestByPath) {
  const expectedGate = structuredClone(gate);
  for (const binding of expectedGate.preLaunchReadiness.finalRcBinding.refreshBindings) {
    for (const file of binding.files) {
      file.sha256 = digestByPath.get(file.path);
    }
  }

  // 기존 JSON 서식(인라인 {"path": ..., "sha256": ...} 등)을 최대한 보존하기 위해
  // 변경된 항목의 sha256 값만 정밀 치환하고, 파싱 결과를 expectedGate와 완전 비교한다.
  let updatedText = rawText;
  let surgicalOk = true;
  const uniqueDriftedPaths = [...new Set(drifts.map((entry) => entry.path))];
  for (const driftedPath of uniqueDriftedPaths) {
    const actualSha256 = digestByPath.get(driftedPath);
    const jsonPath = JSON.stringify(driftedPath);
    const pattern = new RegExp(
      `("path"\\s*:\\s*${escapeRegExp(jsonPath)}\\s*,\\s*"sha256"\\s*:\\s*")([a-f0-9]{64})(")`,
      "gu",
    );
    let matches = 0;
    updatedText = updatedText.replace(pattern, (_full, prefix, _oldSha, suffix) => {
      matches += 1;
      return `${prefix}${actualSha256}${suffix}`;
    });
    const expectedMatches = drifts.filter((entry) => entry.path === driftedPath).length;
    if (matches < expectedMatches) {
      surgicalOk = false;
      break;
    }
  }

  if (surgicalOk) {
    try {
      const parsed = JSON.parse(updatedText);
      if (JSON.stringify(parsed) === JSON.stringify(expectedGate)) {
        return updatedText;
      }
    } catch {
      // Fall through to canonical JSON serialization below.
    }
  }

  return `${JSON.stringify(expectedGate, null, 2)}\n`;
}

export async function syncPostLaunchRefreshBindings({
  repositoryRoot,
  gateRelativePath = POST_LAUNCH_GATE_PATH,
  write = false,
} = {}) {
  const inspection = await inspectPostLaunchRefreshBindings({ repositoryRoot, gateRelativePath });
  if (inspection.drifts.length === 0) {
    return {
      ok: true,
      changed: false,
      drifts: [],
      boundPaths: inspection.boundPaths,
    };
  }
  if (!write) {
    return {
      ok: false,
      changed: false,
      drifts: inspection.drifts,
      boundPaths: inspection.boundPaths,
    };
  }

  const updatedText = buildUpdatedGateText(
    inspection.rawText,
    inspection.gate,
    inspection.drifts,
    inspection.digestByPath,
  );
  await replaceRegularFileAtomically(
    repositoryRoot,
    gateRelativePath,
    Buffer.from(updatedText, "utf8"),
    { label: "post-launch gate output" },
  );
  return {
    ok: true,
    changed: true,
    drifts: inspection.drifts,
    boundPaths: inspection.boundPaths,
  };
}

function formatDriftLines(drifts) {
  return drifts.map(
    (entry) => `  - ${entry.refreshOn}: ${entry.path} (recorded=${entry.recordedSha256}, actual=${entry.actualSha256})`,
  );
}

async function main() {
  const [mode] = process.argv.slice(2);
  if (!["--check", "--write"].includes(mode) || process.argv.length !== 3) {
    throw new Error("usage: --check | --write");
  }
  const root = process.cwd();
  const result = await syncPostLaunchRefreshBindings({
    repositoryRoot: root,
    write: mode === "--write",
  });
  if (!result.ok) {
    throw new Error([
      `post-launch refresh bindings are out of sync (${result.drifts.length} mismatch(es)):`,
      ...formatDriftLines(result.drifts),
      "remediation: run `npm run sync:release-bindings`",
    ].join("\n"));
  }
  if (mode === "--write") {
    if (result.changed) {
      process.stdout.write(
        `Updated ${result.drifts.length} refresh binding(s) in ${POST_LAUNCH_GATE_PATH}:\n${formatDriftLines(result.drifts).join("\n")}\n`,
      );
    } else {
      process.stdout.write(`No refresh binding changes needed in ${POST_LAUNCH_GATE_PATH}.\n`);
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
