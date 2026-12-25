import 'dart:async';

import 'package:easysubway_mobile/features/home_widget/home_widget_link_handler.dart';
import 'package:easysubway_mobile/features/journey/presentation/journey_search_screen.dart';
import 'package:easysubway_mobile/features/mobility_profile/mobility_profile_policy.dart';
import 'package:easysubway_mobile/features/onboarding/onboarding.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/easy_subway_app_fixture.dart';

OnboardingState _completedOnboardingState() {
  return const OnboardingState.completed(
    result: OnboardingResult(
      preset: MobilityPreset.standard,
      preferences: OnboardingViewPreferences.defaults(),
    ),
  );
}

StationDetail _stationDetail({
  required String id,
  required String nameKo,
  required String nameEn,
}) {
  return StationDetail(
    id: id,
    nameKo: nameKo,
    nameEn: nameEn,
    region: '수도권',
    dataQualityLevel: 'VERIFIED',
    lastVerifiedAt: '2026-12-01T00:00:00Z',
    lines: const [],
  );
}

class _FakeStationSearchRepository implements StationSearchRepository {
  _FakeStationSearchRepository(this._details);

  final Map<String, StationDetail> _details;

  @override
  Future<StationDetail> getStationDetail(String stationId) async {
    final detail = _details[stationId];
    if (detail == null) {
      throw StateError('Unknown station: $stationId');
    }
    return detail;
  }

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) async =>
      const <StationExitInfo>[];

  @override
  Future<List<StationFacilityInfo>> listStationFacilities(
    String stationId,
  ) async => const <StationFacilityInfo>[];

  @override
  Future<List<StationSearchResult>> searchNearbyStations(
    CurrentLocation location, {
    int radiusMeters = 2000,
    int limit = 10,
  }) async => const <StationSearchResult>[];

  @override
  Future<List<StationSearchResult>> searchStations(
    String query, {
    String? region,
  }) async => const <StationSearchResult>[];
}

void main() {
  final defaultDetails = <String, StationDetail>{
    'station-sadang': _stationDetail(
      id: 'station-sadang',
      nameKo: '사당',
      nameEn: 'Sadang',
    ),
    'station-gangnam': _stationDetail(
      id: 'station-gangnam',
      nameKo: '강남',
      nameEn: 'Gangnam',
    ),
    'station-mismatched': _stationDetail(
      id: 'station-other',
      nameKo: '다른역',
      nameEn: 'Other',
    ),
  };

  testWidgets('warm start journey deep link가 역을 해소해 경로 탭을 연다', (tester) async {
    final clicks = StreamController<Uri?>();
    final notifier = ValueNotifier<JourneyDeepLinkRequest?>(null);
    final navigatorKey = GlobalKey<NavigatorState>();
    addTearDown(() async {
      await clicks.close();
      notifier.dispose();
    });

    await tester.pumpWidget(
      HomeWidgetLinkHandler(
        clicks: clicks.stream,
        navigatorKey: navigatorKey,
        onJourneyDeepLink: (request) => notifier.value = request,
        stationDetailBuilder: (_) => const SizedBox.shrink(),
        child: buildEasySubwayTestApp(
          navigatorKey: navigatorKey,
          journeyDeepLinkNotifier: notifier,
          repository: _FakeStationSearchRepository(defaultDetails),
          initialOnboardingState: _completedOnboardingState(),
        ),
      ),
    );
    await tester.pump();
    expect(find.byType(JourneySearchScreen), findsNothing);

    clicks.add(
      Uri.parse(
        'easysubway://journey?origin=station-sadang&dest=station-gangnam',
      ),
    );
    await tester.pump();
    await tester.pump();

    expect(notifier.value, isNull);
    final screen = tester.widget<JourneySearchScreen>(
      find.byType(JourneySearchScreen),
    );
    expect(screen.draft.origin?.id, 'station-sadang');
    expect(screen.draft.destination?.id, 'station-gangnam');
  });

  testWidgets('cold start 대기 중이던 journey deep link를 마운트 직후 처리한다', (
    tester,
  ) async {
    final notifier = ValueNotifier<JourneyDeepLinkRequest?>(
      const JourneyDeepLinkRequest(
        originStationId: 'station-sadang',
        destinationStationId: 'station-gangnam',
      ),
    );
    addTearDown(notifier.dispose);

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        journeyDeepLinkNotifier: notifier,
        repository: _FakeStationSearchRepository(defaultDetails),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pump();
    await tester.pump();

    expect(notifier.value, isNull);
    final screen = tester.widget<JourneySearchScreen>(
      find.byType(JourneySearchScreen),
    );
    expect(screen.draft.origin?.id, 'station-sadang');
    expect(screen.draft.destination?.id, 'station-gangnam');
  });

  testWidgets('존재하지 않거나 ID가 불일치하는 journey deep link는 fail-closed로 무시한다', (
    tester,
  ) async {
    final notifier = ValueNotifier<JourneyDeepLinkRequest?>(null);
    addTearDown(notifier.dispose);

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        journeyDeepLinkNotifier: notifier,
        repository: _FakeStationSearchRepository(defaultDetails),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pump();

    notifier.value = const JourneyDeepLinkRequest(
      originStationId: 'station-unknown',
      destinationStationId: 'station-gangnam',
    );
    await tester.pump();
    await tester.pump();
    expect(notifier.value, isNull);
    expect(find.byType(JourneySearchScreen), findsNothing);

    notifier.value = const JourneyDeepLinkRequest(
      originStationId: 'station-mismatched',
      destinationStationId: 'station-gangnam',
    );
    await tester.pump();
    await tester.pump();
    expect(notifier.value, isNull);
    expect(find.byType(JourneySearchScreen), findsNothing);
  });

  testWidgets('journeyDeepLinkNotifier가 교체되면 새 notifier의 대기 요청을 처리한다', (
    tester,
  ) async {
    final firstNotifier = ValueNotifier<JourneyDeepLinkRequest?>(null);
    final secondNotifier = ValueNotifier<JourneyDeepLinkRequest?>(
      const JourneyDeepLinkRequest(
        originStationId: 'station-sadang',
        destinationStationId: 'station-gangnam',
      ),
    );
    final repository = _FakeStationSearchRepository(defaultDetails);
    addTearDown(() {
      firstNotifier.dispose();
      secondNotifier.dispose();
    });

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        journeyDeepLinkNotifier: firstNotifier,
        repository: repository,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pump();

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        journeyDeepLinkNotifier: secondNotifier,
        repository: repository,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pump();
    await tester.pump();

    expect(secondNotifier.value, isNull);
    final screen = tester.widget<JourneySearchScreen>(
      find.byType(JourneySearchScreen),
    );
    expect(screen.draft.origin?.id, 'station-sadang');
    expect(screen.draft.destination?.id, 'station-gangnam');
  });
}
