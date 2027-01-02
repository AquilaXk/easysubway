import '../../../generated/journey_v3/journey_v3_contract.dart';

export '../../../generated/journey_v3/journey_v3_contract.dart'
    show FarePreference, Journey, JourneyFareStatus, JourneyRideLeg;

sealed class JourneyTemporalQuery {
  const JourneyTemporalQuery();

  Map<String, Object?> toJson();

  static JourneyTemporalQuery fromJson(Map<String, Object?> json) {
    final kind = json['kind'];
    return switch (kind) {
      'DEPART_BETWEEN' => JourneyDepartBetweenQuery.fromJson(json),
      'ARRIVE_BY' => JourneyArriveByQuery.fromJson(json),
      'LAST_CONNECTION' => JourneyLastConnectionQuery.fromJson(json),
      _ => throw FormatException('Unknown temporal query kind: $kind'),
    };
  }
}

class JourneyDepartBetweenQuery extends JourneyTemporalQuery {
  const JourneyDepartBetweenQuery({
    required this.earliestReadyAt,
    required this.latestReadyAt,
  });

  factory JourneyDepartBetweenQuery.fromJson(Map<String, Object?> json) {
    JourneyV3Validation.exactKeys(json, {
      'kind',
      'earliestReadyAt',
      'latestReadyAt',
    });
    final earliest = JourneyV3Validation.rfc3339(
      json['earliestReadyAt'],
      'earliestReadyAt',
    );
    final latest = JourneyV3Validation.rfc3339(
      json['latestReadyAt'],
      'latestReadyAt',
    );
    if (!latest.isAfter(earliest)) {
      throw const FormatException(
        'latestReadyAt must be strictly after earliestReadyAt',
      );
    }
    return JourneyDepartBetweenQuery(
      earliestReadyAt: earliest,
      latestReadyAt: latest,
    );
  }

  final DateTime earliestReadyAt;
  final DateTime latestReadyAt;

  @override
  Map<String, Object?> toJson() => {
    'kind': 'DEPART_BETWEEN',
    'earliestReadyAt': JourneyV3Validation.rfc3339Wire(earliestReadyAt),
    'latestReadyAt': JourneyV3Validation.rfc3339Wire(latestReadyAt),
  };
}

class JourneyArriveByQuery extends JourneyTemporalQuery {
  const JourneyArriveByQuery({
    required this.earliestReadyAt,
    required this.arrivalDeadline,
  });

  factory JourneyArriveByQuery.fromJson(Map<String, Object?> json) {
    JourneyV3Validation.exactKeys(json, {
      'kind',
      'earliestReadyAt',
      'arrivalDeadline',
    });
    final earliest = JourneyV3Validation.rfc3339(
      json['earliestReadyAt'],
      'earliestReadyAt',
    );
    final deadline = JourneyV3Validation.rfc3339(
      json['arrivalDeadline'],
      'arrivalDeadline',
    );
    if (!deadline.isAfter(earliest)) {
      throw const FormatException(
        'arrivalDeadline must be strictly after earliestReadyAt',
      );
    }
    return JourneyArriveByQuery(
      earliestReadyAt: earliest,
      arrivalDeadline: deadline,
    );
  }

  final DateTime earliestReadyAt;
  final DateTime arrivalDeadline;

  @override
  Map<String, Object?> toJson() => {
    'kind': 'ARRIVE_BY',
    'earliestReadyAt': JourneyV3Validation.rfc3339Wire(earliestReadyAt),
    'arrivalDeadline': JourneyV3Validation.rfc3339Wire(arrivalDeadline),
  };
}

class JourneyLastConnectionQuery extends JourneyTemporalQuery {
  const JourneyLastConnectionQuery({required this.serviceDate});

  factory JourneyLastConnectionQuery.fromJson(Map<String, Object?> json) {
    JourneyV3Validation.exactKeys(json, {'kind', 'serviceDate'});
    final date = JourneyDate.parse(json['serviceDate']);
    return JourneyLastConnectionQuery(serviceDate: date.toString());
  }

  final String serviceDate;

  @override
  Map<String, Object?> toJson() => {
    'kind': 'LAST_CONNECTION',
    'serviceDate': serviceDate,
  };
}

/// 계약 `JourneyLastConnectionProfileSummary`.
class JourneyLastConnectionSummary {
  const JourneyLastConnectionSummary({
    required this.latestFeasibleDeparture,
    required this.lastConnectionJourneyId,
    required this.saferAlternativeJourneyIds,
    required this.recommendedJourneyIds,
  });

  factory JourneyLastConnectionSummary.fromJson(Map<String, Object?> json) {
    JourneyV3Validation.exactKeys(json, {
      'kind',
      'latestFeasibleDeparture',
      'lastConnectionJourneyId',
      'saferAlternativeJourneyIds',
      'recommendedJourneyIds',
    });
    if (json['kind'] != 'LAST_CONNECTION') {
      throw FormatException(
        'Unexpected last connection summary kind: ${json['kind']}',
      );
    }
    return JourneyLastConnectionSummary(
      latestFeasibleDeparture: JourneyV3Validation.rfc3339(
        json['latestFeasibleDeparture'],
        'latestFeasibleDeparture',
      ),
      lastConnectionJourneyId: JourneyV3Validation.nonBlank(
        json['lastConnectionJourneyId'],
        'lastConnectionJourneyId',
      ),
      saferAlternativeJourneyIds: JourneyV3Validation.list(
        json['saferAlternativeJourneyIds'],
        'saferAlternativeJourneyIds',
        (v) => JourneyV3Validation.nonBlank(v, 'saferAlternativeJourneyId'),
        maximum: 3,
        unique: true,
      ),
      recommendedJourneyIds: JourneyV3Validation.list(
        json['recommendedJourneyIds'],
        'recommendedJourneyIds',
        (v) => JourneyV3Validation.nonBlank(v, 'recommendedJourneyId'),
        minimum: 1,
        maximum: 3,
        unique: true,
      ),
    );
  }

  final DateTime latestFeasibleDeparture;
  final String lastConnectionJourneyId;
  final List<String> saferAlternativeJourneyIds;
  final List<String> recommendedJourneyIds;

  Map<String, Object?> toJson() => {
    'kind': 'LAST_CONNECTION',
    'latestFeasibleDeparture': JourneyV3Validation.rfc3339Wire(
      latestFeasibleDeparture,
    ),
    'lastConnectionJourneyId': lastConnectionJourneyId,
    'saferAlternativeJourneyIds': saferAlternativeJourneyIds,
    'recommendedJourneyIds': recommendedJourneyIds,
  };
}

/// 막차 시각 산출의 시간표 기준.
///
/// 검증된 임시 연장 피드 없이 [specialOverride]를 추정 반영하지 않는다.
enum JourneyLastTrainScheduleBasis {
  regularOnly('regular_only'),
  holidayVerified('holiday_verified'),
  specialOverride('special_override');

  const JourneyLastTrainScheduleBasis(this.wireValue);

  final String wireValue;
}

/// 보조·직접 막차 조회의 확인 상태.
enum JourneyLastConnectionCheckStatus {
  /// 막차 확인 대상이 아님(주간 검색 등).
  notApplicable,

  /// 보조 막차 조회 진행 중.
  pending,

  /// 막차 정보 확보 완료(신선도·기준 검증은 경고 평가 단계에서 수행).
  verified,

  /// 심야 확인 대상이나 막차 정보를 확보하지 못함(실패·제외 노선 폐기·경유지 조회 불가 등).
  unavailable,
}

final _serviceDatePattern = RegExp(r'^(\d{4})-(\d{2})-(\d{2})$');

DateTime? _tryParseStrictServiceDate(String serviceDate) {
  final match = _serviceDatePattern.firstMatch(serviceDate);
  if (match == null) return null;
  final year = int.parse(match.group(1)!);
  final month = int.parse(match.group(2)!);
  final day = int.parse(match.group(3)!);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  final parsed = DateTime.utc(year, month, day);
  if (parsed.year != year || parsed.month != month || parsed.day != day) {
    return null;
  }
  return parsed;
}

/// 운행일(`YYYY-MM-DD`)과 기존 캘린더 휴일 확인 여부로 [JourneyLastTrainScheduleBasis]를 결정한다.
///
/// - 날짜 형식이 유효하지 않으면 `null`(기준 불명)을 반환한다.
/// - 검증된 임시 연장 피드([hasVerifiedSpecialOverrideFeed])가 명시적으로 true일 때만
///   [JourneyLastTrainScheduleBasis.specialOverride]를 반환한다.
/// - 기존 캘린더 기준(일요일 또는 캘린더 휴일 확인)이면
///   [JourneyLastTrainScheduleBasis.holidayVerified]를 반환한다.
/// - 그 외에는 정규 시간표 기준([JourneyLastTrainScheduleBasis.regularOnly])을 반환한다.
JourneyLastTrainScheduleBasis? resolveJourneyLastTrainScheduleBasis({
  required String serviceDate,
  bool? isHolidayCalendarDay,
  bool hasVerifiedSpecialOverrideFeed = false,
}) {
  final parsed = _tryParseStrictServiceDate(serviceDate);
  if (parsed == null) return null;
  if (hasVerifiedSpecialOverrideFeed) {
    return JourneyLastTrainScheduleBasis.specialOverride;
  }
  if (isHolidayCalendarDay == true || parsed.weekday == DateTime.sunday) {
    return JourneyLastTrainScheduleBasis.holidayVerified;
  }
  return JourneyLastTrainScheduleBasis.regularOnly;
}

/// 전체 경로 막차 조회 결과에서 경고 판단에 쓰는 최소 사실 정보.
class JourneyLastConnectionInfo {
  const JourneyLastConnectionInfo({
    required this.serviceDate,
    required this.latestFeasibleDeparture,
    required this.lastConnectionJourneyId,
    this.calculatedAt,
    this.validUntil,
    this.scheduleBasis,
  });

  final String serviceDate;
  final DateTime latestFeasibleDeparture;
  final String lastConnectionJourneyId;
  final DateTime? calculatedAt;
  final DateTime? validUntil;
  final JourneyLastTrainScheduleBasis? scheduleBasis;

  @override
  bool operator ==(Object other) =>
      other is JourneyLastConnectionInfo &&
      serviceDate == other.serviceDate &&
      latestFeasibleDeparture == other.latestFeasibleDeparture &&
      lastConnectionJourneyId == other.lastConnectionJourneyId &&
      calculatedAt == other.calculatedAt &&
      validUntil == other.validUntil &&
      scheduleBasis == other.scheduleBasis;

  @override
  int get hashCode => Object.hash(
    serviceDate,
    latestFeasibleDeparture,
    lastConnectionJourneyId,
    calculatedAt,
    validUntil,
    scheduleBasis,
  );
}

class JourneyProfileRequest {
  const JourneyProfileRequest({
    required this.requestId,
    required this.originStationId,
    required this.destinationStationId,
    required this.temporalQuery,
    required this.timePolicy,
    required this.walkingPace,
    required this.mobilityProfile,
    required this.constraintMode,
    required this.maxTransfers,
    required this.alternativeCount,
    this.excludeLines = const <String>[],
    this.excludeExpress = false,
    this.farePreference = FarePreference.balanced,
    this.avoidCrowded = false,
  });

  factory JourneyProfileRequest.fromJson(Map<String, Object?> json) {
    final expectedKeys = {
      'requestId',
      'originStationId',
      'destinationStationId',
      'temporalQuery',
      'timePolicy',
      'walkingPace',
      'mobilityProfile',
      'constraintMode',
      'maxTransfers',
      'alternativeCount',
      if (json.containsKey('excludeLines')) 'excludeLines',
      if (json.containsKey('excludeExpress')) 'excludeExpress',
      if (json.containsKey('farePreference')) 'farePreference',
      if (json.containsKey('avoidCrowded')) 'avoidCrowded',
    };
    JourneyV3Validation.exactKeys(json, expectedKeys);
    final mobilityProfile = MobilityProfileWire.fromWire(
      json['mobilityProfile'],
    );
    final constraintMode = ConstraintModeWire.fromWire(json['constraintMode']);
    if (mobilityProfile == MobilityProfile.noStairs &&
        constraintMode == ConstraintMode.none) {
      throw const FormatException('NO_STAIRS plus NONE is forbidden');
    }
    final rawTemporal = json['temporalQuery'];
    if (rawTemporal is! Map<String, Object?>) {
      throw const FormatException('temporalQuery must be object');
    }
    final excludeLines = json.containsKey('excludeLines')
        ? JourneyV3Validation.list(
            json['excludeLines'],
            'excludeLines',
            (v) => JourneyV3Validation.nonBlank(v, 'excludeLines'),
            maximum: 32,
            unique: true,
          )
        : const <String>[];
    final excludeExpress = json.containsKey('excludeExpress')
        ? JourneyV3Validation.boolean(json['excludeExpress'], 'excludeExpress')
        : false;
    final farePreference = json.containsKey('farePreference')
        ? JourneyV3Validation.enumWire(
            json['farePreference'],
            'farePreference',
            FarePreferenceWire.fromWire,
          )
        : FarePreference.balanced;
    final avoidCrowded = json.containsKey('avoidCrowded')
        ? JourneyV3Validation.boolean(json['avoidCrowded'], 'avoidCrowded')
        : false;
    return JourneyProfileRequest(
      requestId: JourneyV3Validation.ulid(json['requestId'], 'requestId'),
      originStationId: JourneyV3Validation.nonBlank(
        json['originStationId'],
        'originStationId',
      ),
      destinationStationId: JourneyV3Validation.nonBlank(
        json['destinationStationId'],
        'destinationStationId',
      ),
      temporalQuery: JourneyTemporalQuery.fromJson(rawTemporal),
      timePolicy: TimePolicyWire.fromWire(json['timePolicy']),
      walkingPace: WalkingPaceWire.fromWire(json['walkingPace']),
      mobilityProfile: mobilityProfile,
      constraintMode: constraintMode,
      maxTransfers: JourneyV3Validation.integer(
        json['maxTransfers'],
        'maxTransfers',
        0,
        3,
      ),
      alternativeCount: JourneyV3Validation.integer(
        json['alternativeCount'],
        'alternativeCount',
        1,
        3,
      ),
      excludeLines: excludeLines,
      excludeExpress: excludeExpress,
      farePreference: farePreference,
      avoidCrowded: avoidCrowded,
    );
  }

  final String requestId;
  final String originStationId;
  final String destinationStationId;
  final JourneyTemporalQuery temporalQuery;
  final TimePolicy timePolicy;
  final WalkingPace walkingPace;
  final MobilityProfile mobilityProfile;
  final ConstraintMode constraintMode;
  final int maxTransfers;
  final int alternativeCount;
  final List<String> excludeLines;
  final bool excludeExpress;
  final FarePreference farePreference;
  final bool avoidCrowded;

  Map<String, Object?> toJson() => {
    'requestId': requestId,
    'originStationId': originStationId,
    'destinationStationId': destinationStationId,
    'temporalQuery': temporalQuery.toJson(),
    'timePolicy': timePolicy.wire,
    'walkingPace': walkingPace.wire,
    'mobilityProfile': mobilityProfile.wire,
    'constraintMode': constraintMode.wire,
    'maxTransfers': maxTransfers,
    'alternativeCount': alternativeCount,
    if (excludeLines.isNotEmpty) 'excludeLines': excludeLines,
    if (excludeExpress) 'excludeExpress': excludeExpress,
    if (farePreference != FarePreference.balanced)
      'farePreference': farePreference.wire,
    if (avoidCrowded) 'avoidCrowded': avoidCrowded,
  };
}

class JourneyProfileJourneyCandidate {
  const JourneyProfileJourneyCandidate({
    required this.journeyId,
    required this.readyAt,
    required this.journeyStartTime,
    required this.firstBoardingTime,
    required this.arrivalAtPlatform,
    required this.arrivalAtDestination,
    required this.objectiveTags,
    required this.journey,
  });

  factory JourneyProfileJourneyCandidate.fromJson(Map<String, Object?> json) {
    JourneyV3Validation.exactKeys(json, {
      'journeyId',
      'readyAt',
      'journeyStartTime',
      'firstBoardingTime',
      'arrivalAtPlatform',
      'arrivalAtDestination',
      'objectiveTags',
      'journey',
    });
    final rawJourney = json['journey'];
    if (rawJourney is! Map<String, Object?>) {
      throw const FormatException('journey must be object');
    }
    final rawTags = json['objectiveTags'];
    if (rawTags is! List) {
      throw const FormatException('objectiveTags must be array');
    }
    return JourneyProfileJourneyCandidate(
      journeyId: JourneyV3Validation.nonBlank(json['journeyId'], 'journeyId'),
      readyAt: JourneyV3Validation.rfc3339(json['readyAt'], 'readyAt'),
      journeyStartTime: JourneyV3Validation.rfc3339(
        json['journeyStartTime'],
        'journeyStartTime',
      ),
      firstBoardingTime: JourneyV3Validation.rfc3339(
        json['firstBoardingTime'],
        'firstBoardingTime',
      ),
      arrivalAtPlatform: JourneyV3Validation.rfc3339(
        json['arrivalAtPlatform'],
        'arrivalAtPlatform',
      ),
      arrivalAtDestination: JourneyV3Validation.rfc3339(
        json['arrivalAtDestination'],
        'arrivalAtDestination',
      ),
      objectiveTags: rawTags
          .map((t) => JourneyV3Validation.nonBlank(t, 'objectiveTag'))
          .toList(),
      journey: Journey.fromJson(rawJourney),
    );
  }

  final String journeyId;
  final DateTime readyAt;
  final DateTime journeyStartTime;
  final DateTime firstBoardingTime;
  final DateTime arrivalAtPlatform;
  final DateTime arrivalAtDestination;
  final List<String> objectiveTags;
  final Journey journey;

  Map<String, Object?> toJson() => {
    'journeyId': journeyId,
    'readyAt': JourneyV3Validation.rfc3339Wire(readyAt),
    'journeyStartTime': JourneyV3Validation.rfc3339Wire(journeyStartTime),
    'firstBoardingTime': JourneyV3Validation.rfc3339Wire(firstBoardingTime),
    'arrivalAtPlatform': JourneyV3Validation.rfc3339Wire(arrivalAtPlatform),
    'arrivalAtDestination': JourneyV3Validation.rfc3339Wire(
      arrivalAtDestination,
    ),
    'objectiveTags': objectiveTags,
    'journey': journey.toJson(),
  };
}

/// 프로필 성공 응답 최상위 공통 키(계약 `*ProfileSuccess` required 합집합).
const Set<String> _profileCommonKeys = {
  'contractVersion',
  'requestId',
  'queryId',
  'calculatedAt',
  'validUntil',
  'temporalQuery',
  'serviceDays',
  'sourceIdentity',
  'algorithmIdentity',
  'frontierPolicyIdentity',
  'resourcePolicyIdentity',
  'journeys',
  'summary',
};

/// 계약 `JourneyProfileSourceIdentity`. 검색 응답의 `JourneySourceIdentity`와 달리
/// `routeBundleGeneration`을 가진다.
class JourneyProfileSourceIdentity {
  const JourneyProfileSourceIdentity({
    required this.routeBundleId,
    required this.routeBundleGeneration,
    required this.routeBundleSha256,
    required this.timetableSnapshotId,
    required this.accessibilitySnapshotId,
    required this.realtimeSnapshotId,
  });

  factory JourneyProfileSourceIdentity.fromJson(Map<String, Object?> json) {
    JourneyV3Validation.exactKeys(json, {
      'routeBundleId',
      'routeBundleGeneration',
      'routeBundleSha256',
      'timetableSnapshotId',
      'accessibilitySnapshotId',
      'realtimeSnapshotId',
    });
    return JourneyProfileSourceIdentity(
      routeBundleId: JourneyV3Validation.nonBlank(
        json['routeBundleId'],
        'routeBundleId',
      ),
      routeBundleGeneration: JourneyV3Validation.nonBlank(
        json['routeBundleGeneration'],
        'routeBundleGeneration',
      ),
      routeBundleSha256: JourneyV3Validation.sha256(
        json['routeBundleSha256'],
        'routeBundleSha256',
      ),
      timetableSnapshotId: JourneyV3Validation.nonBlank(
        json['timetableSnapshotId'],
        'timetableSnapshotId',
      ),
      accessibilitySnapshotId: JourneyV3Validation.nonBlank(
        json['accessibilitySnapshotId'],
        'accessibilitySnapshotId',
      ),
      realtimeSnapshotId: JourneyV3Validation.nullable(
        json,
        'realtimeSnapshotId',
        (v) => JourneyV3Validation.nonBlank(v, 'realtimeSnapshotId'),
      ),
    );
  }

  final String routeBundleId;
  final String routeBundleGeneration;
  final String routeBundleSha256;
  final String timetableSnapshotId;
  final String accessibilitySnapshotId;
  final String? realtimeSnapshotId;

  /// 검색 결과 화면 모델이 쓰는 식별값. 서버가 준 값을 그대로 옮기고
  /// 화면 모델에 없는 `routeBundleGeneration`만 제외한다.
  JourneySourceIdentity toSearchSourceIdentity() => JourneySourceIdentity(
    routeBundleId: routeBundleId,
    routeBundleSha256: routeBundleSha256,
    timetableSnapshotId: timetableSnapshotId,
    accessibilitySnapshotId: accessibilitySnapshotId,
    realtimeSnapshotId: realtimeSnapshotId,
  );
}

class JourneyProfileSuccess {
  const JourneyProfileSuccess({
    required this.contractVersion,
    required this.requestId,
    required this.queryId,
    required this.calculatedAt,
    required this.validUntil,
    required this.temporalQuery,
    required this.journeys,
    required this.serviceDayCutoff,
    required this.sourceIdentity,
    this.lastConnectionSummary,
  });

  factory JourneyProfileSuccess.fromJson(Map<String, Object?> json) {
    final version = JourneyV3Validation.string(
      json['contractVersion'],
      'contractVersion',
    );
    if (version != 'JOURNEY_PROFILE_V1') {
      throw FormatException('Unexpected contractVersion: $version');
    }
    final rawTemporal = json['temporalQuery'];
    if (rawTemporal is! Map<String, Object?>) {
      throw const FormatException('temporalQuery must be object');
    }
    // 계약의 세 성공 응답(Departure/ArriveBy/LastConnection)은 additionalProperties
    // false다. profileSegments는 DEPART_BETWEEN 응답에만 있다.
    JourneyV3Validation.exactKeys(json, {
      ..._profileCommonKeys,
      if (rawTemporal['kind'] == 'DEPART_BETWEEN') 'profileSegments',
    });
    final rawJourneys = json['journeys'];
    if (rawJourneys is! List) {
      throw const FormatException('journeys must be array');
    }

    final serviceDayCutoff = _serviceDayCutoff(json['serviceDays']);

    final rawSource = json['sourceIdentity'];
    if (rawSource is! Map<String, Object?>) {
      throw const FormatException('sourceIdentity must be object');
    }

    final rawSummary = json['summary'];
    if (rawSummary is! Map<String, Object?>) {
      throw const FormatException('summary must be object');
    }

    final temporalQuery = JourneyTemporalQuery.fromJson(rawTemporal);
    final lastConnectionSummary =
        temporalQuery is JourneyLastConnectionQuery && rawSummary.isNotEmpty
        ? JourneyLastConnectionSummary.fromJson(rawSummary)
        : null;

    return JourneyProfileSuccess(
      contractVersion: version,
      requestId: JourneyV3Validation.ulid(json['requestId'], 'requestId'),
      queryId: JourneyV3Validation.nonBlank(json['queryId'], 'queryId'),
      calculatedAt: JourneyV3Validation.rfc3339(
        json['calculatedAt'],
        'calculatedAt',
      ),
      validUntil: JourneyV3Validation.rfc3339(json['validUntil'], 'validUntil'),
      temporalQuery: temporalQuery,
      journeys: rawJourneys.map((c) {
        if (c is! Map<String, Object?>) {
          throw const FormatException('journey candidate must be object');
        }
        return JourneyProfileJourneyCandidate.fromJson(c);
      }).toList(),
      serviceDayCutoff: serviceDayCutoff,
      sourceIdentity: JourneyProfileSourceIdentity.fromJson(rawSource),
      lastConnectionSummary: lastConnectionSummary,
    );
  }

  /// 프로필 응답 `serviceDays[]`(JourneyProfileServiceDayIdentity)의 서비스일
  /// 경계 시각. 모든 서비스일이 같은 값이어야 하며, 없거나 다르면 거부한다.
  static String _serviceDayCutoff(Object? raw) {
    final cutoffs = JourneyV3Validation.list(raw, 'serviceDays', (value) {
      if (value is! Map<String, Object?>) {
        throw const FormatException('serviceDay must be object');
      }
      JourneyV3Validation.exactKeys(value, {
        'serviceDate',
        'serviceTimezone',
        'serviceDayCutoff',
      });
      JourneyDate.parse(value['serviceDate']);
      if (value['serviceTimezone'] != 'Asia/Seoul') {
        throw const FormatException('serviceTimezone must be Asia/Seoul');
      }
      return JourneyV3Validation.matching(
        value['serviceDayCutoff'],
        'serviceDayCutoff',
        RegExp(r'^([01]\d|2[0-3]):[0-5]\d$'),
      );
    }, minimum: 1).toSet();
    if (cutoffs.length != 1) {
      throw const FormatException('serviceDays must share one cutoff');
    }
    return cutoffs.single;
  }

  final String contractVersion;
  final String requestId;
  final String queryId;
  final DateTime calculatedAt;
  final DateTime validUntil;
  final JourneyTemporalQuery temporalQuery;
  final List<JourneyProfileJourneyCandidate> journeys;
  final JourneyProfileSourceIdentity sourceIdentity;
  final JourneyLastConnectionSummary? lastConnectionSummary;

  /// 응답 serviceDays의 서비스일 경계 시각(HH:MM).
  final String serviceDayCutoff;

  List<Journey> get journeyList =>
      journeys.map((c) => c.journey).toList(growable: false);

  JourneySearchSuccess toSearchSuccess({
    required TimePolicy timePolicy,
    required WalkingPace walkingPace,
    required MobilityProfile mobilityProfile,
    required ConstraintMode constraintMode,
    required int maxTransfers,
    required int alternativeCount,
  }) {
    final effectiveDeparture = journeys.isNotEmpty
        ? journeys.first.journey.plannedDepartureTime
        : calculatedAt;
    final serviceDateStr = switch (temporalQuery) {
      JourneyLastConnectionQuery(:final serviceDate) => serviceDate,
      _ => seoulServiceDateForCutoff(effectiveDeparture, serviceDayCutoff),
    };

    return JourneySearchSuccess(
      contractVersion: JourneyContractVersion.journeySearchV3,
      requestId: requestId,
      queryId: queryId,
      calculatedAt: calculatedAt,
      validUntil: validUntil,
      effectiveDepartureTime: effectiveDeparture,
      serviceDate: JourneyDate.parse(serviceDateStr),
      serviceTimezone: 'Asia/Seoul',
      serviceDayCutoff: serviceDayCutoff,
      // 프로필 계약(JourneyProfileSuccess)에는 계단 없는 대안 결과가 없다.
      // 값을 추정하지 않고 비워 둔다(#441).
      stairFreeAlternative: null,
      sourceIdentity: sourceIdentity.toSearchSourceIdentity(),
      requestPolicy: JourneyRequestPolicy(
        timePolicy: timePolicy,
        walkingPace: walkingPace,
        mobilityProfile: mobilityProfile,
        constraintMode: constraintMode,
        maxTransfers: maxTransfers,
        alternativeCount: alternativeCount,
      ),
      journeys: journeyList,
    );
  }
}

/// 서울(Asia/Seoul) 기준 [instant]에서 운행일 경계 [serviceDayCutoff] (`HH:MM`)를
/// 차감해 `YYYY-MM-DD` 운행일 문자열을 계산한다.
String seoulServiceDateForCutoff(DateTime instant, String serviceDayCutoff) {
  final parts = serviceDayCutoff.split(':');
  final cutoff = Duration(
    hours: int.parse(parts[0]),
    minutes: int.parse(parts[1]),
  );
  final serviceWall = instant
      .toUtc()
      .add(const Duration(hours: 9))
      .subtract(cutoff);
  return '${serviceWall.year.toString().padLeft(4, '0')}-'
      '${serviceWall.month.toString().padLeft(2, '0')}-'
      '${serviceWall.day.toString().padLeft(2, '0')}';
}
