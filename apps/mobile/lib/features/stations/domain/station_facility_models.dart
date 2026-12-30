part of 'station_models.dart';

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

  static String defaultNameOf(String exitNumber, AppLocalizations l10n) =>
      '${exitNumber.trim()}${l10n.stationExitNumberSuffix}';

  static String defaultKoreanName(String exitNumber) =>
      defaultNameOf(exitNumber, _koL10n);

  String displayNameOf(AppLocalizations l10n) {
    final trimmed = name.trim();
    if (trimmed.isEmpty || trimmed == defaultKoreanName(exitNumber)) {
      return defaultNameOf(exitNumber, l10n);
    }
    return trimmed;
  }

  bool get hasNearbyDoorHint =>
      nearbyDoorHint != null && nearbyDoorHint!.trim().isNotEmpty;

  bool get hasCoordinate => latitude != null && longitude != null;

  String? get stairPathLabel => stairPathLabelOf(_koL10n);

  String? stairPathLabelOf(AppLocalizations l10n) {
    return switch (hasStairOnlyPath) {
      StairOnlyPathStatus.present => l10n.stationExitStairPresent,
      StairOnlyPathStatus.absent => l10n.stationExitStairAbsent,
      StairOnlyPathStatus.unknown => null,
    };
  }

  String get confidenceLabel => _dataConfidenceLabel(dataConfidence);

  String get dataSourceLabel => dataSourceLabelOf(_koL10n);

  String dataSourceLabelOf(AppLocalizations l10n) =>
      _dataSourceLabel(dataSourceType, l10n);

  String get fieldValidationLabel =>
      _fieldValidationLabel(fieldValidationStatus);

  String get verificationStatusLabel =>
      _fieldVerificationStatusLabel(fieldValidationStatus);

  String get semanticLabel => semanticLabelOf(_koL10n);

  String semanticLabelOf(AppLocalizations l10n) {
    final parts = <String>[displayNameOf(l10n)];
    final desc = description.trim();
    if (desc.isNotEmpty) {
      parts.add(desc);
    }
    final stairLabel = stairPathLabelOf(l10n);
    if (stairLabel != null) {
      parts.add(stairLabel);
    }
    if (hasNearbyDoorHint) {
      parts.add(l10n.stationExitNearDoorSemantic(nearbyDoorHint!.trim()));
    }
    final verifiedAt = lastVerifiedAt.trim();
    if (verifiedAt.isNotEmpty) {
      parts.add(
        l10n.stationExitVerifiedRecently(
          stationVerifiedRelativeLabel(verifiedAt, l10n: l10n),
        ),
      );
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

  String get typeLabel => typeLabelOf(_koL10n);

  String typeLabelOf(AppLocalizations l10n) {
    return switch (type) {
      'ELEVATOR' => l10n.facilityNameElevator,
      'ESCALATOR' => l10n.facilityNameEscalator,
      'WHEELCHAIR_LIFT' => l10n.facilityNameWheelchairLift,
      'RAMP' => l10n.facilityTypeRamp,
      'ACCESSIBLE_TOILET' => l10n.facilityTypeAccessibleToilet,
      'TOILET' => l10n.facilityTypeToilet,
      'NURSING_ROOM' => l10n.facilityTypeNursingRoom,
      'CUSTOMER_CENTER' => l10n.facilityTypeCustomerCenter,
      'STATION_OFFICE' => l10n.facilityTypeStationOffice,
      _ => l10n.facilityNameFacility,
    };
  }

  String get statusLabel => statusLabelOf(_koL10n);

  String statusLabelOf(AppLocalizations l10n) {
    return switch (status.trim().toUpperCase()) {
      'NORMAL' => l10n.facilityStatusNormalLabel,
      'BROKEN' ||
      'OUT_OF_SERVICE' ||
      'UNAVAILABLE' => l10n.facilityStatusBrokenShort,
      'UNDER_CONSTRUCTION' ||
      'CONSTRUCTION' => l10n.facilityStatusUnderConstruction,
      'CLOSED' => l10n.facilityStatusClosed,
      'USER_REPORTED' => l10n.facilityStatusUserReported,
      'ADMIN_VERIFIED' => l10n.facilityStatusAdminVerified,
      _ => '',
    };
  }

  FacilityStatusPresentation get statusPresentation =>
      statusPresentationOf(_koL10n);

  FacilityStatusPresentation statusPresentationOf(AppLocalizations l10n) =>
      facilityStatusPresentation(status, l10n);

  String get severityLabel => statusPresentation.severityLabel;

  String severityLabelOf(AppLocalizations l10n) =>
      statusPresentationOf(l10n).severityLabel;

  String get statusTitle => statusPresentation.statusTitle;

  String statusTitleOf(AppLocalizations l10n) =>
      statusPresentationOf(l10n).statusTitle;

  String get nextActionLabel => statusPresentation.nextActionLabel;

  String nextActionLabelOf(AppLocalizations l10n) =>
      statusPresentationOf(l10n).nextActionLabel;

  String get nextActionDescription => statusPresentation.nextActionDescription;

  String nextActionDescriptionOf(AppLocalizations l10n) =>
      statusPresentationOf(l10n).nextActionDescription;

  bool get needsAttention => statusPresentation.needsAttention;

  int get statusPriority => statusPresentation.priority;

  String get confidenceLabel => _dataConfidenceLabel(dataConfidence);

  String get dataSourceLabel => dataSourceLabelOf(_koL10n);

  String dataSourceLabelOf(AppLocalizations l10n) =>
      _dataSourceLabel(dataSourceType, l10n);

  String get fieldValidationLabel =>
      _fieldValidationLabel(fieldValidationStatus);

  String get verificationStatusLabel =>
      _fieldVerificationStatusLabel(fieldValidationStatus);

  String get locationLabel => locationLabelOf(_koL10n);

  String locationLabelOf(AppLocalizations l10n) => formatFacilityLocationLabel(
    description: description,
    floorFrom: floorFrom,
    floorTo: floorTo,
    l10n: l10n,
  );

  /// 원천이 UNKNOWN/빈 값일 때는 운행 상태를 단정하지 않는다.
  bool get hasExplicitStatus {
    final normalized = status.trim().toUpperCase();
    return normalized.isNotEmpty && normalized != 'UNKNOWN';
  }

  /// 상세 화면에서 보여 줄 구체적 위치 설명. 설치 대수 요약·미설치 로그처럼
  /// 시설별 상세가 없는 문구는 빈 값으로 둔다.
  String get detailLocationLabel => detailLocationLabelOf(_koL10n);

  String detailLocationLabelOf(AppLocalizations l10n) {
    final raw = description.trim();
    if (raw.isEmpty || _aggregateFacilityDescriptionPattern.hasMatch(raw)) {
      return '';
    }
    // 원천 설명의 미설치·설치 대수 표기는 표시 언어로 바꾸기 전에 판별한다.
    if (raw.contains('미설치') || _installedCountNumberPattern.hasMatch(raw)) {
      return '';
    }
    final label = _facilityUserLocationLabel(raw, l10n);
    return label;
  }

  /// 교통약자정보 표의 값 칸에 넣을 위치·설치 대수 요약.
  /// 위치 설명이 없으면 층, 그것도 없으면 설치 사실만 적는다.
  String get accessibilitySummaryValue => accessibilitySummaryValueOf(_koL10n);

  String accessibilitySummaryValueOf(AppLocalizations l10n) {
    final detail = detailLocationLabelOf(l10n);
    if (detail.isNotEmpty) {
      return detail;
    }
    final raw = description.trim();
    if (raw.isNotEmpty) {
      final countMatch = _installedCountNumberPattern.firstMatch(raw);
      if (countMatch != null) {
        return l10n.stationFacilityCountInstalled(countMatch.group(1)!);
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
    return l10n.stationFacilityInstalled;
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

  /// 사용자 친화적 한국어 표준 시설 명칭.
  /// (예: '1번 출구 엘리베이터', '승강기 2호기 (지상 ↔ 대합실)', '한대앞 방면 승강기 2호기')
  String get displayName => displayNameOf(_koL10n);

  String displayNameOf(AppLocalizations l10n) => formatFacilityDisplayName(
    name: name,
    type: type,
    description: description,
    floorFrom: floorFrom,
    floorTo: floorTo,
    l10n: l10n,
  );
}

class StationFacilityStatusInfo {
  const StationFacilityStatusInfo({
    required this.facilityId,
    required this.status,
    required this.statusOrigin,
  });

  factory StationFacilityStatusInfo.fromJson(Map<String, Object?> json) {
    return StationFacilityStatusInfo(
      facilityId: _requiredString(json, 'facilityId'),
      status: _requiredString(json, 'status'),
      statusOrigin: _requiredString(json, 'statusOrigin'),
    );
  }

  final String facilityId;
  final String status;
  final String statusOrigin;

  bool get isRealtime => statusOrigin.trim().toUpperCase() == 'REALTIME';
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
