import '../../../core/l10n/l10n.dart';
import '../domain/facility_report_type.dart';

final _koFacilityReportL10n = lookupAppLocalizations(const Locale('ko'));

extension FacilityReportTypeOptionLabel on FacilityReportTypeOption {
  String get label => labelOf(_koFacilityReportL10n);

  String labelOf(AppLocalizations l10n) {
    return switch (this) {
      FacilityReportTypeOption.broken => l10n.facilityStatusBrokenShort,
      FacilityReportTypeOption.underConstruction =>
        l10n.facilityStatusUnderConstruction,
      FacilityReportTypeOption.closed => l10n.facilityStatusClosed,
      FacilityReportTypeOption.routeBlocked => l10n.reportTypeRouteBlocked,
      FacilityReportTypeOption.elevatorUnavailable =>
        l10n.reportTypeElevatorUnavailable,
      FacilityReportTypeOption.stairsPresent => l10n.reportTypeStairsPresent,
      FacilityReportTypeOption.etaInaccurate => l10n.reportTypeEtaInaccurate,
      FacilityReportTypeOption.transferImpossible =>
        l10n.reportTypeTransferImpossible,
      FacilityReportTypeOption.locationWrong => l10n.reportTypeLocationWrong,
      FacilityReportTypeOption.informationWrong =>
        l10n.reportTypeInformationWrong,
      FacilityReportTypeOption.recovered => l10n.reportTypeRecovered,
    };
  }

  String get svgIconName {
    return switch (this) {
      FacilityReportTypeOption.broken => 'alert-triangle',
      FacilityReportTypeOption.underConstruction => 'tool',
      FacilityReportTypeOption.closed => 'ban',
      FacilityReportTypeOption.routeBlocked => 'route',
      FacilityReportTypeOption.elevatorUnavailable => 'elevator',
      FacilityReportTypeOption.stairsPresent => 'stairs',
      FacilityReportTypeOption.etaInaccurate => 'clock',
      FacilityReportTypeOption.transferImpossible => 'arrows-exchange',
      FacilityReportTypeOption.locationWrong => 'map-pin-off',
      FacilityReportTypeOption.informationWrong => 'edit',
      FacilityReportTypeOption.recovered => 'circle-check',
    };
  }
}

/// 시설 단위 제보에서 노출할 유효 제보 유형을 시설 타입·현재 상태 식별자로 정한다.
///
/// 표시 라벨은 로케일마다 달라지므로 판정에는 서버 ENUM 식별자를 쓴다.
/// 서버 enum(`FacilityReportTypeOption`)과 API 계약은 그대로 두고 화면 노출만
/// 제한한다. 원칙:
/// - 경로/역 수준 유형(경로가 막혔어요·계단이 있어요·도착 시간이 달라요·환승이
///   어려워요)은 시설 하나로는 일어날 수 없어 항상 제외한다.
/// - '엘리베이터 이용 불가'는 엘리베이터에서만 노출한다.
/// - 현재 상태가 정상이면 '다시 정상'을 숨기고, 이미 '고장'이면 '고장' 대신
///   '다시 정상'을 노출한다.
List<FacilityReportTypeOption> facilityReportTypeOptionsFor({
  required String facilityType,
  required String facilityStatus,
}) {
  final normalizedType = facilityType.trim().toUpperCase();
  final normalizedStatus = facilityStatus.trim().toUpperCase();
  final base = switch (normalizedType) {
    'ELEVATOR' => _elevatorFacilityReportTypeOptions,
    _ => _defaultFacilityReportTypeOptions,
  };
  final isNormal = !_nonNormalFacilityStatuses.contains(normalizedStatus);
  final isBroken = normalizedStatus == 'BROKEN';
  final options = [
    for (final option in base)
      if (switch (option) {
        // 정상 시설에는 '다시 정상'을 숨긴다.
        FacilityReportTypeOption.recovered => !isNormal,
        // 이미 고장으로 표시된 시설에는 '고장'을 중복 노출하지 않는다.
        FacilityReportTypeOption.broken => !isBroken,
        _ => true,
      })
        option,
  ];
  // 현재 매핑상 필터로 목록이 비는 조합은 없지만, 향후 매핑을 확장하더라도
  // initState의 `.first`가 죽지 않도록 기본 세트로 방어한다.
  return options.isEmpty ? _defaultFacilityReportTypeOptions : options;
}

/// 기본(대부분의 시설) 노출 세트. 경로/역 수준 유형은 제외한다.
const _defaultFacilityReportTypeOptions = <FacilityReportTypeOption>[
  FacilityReportTypeOption.broken,
  FacilityReportTypeOption.underConstruction,
  FacilityReportTypeOption.closed,
  FacilityReportTypeOption.locationWrong,
  FacilityReportTypeOption.informationWrong,
  FacilityReportTypeOption.recovered,
];

/// 엘리베이터 시설 노출 세트. '엘리베이터 이용 불가'를 추가한다.
const _elevatorFacilityReportTypeOptions = <FacilityReportTypeOption>[
  FacilityReportTypeOption.broken,
  FacilityReportTypeOption.underConstruction,
  FacilityReportTypeOption.closed,
  FacilityReportTypeOption.elevatorUnavailable,
  FacilityReportTypeOption.locationWrong,
  FacilityReportTypeOption.informationWrong,
  FacilityReportTypeOption.recovered,
];

/// 정상이 아닌 상태 식별자. 이 밖의 상태(알 수 없는 값 포함)는 라벨 생성
/// 경로에서 정상 운행으로 표시되므로 정상으로 간주한다.
const _nonNormalFacilityStatuses = <String>{
  'BROKEN',
  'UNDER_CONSTRUCTION',
  'CONSTRUCTION',
  'CLOSED',
  'USER_REPORTED',
  'NEEDS_REPORT',
};
