import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:drift/drift.dart' show driftRuntimeOptions;
import 'package:easysubway_mobile/app/app_bootstrap.dart';
import 'package:easysubway_mobile/app/app_dependencies.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database_handle.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database_opener.dart';
import 'package:easysubway_mobile/core/database/user/user_database.dart'
    as user_db;
import 'package:easysubway_mobile/core/database/user/user_database_opener.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_installer.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_manifest.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_update_state.dart';
import 'package:easysubway_mobile/core/datapack/emergency_override_repository.dart';
import 'package:easysubway_mobile/core/l10n/app_locale_preference.dart';
import 'package:easysubway_mobile/core/l10n/drift_app_locale_preference_store.dart';
import 'package:easysubway_mobile/features/favorites/data/drift_favorite_repositories.dart';
import 'package:easysubway_mobile/features/get_off_alarm/data/get_off_alarm_state_repository.dart';
import 'package:easysubway_mobile/features/get_off_alarm/get_off_alarm_schedule_mode.dart';
import 'package:easysubway_mobile/features/get_off_alarm/get_off_alarm_subscription.dart';
import 'package:easysubway_mobile/features/network_map/data/drift_network_map_viewport_repository.dart';
import 'package:easysubway_mobile/features/preferences/data/drift_notification_settings_repository.dart';
import 'package:easysubway_mobile/features/search_history/data/drift_search_history_repository.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/generated/journey_v3/journey_v3_contract.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;
import 'package:sqlite3/sqlite3.dart' as sqlite;

const _legacyFavoriteStationsBeforeV4 = '''
  CREATE TABLE favorite_stations (
    station_id TEXT NOT NULL PRIMARY KEY,
    added_at INTEGER NOT NULL
  )
''';

const _legacyFavoriteStationsFromV4 = '''
  CREATE TABLE favorite_stations (
    station_id TEXT NOT NULL,
    line_id TEXT NOT NULL DEFAULT '',
    added_at INTEGER NOT NULL,
    PRIMARY KEY (station_id, line_id)
  )
''';

const _legacyFavoriteFacilities = '''
  CREATE TABLE favorite_facilities (
    facility_id TEXT NOT NULL PRIMARY KEY,
    station_id TEXT NOT NULL,
    added_at INTEGER NOT NULL
  )
''';

const _legacyFavoriteRoutes = '''
  CREATE TABLE favorite_routes (
    route_id TEXT NOT NULL PRIMARY KEY,
    origin_station_id TEXT NOT NULL,
    destination_station_id TEXT NOT NULL,
    mobility_profile TEXT NOT NULL,
    added_at INTEGER NOT NULL
  )
''';

const _legacySearchHistoryBeforeV3 = '''
  CREATE TABLE search_history (
    id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    query TEXT NOT NULL,
    searched_at INTEGER NOT NULL
  )
''';

const _legacySearchHistoryFromV3 = '''
  CREATE TABLE search_history (
    id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    query TEXT NOT NULL,
    region TEXT,
    searched_at INTEGER NOT NULL
  )
''';

const _legacyRouteSearchHistoryFromV3 = '''
  CREATE TABLE route_search_history (
    id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    origin_station_id TEXT NOT NULL,
    origin_station_name TEXT NOT NULL,
    waypoint_station_id TEXT NULL,
    waypoint_station_name TEXT NULL,
    destination_station_id TEXT NOT NULL,
    destination_station_name TEXT NOT NULL,
    region TEXT NOT NULL,
    searched_at INTEGER NOT NULL
  )
''';

const _legacyAppPreferences = '''
  CREATE TABLE app_preferences (
    key TEXT NOT NULL PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )
''';

const _legacyInstalledDataPacks = '''
  CREATE TABLE installed_data_packs (
    pack_id TEXT NOT NULL PRIMARY KEY,
    version TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    installed_at INTEGER NOT NULL
  )
''';

const _legacyDataPackUpdateState = '''
  CREATE TABLE data_pack_update_state (
    key TEXT NOT NULL PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )
''';

const _legacyReportReceiptsBeforeV2 = '''
  CREATE TABLE report_receipts (
    receipt_id TEXT NOT NULL PRIMARY KEY,
    report_id TEXT,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )
''';

const _legacyReportReceiptsFromV2 = '''
  CREATE TABLE report_receipts (
    receipt_id TEXT NOT NULL PRIMARY KEY,
    report_id TEXT,
    public_receipt_code TEXT,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )
''';

const _legacyReportDrafts = '''
  CREATE TABLE report_drafts (
    draft_id TEXT NOT NULL PRIMARY KEY,
    station_id TEXT,
    facility_id TEXT,
    payload_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )
''';

const _savedRouteId = 'saved:station-sangnoksu:station-sadang:WHEELCHAIR';
const _seededEpochSeconds = 1750320000;
const _seededViewport = Rect.fromLTRB(12.5, 24.0, 412.5, 824.0);

final _seededAlarmSubscription = GetOffAlarmSubscription(
  routeId: 'journey-persist-1',
  journeyIdentity: JourneyAlarmSubscriptionIdentity(
    contractVersion: JourneyContractVersion.journeySearchV3,
    requestId: '01J9VV0K000000000000000000',
    queryId: 'query-persist-1',
    journeyId: 'journey-persist-1',
    calculatedAt: DateTime.utc(2026, 7, 6, 8, 55),
    validUntil: DateTime.utc(2026, 7, 6, 9, 0),
    effectiveDepartureTime: DateTime.utc(2026, 7, 6, 9, 0),
    serviceDate: JourneyDate.parse('2026-07-06'),
    serviceTimezone: 'Asia/Seoul',
    sourceIdentity: JourneySourceIdentity(
      routeBundleId: 'bundle-1',
      routeBundleSha256: 'a' * 64,
      timetableSnapshotId: 'timetable-1',
      accessibilitySnapshotId: 'accessibility-1',
      realtimeSnapshotId: null,
    ),
    requestPolicy: const JourneyRequestPolicy(
      timePolicy: TimePolicy.timetableRequired,
      walkingPace: WalkingPace.standard,
      mobilityProfile: MobilityProfile.standard,
      constraintMode: ConstraintMode.none,
      maxTransfers: 2,
      alternativeCount: 3,
    ),
  ),
  transferAlarmEnabled: true,
  scheduledCount: 2,
  scheduleMode: GetOffAlarmScheduleMode.exact,
  inexactNotice: null,
  destination: GetOffAlarmStopRef(
    stationId: 'station-sadang',
    stationName: '사당',
    arrivalAt: DateTime.utc(2026, 7, 6, 9, 30),
  ),
  transfers: [
    GetOffAlarmStopRef(
      stationId: 'station-sangnoksu',
      stationName: '상록수',
      arrivalAt: DateTime.utc(2026, 7, 6, 9, 10),
    ),
  ],
);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUpAll(() {
    driftRuntimeOptions.dontWarnAboutMultipleDatabases = true;
  });

  group('구버전 user.db 픽스처 마이그레이션 리포지토리 영속성', () {
    test(
      'v1 → v5 마이그레이션 후 즐겨찾기·설정·접수증이 실제 리포지토리로 복원되고 v3 검색이력 정리 계약과 후속 저장이 동작한다',
      () async {
        final userDir = await _createLegacyUserDatabaseDir(
          prefix: 'easysubway-persist-v1-',
          userVersion: 1,
          build: (legacy) {
            legacy.execute(_legacyFavoriteStationsBeforeV4);
            legacy.execute(_legacyFavoriteFacilities);
            legacy.execute(_legacyFavoriteRoutes);
            legacy.execute(_legacySearchHistoryBeforeV3);
            legacy.execute(_legacyAppPreferences);
            legacy.execute(_legacyInstalledDataPacks);
            legacy.execute(_legacyDataPackUpdateState);
            legacy.execute(_legacyReportReceiptsBeforeV2);
            legacy.execute(_legacyReportDrafts);

            _seedCoreFavoritesAndSettings(
              legacy,
              localeCode: 'en',
              hasLineIdColumn: false,
            );
            legacy.execute(
              'INSERT INTO search_history (query, searched_at) VALUES (?, ?)',
              ['상록수', _seededEpochSeconds + 60],
            );
            legacy.execute(
              'INSERT INTO report_receipts (receipt_id, report_id, status, created_at) '
              'VALUES (?, ?, ?, ?)',
              ['receipt-v1', 'report-v1', 'RECEIVED', _seededEpochSeconds],
            );
            legacy.execute(
              'INSERT INTO report_drafts (draft_id, station_id, payload_json, updated_at) '
              'VALUES (?, ?, ?, ?)',
              [
                'draft-v1',
                'station-sangnoksu',
                '{"note":"v1"}',
                _seededEpochSeconds,
              ],
            );
          },
        );

        final opener = UserDatabaseOpener(databaseDirectory: userDir);
        final userDatabase = await opener.open();
        addTearDown(userDatabase.close);
        final catalogDatabase = await _seededMemoryCatalog();

        expect(opener.lastRecovery, isNull);
        expect(await _userVersion(userDatabase), 5);

        await _expectCommonFavoritesAndSettings(
          userDatabase: userDatabase,
          catalogDatabase: catalogDatabase,
          expectedLocale: AppLocaleMode.english,
          expectedStationEntries: const [
            ('station-sadang', ''),
            ('station-sangnoksu', ''),
          ],
        );

        // 계약 예외(#2419/#2546): v1 검색 이력은 region이 없어 v3 단계에서 정리된다.
        final historyRepo = DriftSearchHistoryRepository(
          userDatabase: userDatabase,
          catalogDatabase: catalogDatabase,
        );
        expect(await historyRepo.listRecentEntries(region: '수도권'), isEmpty);

        // 마이그레이션된 v5 스키마에서 신규 역·경로 검색 저장이 정상 동작한다.
        await historyRepo.recordSearch(
          '사당',
          region: '수도권',
          stationId: 'station-sadang',
          line: const StationSearchLine(
            id: 'seoul-2',
            name: '수도권 2호선',
            color: '#00A84D',
            stationCode: '226',
          ),
        );
        await historyRepo.recordRouteSearch(
          RecentRouteSearchEntry(
            originStationId: 'station-sangnoksu',
            originStationName: '상록수',
            destinationStationId: 'station-sadang',
            destinationStationName: '사당',
            region: '수도권',
            searchedAt: DateTime.utc(2026, 7, 1),
          ),
        );
        final recent = await historyRepo.listRecentEntries(region: '수도권');
        expect(recent, hasLength(2));
      },
    );

    test('v2 → v5 마이그레이션 후 즐겨찾기·설정·public_receipt_code가 실제 리포지토리로 보존된다', () async {
      final userDir = await _createLegacyUserDatabaseDir(
        prefix: 'easysubway-persist-v2-',
        userVersion: 2,
        build: (legacy) {
          legacy.execute(_legacyFavoriteStationsBeforeV4);
          legacy.execute(_legacyFavoriteFacilities);
          legacy.execute(_legacyFavoriteRoutes);
          legacy.execute(_legacySearchHistoryBeforeV3);
          legacy.execute(_legacyAppPreferences);
          legacy.execute(_legacyInstalledDataPacks);
          legacy.execute(_legacyDataPackUpdateState);
          legacy.execute(_legacyReportReceiptsFromV2);
          legacy.execute(_legacyReportDrafts);

          _seedCoreFavoritesAndSettings(
            legacy,
            localeCode: 'ko',
            hasLineIdColumn: false,
          );
          legacy.execute(
            'INSERT INTO search_history (query, searched_at) VALUES (?, ?)',
            ['사당', _seededEpochSeconds + 60],
          );
          legacy.execute(
            'INSERT INTO report_receipts '
            '(receipt_id, report_id, public_receipt_code, status, created_at) '
            'VALUES (?, ?, ?, ?, ?)',
            [
              'receipt-v2',
              'report-v2',
              'PUB-2026-V2',
              'RECEIVED',
              _seededEpochSeconds,
            ],
          );
        },
      );

      final opener = UserDatabaseOpener(databaseDirectory: userDir);
      final userDatabase = await opener.open();
      addTearDown(userDatabase.close);
      final catalogDatabase = await _seededMemoryCatalog();

      expect(opener.lastRecovery, isNull);
      expect(await _userVersion(userDatabase), 5);

      await _expectCommonFavoritesAndSettings(
        userDatabase: userDatabase,
        catalogDatabase: catalogDatabase,
        expectedLocale: AppLocaleMode.korean,
        expectedStationEntries: const [
          ('station-sadang', ''),
          ('station-sangnoksu', ''),
        ],
      );

      final receipt = await userDatabase
          .customSelect(
            "SELECT public_receipt_code FROM report_receipts WHERE receipt_id = 'receipt-v2'",
          )
          .getSingle();
      expect(receipt.read<String?>('public_receipt_code'), 'PUB-2026-V2');

      final historyRepo = DriftSearchHistoryRepository(
        userDatabase: userDatabase,
        catalogDatabase: catalogDatabase,
      );
      expect(await historyRepo.listRecentEntries(region: '수도권'), isEmpty);
    });

    test(
      'v3 → v5 마이그레이션 후 즐겨찾기·최근검색(역/경로)·설정 전체가 실제 리포지토리로 무손실 유지된다',
      () async {
        final userDir = await _createLegacyUserDatabaseDir(
          prefix: 'easysubway-persist-v3-',
          userVersion: 3,
          build: (legacy) {
            _buildFullV3Fixture(legacy, localeCode: 'ja');
          },
        );

        final opener = UserDatabaseOpener(databaseDirectory: userDir);
        final userDatabase = await opener.open();
        addTearDown(userDatabase.close);
        final catalogDatabase = await _seededMemoryCatalog();

        expect(opener.lastRecovery, isNull);
        expect(await _userVersion(userDatabase), 5);

        await _expectCommonFavoritesAndSettings(
          userDatabase: userDatabase,
          catalogDatabase: catalogDatabase,
          expectedLocale: AppLocaleMode.japanese,
          expectedStationEntries: const [
            ('station-sadang', ''),
            ('station-sangnoksu', ''),
          ],
        );

        final historyRepo = DriftSearchHistoryRepository(
          userDatabase: userDatabase,
          catalogDatabase: catalogDatabase,
        );
        final recent = await historyRepo.listRecentEntries(region: '수도권');
        expect(recent, hasLength(2));
        final routeEntry = recent.whereType<RecentRouteSearchEntry>().single;
        expect(routeEntry.originStationId, 'station-sangnoksu');
        expect(routeEntry.originStationName, '상록수');
        expect(routeEntry.originStationNameEn, 'Sangnoksu');
        expect(routeEntry.destinationStationId, 'station-sadang');
        expect(routeEntry.destinationStationName, '사당');
        expect(routeEntry.destinationStationNameEn, 'Sadang');
        expect(routeEntry.region, '수도권');

        final stationEntry = recent
            .whereType<RecentStationSearchEntry>()
            .single;
        expect(stationEntry.query, '상록수');
        expect(stationEntry.region, '수도권');
        expect(stationEntry.lines, isEmpty);
      },
    );

    test('v4 → v5 마이그레이션 후 호선 단위 즐겨찾기·레거시 즐겨찾기·경유지 최근경로·설정이 유지된다', () async {
      final userDir = await _createLegacyUserDatabaseDir(
        prefix: 'easysubway-persist-v4-',
        userVersion: 4,
        build: (legacy) {
          legacy.execute(_legacyFavoriteStationsFromV4);
          legacy.execute(_legacyFavoriteFacilities);
          legacy.execute(_legacyFavoriteRoutes);
          legacy.execute(_legacySearchHistoryFromV3);
          legacy.execute(_legacyRouteSearchHistoryFromV3);
          legacy.execute(_legacyAppPreferences);
          legacy.execute(_legacyInstalledDataPacks);
          legacy.execute(_legacyDataPackUpdateState);
          legacy.execute(_legacyReportReceiptsFromV2);
          legacy.execute(_legacyReportDrafts);

          _seedCoreFavoritesAndSettings(
            legacy,
            localeCode: 'zh',
            hasLineIdColumn: true,
          );
          legacy.execute(
            'INSERT INTO search_history (query, region, searched_at) '
            'VALUES (?, ?, ?)',
            ['상록수', '수도권', _seededEpochSeconds + 60],
          );
          legacy.execute(
            'INSERT INTO route_search_history '
            '(origin_station_id, origin_station_name, waypoint_station_id, '
            'waypoint_station_name, destination_station_id, '
            'destination_station_name, region, searched_at) '
            'VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [
              'station-sangnoksu',
              '상록수',
              'station-sadang',
              '사당',
              'station-sadang',
              '사당',
              '수도권',
              _seededEpochSeconds + 120,
            ],
          );
        },
      );

      final opener = UserDatabaseOpener(databaseDirectory: userDir);
      final userDatabase = await opener.open();
      addTearDown(userDatabase.close);
      final catalogDatabase = await _seededMemoryCatalog();

      expect(opener.lastRecovery, isNull);
      expect(await _userVersion(userDatabase), 5);

      await _expectCommonFavoritesAndSettings(
        userDatabase: userDatabase,
        catalogDatabase: catalogDatabase,
        expectedLocale: AppLocaleMode.chineseSimplified,
        expectedStationEntries: const [
          ('station-sadang', 'seoul-2'),
          ('station-sangnoksu', ''),
        ],
      );

      final stationFavorites = await DriftFavoriteStationRepository(
        catalogDatabase: catalogDatabase,
        userDatabase: userDatabase,
      ).listFavoriteStations();
      final sadang = stationFavorites.singleWhere(
        (item) => item.stationId == 'station-sadang',
      );
      expect(sadang.lines.map((line) => line.id), ['seoul-2']);
      final sangnoksu = stationFavorites.singleWhere(
        (item) => item.stationId == 'station-sangnoksu',
      );
      expect(sangnoksu.lines.map((line) => line.id), ['seoul-4']);

      final historyRepo = DriftSearchHistoryRepository(
        userDatabase: userDatabase,
        catalogDatabase: catalogDatabase,
      );
      final recent = await historyRepo.listRecentEntries(region: '수도권');
      expect(recent, hasLength(2));
      final routeEntry = recent.whereType<RecentRouteSearchEntry>().single;
      expect(routeEntry.waypointStationId, 'station-sadang');
      expect(routeEntry.waypointStationName, '사당');
    });

    test('다운그레이드(v6 → v5)에서도 원본을 보관하고 즐겨찾기·최근검색·설정을 새 DB로 복구한다', () async {
      final userDir = await _createLegacyUserDatabaseDir(
        prefix: 'easysubway-persist-v6-downgrade-',
        userVersion: 6,
        build: (legacy) {
          legacy.execute('''
              CREATE TABLE favorite_stations (
                station_id TEXT NOT NULL,
                line_id TEXT NOT NULL DEFAULT '',
                added_at INTEGER NOT NULL,
                future_note TEXT,
                PRIMARY KEY (station_id, line_id)
              )
            ''');
          legacy.execute(_legacyFavoriteFacilities);
          legacy.execute(_legacyFavoriteRoutes);
          legacy.execute('''
              CREATE TABLE search_history (
                id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                query TEXT NOT NULL,
                region TEXT,
                station_id TEXT,
                line_id TEXT,
                line_name TEXT,
                line_color TEXT,
                station_code TEXT,
                searched_at INTEGER NOT NULL,
                future_flag INTEGER DEFAULT 0
              )
            ''');
          legacy.execute(_legacyRouteSearchHistoryFromV3);
          legacy.execute('''
              CREATE TABLE app_preferences (
                key TEXT NOT NULL PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at INTEGER NOT NULL,
                future_meta TEXT
              )
            ''');
          legacy.execute(_legacyInstalledDataPacks);
          legacy.execute(_legacyDataPackUpdateState);
          legacy.execute(_legacyReportReceiptsFromV2);
          legacy.execute(_legacyReportDrafts);

          _seedCoreFavoritesAndSettings(
            legacy,
            localeCode: 'en',
            hasLineIdColumn: true,
          );
          legacy.execute(
            'INSERT INTO search_history '
            '(query, region, station_id, line_id, line_name, line_color, station_code, searched_at) '
            'VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [
              '사당',
              '수도권',
              'station-sadang',
              'seoul-2',
              '수도권 2호선',
              '#00A84D',
              '226',
              _seededEpochSeconds + 60,
            ],
          );
          legacy.execute(
            'INSERT INTO route_search_history '
            '(origin_station_id, origin_station_name, destination_station_id, '
            'destination_station_name, region, searched_at) '
            'VALUES (?, ?, ?, ?, ?, ?)',
            [
              'station-sangnoksu',
              '상록수',
              'station-sadang',
              '사당',
              '수도권',
              _seededEpochSeconds + 120,
            ],
          );
        },
      );

      final opener = UserDatabaseOpener(databaseDirectory: userDir);
      final userDatabase = await opener.open();
      addTearDown(userDatabase.close);
      final catalogDatabase = await _seededMemoryCatalog();

      final recovery = opener.lastRecovery;
      expect(recovery, isNotNull);
      expect(recovery!.preservedFilePath, isNotNull);
      expect(File(recovery.preservedFilePath!).existsSync(), isTrue);
      expect(recovery.droppedTables, isEmpty);
      expect(recovery.salvageError, isNull);
      expect(
        recovery.salvagedTables,
        containsAll(<String>[
          'favorite_stations',
          'favorite_facilities',
          'favorite_routes',
          'app_preferences',
          'search_history',
          'route_search_history',
        ]),
      );

      await _expectCommonFavoritesAndSettings(
        userDatabase: userDatabase,
        catalogDatabase: catalogDatabase,
        expectedLocale: AppLocaleMode.english,
        expectedStationEntries: const [
          ('station-sadang', 'seoul-2'),
          ('station-sangnoksu', ''),
        ],
      );

      final historyRepo = DriftSearchHistoryRepository(
        userDatabase: userDatabase,
        catalogDatabase: catalogDatabase,
      );
      final recent = await historyRepo.listRecentEntries(region: '수도권');
      expect(recent, hasLength(2));
      final stationEntry = recent.whereType<RecentStationSearchEntry>().single;
      expect(stationEntry.query, '사당');
      expect(stationEntry.lines.single.id, 'seoul-2');
    });
  });

  group('데이터팩 교체·거부·오버라이드·재시작 전 구간 영속성', () {
    test(
      'v3→v5 마이그레이션 DB에서 데이터팩 다중 교체·프루닝·손상 거부·긴급 오버라이드·콜드 재시작 후에도 즐겨찾기·최근검색·설정이 유지된다',
      () async {
        final supportDir = await Directory.systemTemp.createTemp(
          'easysubway-datapack-persist-',
        );
        addTearDown(() => supportDir.delete(recursive: true));
        final userDir = Directory(p.join(supportDir.path, 'user'));
        final catalogDir = Directory(p.join(supportDir.path, 'catalog'));
        await userDir.create(recursive: true);
        await catalogDir.create(recursive: true);

        // 1) 구버전(v3) user.db를 디스크에 배치하고 흡수 예정 역 ID 즐겨찾기도 포함한다.
        final userDbFile = File(p.join(userDir.path, 'user.db'));
        final legacy = sqlite.sqlite3.open(userDbFile.path);
        _buildFullV3Fixture(legacy, localeCode: 'en');
        legacy.execute(
          'INSERT INTO favorite_stations (station_id, added_at) VALUES (?, ?)',
          ['station-absorbed-legacy', _seededEpochSeconds - 60],
        );
        legacy.execute('PRAGMA user_version = 3');
        legacy.close();

        // 2) 앱 시작 경로(UserDatabaseOpener)로 v3 → v5 마이그레이션.
        final opener = UserDatabaseOpener(databaseDirectory: userDir);
        var userDatabase = await opener.open();
        var userDbClosed = false;
        addTearDown(() async {
          if (!userDbClosed) {
            await userDatabase.close();
          }
        });
        expect(opener.lastRecovery, isNull);
        expect(await _userVersion(userDatabase), 5);

        final installer = DataPackInstaller(
          catalogDirectory: catalogDir,
          userDatabase: userDatabase,
        );
        final overrideRepo = EmergencyOverrideRepository(
          userDatabase: userDatabase,
        );
        final updateStateRepo = DataPackUpdateStateRepository(
          userDatabase: userDatabase,
          now: () => DateTime.utc(2026, 7, 10, 9),
        );

        // 3) 데이터팩 v1 설치 → CatalogDatabaseOpener → CatalogDatabaseHandle.
        final v1Pack = await _buildCatalogPackPayload(
          tempDir: supportDir,
          version: '1',
          facilityName: '1번 출구 엘리베이터 v1',
          sangnoksuNameEn: 'Sangnoksu-v1',
        );
        final v1Result = await installer.install(
          pack: v1Pack.entry,
          compressedBytes: v1Pack.compressedBytes,
        );
        expect(v1Result.status, DataPackInstallStatus.installed);

        final catalogOpener = CatalogDatabaseOpener(
          databaseDirectory: supportDir,
          assetBundle: _UnusedAssetBundle(),
          emergencyOverrideRepository: overrideRepo,
        );
        var catalogHandle = CatalogDatabaseHandle(
          await catalogOpener.open(),
          generation: catalogOpener.openedGeneration ?? 1,
          artifactIdentity: catalogOpener.openedArtifactIdentity,
        );
        var handleClosed = false;
        addTearDown(() async {
          if (!handleClosed) {
            await catalogHandle.close();
          }
        });

        var dependencies = AppDependencies.resolve(
          catalogDatabaseHandle: catalogHandle,
          userDatabase: userDatabase,
          userDatabaseDirectory: userDir,
          enablePushNotifications: true,
        );
        var depsClosed = false;
        addTearDown(() {
          if (!depsClosed) {
            dependencies.close();
          }
        });

        // 호선 단위 즐겨찾기 추가(레거시 즐겨찾기와 공존 확인).
        await dependencies.favoriteRepository!.saveFavoriteStation(
          'station-sadang',
          lineId: 'seoul-2',
        );

        // 4) 데이터팩 v2 설치 + 라이브 핫스왑 (시설 메타데이터 갱신 + 흡수 ID 별칭 추가).
        final v2Pack = await _buildCatalogPackPayload(
          tempDir: supportDir,
          version: '2',
          facilityName: '1번 출구 신형 엘리베이터 v2',
          sangnoksuNameEn: 'Sangnoksu-v2',
          extraStationAliases: const [
            ('station-sadang', 'station-absorbed-legacy'),
          ],
        );
        final v2Result = await installer.install(
          pack: v2Pack.entry,
          compressedBytes: v2Pack.compressedBytes,
        );
        expect(v2Result.status, DataPackInstallStatus.installed);
        await hotSwapCatalogDatabaseHandle(
          handle: catalogHandle,
          supportDirectory: supportDir,
          assetBundle: _UnusedAssetBundle(),
          emergencyOverrideRepository: overrideRepo,
          pointer: v2Result.pointer!,
        );

        await _expectPersistedStateAfterPackSwap(
          dependencies: dependencies,
          userDatabase: userDatabase,
          expectedFacilityName: '1번 출구 신형 엘리베이터 v2',
          expectedSangnoksuEn: 'Sangnoksu-v2',
          expectedInstalledPackVersion: '2',
        );
        // 흡수 ID는 v2 별칭 해석으로 대표 ID(station-sadang)에 통합 이관된다.
        final remainingAbsorbed = await userDatabase
            .customSelect(
              "SELECT COUNT(*) AS count FROM favorite_stations "
              "WHERE station_id = 'station-absorbed-legacy'",
            )
            .getSingle();
        expect(remainingAbsorbed.read<int>('count'), 0);

        // 5) 델타 복원 경로(installFromSqliteFile)로 데이터팩 v3 설치 (keepVersionCount=2로 v1 프루닝) + 라이브 핫스왑.
        final v3Pack = await _buildCatalogPackPayload(
          tempDir: supportDir,
          version: '3',
          facilityName: '1번 출구 최신 엘리베이터 v3',
          sangnoksuNameEn: 'Sangnoksu-v3',
        );
        final v3ReconstructedFile = File(
          p.join(supportDir.path, 'delta-reconstructed-v3.sqlite'),
        );
        await v3ReconstructedFile.writeAsBytes(
          gzip.decode(v3Pack.compressedBytes),
          flush: true,
        );
        final v3Result = await installer.installFromSqliteFile(
          pack: v3Pack.entry,
          sqliteFile: v3ReconstructedFile,
        );
        expect(v3Result.status, DataPackInstallStatus.installed);
        expect(v3ReconstructedFile.existsSync(), isFalse);
        expect(
          File(p.join(catalogDir.path, 'nationwide-v1.sqlite')).existsSync(),
          isFalse,
          reason: '구버전 v1 카탈로그 팩이 프루닝되어야 한다',
        );
        await hotSwapCatalogDatabaseHandle(
          handle: catalogHandle,
          supportDirectory: supportDir,
          assetBundle: _UnusedAssetBundle(),
          emergencyOverrideRepository: overrideRepo,
          pointer: v3Result.pointer!,
        );

        await _expectPersistedStateAfterPackSwap(
          dependencies: dependencies,
          userDatabase: userDatabase,
          expectedFacilityName: '1번 출구 최신 엘리베이터 v3',
          expectedSangnoksuEn: 'Sangnoksu-v3',
          expectedInstalledPackVersion: '3',
        );

        // 6) 손상·불일치·미지원 스키마 팩 설치 거부 및 update state 갱신이 사용자 데이터를 건드리지 않는다.
        const corruptGzip = <int>[1, 2, 3, 4, 5];
        final corruptResult = await installer.install(
          pack: _manifestEntry(
            version: '4',
            compressedSha256: sha256.convert(corruptGzip).toString(),
            sqliteSha256: 'b' * 64,
            sizeBytes: corruptGzip.length,
          ),
          compressedBytes: corruptGzip,
        );
        expect(corruptResult.status, DataPackInstallStatus.rejected);

        final futureSchemaPack = await _buildCatalogPackPayload(
          tempDir: supportDir,
          version: '5',
          facilityName: '미래 스키마',
          sangnoksuNameEn: 'Future',
          overrideUserVersion: catalogDatabaseSchemaVersion + 1,
        );
        final futureResult = await installer.install(
          pack: futureSchemaPack.entry,
          compressedBytes: futureSchemaPack.compressedBytes,
        );
        expect(futureResult.status, DataPackInstallStatus.rejected);
        expect(
          futureResult.reason,
          DataPackInstallRejectionReason.unsupportedCatalogUserVersion,
        );

        await updateStateRepo.saveManifestCache(
          etag: '"etag-v3"',
          checkedAt: DateTime.utc(2026, 7, 10, 9),
          ttl: const Duration(hours: 6),
          expiresAt: DateTime.utc(2026, 7, 20, 9),
        );
        await updateStateRepo.savePolicyState(
          DataPackUpdatePolicyState(
            lastCheckAt: DateTime.utc(2026, 7, 10, 9),
            backoffAttempts: 1,
            backoffUntil: DateTime.utc(2026, 7, 10, 10),
            lastFailureReason: 'rejected',
          ),
        );

        await _expectPersistedStateAfterPackSwap(
          dependencies: dependencies,
          userDatabase: userDatabase,
          expectedFacilityName: '1번 출구 최신 엘리베이터 v3',
          expectedSangnoksuEn: 'Sangnoksu-v3',
          expectedInstalledPackVersion: '3',
        );

        // 7) 긴급 오버라이드로 v2 롤백 후 해제 → v3 복귀 시에도 사용자 데이터 무손실.
        await overrideRepo.saveOverride(
          const EmergencyDataPackOverride(
            id: 'nationwide',
            version: '2',
            reason: '임시 롤백 검증',
          ),
        );
        await hotSwapCatalogDatabaseHandle(
          handle: catalogHandle,
          supportDirectory: supportDir,
          assetBundle: _UnusedAssetBundle(),
          emergencyOverrideRepository: overrideRepo,
          pointer: v2Result.pointer!,
        );
        await _expectPersistedStateAfterPackSwap(
          dependencies: dependencies,
          userDatabase: userDatabase,
          expectedFacilityName: '1번 출구 신형 엘리베이터 v2',
          expectedSangnoksuEn: 'Sangnoksu-v2',
          expectedInstalledPackVersion: '3',
        );

        await overrideRepo.clearOverride();
        await hotSwapCatalogDatabaseHandle(
          handle: catalogHandle,
          supportDirectory: supportDir,
          assetBundle: _UnusedAssetBundle(),
          emergencyOverrideRepository: overrideRepo,
          pointer: v3Result.pointer!,
        );

        // 8) 콜드 재시작: 핸들·DB 전부 닫고 디스크에서 다시 열어도 동일 상태 유지.
        dependencies.close();
        depsClosed = true;
        await catalogHandle.close();
        handleClosed = true;
        await userDatabase.close();
        userDbClosed = true;

        final reopenedUserOpener = UserDatabaseOpener(
          databaseDirectory: userDir,
        );
        userDatabase = await reopenedUserOpener.open();
        userDbClosed = false;
        expect(reopenedUserOpener.lastRecovery, isNull);

        final reopenedOverrideRepo = EmergencyOverrideRepository(
          userDatabase: userDatabase,
        );
        final reopenedCatalogOpener = CatalogDatabaseOpener(
          databaseDirectory: supportDir,
          assetBundle: _UnusedAssetBundle(),
          emergencyOverrideRepository: reopenedOverrideRepo,
        );
        catalogHandle = CatalogDatabaseHandle(
          await reopenedCatalogOpener.open(),
          generation: reopenedCatalogOpener.openedGeneration ?? 0,
          artifactIdentity: reopenedCatalogOpener.openedArtifactIdentity,
        );
        handleClosed = false;
        dependencies = AppDependencies.resolve(
          catalogDatabaseHandle: catalogHandle,
          userDatabase: userDatabase,
          userDatabaseDirectory: userDir,
          enablePushNotifications: true,
        );
        depsClosed = false;

        await _expectPersistedStateAfterPackSwap(
          dependencies: dependencies,
          userDatabase: userDatabase,
          expectedFacilityName: '1번 출구 최신 엘리베이터 v3',
          expectedSangnoksuEn: 'Sangnoksu-v3',
          expectedInstalledPackVersion: '3',
        );
      },
    );

    test('교체된 데이터팩에서 일시적으로 역·시설이 누락돼도 user.db 행을 삭제하지 않고 롤백 시 복원된다', () async {
      final supportDir = await Directory.systemTemp.createTemp(
        'easysubway-datapack-missing-rollback-',
      );
      addTearDown(() => supportDir.delete(recursive: true));
      final userDir = Directory(p.join(supportDir.path, 'user'));
      final catalogDir = Directory(p.join(supportDir.path, 'catalog'));
      await userDir.create(recursive: true);
      await catalogDir.create(recursive: true);

      final userDatabase = await UserDatabaseOpener(
        databaseDirectory: userDir,
      ).open();
      addTearDown(userDatabase.close);
      final installer = DataPackInstaller(
        catalogDirectory: catalogDir,
        userDatabase: userDatabase,
      );
      final overrideRepo = EmergencyOverrideRepository(
        userDatabase: userDatabase,
      );

      final packV1 = await _buildCatalogPackPayload(
        tempDir: supportDir,
        version: '1',
        facilityName: '1번 출구 엘리베이터 v1',
        sangnoksuNameEn: 'Sangnoksu',
      );
      final r1 = await installer.install(
        pack: packV1.entry,
        compressedBytes: packV1.compressedBytes,
      );
      expect(r1.status, DataPackInstallStatus.installed);

      final handle = CatalogDatabaseHandle(
        await CatalogDatabaseOpener(
          databaseDirectory: supportDir,
          assetBundle: _UnusedAssetBundle(),
          emergencyOverrideRepository: overrideRepo,
        ).open(),
        generation: 1,
      );
      addTearDown(handle.close);

      final stationRepo = DriftFavoriteStationRepository(
        catalogDatabaseHandle: handle,
        userDatabase: userDatabase,
      );
      final facilityRepo = DriftFavoriteFacilityRepository(
        catalogDatabaseHandle: handle,
        userDatabase: userDatabase,
      );
      await stationRepo.saveFavoriteStation('station-sangnoksu');
      await facilityRepo.saveFavoriteFacility('facility-sangnoksu-elevator-1');

      // v2: 상록수역 및 해당 엘리베이터가 일시적으로 누락/미설치 처리된 데이터팩.
      final packV2 = await _buildCatalogPackPayload(
        tempDir: supportDir,
        version: '2',
        facilityName: '1번 출구 엘리베이터 v2',
        sangnoksuNameEn: 'Sangnoksu',
        omitSangnoksuAndFacility: true,
      );
      final r2 = await installer.install(
        pack: packV2.entry,
        compressedBytes: packV2.compressedBytes,
      );
      expect(r2.status, DataPackInstallStatus.installed);
      await hotSwapCatalogDatabaseHandle(
        handle: handle,
        supportDirectory: supportDir,
        assetBundle: _UnusedAssetBundle(),
        emergencyOverrideRepository: overrideRepo,
        pointer: r2.pointer!,
      );

      // 조회 목록에서는 숨기되 user.db 원본 행은 지우지 않는다.
      expect(await stationRepo.listFavoriteStations(), isEmpty);
      expect(await facilityRepo.listFavoriteFacilities(), isEmpty);
      final rawStationCount = await userDatabase
          .customSelect('SELECT COUNT(*) AS count FROM favorite_stations')
          .getSingle();
      final rawFacilityCount = await userDatabase
          .customSelect('SELECT COUNT(*) AS count FROM favorite_facilities')
          .getSingle();
      expect(rawStationCount.read<int>('count'), 1);
      expect(rawFacilityCount.read<int>('count'), 1);

      // v1로 긴급 롤백하면 즐겨찾기 역·시설이 손실 없이 그대로 되살아난다.
      await overrideRepo.saveOverride(
        const EmergencyDataPackOverride(
          id: 'nationwide',
          version: '1',
          reason: '누락 복구 롤백',
        ),
      );
      await hotSwapCatalogDatabaseHandle(
        handle: handle,
        supportDirectory: supportDir,
        assetBundle: _UnusedAssetBundle(),
        emergencyOverrideRepository: overrideRepo,
        pointer: r1.pointer!,
      );

      final restoredStations = await stationRepo.listFavoriteStations();
      final restoredFacilities = await facilityRepo.listFavoriteFacilities();
      expect(restoredStations.single.stationId, 'station-sangnoksu');
      expect(
        restoredFacilities.single.facilityId,
        'facility-sangnoksu-elevator-1',
      );
    });

    test(
      'AppBootstrap이 손상된 current.json과 번들 팩을 내장 자산으로 재복구해도 v3→v5 사용자 DB가 보존된다',
      () async {
        final supportDir = await Directory.systemTemp.createTemp(
          'easysubway-bootstrap-bundled-persist-',
        );
        addTearDown(() => supportDir.delete(recursive: true));
        final userDir = Directory(p.join(supportDir.path, 'user'));
        final catalogDir = Directory(p.join(supportDir.path, 'catalog'));
        final datapacksDir = Directory(p.join(supportDir.path, 'datapacks'));
        await userDir.create(recursive: true);
        await catalogDir.create(recursive: true);
        await datapacksDir.create(recursive: true);

        final legacy = sqlite.sqlite3.open(p.join(userDir.path, 'user.db'));
        _buildFullV3Fixture(legacy, localeCode: 'en');
        legacy.execute('PRAGMA user_version = 3');
        legacy.close();

        // 손상된 current.json 및 손상된 번들 nationwide.sqlite 배치
        await File(
          p.join(catalogDir.path, 'current.json'),
        ).writeAsString('{"broken":true');
        await File(
          p.join(datapacksDir.path, 'nationwide.sqlite'),
        ).writeAsString('corrupt bundled sqlite');

        final bootstrap = await AppBootstrap.initialize(
          databaseDirectory: supportDir,
          assetBundle: rootBundle,
          dataPackUpdateRunner:
              ({
                required supportDirectory,
                required userDatabase,
                required trigger,
              }) async {},
          enablePushNotifications: true,
        );
        addTearDown(bootstrap.close);

        expect(bootstrap.isUsingBundledDataPack, isTrue);
        expect(bootstrap.initialLocaleMode, AppLocaleMode.english);
        expect(await _userVersion(bootstrap.userDatabase), 5);

        final stations = await bootstrap.dependencies.favoriteRepository!
            .listFavoriteStations();
        expect(
          stations.map((item) => (item.stationId, item.lineId)).toList(),
          const [('station-sadang', ''), ('station-sangnoksu', '')],
        );

        final routes = await bootstrap.dependencies.favoriteRouteRepository!
            .listFavoriteRoutes();
        expect(routes.single.favoriteRouteId, _savedRouteId);
        expect(routes.single.originStationName, '상록수');
        expect(routes.single.destinationStationName, '사당');

        final rawFacilityRows = await bootstrap.userDatabase
            .select(bootstrap.userDatabase.favoriteFacilities)
            .get();
        expect(
          rawFacilityRows.single.facilityId,
          'facility-sangnoksu-elevator-1',
        );

        final recent = await bootstrap.dependencies.searchHistoryRepository!
            .listRecentEntries(region: '수도권');
        expect(recent, hasLength(2));

        final notificationSettings = await bootstrap
            .dependencies
            .notificationRepository!
            .getNotificationSettings();
        expect(notificationSettings.favoriteStationFacilityAlerts, isTrue);
        expect(notificationSettings.favoriteRouteFacilityAlerts, isTrue);
        expect(
          await bootstrap.dependencies.networkMapViewportRepository!
              .loadSelectedRegion(),
          '부산',
        );
        expect(
          await bootstrap.dependencies.networkMapViewportRepository!
              .loadViewport('수도권'),
          _seededViewport,
        );
      },
    );

    test(
      '데이터팩 교체 후 호선 단위 흡수 ID 병합·모호 별칭 보존·경로 역명 별칭 해석·v5 최근검색 호선·접수증/초안/공지캐시가 유지된다',
      () async {
        final supportDir = await Directory.systemTemp.createTemp(
          'easysubway-datapack-edge-persist-',
        );
        addTearDown(() => supportDir.delete(recursive: true));
        final userDir = Directory(p.join(supportDir.path, 'user'));
        final catalogDir = Directory(p.join(supportDir.path, 'catalog'));
        await userDir.create(recursive: true);
        await catalogDir.create(recursive: true);

        // v4 DB에 호선 단위 흡수 ID(더 최신 added_at), 모호 별칭, 흡수 ID 경로 즐겨찾기, 접수증/초안/공지 캐시를 심는다.
        final userDbFile = File(p.join(userDir.path, 'user.db'));
        final legacy = sqlite.sqlite3.open(userDbFile.path);
        legacy.execute(_legacyFavoriteStationsFromV4);
        legacy.execute(_legacyFavoriteFacilities);
        legacy.execute(_legacyFavoriteRoutes);
        legacy.execute(_legacySearchHistoryFromV3);
        legacy.execute(_legacyRouteSearchHistoryFromV3);
        legacy.execute(_legacyAppPreferences);
        legacy.execute(_legacyInstalledDataPacks);
        legacy.execute(_legacyDataPackUpdateState);
        legacy.execute(_legacyReportReceiptsFromV2);
        legacy.execute(_legacyReportDrafts);

        legacy.execute(
          'INSERT INTO favorite_stations (station_id, line_id, added_at) '
          'VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?)',
          [
            'station-sadang',
            'seoul-2',
            _seededEpochSeconds + 100,
            'station-absorbed-line',
            'seoul-2',
            _seededEpochSeconds + 500,
            'station-ambiguous',
            '',
            _seededEpochSeconds + 200,
          ],
        );
        legacy.execute(
          'INSERT INTO favorite_routes '
          '(route_id, origin_station_id, destination_station_id, mobility_profile, added_at) '
          'VALUES (?, ?, ?, ?, ?), (?, ?, ?, ?, ?)',
          [
            'saved:station-absorbed-line:station-sangnoksu:SENIOR',
            'station-absorbed-line',
            'station-sangnoksu',
            'SENIOR',
            _seededEpochSeconds + 300,
            'saved:station-ambiguous:station-sangnoksu:STANDARD',
            'station-ambiguous',
            'station-sangnoksu',
            'STANDARD',
            _seededEpochSeconds + 250,
          ],
        );
        legacy.execute(
          'INSERT INTO app_preferences (key, value, updated_at) VALUES (?, ?, ?)',
          [
            'service_notice_cache',
            jsonEncode({
              'etag': '"notice-etag-1"',
              'fetchedAtEpochMs': 1750320000000,
              'notices': const <Object?>[],
            }),
            _seededEpochSeconds,
          ],
        );
        legacy.execute(
          'INSERT INTO app_preferences (key, value, updated_at) VALUES (?, ?, ?)',
          ['custom_future_pref', 'preserve-me', _seededEpochSeconds],
        );
        legacy.execute(
          'INSERT INTO report_receipts '
          '(receipt_id, report_id, public_receipt_code, status, created_at) '
          'VALUES (?, ?, ?, ?, ?)',
          [
            'receipt-edge',
            'report-edge',
            'PUB-EDGE',
            'RECEIVED',
            _seededEpochSeconds,
          ],
        );
        legacy.execute(
          'INSERT INTO report_drafts (draft_id, station_id, payload_json, updated_at) '
          'VALUES (?, ?, ?, ?)',
          [
            'draft-edge',
            'station-sadang',
            '{"note":"edge"}',
            _seededEpochSeconds,
          ],
        );
        legacy.execute('PRAGMA user_version = 4');
        legacy.close();

        var userDatabase = await UserDatabaseOpener(
          databaseDirectory: userDir,
        ).open();
        var userDbClosed = false;
        addTearDown(() async {
          if (!userDbClosed) {
            await userDatabase.close();
          }
        });
        expect(await _userVersion(userDatabase), 5);

        // v5 마이그레이션 후 호선 정보가 담긴 최근 역/경로 검색을 저장한다.
        final historyRepo = DriftSearchHistoryRepository(
          userDatabase: userDatabase,
        );
        await historyRepo.recordSearch(
          '사당',
          region: '수도권',
          stationId: 'station-sadang',
          line: const StationSearchLine(
            id: 'seoul-2',
            name: '수도권 2호선',
            color: '#00A84D',
            stationCode: '226',
          ),
        );
        await historyRepo.recordRouteSearch(
          RecentRouteSearchEntry(
            originStationId: 'station-sadang',
            originStationName: '사당',
            originLines: const [
              StationSearchLine(
                id: 'seoul-2',
                name: '수도권 2호선',
                color: '#00A84D',
                stationCode: '226',
              ),
            ],
            destinationStationId: 'station-sangnoksu',
            destinationStationName: '상록수',
            destinationLines: const [
              StationSearchLine(
                id: 'seoul-4',
                name: '수도권 4호선',
                color: '#00A5DE',
                stationCode: '449',
              ),
            ],
            region: '수도권',
            searchedAt: DateTime.utc(2026, 7, 15, 9),
          ),
        );

        final installer = DataPackInstaller(
          catalogDirectory: catalogDir,
          userDatabase: userDatabase,
        );
        final overrideRepo = EmergencyOverrideRepository(
          userDatabase: userDatabase,
        );
        final pack = await _buildCatalogPackPayload(
          tempDir: supportDir,
          version: '2',
          facilityName: '1번 출구 엘리베이터 v2',
          sangnoksuNameEn: 'Sangnoksu-v2',
          extraStationAliases: const [
            ('station-sadang', 'station-absorbed-line'),
            ('station-sadang', 'station-ambiguous'),
            ('station-sangnoksu', 'station-ambiguous'),
          ],
        );
        final installResult = await installer.install(
          pack: pack.entry,
          compressedBytes: pack.compressedBytes,
        );
        expect(installResult.status, DataPackInstallStatus.installed);

        final catalogOpener = CatalogDatabaseOpener(
          databaseDirectory: supportDir,
          assetBundle: _UnusedAssetBundle(),
          emergencyOverrideRepository: overrideRepo,
        );
        var catalogHandle = CatalogDatabaseHandle(
          await catalogOpener.open(),
          generation: catalogOpener.openedGeneration ?? 1,
          artifactIdentity: catalogOpener.openedArtifactIdentity,
        );
        var handleClosed = false;
        addTearDown(() async {
          if (!handleClosed) {
            await catalogHandle.close();
          }
        });

        final stationRepo = DriftFavoriteStationRepository(
          catalogDatabaseHandle: catalogHandle,
          userDatabase: userDatabase,
        );
        final stations = await stationRepo.listFavoriteStations();
        expect(
          stations.map((item) => (item.stationId, item.lineId)).toList(),
          const [('station-sadang', 'seoul-2')],
        );

        // 흡수 ID는 대표 ID의 seoul-2 행으로 병합되고 더 최신 added_at(+500)이 유지된다.
        final sadangRow = await userDatabase
            .customSelect(
              "SELECT CAST(added_at AS INTEGER) AS added_at_value "
              "FROM favorite_stations "
              "WHERE station_id = 'station-sadang' AND line_id = 'seoul-2'",
            )
            .getSingle();
        expect(
          sadangRow.read<int>('added_at_value'),
          _seededEpochSeconds + 500,
        );
        final absorbedRowCount = await userDatabase
            .customSelect(
              "SELECT COUNT(*) AS count FROM favorite_stations "
              "WHERE station_id = 'station-absorbed-line'",
            )
            .getSingle();
        expect(absorbedRowCount.read<int>('count'), 0);

        // 모호 별칭은 임의 이관되지 않고 DB 원본 행이 그대로 남는다.
        final ambiguousRowCount = await userDatabase
            .customSelect(
              "SELECT COUNT(*) AS count FROM favorite_stations "
              "WHERE station_id = 'station-ambiguous'",
            )
            .getSingle();
        expect(ambiguousRowCount.read<int>('count'), 1);

        // 즐겨찾기 경로: 유일 별칭은 원본 ID를 보존하며 표시 역명을 복원하고, 모호 별칭은 raw ID로 남는다.
        final routeRepo = DriftFavoriteRouteRepository(
          catalogDatabaseHandle: catalogHandle,
          userDatabase: userDatabase,
        );
        final routes = await routeRepo.listFavoriteRoutes();
        final resolvedRoute = routes.singleWhere(
          (item) => item.originStationId == 'station-absorbed-line',
        );
        expect(resolvedRoute.originStationName, '사당');
        expect(resolvedRoute.originStationNameEn, 'Sadang');
        expect(resolvedRoute.destinationStationName, '상록수');
        final ambiguousRoute = routes.singleWhere(
          (item) => item.originStationId == 'station-ambiguous',
        );
        expect(ambiguousRoute.originStationName, 'station-ambiguous');

        // 콜드 재시작 후 v5 최근검색 호선 메타데이터·접수증·초안·공지 캐시·미지 설정 키가 유지된다.
        await catalogHandle.close();
        handleClosed = true;
        await userDatabase.close();
        userDbClosed = true;

        userDatabase = await UserDatabaseOpener(
          databaseDirectory: userDir,
        ).open();
        userDbClosed = false;
        final reopenedCatalogOpener = CatalogDatabaseOpener(
          databaseDirectory: supportDir,
          assetBundle: _UnusedAssetBundle(),
          emergencyOverrideRepository: EmergencyOverrideRepository(
            userDatabase: userDatabase,
          ),
        );
        catalogHandle = CatalogDatabaseHandle(
          await reopenedCatalogOpener.open(),
          generation: reopenedCatalogOpener.openedGeneration ?? 1,
          artifactIdentity: reopenedCatalogOpener.openedArtifactIdentity,
        );
        handleClosed = false;

        final recent = await DriftSearchHistoryRepository(
          userDatabase: userDatabase,
          catalogDatabaseHandle: catalogHandle,
        ).listRecentEntries(region: '수도권');
        final stationHistory = recent
            .whereType<RecentStationSearchEntry>()
            .single;
        expect(stationHistory.lines.single.id, 'seoul-2');
        expect(stationHistory.lines.single.stationCode, '226');
        final routeHistory = recent.whereType<RecentRouteSearchEntry>().single;
        expect(routeHistory.originLines.single.id, 'seoul-2');
        expect(routeHistory.destinationLines.single.id, 'seoul-4');
        expect(routeHistory.destinationStationNameEn, 'Sangnoksu-v2');

        final customPref = await userDatabase
            .customSelect(
              "SELECT value FROM app_preferences WHERE key = 'custom_future_pref'",
            )
            .getSingle();
        expect(customPref.read<String>('value'), 'preserve-me');
        final noticePref = await userDatabase
            .customSelect(
              "SELECT value FROM app_preferences WHERE key = 'service_notice_cache'",
            )
            .getSingle();
        expect(noticePref.read<String>('value'), contains('notice-etag-1'));
        final receipt = await userDatabase
            .customSelect(
              "SELECT public_receipt_code FROM report_receipts WHERE receipt_id = 'receipt-edge'",
            )
            .getSingle();
        expect(receipt.read<String?>('public_receipt_code'), 'PUB-EDGE');
        final draft = await userDatabase
            .customSelect(
              "SELECT payload_json FROM report_drafts WHERE draft_id = 'draft-edge'",
            )
            .getSingle();
        expect(draft.read<String>('payload_json'), '{"note":"edge"}');
      },
    );
  });
}

Future<Directory> _createLegacyUserDatabaseDir({
  required String prefix,
  required int userVersion,
  required void Function(sqlite.Database legacy) build,
}) async {
  final dir = await Directory.systemTemp.createTemp(prefix);
  addTearDown(() => dir.delete(recursive: true));
  final file = File(p.join(dir.path, 'user.db'));
  final legacy = sqlite.sqlite3.open(file.path);
  try {
    build(legacy);
    legacy.execute('PRAGMA user_version = $userVersion');
  } finally {
    legacy.close();
  }
  return dir;
}

void _buildFullV3Fixture(sqlite.Database legacy, {required String localeCode}) {
  legacy.execute(_legacyFavoriteStationsBeforeV4);
  legacy.execute(_legacyFavoriteFacilities);
  legacy.execute(_legacyFavoriteRoutes);
  legacy.execute(_legacySearchHistoryFromV3);
  legacy.execute(_legacyRouteSearchHistoryFromV3);
  legacy.execute(_legacyAppPreferences);
  legacy.execute(_legacyInstalledDataPacks);
  legacy.execute(_legacyDataPackUpdateState);
  legacy.execute(_legacyReportReceiptsFromV2);
  legacy.execute(_legacyReportDrafts);

  _seedCoreFavoritesAndSettings(
    legacy,
    localeCode: localeCode,
    hasLineIdColumn: false,
  );
  legacy.execute(
    'INSERT INTO search_history (query, region, searched_at) VALUES (?, ?, ?)',
    ['상록수', '수도권', _seededEpochSeconds + 60],
  );
  legacy.execute(
    'INSERT INTO route_search_history '
    '(origin_station_id, origin_station_name, destination_station_id, '
    'destination_station_name, region, searched_at) '
    'VALUES (?, ?, ?, ?, ?, ?)',
    [
      'station-sangnoksu',
      '상록수',
      'station-sadang',
      '사당',
      '수도권',
      _seededEpochSeconds + 120,
    ],
  );
  legacy.execute(
    'INSERT INTO installed_data_packs (pack_id, version, sha256, installed_at) '
    'VALUES (?, ?, ?, ?)',
    ['nationwide', '0', '0' * 64, _seededEpochSeconds],
  );
  legacy.execute(
    'INSERT INTO data_pack_update_state (key, value, updated_at) '
    'VALUES (?, ?, ?)',
    [
      'datapack_rollout_salt',
      '0123456789abcdef0123456789abcdef',
      _seededEpochSeconds,
    ],
  );
  legacy.execute(
    'INSERT INTO report_receipts '
    '(receipt_id, report_id, public_receipt_code, status, created_at) '
    'VALUES (?, ?, ?, ?, ?)',
    ['receipt-v3', 'report-v3', 'PUB-V3', 'RECEIVED', _seededEpochSeconds],
  );
  legacy.execute(
    'INSERT INTO report_drafts (draft_id, station_id, payload_json, updated_at) '
    'VALUES (?, ?, ?, ?)',
    ['draft-v3', 'station-sangnoksu', '{"note":"v3"}', _seededEpochSeconds],
  );
}

void _seedCoreFavoritesAndSettings(
  sqlite.Database legacy, {
  required String localeCode,
  required bool hasLineIdColumn,
}) {
  if (hasLineIdColumn) {
    legacy.execute(
      'INSERT INTO favorite_stations (station_id, line_id, added_at) '
      'VALUES (?, ?, ?), (?, ?, ?)',
      [
        'station-sangnoksu',
        '',
        _seededEpochSeconds,
        'station-sadang',
        'seoul-2',
        _seededEpochSeconds + 30,
      ],
    );
  } else {
    legacy.execute(
      'INSERT INTO favorite_stations (station_id, added_at) '
      'VALUES (?, ?), (?, ?)',
      [
        'station-sangnoksu',
        _seededEpochSeconds,
        'station-sadang',
        _seededEpochSeconds + 30,
      ],
    );
  }
  legacy.execute(
    'INSERT INTO favorite_facilities (facility_id, station_id, added_at) '
    'VALUES (?, ?, ?)',
    [
      'facility-sangnoksu-elevator-1',
      'station-sangnoksu',
      _seededEpochSeconds + 10,
    ],
  );
  legacy.execute(
    'INSERT INTO favorite_routes '
    '(route_id, origin_station_id, destination_station_id, mobility_profile, added_at) '
    'VALUES (?, ?, ?, ?, ?)',
    [
      _savedRouteId,
      'station-sangnoksu',
      'station-sadang',
      'WHEELCHAIR',
      _seededEpochSeconds + 20,
    ],
  );

  final preferences = <String, String>{
    'notification_settings': jsonEncode({
      'userId': 'local-user',
      'favoriteStationFacilityAlerts': true,
      'favoriteRouteFacilityAlerts': true,
      'reportStatusAlerts': false,
      'dataQualityAlerts': true,
      'updatedAt': '2026-06-19T09:00:00.000Z',
    }),
    appLocalePreferenceKey: localeCode,
    'network_map_selected_region': '부산',
    'network_map_viewport:수도권': jsonEncode({
      'left': _seededViewport.left,
      'top': _seededViewport.top,
      'right': _seededViewport.right,
      'bottom': _seededViewport.bottom,
    }),
    'get_off_alarm_active': jsonEncode(_seededAlarmSubscription.toJson()),
  };
  for (final entry in preferences.entries) {
    legacy.execute(
      'INSERT INTO app_preferences (key, value, updated_at) VALUES (?, ?, ?)',
      [entry.key, entry.value, _seededEpochSeconds],
    );
  }
}

Future<CatalogDatabase> _seededMemoryCatalog() async {
  final catalog = CatalogDatabase.memory();
  addTearDown(catalog.close);
  await catalog.seedBaselineIfEmpty();
  return catalog;
}

Future<int> _userVersion(user_db.UserDatabase database) async {
  final row = await database.customSelect('PRAGMA user_version').getSingle();
  return row.read<int>('user_version');
}

Future<void> _expectCommonFavoritesAndSettings({
  required user_db.UserDatabase userDatabase,
  required CatalogDatabase catalogDatabase,
  required AppLocaleMode expectedLocale,
  required List<(String stationId, String lineId)> expectedStationEntries,
}) async {
  final stationFavorites = await DriftFavoriteStationRepository(
    catalogDatabase: catalogDatabase,
    userDatabase: userDatabase,
  ).listFavoriteStations();
  expect(
    stationFavorites.map((item) => (item.stationId, item.lineId)).toList(),
    expectedStationEntries,
  );

  final facilityFavorites = await DriftFavoriteFacilityRepository(
    catalogDatabase: catalogDatabase,
    userDatabase: userDatabase,
  ).listFavoriteFacilities();
  expect(facilityFavorites, hasLength(1));
  expect(facilityFavorites.single.facilityId, 'facility-sangnoksu-elevator-1');
  expect(facilityFavorites.single.stationNameKo, '상록수');

  final routeFavorites = await DriftFavoriteRouteRepository(
    catalogDatabase: catalogDatabase,
    userDatabase: userDatabase,
  ).listFavoriteRoutes();
  expect(routeFavorites, hasLength(1));
  expect(routeFavorites.single.favoriteRouteId, _savedRouteId);
  expect(routeFavorites.single.originStationName, '상록수');
  expect(routeFavorites.single.destinationStationName, '사당');
  expect(routeFavorites.single.mobilityType, 'WHEELCHAIR');

  final notificationSettings = await DriftNotificationSettingsRepository(
    userDatabase: userDatabase,
  ).getNotificationSettings();
  expect(notificationSettings.favoriteStationFacilityAlerts, isTrue);
  expect(notificationSettings.favoriteRouteFacilityAlerts, isTrue);
  expect(notificationSettings.reportStatusAlerts, isFalse);
  expect(notificationSettings.dataQualityAlerts, isTrue);

  final localeMode = await DriftAppLocalePreferenceStore(
    userDatabase: userDatabase,
  ).readMode();
  expect(localeMode, expectedLocale);

  final viewportRepo = DriftNetworkMapViewportRepository(
    userDatabase: userDatabase,
  );
  expect(await viewportRepo.loadSelectedRegion(), '부산');
  expect(await viewportRepo.loadViewport('수도권'), _seededViewport);

  final activeAlarm = await DriftGetOffAlarmStateRepository(
    userDatabase: userDatabase,
  ).loadActive();
  expect(activeAlarm, isNotNull);
  expect(activeAlarm!.routeId, _seededAlarmSubscription.routeId);
  expect(activeAlarm.destination.stationId, 'station-sadang');
  expect(activeAlarm.transfers.single.stationId, 'station-sangnoksu');
}

Future<void> _expectPersistedStateAfterPackSwap({
  required AppDependencies dependencies,
  required user_db.UserDatabase userDatabase,
  required String expectedFacilityName,
  required String expectedSangnoksuEn,
  required String expectedInstalledPackVersion,
}) async {
  // 즐겨찾기(역·시설·경로)
  final stations = await dependencies.favoriteRepository!
      .listFavoriteStations();
  expect(stations.map((item) => (item.stationId, item.lineId)).toSet(), const {
    ('station-sadang', 'seoul-2'),
    ('station-sangnoksu', ''),
  });
  final sangnoksu = stations.singleWhere(
    (item) => item.stationId == 'station-sangnoksu',
  );
  expect(sangnoksu.nameEn, expectedSangnoksuEn);

  final facilities = await dependencies.favoriteFacilityRepository!
      .listFavoriteFacilities();
  expect(facilities, hasLength(1));
  expect(facilities.single.facilityId, 'facility-sangnoksu-elevator-1');
  expect(facilities.single.name, expectedFacilityName);

  final routes = await dependencies.favoriteRouteRepository!
      .listFavoriteRoutes();
  expect(routes, hasLength(1));
  expect(routes.single.favoriteRouteId, _savedRouteId);
  expect(routes.single.originStationNameEn, expectedSangnoksuEn);

  // 최근검색(역·경로)
  final recent = await dependencies.searchHistoryRepository!.listRecentEntries(
    region: '수도권',
  );
  expect(recent, hasLength(2));
  expect(recent.whereType<RecentStationSearchEntry>().single.query, '상록수');
  final recentRoute = recent.whereType<RecentRouteSearchEntry>().single;
  expect(recentRoute.originStationId, 'station-sangnoksu');
  expect(recentRoute.originStationNameEn, expectedSangnoksuEn);
  expect(recentRoute.destinationStationId, 'station-sadang');

  // 설정(알림·언어·노선도 지역/뷰포트·하차 알림)
  final notificationSettings = await dependencies.notificationRepository!
      .getNotificationSettings();
  expect(notificationSettings.favoriteStationFacilityAlerts, isTrue);
  expect(notificationSettings.favoriteRouteFacilityAlerts, isTrue);
  expect(notificationSettings.dataQualityAlerts, isTrue);

  final localeMode = await DriftAppLocalePreferenceStore(
    userDatabase: userDatabase,
  ).readMode();
  expect(localeMode, AppLocaleMode.english);

  expect(
    await dependencies.networkMapViewportRepository!.loadSelectedRegion(),
    '부산',
  );
  expect(
    await dependencies.networkMapViewportRepository!.loadViewport('수도권'),
    _seededViewport,
  );

  final activeAlarm = await DriftGetOffAlarmStateRepository(
    userDatabase: userDatabase,
  ).loadActive();
  expect(activeAlarm?.routeId, _seededAlarmSubscription.routeId);

  // 데이터팩 설치 감사 테이블만 최신 버전으로 갱신된다.
  final installed = await userDatabase
      .customSelect(
        "SELECT version FROM installed_data_packs WHERE pack_id = 'nationwide'",
      )
      .getSingle();
  expect(installed.read<String>('version'), expectedInstalledPackVersion);
}

Future<({DataPackManifestEntry entry, List<int> compressedBytes})>
_buildCatalogPackPayload({
  required Directory tempDir,
  required String version,
  required String facilityName,
  required String sangnoksuNameEn,
  List<(String stationId, String alias)> extraStationAliases = const [],
  bool omitSangnoksuAndFacility = false,
  int? overrideUserVersion,
}) async {
  final file = File(p.join(tempDir.path, 'build-nationwide-v$version.sqlite'));
  if (file.existsSync()) {
    await file.delete();
  }
  final db = CatalogDatabase.file(file);
  await db.seedBaselineIfEmpty();
  await db.customStatement('UPDATE stations SET name_en = ? WHERE id = ?', [
    sangnoksuNameEn,
    'station-sangnoksu',
  ]);
  await db.customStatement('UPDATE facilities SET name = ? WHERE id = ?', [
    facilityName,
    'facility-sangnoksu-elevator-1',
  ]);
  for (final (stationId, alias) in extraStationAliases) {
    await db.customStatement(
      'INSERT INTO station_aliases (station_id, alias, normalized_alias) '
      'VALUES (?, ?, ?)',
      [stationId, alias, alias.toLowerCase()],
    );
  }
  await db.close();

  if (omitSangnoksuAndFacility || overrideUserVersion != null) {
    final raw = sqlite.sqlite3.open(file.path);
    try {
      if (omitSangnoksuAndFacility) {
        raw.execute(
          "UPDATE facilities SET installation_status = 'NOT_INSTALLED' "
          "WHERE id = 'facility-sangnoksu-elevator-1'",
        );
        raw.execute(
          "DELETE FROM station_lines WHERE station_id = 'station-sangnoksu'",
        );
        raw.execute(
          "DELETE FROM station_aliases WHERE station_id = 'station-sangnoksu'",
        );
        raw.execute("DELETE FROM stations WHERE id = 'station-sangnoksu'");
        // minimumTableRows(stations >= 2) 충족을 위해 다른 역을 추가한다.
        raw.execute(
          "INSERT INTO stations (id, name_ko, name_en, normalized_name, region, latitude, longitude) "
          "VALUES ('station-extra-pack', '임시역', 'Extra', '임시역', '수도권', 37.5, 127.0)",
        );
      }
      if (overrideUserVersion != null) {
        raw.execute('PRAGMA user_version = $overrideUserVersion');
      }
    } finally {
      raw.close();
    }
  }

  final sqliteBytes = await file.readAsBytes();
  await file.delete();
  final compressedBytes = gzip.encode(sqliteBytes);
  final entry = _manifestEntry(
    version: version,
    compressedSha256: sha256.convert(compressedBytes).toString(),
    sqliteSha256: sha256.convert(sqliteBytes).toString(),
    sizeBytes: compressedBytes.length,
  );
  return (entry: entry, compressedBytes: compressedBytes);
}

DataPackManifestEntry _manifestEntry({
  required String version,
  required String compressedSha256,
  required String sqliteSha256,
  required int sizeBytes,
}) {
  return DataPackManifestEntry(
    id: 'nationwide',
    version: version,
    url: Uri.parse('nationwide-v$version.sqlite.gz'),
    compressedSha256: compressedSha256,
    sqliteSha256: sqliteSha256,
    sizeBytes: sizeBytes,
    artifactKind: DataPackArtifactKind.fixture,
    signature: const DataPackSignature(
      algorithm: 'sha256-pack-manifest-v1',
      value: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    ),
    sourceInventory: [
      DataPackSourceInventoryEntry(
        id: 'fixture-nationwide-catalog',
        owner: '테스트',
        url: Uri.parse('https://example.invalid/fixture'),
        license: 'fixture-only',
        licenseStatus: 'fixture-only',
        redistributionAllowed: false,
        updateFrequency: 'manual',
        updatedAt: '2026-06-19T00:00:00.000Z',
        fields: ['stations'],
      ),
    ],
    regionalQualityMetrics: const RegionalQualityMetrics(
      stationCount: 2,
      facilityCoverageRatio: 0.5,
      edgeCount: 2,
      unknownAccessibilityRatio: 0,
    ),
    representativeRouteRegressions: const [],
    representativeRouteRegressionSignature: const DataPackSignature(
      algorithm: 'sha256-route-regression-v1',
      value: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    ),
    schemaVersion: '1',
    requiredTables: const ['catalog_metadata', 'stations', 'station_lines'],
    minimumTableRows: const {'stations': 2},
  );
}

class _UnusedAssetBundle extends CachingAssetBundle {
  @override
  Future<ByteData> load(String key) => Future.error(StateError('unused: $key'));
}
