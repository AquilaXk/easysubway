import assert from "node:assert/strict";
import test from "node:test";

import { officialRowsByKey, svgKey } from "./molit-official-map-parsers.mjs";

function seoulMetroSource(stations) {
  return `var lines = ${JSON.stringify({
    "4": {
      attr: { "data-label": "4호선", "data-color": "#0099d1" },
      stations,
    },
  })};`;
}

test("서울교통공사 노선도 라벨 오프셋은 labelPos와 환승 마커를 반영한다", () => {
  const source = seoulMetroSource([
    { "data-coords": "1,2", "data-labelPos": "e", "data-marker": "normal", "station-nm": "가역", "station-cd": "401" },
    { "data-coords": "3,2", "data-labelPos": "w", "data-marker": "interchange", "station-nm": "나역", "station-cd": "402" },
    { "data-coords": "5,2", "data-labelPos": "s", "data-marker": "interchange", "station-nm": "다역", "station-cd": "403" },
    { "data-coords": "7,2", "data-labelPos": "n", "data-marker": "", "station-nm": "라역", "station-cd": "404" },
    { "data-coords": "9,2", "data-labelPos": "e", "data-marker": "@skip", "station-nm": "제외역", "station-cd": "405" },
  ]);
  const rows = officialRowsByKey({
    seoulMetroJs: source,
    humetroHtml: "",
    humetroCss: "",
    grtcHtml: "",
    dtroHtml: "",
    djtcHtml: "",
    djtcCss: "",
  });

  const row = (name) => rows.get(svgKey("01", "4호선", name));
  assert.deepEqual(
    [row("가역").labelDx, row("가역").labelDy],
    [14, 0],
  );
  assert.deepEqual(
    [row("나역").labelDx, row("나역").labelDy],
    [-20, 0],
  );
  assert.deepEqual(
    [row("다역").labelDx, row("다역").labelDy],
    [0, 22],
  );
  assert.deepEqual(
    [row("라역").labelDx, row("라역").labelDy],
    [0, -14],
  );
  assert.equal(row("제외역"), undefined);
  assert.equal(row("가역").x, 5);
  assert.equal(row("가역").y, 10);
});
