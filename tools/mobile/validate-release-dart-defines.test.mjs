import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const scriptPath = path.join(repoRoot, "tools/mobile/validate-release-dart-defines.sh");

const validModulus = Buffer.alloc(256, 0xab).toString("base64url");
const nextModulus = Buffer.alloc(256, 0xcd).toString("base64url");

const baseDefines = [
  "--dart-define=EASYSUBWAY_API_BASE_URL=https://easysubway-api.aquilaxk.site",
  "--dart-define=EASYSUBWAY_KAKAO_MAP_NATIVE_APP_KEY=release-kakao-key",
];

const validDatapackDefines = [
  "--dart-define=EASYSUBWAY_DATA_PACK_BASE_URL=https://datapacks.aquilaxk.site/v1",
  `--dart-define=EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_N=${validModulus}`,
  "--dart-define=EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_E=AQAB",
  "--dart-define=EASYSUBWAY_DATAPACK_SIGNING_KEY_ID=production-v1",
  "--dart-define=EASYSUBWAY_DATAPACK_CHANNEL=production",
];

function runValidator(args, env = {}) {
  return spawnSync("bash", [scriptPath, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

test("accepts CI preflight defines without datapack overrides when policy floor is valid", () => {
  const result = runValidator(baseDefines);
  assert.equal(result.status, 0, result.stderr);
});

test("accepts complete production datapack signing defines and optional rotation key", () => {
  const result = runValidator([
    ...baseDefines,
    ...validDatapackDefines,
    `--dart-define=EASYSUBWAY_DATAPACK_NEXT_SIGNING_PUBLIC_KEY_N=${nextModulus}`,
    "--dart-define=EASYSUBWAY_DATAPACK_NEXT_SIGNING_PUBLIC_KEY_E=AQAB",
    "--dart-define=EASYSUBWAY_DATAPACK_NEXT_SIGNING_KEY_ID=production-v2",
    "--dart-define=EASYSUBWAY_DATAPACK_MINIMUM_RELEASE_SEQUENCE=114",
  ]);
  assert.equal(result.status, 0, result.stderr);
});

test("rejects datapack base URL without RSA signing public key", () => {
  const result = runValidator([
    ...baseDefines,
    "--dart-define=EASYSUBWAY_DATA_PACK_BASE_URL=https://datapacks.aquilaxk.site/v1",
  ]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_N/);
});

test("rejects short or malformed RSA signing key modulus and exponent", () => {
  const shortN = runValidator([
    ...baseDefines,
    "--dart-define=EASYSUBWAY_DATA_PACK_BASE_URL=https://datapacks.aquilaxk.site/v1",
    "--dart-define=EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_N=short-modulus",
    "--dart-define=EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_E=AQAB",
  ]);
  assert.notEqual(shortN.status, 0);
  assert.match(shortN.stderr, /EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_N/);

  const badE = runValidator([
    ...baseDefines,
    "--dart-define=EASYSUBWAY_DATA_PACK_BASE_URL=https://datapacks.aquilaxk.site/v1",
    `--dart-define=EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_N=${validModulus}`,
    "--dart-define=EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_E=not valid!",
  ]);
  assert.notEqual(badE.status, 0);
  assert.match(badE.stderr, /EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_E/);
});

test("rejects non-production datapack channel and non-HTTPS datapack URL in release", () => {
  const stagingChannel = runValidator([
    ...baseDefines,
    "--dart-define=EASYSUBWAY_DATA_PACK_BASE_URL=https://datapacks.aquilaxk.site/v1",
    `--dart-define=EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_N=${validModulus}`,
    "--dart-define=EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_E=AQAB",
    "--dart-define=EASYSUBWAY_DATAPACK_CHANNEL=staging",
  ]);
  assert.notEqual(stagingChannel.status, 0);
  assert.match(stagingChannel.stderr, /EASYSUBWAY_DATAPACK_CHANNEL must be production/);

  const httpDatapack = runValidator([
    ...baseDefines,
    "--dart-define=EASYSUBWAY_DATA_PACK_BASE_URL=http://datapacks.aquilaxk.site/v1",
    `--dart-define=EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_N=${validModulus}`,
    "--dart-define=EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_E=AQAB",
  ]);
  assert.notEqual(httpDatapack.status, 0);
  assert.match(httpDatapack.stderr, /EASYSUBWAY_DATA_PACK_BASE_URL must use HTTPS/);
});

test("rejects incomplete or duplicate next rotation key", () => {
  const duplicateId = runValidator([
    ...baseDefines,
    ...validDatapackDefines,
    `--dart-define=EASYSUBWAY_DATAPACK_NEXT_SIGNING_PUBLIC_KEY_N=${nextModulus}`,
    "--dart-define=EASYSUBWAY_DATAPACK_NEXT_SIGNING_PUBLIC_KEY_E=AQAB",
    "--dart-define=EASYSUBWAY_DATAPACK_NEXT_SIGNING_KEY_ID=production-v1",
  ]);
  assert.notEqual(duplicateId.status, 0);
  assert.match(duplicateId.stderr, /must differ from EASYSUBWAY_DATAPACK_SIGNING_KEY_ID/);

  const badKeyId = runValidator([
    ...baseDefines,
    "--dart-define=EASYSUBWAY_DATA_PACK_BASE_URL=https://datapacks.aquilaxk.site/v1",
    `--dart-define=EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_N=${validModulus}`,
    "--dart-define=EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_E=AQAB",
    "--dart-define=EASYSUBWAY_DATAPACK_SIGNING_KEY_ID=../bad-key",
  ]);
  assert.notEqual(badKeyId.status, 0);
  assert.match(badKeyId.stderr, /EASYSUBWAY_DATAPACK_SIGNING_KEY_ID must match/);

  const emptyChannel = runValidator([
    ...baseDefines,
    "--dart-define=EASYSUBWAY_DATA_PACK_BASE_URL=https://datapacks.aquilaxk.site/v1",
    `--dart-define=EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_N=${validModulus}`,
    "--dart-define=EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_E=AQAB",
    "--dart-define=EASYSUBWAY_DATAPACK_CHANNEL=",
  ]);
  assert.notEqual(emptyChannel.status, 0);
  assert.match(emptyChannel.stderr, /EASYSUBWAY_DATAPACK_CHANNEL must be production/);
});

test("rejects zero or below-floor minimumReleaseSequence define and invalid policy JSON", () => {
  const zeroSeq = runValidator([
    ...baseDefines,
    "--dart-define=EASYSUBWAY_DATAPACK_MINIMUM_RELEASE_SEQUENCE=0",
  ]);
  assert.notEqual(zeroSeq.status, 0);
  assert.match(zeroSeq.stderr, /EASYSUBWAY_DATAPACK_MINIMUM_RELEASE_SEQUENCE/);

  const belowFloor = runValidator([
    ...baseDefines,
    "--dart-define=EASYSUBWAY_DATAPACK_MINIMUM_RELEASE_SEQUENCE=10",
  ]);
  assert.notEqual(belowFloor.status, 0);
  assert.match(belowFloor.stderr, /EASYSUBWAY_DATAPACK_MINIMUM_RELEASE_SEQUENCE/);

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "easysubway-policy-"));
  try {
    const zeroPolicy = path.join(tmpDir, "zero-policy.json");
    writeFileSync(
      zeroPolicy,
      JSON.stringify({
        schemaVersion: 1,
        rejectLegacyEnvelopeWhenSigningKeyInjected: true,
        minimumReleaseSequence: 0,
      }),
    );
    const badPolicyResult = runValidator(baseDefines, {
      EASYSUBWAY_DATAPACK_POLICY_PATH: zeroPolicy,
    });
    assert.notEqual(badPolicyResult.status, 0);
    assert.match(badPolicyResult.stderr, /minimumReleaseSequence must be a positive integer/);

    const legacyAllowedPolicy = path.join(tmpDir, "legacy-policy.json");
    writeFileSync(
      legacyAllowedPolicy,
      JSON.stringify({
        schemaVersion: 1,
        rejectLegacyEnvelopeWhenSigningKeyInjected: false,
        minimumReleaseSequence: 114,
      }),
    );
    const legacyResult = runValidator(baseDefines, {
      EASYSUBWAY_DATAPACK_POLICY_PATH: legacyAllowedPolicy,
    });
    assert.notEqual(legacyResult.status, 0);
    assert.match(legacyResult.stderr, /rejectLegacyEnvelopeWhenSigningKeyInjected=true/);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
