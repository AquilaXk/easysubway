import 'package:easysubway_mobile/features/facility_report/domain/facility_report_repository.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_request.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_result.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_target.dart';
import 'package:easysubway_mobile/features/facility_report/presentation/facility_report_screen.dart';
import 'package:easysubway_mobile/features/favorites/favorite_facility.dart';
import 'package:easysubway_mobile/features/favorites/presentation/favorite_home_screen.dart';
import 'package:easysubway_mobile/features/stations/application/station_detail_controller.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_body.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _UnusedFacilityReportRepository implements FacilityReportRepository {
  @override
  Future<FacilityReportResult> createReport(
    FacilityReportRequest request,
  ) async {
    throw UnimplementedError();
  }

  @override
  Future<FacilityReportResult> getReport(String reportId) {
    throw UnimplementedError();
  }

  @override
  Future<List<FacilityReportResult>> listMyReports() async => const [];
}

class _MemoryFavoriteFacilityRepository implements FavoriteFacilityRepository {
  _MemoryFavoriteFacilityRepository(this.facilities);

  final List<FavoriteFacility> facilities;

  @override
  Future<List<FavoriteFacility>> listFavoriteFacilities() async => facilities;

  @override
  Future<FavoriteFacility> saveFavoriteFacility(String facilityId) {
    throw UnimplementedError();
  }

  @override
  Future<void> removeFavoriteFacility(String facilityId) async {}
}

const _rawElevatorStation = StationDetail(
  id: 'station-sadang',
  nameKo: '사당',
  nameEn: 'Sadang',
  region: '수도권',
  dataQualityLevel: 'LEVEL_1',
  lastVerifiedAt: '2026-12-17',
  latitude: 37.476,
  longitude: 126.981,
  lines: [
    StationSearchLine(
      id: 'seoul-4',
      name: '수도권 4호선',
      color: '#00A5DE',
      stationCode: '433',
    ),
  ],
);

const _rawElevatorFacility = StationFacilityInfo(
  id: 'facility-sadang-elevator-1',
  stationId: 'station-sadang',
  exitId: 'exit-1',
  type: 'ELEVATOR',
  name: '사당역 ELEVATOR 1',
  floorFrom: '',
  floorTo: '',
  description: '',
  status: 'UNKNOWN',
  dataConfidence: 'HIGH',
  lastUpdatedAt: '2026-12-17',
);

const _rawFavoriteFacility = FavoriteFacility(
  userId: 'u1',
  facilityId: 'facility-sadang-elevator-1',
  stationId: 'station-sadang',
  stationNameKo: '사당',
  stationNameEn: 'Sadang',
  exitId: 'exit-1',
  type: 'ELEVATOR',
  name: '사당역 ELEVATOR 1',
  floorFrom: '',
  floorTo: '',
  description: '',
  status: 'UNKNOWN',
  dataConfidence: 'HIGH',
  lastUpdatedAt: '2026-12-17',
  addedAt: '2026-12-17T00:00:00',
);

void main() {
  testWidgets('역 상세 시설 제보 대상은 원시 ENUM과 원시 시설명 대신 한국어 표시값을 쓴다', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);
    final semanticsHandle = tester.ensureSemantics();
    try {
      FacilityReportTarget? reportedTarget;
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: StationDetailBody(
              state: const StationDetailState(
                status: StationDetailStatus.success,
                detail: _rawElevatorStation,
                exits: [],
                facilities: [_rawElevatorFacility],
              ),
              onRetryRealtime: () {},
              onOpenFacilityReport: (target) async {
                reportedTarget = target;
              },
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final detailButton = find.byKey(
        const Key('stationFacilityDetailButton-facility-sadang-elevator-1'),
      );
      expect(detailButton, findsOneWidget);
      await tester.tap(detailButton);
      await tester.pumpAndSettle();
      final reportButton = find.byKey(
        const Key('facilityDetailReportButton-facility-sadang-elevator-1'),
      );
      expect(reportButton, findsOneWidget);
      await tester.ensureVisible(reportButton);
      await tester.pumpAndSettle();
      await tester.tap(reportButton);
      await tester.pumpAndSettle();

      expect(reportedTarget, isNotNull);
      expect(reportedTarget!.stationName, '사당역');
      expect(reportedTarget!.facilityName, '승강기 1호기');
      expect(reportedTarget!.facilityTypeLabel, '엘리베이터');
      expect(reportedTarget!.facilityStatusLabel, '정상 운행');

      await tester.pumpWidget(
        MaterialApp(
          home: FacilityReportScreen(
            repository: _UnusedFacilityReportRepository(),
            target: reportedTarget!,
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('사당역'), findsOneWidget);
      expect(find.text('승강기 1호기'), findsOneWidget);
      expect(find.text('엘리베이터'), findsOneWidget);
      expect(find.text('정상 운행'), findsOneWidget);
      expect(find.text('ELEVATOR'), findsNothing);
      expect(find.text('UNKNOWN'), findsNothing);
      expect(find.text('사당역 ELEVATOR 1'), findsNothing);
      expect(
        find.bySemanticsLabel('사당역, 승강기 1호기, 엘리베이터, 현재 정상 운행'),
        findsOneWidget,
      );
      expect(find.text('엘리베이터 이용 불가'), findsOneWidget);
      expect(find.text('다시 정상'), findsNothing);
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('즐겨찾기 시설 제보 대상은 원시 ENUM과 원시 시설명 대신 한국어 표시값을 쓴다', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);
    final semanticsHandle = tester.ensureSemantics();
    try {
      final repository = _MemoryFavoriteFacilityRepository([
        _rawFavoriteFacility,
      ]);
      FacilityReportTarget? reportedTarget;
      await tester.pumpWidget(
        MaterialApp(
          home: FavoriteHomeScreen(
            favoriteRepository: null,
            favoriteFacilityRepository: repository,
            favoriteRouteRepository: null,
            onOpenStationDetail: (_) async {},
            onOpenFacilityReport: (target) async {
              reportedTarget = target;
            },
            onOpenFavoriteRoute: (_) async {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      final reportButton = find.byKey(
        const Key('favoriteFacilityReportButton-facility-sadang-elevator-1'),
      );
      expect(reportButton, findsOneWidget);
      await tester.tap(reportButton);
      await tester.pumpAndSettle();

      expect(reportedTarget, isNotNull);
      expect(reportedTarget!.stationName, '사당역');
      expect(reportedTarget!.facilityName, '승강기 1호기');
      expect(reportedTarget!.facilityTypeLabel, '엘리베이터');
      expect(reportedTarget!.facilityStatusLabel, '정상 운행');

      await tester.pumpWidget(
        MaterialApp(
          home: FacilityReportScreen(
            repository: _UnusedFacilityReportRepository(),
            target: reportedTarget!,
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('ELEVATOR'), findsNothing);
      expect(find.text('UNKNOWN'), findsNothing);
      expect(find.text('사당역 ELEVATOR 1'), findsNothing);
      expect(
        find.bySemanticsLabel('사당역, 승강기 1호기, 엘리베이터, 현재 정상 운행'),
        findsOneWidget,
      );
      expect(find.text('엘리베이터 이용 불가'), findsOneWidget);
      expect(find.text('다시 정상'), findsNothing);
    } finally {
      semanticsHandle.dispose();
    }
  });
}
