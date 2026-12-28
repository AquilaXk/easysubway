import '../../../generated/journey_v3/journey_v3_contract.dart' as contract;
import '../../journey/journey_session_provider.dart';
import '../../journey/domain/journey_repository.dart';
import '../domain/station_models.dart';
import '../domain/station_repositories.dart';

export '../domain/station_repositories.dart'
    show ServerConnectionException, ServerUnreachableException;

/// 역 ID의 앱 카탈로그 언어별 이름. 찾지 못하면 예외를 던진다.
typedef StationTimetableStationNameResolver =
    Future<StationNameRecord> Function(String stationId);

/// 여러 역 ID의 앱 카탈로그 언어별 이름을 한 번에 해소하는 선택 배치 조회기.
typedef StationTimetableStationNameBatchResolver =
    Future<Map<String, StationNameRecord>> Function(
      Iterable<String> stationIds,
    );

/// 역 검색 저장소(앱 카탈로그)의 역 상세 이름으로 언어별 이름을 붙인다.
StationTimetableStationNameResolver stationDetailNameResolver(
  StationSearchRepository repository,
) => (stationId) async {
  final detail = await repository.getStationDetail(stationId);
  return StationNameRecord(
    nameKo: detail.nameKo,
    nameEn: detail.nameEn,
    nameJa: detail.nameJa,
    nameZhHans: detail.nameZhHans,
    nameZhHant: detail.nameZhHant,
  );
};

/// 역 검색 저장소가 배치 역명 조회를 지원하면 배치 조회기를 반환한다.
StationTimetableStationNameBatchResolver? stationBatchNameResolver(
  StationSearchRepository repository,
) {
  if (repository is StationLocalizedNameBatchRepository) {
    return (repository as StationLocalizedNameBatchRepository)
        .findStationNameRecordsByIds;
  }
  if (repository is StationNameBatchRepository) {
    final batchRepository = repository as StationNameBatchRepository;
    return (stationIds) async {
      final names = await batchRepository.findStationNamesByIds(stationIds);
      return <String, StationNameRecord>{
        for (final entry in names.entries)
          if (entry.value.trim().isNotEmpty)
            entry.key: StationNameRecord(nameKo: entry.value),
      };
    };
  }
  return null;
}

/// Server-authoritative timetable adapter. It never retains a prior timetable
/// when the Journey V3 operation rejects a request. The catalog is used only to
/// name stations the server identifies (next stop and terminal, #437).
class ServerStationTimetableRepository implements StationTimetableRepository {
  ServerStationTimetableRepository({
    required JourneyRepository journeyRepository,
    required JourneySessionProvider sessionProvider,
    required StationTimetableStationNameResolver stationNameResolver,
    StationTimetableStationNameBatchResolver? stationNameBatchResolver,
    DateTime Function()? now,
  }) : this._(
         journeyRepository,
         sessionProvider,
         stationNameResolver,
         stationNameBatchResolver,
         now ?? DateTime.now,
       );

  ServerStationTimetableRepository._(
    this._journeyRepository,
    this._sessionProvider,
    this._stationNameResolver,
    this._stationNameBatchResolver,
    this._now,
  );

  final JourneyRepository _journeyRepository;
  final JourneySessionProvider _sessionProvider;
  final StationTimetableStationNameResolver _stationNameResolver;
  final StationTimetableStationNameBatchResolver? _stationNameBatchResolver;
  final DateTime Function() _now;

  static const int _maxWeekdayHolidayProbes = 7;

  @override
  Future<StationTimetable> loadStationTimetable({
    required String stationId,
    required String lineId,
    required StationTimetableDayType dayType,
    required DateTime referenceDate,
  }) async {
    // 요일 종류(DAY_TYPE)를 보내지 않는다. 토요일 시간표가 없는 기관에
    // DAY_TYPE=SATURDAY를 보내면 400이다(backend #479). 탭 요일에 맞는 가장
    // 가까운 날짜를 보내고, 그 날의 요일 종류는 서버가 판정한다(resolvedDayType).
    var probeDate = _nextSeoulDateForDate(dayType, referenceDate);
    final first = await _load(
      stationId,
      lineId,
      contract.StationTimetableServiceDateSelector(
        contract.JourneyDate.parse(_formatIsoDate(probeDate)),
      ),
    );
    if (dayType != StationTimetableDayType.weekday ||
        first.dayType != StationTimetableDayType.sundayHoliday) {
      return first;
    }
    // 오늘(또는 가까운 평일)이 공휴일이면 평일 탭에서 실제 평일 시간표를 볼 수 있도록
    // 이어지는 평일을 최대 7일 탐색한다.
    for (var attempt = 0; attempt < _maxWeekdayHolidayProbes; attempt++) {
      probeDate = _nextSeoulDateForDate(
        StationTimetableDayType.weekday,
        probeDate.add(const Duration(days: 1)),
      );
      try {
        final next = await _load(
          stationId,
          lineId,
          contract.StationTimetableServiceDateSelector(
            contract.JourneyDate.parse(_formatIsoDate(probeDate)),
          ),
        );
        if (next.dayType == StationTimetableDayType.weekday) {
          return next;
        }
      } on StationTimetableUnavailable {
        break;
      }
    }
    return first;
  }

  @override
  Future<StationTimetable> loadStationTimetableForDate({
    required String stationId,
    required String lineId,
    required DateTime date,
  }) => _load(
    stationId,
    lineId,
    contract.StationTimetableServiceDateSelector(
      contract.JourneyDate.parse(_seoulDate(date)),
    ),
  );

  @override
  Future<StationTimetable> loadNextStationTimetable({
    required String stationId,
    required String lineId,
    required DateTime asOf,
    int horizonDays = 1,
  }) {
    if (horizonDays < 1 || horizonDays > 8) {
      throw const StationTimetableUnavailable(
        'Invalid next-departures horizon.',
      );
    }
    return _load(
      stationId,
      lineId,
      contract.StationTimetableNextDeparturesSelector(
        asOf: asOf,
        horizonDays: horizonDays,
      ),
    );
  }

  Future<StationTimetable> _load(
    String stationId,
    String lineId,
    contract.StationTimetableSelector selector,
  ) async {
    final contract.JourneySessionResponse session;
    try {
      session = await _sessionProvider.session();
    } on JourneyRejectedFailure catch (error) {
      if (error.statusCode >= 500 ||
          error.statusCode == 401 ||
          error.statusCode == 403 ||
          error.statusCode == 429) {
        throw ServerConnectionException(
          'Journey server rejected session (${error.statusCode}).',
          statusCode: error.statusCode,
          cause: error,
        );
      }
      throw StationTimetableUnavailable(error.error.code.wire);
    } on JourneyTransportFailure catch (error) {
      throw ServerUnreachableException(
        'Network transport failure: ${error.operation.wire}',
        cause: error.cause,
      );
    } on JourneyProtocolFailure catch (error) {
      throw ServerConnectionException(
        'Journey protocol failure: ${error.operation.wire}',
        statusCode: error.statusCode,
        cause: error.cause,
      );
    } on JourneySessionInvalid catch (error) {
      throw ServerConnectionException(
        'Journey session is invalid or unavailable.',
        cause: error,
      );
    } catch (error) {
      throw ServerConnectionException(
        'Journey session issuance failed: $error',
        cause: error,
      );
    }
    try {
      final response = await _journeyRepository.searchStationTimetables(
        contract.StationTimetableSearchRequest(
          stationId: stationId,
          lineId: lineId,
          selector: selector,
        ),
        sessionToken: session.token,
      );
      return await _map(
        response,
        stationId: stationId,
        lineId: lineId,
        selector: selector,
      );
    } on JourneyRejectedFailure catch (error) {
      if (error.statusCode == 401) _sessionProvider.invalidate();
      if (error.statusCode >= 500 ||
          error.statusCode == 401 ||
          error.statusCode == 403 ||
          error.statusCode == 429) {
        throw ServerConnectionException(
          'Journey server rejected timetable request (${error.statusCode}).',
          statusCode: error.statusCode,
          cause: error,
        );
      }
      throw StationTimetableUnavailable(error.error.code.wire);
    } on JourneyTransportFailure catch (error) {
      throw ServerUnreachableException(
        'Network transport failure: ${error.operation.wire}',
        cause: error.cause,
      );
    } on JourneyProtocolFailure catch (error) {
      throw ServerConnectionException(
        'Journey protocol failure: ${error.operation.wire}',
        statusCode: error.statusCode,
        cause: error.cause,
      );
    } on FormatException catch (error) {
      throw ServerConnectionException(
        'Station timetable data integrity violation: ${error.message}',
        cause: error,
      );
    } on StationTimetableUnavailable {
      rethrow;
    } catch (_) {
      throw const StationTimetableUnavailable(
        'Journey timetable is unavailable.',
      );
    }
  }

  Future<StationTimetable> _map(
    contract.StationTimetableSearchSuccess response, {
    required String stationId,
    required String lineId,
    required contract.StationTimetableSelector selector,
  }) async {
    if (response.stationId != stationId ||
        response.lineId != lineId ||
        response.selector.toJson().toString() != selector.toJson().toString() ||
        response.serviceTimezone !=
            contract.StationTimetableServiceTimezone.asiaSeoul ||
        !response.sourceIdentity.freshUntil.isAfter(_now())) {
      throw const FormatException(
        'Station timetable identity or freshness mismatch',
      );
    }
    // 방면은 다음 정차역(backend #479 nextStationId)으로 묶고 이름은 앱
    // 카탈로그에서 붙인다. 원천 방면 이름(directionName)은 라벨에 쓰지 않고,
    // 방면 문자열을 잘라 행선지를 만들지 않는다.
    final nextStationIds = <String>{};
    final directions = <StationTimetableDirection>[];
    final names = <String, StationNameRecord>{};
    final batchResolver = _stationNameBatchResolver;
    if (batchResolver != null && response.directionGroups.isNotEmpty) {
      final requiredIds = <String>{};
      for (final group in response.directionGroups) {
        requiredIds.add(group.nextStationId);
        for (final departure in group.departures) {
          requiredIds.add(departure.terminalStationId);
        }
      }
      if (requiredIds.isNotEmpty) {
        try {
          final batchNames = await batchResolver(requiredIds);
          for (final entry in batchNames.entries) {
            if (entry.value.nameKo.trim().isNotEmpty) {
              names[entry.key] = entry.value;
            }
          }
        } catch (_) {
          // 배치 조회 실패 시 단건 조회기로 폴백해 기존 오류 규약을 유지한다.
        }
      }
    }
    Future<StationNameRecord> stationRecord(String stationId) async {
      final cached = names[stationId];
      if (cached != null) return cached;
      final StationNameRecord record;
      try {
        record = await _stationNameResolver(stationId);
      } catch (_) {
        throw const StationTimetableUnavailable(
          'TIMETABLE_STATION_NAME_UNAVAILABLE',
        );
      }
      if (record.nameKo.trim().isEmpty) {
        throw const StationTimetableUnavailable(
          'TIMETABLE_STATION_NAME_UNAVAILABLE',
        );
      }
      return names[stationId] = record;
    }

    final serviceDayStartUtcUsCache = <String, int>{};
    for (final group in response.directionGroups) {
      final nextStationId = group.nextStationId;
      if (!nextStationIds.add(nextStationId)) {
        throw const FormatException('Station timetable direction mismatch');
      }
      final directionRecord = await stationRecord(nextStationId);
      final directionName = '${directionRecord.nameKo} 방면';
      DateTime? previousDepartureAt;
      final departures = <StationTimetableDeparture>[];
      for (final departure in group.departures) {
        if ((previousDepartureAt != null &&
                departure.departureAt.isBefore(previousDepartureAt)) ||
            departure.secondsFromServiceDayStart < 0 ||
            departure.secondsFromServiceDayStart > 107999 ||
            !_matchesSeoulServiceDate(departure, serviceDayStartUtcUsCache)) {
          throw const FormatException(
            'Station timetable departure ordering mismatch',
          );
        }
        previousDepartureAt = departure.departureAt;
        final destinationRecord = await stationRecord(
          departure.terminalStationId,
        );
        departures.add(
          StationTimetableDeparture(
            directionName: directionName,
            directionNameEn: directionRecord.nameEn,
            directionNameJa: directionRecord.nameJa,
            directionNameZhHans: directionRecord.nameZhHans,
            directionNameZhHant: directionRecord.nameZhHant,
            seconds: departure.secondsFromServiceDayStart,
            departureAt: departure.departureAt,
            destination: destinationRecord.nameKo,
            destinationEn: destinationRecord.nameEn,
            destinationJa: destinationRecord.nameJa,
            destinationZhHans: destinationRecord.nameZhHans,
            destinationZhHant: destinationRecord.nameZhHant,
            servicePattern: departure.servicePattern.wire,
            serviceClass: departure.serviceClass.wire,
          ),
        );
      }
      if (departures.isNotEmpty) {
        directions.add(
          StationTimetableDirection(
            name: directionName,
            nameEn: directionRecord.nameEn,
            nameJa: directionRecord.nameJa,
            nameZhHans: directionRecord.nameZhHans,
            nameZhHant: directionRecord.nameZhHant,
            departures: List.unmodifiable(departures),
          ),
        );
      }
    }
    return StationTimetable(
      stationId: stationId,
      lineId: lineId,
      dayType: _fromContractDayType(response.resolvedDayType),
      directions: List.unmodifiable(directions),
      // 응답 selector는 요청과 같음을 위에서 확인했다. 앱은 DAY_TYPE을 보내지
      // 않으므로 서비스일은 SERVICE_DATE 응답에만 있다.
      serviceDate: selector is contract.StationTimetableServiceDateSelector
          ? selector.serviceDate.toString()
          : null,
    );
  }

  bool _matchesSeoulServiceDate(
    contract.StationTimetableDeparture departure,
    Map<String, int> serviceDayStartUtcUsCache,
  ) {
    final serviceDateKey = departure.serviceDate.toString();
    final dayStartUtcUs = serviceDayStartUtcUsCache.putIfAbsent(
      serviceDateKey,
      () => _seoulServiceDayStartUtcUs(serviceDateKey),
    );
    final expectedUtcUs =
        dayStartUtcUs +
        departure.secondsFromServiceDayStart * Duration.microsecondsPerSecond;
    return expectedUtcUs == departure.departureAt.microsecondsSinceEpoch;
  }

  int _seoulServiceDayStartUtcUs(String serviceDate) {
    final year = int.parse(serviceDate.substring(0, 4));
    final month = int.parse(serviceDate.substring(5, 7));
    final day = int.parse(serviceDate.substring(8, 10));
    return DateTime.utc(
      year,
      month,
      day,
    ).subtract(const Duration(hours: 9)).microsecondsSinceEpoch;
  }

  String _seoulDate(DateTime instant) {
    final seoul = instant.toUtc().add(const Duration(hours: 9));
    return '${seoul.year.toString().padLeft(4, '0')}-${seoul.month.toString().padLeft(2, '0')}-${seoul.day.toString().padLeft(2, '0')}';
  }

  /// [referenceDate]의 서울 날짜부터 [dayType] 탭에 해당하는 첫 날짜.
  /// 평일 탭은 월~금, 토요일 탭은 토요일, 공휴일 탭은 일요일이다. 그 날이
  /// 실제로 어떤 시간표로 운행하는지는 서버가 판정한다.
  DateTime _nextSeoulDateForDate(
    StationTimetableDayType dayType,
    DateTime referenceDate,
  ) {
    final seoul = referenceDate.toUtc().add(const Duration(hours: 9));
    var date = DateTime.utc(seoul.year, seoul.month, seoul.day);
    bool matches(DateTime value) => switch (dayType) {
      StationTimetableDayType.weekday => value.weekday <= DateTime.friday,
      StationTimetableDayType.saturday => value.weekday == DateTime.saturday,
      StationTimetableDayType.sundayHoliday => value.weekday == DateTime.sunday,
    };
    while (!matches(date)) {
      date = date.add(const Duration(days: 1));
    }
    return date;
  }

  String _formatIsoDate(DateTime date) {
    return '${date.year.toString().padLeft(4, '0')}-'
        '${date.month.toString().padLeft(2, '0')}-'
        '${date.day.toString().padLeft(2, '0')}';
  }

  StationTimetableDayType _fromContractDayType(
    contract.StationTimetableDayType value,
  ) => switch (value) {
    contract.StationTimetableDayType.weekday => StationTimetableDayType.weekday,
    contract.StationTimetableDayType.saturday =>
      StationTimetableDayType.saturday,
    contract.StationTimetableDayType.sundayHoliday =>
      StationTimetableDayType.sundayHoliday,
  };
}

class StationTimetableUnavailable implements Exception {
  const StationTimetableUnavailable(this.reason);
  final String reason;
}
