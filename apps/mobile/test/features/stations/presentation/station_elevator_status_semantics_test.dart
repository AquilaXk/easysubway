import 'package:easysubway_mobile/features/stations/application/station_detail_controller.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_body.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../../user_copy_guard.dart';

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
}
