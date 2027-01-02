part of 'drift_station_repository.dart';

extension _DriftStationDetails on DriftStationRepository {
  Future<Map<String, StationDirectionContext>> _loadStationDirectionContexts({
    required String stationId,
    required Iterable<String> lineIds,
  }) {
    final targetLineIds = lineIds
        .map((id) => id.trim())
        .where((id) => id.isNotEmpty)
        .toSet()
        .toList(growable: false);
    if (targetLineIds.isEmpty) {
      return Future.value(const <String, StationDirectionContext>{});
    }
    return _withCatalogDatabase((db) async {
      final canonicalStationId = await db.resolveCanonicalStationId(stationId);
      final targetLineSet = targetLineIds.toSet();
      final targetNodes = [
        for (final lineId in targetLineIds) '$canonicalStationId:$lineId',
      ];
      final nodePlaceholders = List.filled(targetNodes.length, '?').join(',');
      final nodeVars = [
        for (final node in targetNodes) Variable.withString(node),
      ];
      final edgeRows = await db
          .customSelect(
            '''
            SELECT from_node_id, to_node_id
            FROM network_edges
            WHERE (from_node_id IN ($nodePlaceholders) OR to_node_id IN ($nodePlaceholders))
              AND edge_type = 'RIDE'
              AND UPPER(COALESCE(service_class, 'SUBWAY')) = 'SUBWAY'
              AND UPPER(COALESCE(NULLIF(service_pattern, ''), 'LOCAL')) = 'LOCAL'
            ''',
            variables: [...nodeVars, ...nodeVars],
          )
          .get();
      if (edgeRows.isEmpty) {
        return const <String, StationDirectionContext>{};
      }

      final neighborsByLine = <String, Set<String>>{};
      final stationIdsToLoad = <String>{canonicalStationId};
      for (final row in edgeRows) {
        final from = _splitNetworkNode(row.read<String>('from_node_id'));
        final to = _splitNetworkNode(row.read<String>('to_node_id'));
        if (from == null ||
            to == null ||
            from.lineId != to.lineId ||
            !targetLineSet.contains(from.lineId)) {
          continue;
        }
        final neighborId = from.stationId == canonicalStationId
            ? to.stationId
            : from.stationId;
        if (neighborId == canonicalStationId) {
          continue;
        }
        (neighborsByLine[from.lineId] ??= <String>{}).add(neighborId);
        stationIdsToLoad.add(neighborId);
      }
      if (neighborsByLine.isEmpty) {
        return const <String, StationDirectionContext>{};
      }

      final stationColumns = await _stationColumns(db);
      final nameJaColumn = stationColumns.contains('name_ja')
          ? 's.name_ja AS name_ja'
          : "'' AS name_ja";
      final nameZhHansColumn = stationColumns.contains('name_zh_hans')
          ? 's.name_zh_hans AS name_zh_hans'
          : "'' AS name_zh_hans";
      final nameZhHantColumn = stationColumns.contains('name_zh_hant')
          ? 's.name_zh_hant AS name_zh_hant'
          : "'' AS name_zh_hant";
      final stationList = stationIdsToLoad.toList(growable: false);
      final activeLines = neighborsByLine.keys.toList(growable: false);
      final stationPlaceholders = List.filled(
        stationList.length,
        '?',
      ).join(',');
      final linePlaceholders = List.filled(activeLines.length, '?').join(',');
      final infoRows = await db
          .customSelect(
            '''
            SELECT
              sl.station_id,
              sl.line_id,
              sl.line_sequence,
              s.name_ko,
              s.name_en,
              $nameJaColumn,
              $nameZhHansColumn,
              $nameZhHantColumn
            FROM station_lines sl
            JOIN stations s ON s.id = sl.station_id
            WHERE sl.station_id IN ($stationPlaceholders)
              AND sl.line_id IN ($linePlaceholders)
            ''',
            variables: [
              for (final id in stationList) Variable.withString(id),
              for (final id in activeLines) Variable.withString(id),
            ],
          )
          .get();

      final infoByLineAndStation =
          <String, Map<String, _DirectionStationInfo>>{};
      for (final row in infoRows) {
        final lineId = row.read<String>('line_id');
        final id = row.read<String>('station_id');
        (infoByLineAndStation[lineId] ??= {})[id] = (
          id: id,
          sequence: row.read<int>('line_sequence'),
          nameKo: row.read<String>('name_ko'),
          nameEn: row.read<String?>('name_en') ?? '',
          nameJa: row.read<String?>('name_ja') ?? '',
          nameZhHans: row.read<String?>('name_zh_hans') ?? '',
          nameZhHant: row.read<String?>('name_zh_hant') ?? '',
        );
      }

      final contexts = <String, StationDirectionContext>{};
      for (final entry in neighborsByLine.entries) {
        final lineId = entry.key;
        final byStation = infoByLineAndStation[lineId];
        final selected = byStation?[canonicalStationId];
        if (byStation == null || selected == null) {
          continue;
        }
        _DirectionStationInfo? left;
        _DirectionStationInfo? right;
        for (final neighborId in entry.value) {
          final candidate = byStation[neighborId];
          if (candidate == null) {
            continue;
          }
          if (candidate.sequence < selected.sequence) {
            if (left == null || candidate.sequence > left.sequence) {
              left = candidate;
            }
          } else if (candidate.sequence > selected.sequence) {
            if (right == null || candidate.sequence < right.sequence) {
              right = candidate;
            }
          }
        }
        final context = StationDirectionContext(
          previousStation: left?.nameKo,
          previousStationEn: left?.nameEn ?? '',
          previousStationJa: left?.nameJa ?? '',
          previousStationZhHans: left?.nameZhHans ?? '',
          previousStationZhHant: left?.nameZhHant ?? '',
          nextStation: right?.nameKo,
          nextStationEn: right?.nameEn ?? '',
          nextStationJa: right?.nameJa ?? '',
          nextStationZhHans: right?.nameZhHans ?? '',
          nextStationZhHant: right?.nameZhHant ?? '',
          previousStationId: left?.id,
          nextStationId: right?.id,
        );
        if (!context.isEmpty) {
          contexts[lineId] = context;
        }
      }
      return Map<String, StationDirectionContext>.unmodifiable(contexts);
    });
  }

  Future<Map<String, StationNameRecord>> _findStationNameRecordsByIds(
    Iterable<String> stationIds,
  ) {
    final ids = stationIds.toSet().toList(growable: false);
    if (ids.isEmpty) {
      return Future.value(const <String, StationNameRecord>{});
    }
    return _withCatalogDatabase((db) async {
      final names = <String, StationNameRecord>{};
      const chunkSize = 500;
      for (var start = 0; start < ids.length; start += chunkSize) {
        final chunk = ids.sublist(
          start,
          math.min(start + chunkSize, ids.length),
        );
        final placeholders = List.filled(chunk.length, '?').join(',');
        final rows = await db
            .customSelect(
              '''
              SELECT id, name_ko, name_en, name_ja, name_zh_hans, name_zh_hant
              FROM stations
              WHERE id IN ($placeholders)
              ''',
              variables: [for (final id in chunk) Variable.withString(id)],
              readsFrom: {db.stations},
            )
            .get();
        for (final row in rows) {
          names[row.read<String>('id')] = StationNameRecord(
            nameKo: row.read<String>('name_ko'),
            nameEn: row.read<String?>('name_en') ?? '',
            nameJa: row.read<String?>('name_ja') ?? '',
            nameZhHans: row.read<String?>('name_zh_hans') ?? '',
            nameZhHant: row.read<String?>('name_zh_hant') ?? '',
          );
        }
      }
      return names;
    });
  }

  Future<Map<String, String>> _findStationNamesByIds(
    Iterable<String> stationIds,
  ) {
    final ids = stationIds.toSet().toList(growable: false);
    if (ids.isEmpty) {
      return Future.value(const <String, String>{});
    }
    return _withCatalogDatabase((db) async {
      final names = <String, String>{};
      const chunkSize = 500;
      for (var start = 0; start < ids.length; start += chunkSize) {
        final chunk = ids.sublist(
          start,
          math.min(start + chunkSize, ids.length),
        );
        final placeholders = List.filled(chunk.length, '?').join(',');
        final rows = await db
            .customSelect(
              'SELECT id, name_ko FROM stations WHERE id IN ($placeholders)',
              variables: [for (final id in chunk) Variable.withString(id)],
              readsFrom: {db.stations},
            )
            .get();
        for (final row in rows) {
          names[row.read<String>('id')] = row.read<String>('name_ko');
        }
      }
      return names;
    });
  }

  Future<StationDetail> _getStationDetail(String stationId) {
    return _withCatalogDatabase((db) async {
      final summary = await _getStationSummaryWith(db, stationId);
      if (summary == null) {
        throw const StationSearchException('역 정보를 불러오지 못했어요.');
      }

      final absentFuture = _confirmedAbsentFacilityTypes(
        db,
        summary.id,
        expectedLineCount: summary.lines.length,
      );
      final contactsFuture = _stationContacts(db, summary.id);
      return StationDetail(
        id: summary.id,
        nameKo: summary.nameKo,
        nameEn: summary.nameEn,
        nameJa: summary.nameJa,
        nameZhHans: summary.nameZhHans,
        nameZhHant: summary.nameZhHant,
        nameSub: summary.nameSub,
        region: summary.region,
        latitude: summary.latitude,
        longitude: summary.longitude,
        dataQualityLevel: summary.dataQualityLevel,
        dataSourceType: summary.dataSourceType,
        lastVerifiedAt: summary.lastVerifiedAt,
        lines: List.unmodifiable(summary.lines),
        confirmedAbsentFacilityTypes: await absentFuture,
        contacts: await contactsFuture,
      );
    });
  }

  Future<List<StationContact>> _stationContacts(
    CatalogDatabase db,
    String stationId,
  ) async {
    if (!await _hasTable(db, 'station_contacts')) {
      return const [];
    }
    final rows = await db
        .customSelect(
          '''
          SELECT
            sc.line_id,
            COALESCE(l.name_ko, '') AS line_name,
            COALESCE(l.name_en, '') AS line_name_en,
            COALESCE(l.name_ja, '') AS line_name_ja,
            COALESCE(l.name_zh_hans, '') AS line_name_zh_hans,
            sc.phone
          FROM station_contacts sc
          LEFT JOIN lines l ON l.id = sc.line_id
          LEFT JOIN station_lines sl
            ON sl.station_id = sc.station_id
           AND sl.line_id = sc.line_id
          WHERE sc.station_id = ?
            AND TRIM(sc.phone) <> ''
          ORDER BY sl.line_sequence IS NULL, sl.line_sequence, sc.line_id
          ''',
          variables: [Variable.withString(stationId)],
        )
        .get();
    return List.unmodifiable(
      rows.map(
        (row) => StationContact(
          lineId: row.read<String>('line_id').trim(),
          lineName: row.read<String>('line_name').trim(),
          lineNameEn: row.read<String?>('line_name_en')?.trim() ?? '',
          lineNameJa: row.read<String?>('line_name_ja')?.trim() ?? '',
          lineNameZhHans: row.read<String?>('line_name_zh_hans')?.trim() ?? '',
          phone: row.read<String>('phone').trim(),
        ),
      ),
    );
  }

  Future<bool> _hasTable(CatalogDatabase db, String tableName) async {
    if (_isCurrentCatalogDatabase(db)) {
      final cached = _tableExistsCache[tableName];
      if (cached != null) {
        return cached;
      }
    }
    final rows = await db
        .customSelect(
          '''
          SELECT 1
          FROM sqlite_master
          WHERE type = 'table' AND name = ?
          LIMIT 1
          ''',
          variables: [Variable.withString(tableName)],
        )
        .get();
    final exists = rows.isNotEmpty;
    if (_isCurrentCatalogDatabase(db)) {
      _tableExistsCache[tableName] = exists;
    }
    return exists;
  }

  /// 노선 하나라도 증거가 없거나 있다고 하면 그 유형은 역 단위로 없음이 아니다.
  Future<Set<String>> _confirmedAbsentFacilityTypes(
    CatalogDatabase db,
    String stationId, {
    required int expectedLineCount,
  }) async {
    if (expectedLineCount <= 0) {
      return const {};
    }
    final rows = await db
        .customSelect(
          '''
          SELECT e.facility_type
          FROM station_lines sl
          JOIN station_facility_evidence e
            ON e.station_id = sl.station_id
           AND e.line_id = sl.line_id
           AND e.evidence_kind = 'NOT_EXISTS'
          WHERE sl.station_id = ?
          GROUP BY e.facility_type
          HAVING COUNT(*) = ?
          ''',
          variables: [
            Variable.withString(stationId),
            Variable.withInt(expectedLineCount),
          ],
        )
        .get();
    return Set.unmodifiable(
      rows.map((row) => row.read<String>('facility_type')),
    );
  }

  Future<List<StationExitInfo>> _listStationExits(String stationId) {
    return _withCatalogDatabase((db) async {
      final canonicalStationId = await db.resolveCanonicalStationId(stationId);
      final stationVariable = Variable.withString(canonicalStationId);
      final rows = await db
          .customSelect(
            '''
            WITH latest_exit_quality AS (
              SELECT
                q.target_id,
                q.quality_level,
                q.checked_at,
                ROW_NUMBER() OVER (
                  PARTITION BY q.target_id
                  ORDER BY q.checked_at IS NULL, q.checked_at DESC, q.id DESC
                ) AS rn
              FROM data_quality_records q
              JOIN station_exits se ON se.id = q.target_id
              WHERE se.station_id = ?
                AND q.target_type IN ('STATION_EXIT', 'station_exit')
            ),
            connected_elevator_exits AS (
              SELECT DISTINCT f.exit_id
              FROM facilities f
              JOIN station_exits se ON se.id = f.exit_id
              WHERE f.station_id = ?
                AND se.station_id = ?
                AND UPPER(f.type) = 'ELEVATOR'
                AND UPPER(COALESCE(f.installation_status, '')) <> 'NOT_INSTALLED'
                AND UPPER(COALESCE(f.status, '')) <> 'NOT_INSTALLED'
            )
            SELECT
              e.id,
              e.station_id,
              e.exit_number,
              e.description,
              e.latitude,
              e.longitude,
              e.data_source_type,
              CAST(e.last_verified_at AS INTEGER) AS exit_last_verified_at,
              q.quality_level AS field_quality_level,
              q.checked_at AS field_checked_at_value,
              CASE
                WHEN e.has_elevator_connection = 1 OR ce.exit_id IS NOT NULL
                THEN 1
                ELSE 0
              END AS has_elevator_connection
            FROM station_exits e
            LEFT JOIN latest_exit_quality q
              ON q.target_id = e.id AND q.rn = 1
            LEFT JOIN connected_elevator_exits ce
              ON ce.exit_id = e.id
            WHERE e.station_id = ?
            ORDER BY CAST(e.exit_number AS INTEGER), e.exit_number
            ''',
            variables: [
              stationVariable,
              stationVariable,
              stationVariable,
              stationVariable,
            ],
          )
          .get();

      return rows
          .map((row) {
            final exitNumber = row.read<String>('exit_number');
            final fieldQualityLevel = row.read<String?>('field_quality_level');
            final fieldCheckedAt = row.read<int?>('field_checked_at_value');
            return StationExitInfo(
              id: row.read<String>('id'),
              stationId: row.read<String>('station_id'),
              exitNumber: exitNumber,
              name: StationExitInfo.defaultKoreanName(exitNumber),
              description: row.read<String?>('description') ?? '',
              latitude: row.read<double?>('latitude'),
              longitude: row.read<double?>('longitude'),
              hasElevatorConnection:
                  row.read<int>('has_elevator_connection') == 1,
              hasStairOnlyPath: StairOnlyPathStatus.unknown,
              dataConfidence: _fieldValidationConfidence(
                fieldQualityLevel,
                fieldCheckedAt,
              ),
              dataSourceType: row.read<String>('data_source_type'),
              fieldValidationStatus: _fieldValidationStatus(
                fieldQualityLevel,
                fieldCheckedAt,
              ),
              lastVerifiedAt: _dateLabelFromEpoch(
                row.read<int?>('exit_last_verified_at'),
              ),
            );
          })
          .toList(growable: false);
    });
  }

  Future<List<StationFacilityInfo>> _listStationFacilities(
    String stationId,
  ) async {
    final (canonicalStationId, facilities) = await _withCatalogDatabase((
      db,
    ) async {
      final resolvedStationId = await db.resolveCanonicalStationId(stationId);
      final realtimeStatuses = await _activeFacilityStatusOverrides(
        db,
        resolvedStationId,
      );
      final stationVariable = Variable.withString(resolvedStationId);
      final rows = await db
          .customSelect(
            '''
            WITH latest_facility_quality AS (
              SELECT
                q.target_id,
                q.quality_level,
                q.checked_at,
                ROW_NUMBER() OVER (
                  PARTITION BY q.target_id
                  ORDER BY q.checked_at IS NULL, q.checked_at DESC, q.id DESC
                ) AS rn
              FROM data_quality_records q
              JOIN facilities sf ON sf.id = q.target_id
              WHERE sf.station_id = ?
                AND q.target_type IN ('FACILITY', 'facility')
            )
            SELECT
              f.id,
              f.station_id,
              f.exit_id,
              f.type,
              f.name,
              f.status,
              f.floor_from,
              f.floor_to,
              f.description,
              s.data_source_type,
              COALESCE(
                CAST(NULLIF(f.verified_at, 0) AS INTEGER),
                CAST(s.last_verified_at AS INTEGER)
              ) AS last_verified_at_value,
              q.quality_level AS field_quality_level,
              q.checked_at AS field_checked_at_value
            FROM facilities f
            JOIN stations s ON s.id = f.station_id
            LEFT JOIN latest_facility_quality q
              ON q.target_id = f.id AND q.rn = 1
            WHERE f.station_id = ?
              AND UPPER(COALESCE(f.installation_status, '')) <> 'NOT_INSTALLED'
              AND UPPER(COALESCE(f.status, '')) <> 'NOT_INSTALLED'
            ORDER BY f.type, f.name
            ''',
            variables: [stationVariable, stationVariable],
          )
          .get();

      final loadedFacilities = rows
          .map((row) {
            final fieldQualityLevel = row.read<String?>('field_quality_level');
            final fieldCheckedAt = row.read<int?>('field_checked_at_value');
            final facilityId = row.read<String>('id');
            final realtimeStatus = realtimeStatuses[facilityId];
            final status =
                _effectiveRealtimeFacilityStatus(
                  status: realtimeStatus?.status,
                  operationalStatus: realtimeStatus?.operationalStatus,
                ) ??
                row.read<String?>('status') ??
                '';
            return StationFacilityInfo(
              id: facilityId,
              stationId: row.read<String>('station_id'),
              exitId: row.read<String?>('exit_id') ?? '',
              type: row.read<String?>('type') ?? '',
              name: row.read<String?>('name') ?? '',
              floorFrom: row.read<String?>('floor_from') ?? '',
              floorTo: row.read<String?>('floor_to') ?? '',
              description: row.read<String?>('description') ?? '',
              status: status,
              dataConfidence: _fieldValidationConfidence(
                fieldQualityLevel,
                fieldCheckedAt,
              ),
              dataSourceType: row.read<String?>('data_source_type') ?? '',
              lastUpdatedAt: _dateLabelFromEpoch(
                fieldCheckedAt ?? row.read<int?>('last_verified_at_value'),
              ),
              fieldValidationStatus: _fieldValidationStatus(
                fieldQualityLevel,
                fieldCheckedAt,
              ),
            );
          })
          .toList(growable: false);
      return (resolvedStationId, loadedFacilities);
    });
    return _applyRemoteFacilityStatuses(canonicalStationId, facilities);
  }

  Future<List<StationFacilityInfo>> _applyRemoteFacilityStatuses(
    String stationId,
    List<StationFacilityInfo> facilities,
  ) async {
    final statusRepository = facilityStatusRepository;
    if (statusRepository == null) {
      return facilities;
    }
    List<StationFacilityStatusInfo> remoteStatuses;
    try {
      remoteStatuses = await statusRepository.listStationFacilityStatuses(
        stationId,
      );
    } catch (_) {
      return facilities;
    }
    final realtimeStatuses = <String, String>{};
    for (final remoteStatus in remoteStatuses) {
      if (!remoteStatus.isRealtime) {
        continue;
      }
      final facilityId = remoteStatus.facilityId.trim();
      if (facilityId.isEmpty) {
        continue;
      }
      final normalizedStatus = _effectiveRealtimeFacilityStatus(
        status: remoteStatus.status,
      );
      if (normalizedStatus == null) {
        continue;
      }
      realtimeStatuses[facilityId] = normalizedStatus;
    }
    if (realtimeStatuses.isEmpty) {
      return facilities;
    }
    final matchedIds = <String>{};
    final updated = <StationFacilityInfo>[];
    for (final facility in facilities) {
      final remoteStatus = realtimeStatuses[facility.id];
      if (remoteStatus != null) {
        matchedIds.add(facility.id);
        updated.add(
          remoteStatus == facility.status
              ? facility
              : _facilityWithStatus(facility, remoteStatus),
        );
      } else {
        updated.add(facility);
      }
    }
    // 서버 경로 번들의 서울교통공사 실시간 승강기 ID(`smrt-elev:*`)는 모바일 카탈로그
    // KRIC ID와 1:1 매핑 키가 없으므로, 기존 시설·출구 행을 덮어쓰지 않고(오매칭 방지)
    // 주의가 필요한 실시간 상태만 역 단위 승강기 상태로 추가한다.
    for (final entry in realtimeStatuses.entries) {
      final facilityId = entry.key;
      final normalizedStatus = entry.value;
      if (matchedIds.contains(facilityId) ||
          !_isCanonicalSmrtElevatorFacilityId(facilityId) ||
          !_isAttentionFacilityStatus(normalizedStatus)) {
        continue;
      }
      updated.add(
        StationFacilityInfo(
          id: facilityId,
          stationId: stationId,
          exitId: '',
          type: 'ELEVATOR',
          name: '',
          floorFrom: '',
          floorTo: '',
          description: '',
          status: normalizedStatus,
          dataConfidence: 'HIGH',
          dataSourceType: 'OFFICIAL_API',
          lastUpdatedAt: '',
        ),
      );
    }
    return List<StationFacilityInfo>.unmodifiable(updated);
  }

  Future<Map<String, ({String status, String operationalStatus})>>
  _activeFacilityStatusOverrides(CatalogDatabase db, String stationId) async {
    if (!await _hasTable(db, 'facility_status_snapshots')) {
      return const {};
    }
    final nowSeconds = DateTime.now().toUtc().millisecondsSinceEpoch ~/ 1000;
    final rows = await db
        .customSelect(
          '''
          WITH ranked AS (
            SELECT
              s.facility_id,
              s.status,
              s.operational_status,
              ROW_NUMBER() OVER (
                PARTITION BY s.facility_id
                ORDER BY
                  CASE
                    WHEN UPPER(REPLACE(TRIM(s.provider_id), '-', '_'))
                      IN ('OPERATOR_OVERRIDE', 'MANUAL_OVERRIDE')
                    THEN 1
                    ELSE 0
                  END DESC,
                  CAST(s.observed_at AS INTEGER) DESC,
                  CAST(s.confidence AS INTEGER) DESC,
                  s.id DESC
              ) AS rn
            FROM facility_status_snapshots s
            JOIN facilities f ON f.id = s.facility_id
            WHERE f.station_id = ?
              AND (
                s.expires_at IS NULL
                OR s.expires_at <= 0
                OR s.expires_at > ?
              )
          )
          SELECT facility_id, status, operational_status
          FROM ranked
          WHERE rn = 1
          ''',
          variables: [
            Variable.withString(stationId),
            Variable.withInt(nowSeconds),
          ],
        )
        .get();
    return {
      for (final row in rows)
        row.read<String>('facility_id'): (
          status: row.read<String?>('status') ?? '',
          operationalStatus: row.read<String?>('operational_status') ?? '',
        ),
    };
  }
}

String _dateLabelFromEpoch(int? value) {
  if (value == null) {
    return '';
  }
  final utc = switch (value.abs()) {
    < 10000000000 => DateTime.fromMillisecondsSinceEpoch(
      value * 1000,
      isUtc: true,
    ),
    > 100000000000000 => DateTime.fromMicrosecondsSinceEpoch(
      value,
      isUtc: true,
    ),
    _ => DateTime.fromMillisecondsSinceEpoch(value, isUtc: true),
  };
  return _dateLabel(utc);
}

String _dateLabel(DateTime value) {
  final utc = value.toUtc();
  return '${utc.year.toString().padLeft(4, '0')}-'
      '${utc.month.toString().padLeft(2, '0')}-'
      '${utc.day.toString().padLeft(2, '0')}';
}

String _fieldValidationStatus(String? qualityLevel, int? checkedAt) {
  final normalizedLevel = qualityLevel?.trim().toUpperCase();
  return switch (normalizedLevel) {
    'FIELD_VERIFIED' when checkedAt != null => 'VERIFIED',
    'FIELD_STALE' => 'STALE',
    _ => 'UNKNOWN',
  };
}

String _fieldValidationConfidence(String? qualityLevel, int? checkedAt) {
  final normalizedLevel = qualityLevel?.trim().toUpperCase();
  return normalizedLevel == 'FIELD_VERIFIED' && checkedAt != null
      ? 'HIGH'
      : 'LOW';
}

StationFacilityInfo _facilityWithStatus(
  StationFacilityInfo facility,
  String status,
) {
  return StationFacilityInfo(
    id: facility.id,
    stationId: facility.stationId,
    exitId: facility.exitId,
    type: facility.type,
    name: facility.name,
    floorFrom: facility.floorFrom,
    floorTo: facility.floorTo,
    latitude: facility.latitude,
    longitude: facility.longitude,
    description: facility.description,
    status: status,
    dataConfidence: facility.dataConfidence,
    dataSourceType: facility.dataSourceType,
    lastUpdatedAt: facility.lastUpdatedAt,
    fieldValidationStatus: facility.fieldValidationStatus,
  );
}

String? _effectiveRealtimeFacilityStatus({
  String? status,
  String? operationalStatus,
}) {
  final normalizedStatus = status?.trim().toUpperCase() ?? '';
  final normalizedOperationalStatus =
      operationalStatus?.trim().toUpperCase() ?? '';
  return _blockedFacilityStatus(normalizedOperationalStatus) ??
      _blockedFacilityStatus(normalizedStatus) ??
      _cautionFacilityStatus(normalizedOperationalStatus) ??
      _cautionFacilityStatus(normalizedStatus) ??
      _availableFacilityStatus(normalizedOperationalStatus) ??
      _availableFacilityStatus(normalizedStatus);
}

String? _blockedFacilityStatus(String value) => switch (value) {
  'BROKEN' || 'OUT_OF_SERVICE' || 'UNAVAILABLE' || 'FAULT' => 'OUT_OF_SERVICE',
  'CLOSED' => 'CLOSED',
  _ => null,
};

String? _cautionFacilityStatus(String value) => switch (value) {
  'UNDER_CONSTRUCTION' ||
  'CONSTRUCTION' ||
  'MAINTENANCE' ||
  'UNDER_MAINTENANCE' => 'UNDER_CONSTRUCTION',
  'USER_REPORTED' => 'USER_REPORTED',
  _ => null,
};

String? _availableFacilityStatus(String value) => switch (value) {
  'OPERATING' ||
  'NORMAL' ||
  'AVAILABLE' ||
  'OPERATIONAL' ||
  'IN_SERVICE' ||
  'OPEN' ||
  'ADMIN_VERIFIED' => 'NORMAL',
  _ => null,
};

// 서버 `SmrtElevatorFacilityIds.CANONICAL_ID` 계약과 동일한 정규 형식.
final _smrtElevatorCanonicalIdPattern = RegExp(
  r'^smrt-elev:\d{4}:[1-9]:.+$',
  dotAll: true,
);

bool _isCanonicalSmrtElevatorFacilityId(String facilityId) =>
    _smrtElevatorCanonicalIdPattern.hasMatch(facilityId);

bool _isAttentionFacilityStatus(String normalizedStatus) =>
    _blockedFacilityStatus(normalizedStatus) != null ||
    _cautionFacilityStatus(normalizedStatus) != null;

typedef _DirectionStationInfo = ({
  String id,
  int sequence,
  String nameKo,
  String nameEn,
  String nameJa,
  String nameZhHans,
  String nameZhHant,
});
