import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import * as buildDatapack from "../build-datapack.mjs";
import {
  assertExactKeys,
  boolFlag,
  canonicalFareAdditionalSteps,
  canonicalLabelPolygon,
  isAsymmetricTransferLink,
  officialOdFareQuoteValues,
  optionalLatitude,
  optionalLongitude,
  outOfStationTransferNetworkEdges,
  parseArgs,
  requiredNonNegativeInteger,
  requiredPositiveInteger,
  requiredString,
  requiredUtcDateString,
  serviceDate,
  sha256HexString,
  timestamp,
  transferValidatedItxStationCatalogEvidence,
  validatedItxStationCatalogEvidence,
} from "./datapack-value-validators.mjs";
import { validateFixture } from "./datapack-fixture-validation.mjs";
import {
  canonicalProductionPackUrl,
  fixtureSignaturePayload,
  outputPathForPack,
  packSignature,
  regionalQualityMetrics,
} from "./datapack-manifest-metrics.mjs";
import { derivationKind, packFieldProvenance } from "./datapack-field-provenance.mjs";
import {
  candidateArtifactFreshness,
  timetableFreshnessSkipReason,
} from "./datapack-freshness-evaluator.mjs";
import { normalizeUnverifiedNetworkEdgeStates } from "./datapack-topology-projection.mjs";
import { buildSqlitePack, groupOfficialOdFareQuotesByAdmission } from "./datapack-sqlite-writer.mjs";
import { insertRows } from "./datapack-sqlite-insert.mjs";
import { canonicalJson } from "./manifest-validation.mjs";
import {
  assertSourceSnapshotSet,
  isWithinAllowedBuildInputRoot,
  pinnedBuildInput,
  readPinnedBuildJson,
  requiredSourceSnapshots,
  requiredStationCatalogPackIdentity,
  requiredTopologyInputPackIdentity,
  resolveBuildInputPath,
  sameStationCatalogPackIdentity,
  sameTopologyInputPackIdentity,
  validateOfficialOdFareEvidence,
} from "./datapack-pinned-inputs.mjs";
import {
  admittedItxNetworkEdgeEvidence,
  admittedItxTimetableSource,
  applyItxNetworkEdgeEvidence,
  buildItxTimetableRows,
  projectedItxDirectionalPairs,
  validateItxCurrentTopologyAdmission,
  validateTrackedItxTopologyEvidence,
} from "./datapack-itx-admission.mjs";
import { bindBuildSpecToCurrentItx } from "../test-fixtures/current-itx-bound-build-spec.mjs";
import {
  admittedKricEscalatorAccessibilityEvidence,
  admittedRegisteredIncheonAccessibilityEvidence,
  admittedTrackedIncheonAccessibilityEvidence,
  validateRegisteredIncheonAccessibilityFixture,
} from "./datapack-accessibility-admission.mjs";
import {
  applyCandidateNetworkEdgeProjection,
  candidateNetworkEdgeEvidence,
  validateCapitalTopologyReverification,
} from "./datapack-network-edge-admission.mjs";
import {
  alignCandidateScheduleProvenance,
  applyCandidateReleaseIdentity,
  assertBuildSpecFixtureSha256,
  candidateReplayNow,
  projectCandidateFixtureForAccessibilityAuthority,
  validateCandidateFixtureOverride,
  validateCandidateProductionScope,
} from "./datapack-candidate-spec.mjs";
import { sha256 } from "../../lib/hash.mjs";

const root = path.resolve(import.meta.dirname, "../../..");

test("datapack-value-validators: 경계값과 잘못된 입력을 Fail-Closed로 거부한다", () => {
  assert.equal(requiredString("  seoul  ", "x"), "seoul");
  assert.throws(() => requiredString("   ", "x"), /non-empty string/);

  assert.equal(sha256HexString("A".repeat(64), "h"), "a".repeat(64));
  assert.throws(() => sha256HexString("z".repeat(64), "h"), /sha256 hex string/);

  assert.equal(requiredUtcDateString("2026-12-02T00:00:00Z", "t"), "2026-12-02T00:00:00Z");
  assert.throws(() => requiredUtcDateString("2026-12-02T00:00:00", "t"), /timezone offset/);

  assert.equal(requiredPositiveInteger(1, "p"), 1);
  assert.throws(() => requiredPositiveInteger(0, "p"), /positive integer/);
  assert.equal(requiredNonNegativeInteger(0, "n"), 0);
  assert.throws(() => requiredNonNegativeInteger(-1, "n"), /non-negative integer/);

  assert.equal(optionalLatitude(37.5665359, "lat"), 37.566536);
  assert.equal(optionalLatitude(null, "lat"), null);
  assert.throws(() => optionalLatitude(90.0001, "lat"), /between -90 and 90/);
  assert.equal(optionalLongitude(126.9779692, "lon"), 126.977969);
  assert.throws(() => optionalLongitude(-180.0001, "lon"), /between -180 and 180/);

  assert.equal(serviceDate("20261202", "d"), "20261202");
  assert.throws(() => serviceDate("2026-12-02", "d"), /YYYYMMDD/);
  assert.equal(boolFlag(undefined, "b"), 0);
  assert.equal(boolFlag(true, "b"), 1);
  assert.throws(() => boolFlag("true", "b"), /boolean/);
  assert.equal(timestamp(""), null);
  assert.equal(timestamp("2026-12-02T00:00:00Z"), 1796169600);
  assert.throws(() => timestamp("not-a-date"), /invalid timestamp/);

  assert.throws(() => parseArgs(["--fixture"]), /invalid argument/);
  assert.deepEqual(parseArgs(["--fixture", "a.json", "--output", "out"]), {
    fixture: "a.json",
    output: "out",
  });

  assert.throws(() => assertExactKeys({ a: 1, b: 2 }, ["a"], "k"), /k\.b is not allowed/);
  assert.throws(() => assertExactKeys({ a: 1 }, ["a", "b"], "k"), /k\.b is required/);

  assert.equal(
    canonicalFareAdditionalSteps([{ distanceMeters: 5000, cardFare: 100, cashFare: 100 }], "steps"),
    '[{"distanceMeters":5000,"cardFare":100,"cashFare":100}]',
  );
  assert.equal(canonicalLabelPolygon("", "poly"), "");
  assert.throws(
    () => canonicalLabelPolygon([{ x: 0, y: 0 }, { x: 1, y: 1 }], "poly"),
    /at least three points/,
  );
});

test("datapack-value-validators: 비대칭 역외 환승의 양방향 플래그를 거부하고 정상 양방향은 역방향 간선을 만든다", () => {
  assert.equal(isAsymmetricTransferLink({ slopeLevel: 2 }), true);
  assert.equal(isAsymmetricTransferLink({ slopeLevel: 1, elevationDifferenceMeters: 3 }), true);
  assert.equal(isAsymmetricTransferLink({ slopeLevel: 1, elevationDifferenceMeters: 0 }), false);

  assert.throws(
    () => outOfStationTransferNetworkEdges({
      outOfStationTransferLinks: [{
        id: "ost-asym",
        fromStationId: "s1",
        fromLineId: "l1",
        toStationId: "s2",
        toLineId: "l2",
        slopeLevel: 2,
        bidirectional: true,
      }],
    }),
    /asymmetric out-of-station transfer link must not be bidirectional/,
  );

  const edges = outOfStationTransferNetworkEdges({
    outOfStationTransferLinks: [{
      id: "ost-flat",
      fromStationId: "s1",
      fromLineId: "l1",
      toStationId: "s2",
      toLineId: "l2",
      slopeLevel: 1,
      durationSeconds: 120,
      distanceMeters: 90,
      bidirectional: true,
    }],
  });
  assert.equal(edges.length, 2);
  assert.equal(edges[0].id, "ost-flat");
  assert.equal(edges[1].id, "ost-flat-reverse");
  assert.equal(edges[1].fromNodeId, "s2:l2");
  assert.equal(edges[1].toNodeId, "s1:l1");
});

test("datapack-value-validators: officialOdFareQuoteValues와 ITX WeakMap 이전을 검증한다", () => {
  const hash = "b".repeat(64);
  const admission = {
    decision: "APPROVED",
    sourceId: "fare-src",
    snapshotId: "snap-1",
    fareStationLineMappingLedgerHash: hash,
  };
  const validRow = {
    originStationId: "st-a",
    destinationStationId: "st-b",
    sourceId: "fare-src",
    snapshotId: "snap-1",
    mappingLedgerHash: hash,
    gnrlCardFare: 1400,
    gnrlCashFare: 1500,
    yungCardFare: 800,
    yungCashFare: 900,
    childCardFare: 500,
    childCashFare: 500,
  };
  assert.equal(officialOdFareQuoteValues(validRow, admission)[5], 1400);
  assert.throws(
    () => officialOdFareQuoteValues({ ...validRow, destinationStationId: "st-a" }, admission),
    /endpoints must be distinct/,
  );
  assert.throws(
    () => officialOdFareQuoteValues(validRow, { ...admission, decision: "REJECTED" }),
    /approved admission/,
  );

  const srcPack = { id: "capital", version: "1" };
  const dstPack = { id: "capital", version: "1" };
  const store = new WeakMap();
  store.set(srcPack, { marker: "ok" });
  transferValidatedItxStationCatalogEvidence({ packs: [srcPack] }, { packs: [dstPack] }, store);
  assert.deepEqual(store.get(dstPack), { marker: "ok" });
  assert.equal(validatedItxStationCatalogEvidence instanceof WeakMap, true);
});

test("datapack-fixture-validation: production 비HTTPS URL과 미등록 activePack을 거부한다", () => {
  const basePack = {
    id: "capital",
    version: "1",
    artifactKind: "fixture",
    schemaVersion: "1",
    url: "catalog/capital-v1.sqlite.gz",
    sourceInventory: [{
      id: "src-1",
      owner: "owner",
      url: "https://example.go.kr/data",
      license: "KOGL-1",
      licenseStatus: "redistributable",
      redistributionAllowed: true,
      updateFrequency: "daily",
      updatedAt: "2026-12-01T00:00:00Z",
      fields: ["station_name"],
    }],
    representativeRouteRegressions: [],
    requiredTables: ["stations"],
  };
  assert.doesNotThrow(() => validateFixture({
    manifest: { manifestVersion: 2, ttlSeconds: 3600, activePack: { id: "capital", version: "1" } },
    packs: [basePack],
  }));
  assert.throws(
    () => validateFixture({
      manifest: { manifestVersion: 2, ttlSeconds: 3600, activePack: { id: "busan", version: "1" } },
      packs: [basePack],
    }),
    /manifest\.activePack must match one of fixture packs/,
  );
  assert.throws(
    () => validateFixture({
      manifest: { manifestVersion: 2, ttlSeconds: 3600 },
      packs: [{ ...basePack, artifactKind: "production", url: "http://example.go.kr/catalog/capital-v1.sqlite.gz" }],
    }),
    /pack\.url must be a safe relative path or absolute HTTPS URL/,
  );
  assert.throws(
    () => validateFixture({
      manifest: { manifestVersion: 2, ttlSeconds: 3600 },
      packs: [{ ...basePack, artifactKind: "production", url: "catalog/capital-v1.sqlite.gz" }],
    }),
    /production pack url must be an absolute HTTPS URL/,
  );
});

test("datapack-manifest-metrics·field-provenance·freshness·topology·sqlite-writer 모듈 경계 동작을 검증한다", async () => {
  assert.equal(canonicalProductionPackUrl("https://cdn.example.com/a/b"), "https://cdn.example.com/a/b");
  assert.equal(
    outputPathForPack("/tmp/out", "https://cdn.example.com/catalog/capital-v1.sqlite.gz", { id: "capital", version: "1" }),
    path.join("/tmp/out", "catalog/capital-v1.sqlite.gz"),
  );
  const sig = packSignature({
    id: "capital",
    version: "1",
    artifactKind: "fixture",
    manifestVersion: 2,
    sha256: "a".repeat(64),
    sqliteSha256: "b".repeat(64),
    sizeBytes: 100,
  });
  assert.equal(sig.algorithm, "sha256-pack-manifest-v2");
  assert.equal(
    fixtureSignaturePayload({ id: "p", version: "1", sha256: "a", sqliteSha256: "b", sizeBytes: 10 }),
    "p:1:a:b:10",
  );

  const emptyMetrics = regionalQualityMetrics({ stations: [], stationLines: [], facilities: [], networkEdges: [] });
  assert.equal(emptyMetrics.stationCount, 0);
  assert.equal(emptyMetrics.facilityCoverageRatio, 0);
  assert.equal(emptyMetrics.unknownAccessibilityRatio, 0);

  assert.equal(derivationKind({ provenanceKind: "OFFICIAL_SOURCE" }, "production"), "OFFICIAL");
  assert.equal(derivationKind({}, "fixture"), "FIXTURE");

  const prov = packFieldProvenance({
    id: "capital",
    version: "1",
    sourceInventory: [{ id: "src-a", updatedAt: "2026-12-01T00:00:00Z", fields: ["station_name"] }],
    stations: [{ id: "st-2", sourceId: "src-a" }, { id: "st-1", sourceId: "src-a" }],
    lines: [],
    stationLines: [],
  }, { artifactKind: "fixture", sqliteSha256: "c".repeat(64) });
  assert.deepEqual(prov.records.map((r) => r.entityId), ["st-1", "st-2"]);

  assert.equal(
    timetableFreshnessSkipReason({ productionScopeId: "capital_only", productionPacks: [{}], validationOnly: false }),
    "NOT_NATIONWIDE_SCOPE",
  );
  const freshness = candidateArtifactFreshness({
    networkFreshUntil: "2026-12-20T00:00:00.000Z",
    timetable: {
      freshUntil: "2026-12-15T00:00:00.000Z",
      sources: [{ sourceId: "tt-1", sourceSnapshotId: "snap-1", freshnessExpiresAt: "2026-12-15T00:00:00.000Z" }],
    },
    citedSources: [{ snapshotId: "cited-1", sourceClassId: "c1", status: "FRESH", freshnessExpiresAt: "2026-12-25T00:00:00.000Z" }],
  });
  assert.equal(freshness.freshUntil, "2026-12-15T00:00:00.000Z");
  assert.equal(freshness.decidedBy[0].kind, "timetable");

  const unverifiedPack = {
    networkEdges: [{ id: "e1", verificationStatus: "NOT_VERIFIED", accessibilityStatus: "ACCESSIBLE", stairAccessState: "STEP_FREE" }],
  };
  normalizeUnverifiedNetworkEdgeStates(unverifiedPack);
  assert.equal(unverifiedPack.networkEdges[0].accessibilityStatus, "UNKNOWN");
  assert.equal(unverifiedPack.networkEdges[0].stairAccessState, "UNKNOWN");

  // buildSqlitePack FK 실패 시 결정론적 row_sha256을 포함한 오류를 낸다.
  const schema = await readFile(path.join(root, "tools/datapack/schema/catalog-schema.sql"), "utf8");
  const dir = await mkdtemp(path.join(tmpdir(), "dp-writer-fk-"));
  try {
    const dbPath = path.join(dir, "bad.sqlite");
    assert.throws(
      () => buildSqlitePack(
        dbPath,
        schema,
        {
          id: "capital",
          version: "1",
          schemaVersion: "1",
          artifactKind: "fixture",
          operators: [],
          lines: [{ id: "l1", operatorId: "missing-op", nameKo: "1호선" }],
          stations: [],
          stationLines: [],
        },
        new Map(),
        { repositoryRoot: root },
      ),
      /SQLite foreign-key insert failed: lines row_sha256=[a-f0-9]{64}/,
    );

    const okPath = path.join(dir, "ok.sqlite");
    buildSqlitePack(
      okPath,
      schema,
      {
        id: "capital",
        version: "1",
        schemaVersion: "1",
        artifactKind: "fixture",
        operators: [{ id: "op1", nameKo: "서울교통공사" }],
        lines: [{ id: "l1", operatorId: "op1", nameKo: "1호선" }],
        stations: [{ id: "st1", nameKo: "서울역", normalizedName: "서울역" }],
        stationLines: [{ stationId: "st1", lineId: "l1", lineSequence: 1 }],
      },
      new Map(),
      { repositoryRoot: root },
    );
    const db = new DatabaseSync(okPath);
    try {
      const count = db.prepare("SELECT COUNT(*) AS c FROM stations").get();
      assert.equal(count.c, 1);
    } finally {
      db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  // build-datapack.mjs 재수출 함수 참조 동일성 검증
  assert.equal(buildDatapack.buildSqlitePack, buildSqlitePack);
  assert.equal(buildDatapack.packFieldProvenance, packFieldProvenance);
  assert.equal(buildDatapack.isAsymmetricTransferLink, isAsymmetricTransferLink);
  assert.equal(buildDatapack.outOfStationTransferNetworkEdges, outOfStationTransferNetworkEdges);
  assert.equal(buildDatapack.candidateArtifactFreshness, candidateArtifactFreshness);
  assert.equal(buildDatapack.normalizeUnverifiedNetworkEdgeStates, normalizeUnverifiedNetworkEdgeStates);
  assert.equal(buildDatapack.applyCandidateNetworkEdgeProjection, applyCandidateNetworkEdgeProjection);
  assert.equal(buildDatapack.admittedTrackedIncheonAccessibilityEvidence, admittedTrackedIncheonAccessibilityEvidence);
  assert.equal(buildDatapack.admittedRegisteredIncheonAccessibilityEvidence, admittedRegisteredIncheonAccessibilityEvidence);
  assert.equal(buildDatapack.validateRegisteredIncheonAccessibilityFixture, validateRegisteredIncheonAccessibilityFixture);
  assert.equal(buildDatapack.candidateNetworkEdgeEvidence, candidateNetworkEdgeEvidence);
  assert.equal(buildDatapack.admittedKricEscalatorAccessibilityEvidence, admittedKricEscalatorAccessibilityEvidence);
  assert.equal(buildDatapack.validateCapitalTopologyReverification, validateCapitalTopologyReverification);
  assert.equal(buildDatapack.projectedItxDirectionalPairs, projectedItxDirectionalPairs);
  assert.equal(buildDatapack.validateItxCurrentTopologyAdmission, validateItxCurrentTopologyAdmission);
  assert.equal(buildDatapack.admittedItxNetworkEdgeEvidence, admittedItxNetworkEdgeEvidence);
  assert.equal(buildDatapack.validateTrackedItxTopologyEvidence, validateTrackedItxTopologyEvidence);
  assert.equal(buildDatapack.alignCandidateScheduleProvenance, alignCandidateScheduleProvenance);
  assert.equal(buildDatapack.applyCandidateReleaseIdentity, applyCandidateReleaseIdentity);
  assert.equal(
    buildDatapack.projectCandidateFixtureForAccessibilityAuthority,
    projectCandidateFixtureForAccessibilityAuthority,
  );
  assert.equal(buildDatapack.validateCandidateFixtureOverride, validateCandidateFixtureOverride);
  assert.equal(buildDatapack.validateCandidateProductionScope, validateCandidateProductionScope);
});

test("datapack-candidate-spec: release identity·fixtureSha256·scheduleProvenance 정렬 경계와 Fail-Closed를 검증한다", () => {
  const fixture = { manifest: {} };
  const identity = applyCandidateReleaseIdentity(
    { publishedAt: "2026-08-20T00:00:00.000Z", releaseSequence: 7 },
    fixture,
  );
  assert.deepEqual(identity, { publishedAt: "2026-08-20T00:00:00.000Z", releaseSequence: 7 });
  assert.equal(fixture.manifest.publishedAt, "2026-08-20T00:00:00.000Z");
  assert.equal(fixture.manifest.releaseSequence, 7);

  assert.throws(
    () =>
      applyCandidateReleaseIdentity(
        { publishedAt: "2026-08-21T00:00:00.000Z", releaseSequence: 7 },
        fixture,
      ),
    /manifest\.publishedAt must match buildSpec\.publishedAt/,
  );
  assert.throws(
    () =>
      applyCandidateReleaseIdentity(
        { publishedAt: "2026-08-20T00:00:00.000Z", releaseSequence: 8 },
        fixture,
      ),
    /manifest\.releaseSequence must match buildSpec\.releaseSequence/,
  );

  const rawBytes = Buffer.from('{"packs":[]}\n');
  const expectedSha = sha256(rawBytes);
  assert.doesNotThrow(() => assertBuildSpecFixtureSha256({ fixtureSha256: expectedSha }, rawBytes));
  assert.throws(
    () => assertBuildSpecFixtureSha256({ fixtureSha256: "0".repeat(64) }, rawBytes),
    /buildSpec\.fixtureSha256 must match source fixture bytes/,
  );
  assert.throws(
    () =>
      assertBuildSpecFixtureSha256(
        { sourceSnapshots: [{ admissionRecordSha256s: ["a".repeat(64)] }] },
        rawBytes,
      ),
    /buildSpec\.fixtureSha256 must be a lowercase SHA-256/,
  );

  assert.equal(
    candidateReplayNow({ publishedAt: "2026-08-20T00:00:00.000Z" }).toISOString(),
    "2026-08-20T00:00:00.000Z",
  );

  const input = {
    scheduleProvenance: {
      sourceId: "seoul-timetable",
      sourceSnapshotId: "snap-newer",
      providerRecordHash: "old-hash",
      evidenceHash: "old-ev",
      retrievedAt: "2026-08-01T00:00:00.000Z",
    },
  };
  const inventory = {
    sources: [
      {
        id: "seoul-timetable",
        admissionEvidence: {
          decision: "APPROVED",
          snapshotId: "snap-approved",
          rawSha256: "a".repeat(64),
          adminReviewRecordHash: "b".repeat(64),
          approvedAt: "2026-08-10T00:00:00.000Z",
        },
      },
    ],
  };
  const aligned = alignCandidateScheduleProvenance(input, inventory, {
    sourceSnapshots: [{ sourceId: "seoul-timetable", snapshotId: "snap-approved", retrievedAt: "2026-08-12T00:00:00.000Z" }],
  });
  assert.equal(aligned.scheduleProvenance.sourceSnapshotId, "snap-approved");
  assert.equal(aligned.scheduleProvenance.providerRecordHash, "a".repeat(64));
  assert.equal(aligned.scheduleProvenance.evidenceHash, "b".repeat(64));
  assert.equal(aligned.scheduleProvenance.retrievedAt, "2026-08-12T00:00:00.000Z");

  // 미승인 원천은 정렬하지 않고 원본을 그대로 반환한다(fail-closed 유지).
  const unapproved = alignCandidateScheduleProvenance(
    input,
    { sources: [{ id: "seoul-timetable", admissionEvidence: { decision: "PENDING", snapshotId: "snap-approved" } }] },
    { sourceSnapshots: [{ sourceId: "seoul-timetable", snapshotId: "snap-approved" }] },
  );
  assert.equal(unapproved, input);
});

test("datapack-pinned-inputs: 심볼릭 링크·해시 불일치·스냅샷 집합 드리프트·팩 정체성 오류를 Fail-Closed로 거부한다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "dp-pinned-inputs-"));
  try {
    const filePath = path.join(dir, "sample.json");
    const content = Buffer.from('{"ok":true}\n');
    await writeFile(filePath, content);
    const linkPath = path.join(dir, "sample-link.json");
    await symlink(filePath, linkPath);

    const loaded = await readPinnedBuildJson(
      { path: "sample.json", sha256: sha256(content) },
      "sample",
      undefined,
      dir,
    );
    assert.deepEqual(loaded.value, { ok: true });

    await assert.rejects(
      () => readPinnedBuildJson({ path: "sample-link.json", sha256: sha256(content) }, "sample", undefined, dir),
      /regular non-symlink file/,
    );
    await assert.rejects(
      () => readPinnedBuildJson({ path: "sample.json", sha256: "0".repeat(64) }, "sample", undefined, dir),
      /sha256 must match tracked input bytes/,
    );
    assert.equal(await isWithinAllowedBuildInputRoot("/nonexistent-outside-root/file.json", dir), false);
    assert.equal(await isWithinAllowedBuildInputRoot(await realpath(filePath), dir), true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  assert.throws(() => pinnedBuildInput({ path: "a.json", sha256: "a".repeat(64), extra: 1 }, "ref"), /not allowed/);
  assert.throws(() => requiredSourceSnapshots([], "snaps"), /non-empty array/);
  assert.throws(
    () => assertSourceSnapshotSet(["snap-a"], [{ snapshotId: "snap-b" }]),
    /must match buildSpec\.sourceSnapshots/,
  );

  const topoA = requiredTopologyInputPackIdentity(
    { id: "capital", sha256: "a".repeat(64), sqliteSha256: "b".repeat(64), byteSize: 10 },
    "topo",
  );
  assert.equal(sameTopologyInputPackIdentity(topoA, { ...topoA }), true);
  assert.equal(sameTopologyInputPackIdentity(topoA, { ...topoA, byteSize: 11 }), false);

  const catA = requiredStationCatalogPackIdentity(
    {
      artifactKind: "station-catalog-pack",
      manifestVersion: 1,
      catalogPackId: "station-catalog",
      stationSetSha256: "a".repeat(64),
      payloadSha256: "b".repeat(64),
      manifestSha256: "c".repeat(64),
    },
    "cat",
  );
  assert.equal(sameStationCatalogPackIdentity(catA, { ...catA }), true);
  assert.throws(
    () => requiredStationCatalogPackIdentity({ ...catA, manifestVersion: 2 }, "cat"),
    /manifest v1/,
  );
  assert.equal(validateOfficialOdFareEvidence(null, { packs: [] }, new Map(), Buffer.alloc(0)), null);

  // 기본 repositoryRoot(tools/datapack/lib 기준 ../../..)가 실제 저장소 루트를 가리키는지 검증한다.
  const inventoryRelPath = "tools/datapack/source-inventory.json";
  const expectedInventoryPath = await realpath(path.join(root, inventoryRelPath));
  assert.equal(await resolveBuildInputPath(inventoryRelPath, "inventory"), expectedInventoryPath);
  assert.equal(await isWithinAllowedBuildInputRoot(expectedInventoryPath), true);
  const inventoryBytes = await readFile(expectedInventoryPath);
  const defaultRootPinned = await readPinnedBuildJson(
    { path: inventoryRelPath, sha256: sha256(inventoryBytes) },
    "inventory",
  );
  assert.ok(Array.isArray(defaultRootPinned.value.sources));
});

test("datapack-itx-admission·accessibility-admission·network-edge-admission: 경계 입력을 Fail-Closed로 거부한다", async () => {
  const projected = projectedItxDirectionalPairs([
    { stops: [{ stationId: "st-a" }, { stationId: "st-b" }] },
    { stops: [{ stationId: "st-b" }, { stationId: "st-a" }] },
  ]);
  assert.deepEqual(projected.stationIds, ["st-a", "st-b"]);
  assert.equal(projected.pairHashes.size, 2);
  assert.throws(() => projectedItxDirectionalPairs([]), /no exact directional pairs/);

  assert.throws(
    () => applyItxNetworkEdgeEvidence({ networkEdges: [], sourceInventory: [] }, { pairHashes: projected.pairHashes }),
    /fixture projection is partial/,
  );
  await assert.rejects(
    () => validateTrackedItxTopologyEvidence({}, {
      packs: [{ transitTrips: [{ serviceClass: "ITX_CHEONGCHUN" }] }],
    }),
    /production ITX timetable rows require explicit admission/,
  );
  assert.equal(await validateTrackedItxTopologyEvidence({}, { packs: [{ transitTrips: [], networkEdges: [] }] }), null);

  assert.equal(await admittedKricEscalatorAccessibilityEvidence({ sources: [] }, [{ facilities: [] }]), null);
  assert.throws(
    () => validateRegisteredIncheonAccessibilityFixture([], { admission: null, projection: null }, new Date("invalid")),
    /invalid or stale/,
  );
  assert.throws(
    () => candidateNetworkEdgeEvidence({
      sourceInventory: { path: "a", sha256: "a".repeat(64) },
      capitalTopology: { path: "b", sha256: "b".repeat(64), snapshotId: "s1" },
      capitalTopologyAdmission: {},
      capitalTopologyCandidate: { path: "c", sha256: "c".repeat(64), snapshotId: "s2" },
      capitalTopologyReverification: { path: "d", sha256: "d".repeat(64) },
      itxCoverageContract: { path: "e", sha256: "e".repeat(64) },
    }),
    /pinned Incheon timetable evidence/,
  );
});

test("catalog-schema: station_exits 및 data_quality_records 인덱스가 생성되고 EXPLAIN QUERY PLAN이 풀스캔을 피한다", async () => {
  const schema = await readFile(path.join(root, "tools/datapack/schema/catalog-schema.sql"), "utf8");
  const dir = await mkdtemp(path.join(tmpdir(), "dp-exit-quality-indexes-"));
  try {
    const okPath = path.join(dir, "indexes.sqlite");
    buildSqlitePack(
      okPath,
      schema,
      {
        id: "capital",
        version: "1",
        schemaVersion: "1",
        artifactKind: "fixture",
        operators: [{ id: "op1", nameKo: "서울교통공사" }],
        lines: [{ id: "l1", operatorId: "op1", nameKo: "1호선" }],
        stations: [{ id: "st1", nameKo: "서울역", normalizedName: "서울역" }],
        stationLines: [{ stationId: "st1", lineId: "l1", lineSequence: 1 }],
        stationExits: [{ id: "exit1", stationId: "st1", exitNumber: "1", description: "1번 출구" }],
        dataQualityRecords: [
          {
            id: "dq1",
            targetType: "STATION_EXIT",
            targetId: "exit1",
            qualityLevel: "OFFICIAL_CONFIRMED",
          },
        ],
      },
      new Map(),
      { repositoryRoot: root },
    );
    const db = new DatabaseSync(okPath, { readOnly: true });
    try {
      const indexNames = new Set(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL").all().map((row) => row.name),
      );
      assert.ok(indexNames.has("idx_station_exits_station"), "idx_station_exits_station index must exist");
      assert.ok(indexNames.has("idx_data_quality_records_target"), "idx_data_quality_records_target index must exist");

      const exitDetails = db
        .prepare(
          `EXPLAIN QUERY PLAN
           SELECT e.id, q.quality_level
           FROM station_exits e
           LEFT JOIN data_quality_records q
             ON q.target_id = e.id
            AND q.target_type = 'STATION_EXIT'
           WHERE e.station_id = ?`,
        )
        .all("st1")
        .map((row) => String(row.detail));
      assert.ok(
        exitDetails.some((detail) => detail.includes("idx_station_exits_station")),
        `station_exits query plan must use idx_station_exits_station: ${JSON.stringify(exitDetails)}`,
      );
      assert.ok(
        exitDetails.some((detail) => detail.includes("idx_data_quality_records_target")),
        `data_quality_records join plan must use idx_data_quality_records_target: ${JSON.stringify(exitDetails)}`,
      );
      assert.equal(
        exitDetails.some((detail) => detail.startsWith("SCAN station_exits") || detail.startsWith("SCAN data_quality_records")),
        false,
        `query plan must not full-scan station_exits or data_quality_records: ${JSON.stringify(exitDetails)}`,
      );
    } finally {
      db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("datapack-sqlite-insert: 배치 버퍼 재사용과 FK 오류 시 행 단위 SHA-256 진단을 유지한다", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec("CREATE TABLE parent (id TEXT PRIMARY KEY);");
    db.exec("CREATE TABLE child (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL, FOREIGN KEY (parent_id) REFERENCES parent(id));");
    db.exec("INSERT INTO parent VALUES ('p1'), ('p2');");

    let mapCalls = 0;
    const rows = Array.from({ length: 260 }, (_, idx) => ({
      id: `c-${idx}`,
      parentId: idx % 2 === 0 ? "p1" : "p2",
    }));
    insertRows(db, "child", ["id", "parent_id"], rows, (row) => {
      mapCalls += 1;
      return [row.id, row.parentId];
    });
    assert.equal(mapCalls, 260);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM child").get().n, 260);

    // 풀 배치(>= 250행) 중간 행이 FK를 위반하면 배치 폴백 경로에서 정확한 row_sha256을 보고해야 한다.
    const badFullBatch = Array.from({ length: 255 }, (_, idx) => ({
      id: idx === 125 ? "bad-fk-batch" : `batch-ok-${idx}`,
      parentId: idx === 125 ? "missing-parent" : "p1",
    }));
    const expectedBatchRowHash = sha256(Buffer.from(canonicalJson({
      table: "child",
      values: { id: "bad-fk-batch", parent_id: "missing-parent" },
    })));
    assert.throws(
      () => insertRows(db, "child", ["id", "parent_id"], badFullBatch, (row) => [row.id, row.parentId]),
      (error) => error instanceof Error && error.message.includes(`SQLite foreign-key insert failed: child row_sha256=${expectedBatchRowHash}:`),
    );

    // 소량(< batchSize) 삽입에서는 미사용 배치 INSERT 문장을 prepare하지 않아야 한다.
    const preparedSql = [];
    const trackedDb = {
      prepare(sql) {
        preparedSql.push(sql);
        return db.prepare(sql);
      },
    };
    insertRows(
      trackedDb,
      "child",
      ["id", "parent_id"],
      [
        { id: "small-1", parentId: "p1" },
        { id: "small-2", parentId: "p2" },
      ],
      (row) => [row.id, row.parentId],
    );
    assert.equal(preparedSql.length, 1, `expected only single-row statement for small insert, got ${preparedSql.length}`);

    // 소량(< batchSize) 삽입 꼬리 루프에서도 FK 위반 시 정확한 row_sha256을 보고해야 한다.
    const badSmallBatch = [
      { id: "small-ok-1", parentId: "p1" },
      { id: "small-bad-fk", parentId: "missing-parent" },
    ];
    const expectedSmallRowHash = sha256(Buffer.from(canonicalJson({
      table: "child",
      values: { id: "small-bad-fk", parent_id: "missing-parent" },
    })));
    assert.throws(
      () => insertRows(db, "child", ["id", "parent_id"], badSmallBatch, (row) => [row.id, row.parentId]),
      (error) => error instanceof Error && error.message.includes(`SQLite foreign-key insert failed: child row_sha256=${expectedSmallRowHash}:`),
    );
  } finally {
    db.close();
  }
});

test("datapack-sqlite-insert: 빈 입력은 준비 없이 끝나고 최대 변수 경계 배치를 왕복한다", () => {
  const preparedOnEmpty = [];
  let mappedOnEmpty = 0;
  insertRows(
    { prepare(sql) { preparedOnEmpty.push(sql); throw new Error("empty insert must not prepare"); } },
    "child",
    ["id"],
    [],
    () => { mappedOnEmpty += 1; return []; },
  );
  assert.equal(preparedOnEmpty.length, 0);
  assert.equal(mappedOnEmpty, 0);

  const db = new DatabaseSync(":memory:");
  try {
    const maxVariableOption = db.prepare("PRAGMA compile_options").all()
      .map((row) => String(Object.values(row)[0]))
      .find((option) => option.startsWith("MAX_VARIABLE_NUMBER="));
    const maxVariables = Number(/^MAX_VARIABLE_NUMBER=(\d+)$/.exec(maxVariableOption ?? "")?.[1]);
    assert.ok(maxVariables >= 32766, `SQLite MAX_VARIABLE_NUMBER must cover 32766, got ${maxVariableOption}`);

    const wideRows = (columns, count) => Array.from({ length: count }, (_, rowIndex) =>
      Object.fromEntries(columns.map((column, columnIndex) => [column, `${rowIndex}:${columnIndex}`])));
    for (const [columnCount, rowCount] of [[131, 251], [132, 249]]) {
      const table = `wide_${columnCount}`;
      const columns = Array.from({ length: columnCount }, (_, index) => `c${index}`);
      db.exec(`CREATE TABLE ${table} (${columns.map((column) => `"${column}" TEXT`).join(", ")});`);
      const preparedSql = [];
      const tracked = {
        prepare(sql) {
          preparedSql.push(sql);
          return db.prepare(sql);
        },
      };
      insertRows(tracked, table, columns, wideRows(columns, rowCount), (row) => columns.map((column) => row[column]));
      const batchSql = preparedSql.find((sql) => (sql.match(/\?/g) ?? []).length > columnCount);
      const batchVariables = (batchSql.match(/\?/g) ?? []).length;
      const expectedBatchRows = Math.min(250, Math.floor(32766 / columnCount));
      assert.equal(batchVariables, expectedBatchRows * columnCount);
      assert.ok(batchVariables > 999 && batchVariables <= 32766);
      assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, rowCount);
    }
  } finally {
    db.close();
  }
});

test("datapack-sqlite-insert: 배치 변수 초과 오류가 나면 매핑을 유지한 채 반씩 나눠 재시도한다", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE pairs (id TEXT PRIMARY KEY, value TEXT NOT NULL);");
    let mapCalls = 0;
    const limited = {
      prepare(sql) {
        const stmt = db.prepare(sql);
        return {
          run(...values) {
            if (values.length > 6) throw new Error("too many SQL variables");
            return stmt.run(...values);
          },
        };
      },
    };
    const rows = Array.from({ length: 260 }, (_, idx) => ({ id: `r-${idx}`, value: `v-${idx}` }));
    insertRows(limited, "pairs", ["id", "value"], rows, (row) => {
      mapCalls += 1;
      return [row.id, row.value];
    });
    assert.equal(mapCalls, 260);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pairs").get().n, 260);
    assert.equal(db.prepare("SELECT COUNT(DISTINCT id) AS n FROM pairs").get().n, 260);
  } finally {
    db.close();
  }
});

test("groupOfficialOdFareQuotesByAdmission: 단일 패스로 admission별 행을 순서대로 묶는다", () => {
  const admA = { sourceId: "src-a", quoteCount: 2 };
  const admB = { sourceId: "src-b", quoteCount: 1 };
  const grouped = groupOfficialOdFareQuotesByAdmission([
    { admission: admA, row: { id: 1 } },
    { admission: admB, row: { id: 2 } },
    { admission: admA, row: { id: 3 } },
  ]);
  assert.equal(grouped.size, 2);
  assert.deepEqual(grouped.get(admA), [{ id: 1 }, { id: 3 }]);
  assert.deepEqual(grouped.get(admB), [{ id: 2 }]);
});

test("buildSqlitePack: 지연 인덱스 생성과 빌드 PRAGMA 적용 후 반복 빌드가 바이트 단위 결정론적 SHA-256을 유지한다", async () => {
  const schema = await readFile(path.join(root, "tools/datapack/schema/catalog-schema.sql"), "utf8");
  const dir = await mkdtemp(path.join(tmpdir(), "dp-deterministic-"));
  try {
    const pack = {
      id: "capital",
      version: "1",
      schemaVersion: "19",
      artifactKind: "fixture",
      operators: [{ id: "op1", nameKo: "서울교통공사" }],
      lines: [
        { id: "l1", operatorId: "op1", nameKo: "1호선" },
        { id: "l2", operatorId: "op1", nameKo: "2호선" },
      ],
      stations: [
        { id: "st1", nameKo: "서울역", normalizedName: "서울역" },
        { id: "st2", nameKo: "시청", normalizedName: "시청" },
      ],
      stationAliases: [{ stationId: "st1", alias: "station-old-1", normalizedAlias: "stationold1" }],
      stationLines: [
        { stationId: "st1", lineId: "l1", lineSequence: 1 },
        { stationId: "st1", lineId: "l2", lineSequence: 1 },
        { stationId: "st2", lineId: "l1", lineSequence: 2 },
      ],
      networkNodes: [
        { id: "st1:l1", stationId: "st1", lineId: "l1", nodeType: "PLATFORM" },
        { id: "st2:l1", stationId: "st2", lineId: "l1", nodeType: "PLATFORM" },
      ],
      networkEdges: [
        { id: "edge-b", fromNodeId: "st2:l1", toNodeId: "st1:l1", edgeType: "RIDE", durationSeconds: 120 },
        { id: "edge-a", fromNodeId: "st1:l1", toNodeId: "st2:l1", edgeType: "RIDE", durationSeconds: 120 },
      ],
      outOfStationTransferLinks: [
        {
          id: "link-b",
          fromStationId: "st1",
          fromLineId: "l1",
          toStationId: "st1",
          toLineId: "l2",
          durationSeconds: 120,
          distanceMeters: 150,
          bidirectional: false,
        },
        {
          id: "link-a",
          fromStationId: "st1",
          fromLineId: "l2",
          toStationId: "st1",
          toLineId: "l1",
          durationSeconds: 120,
          distanceMeters: 150,
          bidirectional: false,
        },
      ],
      transferRules: [
        { id: "tr-b", fromStationId: "st1", fromLineId: "l1", toStationId: "st2", toLineId: "l1", minTransferSeconds: 60 },
        { id: "tr-a", fromStationId: "st2", fromLineId: "l1", toStationId: "st1", toLineId: "l1", minTransferSeconds: 60 },
      ],
    };
    const pathA = path.join(dir, "a.sqlite");
    const pathB = path.join(dir, "b.sqlite");
    buildSqlitePack(pathA, schema, pack, new Map(), { repositoryRoot: root });
    buildSqlitePack(pathB, schema, pack, new Map(), { repositoryRoot: root });
    const bytesA = await readFile(pathA);
    const bytesB = await readFile(pathB);
    assert.equal(sha256(bytesA), sha256(bytesB), "repeated builds must produce identical SQLite SHA-256");

    const db = new DatabaseSync(pathA, { readOnly: true });
    try {
      const indexNames = new Set(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL").all().map((row) => row.name),
      );
      const declaredIndexCount = (schema.match(/^\s*CREATE\s+(?:UNIQUE\s+)?INDEX\b/gim) ?? []).length;
      assert.equal(indexNames.size, declaredIndexCount, "all declared schema indexes must be recreated after bulk load");
      assert.ok(indexNames.has("idx_service_calendar_dates_date"));
      assert.ok(indexNames.has("idx_station_aliases_alias"));
      assert.equal(indexNames.has("idx_transit_stop_times_trip_sequence"), false);
      assert.equal(indexNames.has("idx_station_facility_evidence_station"), false);
      assert.equal(indexNames.has("idx_route_map_line_tracks_region_line"), false);
    } finally {
      db.close();
    }

    // 인덱스를 처음부터 즉시 만드는 원 스키마 빌드와도 산출물 바이트가 같아야 한다.
    const eagerSchema = schema.replace(
      /^\s*CREATE\s+(?:UNIQUE\s+)?INDEX\b/gim,
      (statement) => statement.replace(/INDEX\s+/, "/* eager */ INDEX "),
    );
    const pathEager = path.join(dir, "eager.sqlite");
    buildSqlitePack(pathEager, eagerSchema, pack, new Map(), { repositoryRoot: root });
    const bytesEager = await readFile(pathEager);
    assert.equal(sha256(bytesEager), sha256(bytesA), "deferred index build must produce identical SQLite bytes");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("datapack-itx-admission: ITX 서버 시간표 행은 namespaced 달력·공휴일 예외·정차 노선을 보존해 정렬한다", async () => {
  const buildSpec = await bindBuildSpecToCurrentItx(
    JSON.parse(await readFile(path.join(root, "tools/datapack/release/candidate-build-spec.json"), "utf8")),
    root,
  );
  const admitted = await admittedItxTimetableSource({
    buildSpec,
    repositoryRoot: root,
    now: new Date(buildSpec.publishedAt),
  });
  const { source } = admitted;
  const rows = buildItxTimetableRows(source, admitted);

  assert.equal(admitted.source.transitTrips.length > 0, true);
  assert.equal(admitted.source.transitStopTimes.length > 0, true);
  const dates = Object.values(source.selectedServiceDates).sort();
  const startDate = dates[0];
  const endDate = dates.at(-1);

  assert.deepEqual(rows.serviceCalendars.map((row) => row.serviceId).sort(), [
    "itx-cheongchun-holiday-kric",
    "itx-cheongchun-saturday-kric",
    "itx-cheongchun-weekday-kric",
  ]);
  for (const calendar of rows.serviceCalendars) {
    assert.equal(calendar.startDate, startDate);
    assert.equal(calendar.endDate, endDate);
    assert.equal(calendar.timezone, "Asia/Seoul");
  }
  const byService = new Map(rows.serviceCalendars.map((row) => [row.serviceId, row]));
  assert.deepEqual(
    {
      monday: byService.get("itx-cheongchun-weekday-kric").monday,
      tuesday: byService.get("itx-cheongchun-weekday-kric").tuesday,
      wednesday: byService.get("itx-cheongchun-weekday-kric").wednesday,
      thursday: byService.get("itx-cheongchun-weekday-kric").thursday,
      friday: byService.get("itx-cheongchun-weekday-kric").friday,
      saturday: byService.get("itx-cheongchun-weekday-kric").saturday,
      sunday: byService.get("itx-cheongchun-weekday-kric").sunday,
    },
    { monday: true, tuesday: true, wednesday: true, thursday: true, friday: true, saturday: false, sunday: false },
  );
  assert.equal(byService.get("itx-cheongchun-saturday-kric").saturday, true);
  assert.equal(byService.get("itx-cheongchun-saturday-kric").monday, false);
  assert.equal(byService.get("itx-cheongchun-holiday-kric").sunday, true);
  assert.equal(byService.get("itx-cheongchun-holiday-kric").saturday, false);

  const holidayExceptions = rows.serviceCalendarDates.filter((row) => row.date === "20261225");
  if (startDate <= "20261225" && "20261225" <= endDate) {
    assert.deepEqual(
      holidayExceptions.map(({ serviceId, exceptionType }) => ({ serviceId, exceptionType }))
        .sort((left, right) => left.serviceId.localeCompare(right.serviceId)),
      [
        { serviceId: "itx-cheongchun-holiday-kric", exceptionType: 1 },
        { serviceId: "itx-cheongchun-weekday-kric", exceptionType: 2 },
      ],
    );
  } else {
    assert.deepEqual(holidayExceptions, []);
  }
  assert.equal(
    rows.serviceCalendarDates.every((row) => row.date >= startDate && row.date <= endDate),
    true,
  );

  assert.deepEqual(
    rows.transitRoutes.map(({ id, lineId, routeShortName, directionName }) => ({
      id, lineId, routeShortName, directionName,
    })),
    [
      { id: "route-line-54a7b980b7c3-down", lineId: "line-54a7b980b7c3", routeShortName: "ITX-청춘", directionName: "용산" },
      { id: "route-line-54a7b980b7c3-up", lineId: "line-54a7b980b7c3", routeShortName: "ITX-청춘", directionName: "춘천" },
    ],
  );

  assert.equal(rows.transitTrips.length, source.transitTrips.length);
  assert.deepEqual(
    rows.transitTrips.map((trip) => trip.id),
    source.transitTrips.map((trip) => trip.id).sort(),
  );
  assert.equal(new Set(rows.transitTrips.map((trip) => trip.id)).size, rows.transitTrips.length);
  for (const trip of rows.transitTrips) {
    assert.equal(trip.serviceClass, "ITX_CHEONGCHUN");
    assert.equal(trip.servicePattern, "EXPRESS");
    assert.match(trip.serviceId, /^itx-cheongchun-(weekday|saturday|holiday)-kric$/u);
    assert.equal(trip.serviceDayStartSeconds, 0);
    assert.equal(typeof trip.trainNo, "string");
    assert.ok(trip.trainNo.length > 0);
  }

  assert.equal(rows.transitStopTimes.length, source.transitStopTimes.length);
  const sourceStopLineById = new Map(
    source.transitStopTimes.map((stop) => [`${stop.tripId}:${stop.stopSequence}`, stop.lineId]),
  );
  const outputStopLines = new Set();
  for (const stop of rows.transitStopTimes) {
    assert.equal(stop.lineId, sourceStopLineById.get(`${stop.tripId}:${stop.stopSequence}`));
    assert.equal(stop.pickupType, 0);
    assert.equal(stop.dropOffType, 0);
    outputStopLines.add(stop.lineId);
  }
  assert.equal(outputStopLines.has("line-54a7b980b7c3"), true);
  assert.equal(outputStopLines.has("line-6e39be0cb6e2"), true);
  const stopOrder = rows.transitStopTimes.map((stop) => `${stop.tripId}\u0000${String(stop.stopSequence).padStart(6, "0")}`);
  assert.deepEqual(stopOrder, [...stopOrder].sort());

  const clone = () => structuredClone(source);
  assert.throws(() => buildItxTimetableRows({ ...clone(), transitTrips: [] }, admitted), /ITX timetable source is invalid/u);
  assert.throws(() => buildItxTimetableRows({ ...clone(), serviceId: "SUBWAY" }, admitted), /ITX timetable source is invalid/u);
  const unknownService = clone();
  unknownService.transitTrips[0].serviceId = "holiday-other";
  assert.throws(() => buildItxTimetableRows(unknownService, admitted), /ITX timetable service(?: calendar)? is unsupported/u);
  const localPattern = clone();
  localPattern.transitTrips[0].servicePattern = "LOCAL";
  assert.throws(() => buildItxTimetableRows(localPattern, admitted), /ITX timetable trip must be EXPRESS/u);
  const invalidRoute = clone();
  invalidRoute.transitTrips[0].routeId = "route-bad";
  assert.throws(() => buildItxTimetableRows(invalidRoute, admitted), /ITX timetable route id is invalid/u);
  const duplicatedTrip = clone();
  duplicatedTrip.transitTrips.push({ ...duplicatedTrip.transitTrips[0] });
  assert.throws(() => buildItxTimetableRows(duplicatedTrip, admitted), /ITX timetable trip id is duplicated/u);

  const rollover2027 = clone();
  rollover2027.selectedServiceDates = { weekday: "20261230", saturday: "20270102", holiday: "20270103" };
  const rolloverRows = buildItxTimetableRows(rollover2027, admitted);
  const newYear2027 = rolloverRows.serviceCalendarDates.filter((row) => row.date === "20270101");
  assert.deepEqual(
    newYear2027.map(({ serviceId, exceptionType }) => ({ serviceId, exceptionType }))
      .sort((left, right) => left.serviceId.localeCompare(right.serviceId)),
    [
      { serviceId: "itx-cheongchun-holiday-kric", exceptionType: 1 },
      { serviceId: "itx-cheongchun-weekday-kric", exceptionType: 2 },
    ],
  );
});
