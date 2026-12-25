import { createHash } from "node:crypto";

export const OBJECT_PATHS = Object.freeze([
  "compatibility.json",
  "manifest.json",
  "manifest.signing-input.json",
  "payload/accessibility.sqlite.zst",
  "payload/fare.sqlite.zst",
  "payload/timetable.sqlite.zst",
  "payload/topology.sqlite.zst",
  "provenance.json",
]);
const PRODUCER_GIT_SHA = "2b1390c1c764fde10b9da8ca8015a9252e5342fb";
const SCHEMA_IDENTITIES = Object.freeze([
  {
    role: "consumer-handoff",
    path: "contracts/datapack/server-route-bundle-consumer-handoff.schema.json",
    gitBlob: "b88c86f353310cd119ebb3fb0d76a4cc27251cb7",
    rawSha256: "9a6e691a8e029c21075a93f7da2b409ae5a0cde2d7bb8e02ff9c393157657d36",
  },
  {
    role: "publication-receipt",
    path: "contracts/datapack/server-route-bundle-publication-receipt.schema.json",
    gitBlob: "615e6f4f4a8510a384b540656d45ecd41db071f4",
    rawSha256: "1be844212fa48ea3b33d71c3ac4271a9d1bbde990fe4c910a361a0074a2b2967",
  },
  {
    role: "component-manifest",
    path: "contracts/datapack/artifact-component-manifest.schema.json",
    gitBlob: "7ff2141895446876aeeaccd85d3bd7b2634f9c42",
    rawSha256: "64995e377b45aa86ff7dbd9635dd8248315bc74134040da6ff42ae82ed05c20b",
  },
]);
const CONSUMED_POINTERS = Object.freeze([
  "/publicationReceipt/repository/gitSha",
  "/publicationReceipt/candidate",
  "/publicationReceipt/locator",
  "/publicationReceipt/objects",
  "/release",
  "/platformRelease/serverRouteBundleDigest",
  "/handoffSha256",
]);
const REJECT_CONDITIONS = Object.freeze([
  "MISSING_OR_UNKNOWN_FIELD",
  "DUPLICATE_OR_REORDERED_OBJECT",
  "OBJECT_KEY_OR_PREFIX_MISMATCH",
  "EMPTY_PARTIAL_OR_OVERSIZED_OBJECT",
  "SIZE_OR_SHA256_MISMATCH",
  "TRANSPORT_INTERRUPTED",
  "CHANGED_SECOND_READ",
  "PATH_TRAVERSAL",
  "SYMLINK_OUTPUT",
]);
const FAILURE_CODES = Object.freeze([
  "HANDOFF_SHAPE_INVALID",
  "PRODUCER_IDENTITY_MISMATCH",
  "INVENTORY_INVALID",
  "LOCATOR_POLICY_VIOLATION",
  "OBJECT_IDENTITY_MISMATCH",
  "OBJECT_READ_UNSTABLE",
  "OUTPUT_POLICY_VIOLATION",
  "RETENTION_TARGET_PROTECTED",
  "CURRENT_OBJECT_UNAVAILABLE",
]);
const SHA256 = /^[a-f0-9]{64}$/;
const SHA256_REFERENCE = /^sha256:[a-f0-9]{64}$/;
const GIT_SHA = /^[a-f0-9]{40}$/;
const KST_INSTANT =
  /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}\+09:00$/;
const PUBLIC_BASE_URL =
  /^https:\/\/(?:objectstorage\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.oraclecloud\.com\/n\/[A-Za-z0-9_~-](?:[A-Za-z0-9._~-]*[A-Za-z0-9_~-])?\/b\/[A-Za-z0-9_~-](?:[A-Za-z0-9._~-]*[A-Za-z0-9_~-])?\/o|datapack\.aquilaxk\.site)$/;
const OBJECT_PREFIX = /^server-route-bundles\/v1\/[a-f0-9]{64}\/$/;
const SIGNATURE_VALUE = /^[A-Za-z0-9_-]+$/;
const ERROR_MESSAGES = Object.freeze({
  HANDOFF_SHAPE_INVALID: "handoff validation failed",
  PRODUCER_IDENTITY_MISMATCH: "producer identity validation failed",
  INVENTORY_INVALID: "object inventory validation failed",
  LOCATOR_POLICY_VIOLATION: "object locator policy rejected the response",
  OBJECT_IDENTITY_MISMATCH: "object identity validation failed",
  OBJECT_READ_UNSTABLE: "object changed during local verification",
  OUTPUT_POLICY_VIOLATION: "output policy validation failed",
  CURRENT_OBJECT_UNAVAILABLE: "current object acquisition failed",
  DESCRIPTOR_SHAPE_INVALID: "publication descriptor validation failed",
  DESCRIPTOR_PRODUCER_IDENTITY_MISMATCH: "descriptor producer identity validation failed",
  DESCRIPTOR_IDENTITY_MISMATCH: "descriptor publication identity validation failed",
});

export class AcquisitionError extends Error {
  constructor(code, exitCode = 1) {
    super(ERROR_MESSAGES[code] ?? "bundle acquisition failed");
    this.name = "AcquisitionError";
    this.code = code;
    this.exitCode = exitCode;
  }
}

export function failure(code, exitCode = 1) {
  return new AcquisitionError(code, exitCode);
}

export function inspectServerRouteBundlePublicationDescriptor(rawBytes) {
  const descriptor = parseJson(rawBytes, "DESCRIPTOR_SHAPE_INVALID");
  if (
    !isExactObject(descriptor, [
      "schemaVersion",
      "artifactKind",
      "producer",
      "manifest",
      "sourceSnapshotSetHash",
      "publicationReceipt",
      "release",
      "descriptorSha256",
    ]) ||
    descriptor.schemaVersion !== 2 ||
    descriptor.artifactKind !== "server-route-bundle-publication-descriptor" ||
    !isExactObject(descriptor.producer, ["repository", "gitSha"]) ||
    descriptor.producer.repository !== "AquilaXk/easysubway" ||
    !matchesString(descriptor.producer.gitSha, GIT_SHA) ||
    !isSha256(descriptor.sourceSnapshotSetHash) ||
    !isSha256(descriptor.descriptorSha256) ||
    canonicalJson(descriptor) !== rawBytes.toString("utf8")
  ) throw failure("DESCRIPTOR_SHAPE_INVALID", 2);

  const payload = { ...descriptor };
  delete payload.descriptorSha256;
  if (sha256(Buffer.from(canonicalJson(payload))) !== descriptor.descriptorSha256) {
    throw failure("DESCRIPTOR_SHAPE_INVALID", 2);
  }

  let facts;
  try {
    facts = validatePublicationFacts(
      descriptor,
      descriptor.producer.gitSha,
      "PRODUCER_IDENTITY_MISMATCH",
      "AquilaXk/easysubway",
    );
  } catch (error) {
    if (!(error instanceof AcquisitionError)) throw error;
    if (error.code === "PRODUCER_IDENTITY_MISMATCH") {
      throw failure("DESCRIPTOR_PRODUCER_IDENTITY_MISMATCH", error.exitCode);
    }
    if (["HANDOFF_SHAPE_INVALID", "INVENTORY_INVALID", "LOCATOR_POLICY_VIOLATION"]
      .includes(error.code)) {
      throw failure("DESCRIPTOR_SHAPE_INVALID", error.exitCode);
    }
    throw failure("DESCRIPTOR_IDENTITY_MISMATCH", error.exitCode);
  }

  return {
    descriptorSha256: descriptor.descriptorSha256,
    producerGitSha: descriptor.producer.gitSha,
    serverRouteBundleDigest: `sha256:${facts.manifestSha256}`,
  };
}

export function buildObjectUrl(publicBaseUrl, objectKey) {
  if (
    typeof publicBaseUrl !== "string" ||
    !PUBLIC_BASE_URL.test(publicBaseUrl) ||
    typeof objectKey !== "string" ||
    objectKey.length === 0 ||
    objectKey.startsWith("/") ||
    objectKey.includes("\\") ||
    objectKey.split("/").some((part) => part === "" || part === "." || part === "..")
  ) {
    throw failure("LOCATOR_POLICY_VIOLATION");
  }
  return `${publicBaseUrl}/${objectKey}`;
}

export function formatAcquisitionSuccess(result) {
  if (
    result === null ||
    typeof result !== "object" ||
    !isSha256(result.handoffSha256) ||
    !isSha256Reference(result.serverRouteBundleDigest)
  ) throw failure("HANDOFF_SHAPE_INVALID", 2);
  return `ACQUIRED ${result.handoffSha256} ${result.serverRouteBundleDigest}\n`;
}

export function validateContract(contract) {
  if (
    !isExactObject(contract, [
      "schemaVersion",
      "artifactKind",
      "issueRef",
      "producer",
      "consumedJsonPointers",
      "acquisition",
      "candidateOutput",
      "retention",
      "failure",
    ]) ||
    contract.schemaVersion !== 1 ||
    contract.artifactKind !== "server-route-bundle-object-acquisition-contract-v1" ||
    contract.issueRef !== "AquilaXk/easysubway-platform#60" ||
    !isExactObject(contract.producer, ["repository", "gitSha", "schemas"]) ||
    contract.producer.repository !== "AquilaXk/easysubway" ||
    contract.producer.gitSha !== PRODUCER_GIT_SHA ||
    canonicalJson(contract.producer.schemas) !== canonicalJson(SCHEMA_IDENTITIES) ||
    !sameArray(contract.consumedJsonPointers, CONSUMED_POINTERS) ||
    !isExactObject(contract.acquisition, [
      "inventoryPointer",
      "objectCount",
      "objectIdentityFields",
      "transport",
      "rejectConditions",
    ]) ||
    contract.acquisition.inventoryPointer !== "/publicationReceipt/objects" ||
    contract.acquisition.objectCount !== 8 ||
    !sameArray(contract.acquisition.objectIdentityFields, [
      "objectKey",
      "sizeBytes",
      "sha256",
    ]) ||
    !isExactObject(contract.acquisition.transport, [
      "scheme",
      "redirectsAllowed",
      "locatorPointer",
      "objectPrefixPolicy",
    ]) ||
    contract.acquisition.transport.scheme !== "HTTPS" ||
    contract.acquisition.transport.redirectsAllowed !== false ||
    contract.acquisition.transport.locatorPointer !== "/publicationReceipt/locator" ||
    contract.acquisition.transport.objectPrefixPolicy !== "EXACT_RECEIPT_PREFIX_AND_KEY" ||
    !sameArray(contract.acquisition.rejectConditions, REJECT_CONDITIONS) ||
    !isExactObject(contract.candidateOutput, [
      "ownership",
      "overwriteAllowed",
      "visibility",
      "partialOutputOnFailure",
    ]) ||
    contract.candidateOutput.ownership !== "TASK_OWNED" ||
    contract.candidateOutput.overwriteAllowed !== false ||
    contract.candidateOutput.visibility !==
      "AFTER_ALL_OBJECTS_AND_HANDOFF_IDENTITIES_VALIDATE" ||
    contract.candidateOutput.partialOutputOnFailure !== 0 ||
    !isExactObject(contract.retention, [
      "protectedTargets",
      "currentObjectUnavailableAction",
      "forbiddenAlternateSources",
      "alternateSelectionCount",
    ]) ||
    !sameArray(contract.retention.protectedTargets, [
      "ACTIVE",
      "EXPLICIT_VALIDATED_ROLLBACK",
    ]) ||
    contract.retention.currentObjectUnavailableAction !== "TYPED_NONZERO_FAILURE" ||
    !sameArray(contract.retention.forbiddenAlternateSources, [
      "OLDER_OBJECT",
      "LOCAL_CACHE",
      "HUB_SOURCE",
      "PREVIOUS_ARTIFACT",
    ]) ||
    contract.retention.alternateSelectionCount !== 0 ||
    !isExactObject(contract.failure, [
      "result",
      "codes",
      "stateMutationOnFailure",
      "alternateInvocationCount",
    ]) ||
    contract.failure.result !== "TYPED_NONZERO" ||
    !sameArray(contract.failure.codes, FAILURE_CODES) ||
    contract.failure.alternateInvocationCount !== 0 ||
    !isExactObject(contract.failure.stateMutationOnFailure, [
      "candidate",
      "active",
      "traffic",
    ]) ||
    Object.values(contract.failure.stateMutationOnFailure).some((value) => value !== 0)
  ) {
    throw failure("OUTPUT_POLICY_VIOLATION", 2);
  }
}

export function validateHandoff(handoff, rawBytes, contract) {
  if (!isExactObject(handoff, [
    "schemaVersion",
    "artifactKind",
    "manifest",
    "sourceSnapshotSetHash",
    "publicationReceipt",
    "release",
    "backendAdmission",
    "platformRelease",
    "handoffSha256",
  ])) throw failure("HANDOFF_SHAPE_INVALID", 2);
  if (
    handoff.schemaVersion !== 1 ||
    handoff.artifactKind !== "server-route-bundle-consumer-handoff" ||
    !isSha256(handoff.sourceSnapshotSetHash) ||
    !isSha256(handoff.handoffSha256) ||
    canonicalJson(handoff) !== rawBytes.toString("utf8")
  ) throw failure("HANDOFF_SHAPE_INVALID", 2);

  const handoffPayload = { ...handoff };
  delete handoffPayload.handoffSha256;
  if (sha256(Buffer.from(canonicalJson(handoffPayload))) !== handoff.handoffSha256) {
    throw failure("HANDOFF_SHAPE_INVALID", 2);
  }

  validateAdmission(handoff.backendAdmission);
  if (
    !isExactObject(handoff.platformRelease, ["serverRouteBundleDigest"]) ||
    !isSha256Reference(handoff.platformRelease.serverRouteBundleDigest)
  ) throw failure("HANDOFF_SHAPE_INVALID", 2);

  const facts = validatePublicationFacts(
    handoff,
    contract.producer.gitSha,
    "PRODUCER_IDENTITY_MISMATCH",
    contract.producer.repository,
  );

  if (
    handoff.backendAdmission.immutablePublicationReceiptIdentity !==
      `sha256:${facts.receiptRawSha256}`
  ) throw failure("HANDOFF_SHAPE_INVALID", 2);
  if (
    handoff.backendAdmission.manifestSha256 !== facts.manifestSha256 ||
    handoff.platformRelease.serverRouteBundleDigest !== `sha256:${facts.manifestSha256}` ||
    handoff.backendAdmission.finalEvidenceReference !==
      `sha256:${handoff.release.finalRawSha256}` ||
    handoff.backendAdmission.promotionEvidenceReference !==
      `sha256:${handoff.release.promotionEvidenceSha256}`
  ) throw failure("OBJECT_IDENTITY_MISMATCH");
}

function validatePublicationFacts(
  value,
  expectedProducerGitSha,
  producerFailureCode,
  expectedProducerRepository,
) {
  validateManifest(value.manifest);
  validateReceipt(value.publicationReceipt, expectedProducerRepository);
  validateRelease(value.release);
  const receipt = value.publicationReceipt;
  if (
    receipt.repository.name !== expectedProducerRepository ||
    receipt.repository.gitSha !== expectedProducerGitSha
  ) throw failure(producerFailureCode);

  validateInventory(receipt);
  const receiptPayload = { ...receipt };
  delete receiptPayload.receiptSha256;
  const receiptRawSha256 = sha256(Buffer.from(canonicalJson(receipt)));
  if (
    sha256(Buffer.from(canonicalJson(receiptPayload))) !== receipt.receiptSha256 ||
    value.release.publicationReceiptSha256 !== receipt.receiptSha256 ||
    value.release.publicationReceiptRawSha256 !== receiptRawSha256
  ) throw failure("HANDOFF_SHAPE_INVALID", 2);

  const manifestBytes = Buffer.from(canonicalJson(value.manifest));
  const manifestSha256 = sha256(manifestBytes);
  const candidate = receipt.candidate;
  const manifest = value.manifest;
  const components = candidate.componentDigests;
  const objectByPath = new Map(receipt.objects.map((entry) => [entry.path, entry]));
  const payloadInventory = ["accessibility", "fare", "timetable", "topology"]
    .map((component) => {
      const entry = objectByPath.get(`payload/${component}.sqlite.zst`);
      return {
        path: entry.path,
        sizeBytes: entry.sizeBytes,
        sha256: entry.sha256,
      };
    })
    .sort((left, right) => compareCodePoint(left.path, right.path));
  const componentInventorySha256 = sha256(
    Buffer.from(canonicalJson(payloadInventory)),
  );
  if (
    value.sourceSnapshotSetHash !== candidate.sourceSnapshotSetHash ||
    manifest.bundleId !== candidate.bundleId ||
    manifest.releaseSequence !== candidate.releaseSequence ||
    manifest.stationSetSha256 !== candidate.stationSetSha256 ||
    manifest.activeFrom !== candidate.activeFrom ||
    manifest.freshUntil !== candidate.freshUntil ||
    manifest.keyId !== candidate.keyId ||
    manifest.payloadSha256 !== candidate.payloadRootSha256 ||
    manifest.payloadSha256 !== candidate.componentInventorySha256 ||
    manifest.payloadSha256 !== componentInventorySha256 ||
    manifest.accessibilitySha256 !== components.accessibility ||
    manifest.fareSha256 !== components.fare ||
    manifest.timetableSha256 !== components.timetable ||
    manifest.topologySha256 !== components.topology ||
    candidate.signedManifestRawSha256 !== manifestSha256 ||
    objectByPath.get("manifest.json").sha256 !== manifestSha256 ||
    objectByPath.get("manifest.json").sizeBytes !== manifestBytes.length ||
    objectByPath.get("manifest.signing-input.json").sha256 !== candidate.signingInputSha256 ||
    objectByPath.get("payload/accessibility.sqlite.zst").sha256 !== components.accessibility ||
    objectByPath.get("payload/fare.sqlite.zst").sha256 !== components.fare ||
    objectByPath.get("payload/timetable.sqlite.zst").sha256 !== components.timetable ||
    objectByPath.get("payload/topology.sqlite.zst").sha256 !== components.topology ||
    objectByPath.get("provenance.json").sha256 !== manifest.provenanceSha256 ||
    objectByPath.get("compatibility.json").sha256 !== manifest.compatibilitySha256
  ) throw failure("OBJECT_IDENTITY_MISMATCH");
  return { manifestSha256, receiptRawSha256 };
}

function validateManifest(value) {
  const keys = [
    "manifestVersion", "artifactKind", "bundleId", "releaseSequence",
    "stationSetSha256", "payloadSha256", "topologySha256", "timetableSha256",
    "accessibilitySha256", "fareSha256", "provenanceSha256",
    "compatibilitySha256", "serviceTimezone", "activeFrom", "freshUntil",
    "schemaCompatibility", "keyId", "signature",
  ];
  if (
    !isExactObject(value, keys) ||
    value.manifestVersion !== 1 ||
    value.artifactKind !== "server-route-bundle" ||
    !isRawString(value.bundleId) ||
    !isSafeInteger(value.releaseSequence) ||
    !["stationSetSha256", "payloadSha256", "topologySha256", "timetableSha256",
      "accessibilitySha256", "fareSha256", "provenanceSha256",
      "compatibilitySha256"].every((key) => isSha256(value[key])) ||
    value.serviceTimezone !== "Asia/Seoul" ||
    !isKstInstant(value.activeFrom) ||
    !isKstInstant(value.freshUntil) ||
    !isExactObject(value.schemaCompatibility, ["backendMin", "backendMax"]) ||
    value.schemaCompatibility.backendMin !== 3 ||
    value.schemaCompatibility.backendMax !== 3 ||
    !isRawString(value.keyId) ||
    !isExactObject(value.signature, ["algorithm", "value"]) ||
    value.signature.algorithm !== "rsa-sha256-server-route-bundle-v1" ||
    !matchesString(value.signature.value, SIGNATURE_VALUE)
  ) throw failure("HANDOFF_SHAPE_INVALID", 2);
}

function validateReceipt(value, expectedProducerRepository) {
  if (
    !isExactObject(value, [
      "schemaVersion", "artifactKind", "repository", "candidate", "locator",
      "objects", "receiptSha256",
    ]) ||
    value.schemaVersion !== 1 ||
    value.artifactKind !== "server-route-bundle-publication-receipt" ||
    !isExactObject(value.repository, ["name", "gitSha"]) ||
    value.repository.name !== expectedProducerRepository ||
    !matchesString(value.repository.gitSha, GIT_SHA) ||
    !isSha256(value.receiptSha256) ||
    !isExactObject(value.locator, ["publicBaseUrl", "objectPrefix"])
  ) throw failure("HANDOFF_SHAPE_INVALID", 2);
  if (
    !matchesString(value.locator.publicBaseUrl, PUBLIC_BASE_URL) ||
    !matchesString(value.locator.objectPrefix, OBJECT_PREFIX)
  ) throw failure("LOCATOR_POLICY_VIOLATION", 2);
  validateCandidate(value.candidate);
}

function validateCandidate(value) {
  const digestKeys = ["accessibility", "fare", "timetable", "topology"];
  const shaKeys = [
    "stationSetSha256", "sourceSnapshotSetHash", "signingInputSha256",
    "signedManifestRawSha256", "payloadRootSha256", "componentInventorySha256",
    "prePublicationFinalSha256",
  ];
  if (
    !isExactObject(value, [
      "bundleId", "releaseSequence", ...shaKeys.slice(0, 6), "componentDigests",
      "activeFrom", "freshUntil", "keyId", "prePublicationFinalSha256",
    ]) ||
    !isRawString(value.bundleId) ||
    !isSafeInteger(value.releaseSequence) ||
    !shaKeys.every((key) => isSha256(value[key])) ||
    !isExactObject(value.componentDigests, digestKeys) ||
    !digestKeys.every((key) => isSha256(value.componentDigests[key])) ||
    !isKstInstant(value.activeFrom) ||
    !isKstInstant(value.freshUntil) ||
    !isRawString(value.keyId)
  ) throw failure("HANDOFF_SHAPE_INVALID", 2);
}

function validateRelease(value) {
  const shaKeys = [
    "finalSha256", "finalRawSha256", "publicationReceiptSha256",
    "publicationReceiptRawSha256", "promotionEvidenceSha256",
  ];
  if (
    !isExactObject(value, ["result", ...shaKeys]) ||
    value.result !== "GO" ||
    !shaKeys.every((key) => isSha256(value[key]))
  ) throw failure("HANDOFF_SHAPE_INVALID", 2);
}

function validateAdmission(value) {
  if (
    !isExactObject(value, [
      "manifestSha256", "finalEvidenceReference", "promotionEvidenceReference",
      "immutablePublicationReceiptIdentity",
    ]) ||
    !isSha256(value.manifestSha256) ||
    !["finalEvidenceReference", "promotionEvidenceReference",
      "immutablePublicationReceiptIdentity"].every((key) =>
      isSha256Reference(value[key]))
  ) throw failure("HANDOFF_SHAPE_INVALID", 2);
}

function validateInventory(receipt) {
  if (!Array.isArray(receipt.objects) || receipt.objects.length !== OBJECT_PATHS.length) {
    throw failure("INVENTORY_INVALID", 2);
  }
  for (let index = 0; index < OBJECT_PATHS.length; index += 1) {
    const entry = receipt.objects[index];
    const expectedPath = OBJECT_PATHS[index];
    if (
      !isExactObject(entry, ["path", "objectKey", "sizeBytes", "sha256"]) ||
      entry.path !== expectedPath ||
      entry.objectKey !== `${receipt.locator.objectPrefix}${expectedPath}` ||
      !isSafeInteger(entry.sizeBytes) ||
      !isSha256(entry.sha256)
    ) throw failure("INVENTORY_INVALID", 2);
  }
}

export function parseJson(bytes, code) {
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return parseJsonWithoutDuplicateKeys(text);
  } catch {
    throw failure(code, 2);
  }
}

function parseJsonWithoutDuplicateKeys(text) {
  let index = 0;
  const whitespace = () => {
    while (index < text.length && /[\t\n\r ]/.test(text[index])) index += 1;
  };
  const parseValue = () => {
    whitespace();
    if (text[index] === "{") return parseObject();
    if (text[index] === "[") return parseArray();
    if (text[index] === '"') return parseString();
    for (const literal of ["true", "false", "null"]) {
      if (text.startsWith(literal, index)) {
        index += literal.length;
        return JSON.parse(literal);
      }
    }
    return parseNumber();
  };
  const parseNumber = () => {
    const start = index;
    if (text[index] === "-") index += 1;
    if (text[index] === "0") {
      index += 1;
    } else {
      requireDigit(/[1-9]/);
      while (/\d/.test(text[index])) index += 1;
    }
    if (text[index] === ".") {
      index += 1;
      requireDigit(/\d/);
      while (/\d/.test(text[index])) index += 1;
    }
    if (text[index] === "e" || text[index] === "E") {
      index += 1;
      if (text[index] === "+" || text[index] === "-") index += 1;
      requireDigit(/\d/);
      while (/\d/.test(text[index])) index += 1;
    }
    return JSON.parse(text.slice(start, index));
  };
  const requireDigit = (pattern) => {
    if (!pattern.test(text[index])) throw new SyntaxError("invalid JSON number");
    index += 1;
  };
  const parseString = () => {
    const start = index;
    index += 1;
    while (index < text.length) {
      if (text[index] === "\\") {
        index += 2;
        continue;
      }
      if (text[index] === '"') {
        index += 1;
        return JSON.parse(text.slice(start, index));
      }
      if (text.codePointAt(index) < 0x20) throw new SyntaxError("invalid JSON string");
      index += 1;
    }
    throw new SyntaxError("unterminated JSON string");
  };
  const parseObject = () => {
    const result = {};
    const keys = new Set();
    index += 1;
    whitespace();
    if (text[index] === "}") {
      index += 1;
      return result;
    }
    while (true) {
      whitespace();
      if (text[index] !== '"') throw new SyntaxError("invalid JSON object");
      const key = parseString();
      if (keys.has(key)) throw new SyntaxError("duplicate JSON key");
      keys.add(key);
      whitespace();
      if (text[index] !== ":") throw new SyntaxError("invalid JSON object");
      index += 1;
      result[key] = parseValue();
      whitespace();
      if (text[index] === "}") {
        index += 1;
        return result;
      }
      if (text[index] !== ",") throw new SyntaxError("invalid JSON object");
      index += 1;
    }
  };
  const parseArray = () => {
    const result = [];
    index += 1;
    whitespace();
    if (text[index] === "]") {
      index += 1;
      return result;
    }
    while (true) {
      result.push(parseValue());
      whitespace();
      if (text[index] === "]") {
        index += 1;
        return result;
      }
      if (text[index] !== ",") throw new SyntaxError("invalid JSON array");
      index += 1;
    }
  };
  const value = parseValue();
  whitespace();
  if (index !== text.length) throw new SyntaxError("trailing JSON data");
  return value;
}

function canonicalJson(value) {
  if (value === null) return "null";
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  return `{${Object.keys(value)
    .sort(compareCodePoint)
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
    .join(",")}}`;
}

function isExactObject(value, expectedKeys) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const actualKeys = Object.keys(value);
  return actualKeys.length === expectedKeys.length &&
    expectedKeys.every((key) => Object.hasOwn(value, key));
}

export function sameArray(left, right) {
  return Array.isArray(left) &&
    Array.isArray(right) &&
    left.length === right.length &&
    left.every((value, index) => value === right[index]);
}

function isRawString(value) {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

function isSafeInteger(value) {
  return Number.isSafeInteger(value) && value >= 1;
}

function matchesString(value, pattern) {
  return typeof value === "string" && pattern.test(value);
}

function isSha256(value) {
  return matchesString(value, SHA256);
}

function isSha256Reference(value) {
  return matchesString(value, SHA256_REFERENCE);
}

export function compareCodePoint(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function isKstInstant(value) {
  if (typeof value !== "string") return false;
  const match = KST_INSTANT.exec(value);
  if (match === null) return false;
  const year = Number(match.groups.year);
  const month = Number(match.groups.month);
  const day = Number(match.groups.day);
  if (month < 1 || month > 12 || day < 1) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= days[month - 1];
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
