import 'package:easysubway_mobile/app/network_map_nearby_panel_composition.dart';
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/network_map/application/network_map_nearby_panel_state.dart';
import 'package:easysubway_mobile/features/network_map/domain/nearby_adjacent_stations.dart';
import 'package:easysubway_mobile/features/network_map/presentation/nearby_arrival_panel.dart';
import 'package:easysubway_mobile/features/network_map/presentation/nearby_timetable_panel.dart';
import 'package:easysubway_mobile/features/realtime/realtime_repository.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

const _line = StationSearchLine(
  id: 'seoul-2',
  name: '수도권 2호선',
  color: '#00A84D',
  stationCode: '212',
);

const _station = StationSearchResult(
  id: 'station-center',
  nameKo: '가운데',
  nameEn: 'Center',
  region: '수도권',
  dataQualityLevel: 'VERIFIED',
  lastVerifiedAt: '2026-12-22T00:00:00Z',
  lines: [_line],
);

const _adjacent = NearbyAdjacentStations(
  leftName: '건대입구',
  leftNameEn: 'Konkuk Univ.',
  rightName: '한양대',
  rightNameEn: 'Hanyang Univ.',
  leftStationId: 'station-left',
  rightStationId: 'station-right',
);

const _arrivalSnapshot = RealtimeSnapshot(
  status: RealtimeSnapshotStatus.fresh,
  receivedAt: '2026-12-22T00:01:00Z',
  arrivals: [
    RealtimeArrival(
      lineId: 'seoul-2',
      stationName: '가운데',
      destination: '성수',
      direction: '한양대 방면',
      trainNo: '2121',
      message: '',
      etaSeconds: 180,
    ),
  ],
);

const _timetable = StationTimetable(
  stationId: 'station-center',
  lineId: 'seoul-2',
  dayType: StationTimetableDayType.weekday,
  directions: [
    StationTimetableDirection(
      name: '한양대 방면',
      departures: [
        StationTimetableDeparture(
          directionName: '한양대 방면',
          seconds: 11 * 3600,
          destination: '성수',
        ),
      ],
    ),
  ],
);

Future<void> _pumpPanel(WidgetTester tester, Widget panel) async {
  await tester.pumpWidget(
    MaterialApp(
      locale: const Locale('en'),
      supportedLocales: AppLocalizations.supportedLocales,
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      home: Scaffold(body: panel),
    ),
  );
  await tester.pump();
}

void main() {
  final en = lookupAppLocalizations(const Locale('en'));
  final toLeft = en.realtimeDirectionToward('Konkuk Univ.');
  final toRight = en.realtimeDirectionToward('Hanyang Univ.');

  testWidgets('영어 로케일 실시간 패널은 원천 방면과 번역된 인접역을 같은 방향으로 묶는다', (tester) async {
    final content = buildNetworkMapNearbyPanelSuccessContent(
      results: const [_station],
      realtime: _arrivalSnapshot,
      l10n: en,
      selectedLineId: 'seoul-2',
      dataSource: NetworkMapNearbyPanelDataSource.realtime,
      timetable: null,
      adjacentStations: _adjacent,
    );
    await _pumpPanel(tester, content.dataPanel);

    expect(content.dataPanel, isA<NearbyArrivalPanel>());
    expect(find.text(toRight), findsOneWidget);
    expect(find.text(toLeft), findsOneWidget);
    expect(find.text(en.realtimeDirectionToward('한양대')), findsNothing);
    expect(
      tester.getTopLeft(find.text(toLeft)).dx,
      lessThan(tester.getTopLeft(find.text(toRight)).dx),
    );
  });

  testWidgets('영어 로케일 시간표 패널은 원천 방면을 번역된 인접역 이름으로 제목과 열에 배치한다', (tester) async {
    final content = buildNetworkMapNearbyPanelSuccessContent(
      results: const [_station],
      realtime: const RealtimeSnapshot(status: RealtimeSnapshotStatus.loading),
      l10n: en,
      selectedLineId: 'seoul-2',
      dataSource: NetworkMapNearbyPanelDataSource.timetable,
      timetable: _timetable,
      adjacentStations: _adjacent,
      now: DateTime.utc(2026, 12, 22, 1),
    );
    await _pumpPanel(tester, content.dataPanel);

    expect(content.dataPanel, isA<NearbyTimetablePanel>());
    expect(find.text(toRight), findsOneWidget);
    expect(find.text(toLeft), findsOneWidget);
    expect(find.text(en.realtimeDirectionToward('한양대')), findsNothing);
    expect(
      tester.getTopLeft(find.text(toLeft)).dx,
      lessThan(tester.getTopLeft(find.text(toRight)).dx),
    );
  });
}
