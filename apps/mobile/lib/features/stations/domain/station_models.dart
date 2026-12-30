import 'package:clock/clock.dart';
import '../../../core/format/station_name_format.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/l10n/region_name_l10n.dart';
import '../../../core/l10n/station_name_l10n.dart';
import 'facility_status.dart';
import 'station_line.dart';

export 'current_location_models.dart';
export 'station_timetable_models.dart';

part 'station_facility_models.dart';

class FavoriteStation {
  const FavoriteStation({
    required this.userId,
    required this.stationId,
    this.lineId = '',
    required this.nameKo,
    required this.nameEn,
    this.nameJa = '',
    this.nameZhHans = '',
    this.nameZhHant = '',
    required this.region,
    required this.dataQualityLevel,
    this.dataSourceType = '',
    required this.lastVerifiedAt,
    required this.lines,
    required this.addedAt,
  });

  final String userId;
  final String stationId;

  /// 즐겨찾기한 호선 id. 빈 문자열은 레거시(역 전체) 즐겨찾기.
  final String lineId;
  final String nameKo;
  final String nameEn;
  final String nameJa;
  final String nameZhHans;
  final String nameZhHant;
  final String region;
  final String dataQualityLevel;
  final String dataSourceType;
  final String lastVerifiedAt;
  final List<StationSearchLine> lines;
  final String addedAt;

  String get dataQualityLabel => _dataQualityLabel(dataQualityLevel);

  String get dataSourceLabel => dataSourceLabelOf(_koL10n);

  String dataSourceLabelOf(AppLocalizations l10n) =>
      _dataSourceLabel(dataSourceType, l10n);

  String get lineLabel => lineLabelOf(_koL10n);

  String lineLabelOf(AppLocalizations l10n) {
    if (lines.isEmpty) {
      return '';
    }
    return lines.map((line) => line.displayNameOf(l10n)).join(', ');
  }

  String localizedNameOf(AppLocalizations l10n) => localizedStationName(
    l10n,
    nameKo,
    nameEn: nameEn,
    nameJa: nameJa,
    nameZhHans: nameZhHans,
    nameZhHant: nameZhHant,
  );

  String localizedDisplayNameOf(AppLocalizations l10n) =>
      localizedStationNameWithSuffix(
        l10n,
        nameKo,
        nameEn: nameEn,
        nameJa: nameJa,
        nameZhHans: nameZhHans,
        nameZhHant: nameZhHant,
      );

  String get semanticLabel => semanticLabelOf(_koL10n);

  String semanticLabelOf(AppLocalizations l10n) {
    final lineLabel = lineLabelOf(l10n);
    final regionLabel = localizedRegionName(l10n, region);
    if (lineLabel.isEmpty) {
      return [
        localizedNameOf(l10n),
        regionLabel,
      ].where((part) => part.trim().isNotEmpty).join(', ');
    }
    return l10n.favoriteStationSemantic(
      localizedNameOf(l10n),
      lineLabel,
      regionLabel,
    );
  }
}

final _koL10n = lookupAppLocalizations(const Locale('ko'));

/// 로컬 즐겨찾기 키(stationId + lineId). lineId 빈 값은 역 전체(레거시).
String favoriteStationLineKey(String stationId, [String? lineId]) =>
    '$stationId\u001f${lineId ?? ''}';

class StationSearchResult {
  const StationSearchResult({
    required this.id,
    required this.nameKo,
    required this.nameEn,
    this.nameJa = '',
    this.nameZhHans = '',
    this.nameZhHant = '',
    this.nameSub = '',
    required this.region,
    required this.dataQualityLevel,
    this.dataSourceType = '',
    required this.lastVerifiedAt,
    this.distanceMeters,
    required this.lines,
  });

  factory StationSearchResult.fromJson(Map<String, Object?> json) {
    final rawLines = json['lines'];
    if (rawLines is! List<Object?>) {
      throw const FormatException('Invalid station lines payload');
    }

    return StationSearchResult(
      id: _requiredString(json, 'id'),
      nameKo: _requiredString(json, 'nameKo'),
      nameEn: _requiredString(json, 'nameEn'),
      nameJa: _stringOrEmpty(json, 'nameJa'),
      nameZhHans: _stringOrEmpty(json, 'nameZhHans'),
      nameZhHant: _stringOrEmpty(json, 'nameZhHant'),
      nameSub: _stringOrEmpty(json, 'nameSub'),
      region: _requiredString(json, 'region'),
      dataQualityLevel: _requiredString(json, 'dataQualityLevel'),
      dataSourceType: _stringOrEmpty(json, 'dataSourceType'),
      lastVerifiedAt: _requiredString(json, 'lastVerifiedAt'),
      distanceMeters: _optionalInt(json, 'distanceMeters'),
      lines: rawLines
          .map((item) {
            if (item is! Map<String, Object?>) {
              throw const FormatException('Invalid station line payload');
            }
            return StationSearchLine.fromJson(item);
          })
          .toList(growable: false),
    );
  }

  final String id;
  final String nameKo;
  final String nameEn;
  final String nameJa;
  final String nameZhHans;
  final String nameZhHant;
  final String nameSub;
  final String region;
  final String dataQualityLevel;
  final String dataSourceType;
  final String lastVerifiedAt;
  final int? distanceMeters;
  final List<StationSearchLine> lines;

  String get dataQualityLabel {
    return _dataQualityLabel(dataQualityLevel);
  }

  String get dataSourceLabel => dataSourceLabelOf(_koL10n);

  String dataSourceLabelOf(AppLocalizations l10n) =>
      _dataSourceLabel(dataSourceType, l10n);

  String get lineLabel => lineLabelOf(_koL10n);

  String lineLabelOf(AppLocalizations l10n) {
    if (lines.isEmpty) {
      return '';
    }
    return lines.map((line) => line.displayNameOf(l10n)).join(', ');
  }

  String lineDisplayNameOf(AppLocalizations l10n, StationSearchLine line) =>
      line.displayNameOf(l10n);

  String localizedNameOf(AppLocalizations l10n) => localizedStationName(
    l10n,
    nameKo,
    nameEn: nameEn,
    nameJa: nameJa,
    nameZhHans: nameZhHans,
    nameZhHant: nameZhHant,
  );

  String localizedDisplayNameOf(AppLocalizations l10n) =>
      localizedStationNameWithSuffix(
        l10n,
        nameKo,
        nameEn: nameEn,
        nameJa: nameJa,
        nameZhHans: nameZhHans,
        nameZhHant: nameZhHant,
      );

  String get distanceLabel => distanceLabelOf(_koL10n);

  String distanceLabelOf(AppLocalizations l10n) {
    final distance = distanceMeters;
    if (distance == null) {
      return '';
    }
    final formatted = distance < 1000
        ? '${distance}m'
        : '${(distance / 1000).toStringAsFixed(1)}km';
    return l10n.stationDistanceFromHere(formatted);
  }

  String get semanticLabel => semanticLabelOf(_koL10n);

  String semanticLabelOf(AppLocalizations l10n) {
    final distance = distanceLabelOf(l10n);
    final line = lineLabelOf(l10n);
    final name = localizedNameOf(l10n);
    if (distance.isEmpty) {
      return '$name, $line, $region';
    }
    return '$name, $distance, $line, $region';
  }
}

/// 역 검색 지역 필터: DB의 `부산권` 등과 UI 표시명 `부산`을 같은 권역으로 본다.
bool stationBelongsToRegion(String stationRegion, String filterRegion) {
  return normalizeStationRegion(stationRegion) ==
      normalizeStationRegion(filterRegion);
}

/// 즐겨찾기 역을 검색 결과와 같은 모양으로 다룰 때 쓰는 변환.
StationSearchResult stationSearchResultFromFavorite(FavoriteStation favorite) {
  return StationSearchResult(
    id: favorite.stationId,
    nameKo: favorite.nameKo,
    nameEn: favorite.nameEn,
    nameJa: favorite.nameJa,
    nameZhHans: favorite.nameZhHans,
    nameZhHant: favorite.nameZhHant,
    region: favorite.region,
    dataQualityLevel: favorite.dataQualityLevel,
    dataSourceType: favorite.dataSourceType,
    lastVerifiedAt: favorite.lastVerifiedAt,
    lines: favorite.lines,
  );
}

/// 즐겨찾기에 저장된 호선이 있으면 그 호선을, 없으면 첫 호선을 고른다.
StationSearchLine? favoriteStationSelectedLine(FavoriteStation favorite) {
  final lineId = favorite.lineId.trim();
  if (lineId.isEmpty) {
    return favorite.lines.firstOrNull;
  }
  return favorite.lines.where((line) => line.id == lineId).firstOrNull ??
      favorite.lines.firstOrNull;
}

String normalizeStationRegion(String region) {
  final trimmed = region.trim();
  return switch (trimmed) {
    '부산권' => '부산',
    '광주권' => '광주',
    '대구권' => '대구',
    '대전권' => '대전',
    _ => trimmed,
  };
}

class StationContact {
  const StationContact({
    required this.lineId,
    this.lineName = '',
    this.lineNameEn = '',
    this.lineNameJa = '',
    this.lineNameZhHans = '',
    required this.phone,
  });

  factory StationContact.fromJson(Map<String, Object?> json) {
    return StationContact(
      lineId: _requiredString(json, 'lineId'),
      lineName: _stringOrEmpty(json, 'lineName'),
      lineNameEn: _stringOrEmpty(json, 'lineNameEn'),
      lineNameJa: _stringOrEmpty(json, 'lineNameJa'),
      lineNameZhHans: _stringOrEmpty(json, 'lineNameZhHans'),
      phone: _requiredString(json, 'phone'),
    );
  }

  static final _hyphenPattern = RegExp(r'-+');
  static final _whitespacePattern = RegExp(r'\s+');

  final String lineId;
  final String lineName;
  final String lineNameEn;
  final String lineNameJa;
  final String lineNameZhHans;
  final String phone;

  String lineDisplayNameOf(AppLocalizations l10n) => localizedLineName(
    l10n,
    lineName,
    lineId: lineId,
    nameEn: lineNameEn,
    nameJa: lineNameJa,
    nameZhHans: lineNameZhHans,
  );

  String get spokenPhone => phone
      .trim()
      .replaceAll(_hyphenPattern, ' ')
      .replaceAll(_whitespacePattern, ' ');
}

class StationDetail {
  const StationDetail({
    required this.id,
    required this.nameKo,
    required this.nameEn,
    this.nameJa = '',
    this.nameZhHans = '',
    this.nameZhHant = '',
    this.nameSub = '',
    required this.region,
    this.latitude,
    this.longitude,
    required this.dataQualityLevel,
    this.dataSourceType = '',
    required this.lastVerifiedAt,
    required this.lines,
    this.confirmedAbsentFacilityTypes = const {},
    this.contacts = const [],
  });

  factory StationDetail.fromJson(Map<String, Object?> json) {
    final rawLines = json['lines'];
    if (rawLines is! List<Object?>) {
      throw const FormatException('Invalid station detail lines payload');
    }
    final rawAbsent = json['confirmedAbsentFacilityTypes'];
    if (rawAbsent != null && rawAbsent is! List<Object?>) {
      throw const FormatException(
        'Invalid station detail confirmedAbsentFacilityTypes payload',
      );
    }
    final rawContacts = json['contacts'];
    if (rawContacts != null && rawContacts is! List<Object?>) {
      throw const FormatException('Invalid station detail contacts payload');
    }

    final absentTypes = <String>{};
    if (rawAbsent is List<Object?>) {
      for (final item in rawAbsent) {
        if (item is! String || item.trim().isEmpty) {
          throw const FormatException(
            'Invalid station detail confirmedAbsentFacilityType item',
          );
        }
        absentTypes.add(item.trim().toUpperCase());
      }
    }

    final contacts = <StationContact>[];
    if (rawContacts is List<Object?>) {
      for (final item in rawContacts) {
        if (item is! Map<String, Object?>) {
          throw const FormatException('Invalid station detail contact payload');
        }
        contacts.add(StationContact.fromJson(item));
      }
    }

    return StationDetail(
      id: _requiredString(json, 'id'),
      nameKo: _requiredString(json, 'nameKo'),
      nameEn: _requiredString(json, 'nameEn'),
      nameJa: _stringOrEmpty(json, 'nameJa'),
      nameZhHans: _stringOrEmpty(json, 'nameZhHans'),
      nameZhHant: _stringOrEmpty(json, 'nameZhHant'),
      nameSub: _stringOrEmpty(json, 'nameSub'),
      region: _requiredString(json, 'region'),
      latitude: _optionalDouble(json, 'latitude'),
      longitude: _optionalDouble(json, 'longitude'),
      dataQualityLevel: _requiredString(json, 'dataQualityLevel'),
      dataSourceType: _stringOrEmpty(json, 'dataSourceType'),
      lastVerifiedAt: _requiredString(json, 'lastVerifiedAt'),
      lines: rawLines
          .map((item) {
            if (item is! Map<String, Object?>) {
              throw const FormatException(
                'Invalid station detail line payload',
              );
            }
            return StationSearchLine.fromJson(item);
          })
          .toList(growable: false),
      confirmedAbsentFacilityTypes: absentTypes.isEmpty
          ? const {}
          : Set<String>.unmodifiable(absentTypes),
      contacts: contacts.isEmpty
          ? const []
          : List<StationContact>.unmodifiable(contacts),
    );
  }

  final String id;
  final String nameKo;
  final String nameEn;
  final String nameJa;
  final String nameZhHans;
  final String nameZhHant;
  final String nameSub;
  final String region;
  final double? latitude;
  final double? longitude;
  final String dataQualityLevel;
  final String dataSourceType;
  final String lastVerifiedAt;
  final List<StationSearchLine> lines;

  /// 원천이 이 역의 모든 노선에서 없다고 확인한 시설 유형(`ELEVATOR` 등).
  /// 시설 행도 없고 여기에도 없는 유형은 모름이므로 없음으로 보이지 않는다.
  final Set<String> confirmedAbsentFacilityTypes;
  final List<StationContact> contacts;

  String get dataQualityLabel => _dataQualityLabel(dataQualityLevel);

  String get dataSourceLabel => dataSourceLabelOf(_koL10n);

  String dataSourceLabelOf(AppLocalizations l10n) =>
      _dataSourceLabel(dataSourceType, l10n);

  String get lineLabel => lineLabelOf(_koL10n);

  String lineLabelOf(AppLocalizations l10n) {
    if (lines.isEmpty) {
      return '';
    }
    return lines.map((line) => line.displayNameOf(l10n)).join(', ');
  }

  String lineDisplayNameOf(AppLocalizations l10n, StationSearchLine line) =>
      line.displayNameOf(l10n);

  String localizedNameOf(AppLocalizations l10n) => localizedStationName(
    l10n,
    nameKo,
    nameEn: nameEn,
    nameJa: nameJa,
    nameZhHans: nameZhHans,
    nameZhHant: nameZhHant,
  );

  String displayNameOf(AppLocalizations l10n) => localizedStationNameWithSuffix(
    l10n,
    nameKo,
    nameEn: nameEn,
    nameJa: nameJa,
    nameZhHans: nameZhHans,
    nameZhHant: nameZhHant,
  );

  String get displayName => formatKoreanStationName(nameKo);

  String get semanticLabel => semanticLabelOf(_koL10n);

  String semanticLabelOf(AppLocalizations l10n) {
    return l10n.stationDetailSemantic(displayNameOf(l10n), lineLabelOf(l10n));
  }
}

class SubwayLineOption {
  const SubwayLineOption({
    required this.id,
    required this.name,
    this.nameEn = '',
    this.nameJa = '',
    this.nameZhHans = '',
    required this.color,
    required this.region,
    required this.lineCode,
    required this.active,
  });

  factory SubwayLineOption.fromJson(Map<String, Object?> json) {
    return SubwayLineOption(
      id: _requiredString(json, 'id'),
      name: _requiredString(json, 'name'),
      nameEn: _stringOrEmpty(json, 'nameEn'),
      nameJa: _stringOrEmpty(json, 'nameJa'),
      nameZhHans: _stringOrEmpty(json, 'nameZhHans'),
      color: _requiredString(json, 'color'),
      region: _requiredString(json, 'region'),
      lineCode: _stringOrEmpty(json, 'lineCode'),
      active: _requiredBool(json, 'active'),
    );
  }

  final String id;
  final String name;
  final String nameEn;
  final String nameJa;
  final String nameZhHans;
  final String color;
  final String region;
  final String lineCode;
  final bool active;

  String displayNameOf(AppLocalizations l10n) => localizedLineName(
    l10n,
    name,
    lineId: id,
    nameEn: nameEn,
    nameJa: nameJa,
    nameZhHans: nameZhHans,
  );

  String get semanticLabel => name;

  /// 지역 접두어를 뗀 짧은 노선명(지역이 이미 상단에 표시될 때 사용).
  String get shortName {
    final prefix = '$region ';
    if (region.isNotEmpty && name.startsWith(prefix)) {
      final stripped = name.substring(prefix.length).trim();
      if (stripped.isNotEmpty) {
        return stripped;
      }
    }
    return name;
  }

  StationSearchLine get badgeLine => StationSearchLine(
    id: id,
    name: name,
    nameEn: nameEn,
    nameJa: nameJa,
    nameZhHans: nameZhHans,
    color: color,
    stationCode: lineCode,
  );
}

String _requiredString(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value is String && value.trim().isNotEmpty) {
    return value;
  }
  throw FormatException('Missing required station field: $key');
}

String _stringOrEmpty(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value is String) {
    return value;
  }
  return '';
}

String? _optionalString(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value is String && value.trim().isNotEmpty) {
    return value.trim();
  }
  return null;
}

String _stringOrDefault(
  Map<String, Object?> json,
  String key,
  String defaultValue,
) {
  final value = json[key];
  if (value is String && value.trim().isNotEmpty) {
    return value;
  }
  return defaultValue;
}

bool _requiredBool(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value is bool) {
    return value;
  }
  throw FormatException('Missing required station boolean field: $key');
}

StairOnlyPathStatus _stairOnlyPathStatusFromJson(
  Map<String, Object?> json,
  String key,
) {
  // 근거 없는 bool·'true'/'false'는 검증된 계단 정보로 보지 않는다(Fallback 금지).
  // 확인된 상태를 뜻하는 'present'/'absent'만 받아들이고 나머지는 unknown이다.
  final value = json[key];
  if (value is String) {
    switch (value.trim().toLowerCase()) {
      case 'present':
        return StairOnlyPathStatus.present;
      case 'absent':
        return StairOnlyPathStatus.absent;
    }
  }
  return StairOnlyPathStatus.unknown;
}

double? _optionalDouble(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value == null) {
    return null;
  }
  if (value is num) {
    return value.toDouble();
  }
  if (value is String && value.trim().isNotEmpty) {
    return double.tryParse(value);
  }
  return null;
}

int? _optionalInt(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value == null) {
    return null;
  }
  if (value is int) {
    return value;
  }
  if (value is num) {
    if (value % 1 == 0) {
      return value.toInt();
    }
    throw FormatException('Invalid integer station field: $key');
  }
  if (value is String && value.trim().isNotEmpty) {
    final parsed = int.tryParse(value);
    if (parsed == null) {
      throw FormatException('Invalid integer station field: $key');
    }
    return parsed;
  }
  return null;
}

// #1578 전역 원칙: 내부 데이터 품질·검증 상태 라벨은 사용자에게 노출하지 않는다.
// 소스(라벨 함수)를 중립화해 모든 화면이 이를 상속한다. 화면 구조 정리(빈
// 위젯·조건 제거)는 #1566/#1567/#1569에서 다룬다. 정상·확인됨·준비 중은 무표시,
// 시점 정보는 별도의 "최근 확인 …" 표현으로만 제공한다.
String _dataQualityLabel(String dataQualityLevel) => '';

String _dataConfidenceLabel(String dataConfidence) => '';

String _fieldValidationLabel(String fieldValidationStatus) => '';

String _fieldVerificationStatusLabel(String fieldValidationStatus) => '';

final _installedCountNumberPattern = RegExp(r'(\d+)\s*대\s*설치');
final _countMetaPattern = RegExp(r'\(?\s*count\s*=\s*\d+\s*\)?');
final _fieldVerificationMetaPattern = RegExp(r'현장\s*(검[증]됨|검[증] 전|재확인\s*필요)');
final _adminVerifiedMetaPattern = RegExp(r'관리자\s*검[수]');
final _locationWhitespacePattern = RegExp(r'\s+');
final _aggregateFacilityDescriptionPattern = RegExp(r'실시간 운행 상태가 아닙니다');

/// 시설 위치 원천 설명을 표시용 사용자 문구로 정리한다.
///
/// 원천 `description` 값은 바꾸지 않고 화면에 그릴 때만 정리한다. 정리 결과가
/// 비면 층 정보로, 층 정보도 없으면 안내 문구로 대체한다.
String formatFacilityLocationLabel({
  required String description,
  required String floorFrom,
  required String floorTo,
  AppLocalizations? l10n,
}) {
  final labels = l10n ?? _koL10n;
  final descriptionLabel = _facilityUserLocationLabel(description, labels);
  if (descriptionLabel.isNotEmpty) {
    return descriptionLabel;
  }
  if (floorFrom.trim().isNotEmpty && floorTo.trim().isNotEmpty) {
    return '$floorFrom-$floorTo';
  }
  return '';
}

String _facilityUserLocationLabel(String description, AppLocalizations labels) {
  var label = description.trim();
  // 정적 데이터팩의 개발자·감사용 로그성 문자열 정제(미설치(count=0) 등)
  if (label.contains('미설치')) {
    return '';
  }
  // 공공데이터 API/운영기관 기준 n대 설치 정보 정제
  final countMatch = _installedCountNumberPattern.firstMatch(label);
  if (countMatch != null) {
    return labels.stationFacilityCountInstalled(countMatch.group(1)!);
  }
  label = label.replaceAll(_countMetaPattern, '');
  label = label.replaceAll(_fieldVerificationMetaPattern, '');
  label = label.replaceAll(_adminVerifiedMetaPattern, '');
  label = label.replaceAll(_locationWhitespacePattern, ' ').trim();
  return _normalizeFacilityLocationSpacing(label);
}

/// 원천 시설 설명에 붙어 있는 출구·출입구·방면·동선 표기를 표시용으로만 띄어 쓴다.
///
/// 전국 원천은 `9,10번출구사이`, `(1F)1번출입구옆(B1)대합실`,
/// `(1F)1번/2번출입구사이엘리베이터`처럼 붙여 쓰는 경우가 많다. 원천 문자열은
/// 고치지 않고 화면에 그릴 때 읽기 쉽게 정리하며, 앞 규칙이 만든 공백 위에 다른
/// 규칙이 다시 적용되도록 안정될 때까지 반복한다.
String _normalizeFacilityLocationSpacing(String label) =>
    normalizeFacilityDescriptionSpacing(label);

String _dataSourceLabel(String dataSourceType, AppLocalizations l10n) {
  return switch (dataSourceType) {
    'OFFICIAL_API' || 'OFFICIAL_FILE' => l10n.stationDataSourceOfficial,
    'OPERATOR_PAGE' => l10n.stationDataSourceOperator,
    'USER_REPORT' => l10n.stationDataSourceUserReport,
    'ADMIN_VERIFIED' => l10n.stationDataSourceAdminVerified,
    'PARTNER_FEED' => l10n.stationDataSourcePartnerFeed,
    _ => '',
  };
}

/// 확인 시점('YYYY-MM-DD' 또는 ISO datetime)을 오늘 기준 상대 표현으로 바꾼다.
/// '오늘 / 어제 / n일 전 / n주 전'으로 최신성을 한눈에 보여주고, 파싱 불가·미래·
/// 4주 이상 과거는 원문 날짜를 그대로 둬 오래된 안내는 정확한 날짜로 드러낸다.
String stationVerifiedRelativeLabel(
  String rawVerifiedAt, {
  DateTime? now,
  AppLocalizations? l10n,
}) {
  final labels = l10n ?? _koL10n;
  final raw = rawVerifiedAt.trim();
  if (raw.isEmpty) {
    return raw;
  }
  final parsed = DateTime.tryParse(raw);
  if (parsed == null) {
    return raw;
  }
  final effectiveNow = now ?? clock.now();
  final today = DateTime(
    effectiveNow.year,
    effectiveNow.month,
    effectiveNow.day,
  );
  final verifiedDay = DateTime(parsed.year, parsed.month, parsed.day);
  final days = today.difference(verifiedDay).inDays;
  if (days < 0) {
    return raw;
  }
  if (days == 0) {
    return labels.stationVerifiedToday;
  }
  if (days == 1) {
    return labels.stationVerifiedYesterday;
  }
  if (days < 7) {
    return labels.stationVerifiedDaysAgo(days);
  }
  if (days < 28) {
    return labels.stationVerifiedWeeksAgo(days ~/ 7);
  }
  return raw;
}
