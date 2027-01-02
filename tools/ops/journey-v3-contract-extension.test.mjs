import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  JOURNEY_V3_COMPATIBILITY_CONTRACT,
  classifyContractDelta,
  validateJourneyCompatibilityContract,
} from "../ci/journey-n-minus-1-compatibility.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const OPENAPI_PATH = path.join(REPO_ROOT, "contracts/api/journey-v3.openapi.yaml");
const MIRROR_MANIFEST_PATH = path.join(REPO_ROOT, "contracts/api/component-mirror-manifest.json");

const EXPECTED_WARNING_TIERS = ["normal", "tight", "critical", "uncertain"];
const EXPECTED_SCHEDULE_BASES = ["regular_only", "holiday_verified", "special_override"];

function extractSchemaBlock(yamlText, schemaName) {
  const lines = yamlText.split("\n");
  const startHeader = `    ${schemaName}:`;
  const startIndex = lines.findIndex((line) => line === startHeader);
  assert.notEqual(startIndex, -1, `missing schema ${schemaName} in journey-v3.openapi.yaml`);
  let endIndex = lines.length;
  for (let i = startIndex + 1; i < lines.length; i += 1) {
    if (/^    [A-Z][A-Za-z0-9]+:$/.test(lines[i]) || /^  [a-zA-Z]/.test(lines[i])) {
      endIndex = i;
      break;
    }
  }
  return lines.slice(startIndex, endIndex).join("\n");
}

function parseInlineEnum(block, fieldPattern = /^\s+enum:\s*\[([^\]]+)\]/m) {
  const match = fieldPattern.exec(block);
  assert.ok(match, `missing inline enum in block:\n${block}`);
  return match[1].split(",").map((item) => item.trim().replace(/^"|"$/g, ""));
}

function validateLastConnectionSummaryPayload(payload) {
  const required = [
    "kind",
    "latestFeasibleDeparture",
    "lastConnectionJourneyId",
    "saferAlternativeJourneyIds",
    "recommendedJourneyIds",
  ];
  const allowed = new Set([...required, "warningTier", "scheduleBasis"]);
  for (const key of required) {
    if (!(key in payload)) return { ok: false, reason: `missing required ${key}` };
  }
  for (const key of Object.keys(payload)) {
    if (!allowed.has(key)) return { ok: false, reason: `unexpected field ${key}` };
  }
  if (payload.kind !== "LAST_CONNECTION") return { ok: false, reason: "invalid kind" };
  if (payload.warningTier !== undefined && !EXPECTED_WARNING_TIERS.includes(payload.warningTier)) {
    return { ok: false, reason: `invalid warningTier ${String(payload.warningTier)}` };
  }
  if (payload.scheduleBasis !== undefined && !EXPECTED_SCHEDULE_BASES.includes(payload.scheduleBasis)) {
    return { ok: false, reason: `invalid scheduleBasis ${String(payload.scheduleBasis)}` };
  }
  return { ok: true };
}

test("journey-v3.openapi.yaml은 JourneyWarningTier와 JourneyScheduleBasis enum을 정확히 선언한다", () => {
  const yamlText = readFileSync(OPENAPI_PATH, "utf8");
  assert.equal(yamlText.endsWith("\n"), true, "OpenAPI YAML must end with LF");
  assert.equal(/\r/.test(yamlText), false, "OpenAPI YAML must use LF line endings only");
  assert.equal(/[ \t]+$/m.test(yamlText), false, "OpenAPI YAML must have no trailing whitespace");

  const warningTierBlock = extractSchemaBlock(yamlText, "JourneyWarningTier");
  assert.deepEqual(parseInlineEnum(warningTierBlock), EXPECTED_WARNING_TIERS);

  const scheduleBasisBlock = extractSchemaBlock(yamlText, "JourneyScheduleBasis");
  assert.deepEqual(parseInlineEnum(scheduleBasisBlock), EXPECTED_SCHEDULE_BASES);
});

test("JourneyLastConnectionProfileSummary와 JourneyProfileServiceDayIdentity는 기존 필수 필드를 유지하고 warningTier·scheduleBasis를 선택 필드로 추가한다", () => {
  const yamlText = readFileSync(OPENAPI_PATH, "utf8");

  const summaryBlock = extractSchemaBlock(yamlText, "JourneyLastConnectionProfileSummary");
  assert.match(
    summaryBlock,
    /required:\s*\[kind,\s*latestFeasibleDeparture,\s*lastConnectionJourneyId,\s*saferAlternativeJourneyIds,\s*recommendedJourneyIds\]/,
    "existing required array on JourneyLastConnectionProfileSummary must remain unchanged",
  );
  assert.match(summaryBlock, /\n        warningTier:\n          \$ref: "#\/components\/schemas\/JourneyWarningTier"/);
  assert.match(summaryBlock, /\n        scheduleBasis:\n          \$ref: "#\/components\/schemas\/JourneyScheduleBasis"/);

  const serviceDayBlock = extractSchemaBlock(yamlText, "JourneyProfileServiceDayIdentity");
  assert.match(
    serviceDayBlock,
    /required:\s*\[serviceDate,\s*serviceTimezone,\s*serviceDayCutoff\]/,
    "existing required array on JourneyProfileServiceDayIdentity must remain unchanged",
  );
  assert.match(serviceDayBlock, /\n        scheduleBasis:\n          \$ref: "#\/components\/schemas\/JourneyScheduleBasis"/);
});

test("warningTier·scheduleBasis 추가는 N-1 호환성 모델에서 ADDITIVE로 분류되고 구·신 페이로드 모두 하위호환 검증을 통과한다", () => {
  const baseFields = [
    { name: "kind", type: "string", required: true, enumValues: ["LAST_CONNECTION"] },
    { name: "latestFeasibleDeparture", type: "string", required: true },
    { name: "lastConnectionJourneyId", type: "string", required: true },
    { name: "saferAlternativeJourneyIds", type: "array", required: true },
    { name: "recommendedJourneyIds", type: "array", required: true },
  ];
  const delta = classifyContractDelta(
    { version: "v3", sha256: "a".repeat(64), responseFields: baseFields },
    {
      version: "v3.1",
      sha256: "b".repeat(64),
      responseFields: [
        ...baseFields,
        { name: "warningTier", type: "string", required: false, enumValues: EXPECTED_WARNING_TIERS },
        { name: "scheduleBasis", type: "string", required: false, enumValues: EXPECTED_SCHEDULE_BASES },
      ],
    },
  );
  assert.equal(delta.classification, "ADDITIVE");
  assert.equal(delta.requiredRolloutStep, "PRODUCER_FIRST_FOR_ADDITIVE");
  assert.deepEqual(delta.reasons, ["OPTIONAL_RESPONSE_FIELD_ADDED"]);

  const legacyPayload = {
    kind: "LAST_CONNECTION",
    latestFeasibleDeparture: "2027-01-02T23:50:00+09:00",
    lastConnectionJourneyId: "j-last",
    saferAlternativeJourneyIds: ["j-safe"],
    recommendedJourneyIds: ["j-last"],
  };
  assert.equal(validateLastConnectionSummaryPayload(legacyPayload).ok, true);

  for (const warningTier of EXPECTED_WARNING_TIERS) {
    for (const scheduleBasis of EXPECTED_SCHEDULE_BASES) {
      assert.equal(
        validateLastConnectionSummaryPayload({ ...legacyPayload, warningTier, scheduleBasis }).ok,
        true,
      );
    }
  }
  assert.equal(
    validateLastConnectionSummaryPayload({ ...legacyPayload, warningTier: "urgent" }).ok,
    false,
  );
  assert.equal(
    validateLastConnectionSummaryPayload({ ...legacyPayload, scheduleBasis: "estimated" }).ok,
    false,
  );
});

test("journey-v3.openapi.yaml SHA-256은 N-1 호환성 계약과 component-mirror-manifest에 정확히 동기화된다", () => {
  const actualSha = createHash("sha256").update(readFileSync(OPENAPI_PATH)).digest("hex");
  const validation = validateJourneyCompatibilityContract(JOURNEY_V3_COMPATIBILITY_CONTRACT, {
    repoRoot: REPO_ROOT,
  });
  assert.equal(validation.valid, true);
  assert.equal(JOURNEY_V3_COMPATIBILITY_CONTRACT.canonicalDigests["contracts/api/journey-v3.openapi.yaml"], actualSha);

  const mirrorManifest = JSON.parse(readFileSync(MIRROR_MANIFEST_PATH, "utf8"));
  const entry = mirrorManifest.mirrors.find((item) => item.hubPath === "contracts/api/journey-v3.openapi.yaml");
  assert.ok(entry, "missing journey-v3.openapi.yaml entry in component-mirror-manifest.json");
  assert.equal(entry.sha256, actualSha);
});
