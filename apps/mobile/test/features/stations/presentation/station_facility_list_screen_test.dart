import 'dart:async';

import 'package:easysubway_mobile/core/ui/word_joiner_text.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_target.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_facility_detail_screen.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_facility_list_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

const _station = StationDetail(
  id: 'station-gangnam',
  nameKo: '강남',
  nameEn: 'Gangnam',
  region: '수도권',
  dataQualityLevel: 'VERIFIED',
  lastVerifiedAt: '2026-12-23T00:00:00Z',
  lines: [],
);

StationFacilityInfo _escalator(int unit) => StationFacilityInfo(
  id: 'facility-escalator-$unit',
  stationId: _station.id,
  exitId: '',
  type: 'ESCALATOR',
  name: '강남역 ESCALATOR $unit',
  floorFrom: '',
  floorTo: '',
  description: '$unit번 출구 근처',
  status: 'UNKNOWN',
  dataConfidence: 'HIGH',
  lastUpdatedAt: '2026-12-23',
);

void main() {
  testWidgets('같은 유형의 시설을 호기 숫자 순으로 구분선과 함께 보여 주고 상세로 연다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: StationFacilityListScreen(
          station: _station,
          title: '에스컬레이터',
          facilities: [
            _escalator(11),
            _escalator(2),
            _escalator(10),
            _escalator(3),
          ],
          onOpenFacilityReport: (_) async {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('stationFacilityListScreen')), findsOneWidget);
    expect(find.text(keepWordsWhole('에스컬레이터')), findsOneWidget);
    expect(find.byKey(const Key('facilityListBackButton')), findsOneWidget);
    expect(find.byKey(const Key('facilityListHeaderDivider')), findsOneWidget);
    expect(find.byType(Divider), findsNWidgets(3));

    final top = <String, double>{
      for (final unit in const [2, 3, 10, 11])
        '$unit': tester
            .getTopLeft(
              find.byKey(Key('stationFacilityCard-facility-escalator-$unit')),
            )
            .dy,
    };
    expect(top['2'], lessThan(top['3']!));
    expect(top['3'], lessThan(top['10']!));
    expect(top['10'], lessThan(top['11']!));

    await tester.tap(
      find.byKey(const Key('stationFacilityCard-facility-escalator-2')),
    );
    await tester.pumpAndSettle();
    expect(find.byType(FacilityDetailScreen), findsOneWidget);
    expect(find.text(keepWordsWhole('에스컬레이터 2호기')), findsOneWidget);
    expect(find.text(keepWordsWhole('2번 출구 근처')), findsOneWidget);
  });

  testWidgets('목록 화면을 띄운 뒤 제보하면 목록을 닫고 제보 대상을 넘긴다', (tester) async {
    FacilityReportTarget? reportedTarget;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: ElevatedButton(
                key: const Key('openFacilityList'),
                onPressed: () {
                  unawaited(
                    Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) => StationFacilityListScreen(
                          station: _station,
                          title: '엘리베이터',
                          facilities: const [
                            StationFacilityInfo(
                              id: 'facility-elevator-9',
                              stationId: 'station-gangnam',
                              exitId: '',
                              type: 'ELEVATOR',
                              name: '강남역 ELEVATOR 9',
                              floorFrom: '',
                              floorTo: '',
                              description: '9번 출구 앞',
                              status: 'NORMAL',
                              dataConfidence: 'HIGH',
                              lastUpdatedAt: '2026-12-23',
                            ),
                          ],
                          onOpenFacilityReport: (target) async {
                            reportedTarget = target;
                          },
                        ),
                      ),
                    ),
                  );
                },
                child: const Text('목록 열기'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('openFacilityList')));
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('stationFacilityCard-facility-elevator-9')),
    );
    await tester.pumpAndSettle();
    final reportButton = find.byKey(
      const Key('facilityDetailReportButton-facility-elevator-9'),
    );
    await tester.ensureVisible(reportButton);
    await tester.pumpAndSettle();
    await tester.tap(reportButton);
    await tester.pumpAndSettle();

    expect(reportedTarget, isNotNull);
    expect(reportedTarget!.facilityId, 'facility-elevator-9');
    expect(find.byKey(const Key('stationFacilityListScreen')), findsNothing);
    expect(find.byKey(const Key('openFacilityList')), findsOneWidget);
  });

  testWidgets('시설 행의 제보 버튼은 목록에 있는 시설의 역·시설 제보 대상으로 연결된다', (tester) async {
    FacilityReportTarget? reportedTarget;
    await tester.pumpWidget(
      MaterialApp(
        home: StationFacilityListScreen(
          station: _station,
          title: '엘리베이터',
          facilities: const [
            StationFacilityInfo(
              id: 'facility-elevator-1',
              stationId: 'station-gangnam',
              exitId: '',
              type: 'ELEVATOR',
              name: '강남역 ELEVATOR 1',
              floorFrom: 'B1',
              floorTo: '',
              description: '(B1) 상가층 2호선 연결 통로',
              status: 'NORMAL',
              dataConfidence: 'HIGH',
              lastUpdatedAt: '2026-12-23',
            ),
          ],
          onOpenFacilityReport: (target) async {
            reportedTarget = target;
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(
      find.byKey(const Key('stationFacilityCard-facility-elevator-1')),
    );
    await tester.pumpAndSettle();
    final reportButton = find.byKey(
      const Key('facilityDetailReportButton-facility-elevator-1'),
    );
    await tester.ensureVisible(reportButton);
    await tester.pumpAndSettle();
    await tester.tap(reportButton);
    await tester.pumpAndSettle();

    expect(reportedTarget, isNotNull);
    expect(reportedTarget!.stationId, 'station-gangnam');
    expect(reportedTarget!.facilityId, 'facility-elevator-1');
  });
}
