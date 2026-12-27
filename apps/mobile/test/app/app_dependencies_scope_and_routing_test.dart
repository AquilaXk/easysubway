import 'package:easysubway_mobile/app/app_dependencies.dart';
import 'package:easysubway_mobile/app/app_dependencies_scope.dart';
import 'package:easysubway_mobile/app/home_screen.dart';
import 'package:easysubway_mobile/core/navigation/app_deep_link.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_repository.dart';
import 'package:easysubway_mobile/features/home_widget/home_widget_link_handler.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _StubStationRepo implements StationSearchRepository {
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

  @override
  Future<List<StationSearchResult>> searchNearbyStations(
    CurrentLocation location, {
    int radiusMeters = 2000,
    int limit = 10,
  }) async => const [];

  @override
  Future<List<StationSearchResult>> searchStations(
    String query, {
    String? region,
  }) async => const [];
}

AppDependencies _makeDeps() => AppDependencies.resolve(
  repository: _StubStationRepo(),
  reportRepository: const UnavailableFacilityReportRepository(),
  enablePushNotifications: false,
);

void main() {
  group('AppDependenciesScope', () {
    testWidgets(
      'provides dependencies via of/maybeOf and notifies on replacement',
      (tester) async {
        final first = _makeDeps();
        final second = _makeDeps();
        addTearDown(first.close);
        addTearDown(second.close);

        AppDependencies? observed;
        var builds = 0;

        Widget buildTree(AppDependencies deps) => AppDependenciesScope(
          dependencies: deps,
          child: Builder(
            builder: (context) {
              builds++;
              observed = AppDependenciesScope.of(context);
              return const SizedBox.shrink();
            },
          ),
        );

        await tester.pumpWidget(buildTree(first));
        expect(identical(observed, first), isTrue);
        expect(builds, 1);

        // Same instance does not trigger dependent rebuild via InheritedWidget
        expect(
          AppDependenciesScope(
            dependencies: first,
            child: const SizedBox.shrink(),
          ).updateShouldNotify(
            AppDependenciesScope(
              dependencies: first,
              child: const SizedBox.shrink(),
            ),
          ),
          isFalse,
        );

        await tester.pumpWidget(buildTree(second));
        expect(identical(observed, second), isTrue);
        expect(builds, 2);
      },
    );

    testWidgets('fails closed with StateError when scope is missing', (
      tester,
    ) async {
      late BuildContext captured;
      await tester.pumpWidget(
        Builder(
          builder: (context) {
            captured = context;
            return const SizedBox.shrink();
          },
        ),
      );
      expect(AppDependenciesScope.maybeOf(captured), isNull);
      expect(() => AppDependenciesScope.of(captured), throwsStateError);
    });
  });

  group('sanitizeAppDeepLink unified allowlist sanitizer', () {
    test('accepts valid station detail and journey deep links', () {
      final station = sanitizeAppDeepLink(
        Uri.parse('easysubway://station/detail?stationId=st-01&lineId=line-2'),
      );
      expect(station, isA<StationDetailDeepLink>());
      final stationLink = station! as StationDetailDeepLink;
      expect(stationLink.stationId, 'st-01');
      expect(stationLink.lineId, 'line-2');

      final stationNoLine = sanitizeAppDeepLink(
        Uri.parse('easysubway://station/detail?stationId=st-02'),
      );
      final stationNoLineLink = stationNoLine! as StationDetailDeepLink;
      expect(stationNoLineLink.stationId, 'st-02');
      expect(stationNoLineLink.lineId, isNull);

      final journey = sanitizeAppDeepLink(
        Uri.parse('easysubway://journey?origin=st-01&dest=st-02'),
      );
      expect(journey, isA<JourneySearchDeepLink>());
      final journeyLink = journey! as JourneySearchDeepLink;
      expect(journeyLink.originStationId, 'st-01');
      expect(journeyLink.destinationStationId, 'st-02');

      final journeyWithSlash = sanitizeAppDeepLink(
        Uri.parse('easysubway://journey/?origin=st-01&dest=st-02'),
      );
      expect(journeyWithSlash, isA<JourneySearchDeepLink>());

      // Wrapper adapters delegate to sanitizeAppDeepLink
      expect(
        stationIdFromHomeWidgetUri(
          Uri.parse('easysubway://station/detail?stationId=st-01'),
        ),
        'st-01',
      );
      expect(
        stationIdFromHomeWidgetUri(
          Uri.parse('easysubway://journey?origin=st-01&dest=st-02'),
        ),
        isNull,
      );
      expect(
        journeyDeepLinkFromUri(
          Uri.parse('easysubway://station/detail?stationId=st-01'),
        ),
        isNull,
      );
    });

    test('rejects malformed, unauthorized, or oversized URIs fail-closed', () {
      final oversized = Uri.parse(
        'easysubway://station/detail?stationId=${'a' * (maxAppDeepLinkLength + 1)}',
      );
      final rejected = <Uri?>[
        null,
        oversized,
        Uri.parse('https://station/detail?stationId=st-01'),
        Uri.parse('easysubway://user@station/detail?stationId=st-01'),
        Uri.parse('easysubway://station:8080/detail?stationId=st-01'),
        Uri.parse('easysubway://station/detail?stationId=st-01#frag'),
        Uri.parse('easysubway://unknown/path?stationId=st-01'),
        Uri.parse('easysubway://station/other?stationId=st-01'),
        Uri.parse('easysubway://station/detail?stationId=st-01&extra=1'),
        Uri.parse('easysubway://station/detail?stationId=../escape'),
        Uri.parse('easysubway://station/detail?stationId=st-01&lineId=bad!id'),
        Uri.parse('easysubway://journey/extra?origin=st-01&dest=st-02'),
        Uri.parse('easysubway://journey?origin=st-01&dest=st-02&extra=1'),
        Uri.parse('easysubway://journey?origin=st-01&dest=st-01'),
        Uri.parse('easysubway://journey?origin=bad!id&dest=st-02'),
      ];
      for (final uri in rejected) {
        expect(sanitizeAppDeepLink(uri), isNull, reason: '$uri');
      }
    });
  });

  test('HomeTab enum enumerates all 4 tabs without magic indices', () {
    expect(HomeTab.values, const [
      HomeTab.map,
      HomeTab.route,
      HomeTab.saved,
      HomeTab.more,
    ]);
  });
}
