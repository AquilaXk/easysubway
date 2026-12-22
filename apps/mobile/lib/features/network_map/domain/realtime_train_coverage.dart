import 'route_map_min_scale.dart';

/// 실시간 열차 위치 제공 범위(수도권 19개 노선·699역) 정의.
///
/// 서버 `seoul-topis-mappings` 시드와 1:1로 맞춘다. 범위에 없는 권역(부산·대구·
/// 광주·대전), 수도권 비지원 노선(인천 1·2호선, 김포골드라인, 에버라인, 의정부),
/// 그리고 시드에서 제외된 역(경의중앙선 도라산역)은 조회도 표시도 하지 않는다.
class RealtimeCoveredLine {
  const RealtimeCoveredLine({
    required this.lineId,
    required this.providerLineId,
    required this.providerLineName,
    required this.badgeShortLabel,
    this.supportsTrainCongestion = false,
  });

  final String lineId;
  final String providerLineId;
  final String providerLineName;

  /// 열차 지붕 원형 배지에 들어가는 1~3자 약칭(바탕층 원형 환승 배지 표기와 일치).
  final String badgeShortLabel;

  /// 이 노선이 실시간 칸별 혼잡도 조회를 지원하는지 여부.
  final bool supportsTrainCongestion;
}

/// 수도권 실시간 열차 위치 지원 19개 노선.
const List<RealtimeCoveredLine> kRealtimeCoveredLines = <RealtimeCoveredLine>[
  RealtimeCoveredLine(
    lineId: 'line-472a81add377',
    providerLineId: '1001',
    providerLineName: '1호선',
    badgeShortLabel: '1',
  ),
  RealtimeCoveredLine(
    lineId: 'seoul-2',
    providerLineId: '1002',
    providerLineName: '2호선',
    badgeShortLabel: '2',
    supportsTrainCongestion: true,
  ),
  RealtimeCoveredLine(
    lineId: 'line-41a8c75ec9d8',
    providerLineId: '1003',
    providerLineName: '3호선',
    badgeShortLabel: '3',
  ),
  RealtimeCoveredLine(
    lineId: 'seoul-4',
    providerLineId: '1004',
    providerLineName: '4호선',
    badgeShortLabel: '4',
    supportsTrainCongestion: true,
  ),
  RealtimeCoveredLine(
    lineId: 'line-80fc4d5350d4',
    providerLineId: '1005',
    providerLineName: '5호선',
    badgeShortLabel: '5',
    supportsTrainCongestion: true,
  ),
  RealtimeCoveredLine(
    lineId: 'line-3f41718e0833',
    providerLineId: '1006',
    providerLineName: '6호선',
    badgeShortLabel: '6',
  ),
  RealtimeCoveredLine(
    lineId: 'line-15b3b8a93259',
    providerLineId: '1007',
    providerLineName: '7호선',
    badgeShortLabel: '7',
    supportsTrainCongestion: true,
  ),
  RealtimeCoveredLine(
    lineId: 'line-2b2d9eaa53d0',
    providerLineId: '1008',
    providerLineName: '8호선',
    badgeShortLabel: '8',
  ),
  RealtimeCoveredLine(
    lineId: 'line-f0e747248a31',
    providerLineId: '1009',
    providerLineName: '9호선',
    badgeShortLabel: '9',
  ),
  RealtimeCoveredLine(
    lineId: 'line-6e39be0cb6e2',
    providerLineId: '1063',
    providerLineName: '경의중앙선',
    badgeShortLabel: '경의',
  ),
  RealtimeCoveredLine(
    lineId: 'line-e9e9a5b520a4',
    providerLineId: '1065',
    providerLineName: '공항철도',
    badgeShortLabel: '공항',
  ),
  RealtimeCoveredLine(
    lineId: 'line-54a7b980b7c3',
    providerLineId: '1067',
    providerLineName: '경춘선',
    badgeShortLabel: '경춘',
  ),
  RealtimeCoveredLine(
    lineId: 'line-558d0bd8312d',
    providerLineId: '1075',
    providerLineName: '수인분당선',
    badgeShortLabel: '수인',
  ),
  RealtimeCoveredLine(
    lineId: 'shinbundang',
    providerLineId: '1077',
    providerLineName: '신분당선',
    badgeShortLabel: '신분',
  ),
  RealtimeCoveredLine(
    lineId: 'line-e4939a4b4713',
    providerLineId: '1081',
    providerLineName: '경강선',
    badgeShortLabel: '경강',
  ),
  RealtimeCoveredLine(
    lineId: 'line-30886152e4f8',
    providerLineId: '1092',
    providerLineName: '우이신설선',
    badgeShortLabel: '우이',
  ),
  RealtimeCoveredLine(
    lineId: 'line-051552e50435',
    providerLineId: '1093',
    providerLineName: '서해선',
    badgeShortLabel: '서해',
  ),
  RealtimeCoveredLine(
    lineId: 'line-aefa08ccc0a9',
    providerLineId: '1094',
    providerLineName: '신림선',
    badgeShortLabel: '신림',
  ),
  RealtimeCoveredLine(
    lineId: 'line-8604048b6430',
    providerLineId: '1032',
    providerLineName: 'GTX-A',
    badgeShortLabel: 'GTX',
  ),
];

/// 19개 지원 노선 소속 역 중 실시간 매핑 시드(699역)에 포함되지 않는 구간.
/// 경의중앙선 도라산역(DMZ 구간)은 제공기관 실시간 위치 대상이 아니다.
const Set<(String, String)> kRealtimeExcludedStationLinePairs = {
  ('station-4c48e8115728', 'line-6e39be0cb6e2'),
};

final Map<String, RealtimeCoveredLine> _coveredByLineId = {
  for (final line in kRealtimeCoveredLines) line.lineId: line,
};

final Map<String, RealtimeCoveredLine> _coveredByProviderLineId = {
  for (final line in kRealtimeCoveredLines) line.providerLineId: line,
};

/// 실시간 열차 위치 표시를 지원하는 권역인지 판정한다(수도권만 true).
bool isRealtimeTrainCoverageRegion(String region) =>
    routeMapDisplayRegionName(region) == '수도권';

/// 내부 노선 ID로 지원 노선 정보를 찾는다. 비지원 노선이면 null.
RealtimeCoveredLine? realtimeCoveredLineById(String lineId) =>
    _coveredByLineId[lineId];

/// 제공기관 노선 ID(예: '1004')로 지원 노선 정보를 찾는다. 비지원 노선이면 null.
RealtimeCoveredLine? realtimeCoveredLineByProviderId(String providerLineId) =>
    _coveredByProviderLineId[providerLineId];

/// 실시간 칸별 혼잡도 표시 대상 노선(2·4·5·7호선)인지 판정한다.
bool supportsRealtimeTrainCongestion(String lineId) =>
    _coveredByLineId[lineId]?.supportsTrainCongestion ?? false;

/// 해당 `(stationId, lineId)`가 실시간 열차 위치 커버리지(19개 노선·699역) 안인지 판정한다.
bool isRealtimeTrainCoveredStation({
  required String stationId,
  required String lineId,
}) {
  if (!_coveredByLineId.containsKey(lineId)) {
    return false;
  }
  return !kRealtimeExcludedStationLinePairs.contains((stationId, lineId));
}
