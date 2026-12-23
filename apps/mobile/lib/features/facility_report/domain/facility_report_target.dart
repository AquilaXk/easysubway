import 'dart:convert';

import '../../../core/format/station_name_format.dart';
import '../../../core/l10n/l10n.dart';
import '../../favorites/favorite_facility.dart';
import '../../stations/domain/station_models.dart';

class FacilityReportTarget {
  const FacilityReportTarget({
    required this.stationId,
    required this.stationName,
    required this.facilityId,
    required this.facilityName,
    required this.facilityTypeLabel,
    required this.facilityStatusLabel,
  });

  /// 역 상세 시설에서 제보 대상을 만들 때 원시 ENUM·시설명 대신 화면 표시값을 쓴다.
  factory FacilityReportTarget.fromStationFacility({
    required StationDetail station,
    required StationFacilityInfo facility,
    AppLocalizations? l10n,
  }) {
    final labels = l10n ?? lookupAppLocalizations(const Locale('ko'));
    return FacilityReportTarget(
      stationId: station.id,
      stationName: formatKoreanStationName(station.nameKo),
      facilityId: facility.id,
      facilityName: facility.displayNameOf(labels),
      facilityTypeLabel: facility.typeLabelOf(labels),
      facilityStatusLabel: facility.statusLabelOf(labels),
    );
  }

  /// 즐겨찾기 시설에서 제보 대상을 만들 때도 같은 표시값 규칙을 적용한다.
  factory FacilityReportTarget.fromFavoriteFacility(
    FavoriteFacility favorite, {
    AppLocalizations? l10n,
  }) {
    final labels = l10n ?? lookupAppLocalizations(const Locale('ko'));
    return FacilityReportTarget(
      stationId: favorite.stationId,
      stationName: formatKoreanStationName(favorite.stationNameKo),
      facilityId: favorite.facilityId,
      facilityName: favorite.displayNameOf(labels),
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
  final String facilityTypeLabel;
  final String facilityStatusLabel;

  Map<String, Object?> toJson() {
    return {
      'stationId': stationId,
      'stationName': stationName,
      'facilityId': facilityId,
      'facilityName': facilityName,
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
