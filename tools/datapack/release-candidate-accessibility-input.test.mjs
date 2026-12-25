import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

import { main as buildCandidateAccessibilityInput } from "./build-current-release-candidate-accessibility-input.mjs";
import { alignCandidateScheduleProvenance } from "./build-datapack.mjs";
import {
  retainPreAuthorityRideEdges,
  syncCanonicalAccessibilityEvidence,
} from "./apply-accessibility-evidence-to-bundled-pack.mjs";
import { candidatePinnedWorkspace } from "./test-fixtures/candidate-pinned-inputs.mjs";
import { sha256 } from "../lib/hash.mjs";

const root = resolve(new URL("../..", import.meta.url).pathname);
const BUILD_SPEC = "tools/datapack/release/candidate-build-spec.json";
const PREPARATION = "tools/datapack/release/nationwide-candidate-preparation.json";

function readRepoJson(relativePath) {
  return JSON.parse(readFileSync(resolve(root, relativePath), "utf8"));
}

// #866 PR-B: release-candidate 입력은 전국 후보 준비(nationwide-candidate-preparation.json)가
// sha로 결속한 전국 입력을 그대로 쓴다. 수도권 live chain 재생성(213 역-노선)을 거치지 않는다.
// 실데이터가 authority(D1: 환승 양끝 TRANSFER cell 닫힘)를 만족하지 못하면 이 테스트는 명시적으로 실패한다.
test("committed build spec으로 release-candidate accessibility input을 만들면 preparation이 결속한 전국 입력과 바이트가 같다", async () => {
  // #942: 후보 재현은 후보가 고정한 입력 바이트를 담은 작업 공간에서 한다(원천만 등록한 PR에서도 같은 결과).
  const { root: candidateRoot } = await candidatePinnedWorkspace();
  const buildSpec = readRepoJson(BUILD_SPEC);
  const preparation = readRepoJson(PREPARATION);
  const tmpDir = await mkdtemp(resolve(tmpdir(), "rc-accessibility-input-"));
  const outputs = {
    stationLine: resolve(tmpDir, "station-line-input.json"),
    routeEdge: resolve(tmpDir, "route-edge-input.json"),
    fixture: resolve(tmpDir, "candidate-fixture.json"),
    authority: resolve(tmpDir, "accessibility-authority.json"),
  };
  try {
    await buildCandidateAccessibilityInput([
      "--fixture", buildSpec.fixturePath,
      "--build-spec", BUILD_SPEC,
      "--station-line-output", outputs.stationLine,
      "--route-edge-output", outputs.routeEdge,
      "--fixture-output", outputs.fixture,
      "--authority-output", outputs.authority,
    ], { repositoryRoot: candidateRoot });

    const [stationLineBytes, routeEdgeBytes] = await Promise.all([
      readFile(outputs.stationLine),
      readFile(outputs.routeEdge),
    ]);
    const boundStationLineBytes = readFileSync(resolve(root, preparation.stationLineInput.path));
    const boundRouteEdgeBytes = readFileSync(resolve(root, preparation.routeEdgeInput.path));
    const stationLine = JSON.parse(stationLineBytes);
    const routeEdge = JSON.parse(routeEdgeBytes);
    assert.equal(stationLine.stationLines.length, JSON.parse(boundStationLineBytes).stationLines.length);
    assert.equal(routeEdge.routeEdges.length, JSON.parse(boundRouteEdgeBytes).routeEdges.length);
    assert.equal(sha256(stationLineBytes), preparation.stationLineInput.sha256);
    assert.equal(sha256(routeEdgeBytes), preparation.routeEdgeInput.sha256);
    assert.ok(stationLineBytes.equals(boundStationLineBytes));
    assert.ok(routeEdgeBytes.equals(boundRouteEdgeBytes));
    for (const candidate of [stationLine.candidate, routeEdge.candidate]) {
      assert.equal(candidate.candidateId, buildSpec.candidateId);
      assert.equal(candidate.sourceSetSha256, buildSpec.sourceSnapshotSetHash);
    }

    const fixture = JSON.parse(await readFile(outputs.fixture, "utf8"));
    const authority = JSON.parse(await readFile(outputs.authority, "utf8"));
    assert.equal(fixture.manifest.activePack.id, "nationwide");
    assert.deepEqual(fixture.packs.map(({ id }) => id), ["nationwide"]);
    const canonicalFixture = readRepoJson(buildSpec.fixturePath);
    const canonicalPack = canonicalFixture.packs.find(({ id }) => id === canonicalFixture.manifest.activePack.id);
    const [projectedPack] = fixture.packs;
    // 운영 release 투영이 정본의 승인된 시설 행(파일럿 2역-노선 정적 편의시설 5종·에스컬레이터 포함)을 누락하면 실패한다.
    assert.deepEqual(
      projectedPack.facilities.map(({ id }) => id).sort(),
      canonicalPack.facilities.map(({ id }) => id).sort(),
      "운영 release 투영이 정본 승인 시설 행을 누락했다",
    );
    const selectedAccessibilitySnapshotBySource = new Map(
      ["kric-station-convenience-standard", "seoul-metro-accessibility"].map((sourceId) => {
        const matches = buildSpec.sourceSnapshots.filter((row) => row.sourceId === sourceId);
        assert.equal(matches.length, 1, `buildSpec.sourceSnapshots must select exactly one ${sourceId} snapshot`);
        return [sourceId, matches[0].snapshotId];
      }),
    );
    const evidenceIdentity = (rows, resolveSnapshotId = (row) => row.sourceSnapshotId) => rows
      .map((row) => [
        row.stationId, row.lineId, row.facilityType, row.sourceId, row.evidenceKind, resolveSnapshotId(row),
      ].join("|"))
      .sort();
    // 운영 release 투영은 정본의 시설 증거 원천·종류를 보존하고, 재투영하는 서울 접근성 상태 probe는
    // buildSpec.sourceSnapshots가 선택한 스냅샷 ID로 바인딩한다.
    assert.deepEqual(
      evidenceIdentity(projectedPack.stationFacilityEvidence),
      evidenceIdentity(canonicalPack.stationFacilityEvidence, (row) => (
        row.sourceId === "seoul-metro-accessibility" && row.facilityType === "ACCESSIBILITY_STATUS_PROBE"
          ? selectedAccessibilitySnapshotBySource.get("seoul-metro-accessibility")
          : row.sourceSnapshotId
      )),
      "운영 release 투영이 정본 시설 증거 원천·종류 또는 후보 선택 스냅샷 바인딩을 바꿨다",
    );
    assert.equal(authority.buildInput.stationLineInputSha256, preparation.stationLineInput.sha256);
    assert.equal(authority.buildInput.routeEdgeInputSha256, preparation.routeEdgeInput.sha256);
    const nonRide = routeEdge.routeEdges.filter(({ edgeType }) => edgeType !== "RIDE");
    assert.equal(authority.edgeCounts.total, nonRide.length);
    assert.equal(authority.edges.length, nonRide.length);
    // #866 PR-C: 삭제한 "합성 current public successor" 테스트가 수도권 사본으로 보던 authority 불변식을 실데이터
    // 전국 입력에 건다. ENTRY/EXIT가 없고, authority cell은 모두 TRANSFER이며 그 집합은 환승 간선 끝점 집합과 같다.
    assert.equal(routeEdge.routeEdges.some(({ edgeType }) => edgeType === "ENTRY" || edgeType === "EXIT"), false);
    assert.ok(nonRide.length > 0);
    assert.ok(nonRide.every(({ edgeType }) => edgeType.endsWith("_TRANSFER")));
    const authorityCells = authority.edges.flatMap(({ requiredCells }) => requiredCells);
    assert.ok(authorityCells.every(({ domain }) => domain === "TRANSFER"));
    assert.deepEqual(
      [...new Set(authorityCells.map(({ stationId, lineId }) => `${stationId}:${lineId}`))].sort(),
      [...new Set(nonRide.flatMap(({ fromNodeId, toNodeId }) => [fromNodeId, toNodeId]))].sort(),
    );
    assert.equal(fixture.packs[0].networkEdges.length, routeEdge.routeEdges.length);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

function productionFixture({ activePack, packIds }) {
  return {
    manifest: { channel: "production", ...(activePack === undefined ? {} : { activePack }) },
    packs: packIds.map((id) => ({
      id,
      version: "1",
      networkEdges: [
        { id: `${id}-ride`, edgeType: "RIDE" },
        { id: `${id}-entry`, edgeType: "ENTRY" },
      ],
    })),
  };
}

const UNRESOLVED_ACTIVE_PACKS = [
  ["activePack이 없으면", { activePack: undefined, packIds: ["nationwide"] }],
  ["activePack.id가 packs에 없으면", { activePack: { id: "capital", version: "1" }, packIds: ["nationwide"] }],
  ["activePack.id가 두 팩과 맞으면", { activePack: { id: "nationwide", version: "1" }, packIds: ["nationwide", "nationwide"] }],
];

for (const [label, shape] of UNRESOLVED_ACTIVE_PACKS) {
  test(`retainPreAuthorityRideEdges: ${label} 오류로 드러낸다`, () => {
    assert.throws(
      () => retainPreAuthorityRideEdges(productionFixture(shape), "projected"),
      /current projected pre-authority edge contract is invalid/u,
    );
  });

  test(`syncCanonicalAccessibilityEvidence: ${label} 오류로 드러낸다`, () => {
    assert.throws(
      () => syncCanonicalAccessibilityEvidence(productionFixture(shape), { sourceInventory: [] }),
      /canonical capital pack is missing/u,
    );
  });
}

test("retainPreAuthorityRideEdges는 manifest.activePack.id로 고른 팩의 RIDE 간선만 남긴다", () => {
  const fixture = productionFixture({ activePack: { id: "nationwide", version: "1" }, packIds: ["nationwide"] });
  retainPreAuthorityRideEdges(fixture, "projected");
  assert.deepEqual(fixture.packs[0].networkEdges, [{ id: "nationwide-ride", edgeType: "RIDE" }]);
});

test("#3036 syncCanonicalAccessibilityEvidence는 reviewed 역-노선의 접근성 행만 바꾸고 같은 역 다른 노선 행은 남긴다", () => {
  const kric = "kric-station-convenience-standard";
  const facility = (lineId, id) => ({ id, stationId: "station-sadang", lineId, type: "ELEVATOR", sourceId: kric });
  const evidence = (lineId, evidenceKind) => ({ stationId: "station-sadang", lineId, facilityType: "ELEVATOR", evidenceKind, sourceId: kric });
  const reviewedSources = ["seoul-metro-accessibility", kric].map((id) => ({ id, updatedAt: "reviewed" }));
  const canonical = {
    manifest: { activePack: { id: "nationwide", version: "1" } },
    packs: [{
      id: "nationwide",
      facilities: [facility("seoul-2", "line-2-elevator"), facility("seoul-4", "line-4-elevator-old")],
      stationFacilityEvidence: [evidence("seoul-2", "EXISTS"), evidence("seoul-4", "EXISTS")],
      networkEdges: [],
      stationExits: [],
      sourceInventory: reviewedSources.map(({ id }) => ({ id, updatedAt: "canonical" })),
      minimumTableRows: {},
    }],
  };
  syncCanonicalAccessibilityEvidence(canonical, {
    facilities: [facility("seoul-4", "line-4-elevator-reviewed")],
    stationFacilityEvidence: [{ ...evidence("seoul-4", "EXISTS"), reviewed: true }],
    networkEdges: [],
    sourceInventory: reviewedSources,
  });
  const [pack] = canonical.packs;
  assert.deepEqual(pack.facilities.map(({ id }) => id), ["line-2-elevator", "line-4-elevator-reviewed"]);
  assert.deepEqual(pack.stationFacilityEvidence.map(({ lineId, reviewed }) => `${lineId}:${reviewed === true}`), ["seoul-2:false", "seoul-4:true"]);
});

test("syncCanonicalAccessibilityEvidence는 reviewedPack에 없는 정적 편의시설 5종과 에스컬레이터 전용 원천 행·증거를 보존한다", () => {
  const kric = "kric-station-convenience-standard";
  const escalator = "kric-station-escalator-detailed";
  const reviewedSources = ["seoul-metro-accessibility", kric].map((id) => ({ id, updatedAt: "reviewed" }));
  const facility = (type, sourceId, id) => ({ id, stationId: "station-sadang", lineId: "seoul-4", type, sourceId });
  const evidence = (facilityType, sourceId, evidenceKind) => ({
    stationId: "station-sadang", lineId: "seoul-4", facilityType, sourceId, evidenceKind,
  });
  const convenienceTypes = ["TOILET", "ACCESSIBLE_TOILET", "CUSTOMER_CENTER", "NURSING_ROOM", "WHEELCHAIR_CHARGER"];
  const canonicalFacilities = [
    facility("ELEVATOR", kric, "canonical-elevator"),
    facility("ESCALATOR", escalator, "canonical-escalator"),
    ...convenienceTypes.map((type) => facility(type, kric, `canonical-${type.toLowerCase()}`)),
  ];
  const canonicalEvidence = [
    evidence("ELEVATOR", kric, "EXISTS"),
    evidence("ESCALATOR", escalator, "EXISTS"),
    ...convenienceTypes.map((type) => evidence(type, kric, "EXISTS")),
  ];
  const canonical = {
    manifest: { activePack: { id: "nationwide", version: "1" } },
    packs: [{
      id: "nationwide",
      facilities: canonicalFacilities,
      stationFacilityEvidence: canonicalEvidence,
      networkEdges: [],
      stationExits: [],
      sourceInventory: reviewedSources.map(({ id }) => ({ id, updatedAt: "canonical" })),
      minimumTableRows: {},
    }],
  };
  syncCanonicalAccessibilityEvidence(canonical, {
    facilities: [facility("ELEVATOR", kric, "reviewed-elevator")],
    stationFacilityEvidence: [
      evidence("ELEVATOR", kric, "EXISTS"),
      evidence("ESCALATOR", kric, "UNKNOWN"),
      evidence("WHEELCHAIR_LIFT", kric, "NOT_EXISTS"),
    ],
    networkEdges: [],
    sourceInventory: reviewedSources,
  });
  const [pack] = canonical.packs;
  assert.deepEqual(pack.facilities.map(({ id }) => id).sort(), [
    ...convenienceTypes.map((type) => `canonical-${type.toLowerCase()}`),
    "canonical-escalator",
    "reviewed-elevator",
  ].sort());
  const evidenceByKey = new Map(pack.stationFacilityEvidence.map((row) => [
    `${row.lineId}:${row.facilityType}`, row,
  ]));
  assert.equal(evidenceByKey.get("seoul-4:ESCALATOR")?.sourceId, escalator);
  assert.equal(evidenceByKey.get("seoul-4:ESCALATOR")?.evidenceKind, "EXISTS");
  assert.equal(evidenceByKey.get("seoul-4:ELEVATOR")?.sourceId, kric);
  for (const type of convenienceTypes) {
    assert.equal(evidenceByKey.get(`seoul-4:${type}`)?.evidenceKind, "EXISTS");
  }
  assert.equal(pack.stationFacilityEvidence.length, canonicalEvidence.length + 1);
});

test("syncCanonicalAccessibilityEvidence는 서울 접근성 상태 probe 스냅샷을 reviewedPack 기준으로 갱신하면서 보존 행 스냅샷을 유지한다", () => {
  const kric = "kric-station-convenience-standard";
  const escalator = "kric-station-escalator-detailed";
  const seoul = "seoul-metro-accessibility";
  const reviewedSources = [seoul, kric].map((id) => ({ id, updatedAt: "reviewed" }));
  const evidence = (facilityType, sourceId, evidenceKind, sourceSnapshotId) => ({
    stationId: "station-sadang", lineId: "seoul-4", facilityType, sourceId, evidenceKind, sourceSnapshotId,
  });
  const canonical = {
    manifest: { activePack: { id: "nationwide", version: "1" } },
    packs: [{
      id: "nationwide",
      facilities: [],
      stationFacilityEvidence: [
        evidence("ACCESSIBILITY_STATUS_PROBE", seoul, "EXISTS", "seoul-metro-accessibility-20261224T090906914Z"),
        evidence("ESCALATOR", escalator, "EXISTS", "kric-station-escalator-detailed-20261225T134015061Z"),
        evidence("TOILET", kric, "EXISTS", "kric-station-convenience-standard-20261225T195227803Z"),
      ],
      networkEdges: [],
      stationExits: [],
      sourceInventory: reviewedSources.map(({ id }) => ({ id, updatedAt: "canonical" })),
      minimumTableRows: {},
    }],
  };
  syncCanonicalAccessibilityEvidence(canonical, {
    facilities: [],
    stationFacilityEvidence: [
      evidence("ACCESSIBILITY_STATUS_PROBE", seoul, "EXISTS", "seoul-metro-accessibility-20261225T212644736Z"),
      evidence("ESCALATOR", kric, "UNKNOWN", "kric-station-convenience-standard-20261225T195227803Z"),
    ],
    networkEdges: [],
    sourceInventory: reviewedSources,
  });
  const byType = new Map(canonical.packs[0].stationFacilityEvidence.map((row) => [row.facilityType, row]));
  assert.equal(byType.get("ACCESSIBILITY_STATUS_PROBE")?.sourceSnapshotId, "seoul-metro-accessibility-20261225T212644736Z");
  assert.equal(byType.get("ESCALATOR")?.sourceId, escalator);
  assert.equal(byType.get("ESCALATOR")?.sourceSnapshotId, "kric-station-escalator-detailed-20261225T134015061Z");
  assert.equal(byType.get("TOILET")?.sourceSnapshotId, "kric-station-convenience-standard-20261225T195227803Z");
});

test("#3036 syncCanonicalAccessibilityEvidence는 networkEdges의 3-segment/hub 역 노드를 건너뛰지 않고 대상 역-노선으로 인식한다", () => {
  const kric = "kric-station-convenience-standard";
  const facility = (stationId, lineId, id) => ({ id, stationId, lineId, type: "ELEVATOR", sourceId: kric });
  const evidence = (stationId, lineId, evidenceKind) => ({ stationId, lineId, facilityType: "ELEVATOR", evidenceKind, sourceId: kric });
  const reviewedSources = ["seoul-metro-accessibility", kric].map((id) => ({ id, updatedAt: "reviewed" }));
  const canonical = {
    manifest: { activePack: { id: "nationwide", version: "1" } },
    packs: [{
      id: "nationwide",
      facilities: [
        facility("station-sadang", "seoul-2", "sadang-line-2"),
        facility("station-sadang", "seoul-4", "sadang-line-4-stale"),
        facility("station-sangnoksu", "seoul-4", "sangnoksu-line-4-stale"),
      ],
      stationFacilityEvidence: [
        evidence("station-sadang", "seoul-2", "EXISTS"),
        evidence("station-sadang", "seoul-4", "EXISTS"),
        evidence("station-sangnoksu", "seoul-4", "EXISTS"),
      ],
      networkEdges: [],
      stationExits: [],
      sourceInventory: reviewedSources.map(({ id }) => ({ id, updatedAt: "canonical" })),
      minimumTableRows: {},
    }],
  };
  syncCanonicalAccessibilityEvidence(canonical, {
    facilities: [],
    stationFacilityEvidence: [],
    networkEdges: [
      {
        id: "edge-entry-sangnoksu",
        edgeType: "ENTRY",
        lineId: "seoul-4",
        fromNodeId: "station-sangnoksu",
        toNodeId: "station-sangnoksu",
        sourceId: "seoul-metro-accessibility",
      },
      {
        id: "edge-ride-sadang",
        edgeType: "RIDE",
        fromNodeId: "station-sadang:seoul-4:EXPRESS",
        toNodeId: "station-sadang:seoul-4:LOCAL",
        sourceId: "seoul-metro-accessibility",
      },
    ],
    sourceInventory: reviewedSources,
  });
  const [pack] = canonical.packs;
  assert.deepEqual(pack.facilities.map(({ id }) => id), ["sadang-line-2"]);
  assert.deepEqual(pack.stationFacilityEvidence.map(({ stationId, lineId }) => `${stationId}:${lineId}`), ["station-sadang:seoul-2"]);

  assert.throws(
    () => syncCanonicalAccessibilityEvidence(structuredClone(canonical), {
      facilities: [],
      stationFacilityEvidence: [],
      networkEdges: [{ id: "edge-unscoped", edgeType: "ENTRY", fromNodeId: "station-sadang", toNodeId: "station-sadang" }],
      sourceInventory: reviewedSources,
    }),
    /reviewed networkEdge station-line node is invalid: edge-unscoped/,
  );
});

test("alignCandidateScheduleProvenance는 후보 spec과 inventory가 일치하는 승인 스냅샷에만 선행 시간표 provenance를 정렬하고 불일치·미승인은 fail-closed로 유지한다", () => {
  const baseInput = {
    scheduleProvenance: {
      sourceId: "kric-subway-timetable",
      sourceSnapshotId: "kric-subway-timetable-line4-pilot-20261213",
      providerRecordHash: "b".repeat(64),
      evidenceHash: "c".repeat(64),
      retrievedAt: "2026-12-13T18:52:14.258Z",
    },
  };
  const inventory = {
    sources: [{
      id: "kric-subway-timetable",
      admissionEvidence: {
        decision: "APPROVED",
        snapshotId: "kric-subway-timetable-line4-pilot-20261204",
        rawSha256: "1".repeat(64),
        adminReviewRecordHash: "2".repeat(64),
        approvedAt: "2026-10-01T04:01:42.000Z",
        reverifiedFromSnapshotIds: ["kric-subway-timetable-line4-pilot-20261001"],
      },
    }],
  };
  const buildSpec = {
    sourceSnapshots: [{
      sourceId: "kric-subway-timetable",
      snapshotId: "kric-subway-timetable-line4-pilot-20261204",
      retrievedAt: "2026-12-04T00:00:00.000Z",
    }],
  };

  const aligned = alignCandidateScheduleProvenance(baseInput, inventory, buildSpec);
  assert.deepEqual(aligned.scheduleProvenance, {
    sourceId: "kric-subway-timetable",
    sourceSnapshotId: "kric-subway-timetable-line4-pilot-20261204",
    providerRecordHash: "1".repeat(64),
    evidenceHash: "2".repeat(64),
    retrievedAt: "2026-12-04T00:00:00.000Z",
  });

  // 이미 reverifiedFromSnapshotIds에 포함된 provenance는 변경하지 않는다.
  const reverifiedInput = {
    scheduleProvenance: { ...baseInput.scheduleProvenance, sourceSnapshotId: "kric-subway-timetable-line4-pilot-20261001" },
  };
  assert.equal(alignCandidateScheduleProvenance(reverifiedInput, inventory, buildSpec), reverifiedInput);

  // buildSpec과 inventory가 어긋나면 정렬하지 않고 원본을 유지한다(fail-closed).
  const mismatchedSpec = {
    sourceSnapshots: [{ sourceId: "kric-subway-timetable", snapshotId: "kric-subway-timetable-line4-pilot-20261201" }],
  };
  assert.equal(alignCandidateScheduleProvenance(baseInput, inventory, mismatchedSpec), baseInput);

  // 미승인 admission도 정렬하지 않고 원본을 유지한다(fail-closed).
  const unapprovedInventory = structuredClone(inventory);
  unapprovedInventory.sources[0].admissionEvidence.decision = "PENDING";
  assert.equal(alignCandidateScheduleProvenance(baseInput, unapprovedInventory, buildSpec), baseInput);
});
