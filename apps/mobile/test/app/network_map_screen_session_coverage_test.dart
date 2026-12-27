import 'package:easysubway_mobile/app/network_map_screen.dart';
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
import 'package:easysubway_mobile/features/network_map/presentation/network_map_canvas.dart';
import 'package:easysubway_mobile/features/network_map/presentation/network_map_chrome_controls.dart';
import 'package:easysubway_mobile/features/route_draft/application/route_draft_controller.dart';
import 'package:easysubway_mobile/features/route_draft/domain/route_draft.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/mobile_error_reporter.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _SessionEdgeMapRepository
    implements NetworkMapRepository, StationSearchRepository {
  _SessionEdgeMapRepository({
    this.throwOnSearch = false,
    this.returnUnknownSavedRegionOnce = false,
    this.searchResults = const [],
  });

  final bool throwOnSearch;
  final bool returnUnknownSavedRegionOnce;
  final List<StationSearchResult> searchResults;
  bool _returnedUnknown = false;

  static const _station = NetworkMapStation(
    id: 'st-lineless',
    nameKo: '테스트역',
    nameEn: 'Test',
    region: '수도권',
    lineId: 'line-1',
    stationCode: '101',
    sequence: 1,
    position: NetworkMapPosition(
      x: 100,
      y: 100,
      labelDx: 0,
      labelDy: 0,
      upPath: '',
      downPath: '',
      sourceId: 'test',
    ),
  );

  @override
  Future<NetworkMapData> getNetworkMap({String? region, String? lineId}) async {
    if (returnUnknownSavedRegionOnce && region != null && !_returnedUnknown) {
      _returnedUnknown = true;
      return const NetworkMapData(
        regions: [NetworkMapRegion(name: '수도권')],
        selectedRegion: '미등록권역',
        lines: [],
        stations: [_station],
        edges: [],
        positionSources: [],
      );
    }
    return const NetworkMapData(
      regions: [NetworkMapRegion(name: '수도권')],
      selectedRegion: '수도권',
      lines: [
        NetworkMapLine(
          id: 'line-1',
          name: '수도권 1호선',
          color: '#0052A4',
          region: '수도권',
        ),
      ],
      stations: [_station],
      edges: [],
      positionSources: [],
    );
  }

  @override
  Future<List<StationSearchResult>> searchStations(
    String query, {
    String? region,
  }) async {
    if (throwOnSearch) {
      throw StateError('search boom');
    }
    return searchResults;
  }

  @override
  Future<List<StationSearchResult>> searchNearbyStations(
    CurrentLocation location, {
    int radiusMeters = 2000,
    int limit = 10,
  }) async => const [];

  @override
  Future<StationDetail> getStationDetail(String stationId) async =>
      throw UnimplementedError();

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) async =>
      const [];

  @override
  Future<List<StationFacilityInfo>> listStationFacilities(
    String stationId,
  ) async => const [];
}

class _ThrowingSearchHistoryRepository implements SearchHistoryRepository {
  @override
  Future<void> clearSearches() async {}

  @override
  Future<List<RecentSearchEntry>> listRecentEntries({
    String? region,
    int limit = 10,
  }) async => const [];

  @override
  Future<List<String>> listRecentQueries() async => const [];

  @override
  Future<void> recordRouteSearch(RecentRouteSearchEntry entry) async {}

  @override
  Future<void> recordSearch(
    String query, {
    String? region,
    String? stationId,
    StationSearchLine? line,
  }) async {
    throw StateError('recordSearch boom');
  }

  @override
  Future<void> removeRouteSearch(RecentRouteSearchEntry entry) async {}

  @override
  Future<void> removeSearch(String query, {String? region}) async {}
}

class _FixedSavedRegionViewportRepository
    implements NetworkMapViewportRepository {
  _FixedSavedRegionViewportRepository(this.savedRegion);

  final String? savedRegion;

  @override
  Future<String?> loadSelectedRegion() async => savedRegion;

  @override
  Future<Rect?> loadViewport(String region) async => null;

  @override
  Future<void> saveSelectedRegion(String region) async {}

  @override
  Future<void> saveViewport({
    required String region,
    required Rect viewport,
  }) async {}
}

Widget _host(Widget child) => MaterialApp(
  locale: const Locale('ko'),
  supportedLocales: AppLocalizations.supportedLocales,
  localizationsDelegates: AppLocalizations.localizationsDelegates,
  home: child,
);

void main() {
  testWidgets(
    'draft mutation exits active search mode and lineless result handles history error',
    (tester) async {
      final reported = <Object>[];
      await runWithMobileErrorReporter(
        (details) {
          reported.add(details.exception);
        },
        () async {
          final draftController = RouteDraftController();
          addTearDown(draftController.dispose);

          final repo = _SessionEdgeMapRepository(
            searchResults: const [
              StationSearchResult(
                id: 'st-lineless',
                nameKo: '테스트역',
                nameEn: 'Test',
                region: '수도권',
                dataQualityLevel: 'VERIFIED',
                lastVerifiedAt: '2026-12-20T00:00:00Z',
                lines: [],
              ),
            ],
          );

          await tester.pumpWidget(
            _host(
              NetworkMapScreen(
                repository: repo,
                stationSearchRepository: repo,
                searchHistoryRepository: _ThrowingSearchHistoryRepository(),
                routeDraftController: draftController,
                onOpenStationSearch: (_, _) {},
                onOpenSavedItems: () {},
                onOpenTrainSearch: () {},
                onOpenServiceNotices: () {},
                onOpenNotificationInbox: () {},
                onOpenSettings: () {},
              ),
            ),
          );
          await tester.pumpAndSettle();

          // 1) Open search mode, then mutate draft -> auto-exits search mode.
          await tester.tap(find.byType(NetworkMapSearchEntryButton));
          await tester.pumpAndSettle();
          expect(
            find.byKey(const Key('stationRecentSearchSection')),
            findsOneWidget,
          );

          draftController.setOrigin(
            const RouteDraftStation(id: 'st-origin', nameKo: '출발역'),
          );
          await tester.pumpAndSettle();
          expect(
            find.byKey(const Key('stationRecentSearchSection')),
            findsNothing,
          );

          // Clear draft so search mode can re-open and focus a lineless station
          // while recordSearch throws.
          draftController.clear();
          await tester.pumpAndSettle();

          await tester.tap(find.byType(NetworkMapSearchEntryButton));
          await tester.pumpAndSettle();
          await tester.enterText(find.byType(TextField), '테스트');
          await tester.pump(const Duration(milliseconds: 250));
          await tester.pumpAndSettle();

          await tester.tap(find.text('테스트역').first);
          await tester.pumpAndSettle();

          expect(reported, isNotEmpty);
        },
      );
    },
  );

  testWidgets(
    'canvas tap error is reported and unknown restored region falls back to default',
    (tester) async {
      final reported = <Object>[];
      await runWithMobileErrorReporter(
        (details) {
          reported.add(details.exception);
        },
        () async {
          final draftController = RouteDraftController();
          addTearDown(draftController.dispose);

          final repo = _SessionEdgeMapRepository(
            throwOnSearch: true,
            returnUnknownSavedRegionOnce: true,
          );

          await tester.pumpWidget(
            _host(
              NetworkMapScreen(
                repository: repo,
                stationSearchRepository: repo,
                viewportRepository: _FixedSavedRegionViewportRepository('수도권'),
                routeDraftController: draftController,
                onOpenStationSearch: (_, _) {},
                onOpenSavedItems: () {},
                onOpenTrainSearch: () {},
                onOpenServiceNotices: () {},
                onOpenNotificationInbox: () {},
                onOpenSettings: () {},
              ),
            ),
          );
          await tester.pumpAndSettle();

          final canvas = tester.widget<NetworkMapCanvas>(
            find.byType(NetworkMapCanvas),
          );
          canvas.onStationTapped(_SessionEdgeMapRepository._station);
          await tester.pumpAndSettle();

          expect(reported, isNotEmpty);
        },
      );
    },
  );
}
