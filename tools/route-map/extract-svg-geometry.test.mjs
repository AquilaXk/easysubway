import assert from "node:assert/strict";
import test from "node:test";
import {
  removeTempDirWithRetries,
  stationLabelIdentity,
  TEMP_DIR_CLEANUP_RETRY_OPTIONS,
} from "./extract-svg-geometry.mjs";

function element(dataset) {
  return { dataset };
}

test("preserves explicit SVG station-label identity without inferring missing values", () => {
  const labels = [
    element({
      stationKey: "busan-101",
      station: "서면",
      line: "1",
      labelRole: "station",
    }),
    element({
      stationKey: "busan-201",
      station: "서면",
      line: "2",
      labelRole: "station",
    }),
    element({}),
  ];
  const expected = [
    { dataStationKey: "busan-101", dataStation: "서면", dataLine: "1", labelRole: "station" },
    { dataStationKey: "busan-201", dataStation: "서면", dataLine: "2", labelRole: "station" },
    { dataStationKey: "", dataStation: "", dataLine: "", labelRole: "" },
  ];

  assert.deepEqual(labels.map(stationLabelIdentity), expected);

  const serializedHelper = Function(`return (${stationLabelIdentity.toString()});`)();
  assert.deepEqual(labels.map(serializedHelper), expected);
});

test("removeTempDirWithRetries passes recursive force retry options to absorb Chrome profile ENOTEMPTY races", async () => {
  const calls = [];
  await removeTempDirWithRetries("/tmp/easysubway-route-map-test", {
    rmImpl: async (dir, opts) => {
      calls.push({ dir, opts });
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].dir, "/tmp/easysubway-route-map-test");
  assert.deepEqual(calls[0].opts, TEMP_DIR_CLEANUP_RETRY_OPTIONS);
  assert.equal(TEMP_DIR_CLEANUP_RETRY_OPTIONS.recursive, true);
  assert.equal(TEMP_DIR_CLEANUP_RETRY_OPTIONS.force, true);
  assert.ok(TEMP_DIR_CLEANUP_RETRY_OPTIONS.maxRetries >= 5);
  assert.ok(TEMP_DIR_CLEANUP_RETRY_OPTIONS.retryDelay >= 50);
});
