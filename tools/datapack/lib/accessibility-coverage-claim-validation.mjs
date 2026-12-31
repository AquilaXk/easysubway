import { sha256 as digest } from "../../lib/hash.mjs";
import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { observedBusanAccessibilityRows } from "../collect-busan-accessibility.mjs";
import { observedDaeguAccessibleToiletRows } from "../collect-daegu-accessibility.mjs";
import {
  KRIC_PRESENT_RESULT_CODE,
  kricFacilityStatusState,
  kricQueryResultCode,
  kricRowsOfType,
  kricStationContexts,
} from "./kric-standard-facilities.mjs";
import { cleanRegionalStationName, regionalProviderStationNameKey } from "./regional-station-name.mjs";

export const ABSENCE_EVIDENCE_MODES = new Set([
  "EXPLICIT_ZERO",
  "EXHAUSTIVE_LIST",
  "EXHAUSTIVE_LIST_WITH_UNVERIFIED_EVIDENCE_BLOCKED",
]);

// 지역 공식 접근성 원천(register-regional-accessibility.mjs)의 snapshot 종류별 claim 재계산 규칙.
// facilityTypes는 원천이 실제로 제공하는 count 열만 담는다. 대전·광주 원천에는 휠체어리프트 열이 없다.
// absenceEvidenceMode는 원문에 명시된 0만 부재로 인정할 때의 모드이며, claim마다 원문 값을 다시 확인한다.
export const REGIONAL_ACCESSIBILITY_SNAPSHOTS = new Map([
  ["busan-accessibility-snapshot", {
    sourceId: "busan-transportation-accessibility",
    facilityTypes: { ELEVATOR: ["el_i", "el_o"], ESCALATOR: ["es"], WHEELCHAIR_LIFT: ["wl_i", "wl_o"], TOILET: ["toilet"] },
    recordFields: ["wl_i", "wl_o", "el_i", "el_o", "es"],
    // 편의시설 전용 행은 공식 원문의 별도 열(toilet_gubun)을 같은 규칙으로 해시한다.
    typeHashSpec: { TOILET: { fields: ["toilet_gubun"], source: "observed" } },
    absenceEvidenceMode: "EXPLICIT_ZERO",
  }],
  ["daegu-accessibility-snapshot", {
    sourceId: "daegu-transportation-accessibility",
    facilityTypes: {
      ELEVATOR: ["elevator"], ESCALATOR: ["escalator"], WHEELCHAIR_LIFT: ["wheelchair_lift"], ACCESSIBLE_TOILET: ["accessible_toilet"],
    },
    recordFields: ["elevator", "escalator", "wheelchair_lift"],
    // 장애인화장실은 보존 원문 CSV에서 재파싱한 count만 해시에 넣는다.
    typeHashSpec: { ACCESSIBLE_TOILET: { fields: [], source: "row" } },
    absenceEvidenceMode: "EXPLICIT_ZERO",
  }],
  ["daejeon-accessibility-snapshot", {
    sourceId: "daejeon-transportation-accessibility",
    facilityTypes: { ELEVATOR: ["elevator"], ESCALATOR: ["escalator"] },
    recordFields: ["elevator", "escalator", "wheelchair_lift"],
    absenceEvidenceMode: null,
  }],
  ["gwangju-accessibility-snapshot", {
    sourceId: "gwangju-transportation-accessibility",
    facilityTypes: { ELEVATOR: ["elevator"], ESCALATOR: ["escalator"] },
    recordFields: ["elevator", "escalator", "wheelchair_lift"],
    absenceEvidenceMode: null,
  }],
]);

export { digest };

export function validateSource(source, snapshotsByIdentity, policiesByIdentity, evaluatedMillis, violations) {
  const evidence = source.accessibilityAdmissionEvidence;
  const registration = source.registrationEvidence;
  if (source.productionUseAllowed !== true
    || source.license?.redistributionAllowed !== true
    || typeof source.license?.attribution !== "string"
    || source.license.attribution.trim() === "") {
    violations.license.push(`${source.id}:LICENSE_NOT_REDISTRIBUTABLE`);
  }
  if (!evidence && !registration) {
    violations.snapshot.push(`${source.id}:SNAPSHOT_IDENTITY_MISSING`);
    return;
  }
  const regionalSnapshot = snapshotsByIdentity.get(`${source.id}\0${evidence?.snapshotId}`);
  if (evidence && regionalAccessibilitySnapshot(regionalSnapshot)) {
    validateRegionalSource(source, regionalSnapshot, policiesByIdentity, evaluatedMillis, violations);
    return;
  }
  if (evidence && (!isSha256Hex(evidence.licenseEvidenceHash)
    || evidence.licenseEvidenceHash !== source.admissionEvidence?.licenseEvidenceHash)) {
    violations.license.push(`${source.id}:LICENSE_EVIDENCE_MISMATCH`);
  }
  if (evidence && (evidence.decision !== "APPROVED" || evidence.productionUseAllowed !== true)) {
    violations.provenance.push(`${source.id}:ACCESSIBILITY_ADMISSION_NOT_APPROVED`);
  }
  if (registration && (source.admissionEvidence?.decision !== "APPROVED"
    || source.admissionEvidence?.adminReviewRecordHash !== registration.adminReviewRecordHash)) {
    violations.provenance.push(`${source.id}:REGISTERED_ACCESSIBILITY_ADMISSION_NOT_APPROVED`);
  }
  const snapshotId = evidence?.snapshotId ?? registration?.snapshotId;
  const snapshot = snapshotsByIdentity.get(`${source.id}\0${snapshotId}`);
  const capturedMillis = Date.parse(snapshot?.capturedAt ?? evidence?.capturedAt);
  const observedMillis = Date.parse(snapshot?.observedAt ?? evidence?.observedAt);
  const freshUntilMillis = Date.parse(snapshot?.freshUntil ?? evidence?.freshUntil);
  if (!Number.isFinite(capturedMillis)
    || !Number.isFinite(observedMillis)
    || !Number.isFinite(freshUntilMillis)
    || capturedMillis > evaluatedMillis
    || observedMillis > evaluatedMillis) {
    violations.freshness.push(`${source.id}:SNAPSHOT_TIME_INVALID`);
  }
  if (evidence && (!snapshot || [
    "snapshotPath",
    "capturedAt",
    "observedAt",
    "freshUntil",
    "rawSha256",
    "contentSha256",
    "schemaFingerprint",
    "snapshotFileSha256",
    "absenceEvidenceMode",
  ].some((key) => snapshot[key] !== evidence[key])
    || !isSha256Hex(evidence.rawSha256)
    || !isSha256Hex(evidence.contentSha256))) {
    violations.snapshot.push(`${source.id}:SNAPSHOT_IDENTITY_MISMATCH`);
  }
  if (registration && (!snapshot
    || registration.sourceId !== source.id
    || registration.snapshotId !== snapshot.snapshotId
    || registration.snapshotFileSha256 !== snapshot.snapshotFileSha256
    || registration.snapshotRawSha256 !== snapshot.rawSha256
    || registration.contentSha256 !== snapshot.contentSha256
    || registration.normalizedSchemaFingerprint !== snapshot.schemaFingerprint
    || registration.claimBindingsSha256 !== snapshot.claimBindingsSha256
    || registration.rowCount !== snapshot.rowCount
    || registration.coverageCount !== snapshot.stationCount
    || registration.claimBindingCount !== snapshot.claimBindings?.length
    || !isSha256Hex(registration.rawObjectSha256)
    || !isSha256Hex(registration.adminReviewRecordHash))) {
    violations.snapshot.push(`${source.id}:REGISTERED_SNAPSHOT_IDENTITY_MISMATCH`);
  }
  const policy = policiesByIdentity.get(`${source.id}\0${snapshotId}`);
  if (!policy
    || policy.snapshotStatus !== "LOCKED"
    || policy.fetchStatus !== "SUCCESS"
    || policy.schemaStatus !== "PASS"
    || policy.licenseStatus !== "PASS"
    || policy.redistributionAllowed !== true
    || policy.credentialRedacted !== true
    || (registration && (policy.rawObjectUri !== registration.rawObjectUri
      || policy.rawSha256 !== registration.rawObjectSha256
      || policy.contentSha256 !== registration.contentSha256
      || policy.schemaFingerprint !== registration.normalizedSchemaFingerprint
      || policy.claimBindingsSha256 !== registration.claimBindingsSha256
      || policy.adminReviewRecordHash !== registration.adminReviewRecordHash
      || policy.rawReceipt?.snapshotFileSha256 !== registration.snapshotFileSha256
      || policy.rawReceipt?.snapshotRawSha256 !== registration.snapshotRawSha256
      || policy.freshnessExpiresAt !== snapshot?.freshUntil))) {
    violations.snapshot.push(`${source.id}:SNAPSHOT_POLICY_MISMATCH`);
  } else if (!Number.isFinite(Date.parse(policy.freshnessExpiresAt))
    || evaluatedMillis >= Date.parse(policy.freshnessExpiresAt)) {
    violations.freshness.push(`${source.id}:SNAPSHOT_STALE`);
  }
}

export function validateClaim(artifact, claim, sources, snapshotsByIdentity, violations) {
  const claimId = `${artifact.artifactId}:${claim.stationId}|${claim.lineId ?? ""}|${claim.facilityType}|${claim.domain}`;
  const source = sources.get(claim.sourceId);
  const evidence = source?.accessibilityAdmissionEvidence;
  const expectedSnapshotId = evidence?.snapshotId ?? source?.registrationEvidence?.snapshotId;
  const provenanceMissing = !source
    || !claim.sourceId
    || claim.sourceSnapshotId !== expectedSnapshotId
    || !isSha256Hex(claim.providerRecordHash)
    || !isSha256Hex(claim.evidenceHash);
  let valid = true;
  if (provenanceMissing) {
    violations.provenance.push(`${claimId}:PROVENANCE_MISSING`);
    valid = false;
  } else {
    const snapshot = snapshotsByIdentity.get(`${claim.sourceId}\0${claim.sourceSnapshotId}`);
    if (!claimMatchesSnapshot(snapshot, claim, artifact.stationLines)) {
      violations.provenance.push(`${claimId}:CLAIM_SNAPSHOT_BINDING_MISMATCH`);
      valid = false;
    }
  }
  if (placeholderHash(claim.providerRecordHash) || placeholderHash(claim.evidenceHash)) {
    violations.placeholder.push(`${claimId}:EVIDENCE_HASH_PLACEHOLDER`);
    valid = false;
  }
  if (claim.evidenceKind === "NOT_EXISTS"
    && !ABSENCE_EVIDENCE_MODES.has(absenceEvidenceModeFor(source, snapshotForClaim(snapshotsByIdentity, claim)))) {
    violations.absenceEvidence.push(`${claimId}:ABSENCE_EVIDENCE_MISSING`);
    valid = false;
  }
  return valid;
}

function snapshotForClaim(snapshotsByIdentity, claim) {
  return snapshotsByIdentity.get(`${claim.sourceId}\0${claim.sourceSnapshotId}`);
}

// 목록에 없는 유형의 NOT_EXISTS·UNKNOWN 증거는 생산 규칙(kricFacilityStatusState)을 같은 역의 조회와 artifact의 역-노선에
// 다시 적용해 상태와 의미가 같고 hash가 (snapshot, 조회 tuple, 유형, 상태)에서 다시 계산될 때만 결속한다.
// 역-노선 표가 없는 artifact는 형제 역-노선 조회 여부를 확인할 수 없으므로 결속하지 않는다.
function kricStatusClaimMatchesQuery(snapshot, query, claim, stationLines) {
  if (!Array.isArray(stationLines)) return false;
  const atClaimStation = ({ stationId }) => stationId === claim.stationId;
  const stationContext = kricStationContexts(snapshot, snapshot.queries.filter(atClaimStation), stationLines.filter(atClaimStation))
    .get(claim.stationId);
  const expected = kricFacilityStatusState(claim.facilityType, stationContext);
  const tuple = { railOprIsttCd: query.railOprIsttCd, lnCd: query.lnCd, stinCd: query.stinCd };
  return kricQueryResultCode(query, snapshot) === KRIC_PRESENT_RESULT_CODE
    && claim.evidenceKind === expected.evidenceKind
    && claim.statusMeaning === expected.statusMeaning
    && query.providerRecordHash === claim.providerRecordHash
    && digest(JSON.stringify({
      snapshotId: snapshot.snapshotId,
      query: tuple,
      type: claim.facilityType,
      evidenceKind: expected.evidenceKind,
    })) === claim.evidenceHash;
}

function claimMatchesSnapshot(snapshot, claim, stationLines) {
  if (!snapshot) return false;
  if (regionalAccessibilitySnapshot(snapshot)) return regionalClaimMatchesSnapshot(snapshot, claim);
  if (Array.isArray(snapshot.claimBindings)) {
    return snapshot.claimBindings.some((binding) => [
      "stationId", "lineId", "facilityType", "providerRecordHash", "evidenceHash",
    ].every((field) => binding[field] === claim[field]));
  }
  if (snapshot.artifactKind === "kric-accessibility-snapshot") return kricClaimMatchesSnapshot(snapshot, claim, stationLines);
  if (snapshot.artifactKind === "seoul-accessibility-snapshot") return seoulClaimMatchesSnapshot(snapshot, claim, stationLines);
  return false;
}

// 원천마다 행을 유형으로 읽는 규칙(편의시설 표준은 gubun, 에스컬레이터 원천은 행 전부)은 생산과 같은 lib가 정한다.
function kricClaimMatchesSnapshot(snapshot, claim, stationLines) {
  return (snapshot.queries ?? []).filter((query) => query.stationId === claim.stationId
    && (!claim.lineId || query.lineId === claim.lineId)).some((query) => {
    const tuple = { railOprIsttCd: query.railOprIsttCd, lnCd: query.lnCd, stinCd: query.stinCd };
    const rows = kricRowsOfType(snapshot, query.rows ?? [], claim.facilityType, query);
    if (rows === null) return false;
    if (rows.length > 0) return claim.evidenceKind === "EXISTS" && rows.some((row) => {
      const providerRecordHash = digest(JSON.stringify(row));
      return providerRecordHash === claim.providerRecordHash
        && digest(JSON.stringify({ snapshotId: snapshot.snapshotId, query: tuple, providerRecordHash })) === claim.evidenceHash;
    });
    return kricStatusClaimMatchesQuery(snapshot, query, claim, stationLines);
  });
}

// 서울교통공사 승강기 행은 역 객체가 아니라 설치 위치(pathDescription)별 해시로 결속한다(후보 생성과 같은 정렬·서수 규칙).
function seoulElevatorProviderRecordHashes(station) {
  const sorted = (Array.isArray(station.facilities) ? station.facilities : [])
    .map((item) => ({ pathDescription: String(item?.pathDescription ?? "").trim() }))
    .sort((left, right) => codepointCompare(left.pathDescription, right.pathDescription));
  const ordinals = new Map();
  return sorted.map(({ pathDescription }) => {
    const ordinal = (ordinals.get(pathDescription) ?? 0) + 1;
    ordinals.set(pathDescription, ordinal);
    return digest(JSON.stringify({
      lineName: station.lineName,
      stationName: station.stationName,
      pathDescription,
      ordinal,
    }));
  });
}

// 서울 노선 id는 seoul-4처럼 숫자로 끝나기도 하고 line-<해시>처럼 해시 끝자리가 숫자일 수도 있다.
// 후보 생성은 노선 이름(4호선 등)으로 snapshot을 조인하므로, 팩의 stationLines에서 같은 노선 이름을 먼저 읽는다.
function seoulLineNameForClaim(claim, stationLines) {
  const fromPack = (stationLines ?? []).find((row) => row.lineId === claim.lineId)?.lineName?.match(/(\d+)호선/u)?.[0];
  if (fromPack) return fromPack;
  const lineNumber = String(claim.lineId ?? "").match(/^(?:seoul-)?(\d+)$/u)?.[1];
  return lineNumber ? `${lineNumber}호선` : null;
}

// 후보 생성은 (stationId, lineId)마다 nameKo·name_sub로 snapshot 역을 찾는다.
// FACILITY 행은 lineId를 비워 두므로 stationId의 stationLines 행 전체에서 lineName과 이름이 맞는 행을 찾는다.
function seoulStationLineRows(claim, station, stationLines) {
  const snapshotLineName = String(station.lineName ?? "");
  return (stationLines ?? []).filter((row) => row.stationId === claim.stationId
    && (claim.lineId === "" || claim.lineId == null || row.lineId === claim.lineId)
    && typeof row.lineName === "string"
    && row.lineName.endsWith(snapshotLineName));
}

function seoulNormalizeMetroStationName(rawName) {
  const base = String(rawName ?? "").split("(")[0].trim();
  return base.endsWith("역") && base.length > 2 ? base.slice(0, -1) : base;
}

function seoulStationMatchesClaim(claim, station, stationLines) {
  const rows = seoulStationLineRows(claim, station, stationLines);
  if (rows.length === 0) return false;
  const snapshotName = String(station.stationName ?? "").trim();
  const snapshotNorm = seoulNormalizeMetroStationName(snapshotName);
  return rows.some((row) => [row.stationName, row.stationSubName]
    .filter((value) => typeof value === "string" && value.trim() !== "")
    .some((name) => {
      const trimmed = name.trim();
      return trimmed === snapshotName || seoulNormalizeMetroStationName(trimmed) === snapshotNorm;
    }));
}

function seoulEvidenceLineIds(claim, station, stationLines) {
  if (claim.lineId) return [claim.lineId];
  return seoulStationLineRows(claim, station, stationLines).map((row) => row.lineId);
}

function seoulClaimMatchesSnapshot(snapshot, claim, stationLines) {
  const lineName = seoulLineNameForClaim(claim, stationLines);
  const matchingStations = claim.stationName
    ? (snapshot.stations ?? []).filter((station) => normalizeStationName(station.stationName) === normalizeStationName(claim.stationName)
      && (lineName === null || station.lineName === lineName))
    : [];
  if (claim.evidenceKind === "NOT_EXISTS") {
    const absentHash = lineName
      ? digest(JSON.stringify({ stationId: claim.stationId, lineName, status: "NOT_COVERED" }))
      : null;
    if (!claim.stationName || matchingStations.length > 0 || claim.providerRecordHash !== absentHash) return false;
    return digest(JSON.stringify({
      snapshotId: snapshot.snapshotId,
      stationId: claim.stationId,
      lineId: claim.lineId,
      providerRecordHash: claim.providerRecordHash,
    })) === claim.evidenceHash;
  }
  return (snapshot.stations ?? [])
    .filter((station) => seoulStationMatchesClaim(claim, station, stationLines))
    .some((station) => {
      const providerHashes = claim.domain !== "NETWORK_EDGE" && claim.facilityType === "ELEVATOR"
        ? seoulElevatorProviderRecordHashes(station)
        : [digest(JSON.stringify(station))];
      if (!providerHashes.includes(claim.providerRecordHash)) return false;
      if (claim.domain === "NETWORK_EDGE") {
        return digest(JSON.stringify({
          edgeId: claim.claimId,
          sourceSnapshotId: snapshot.snapshotId,
          providerRecordHash: claim.providerRecordHash,
        })) === claim.evidenceHash;
      }
      return seoulEvidenceLineIds(claim, station, stationLines).some((lineId) => digest(JSON.stringify({
        snapshotId: snapshot.snapshotId,
        stationId: claim.stationId,
        lineId,
        providerRecordHash: claim.providerRecordHash,
      })) === claim.evidenceHash);
    });
}

export function absenceEvidenceModeFor(source, snapshot) {
  if (source?.registrationEvidence) return snapshot?.absenceEvidenceMode;
  const regional = regionalAccessibilitySnapshot(snapshot);
  return regional ? regional.absenceEvidenceMode : source?.accessibilityAdmissionEvidence?.absenceEvidenceMode;
}

function regionalAccessibilitySnapshot(snapshot) {
  const regional = REGIONAL_ACCESSIBILITY_SNAPSHOTS.get(snapshot?.artifactKind);
  return regional && regional.sourceId === snapshot.sourceId ? regional : undefined;
}

// 지역 원천은 승인 판정을 잠긴 snapshot policy(LICENSE PASS·LOCKED)와 inventory 시설 capability에 둔다.
// 원천 snapshot에는 별도 관측 시각이 없어 수집 시각(capturedAt)이 관측 시각이다.
function validateRegionalSource(source, snapshot, policiesByIdentity, evaluatedMillis, violations) {
  const evidence = source.accessibilityAdmissionEvidence;
  const policy = policiesByIdentity.get(`${source.id}\0${evidence.snapshotId}`);
  const licenseEvidenceHash = source.admissionEvidence?.licenseEvidenceHash;
  if (!isSha256Hex(licenseEvidenceHash) || policy?.admissionEvidence?.licenseEvidenceHash !== licenseEvidenceHash) {
    violations.license.push(`${source.id}:LICENSE_EVIDENCE_MISMATCH`);
  }
  if (source.capabilities?.facility?.status !== "SUPPORTED"
    || source.capabilities.facility.productionUseAllowed !== true) {
    violations.provenance.push(`${source.id}:ACCESSIBILITY_ADMISSION_NOT_APPROVED`);
  }
  const capturedMillis = Date.parse(snapshot.capturedAt);
  if (!Number.isFinite(capturedMillis)
    || !Number.isFinite(Date.parse(snapshot.freshUntil))
    || capturedMillis > evaluatedMillis) {
    violations.freshness.push(`${source.id}:SNAPSHOT_TIME_INVALID`);
  }
  if (["snapshotPath", "capturedAt", "freshUntil", "rawSha256", "rowsSha256", "stationCount", "rowCount"]
    .some((key) => snapshot[key] !== evidence[key])
    || !isSha256Hex(evidence.rawSha256)
    || !Array.isArray(snapshot.rows)
    || digest(JSON.stringify(snapshot.rows)) !== evidence.rowsSha256
    || policy?.capturedAt !== evidence.capturedAt
    || policy?.rawSha256 !== evidence.rawSha256
    || policy?.contentSha256 !== evidence.rowsSha256) {
    violations.snapshot.push(`${source.id}:SNAPSHOT_IDENTITY_MISMATCH`);
  }
  if (!policy
    || policy.snapshotStatus !== "LOCKED"
    || policy.fetchStatus !== "SUCCESS"
    || policy.schemaStatus !== "PASS"
    || policy.licenseStatus !== "PASS"
    || policy.redistributionAllowed !== true
    || policy.credentialRedacted !== true) {
    violations.snapshot.push(`${source.id}:SNAPSHOT_POLICY_MISMATCH`);
  } else if (!Number.isFinite(Date.parse(policy.freshnessExpiresAt))
    || evaluatedMillis >= Date.parse(policy.freshnessExpiresAt)) {
    violations.freshness.push(`${source.id}:SNAPSHOT_STALE`);
  }
}

const observedRegionalRowsCache = new WeakMap();

function observedRegionalRows(snapshot) {
  if (!observedRegionalRowsCache.has(snapshot)) {
    let observed = null;
    if (Array.isArray(snapshot.rows) && digest(JSON.stringify(snapshot.rows)) === snapshot.rowsSha256) {
      try {
        observed = snapshot.artifactKind === "busan-accessibility-snapshot"
          ? observedBusanAccessibilityRows(snapshot)
          : snapshot.artifactKind === "daegu-accessibility-snapshot"
            ? withDaeguAccessibleToiletCounts(snapshot)
            : snapshot.rows;
      } catch {
        observed = null;
      }
    }
    observedRegionalRowsCache.set(snapshot, observed);
  }
  return observedRegionalRowsCache.get(snapshot);
}

// 대구 snapshot.rows에는 없는 장애인화장실 count를 보존 원문 CSV에서 재파싱해 행 순서대로 붙인다.
// 원문이 없으면 snapshot.rows만으로 이 시설 유형을 제외한 다른 유형은 그대로 검증한다.
function withDaeguAccessibleToiletCounts(snapshot) {
  if (!Array.isArray(snapshot.rawSources)) return snapshot.rows;
  const toiletRows = observedDaeguAccessibleToiletRows(snapshot);
  if (toiletRows.length !== snapshot.rows.length) return snapshot.rows;
  return snapshot.rows.map((row, index) => ({ ...row, accessible_toilet: toiletRows[index].accessible_toilet }));
}

// claim의 provider record hash를 원천 row에서 다시 계산한다. 원문에 count가 명시되지 않은(null) 시설은
// 어떤 claim도 결속하지 못하고, 부재(NOT_EXISTS)는 명시적 0에서만 성립한다.
function regionalClaimMatchesSnapshot(snapshot, claim) {
  const regional = regionalAccessibilitySnapshot(snapshot);
  const fields = Object.hasOwn(regional.facilityTypes, claim.facilityType)
    ? regional.facilityTypes[claim.facilityType]
    : undefined;
  const observedRows = observedRegionalRows(snapshot);
  if (!fields || !observedRows || claim.evidenceHash !== snapshot.rowsSha256) return false;
  // claim의 정본 역(loader가 stationId에서 붙인 이름)이 원천 row의 역과 같아야 한다. 후보 생성과 같은 규칙이다.
  const claimStationName = cleanRegionalStationName(claim.stationName);
  if (!claimStationName) return false;
  const typeHashSpec = regional.typeHashSpec?.[claim.facilityType];
  const hashFields = typeHashSpec?.fields ?? regional.recordFields;
  return snapshot.rows.some((row, index) => {
    if (claim.lineId && row.lineId !== claim.lineId) return false;
    if (regionalProviderStationNameKey(row.stationName) !== claimStationName) return false;
    const observedRow = observedRows[index];
    const counts = fields.map((field) => observedRow[field]);
    if (counts.some((count) => !Number.isInteger(count) || count < 0)) return false;
    const count = counts.reduce((total, value) => total + value, 0);
    const hashSource = typeHashSpec?.source === "observed" ? observedRow : row;
    const providerRecordHash = digest(JSON.stringify({
      stationCode: row.stationCode,
      lineId: row.lineId,
      type: claim.facilityType,
      count,
      ...Object.fromEntries(hashFields.map((field) => [field, hashSource[field]])),
    }));
    if (providerRecordHash !== claim.providerRecordHash) return false;
    // 존재는 관측 count ≥ 1, 부재는 원문에 명시된 0에서만 결속한다(FACILITY·evidence 공통).
    return claim.evidenceKind === (count > 0 ? "EXISTS" : "NOT_EXISTS");
  });
}

export function compactSeoulDate(value) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(value)).map(({ type, value: part }) => [type, part]));
  return `${parts.year}${parts.month}${parts.day}`;
}

export function normalizeStationName(value) {
  return String(value ?? "").normalize("NFKC").replace(/역$/u, "").replace(/[^\p{L}\p{N}]+/gu, "");
}

export function isSha256Hex(value) {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

function placeholderHash(value) {
  return typeof value === "string" && /^([0-9a-f])\1{63}$/.test(value);
}
