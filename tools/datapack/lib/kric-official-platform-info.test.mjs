import assert from "node:assert/strict";
import test from "node:test";

import {
  buildOfficialPlatformInfoMap,
  buildStationLineCrosswalk,
  formatOfficialPlatformInfo,
} from "./kric-official-platform-info.mjs";

const pack = {
  stations: [
    { id: "station-sadang", nameKo: "사당" },
    { id: "station-sangnoksu", nameKo: "상록수" },
    { id: "station-unknown", nameKo: "미상" },
  ],
  stationLines: [
    { stationId: "station-sadang", lineId: "seoul-2" },
    { stationId: "station-sadang", lineId: "seoul-4" },
    { stationId: "station-sangnoksu", lineId: "seoul-4" },
    { stationId: "station-unknown", lineId: "seoul-4" },
  ],
};

const rosters = {
  providerScopes: [
    { lineId: "seoul-2", mreaWideCd: "01", lnCd: "2" },
    { lineId: "seoul-4", mreaWideCd: "01", lnCd: "4" },
  ],
  rosters: [
    {
      mreaWideCd: "01",
      lnCd: "2",
      stations: [{ stinCd: "226", stinNm: "사당", railOprIsttCd: "S1", lnCd: "2" }],
    },
    {
      mreaWideCd: "01",
      lnCd: "4",
      stations: [
        { stinCd: "433", stinNm: "사당", railOprIsttCd: "S1", lnCd: "4" },
        { stinCd: "448", stinNm: "상록수", railOprIsttCd: "KR", lnCd: "4" },
        { stinCd: "999", stinNm: "미상", railOprIsttCd: "KR", lnCd: "4" },
      ],
    },
  ],
};

const snapshot = {
  platformRows: [
    { railOprIsttCd: "S1", lnCd: "2", stinCd: "226", plfNo: 1, updnDvCd: "1", plfTpNm: "상대식", plfCplFlg: "N", scrCharExt: "Y", sfFotExt: "Y" },
    { railOprIsttCd: "S1", lnCd: "2", stinCd: "226", plfNo: 2, updnDvCd: "2", plfTpNm: "상대식", plfCplFlg: "N", scrCharExt: "Y", sfFotExt: "Y" },
    { railOprIsttCd: "S1", lnCd: "4", stinCd: "433", plfNo: 1, updnDvCd: "1", plfTpNm: "섬식", plfCplFlg: "Y", scrCharExt: "Y", sfFotExt: "Y" },
    { railOprIsttCd: "KR", lnCd: "4", stinCd: "448", plfNo: 1, updnDvCd: "1", plfTpNm: "상대식", plfCplFlg: "Y", scrCharExt: "Y", sfFotExt: "Y" },
    { railOprIsttCd: "KR", lnCd: "4", stinCd: "448", plfNo: 2, updnDvCd: "2", plfTpNm: "상대식", plfCplFlg: "Y", scrCharExt: "Y", sfFotExt: "Y" },
    { railOprIsttCd: "KR", lnCd: "4", stinCd: "999", plfNo: 1, updnDvCd: "1", plfTpNm: null, plfCplFlg: "Y", scrCharExt: null, sfFotExt: null },
  ],
  toiletRows: [
    { railOprIsttCd: "S1", lnCd: "2", stinCd: "226", gateInotDvNm: "외" },
    { railOprIsttCd: "S1", lnCd: "4", stinCd: "433", gateInotDvNm: "외" },
    { railOprIsttCd: "S1", lnCd: "4", stinCd: "433", gateInotDvNm: "내" },
    { railOprIsttCd: "KR", lnCd: "4", stinCd: "448", gateInotDvNm: "내" },
  ],
};

test("buildStationLineCrosswalk matches station names and renamed aliases", () => {
  const crosswalk = buildStationLineCrosswalk({ pack, rosters });
  assert.equal(crosswalk.length, 4);
  assert.deepEqual(crosswalk.map((entry) => entry.stinCd), ["226", "433", "448", "999"]);
});

test("buildOfficialPlatformInfoMap uses official platform and toilet values", () => {
  const info = buildOfficialPlatformInfoMap({ pack, rosters, snapshot });

  assert.equal(
    formatOfficialPlatformInfo(info.get("station-sadang:seoul-2")),
    '{"oppositeCrossing":"N","platformType":"상대식","screenDoor":"Y","safetyGap":"Y","unloadDoor":"RIGHT","toiletGate":"OUTSIDE"}',
  );
  assert.equal(
    formatOfficialPlatformInfo(info.get("station-sadang:seoul-4")),
    '{"oppositeCrossing":"Y","platformType":"섬식","screenDoor":"Y","safetyGap":"Y","unloadDoor":"LEFT","toiletGate":"BOTH"}',
  );
  assert.equal(
    formatOfficialPlatformInfo(info.get("station-sangnoksu:seoul-4")),
    '{"oppositeCrossing":"Y","platformType":"상대식","screenDoor":"Y","safetyGap":"Y","unloadDoor":"RIGHT","toiletGate":"INSIDE"}',
  );
});

test("buildOfficialPlatformInfoMap hides unknown and mixed official fields", () => {
  const info = buildOfficialPlatformInfoMap({ pack, rosters, snapshot });
  assert.equal(formatOfficialPlatformInfo(info.get("station-unknown:seoul-4")), '{"oppositeCrossing":"Y"}');
});

test("formatOfficialPlatformInfo returns an empty object when no field is confirmed", () => {
  assert.equal(formatOfficialPlatformInfo({}), "{}");
});
