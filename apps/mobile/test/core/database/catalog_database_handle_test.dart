import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:drift/drift.dart' show driftRuntimeOptions;
import 'package:easysubway_mobile/app/app_bootstrap.dart';
import 'package:easysubway_mobile/app/app_dependencies.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database_handle.dart';
import 'package:easysubway_mobile/core/database/user/user_database.dart'
    as user_db;
import 'package:easysubway_mobile/core/datapack/emergency_override_repository.dart';
import 'package:easysubway_mobile/features/favorites/data/drift_favorite_repositories.dart';
import 'package:easysubway_mobile/features/home_widget/next_train_widget_repository.dart';
import 'package:easysubway_mobile/features/journey/data/drift_transfer_guide_repository.dart';
import 'package:easysubway_mobile/features/journey/domain/transfer_guide.dart';
import 'package:easysubway_mobile/features/search_history/data/drift_search_history_repository.dart';
import 'package:easysubway_mobile/features/stations/data/drift_station_repository.dart';
import 'package:easysubway_mobile/features/stations/data/drift_station_timetable_repository.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

Future<CatalogDatabase> _createPopulatedCatalogMemoryDb({
  required List<(String id, String nameKo)> extraStations,
  String? transferStepDetail,
}) async {
  final db = CatalogDatabase.memory();
  await db.seedBaselineIfEmpty();
  for (final (id, nameKo) in extraStations) {
    await db.customStatement(
      '''
      INSERT INTO stations (id, name_ko, name_en, normalized_name, region, latitude, longitude)
      VALUES (?, ?, ?, ?, '수도권', 37.5, 127.0)
      ''',
      [id, nameKo, id, nameKo],
    );
    await db.customStatement(
      '''
      INSERT INTO station_lines (station_id, line_id, station_code, line_sequence)
      VALUES (?, 'seoul-2', '299', 99)
      ''',
      [id],
    );
  }
  if (transferStepDetail != null) {
    await db.customStatement('''
      CREATE TABLE IF NOT EXISTS transfer_guide_steps (
        station_id TEXT NOT NULL,
        from_line_id TEXT NOT NULL,
        from_prev_station_id TEXT NOT NULL,
        to_line_id TEXT NOT NULL,
        to_next_station_id TEXT NOT NULL,
        step_order INTEGER NOT NULL,
        detail TEXT NOT NULL
      )
    ''');
    await db.customStatement(
      '''
      INSERT INTO transfer_guide_steps
      VALUES ('station-gangnam', 'line-2', 'prev', 'line-sinbundang', 'next', 1, ?)
      ''',
      [transferStepDetail],
    );
  }
  return db;
}

class _EmptyAssetBundle extends CachingAssetBundle {
  @override
  Future<ByteData> load(String key) => Future.error(StateError('unused: $key'));
}

void main() {
  setUpAll(() {
    driftRuntimeOptions.dontWarnAboutMultipleDatabases = true;
  });

  test(
    'CatalogDatabaseHandle swaps atomically, drains in-flight reads, and closes old DB safely',
    () async {
      final dbV1 = await _createPopulatedCatalogMemoryDb(
        extraStations: const [('station-v1', '구버전역')],
      );
      final dbV2 = await _createPopulatedCatalogMemoryDb(
        extraStations: const [('station-v2', '신버전역')],
      );

      final handle = CatalogDatabaseHandle(
        dbV1,
        generation: 1,
        artifactIdentity: 'pack-v1.sqlite',
      );
      addTearDown(handle.close);

      expect(handle.generation, 1);
      expect(handle.artifactIdentity, 'pack-v1.sqlite');
      expect(handle.isClosed, isFalse);
      expect(handle.activeReadCount, 0);
      expect(handle.drainingCount, 0);

      // Same-instance swap is a no-op
      await handle.swap(dbV1);
      expect(handle.generation, 1);

      var listenerNotifications = 0;
      void onSwap() => listenerNotifications++;
      handle.addSwapListener(onSwap);

      // Start an in-flight read pinned to v1
      final readStarted = Completer<void>();
      final allowReadFinish = Completer<void>();
      final inFlightRead = handle.withDatabase((db) async {
        readStarted.complete();
        await allowReadFinish.future;
        final rows = await db
            .customSelect(
              "SELECT name_ko FROM stations WHERE id = 'station-v1'",
            )
            .get();
        return rows.single.read<String>('name_ko');
      });

      await readStarted.future;
      expect(handle.activeReadCount, 1);

      // Initiate atomic swap while v1 read is still active
      final swapFuture = handle.swap(dbV2, artifactIdentity: 'pack-v2.sqlite');

      // Swap switches active DB & notifies listeners immediately before v1 drains
      expect(identical(handle.database, dbV2), isTrue);
      expect(handle.generation, 2);
      expect(handle.artifactIdentity, 'pack-v2.sqlite');
      expect(listenerNotifications, 1);
      expect(handle.drainingCount, 1);

      // New reads immediately see v2 while v1 is still draining
      final v2Name = await handle.withDatabase((db) async {
        final rows = await db
            .customSelect(
              "SELECT name_ko FROM stations WHERE id = 'station-v2'",
            )
            .get();
        return rows.single.read<String>('name_ko');
      });
      expect(v2Name, '신버전역');

      // Finish v1 read; swapFuture drains and closes v1 cleanly
      allowReadFinish.complete();
      expect(await inFlightRead, '구버전역');
      await swapFuture;
      expect(handle.drainingCount, 0);

      handle.removeSwapListener(onSwap);
      await handle.close();
      // Idempotent second close
      await handle.close();
      expect(handle.isClosed, isTrue);

      // Fail-closed after close
      handle.addSwapListener(onSwap);
      expect(() => handle.database, throwsStateError);
      await expectLater(handle.withDatabase((_) async => 1), throwsStateError);
      final extraDb = CatalogDatabase.memory();
      await expectLater(handle.swap(extraDb), throwsStateError);
    },
  );

  test(
    'DriftStationRepository invalidates search cache immediately on hot-swap and all handle repos read live DB',
    () async {
      final dbV1 = await _createPopulatedCatalogMemoryDb(
        extraStations: const [],
        transferStepDetail: '구버전 환승 안내',
      );
      final dbV2 = await _createPopulatedCatalogMemoryDb(
        extraStations: const [('station-hotswap-2', '핫스왑신규역')],
        transferStepDetail: '신버전 환승 안내',
      );
      final userDb = user_db.UserDatabase.memory();
      addTearDown(userDb.close);

      final handle = CatalogDatabaseHandle(dbV1, generation: 1);
      addTearDown(handle.close);

      final dependencies = AppDependencies.resolve(
        catalogDatabaseHandle: handle,
        userDatabase: userDb,
        enablePushNotifications: false,
      );
      addTearDown(dependencies.close);

      final stationRepo = dependencies.repository as DriftStationRepository;
      // Prime in-memory search index cache on v1
      await stationRepo.warmSearchCache();
      final before = await stationRepo.searchStations('핫스왑신규역');
      expect(before, isEmpty);

      // Query other handle-backed repositories on v1
      final transferRepo =
          dependencies.transferGuideRepository as DriftTransferGuideRepository;
      final favStationRepo =
          dependencies.favoriteRepository as DriftFavoriteStationRepository;
      final favFacilityRepo =
          dependencies.favoriteFacilityRepository
              as DriftFavoriteFacilityRepository;
      final favRouteRepo =
          dependencies.favoriteRouteRepository as DriftFavoriteRouteRepository;
      final historyRepo =
          dependencies.searchHistoryRepository as DriftSearchHistoryRepository;
      final localTimetableRepo = DriftStationTimetableRepository(
        databaseHandle: handle,
      );
      final widgetRepo = NextTrainWidgetRepository(
        catalogDatabaseHandle: handle,
        userDatabase: userDb,
        timetableRepository: localTimetableRepo,
      );

      expect(identical(favStationRepo.catalogDatabase, dbV1), isTrue);
      expect(identical(favFacilityRepo.catalogDatabase, dbV1), isTrue);
      expect(identical(favRouteRepo.catalogDatabase, dbV1), isTrue);
      expect(identical(historyRepo.catalogDatabase, dbV1), isTrue);
      expect(identical(localTimetableRepo.database, dbV1), isTrue);
      expect(identical(widgetRepo.catalogDatabase, dbV1), isTrue);

      final guideBefore = await transferRepo.loadSteps(
        const TransferGuideKey(
          stationId: 'station-gangnam',
          fromLineId: 'line-2',
          fromPrevStationId: 'prev',
          toLineId: 'line-sinbundang',
          toNextStationId: 'next',
        ),
      );
      expect(guideBefore, ['구버전 환승 안내']);

      // Live atomic hot-swap to v2!
      await handle.swap(dbV2, generation: 2);

      // Search cache invalidated automatically: v2 station visible immediately!
      final after = await stationRepo.searchStations('핫스왑신규역');
      expect(after.map((station) => station.id), contains('station-hotswap-2'));

      final guideAfter = await transferRepo.loadSteps(
        const TransferGuideKey(
          stationId: 'station-gangnam',
          fromLineId: 'line-2',
          fromPrevStationId: 'prev',
          toLineId: 'line-sinbundang',
          toNextStationId: 'next',
        ),
      );
      expect(guideAfter, ['신버전 환승 안내']);
      expect(identical(favStationRepo.catalogDatabase, dbV2), isTrue);
      expect(identical(favFacilityRepo.catalogDatabase, dbV2), isTrue);
      expect(identical(favRouteRepo.catalogDatabase, dbV2), isTrue);
      expect(identical(historyRepo.catalogDatabase, dbV2), isTrue);
      expect(identical(localTimetableRepo.database, dbV2), isTrue);
      expect(identical(widgetRepo.catalogDatabase, dbV2), isTrue);
    },
  );

  test(
    'hotSwapCatalogDatabaseHandle reopens newly activated current.json pack into live handle',
    () async {
      final supportDir = await Directory.systemTemp.createTemp(
        'easysubway-hotswap-opener-',
      );
      addTearDown(() => supportDir.delete(recursive: true));
      final catalogDir = Directory('${supportDir.path}/catalog')
        ..createSync(recursive: true);

      final v1File = File('${catalogDir.path}/nationwide-v1.sqlite');
      final v1Setup = CatalogDatabase.file(v1File);
      await v1Setup.seedBaselineIfEmpty();
      await v1Setup.close();

      final v2File = File('${catalogDir.path}/nationwide-v2.sqlite');
      final v2Setup = CatalogDatabase.file(v2File);
      await v2Setup.seedBaselineIfEmpty();
      await v2Setup.customStatement(
        "INSERT INTO stations (id, name_ko, name_en, normalized_name, region, latitude, longitude) VALUES ('station-live-v2', '실시간교체역', 'LiveV2', '실시간교체역', '수도권', 37.5, 127.0)",
      );
      await v2Setup.close();

      final v2Sha = sha256.convert(v2File.readAsBytesSync()).toString();
      final pointer = InstalledDataPackPointer(
        id: 'nationwide',
        version: '2',
        path: v2File.path,
        sha256: v2Sha,
        generation: 2,
      );
      await File(
        '${catalogDir.path}/current.json',
      ).writeAsString(jsonEncode(pointer.toJson()));

      final userDb = user_db.UserDatabase.memory();
      addTearDown(userDb.close);
      final overrideRepo = EmergencyOverrideRepository(userDatabase: userDb);

      final handle = CatalogDatabaseHandle(
        CatalogDatabase.file(v1File),
        generation: 1,
        artifactIdentity: v1File.path,
      );
      addTearDown(handle.close);

      await hotSwapCatalogDatabaseHandle(
        handle: handle,
        supportDirectory: supportDir,
        assetBundle: _EmptyAssetBundle(),
        emergencyOverrideRepository: overrideRepo,
        pointer: pointer,
      );

      expect(handle.generation, 2);
      final rows = await handle.withDatabase(
        (db) => db
            .customSelect(
              "SELECT name_ko FROM stations WHERE id = 'station-live-v2'",
            )
            .get(),
      );
      expect(rows.single.read<String>('name_ko'), '실시간교체역');

      // Closed handle returns quietly without reopening
      await handle.close();
      await hotSwapCatalogDatabaseHandle(
        handle: handle,
        supportDirectory: supportDir,
        assetBundle: _EmptyAssetBundle(),
        emergencyOverrideRepository: overrideRepo,
        pointer: pointer,
      );
    },
  );

  test(
    'production repositories lease CatalogDatabase via withDatabase and drain safely across concurrent hot-swap',
    () async {
      final dbV1 = await _createPopulatedCatalogMemoryDb(
        extraStations: const [('station-only-v1', '구버전전용역')],
        transferStepDetail: 'v1 환승 안내',
      );
      final dbV2 = await _createPopulatedCatalogMemoryDb(
        extraStations: const [('station-only-v2', '신버전전용역')],
        transferStepDetail: 'v2 환승 안내',
      );
      final userDb = user_db.UserDatabase.memory();
      addTearDown(userDb.close);

      final gateEntered = Completer<void>();
      final releaseGate = Completer<void>();
      final spyHandle = _LeaseSpyCatalogDatabaseHandle(
        dbV1,
        generation: 1,
        onFirstLease: () async {
          if (!gateEntered.isCompleted) {
            gateEntered.complete();
            await releaseGate.future;
          }
        },
      );
      addTearDown(spyHandle.close);

      final dependencies = AppDependencies.resolve(
        catalogDatabaseHandle: spyHandle,
        userDatabase: userDb,
        enablePushNotifications: false,
      );
      addTearDown(dependencies.close);

      final stationRepo = dependencies.repository as DriftStationRepository;
      final transferRepo =
          dependencies.transferGuideRepository as DriftTransferGuideRepository;
      final favStationRepo =
          dependencies.favoriteRepository as DriftFavoriteStationRepository;
      final favFacilityRepo =
          dependencies.favoriteFacilityRepository
              as DriftFavoriteFacilityRepository;
      final favRouteRepo =
          dependencies.favoriteRouteRepository as DriftFavoriteRouteRepository;
      final historyRepo =
          dependencies.searchHistoryRepository as DriftSearchHistoryRepository;
      final localTimetableRepo = DriftStationTimetableRepository(
        databaseHandle: spyHandle,
      );
      final widgetRepo = NextTrainWidgetRepository(
        catalogDatabaseHandle: spyHandle,
        userDatabase: userDb,
        timetableRepository: localTimetableRepo,
      );

      // Start an in-flight station search on v1 that pauses while holding a lease.
      final inFlightSearch = stationRepo.searchStations('구버전전용역');
      await gateEntered.future;
      expect(spyHandle.activeReadCount, 1);

      // Trigger hot-swap while v1 search is still in flight; old DB must stay open until drained.
      final swapFuture = spyHandle.swap(dbV2, generation: 2);
      expect(spyHandle.drainingCount, 1);
      expect(spyHandle.generation, 2);

      // Release v1 search: must succeed on v1 without closed-DB errors and MUST NOT poison v2 cache.
      releaseGate.complete();
      final v1Matches = await inFlightSearch;
      expect(v1Matches.map((s) => s.id), contains('station-only-v1'));
      await swapFuture;
      expect(spyHandle.drainingCount, 0);

      // Next search sees v2 immediately (cache not poisoned by draining v1 read).
      final v2Matches = await stationRepo.searchStations('신버전전용역');
      expect(v2Matches.map((s) => s.id), contains('station-only-v2'));
      expect(await stationRepo.searchStations('구버전전용역'), isEmpty);

      // Exercise every other production repository and verify each acquires a withDatabase lease.
      Future<void> expectLeased(Future<void> Function() action) async {
        final before = spyHandle.leaseCount;
        await action();
        expect(spyHandle.leaseCount, greaterThan(before));
      }

      await expectLeased(
        () async => expect(await stationRepo.listLines(), isNotEmpty),
      );
      await expectLeased(() async {
        expect(
          await stationRepo.findStationNamesByIds(['station-only-v2']),
          containsPair('station-only-v2', '신버전전용역'),
        );
      });
      await expectLeased(() async {
        expect(
          await transferRepo.loadSteps(
            const TransferGuideKey(
              stationId: 'station-gangnam',
              fromLineId: 'line-2',
              fromPrevStationId: 'prev',
              toLineId: 'line-sinbundang',
              toNextStationId: 'next',
            ),
          ),
          ['v2 환승 안내'],
        );
      });
      await expectLeased(
        () => favStationRepo.saveFavoriteStation('station-only-v2'),
      );
      await expectLeased(
        () async =>
            expect(await favStationRepo.listFavoriteStations(), hasLength(1)),
      );
      await favRouteRepo.saveFavoriteRoute(
        originStationId: 'station-only-v2',
        destinationStationId: 'station-gangnam',
        mobilityType: 'DEFAULT',
      );
      await expectLeased(
        () async =>
            expect(await favRouteRepo.listFavoriteRoutes(), hasLength(1)),
      );
      await historyRepo.recordSearch(
        '신버전전용역',
        region: '수도권',
        stationId: 'station-only-v2',
        line: const StationSearchLine(
          id: 'seoul-2',
          name: '2호선',
          color: '#00A84D',
          stationCode: '299',
        ),
      );
      await expectLeased(
        () async => expect(
          await historyRepo.listRecentEntries(region: '수도권'),
          hasLength(1),
        ),
      );
      await expectLeased(
        () async => expect(await widgetRepo.availableSelections(), isNotEmpty),
      );
      await expectLeased(() async {
        await expectLater(
          localTimetableRepo.loadStationTimetableForDate(
            stationId: 'station-only-v2',
            lineId: 'seoul-2',
            date: DateTime.utc(2026, 7, 8, 3),
          ),
          throwsA(anything),
        );
      });
      expect(await favFacilityRepo.listFavoriteFacilities(), isEmpty);
      expect(spyHandle.activeReadCount, 0);
    },
  );
}

class _LeaseSpyCatalogDatabaseHandle extends CatalogDatabaseHandle {
  _LeaseSpyCatalogDatabaseHandle(
    super.initialDatabase, {
    super.generation,
    this.onFirstLease,
  });

  final Future<void> Function()? onFirstLease;
  int leaseCount = 0;

  @override
  Future<T> withDatabase<T>(
    Future<T> Function(CatalogDatabase database) action,
  ) {
    leaseCount++;
    final firstHook = leaseCount == 1 ? onFirstLease : null;
    return super.withDatabase((db) async {
      if (firstHook != null) {
        await firstHook();
      }
      return action(db);
    });
  }
}
