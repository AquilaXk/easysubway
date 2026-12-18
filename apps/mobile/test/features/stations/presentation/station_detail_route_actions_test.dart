import 'package:easysubway_mobile/core/ui/app_svg_icon.dart';
import 'package:easysubway_mobile/features/route_draft/application/route_draft_controller.dart';
import 'package:easysubway_mobile/features/route_draft/domain/route_draft.dart';
import 'package:easysubway_mobile/features/stations/application/station_detail_controller.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_route_actions.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const testStation = StationDetail(
    id: 'station-sangnoksu',
    nameKo: '상록수',
    nameEn: 'Sangnoksu',
    region: '수도권',
    dataQualityLevel: 'LEVEL_1',
    lastVerifiedAt: '2026-09-27',
    lines: [
      StationSearchLine(
        id: 'seoul-4',
        name: '수도권 4호선',
        color: '#00A5DE',
        stationCode: '450',
      ),
    ],
  );

  const testDraftStation = RouteDraftStation(
    id: 'station-sangnoksu',
    nameKo: '상록수',
  );

  Future<void> pumpRouteActions(
    WidgetTester tester,
    RouteDraftController controller, {
    StationFavoriteToggleController? favoriteController,
  }) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StationDetailRouteActions(
            detail: testStation,
            routeDraftController: controller,
            favoriteController: favoriteController,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  testWidgets('도착역이 같은 역인 상태에서 출발 버튼을 누르면 스낵바를 띄우지 않는다', (tester) async {
    final controller = RouteDraftController()..setDestination(testDraftStation);
    await pumpRouteActions(tester, controller);

    await tester.tap(find.byKey(const Key('stationDetailSetOriginButton')));
    await tester.pumpAndSettle();

    expect(find.text('상록수역을 출발역으로 설정했습니다'), findsNothing);
    expect(controller.draft.origin?.id, 'station-sangnoksu');
    expect(controller.draft.destination?.id, 'station-sangnoksu');
    expect(controller.draft.hasSameOriginDestination, isTrue);
  });

  testWidgets('출발역이 같은 역인 상태에서 도착 버튼을 누르면 스낵바를 띄우지 않는다', (tester) async {
    final controller = RouteDraftController()..setOrigin(testDraftStation);
    await pumpRouteActions(tester, controller);

    await tester.tap(
      find.byKey(const Key('stationDetailSetDestinationButton')),
    );
    await tester.pumpAndSettle();

    expect(find.text('상록수역을 도착역으로 설정했습니다'), findsNothing);
    expect(controller.draft.origin?.id, 'station-sangnoksu');
    expect(controller.draft.destination?.id, 'station-sangnoksu');
    expect(controller.draft.hasSameOriginDestination, isTrue);
  });

  testWidgets('즐겨찾기 별은 꺼짐·켜짐 모두 25dp로 렌더한다', (tester) async {
    const repository = _EmptyFavoriteRepository();
    for (final isFavorite in [false, true]) {
      final favoriteController = StationFavoriteToggleController(
        repository: repository,
        stationId: 'station-sangnoksu',
        initiallyFavorite: isFavorite,
      );
      addTearDown(favoriteController.dispose);
      await pumpRouteActions(
        tester,
        RouteDraftController(),
        favoriteController: favoriteController,
      );

      final icon = tester.widget<AppSvgIcon>(
        find.descendant(
          of: find.byKey(const Key('stationFavoriteToggleButton')),
          matching: find.byType(AppSvgIcon),
        ),
      );
      expect(icon.size, 25);
      expect(
        icon.assetPath,
        isFavorite
            ? 'assets/icons/station_star_filled.svg'
            : 'assets/icons/station_star.svg',
      );
    }
  });
}

class _EmptyFavoriteRepository implements FavoriteStationRepository {
  const _EmptyFavoriteRepository();

  @override
  Future<List<FavoriteStation>> listFavoriteStations() async => const [];

  @override
  Future<FavoriteStation> saveFavoriteStation(
    String stationId, {
    String? lineId,
  }) {
    throw UnimplementedError();
  }

  @override
  Future<void> removeFavoriteStation(
    String stationId, {
    String? lineId,
  }) async {}
}
