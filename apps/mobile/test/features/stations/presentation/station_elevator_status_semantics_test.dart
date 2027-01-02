import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/features/stations/application/station_detail_controller.dart';
import 'package:easysubway_mobile/features/stations/data/drift_station_repository.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_body.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../../user_copy_guard.dart';

class _FakeStatusRepository implements StationFacilityStatusRepository {
  const _FakeStatusRepository(this.statuses);

  final List<StationFacilityStatusInfo> statuses;

  @override
  Future<List<StationFacilityStatusInfo>> listStationFacilityStatuses(
    String stationId,
  ) async => statuses;
}

/// 엘리베이터 가동 상태가 요약 항목의 화면 낭독기 라벨로 읽히는지 고정한다(#464).
class _ElevatorStatusContract {
  const _ElevatorStatusContract(this.status, this.label);

  final String status;
  final Pattern label;
}

const _contracts = <_ElevatorStatusContract>[
  _ElevatorStatusContract('BROKEN', '엘리베이터 고장'),
  _ElevatorStatusContract('UNDER_CONSTRUCTION', '엘리베이터 점검 중'),
  _ElevatorStatusContract('NORMAL', '엘리베이터'),
];

void main() {
  const station = StationDetail(
    id: 'station-gangnam',
    nameKo: '강남',
    nameEn: 'Gangnam',
    region: '수도권',
    dataQualityLevel: 'VERIFIED',
    lastVerifiedAt: '2026-08-12T00:00:00Z',
    lines: [
      StationSearchLine(
        id: 'seoul-2',
        name: '수도권 2호선',
        color: '#00A84D',
        stationCode: '222',
      ),
    ],
  );

  for (final contract in _contracts) {
    testWidgets('엘리베이터 ${contract.status} 상태가 낭독 라벨로 읽힌다', (tester) async {
      final semantics = tester.ensureSemantics();
      try {
        await tester.pumpWidget(
          MaterialApp(
            home: Scaffold(
              body: StationDetailBody(
                state: StationDetailState(
                  status: StationDetailStatus.success,
                  detail: station,
                  facilities: [
                    StationFacilityInfo(
                      id: 'facility-elevator-1',
                      stationId: station.id,
                      exitId: 'exit-1',
                      type: 'ELEVATOR',
                      name: '1번 출구 엘리베이터',
                      floorFrom: 'B1',
                      floorTo: '1F',
                      description: '1번 출구',
                      status: contract.status,
                      dataConfidence: 'HIGH',
                      lastUpdatedAt: '2026-06-12',
                    ),
                  ],
                ),
                onRetryRealtime: () {},
                onOpenFacilityReport: (_) async {},
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.bySemanticsLabel(contract.label), findsOneWidget);
        expectNoForbiddenUserCopy(tester);
      } finally {
        semantics.dispose();
      }
    });
  }

  testWidgets(
    'Drift 저장소의 미매칭 실시간 smrt-elev 고장은 역 요약에 고장을 표시하되 출구 카드에 오매칭하지 않는다',
    (tester) async {
      tester.view.physicalSize = const Size(412, 1600);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);

      late CatalogDatabase database;
      late StationDetail detail;
      late List<StationExitInfo> exits;
      late List<StationFacilityInfo> facilities;

      await tester.runAsync(() async {
        database = CatalogDatabase.memory();
        await database.seedBaselineIfEmpty();
        final repo = DriftStationRepository(
          database: database,
          facilityStatusRepository: const _FakeStatusRepository([
            StationFacilityStatusInfo(
              facilityId: 'smrt-elev:0424:4:충무로 방면1-1,회현 방면10-4',
              status: 'BROKEN',
              statusOrigin: 'REALTIME',
            ),
            StationFacilityStatusInfo(
              facilityId: 'smrt-elev:0424:4:1번 출입구',
              status: 'NORMAL',
              statusOrigin: 'REALTIME',
            ),
          ]),
        );
        detail = await repo.getStationDetail('station-sangnoksu');
        exits = await repo.listStationExits('station-sangnoksu');
        facilities = await repo.listStationFacilities('station-sangnoksu');
      });
      addTearDown(() async {
        await tester.runAsync(database.close);
      });

      final semantics = tester.ensureSemantics();
      try {
        await tester.pumpWidget(
          MaterialApp(
            home: Scaffold(
              body: StationDetailBody(
                state: StationDetailState(
                  status: StationDetailStatus.success,
                  detail: detail,
                  exits: exits,
                  facilities: facilities,
                ),
                showRealtimeSection: false,
                onRetryRealtime: () {},
                onOpenFacilityReport: (_) async {},
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.bySemanticsLabel(RegExp(r'엘리베이터 고장')), findsOneWidget);
        expect(
          find.byKey(const Key('stationExitOutageAlert-exit-sangnoksu-1')),
          findsNothing,
        );
        expectNoForbiddenUserCopy(tester);
      } finally {
        semantics.dispose();
      }
    },
  );

  testWidgets('Drift 저장소의 미매칭 실시간 smrt-elev 정상 상태는 고장 문구를 표시하지 않는다', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(412, 1600);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    late CatalogDatabase database;
    late StationDetail detail;
    late List<StationExitInfo> exits;
    late List<StationFacilityInfo> facilities;

    await tester.runAsync(() async {
      database = CatalogDatabase.memory();
      await database.seedBaselineIfEmpty();
      final repo = DriftStationRepository(
        database: database,
        facilityStatusRepository: const _FakeStatusRepository([
          StationFacilityStatusInfo(
            facilityId: 'smrt-elev:0424:4:1번 출입구',
            status: 'NORMAL',
            statusOrigin: 'REALTIME',
          ),
        ]),
      );
      detail = await repo.getStationDetail('station-sangnoksu');
      exits = await repo.listStationExits('station-sangnoksu');
      facilities = await repo.listStationFacilities('station-sangnoksu');
    });
    addTearDown(() async {
      await tester.runAsync(database.close);
    });

    final semantics = tester.ensureSemantics();
    try {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: StationDetailBody(
              state: StationDetailState(
                status: StationDetailStatus.success,
                detail: detail,
                exits: exits,
                facilities: facilities,
              ),
              showRealtimeSection: false,
              onRetryRealtime: () {},
              onOpenFacilityReport: (_) async {},
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.bySemanticsLabel(RegExp(r'엘리베이터 고장')), findsNothing);
      expect(find.bySemanticsLabel('엘리베이터'), findsOneWidget);
      expectNoForbiddenUserCopy(tester);
    } finally {
      semantics.dispose();
    }
  });
}
