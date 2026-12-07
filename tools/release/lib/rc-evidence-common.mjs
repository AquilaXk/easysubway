import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { codepointCompare } from "../../lib/codepoint-compare.mjs";

export class RcEvidenceFailureError extends Error {
  constructor(message) {
    super(message);
    this.name = "RcEvidenceFailureError";
  }
}

export function fail(message) {
  throw new RcEvidenceFailureError(message);
}

export function parseArgs(values) {
  const parsed = {};
  for (let index = 0; index < values.length; index += 1) {
    const raw = values[index];
    if (!raw.startsWith("--")) {
      fail(`Unexpected argument: ${raw}`);
    }
    const withoutPrefix = raw.slice(2);
    const equalsIndex = withoutPrefix.indexOf("=");
    const key = equalsIndex === -1 ? withoutPrefix : withoutPrefix.slice(0, equalsIndex);
    const value = equalsIndex === -1 ? values[++index] : withoutPrefix.slice(equalsIndex + 1);
    if (value === undefined || value.startsWith("--")) {
      fail(`Missing value for --${key}`);
    }
    if (parsed[key] === undefined) {
      parsed[key] = value;
    } else if (Array.isArray(parsed[key])) {
      parsed[key].push(value);
    } else {
      parsed[key] = [parsed[key], value];
    }
  }
  return parsed;
}

export function argFrom(args, camelName, kebabName) {
  return args[camelName] ?? args[kebabName];
}

export function booleanArgFrom(args, camelName, kebabName) {
  const value = argFrom(args, camelName, kebabName);
  if (value === undefined) return false;
  if (value !== "true" && value !== "false") {
    fail(`--${kebabName} must be true or false`);
  }
  return value === "true";
}

export function parsePairs(value) {
  const values = value === undefined ? [] : Array.isArray(value) ? value : [value];
  const pairs = {};
  for (const entry of values) {
    const separatorIndex = entry.indexOf("=");
    if (separatorIndex === -1) {
      fail(`Expected key=value pair: ${entry}`);
    }
    const key = entry.slice(0, separatorIndex);
    if (Object.hasOwn(pairs, key)) fail(`Duplicate key=value pair: ${key}`);
    pairs[key] = entry.slice(separatorIndex + 1);
  }
  return pairs;
}

export function outputDestination(filePath, label) {
  const parent = path.dirname(filePath);
  mkdirSync(parent, { recursive: true });
  const existing = lstatSync(filePath, { throwIfNoEntry: false });
  if (existing?.isSymbolicLink()) fail(`${label} must not be a symlink`);
  return { canonicalPath: path.join(realpathSync(parent), path.basename(filePath)), existing };
}

export function writeManifest(filePath, value, label) {
  outputDestination(filePath, label);
  const parent = path.dirname(filePath);
  let descriptor;
  let temporaryPath;
  // 휴리스틱 상한: 동일 PID 임시 파일 충돌 시 최대 100회 재시도 후 Fail-Closed 거부
  for (let attempt = 0; attempt < 100; attempt += 1) {
    temporaryPath = path.join(parent, `.${path.basename(filePath)}.tmp-${process.pid}-${attempt}`);
    try {
      descriptor = openSync(temporaryPath, "wx", 0o600);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  if (descriptor === undefined) fail(`${label} temporary file is unavailable`);
  try {
    writeFileSync(descriptor, `${JSON.stringify(value, null, 2)}\n`);
    closeSync(descriptor);
    descriptor = undefined;
    renameSync(temporaryPath, filePath);
  } catch (error) {
    if (descriptor !== undefined) {
      try {
        closeSync(descriptor);
      } catch {}
    }
    rmSync(temporaryPath, { force: true });
    throw error;
  }
}

export function readRequiredJson(filePath, label) {
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    fail(`${label} is unreadable or invalid JSON`);
  }
}

export function readJsonIfExists(filePath) {
  if (!filePath || !existsSync(filePath)) {
    return null;
  }
  return JSON.parse(readFileSync(filePath, "utf8"));
}

export function sha256FileIfExists(filePath, resolvePath) {
  if (!filePath) {
    return null;
  }
  const resolved = resolvePath(filePath);
  if (!existsSync(resolved)) {
    return null;
  }
  return createHash("sha256").update(readFileSync(resolved)).digest("hex");
}

export function readKeyValueFileIfExists(filePath, resolvePath) {
  if (!filePath) return {};
  const resolved = resolvePath(filePath);
  if (!existsSync(resolved)) return {};
  return Object.fromEntries(readFileSync(resolved, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const separatorIndex = line.indexOf("=");
      return separatorIndex === -1
        ? [line, ""]
        : [line.slice(0, separatorIndex), line.slice(separatorIndex + 1)];
    }));
}

export function isDigits(value) {
  return value.length > 0 && [...value].every((character) => character >= "0" && character <= "9");
}

export function normalizeEvidenceRoot(rootPath) {
  return rootPath.endsWith("/") ? rootPath : `${rootPath}/`;
}

export function addDays(isoDate, days) {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) {
    fail(`Invalid testedAt value: ${isoDate}`);
  }
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString();
}

export function sameRcIdentity(evidenceIdentity, currentIdentity) {
  if (!evidenceIdentity || typeof evidenceIdentity !== "object" || Array.isArray(evidenceIdentity)) return false;
  const expectedKeys = Object.keys(currentIdentity).sort(codepointCompare);
  const actualKeys = Object.keys(evidenceIdentity).sort(codepointCompare);
  return expectedKeys.length === actualKeys.length
    && expectedKeys.every((key, index) => key === actualKeys[index] && evidenceIdentity[key] === currentIdentity[key]);
}

export function requireResultSchema(result, gateId) {
  if (result?.schemaVersion !== 1) fail(`${gateId} requires result schemaVersion 1`);
}

export function requirePassingChecks(gateId, checks, requiredFields) {
  const suppliedFields = checks && typeof checks === "object" && !Array.isArray(checks)
    ? Object.keys(checks).sort(codepointCompare)
    : [];
  if (
    suppliedFields.join(",") !== [...requiredFields].sort(codepointCompare).join(",")
    || requiredFields.some((field) => checks[field] !== true)
  ) {
    fail(`${gateId} requires every canonical result check to pass`);
  }
  return Object.fromEntries(
    [...requiredFields].sort(codepointCompare).map((field) => [field, true]),
  );
}

export function normalizeEvidenceReferences(gateId, references) {
  if (!Array.isArray(references) || references.length === 0) {
    fail(`${gateId} requires machine-readable evidenceReferences`);
  }
  const artifactIds = new Set();
  return references.map((reference) => {
    if (
      !reference || typeof reference !== "object" || Array.isArray(reference)
      || Object.keys(reference).sort(codepointCompare).join(",") !== "artifactId,sha256"
      || typeof reference.artifactId !== "string" || reference.artifactId.trim().length === 0
      || artifactIds.has(reference.artifactId)
    ) {
      fail(`${gateId} has invalid or duplicate evidenceReferences`);
    }
    requireSha256(reference.sha256, `${gateId}.evidenceReferences.sha256`);
    artifactIds.add(reference.artifactId);
    return { artifactId: reference.artifactId, sha256: reference.sha256 };
  }).sort((left, right) => codepointCompare(left.artifactId, right.artifactId));
}

export function requirePositiveSafeInteger(value, name) {
  if (!Number.isSafeInteger(value) || value <= 0) fail(`${name} must be a positive safe integer`);
}

export function normalizeReleaseSequence(explicitValue, manifestValue) {
  const value = explicitValue ?? manifestValue ?? null;
  if (value === null) return null;
  const parsed = typeof value === "string" && /^(?:0|[1-9]\d*)$/.test(value)
    ? Number(value)
    : value;
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    fail(explicitValue === undefined
      ? "data pack manifest releaseSequence must be a non-negative safe integer"
      : "--release-sequence must be a non-negative safe integer");
  }
  return parsed;
}

export function requireNonNegativeFiniteNumber(value, name) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    fail(`${name} must be a non-negative finite number`);
  }
}

export function requirePositiveFiniteNumber(value, name) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    fail(`${name} must be a positive finite number`);
  }
}

export function requireSha256(value, name) {
  if (!/^[a-f0-9]{64}$/.test(value ?? "")) fail(`${name} must be a SHA-256 digest`);
}
