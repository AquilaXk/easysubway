import 'package:drift/drift.dart';

import '../../../core/database/catalog/catalog_database.dart';
import '../../../core/database/catalog/catalog_database_handle.dart';
import '../../../core/format/date_time_labels.dart';
import '../domain/station_models.dart';
import '../domain/station_repositories.dart';
import 'server_station_timetable_repository.dart';

/// Local Drift/SQLite timetable repository querying packaged [CatalogDatabase].
class DriftStationTimetableRepository implements StationTimetableRepository {
  const DriftStationTimetableRepository({
    CatalogDatabase? database,
    CatalogDatabaseHandle? databaseHandle,
  }) : assert(database != null || databaseHandle != null),
       _database = database,
       _databaseHandle = databaseHandle;

  static const int _maxHorizonDays = 8;
  static const int _maxWeekdayHolidayProbes = 7;

  final CatalogDatabase? _database;
  final CatalogDatabaseHandle? _databaseHandle;
  CatalogDatabase get database => _databaseHandle?.database ?? _database!;
  Future<T> _withCatalogDatabase<T>(
    Future<T> Function(CatalogDatabase db) action,
  ) => withCatalogDatabase(
    handle: _databaseHandle,
    database: _database,
    action: action,
  );

  static String _formatDateKey(DateTime seoulDate) {
    return '${seoulDate.year.toString().padLeft(4, '0')}'
        '${seoulDate.month.toString().padLeft(2, '0')}'
        '${seoulDate.day.toString().padLeft(2, '0')}';
  }

  static String _dayKeyFor(StationTimetableDayType dayType) =>
      switch (dayType) {
        StationTimetableDayType.weekday => 'weekday',
        StationTimetableDayType.saturday => 'saturday',
        StationTimetableDayType.sundayHoliday => 'sundayHoliday',
      };

  @override
  Future<StationTimetable> loadStationTimetable({
    required String stationId,
    required String lineId,
    required StationTimetableDayType dayType,
    required DateTime referenceDate,
    int? minDepartureSeconds,
  }) {
    return _withCatalogDatabase((db) async {
      var targetDate = referenceDate;
      StationTimetableDayType? resolvedTargetDayType;
      final seoulRef = journeySeoulWallTime(referenceDate);
      if (minDepartureSeconds == null &&
          dayType == StationTimetableDayType.weekday) {
        if (seoulRef.weekday <= DateTime.friday) {
          resolvedTargetDayType = await _resolveDayTypeForDate(
            db,
            referenceDate,
          );
        }
        if (seoulRef.weekday > DateTime.friday ||
            resolvedTargetDayType == StationTimetableDayType.sundayHoliday) {
          final feedEndDate = await db.transitFeedEndDate();
          var foundWeekday = false;
          for (
            var offset = 1;
            offset <= _maxWeekdayHolidayProbes * 2;
            offset++
          ) {
            final candidate = DateTime.utc(
              seoulRef.year,
              seoulRef.month,
              seoulRef.day + offset,
            );
            if (candidate.weekday > DateTime.friday) {
              continue;
            }
            final candidateKey = _formatDateKey(candidate);
            if (feedEndDate != null &&
                candidateKey.compareTo(feedEndDate) > 0) {
              break;
            }
            final candidateRef = DateTime.utc(
              candidate.year,
              candidate.month,
              candidate.day,
              3,
            );
            final candidateDayType = await _resolveDayTypeForDate(
              db,
              candidateRef,
            );
            if (candidateDayType == StationTimetableDayType.weekday) {
              targetDate = candidateRef;
              resolvedTargetDayType = candidateDayType;
              foundWeekday = true;
              break;
            }
          }
          if (!foundWeekday && seoulRef.weekday > DateTime.friday) {
            throw const StationTimetableUnavailable('TIMETABLE_NOT_COVERED');
          }
        }
      }
      return _loadStationTimetableExact(
        db,
        stationId: stationId,
        lineId: lineId,
        dayType: dayType,
        referenceDate: targetDate,
        minDepartureSeconds: minDepartureSeconds,
        resolvedDateDayType: resolvedTargetDayType,
      );
    });
  }

  static const String _serviceCalendarFilterSql = '''
          AND (
            (
              sc.start_date <= ?
              AND sc.end_date >= ?
              AND (
                (? = 'weekday' AND (sc.monday = 1 OR sc.tuesday = 1 OR sc.wednesday = 1 OR sc.thursday = 1 OR sc.friday = 1))
                OR (? = 'saturday' AND sc.saturday = 1)
                OR (? = 'sundayHoliday' AND sc.sunday = 1)
              )
              AND (ex.exception_type IS NULL OR ex.exception_type <> 2)
            )
            OR (
              ex.exception_type = 1
              AND (
                (? = 'weekday' AND (sc.monday = 1 OR sc.tuesday = 1 OR sc.wednesday = 1 OR sc.thursday = 1 OR sc.friday = 1))
                OR (? = 'saturday' AND sc.saturday = 1)
                OR (? = 'sundayHoliday' AND sc.sunday = 1)
                OR (
                  COALESCE(sc.monday, 0) = 0
                  AND COALESCE(sc.tuesday, 0) = 0
                  AND COALESCE(sc.wednesday, 0) = 0
                  AND COALESCE(sc.thursday, 0) = 0
                  AND COALESCE(sc.friday, 0) = 0
                  AND COALESCE(sc.saturday, 0) = 0
                  AND COALESCE(sc.sunday, 0) = 0
                  AND ? = ?
                )
              )
            )
          )
  ''';

  static List<Variable<Object>> _serviceCalendarFilterVariables({
    required String dateKey,
    required String dayKey,
    required String resolvedDateDayKey,
  }) => [
    Variable.withString(dateKey),
    Variable.withString(dateKey),
    Variable.withString(dayKey),
    Variable.withString(dayKey),
    Variable.withString(dayKey),
    Variable.withString(dayKey),
    Variable.withString(dayKey),
    Variable.withString(dayKey),
    Variable.withString(dayKey),
    Variable.withString(resolvedDateDayKey),
  ];

  Future<StationTimetable> _loadStationTimetableExact(
    CatalogDatabase db, {
    required String stationId,
    required String lineId,
    required StationTimetableDayType dayType,
    required DateTime referenceDate,
    int? minDepartureSeconds,
    StationTimetableDayType? resolvedDateDayType,
  }) async {
    final dayKey = _dayKeyFor(dayType);
    final seoulRef = journeySeoulWallTime(referenceDate);
    final dateKey = _formatDateKey(seoulRef);
    final feedEndDate = await db.transitFeedEndDate();
    if (feedEndDate != null && dateKey.compareTo(feedEndDate) > 0) {
      throw const StationTimetableUnavailable('TIMETABLE_NOT_COVERED');
    }
    final resolvedDateDayKey = _dayKeyFor(
      resolvedDateDayType ?? await _resolveDayTypeForDate(db, referenceDate),
    );

    final hasMinDeparture =
        minDepartureSeconds != null && minDepartureSeconds > 0;
    final rows = await db
        .customSelect(
          '''
      SELECT DISTINCT
        r.direction_name,
        COALESCE(
          (
            SELECT s2.name_ko || ' 방면'
            FROM transit_stop_times st2
            LEFT JOIN stations s2 ON s2.id = st2.station_id
            WHERE st2.trip_id = st.trip_id
              AND st2.stop_sequence > st.stop_sequence
            ORDER BY st2.stop_sequence ASC
            LIMIT 1
          ),
          r.direction_name
        ) AS resolved_direction_name,
        (
          SELECT s2.id
          FROM transit_stop_times st2
          LEFT JOIN stations s2 ON s2.id = st2.station_id
          WHERE st2.trip_id = st.trip_id
            AND st2.stop_sequence > st.stop_sequence
          ORDER BY st2.stop_sequence ASC
          LIMIT 1
        ) AS resolved_direction_station_id,
        st.departure_seconds,
        COALESCE(t.trip_headsign, '') AS trip_headsign,
        t.service_pattern,
        t.service_class
      FROM transit_stop_times st
      JOIN transit_trips t ON t.id = st.trip_id
      JOIN transit_routes r ON r.id = t.route_id
      LEFT JOIN service_calendars sc ON sc.service_id = t.service_id
      LEFT JOIN service_calendar_dates ex
        ON ex.service_id = t.service_id
       AND ex.date = ?
      WHERE st.station_id = ?
        AND st.line_id = ?
        AND st.pickup_type = 0
        ${hasMinDeparture ? 'AND st.departure_seconds >= ?' : ''}
        $_serviceCalendarFilterSql
      ORDER BY resolved_direction_name, st.departure_seconds
      ''',
          variables: [
            Variable.withString(dateKey),
            Variable.withString(stationId),
            Variable.withString(lineId),
            if (hasMinDeparture) Variable.withInt(minDepartureSeconds),
            ..._serviceCalendarFilterVariables(
              dateKey: dateKey,
              dayKey: dayKey,
              resolvedDateDayKey: resolvedDateDayKey,
            ),
          ],
        )
        .get();
    final stationNameIds = <String>{stationId};
    final lookupKeys = <String>{};
    for (final row in rows) {
      final directionStationId = row
          .read<String?>('resolved_direction_station_id')
          ?.trim();
      if (directionStationId != null && directionStationId.isNotEmpty) {
        stationNameIds.add(directionStationId);
      } else {
        final dirKey = normalizeKoreanStationLookupKey(
          row.read<String>('resolved_direction_name'),
        );
        if (dirKey.isNotEmpty) {
          lookupKeys.add(dirKey);
        }
      }
      final rawDest = row.read<String>('trip_headsign').trim();
      final effectiveDest = rawDest.isNotEmpty
          ? rawDest
          : row.read<String>('direction_name').replaceAll('방면', '').trim();
      final destKey = normalizeKoreanStationLookupKey(effectiveDest);
      if (destKey.isNotEmpty) {
        lookupKeys.add(destKey);
      }
    }
    final (recordsById, recordsByKo) = await _loadTimetableStationNameRecords(
      db,
      stationId: stationId,
      stationIds: stationNameIds,
      koreanLookupKeys: lookupKeys,
    );

    final directionsMap = <String, List<StationTimetableDeparture>>{};
    final directionRecords = <String, StationNameRecord?>{};
    for (final row in rows) {
      final directionName = row.read<String>('resolved_direction_name');
      final directionStationId = row
          .read<String?>('resolved_direction_station_id')
          ?.trim();
      final directionRecord =
          (directionStationId != null && directionStationId.isNotEmpty)
          ? recordsById[directionStationId]
          : resolveStationNameRecordByKoreanName(directionName, recordsByKo);
      directionRecords.putIfAbsent(directionName, () => directionRecord);
      final rawDirectionName = row.read<String>('direction_name');
      final seconds = row.read<int>('departure_seconds');
      final destination = row.read<String>('trip_headsign');
      final effectiveDestination = destination.isNotEmpty
          ? destination
          : rawDirectionName.replaceAll('방면', '').trim();
      final destinationRecord = resolveStationNameRecordByKoreanName(
        effectiveDestination,
        recordsByKo,
      );
      final servicePattern = row.read<String?>('service_pattern') ?? 'LOCAL';
      final serviceClass = row.read<String?>('service_class') ?? 'SUBWAY';

      final departureAt = DateTime.utc(
        seoulRef.year,
        seoulRef.month,
        seoulRef.day,
      ).subtract(const Duration(hours: 9)).add(Duration(seconds: seconds));

      directionsMap
          .putIfAbsent(directionName, () => [])
          .add(
            StationTimetableDeparture(
              directionName: directionName,
              seconds: seconds,
              departureAt: departureAt,
              destination: effectiveDestination,
              directionNameEn: directionRecord?.nameEn ?? '',
              directionNameJa: directionRecord?.nameJa ?? '',
              directionNameZhHans: directionRecord?.nameZhHans ?? '',
              directionNameZhHant: directionRecord?.nameZhHant ?? '',
              destinationEn: destinationRecord?.nameEn ?? '',
              destinationJa: destinationRecord?.nameJa ?? '',
              destinationZhHans: destinationRecord?.nameZhHans ?? '',
              destinationZhHant: destinationRecord?.nameZhHant ?? '',
              servicePattern: servicePattern,
              serviceClass: serviceClass,
            ),
          );
    }

    final directions = directionsMap.entries
        .map((entry) {
          final record = directionRecords[entry.key];
          return StationTimetableDirection(
            name: entry.key,
            nameEn: record?.nameEn ?? '',
            nameJa: record?.nameJa ?? '',
            nameZhHans: record?.nameZhHans ?? '',
            nameZhHant: record?.nameZhHant ?? '',
            departures: List.unmodifiable(entry.value),
          );
        })
        .toList(growable: false);

    if (directions.isEmpty) {
      throw const StationTimetableUnavailable('TIMETABLE_NOT_COVERED');
    }

    return StationTimetable(
      stationId: stationId,
      lineId: lineId,
      dayType: dayType,
      directions: List.unmodifiable(directions),
      isOfflineFallback: true,
    );
  }

  /// 시간표 방면·종착역 다국어 표기를 위해 카탈로그 역명 레코드를 한 번에 읽는다.
  ///
  /// 구버전 스키마(`name_ja` 등 열 누락)에서도 실패하지 않도록 열 존재를 확인한다.
  Future<(Map<String, StationNameRecord>, Map<String, StationNameRecord>)>
  _loadTimetableStationNameRecords(
    CatalogDatabase db, {
    required String stationId,
    required Set<String> stationIds,
    required Set<String> koreanLookupKeys,
  }) async {
    if (stationIds.isEmpty && koreanLookupKeys.isEmpty) {
      return (
        const <String, StationNameRecord>{},
        const <String, StationNameRecord>{},
      );
    }
    final columns = await db.customSelect('PRAGMA table_info(stations)').get();
    final colNames = {for (final row in columns) row.read<String>('name')};
    if (!colNames.contains('name_ko')) {
      return (
        const <String, StationNameRecord>{},
        const <String, StationNameRecord>{},
      );
    }
    final nameEnExpr = colNames.contains('name_en') ? 'name_en' : "''";
    final nameJaExpr = colNames.contains('name_ja') ? 'name_ja' : "''";
    final nameZhHansExpr = colNames.contains('name_zh_hans')
        ? 'name_zh_hans'
        : "''";
    final nameZhHantExpr = colNames.contains('name_zh_hant')
        ? 'name_zh_hant'
        : "''";
    final regionExpr = colNames.contains('region') ? 'region' : "''";
    final rows = await db.customSelect('''
      SELECT
        id,
        name_ko,
        $nameEnExpr AS name_en,
        $nameJaExpr AS name_ja,
        $nameZhHansExpr AS name_zh_hans,
        $nameZhHantExpr AS name_zh_hant,
        $regionExpr AS region
      FROM stations
      ''').get();
    final byId = <String, StationNameRecord>{};
    final candidates = <({String region, StationNameRecord record})>[];
    String? preferredRegion;
    for (final row in rows) {
      final id = row.read<String>('id');
      final region = row.read<String?>('region') ?? '';
      final record = StationNameRecord(
        nameKo: row.read<String>('name_ko'),
        nameEn: row.read<String?>('name_en') ?? '',
        nameJa: row.read<String?>('name_ja') ?? '',
        nameZhHans: row.read<String?>('name_zh_hans') ?? '',
        nameZhHant: row.read<String?>('name_zh_hant') ?? '',
      );
      if (id == stationId && region.isNotEmpty) {
        preferredRegion = region;
      }
      if (stationIds.contains(id)) {
        byId[id] = record;
      }
      if (koreanLookupKeys.isNotEmpty) {
        final key = normalizeKoreanStationLookupKey(record.nameKo);
        if (koreanLookupKeys.contains(key)) {
          candidates.add((region: region, record: record));
        }
      }
    }
    final byKo = candidates.isEmpty
        ? const <String, StationNameRecord>{}
        : selectUnambiguousStationRecordsByKoreanName(
            candidates,
            preferredRegion: preferredRegion,
          );
    return (byId, byKo);
  }

  Future<bool> _hasAnyStationTimetableForDate(
    CatalogDatabase db, {
    required String stationId,
    required String lineId,
    required StationTimetableDayType dayType,
    required DateTime referenceDate,
  }) async {
    final dayKey = _dayKeyFor(dayType);
    final seoulRef = journeySeoulWallTime(referenceDate);
    final dateKey = _formatDateKey(seoulRef);
    final feedEndDate = await db.transitFeedEndDate();
    if (feedEndDate != null && dateKey.compareTo(feedEndDate) > 0) {
      return false;
    }
    final row = await db
        .customSelect(
          '''
      SELECT EXISTS(
        SELECT 1
        FROM transit_stop_times st
        JOIN transit_trips t ON t.id = st.trip_id
        JOIN transit_routes r ON r.id = t.route_id
        LEFT JOIN service_calendars sc ON sc.service_id = t.service_id
        LEFT JOIN service_calendar_dates ex
          ON ex.service_id = t.service_id
         AND ex.date = ?
        WHERE st.station_id = ?
          AND st.line_id = ?
          AND st.pickup_type = 0
          $_serviceCalendarFilterSql
      ) AS has_timetable
      ''',
          variables: [
            Variable.withString(dateKey),
            Variable.withString(stationId),
            Variable.withString(lineId),
            ..._serviceCalendarFilterVariables(
              dateKey: dateKey,
              dayKey: dayKey,
              resolvedDateDayKey: dayKey,
            ),
          ],
        )
        .getSingle();
    return row.read<int>('has_timetable') == 1;
  }

  @override
  Future<StationTimetable> loadStationTimetableForDate({
    required String stationId,
    required String lineId,
    required DateTime date,
    int? minDepartureSeconds,
  }) {
    return _withCatalogDatabase((db) async {
      final dayType = await _resolveDayTypeForDate(db, date);
      return _loadStationTimetableExact(
        db,
        stationId: stationId,
        lineId: lineId,
        dayType: dayType,
        referenceDate: date,
        minDepartureSeconds: minDepartureSeconds,
        resolvedDateDayType: dayType,
      );
    });
  }

  @override
  Future<StationTimetable> loadNextStationTimetable({
    required String stationId,
    required String lineId,
    required DateTime asOf,
    int horizonDays = 1,
  }) {
    if (horizonDays < 1 || horizonDays > _maxHorizonDays) {
      return Future.error(
        const StationTimetableUnavailable('Invalid next-departures horizon.'),
      );
    }
    return _withCatalogDatabase((db) async {
      final serviceDate = journeyCurrentServiceDay(asOf);
      final wall = journeySeoulWallTime(asOf);
      final nowSeconds = wall.hour * 3600 + wall.minute * 60 + wall.second;
      final effectiveSeconds = wall.hour < 3 ? nowSeconds + 86400 : nowSeconds;

      StationTimetableDayType? firstCoveredDayType;
      late StationTimetableUnavailable lastUnavailable;

      for (var dayOffset = 0; dayOffset < horizonDays; dayOffset++) {
        final targetDate = DateTime.utc(
          serviceDate.year,
          serviceDate.month,
          serviceDate.day + dayOffset,
        );
        final minSeconds = dayOffset == 0 ? effectiveSeconds : 0;
        final dayType = await _resolveDayTypeForDate(db, targetDate);
        try {
          if (minSeconds > 0) {
            // 1단계: minDepartureSeconds를 SQL에 푸시다운해 지나간 열차(수백 건)를 DB 단계에서 걸러낸다.
            try {
              final fastTimetable = await _loadStationTimetableExact(
                db,
                stationId: stationId,
                lineId: lineId,
                dayType: dayType,
                referenceDate: targetDate,
                minDepartureSeconds: minSeconds,
                resolvedDateDayType: dayType,
              );
              firstCoveredDayType ??= fastTimetable.dayType;
              if (fastTimetable.directions.isNotEmpty) {
                return fastTimetable;
              }
            } on StationTimetableUnavailable {
              // fast 쿼리가 0건이면 전체 시간표를 다시 적재하지 않고 EXISTS로 당일 시간표 보유 여부만 확인한다.
              final hasAnyTimetable = await _hasAnyStationTimetableForDate(
                db,
                stationId: stationId,
                lineId: lineId,
                dayType: dayType,
                referenceDate: targetDate,
              );
              if (hasAnyTimetable) {
                firstCoveredDayType ??= dayType;
                continue;
              }
              rethrow;
            }
          }

          final timetable = await _loadStationTimetableExact(
            db,
            stationId: stationId,
            lineId: lineId,
            dayType: dayType,
            referenceDate: targetDate,
            resolvedDateDayType: dayType,
          );
          firstCoveredDayType ??= timetable.dayType;
          final filteredDirections = <StationTimetableDirection>[];
          for (final dir in timetable.directions) {
            final upcoming = dir.departures
                .where((d) => d.seconds >= minSeconds)
                .toList(growable: false);
            if (upcoming.isNotEmpty) {
              filteredDirections.add(
                StationTimetableDirection(name: dir.name, departures: upcoming),
              );
            }
          }
          if (filteredDirections.isNotEmpty) {
            return StationTimetable(
              stationId: stationId,
              lineId: lineId,
              dayType: timetable.dayType,
              directions: List.unmodifiable(filteredDirections),
              isOfflineFallback: true,
            );
          }
        } on StationTimetableUnavailable catch (error) {
          lastUnavailable = error;
          if (dayOffset == 0 && horizonDays == 1) {
            rethrow;
          }
          continue;
        }
      }

      if (firstCoveredDayType != null) {
        return StationTimetable(
          stationId: stationId,
          lineId: lineId,
          dayType: firstCoveredDayType,
          directions: const [],
          isOfflineFallback: true,
        );
      }
      throw lastUnavailable;
    });
  }

  Future<StationTimetableDayType> _resolveDayTypeForDate(
    CatalogDatabase db,
    DateTime date,
  ) async {
    final seoulDate = journeySeoulWallTime(date);
    if (seoulDate.weekday == DateTime.sunday) {
      return StationTimetableDayType.sundayHoliday;
    }
    final dateKey = _formatDateKey(seoulDate);
    final weekday = seoulDate.weekday;

    final holidayOverrideRow = await db
        .customSelect(
          '''
      SELECT EXISTS(
        SELECT 1
        FROM service_calendar_dates scd
        JOIN service_calendars sc ON sc.service_id = scd.service_id
        WHERE scd.date = ?
          AND scd.exception_type = 1
          AND (
            sc.sunday = 1
            OR NOT EXISTS (
              SELECT 1
              FROM service_calendars reg
              WHERE reg.start_date <= ?
                AND reg.end_date >= ?
                AND (
                  (? = 6 AND reg.saturday = 1)
                  OR (? BETWEEN 1 AND 5 AND (reg.monday = 1 OR reg.tuesday = 1 OR reg.wednesday = 1 OR reg.thursday = 1 OR reg.friday = 1))
                )
                AND NOT EXISTS (
                  SELECT 1
                  FROM service_calendar_dates exc
                  WHERE exc.service_id = reg.service_id
                    AND exc.date = ?
                    AND exc.exception_type = 2
                )
            )
          )
      ) AS is_holiday_override
      ''',
          variables: [
            Variable.withString(dateKey),
            Variable.withString(dateKey),
            Variable.withString(dateKey),
            Variable.withInt(weekday),
            Variable.withInt(weekday),
            Variable.withString(dateKey),
          ],
        )
        .getSingle();

    if (holidayOverrideRow.read<int>('is_holiday_override') == 1) {
      return StationTimetableDayType.sundayHoliday;
    }
    if (weekday == DateTime.saturday) {
      return StationTimetableDayType.saturday;
    }
    return StationTimetableDayType.weekday;
  }
}
