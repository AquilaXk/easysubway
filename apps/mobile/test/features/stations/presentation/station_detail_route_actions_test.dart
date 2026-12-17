import 'package:easysubway_mobile/features/route_draft/application/route_draft_controller.dart';
import 'package:easysubway_mobile/features/route_draft/domain/route_draft.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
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
    RouteDraftController controller,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StationDetailRouteActions(
            detail: testStation,
            routeDraftController: controller,
            favoriteController: null,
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
}
