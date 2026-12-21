export function planRow(trainNumber, departure, arrival, departureAt, arrivalAt) {
  return {
    run_ymd: "20260713",
    trn_no: trainNumber,
    dptre_stn_cd: departure === "용산" ? "0104" : "140873",
    dptre_stn_nm: departure,
    arvl_stn_cd: arrival === "춘천" ? "140873" : "130126",
    arvl_stn_nm: arrival,
    trn_plan_dptre_dt: departureAt,
    trn_plan_arvl_dt: arrivalAt,
  };
}

export function infoRow(trainNumber, sequence, stationCode, stationName, arrivalAt, departureAt, overrides = {}) {
  return {
    run_ymd: "20260713",
    trn_no: trainNumber,
    trn_run_sn: sequence,
    stn_cd: stationCode,
    stn_nm: stationName,
    mrnt_cd: "GJ",
    mrnt_nm: "경춘선",
    uppln_dn_se_cd: Number(trainNumber) % 2 === 0 ? "U" : "D",
    stop_se_cd: "11",
    stop_se_nm: "여객승하차",
    trn_dptre_dt: departureAt,
    trn_arvl_dt: arrivalAt,
    ...overrides,
  };
}

export function apiResponse(rows, { totalCount = rows.length, pageNo = 1 } = {}) {
  return new Response(JSON.stringify({
    response: {
      header: { resultCode: "0", resultMsg: "NORMAL SERVICE." },
      body: {
        items: { item: rows },
        numOfRows: 1000,
        pageNo,
        totalCount,
      },
    },
  }), { status: 200, headers: { "content-type": "application/json" } });
}

export function fixtureRows() {
  return {
    plans: [
      planRow("02001", "용산", "춘천", "20260713060000", "20260713080000"),
      planRow("02002", "춘천", "청량리", "20260713070000", "20260713090000"),
    ],
    info: [
      infoRow("02001", 1, "0104", "용산", "20260713060000", "20260713060000"),
      infoRow("02001", 2, "130126", "청량리", "20260713062000", "20260713062100"),
      infoRow("02001", 3, "140701", "평내호평", "20260713071000", "20260713071100"),
      infoRow("02001", 4, "140873", "춘천", "20260713080000", "-"),
      infoRow("02002", 1, "140873", "춘천", "20260713070000", "20260713070000"),
      infoRow("02002", 2, "140701", "평내호평", "20260713074800", "20260713074900"),
      infoRow("02002", 3, "130126", "청량리", "20260713090000", "20260713090000"),
    ],
  };
}

export function trainNumberEvidence() {
  return {
    artifactKind: "tago-itx-cheongchun-roster-evidence",
    serviceId: "ITX_CHEONGCHUN",
    kricServiceDayCode: "8",
    serviceDate: "20260713",
    expectedOdCount: 2,
    completedOdCount: 2,
    failedOdCount: 0,
    stationSetHash: "b".repeat(64),
    odMatrixHash: "c".repeat(64),
    trainNumbers: ["02001", "02002"],
    itineraries: [
      {
        trainNumber: "02001",
        departureStationId: "station-b819702fa7d9",
        arrivalStationId: "station-dd14cfb89cbc",
        departureAt: "2026-07-13T06:21:00+09:00",
        arrivalAt: "2026-07-13T08:00:00+09:00",
      },
      {
        trainNumber: "02002",
        departureStationId: "station-dd14cfb89cbc",
        arrivalStationId: "station-b819702fa7d9",
        departureAt: "2026-07-13T07:00:00+09:00",
        arrivalAt: "2026-07-13T09:00:00+09:00",
      },
    ],
    evidenceHash: "a".repeat(64),
  };
}
