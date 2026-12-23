import 'package:clock/clock.dart';
import '../../../core/format/station_name_format.dart';
import 'facility_status.dart';
import 'station_line.dart';

export 'current_location_models.dart';
export 'station_timetable_models.dart';

class FavoriteStation {
  const FavoriteStation({
    required this.userId,
    required this.stationId,
    this.lineId = '',
    required this.nameKo,
    required this.nameEn,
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
  final String region;
  final String dataQualityLevel;
  final String dataSourceType;
  final String lastVerifiedAt;
  final List<StationSearchLine> lines;
  final String addedAt;

  String get dataQualityLabel => _dataQualityLabel(dataQualityLevel);

  String get dataSourceLabel => _dataSourceLabel(dataSourceType);

  String get lineLabel {
    if (lines.isEmpty) {
      return '노선 정보 없음';
    }
    return lines.map((line) => line.name).join(', ');
  }

  String get semanticLabel {
    return '즐겨찾기 역, $nameKo, $lineLabel, $region';
  }
}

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

  String get dataSourceLabel => _dataSourceLabel(dataSourceType);

  String get lineLabel {
    if (lines.isEmpty) {
      return '노선 정보 없음';
    }
    return lines.map((line) => line.name).join(', ');
  }

  String get distanceLabel {
    final distance = distanceMeters;
    if (distance == null) {
      return '';
    }
    if (distance < 1000) {
      return '현재 위치에서 ${distance}m';
    }
    return '현재 위치에서 ${(distance / 1000).toStringAsFixed(1)}km';
  }

  String get semanticLabel {
    final distance = distanceLabel;
    if (distance.isEmpty) {
      return '$nameKo, $lineLabel, $region';
    }
    return '$nameKo, $distance, $lineLabel, $region';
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
    required this.phone,
  });

  factory StationContact.fromJson(Map<String, Object?> json) {
    return StationContact(
      lineId: _requiredString(json, 'lineId'),
      lineName: _stringOrEmpty(json, 'lineName'),
      phone: _requiredString(json, 'phone'),
    );
  }

  static final _hyphenPattern = RegExp(r'-+');
  static final _whitespacePattern = RegExp(r'\s+');

  final String lineId;
  final String lineName;
  final String phone;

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

  String get dataSourceLabel => _dataSourceLabel(dataSourceType);

  String get lineLabel {
    if (lines.isEmpty) {
      return '노선 정보 없음';
    }
    return lines.map((line) => line.name).join(', ');
  }

  String get displayName => formatKoreanStationName(nameKo);

  String get semanticLabel {
    return '$displayName 자세한 안내, $lineLabel';
  }
}

enum StairOnlyPathStatus { present, absent, unknown }

class StationExitInfo {
  const StationExitInfo({
    required this.id,
    required this.stationId,
    required this.exitNumber,
    required this.name,
    this.description = '',
    this.latitude,
    this.longitude,
    required this.hasElevatorConnection,
    this.hasStairOnlyPath = StairOnlyPathStatus.unknown,
    required this.dataConfidence,
    this.dataSourceType = '',
    this.fieldValidationStatus = 'UNKNOWN',
    this.lastVerifiedAt = '',
    this.nearbyDoorHint,
  });

  factory StationExitInfo.fromJson(Map<String, Object?> json) {
    return StationExitInfo(
      id: _requiredString(json, 'id'),
      stationId: _requiredString(json, 'stationId'),
      exitNumber: _requiredString(json, 'exitNumber'),
      name: _requiredString(json, 'name'),
      description: _stringOrEmpty(json, 'description'),
      latitude: _optionalDouble(json, 'latitude'),
      longitude: _optionalDouble(json, 'longitude'),
      hasElevatorConnection: _requiredBool(json, 'hasElevatorConnection'),
      hasStairOnlyPath: _stairOnlyPathStatusFromJson(json, 'hasStairOnlyPath'),
      dataConfidence: _requiredString(json, 'dataConfidence'),
      dataSourceType: _stringOrEmpty(json, 'dataSourceType'),
      fieldValidationStatus: _stringOrDefault(
        json,
        'fieldValidationStatus',
        'UNKNOWN',
      ),
      lastVerifiedAt: _stringOrEmpty(json, 'lastVerifiedAt'),
      nearbyDoorHint:
          _optionalString(json, 'nearbyDoorHint') ??
          _optionalString(json, 'fastExitDoors'),
    );
  }

  final String id;
  final String stationId;
  final String exitNumber;
  final String name;
  final String description;
  final double? latitude;
  final double? longitude;
  final bool hasElevatorConnection;
  final StairOnlyPathStatus hasStairOnlyPath;
  final String dataConfidence;
  final String dataSourceType;
  final String fieldValidationStatus;
  final String lastVerifiedAt;
  final String? nearbyDoorHint;

  bool get hasNearbyDoorHint =>
      nearbyDoorHint != null && nearbyDoorHint!.trim().isNotEmpty;

  bool get hasCoordinate => latitude != null && longitude != null;

  String? get stairPathLabel {
    return switch (hasStairOnlyPath) {
      StairOnlyPathStatus.present => '계단만 있는 길 있음',
      StairOnlyPathStatus.absent => '계단 없는 이동 가능',
      StairOnlyPathStatus.unknown => null,
    };
  }

  String get confidenceLabel => _dataConfidenceLabel(dataConfidence);

  String get dataSourceLabel => _dataSourceLabel(dataSourceType);

  String get fieldValidationLabel =>
      _fieldValidationLabel(fieldValidationStatus);

  String get verificationStatusLabel =>
      _fieldVerificationStatusLabel(fieldValidationStatus);

  String get semanticLabel {
    final parts = <String>[name];
    final desc = description.trim();
    if (desc.isNotEmpty) {
      parts.add(desc);
    }
    final stairLabel = stairPathLabel;
    if (stairLabel != null) {
      parts.add(stairLabel);
    }
    if (hasNearbyDoorHint) {
      parts.add('출구와 가까운 하차문 ${nearbyDoorHint!.trim()}');
    }
    final verifiedAt = lastVerifiedAt.trim();
    if (verifiedAt.isNotEmpty) {
      parts.add('최근 확인 ${stationVerifiedRelativeLabel(verifiedAt)}');
    }
    return parts.join(', ');
  }
}

class StationFacilityInfo {
  const StationFacilityInfo({
    required this.id,
    required this.stationId,
    required this.exitId,
    required this.type,
    required this.name,
    required this.floorFrom,
    required this.floorTo,
    this.latitude,
    this.longitude,
    required this.description,
    required this.status,
    required this.dataConfidence,
    this.dataSourceType = '',
    required this.lastUpdatedAt,
    this.fieldValidationStatus = 'UNKNOWN',
  });

  factory StationFacilityInfo.fromJson(Map<String, Object?> json) {
    return StationFacilityInfo(
      id: _requiredString(json, 'id'),
      stationId: _requiredString(json, 'stationId'),
      exitId: _stringOrEmpty(json, 'exitId'),
      type: _requiredString(json, 'type'),
      name: _requiredString(json, 'name'),
      floorFrom: _stringOrEmpty(json, 'floorFrom'),
      floorTo: _stringOrEmpty(json, 'floorTo'),
      latitude: _optionalDouble(json, 'latitude'),
      longitude: _optionalDouble(json, 'longitude'),
      description: _stringOrEmpty(json, 'description'),
      status: _requiredString(json, 'status'),
      dataConfidence: _requiredString(json, 'dataConfidence'),
      dataSourceType: _stringOrEmpty(json, 'dataSourceType'),
      lastUpdatedAt: _requiredString(json, 'lastUpdatedAt'),
      fieldValidationStatus: _stringOrDefault(
        json,
        'fieldValidationStatus',
        'UNKNOWN',
      ),
    );
  }

  /// 원천 응답이 미설치(`NOT_INSTALLED`)로 표기한 시설 행인지 판별한다.
  static bool isNotInstalledPayload(Map<String, Object?> json) {
    final installationStatus = _stringOrEmpty(
      json,
      'installationStatus',
    ).toUpperCase();
    if (installationStatus == 'NOT_INSTALLED') {
      return true;
    }
    final status = _stringOrEmpty(json, 'status').toUpperCase();
    return status == 'NOT_INSTALLED';
  }

  final String id;
  final String stationId;
  final String exitId;
  final String type;
  final String name;
  final String floorFrom;
  final String floorTo;
  final double? latitude;
  final double? longitude;
  final String description;
  final String status;
  final String dataConfidence;
  final String dataSourceType;
  final String lastUpdatedAt;
  final String fieldValidationStatus;

  String get typeLabel {
    return switch (type) {
      'ELEVATOR' => '엘리베이터',
      'ESCALATOR' => '에스컬레이터',
      'WHEELCHAIR_LIFT' => '휠체어 리프트',
      'RAMP' => '경사로',
      'ACCESSIBLE_TOILET' => '장애인 화장실',
      'TOILET' => '화장실',
      'NURSING_ROOM' => '수유실',
      'CUSTOMER_CENTER' => '고객센터',
      'STATION_OFFICE' => '역무실',
      _ => '시설',
    };
  }

  String get statusLabel {
    return switch (status) {
      'NORMAL' => '정상',
      'BROKEN' => '고장',
      'UNDER_CONSTRUCTION' => '공사 중',
      'CONSTRUCTION' => '공사 중',
      'CLOSED' => '폐쇄',
      'UNKNOWN' => '정상 운행',
      'USER_REPORTED' => '제보됨',
      'ADMIN_VERIFIED' => '확인 완료',
      'NEEDS_REPORT' => '현장 확인',
      'NEEDS_CHECK' => '정상 운행',
      _ => '정상 운행',
    };
  }

  FacilityStatusPresentation get statusPresentation =>
      facilityStatusPresentation(status);

  String get severityLabel => statusPresentation.severityLabel;

  String get statusTitle => statusPresentation.statusTitle;

  String get nextActionLabel => statusPresentation.nextActionLabel;

  String get nextActionDescription => statusPresentation.nextActionDescription;

  bool get needsAttention => statusPresentation.needsAttention;

  int get statusPriority => statusPresentation.priority;

  String get confidenceLabel => _dataConfidenceLabel(dataConfidence);

  String get dataSourceLabel => _dataSourceLabel(dataSourceType);

  String get fieldValidationLabel =>
      _fieldValidationLabel(fieldValidationStatus);

  String get verificationStatusLabel =>
      _fieldVerificationStatusLabel(fieldValidationStatus);

  String get locationLabel => formatFacilityLocationLabel(
    description: description,
    floorFrom: floorFrom,
    floorTo: floorTo,
  );

  String get checkedRelativeLabel =>
      stationVerifiedRelativeLabel(lastUpdatedAt).trim();

  String get updatedLabel => '최근 확인 $checkedRelativeLabel';

  /// 원천이 UNKNOWN/빈 값일 때는 운행 상태를 단정하지 않는다.
  bool get hasExplicitStatus {
    final normalized = status.trim().toUpperCase();
    return normalized.isNotEmpty && normalized != 'UNKNOWN';
  }

  /// 상세 화면에서 보여 줄 구체적 위치 설명. 설치 대수 요약·미설치 로그처럼
  /// 시설별 상세가 없는 문구는 빈 값으로 둔다.
  String get detailLocationLabel {
    final raw = description.trim();
    if (raw.isEmpty || _aggregateFacilityDescriptionPattern.hasMatch(raw)) {
      return '';
    }
    final label = _facilityUserLocationLabel(raw);
    if (label.isEmpty ||
        label == '미설치' ||
        _countOnlyLocationPattern.hasMatch(label)) {
      return '';
    }
    return label;
  }

  /// 카드에 한 줄로 보여 줄 위치. 안내 문구 대체값·미설치 기록·제목과 겹치는
  /// 설치 대수는 숨긴다.
  String get cardLocationLabel {
    final label = locationLabel;
    if (label.isEmpty ||
        label == '역내 위치 안내 참조' ||
        label == '미설치' ||
        (_countOnlyLocationPattern.hasMatch(label) &&
            displayName.contains(label))) {
      return '';
    }
    return label;
  }

  /// 교통약자정보 표의 값 칸에 넣을 위치·설치 대수 요약.
  /// 위치 설명이 없으면 층, 그것도 없으면 설치 사실만 적는다.
  String get accessibilitySummaryValue {
    final detail = detailLocationLabel;
    if (detail.isNotEmpty) {
      return detail;
    }
    final raw = description.trim();
    if (raw.isNotEmpty) {
      final countMatch = _installedCountLabelPattern.firstMatch(raw);
      if (countMatch != null) {
        return countMatch.group(1)!;
      }
      final normalized = _normalizeFacilityLocationSpacing(
        raw
            .replaceAll(_countMetaPattern, '')
            .replaceAll(_fieldVerificationMetaPattern, '')
            .replaceAll(_adminVerifiedMetaPattern, '')
            .replaceAll(_locationWhitespacePattern, ' ')
            .trim(),
      );
      if (normalized.isNotEmpty &&
          !normalized.contains('미설치') &&
          normalized != '역내 위치 안내 참조' &&
          !_aggregateFacilityDescriptionPattern.hasMatch(normalized)) {
        return normalized;
      }
    }
    final floor = detailFloorLabel;
    if (floor.isNotEmpty) {
      return floor;
    }
    return '설치';
  }

  /// 상세 화면에서 보여 줄 층 정보(예: `B1 ↔ 1F`). 없으면 빈 값.
  String get detailFloorLabel {
    final from = floorFrom.trim();
    final to = floorTo.trim();
    if (from.isEmpty && to.isEmpty) {
      return '';
    }
    if (from.isEmpty) {
      return to;
    }
    if (to.isEmpty) {
      return from;
    }
    return '$from ↔ $to';
  }

  /// 위치·층·주의 상태 중 시설을 상세로 열 만한 근거가 있는지 판단한다.
  /// 역명·종류·확인 시각처럼 모든 시설에 붙는 공통 값만 있으면 상세 진입을 두지 않는다.
  bool get hasDetail =>
      detailLocationLabel.isNotEmpty ||
      detailFloorLabel.isNotEmpty ||
      needsAttention;

  /// 사용자 친화적 한국어 표준 시설 명칭.
  /// (예: '1번 출구 엘리베이터', '승강기 2호기 (지상 ↔ 대합실)', '한대앞 방면 승강기 2호기')
  String get displayName => formatFacilityDisplayName(
    name: name,
    type: type,
    description: description,
    floorFrom: floorFrom,
    floorTo: floorTo,
  );

  String get semanticLabel {
    return '$displayName, $typeLabel, $statusTitle, $locationLabel, $updatedLabel, $nextActionLabel';
  }

  /// 시설 카드는 상세 데이터가 있을 때만 탭으로 상세 화면을 연다. 제보는 상세
  /// 화면의 버튼에서만 제공하므로 카드 라벨의 다음 행동은 상세 보기다.
  String get cardSemanticLabel {
    final location = cardLocationLabel;
    final checked = checkedRelativeLabel;
    return [
      displayName,
      typeLabel,
      statusTitle,
      if (location.isNotEmpty) location,
      if (checked.isNotEmpty) '최근 확인 $checked',
      if (hasDetail) '시설 상세 보기',
    ].join(', ');
  }
}

/// 시설 유형을 참조 앱 편의시설 순서에 맞춘다.
int facilityTypeSortOrder(String type) {
  return switch (type.trim().toUpperCase()) {
    'ELEVATOR' => 10,
    'ESCALATOR' => 20,
    'WHEELCHAIR_LIFT' => 30,
    'RAMP' => 40,
    'ACCESSIBLE_TOILET' => 50,
    'TOILET' => 60,
    'NURSING_ROOM' => 70,
    'CUSTOMER_CENTER' || 'STATION_OFFICE' => 80,
    'BICYCLE' || 'BICYCLE_RACK' => 90,
    'PARKING' => 100,
    'MEETING_POINT' || 'MEETING_AREA' => 110,
    'CULTURE_SPACE' || 'CULTURE_SPOT' => 120,
    'DOCUMENT_MACHINE' || 'MINWON_KIOSK' => 130,
    'TOURIST_CENTER' || 'TOURIST_INFORMATION' => 140,
    'TRAIN_OFFICE' => 150,
    'LOST_ITEM' || 'LOST_AND_FOUND' => 160,
    'LOCKER' || 'STORAGE' => 170,
    _ => 900,
  };
}

/// 같은 유형 안에서 `11호기`가 `2호기`보다 앞서지 않도록 숫자를 수로 비교한다.
int compareFacilityNaturalOrder(
  StationFacilityInfo left,
  StationFacilityInfo right,
) {
  final typeOrder = facilityTypeSortOrder(
    left.type,
  ).compareTo(facilityTypeSortOrder(right.type));
  if (typeOrder != 0) {
    return typeOrder;
  }
  final typeName = left.type.compareTo(right.type);
  if (typeName != 0) {
    return typeName;
  }
  final unitOrder = _compareNullableInt(
    _facilityUnitNumber(left),
    _facilityUnitNumber(right),
  );
  if (unitOrder != 0) {
    return unitOrder;
  }
  final nameOrder = compareNaturalText(left.displayName, right.displayName);
  if (nameOrder != 0) {
    return nameOrder;
  }
  final sourceNameOrder = compareNaturalText(left.name, right.name);
  if (sourceNameOrder != 0) {
    return sourceNameOrder;
  }
  final locationOrder = compareNaturalText(
    left.locationLabel,
    right.locationLabel,
  );
  if (locationOrder != 0) {
    return locationOrder;
  }
  return left.id.compareTo(right.id);
}

final _facilityUnitNumberPattern = RegExp(r'(\d+)\s*호기');
final _facilityTrailingNumberPattern = RegExp(r'(\d+)\s*$');

int? _facilityUnitNumber(StationFacilityInfo facility) {
  final fromDisplay = _facilityUnitNumberPattern
      .firstMatch(facility.displayName)
      ?.group(1);
  if (fromDisplay != null) {
    return int.tryParse(fromDisplay);
  }
  final fromName = _facilityTrailingNumberPattern
      .firstMatch(facility.name.trim())
      ?.group(1);
  return int.tryParse(fromName ?? '');
}

int _compareNullableInt(int? left, int? right) {
  if (left == right) {
    return 0;
  }
  if (left == null) {
    return 1;
  }
  if (right == null) {
    return -1;
  }
  return left.compareTo(right);
}

int compareNaturalText(String left, String right) {
  final leftTokens = _naturalTokens(left);
  final rightTokens = _naturalTokens(right);
  final length = leftTokens.length < rightTokens.length
      ? leftTokens.length
      : rightTokens.length;
  for (var index = 0; index < length; index++) {
    final leftToken = leftTokens[index];
    final rightToken = rightTokens[index];
    final leftNumber = int.tryParse(leftToken);
    final rightNumber = int.tryParse(rightToken);
    if (leftNumber != null && rightNumber != null) {
      final numeric = leftNumber.compareTo(rightNumber);
      if (numeric != 0) {
        return numeric;
      }
      continue;
    }
    final textOrder = leftToken.compareTo(rightToken);
    if (textOrder != 0) {
      return textOrder;
    }
  }
  return leftTokens.length.compareTo(rightTokens.length);
}

final _naturalTokenPattern = RegExp(r'\d+|\D+');

List<String> _naturalTokens(String value) {
  return [
    for (final match in _naturalTokenPattern.allMatches(value)) match.group(0)!,
  ];
}

class SubwayLineOption {
  const SubwayLineOption({
    required this.id,
    required this.name,
    required this.color,
    required this.region,
    required this.lineCode,
    required this.active,
  });

  factory SubwayLineOption.fromJson(Map<String, Object?> json) {
    return SubwayLineOption(
      id: _requiredString(json, 'id'),
      name: _requiredString(json, 'name'),
      color: _requiredString(json, 'color'),
      region: _requiredString(json, 'region'),
      lineCode: _stringOrEmpty(json, 'lineCode'),
      active: _requiredBool(json, 'active'),
    );
  }

  final String id;
  final String name;
  final String color;
  final String region;
  final String lineCode;
  final bool active;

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

final _installedCountLabelPattern = RegExp(r'(\d+대\s*설치)');
final _countMetaPattern = RegExp(r'\(?\s*count\s*=\s*\d+\s*\)?');
final _fieldVerificationMetaPattern = RegExp(r'현장\s*(검[증]됨|검[증] 전|재확인\s*필요)');
final _adminVerifiedMetaPattern = RegExp(r'관리자\s*검[수]');
final _locationWhitespacePattern = RegExp(r'\s+');
final _aggregateFacilityDescriptionPattern = RegExp(r'실시간 운행 상태가 아닙니다');
final _countOnlyLocationPattern = RegExp(r'^\d+대\s*설치$');

/// 시설 위치 원천 설명을 표시용 사용자 문구로 정리한다.
///
/// 원천 `description` 값은 바꾸지 않고 화면에 그릴 때만 정리한다. 정리 결과가
/// 비면 층 정보로, 층 정보도 없으면 안내 문구로 대체한다.
String formatFacilityLocationLabel({
  required String description,
  required String floorFrom,
  required String floorTo,
}) {
  final descriptionLabel = _facilityUserLocationLabel(description);
  if (descriptionLabel.isNotEmpty) {
    return descriptionLabel;
  }
  if (floorFrom.trim().isNotEmpty && floorTo.trim().isNotEmpty) {
    return '$floorFrom-$floorTo';
  }
  return '역내 위치 안내 참조';
}

String _facilityUserLocationLabel(String description) {
  var label = description.trim();
  // 정적 데이터팩의 개발자·감사용 로그성 문자열 정제(미설치(count=0) 등)
  if (label.contains('미설치')) {
    return '미설치';
  }
  // 공공데이터 API/운영기관 기준 n대 설치 정보 정제
  final countMatch = _installedCountLabelPattern.firstMatch(label);
  if (countMatch != null) {
    return countMatch.group(1)!;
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

String _dataSourceLabel(String dataSourceType) {
  return switch (dataSourceType) {
    'OFFICIAL_API' => '공식 안내',
    'OFFICIAL_FILE' => '공식 안내',
    'OPERATOR_PAGE' => '운영기관 안내',
    'USER_REPORT' => '이용자 제보',
    'ADMIN_VERIFIED' => '확인된 안내',
    'PARTNER_FEED' => '연계 안내',
    _ => '',
  };
}

/// 확인 시점('YYYY-MM-DD' 또는 ISO datetime)을 오늘 기준 상대 표현으로 바꾼다.
/// '오늘 / 어제 / n일 전 / n주 전'으로 최신성을 한눈에 보여주고, 파싱 불가·미래·
/// 4주 이상 과거는 원문 날짜를 그대로 둬 오래된 안내는 정확한 날짜로 드러낸다.
String stationVerifiedRelativeLabel(String rawVerifiedAt, {DateTime? now}) {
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
    return '오늘';
  }
  if (days == 1) {
    return '어제';
  }
  if (days < 7) {
    return '$days일 전';
  }
  if (days < 28) {
    return '${days ~/ 7}주 전';
  }
  return raw;
}
