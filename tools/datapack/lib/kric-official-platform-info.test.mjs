import assert from "node:assert/strict";
import test from "node:test";

import {
  assertOfficialToiletSourceAdmitted,
  buildOfficialPlatformInfoMap,
  buildStationLineCrosswalk,
  formatOfficialPlatformInfo,
  isOfficialToiletSourceAdmitted,
  resolveOfficialPlatformInfoMap,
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

test("buildOfficialPlatformInfoMap omits toiletGate by default and includes normalized toiletGate when admitted", () => {
  const withoutToilet = buildOfficialPlatformInfoMap({ pack, rosters, snapshot });

  assert.equal(
    formatOfficialPlatformInfo(withoutToilet.get("station-sadang:seoul-2")),
    '{"oppositeCrossing":"N","platformType":"상대식","screenDoor":"Y","safetyGap":"Y","unloadDoor":"RIGHT"}',
  );
  assert.equal(
    formatOfficialPlatformInfo(withoutToilet.get("station-sadang:seoul-4")),
    '{"oppositeCrossing":"Y","platformType":"섬식","screenDoor":"Y","safetyGap":"Y","unloadDoor":"LEFT"}',
  );
  assert.equal(
    formatOfficialPlatformInfo(withoutToilet.get("station-sangnoksu:seoul-4")),
    '{"oppositeCrossing":"Y","platformType":"상대식","screenDoor":"Y","safetyGap":"Y","unloadDoor":"RIGHT"}',
  );
  assert.equal(formatOfficialPlatformInfo(withoutToilet.get("station-sadang:seoul-2")).includes("toiletGate"), false);

  const withToilet = buildOfficialPlatformInfoMap({ pack, rosters, snapshot, includeToiletGate: true });
  assert.equal(
    formatOfficialPlatformInfo(withToilet.get("station-sadang:seoul-2")),
    '{"oppositeCrossing":"N","platformType":"상대식","screenDoor":"Y","safetyGap":"Y","unloadDoor":"RIGHT","toiletGate":"OUTSIDE"}',
  );
  assert.equal(
    formatOfficialPlatformInfo(withToilet.get("station-sadang:seoul-4")),
    '{"oppositeCrossing":"Y","platformType":"섬식","screenDoor":"Y","safetyGap":"Y","unloadDoor":"LEFT","toiletGate":"BOTH"}',
  );
  assert.equal(
    formatOfficialPlatformInfo(withToilet.get("station-sangnoksu:seoul-4")),
    '{"oppositeCrossing":"Y","platformType":"상대식","screenDoor":"Y","safetyGap":"Y","unloadDoor":"RIGHT","toiletGate":"INSIDE"}',
  );
  assert.equal(
    formatOfficialPlatformInfo(withToilet.get("station-unknown:seoul-4")),
    '{"oppositeCrossing":"Y"}',
  );
});

test("buildOfficialPlatformInfoMap hides unknown and mixed official fields", () => {
  const info = buildOfficialPlatformInfoMap({ pack, rosters, snapshot });
  assert.equal(formatOfficialPlatformInfo(info.get("station-unknown:seoul-4")), '{"oppositeCrossing":"Y"}');
});

test("formatOfficialPlatformInfo returns an empty object when no field is confirmed", () => {
  assert.equal(formatOfficialPlatformInfo({}), "{}");
});

const admittedKoglToiletSource = {
  id: "kric-station-toilet",
  productionUseAllowed: true,
  capabilities: { facility: { productionUseAllowed: true } },
  admissionEvidence: { decision: "APPROVED" },
  license: {
    type: "KOGL-1",
    name: "공공누리 1유형",
    attribution: "국가철도공단 철도산업정보센터, 공공누리 제1유형(출처표시)",
    commercialUseAllowed: true,
    redistributionAllowed: true,
  },
};

test("resolveOfficialPlatformInfoMap includes toiletGate only when kric-station-toilet is admitted with KOGL-1 attribution", async () => {
  const platformOnlyInventory = {
    sources: [{
      id: "kric-station-platform",
      productionUseAllowed: true,
      capabilities: { facility: { productionUseAllowed: true } },
      admissionEvidence: { decision: "APPROVED" },
    }],
  };
  const admittedInventory = {
    sources: [...platformOnlyInventory.sources, structuredClone(admittedKoglToiletSource)],
  };
  const read = async (relative) => Buffer.from(JSON.stringify(
    relative.endsWith("route-rosters-20261001T050420765Z.json")
      ? { ...rosters, artifactKind: "kric-nationwide-route-rosters" }
      : {
          ...snapshot,
          artifactKind: "kric-nationwide-platform-toilet-snapshot",
          sourceIds: ["kric-station-platform", "kric-station-toilet"],
        },
  ));

  const resolvedWithToilet = await resolveOfficialPlatformInfoMap({ pack, sourceInventory: admittedInventory, read });
  assert.equal(
    resolvedWithToilet.get("station-sadang:seoul-2"),
    '{"oppositeCrossing":"N","platformType":"상대식","screenDoor":"Y","safetyGap":"Y","unloadDoor":"RIGHT","toiletGate":"OUTSIDE"}',
  );
  assert.equal(
    resolvedWithToilet.get("station-sadang:seoul-4"),
    '{"oppositeCrossing":"Y","platformType":"섬식","screenDoor":"Y","safetyGap":"Y","unloadDoor":"LEFT","toiletGate":"BOTH"}',
  );
  assert.equal(
    resolvedWithToilet.get("station-sangnoksu:seoul-4"),
    '{"oppositeCrossing":"Y","platformType":"상대식","screenDoor":"Y","safetyGap":"Y","unloadDoor":"RIGHT","toiletGate":"INSIDE"}',
  );

  // Without admitted toilet source, toiletGate stays omitted (fail-closed)
  const resolvedWithoutToilet = await resolveOfficialPlatformInfoMap({ pack, sourceInventory: platformOnlyInventory, read });
  assert.equal(
    resolvedWithoutToilet.get("station-sadang:seoul-2"),
    '{"oppositeCrossing":"N","platformType":"상대식","screenDoor":"Y","safetyGap":"Y","unloadDoor":"RIGHT"}',
  );

  // Without KOGL-1 attribution or with productionUseAllowed=false, toilet source is not admitted
  const noAttribution = structuredClone(admittedInventory);
  noAttribution.sources[1].license.attribution = "저작권표시";
  assert.equal(isOfficialToiletSourceAdmitted(noAttribution), false);
  assert.throws(() => assertOfficialToiletSourceAdmitted(noAttribution), /KOGL-1/);

  const unapprovedToilet = structuredClone(admittedInventory);
  unapprovedToilet.sources[1].productionUseAllowed = false;
  assert.equal(isOfficialToiletSourceAdmitted(unapprovedToilet), false);
  assert.throws(() => assertOfficialToiletSourceAdmitted(unapprovedToilet), /not admitted/);

  const unapprovedPlatform = structuredClone(admittedInventory);
  unapprovedPlatform.sources[0].productionUseAllowed = false;
  await assert.rejects(
    resolveOfficialPlatformInfoMap({ pack, sourceInventory: unapprovedPlatform, read }),
    /not admitted for production platform_info/,
  );
});
