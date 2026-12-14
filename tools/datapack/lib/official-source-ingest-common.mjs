import {
  requireArg,
  requiredInteger,
  requiredNonNegativeInteger,
  requiredString,
} from "./datapack-value-validators.mjs";

export { requireArg, requiredInteger, requiredNonNegativeInteger, requiredString };

export function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith("--") || value === undefined) {
      throw new Error(`invalid argument: ${key ?? ""}`);
    }
    const normalizedKey = key.slice(2);
    if (Object.hasOwn(args, normalizedKey)) {
      throw new Error(`duplicate argument: --${normalizedKey}`);
    }
    args[normalizedKey] = value;
  }
  return args;
}

export function requiredStringArray(value, label) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${label} must be a non-empty array`);
  }
  return value.map((entry) => requiredString(entry, `${label}[]`));
}

export function optionalInteger(value, label) {
  if (value === undefined || value === null) {
    return 0;
  }
  return requiredInteger(value, label);
}

export function optionalString(value, label) {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value !== "string") {
    throw new Error(`${label} must be a string`);
  }
  return value;
}

export function optionalRows(value, label) {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error(`${label} must be an array`);
  }
  return value;
}

export function compactUnique(values) {
  return [...new Set(values)];
}

export function sourceKey(value) {
  return `${requiredString(value.sourceId, "sourceId")}:${requiredString(value.sourceStationCode, "sourceStationCode")}:${requiredString(value.lineId, "lineId")}`;
}

export function requiredKnownSource(value, allowedSourceIds, label) {
  const sourceId = requiredString(value, label);
  if (!allowedSourceIds.has(sourceId)) {
    throw new Error(`source is not enabled for ingest: ${sourceId}`);
  }
  return sourceId;
}

export function sourceDomainEnabled(selectedSources, sourceDomain) {
  return selectedSources.some((source) => source.coverageScope?.sourceDomains?.includes(sourceDomain));
}

export function sourceSupportsDomain(source, domain) {
  return source?.coverageScope?.sourceDomains?.includes(domain) === true;
}

export function coverageKey(regionId, operatorId, sourceDomain) {
  return `${regionId}:${operatorId}:${sourceDomain}`;
}

export function productionString(value, isProductionPack, label) {
  if (!isProductionPack) {
    return value;
  }
  return requiredString(value, label);
}

export function productionInteger(value, isProductionPack, label) {
  if (!isProductionPack) {
    return value;
  }
  return requiredInteger(value, label);
}

export function productionPercentageInteger(value, isProductionPack, label) {
  if (!isProductionPack) {
    return value;
  }
  const integer = requiredInteger(value, label);
  if (integer < 0 || integer > 100) {
    throw new Error(`${label} must be between 0 and 100`);
  }
  return integer;
}

export function productionEvidenceHash(value, isProductionPack, rowId, label) {
  if (!isProductionPack) {
    return value;
  }
  const hash = requiredString(value, label);
  if (!/^[0-9a-f]{64}$/.test(hash)) {
    throw new Error(`${label} must be lowercase sha256: ${rowId}`);
  }
  if (/^([0-9a-f])\1{63}$/.test(hash)) {
    throw new Error(`${label} is placeholder evidence: ${rowId}`);
  }
  return hash;
}
