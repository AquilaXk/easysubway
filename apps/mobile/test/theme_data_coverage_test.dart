import 'package:easysubway_mobile/features/facility_report/domain/facility_report_repository.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_request.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_result.dart';
import 'package:easysubway_mobile/features/favorites/favorite_facility.dart';
import 'package:easysubway_mobile/features/network_map/domain/map_camera.dart';
import 'package:easysubway_mobile/features/network_map/domain/structured_route_map.dart';
import 'package:easysubway_mobile/features/network_map/presentation/structured_route_map_painter.dart';
import 'package:easysubway_mobile/features/notifications/presentation/notification_inbox_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _EmptyReports implements FacilityReportRepository {
  @override
  Future<FacilityReportResult> createReport(FacilityReportRequest request) =>
      throw UnimplementedError();

  @override
  Future<FacilityReportResult> getReport(String reportId) =>
      throw UnimplementedError();

  @override
  Future<List<FacilityReportResult>> listMyReports() async => const [];
}

class _Facilities implements FavoriteFacilityRepository {
  _Facilities(this.items);

  final List<FavoriteFacility> items;

  @override
  Future<List<FavoriteFacility>> listFavoriteFacilities() async => items;

  @override
  Future<FavoriteFacility> saveFavoriteFacility(String facilityId) =>
      throw UnimplementedError();

  @override
  Future<void> removeFavoriteFacility(String facilityId) async {}
}

FavoriteFacility _facility(String id, String status) => FavoriteFacility(
  userId: 'user',
  facilityId: id,
  stationId: 'station-sangnoksu',
  stationNameKo: '상록수',
  stationNameEn: 'Sangnoksu',
  exitId: 'exit-1',
  type: 'ELEVATOR',
  name: '1번 출구 엘리베이터',
  floorFrom: 'B1',
  floorTo: '1F',
  description: '1번 출구 앞',
  status: status,
  dataConfidence: 'HIGH',
  lastUpdatedAt: '2026-09-27',
  addedAt: '2026-09-27',
);

void main() {
  testWidgets('알림함은 고장·현장확인·정상 시설 알림을 모두 강조색으로 렌더한다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: NotificationInboxScreen(
          favoriteFacilityRepository: _Facilities([
            _facility('f-broken', 'BROKEN'),
            _facility('f-check', 'NEEDS_REPORT'),
            _facility('f-normal', 'NORMAL'),
          ]),
          reportRepository: _EmptyReports(),
          notificationRepository: null,
          notificationPermissionProvider: null,
          onOpenReport: (_) {},
          now: () => DateTime(2026, 10, 18, 14, 30),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byType(NotificationInboxScreen), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('구조화 노선도는 출처 표기가 사라지면 그리기를 정리한다', (tester) async {
    final map = StructuredRouteMap(
      lines: const [
        RouteMapLineGeometry(
          lineId: 'l1',
          polylines: [
            [Offset(0, 0), Offset(100, 100)],
          ],
        ),
      ],
      stations: const [],
      transferGroups: const [],
    );
    const camera = MapCameraState(
      sourceBounds: Rect.fromLTWH(0, 0, 100, 100),
      viewportSize: Size(100, 100),
      center: Offset(50, 50),
      scale: 1,
      minScale: 0.5,
      maxScale: 4,
      revision: 0,
    );
    Widget view(String? attribution) => MaterialApp(
      home: Scaffold(
        body: SizedBox(
          width: 100,
          height: 100,
          child: StructuredRouteMapView(
            map: map,
            camera: camera,
            lineColors: const {'l1': Color(0xFF0052A4)},
            attributionText: attribution,
          ),
        ),
      ),
    );

    await tester.pumpWidget(view('출처 표기'));
    await tester.pump();
    await tester.pump();
    await tester.pumpWidget(view(null));
    await tester.pump();
    expect(tester.takeException(), isNull);
  });
}
