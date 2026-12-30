import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { candidateArtifactFreshness, productionStationExitFreshUntil } from "./build-datapack.mjs";

// #2473: production 팩의 stationExits가 spec.sourceSnapshots에 없는 원천(대구)을 인용해도
// 그 원천의 stationExitAdmissionEvidence 만료를 번들 freshUntil 계산에 반영하고, 증거가 없거나
// 스냅샷이 어긋나거나 이미 만료됐으면 실패한다.
const NOW = new Date("2026-12-24T00:00:00.000Z");
const DAEGU_SOURCE_ID = "daegu-transportation-route-map-positions";
const inventory = {
  sources: [
    {
      id: DAEGU_SOURCE_ID,
      stationExitAdmissionEvidence: {
        snapshotId: "daegu-route-map-1",
        freshUntil: "2027-07-24T03:00:00.000Z",
      },
    },
  ],
};
const packs = [{
  stationExits: [
    {
      id: "exit-daegu-1",
      stationId: "station-daegu-1",
      exitNumber: "1",
      sourceId: DAEGU_SOURCE_ID,
      sourceSnapshotId: "daegu-route-map-1",
    },
    {
      id: "exit-sangnoksu-1",
      stationId: "station-sangnoksu",
      exitNumber: "1",
      sourceId: "baseline-exit-source-capital",
      sourceSnapshotId: "baseline-exit-source-capital-20260619",
    },
  ],
}];

test("station exit 원천 신선도는 내부 기준 출구를 제외하고 승인 증거의 만료를 사용한다", () => {
  const result = productionStationExitFreshUntil(packs, inventory, [], NOW);
  assert.equal(result.freshUntil, "2027-07-24T03:00:00.000Z");
  assert.deepEqual(result.sources, [{
    sourceId: DAEGU_SOURCE_ID,
    sourceSnapshotId: "daegu-route-map-1",
    freshnessExpiresAt: "2027-07-24T03:00:00.000Z",
  }]);
  const baselineOnly = productionStationExitFreshUntil(
    [{ stationExits: [packs[0].stationExits[1]] }],
    { sources: [] },
    [],
    NOW,
  );
  assert.deepEqual(baselineOnly, { freshUntil: null, sources: [] });
});

test("station exit 원천 증거가 없거나 스냅샷이 어긋나거나 만료됐으면 실패한다", () => {
  assert.throws(() => productionStationExitFreshUntil(
    [{ stationExits: [{ ...packs[0].stationExits[0], sourceId: "unknown-exit-source" }] }],
    inventory,
    [],
    NOW,
  ), /production station exit evidence mismatch: unknown-exit-source/u);
  assert.throws(() => productionStationExitFreshUntil(
    [{ stationExits: [{ ...packs[0].stationExits[0], sourceSnapshotId: "other-snapshot" }] }],
    inventory,
    [],
    NOW,
  ), /production station exit evidence mismatch: daegu-transportation-route-map-positions/u);
  assert.throws(() => productionStationExitFreshUntil(
    packs,
    inventory,
    [],
    new Date("2027-07-24T03:00:00.000Z"),
  ), /production station exit evidence is stale: daegu-transportation-route-map-positions/u);
});

test("팩 만료는 station exit 원천 창도 포함하고 그 원천이 가장 이르면 결정 원천으로 남는다", () => {
  const stationExits = productionStationExitFreshUntil(packs, inventory, [], NOW);
  const laterCited = [{ snapshotId: "late", sourceClassId: "route_graph_topology", status: "FRESH", freshnessExpiresAt: "2028-01-01T00:00:00.000Z" }];
  const earlier = candidateArtifactFreshness({
    networkFreshUntil: "2027-06-01T00:00:00.000Z",
    timetable: { freshUntil: null, sources: [] },
    stationExits,
    citedSources: laterCited,
  });
  assert.equal(earlier.freshUntil, "2027-06-01T00:00:00.000Z");
  assert.deepEqual(earlier.decidedBy, [{ kind: "network" }]);
  const exitDecides = candidateArtifactFreshness({
    networkFreshUntil: "2027-06-01T00:00:00.000Z",
    timetable: { freshUntil: null, sources: [] },
    stationExits: {
      freshUntil: "2027-05-01T00:00:00.000Z",
      sources: [{ ...stationExits.sources[0], freshnessExpiresAt: "2027-05-01T00:00:00.000Z" }],
    },
    citedSources: laterCited,
  });
  assert.equal(exitDecides.freshUntil, "2027-05-01T00:00:00.000Z");
  assert.deepEqual(exitDecides.decidedBy, [{ kind: "station-exit", sourceId: DAEGU_SOURCE_ID, sourceSnapshotId: "daegu-route-map-1" }]);
});

test("현재 inventory의 승인 스냅샷과 spec 인용 원천으로 대구 출구 만료를 계산한다", async () => {
  const [sourceInventory, buildSpec] = await Promise.all([
    readFile(new URL("./source-inventory.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("./release/candidate-build-spec.json", import.meta.url), "utf8").then(JSON.parse),
  ]);
  const evidence = sourceInventory.sources.find(({ id }) => id === DAEGU_SOURCE_ID).stationExitAdmissionEvidence;
  const result = productionStationExitFreshUntil(
    [{ artifactKind: "production", stationExits: [{
      id: "exit-daegu-1",
      stationId: "station-daegu-1",
      exitNumber: "1",
      sourceId: DAEGU_SOURCE_ID,
      sourceSnapshotId: evidence.snapshotId,
    }] }],
    sourceInventory,
    buildSpec.sourceSnapshots,
    NOW,
  );
  assert.equal(result.freshUntil, evidence.freshUntil);
  assert.deepEqual(result.sources.map(({ sourceId }) => sourceId), [DAEGU_SOURCE_ID]);
  const earliestCited = Math.min(...buildSpec.sourceSnapshots.map(({ freshnessExpiresAt }) => Date.parse(freshnessExpiresAt)));
  assert.ok(Date.parse(result.freshUntil) > earliestCited);
});
