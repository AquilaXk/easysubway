import 'dart:convert';

import '../../../core/l10n/l10n.dart';
import '../../favorites/favorite_facility.dart';
import '../../stations/domain/station_models.dart';

class FacilityReportTarget {
  const FacilityReportTarget({
    required this.stationId,
    required this.stationName,
    required this.facilityId,
    required this.facilityName,
    required this.facilityType,
    required this.facilityStatus,
    required this.facilityTypeLabel,
    required this.facilityStatusLabel,
  });

  /// 역 상세 시설에서 제보 대상을 만들 때 표시값은 로케일 라벨로,
  /// 판정용 식별자는 로케일과 무관한 원시 ENUM으로 보관한다.
  factory FacilityReportTarget.fromStationFacility({
    required StationDetail station,
    required StationFacilityInfo facility,
    AppLocalizations? l10n,
  }) {
    final labels = l10n ?? lookupAppLocalizations(const Locale('ko'));
    return FacilityReportTarget(
      stationId: station.id,
      stationName: station.displayNameOf(labels),
      facilityId: facility.id,
      facilityName: facility.displayNameOf(labels),
      facilityType: facility.type,
      facilityStatus: facility.status,
      facilityTypeLabel: facility.typeLabelOf(labels),
      facilityStatusLabel: facility.statusLabelOf(labels),
    );
  }

  /// 즐겨찾기 시설에서 제보 대상을 만들 때도 같은 표시값·식별자 규칙을 적용한다.
  factory FacilityReportTarget.fromFavoriteFacility(
    FavoriteFacility favorite, {
    AppLocalizations? l10n,
  }) {
    final labels = l10n ?? lookupAppLocalizations(const Locale('ko'));
    return FacilityReportTarget(
      stationId: favorite.stationId,
      stationName: favorite.stationLabelOf(labels),
      facilityId: favorite.facilityId,
      facilityName: favorite.displayNameOf(labels),
      facilityType: favorite.type,
      facilityStatus: favorite.status,
      facilityTypeLabel: favorite.typeLabelOf(labels),
      facilityStatusLabel: favorite.statusLabelOf(labels),
    );
  }

  factory FacilityReportTarget.fromJson(Map<String, Object?> json) {
    return FacilityReportTarget(
      stationId: _requiredTargetString(json, 'stationId'),
      stationName: _requiredTargetString(json, 'stationName'),
      facilityId: _requiredTargetString(json, 'facilityId'),
      facilityName: _requiredTargetString(json, 'facilityName'),
      facilityType: _requiredTargetString(json, 'facilityType'),
      facilityStatus: _requiredTargetString(json, 'facilityStatus'),
      facilityTypeLabel: _requiredTargetString(json, 'facilityTypeLabel'),
      facilityStatusLabel: _requiredTargetString(json, 'facilityStatusLabel'),
    );
  }

  factory FacilityReportTarget.decode(String value) {
    final decoded = jsonDecode(value);
    if (decoded is! Map<String, Object?>) {
      throw const FormatException('Invalid facility report target payload');
    }
    return FacilityReportTarget.fromJson(decoded);
  }

  final String stationId;
  final String stationName;
  final String facilityId;
  final String facilityName;
  final String facilityType;
  final String facilityStatus;
  final String facilityTypeLabel;
  final String facilityStatusLabel;

  Map<String, Object?> toJson() {
    return {
      'stationId': stationId,
      'stationName': stationName,
      'facilityId': facilityId,
      'facilityName': facilityName,
      'facilityType': facilityType,
      'facilityStatus': facilityStatus,
      'facilityTypeLabel': facilityTypeLabel,
      'facilityStatusLabel': facilityStatusLabel,
    };
  }

  String encode() => jsonEncode(toJson());
}

abstract class FacilityReportDraftTargetStore {
  Future<FacilityReportTarget?> readTarget();

  Future<void> saveTarget(FacilityReportTarget target);

  Future<void> clearTarget();
}

String _requiredTargetString(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value is String && value.trim().isNotEmpty) {
    return value;
  }
  throw FormatException('Missing required report field: $key');
}
