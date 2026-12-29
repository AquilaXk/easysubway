import 'dart:async';

import 'package:easysubway_mobile/accessible_design.dart';
import 'package:easysubway_mobile/core/ui/word_joiner_text.dart';
import 'package:easysubway_mobile/design_tokens.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
import 'package:easysubway_mobile/features/realtime/realtime_repository.dart';
import 'package:easysubway_mobile/features/stations/application/station_detail_controller.dart';
import 'package:easysubway_mobile/features/stations/domain/station_direction_context.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_body.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_screen.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_realtime_summary.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

const _line2 = StationSearchLine(
  id: 'seoul-2',
  name: '수도권 2호선',
  color: '#00A84D',
  stationCode: '226',
  platformInfo: StationPlatformInfo(
    platformType: '상대식',
    unloadDoor: 'RIGHT',
    oppositeCrossing: 'N',
    toiletGate: 'OUTSIDE',
  ),
);
const _line4 = StationSearchLine(
  id: 'seoul-4',
  name: '수도권 4호선',
  color: '#00A5DE',
  stationCode: '433',
  platformInfo: StationPlatformInfo(
    platformType: '섬식',
    unloadDoor: 'LEFT',
    oppositeCrossing: 'Y',
    toiletGate: 'BOTH',
  ),
);

const _sadang = StationDetail(
  id: 'station-sadang',
  nameKo: '사당',
  nameEn: 'Sadang',
  region: '수도권',
  dataQualityLevel: 'LEVEL_1',
  lastVerifiedAt: '2026-09-27',
  latitude: 37.4766,
  longitude: 126.9816,
  lines: [_line2, _line4],
  contacts: [
    StationContact(
      lineId: 'seoul-2',
      lineName: '수도권 2호선',
      phone: '02-6110-0226',
    ),
  ],
);

const _exit = StationExitInfo(
  id: 'exit-1',
  stationId: 'station-sadang',
  exitNumber: '1',
  name: '1번 출구',
  description: '방배종합사회복지관, 예술의전당 방면',
  hasElevatorConnection: true,
  hasStairOnlyPath: StairOnlyPathStatus.unknown,
  dataConfidence: 'HIGH',
  lastVerifiedAt: '2026-09-27',
  nearbyDoorHint: '방배 방면 3-3, 낙성대 방면 8-1',
);

const _elevator = StationFacilityInfo(
  id: 'facility-ev-1',
  stationId: 'station-sadang',
  exitId: 'exit-1',
  type: 'ELEVATOR',
  name: '사당역 ELEVATOR 1',
  floorFrom: 'B1',
  floorTo: '1F',
  description: '9,10번출구사이',
  status: 'NORMAL',
  dataConfidence: 'HIGH',
  lastUpdatedAt: '2026-09-27',
);

const _snapshot = RealtimeSnapshot(
  status: RealtimeSnapshotStatus.fresh,
  receivedAt: '2026-12-18T05:14:00Z',
  arrivals: [
    RealtimeArrival(
      lineId: 'seoul-2',
      stationName: '사당',
      destination: '성수(외선)',
      direction: '외선',
      trainNo: '2026',
      message: '전역 출발',
      etaSeconds: 210,
    ),
    RealtimeArrival(
      lineId: 'seoul-2',
      stationName: '사당',
      destination: '성수(내선)',
      direction: '내선',
      trainNo: '2027',
      message: '전역 출발',
      etaSeconds: 436,
    ),
  ],
);

const _directionContexts = {
  'seoul-2': StationDirectionContext(previousStation: '방배', nextStation: '낙성대'),
  'seoul-4': StationDirectionContext(
    previousStation: '총신대입구(이수)',
    nextStation: '남태령',
  ),
};

Future<void> _pumpBody(
  WidgetTester tester, {
  StationDetail detail = _sadang,
  List<StationExitInfo> exits = const [_exit],
  List<StationFacilityInfo> facilities = const [_elevator],
  RealtimeSnapshot snapshot = _snapshot,
  StationFavoriteToggleController? favoriteController,
}) async {
  tester.view.physicalSize = const Size(800, 3200);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: StationDetailBody(
          state: StationDetailState(
            status: StationDetailStatus.success,
            detail: detail,
            exits: exits,
            facilities: facilities,
            realtimeSnapshot: snapshot,
            realtimeDirectionContexts: _directionContexts,
          ),
          onRetryRealtime: () {},
          onOpenFacilityReport: (_) async {},
          favoriteController: favoriteController,
          mapPreviewBuilder:
              ({
                required station,
                required exits,
                required selectedExitId,
                required onOpenSelected,
              }) => const SizedBox(height: 144),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('상단 호선 칩·실시간 배지·새로고침·닫기가 있고 칩을 바꾸면 호선 문맥이 바뀐다', (tester) async {
    final realtime = _PerLineRealtimeRepository();
    final mapRepository = _AdaptiveNetworkMapRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: StationDetailScreen(
          repository: _SadangStationRepository(),
          realtimeRepository: realtime,
          networkMapRepository: mapRepository,
          stationId: 'station-sadang',
          enableRealtimePolling: false,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('stationDetailAppBar')), findsOneWidget);
    expect(
      find.byKey(const Key('stationLineBadgeTab-seoul-2')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('stationLineBadgeTab-seoul-4')),
      findsOneWidget,
    );
    expect(find.text('실시간'), findsOneWidget);
    expect(find.byKey(const Key('stationDetailRefreshButton')), findsOneWidget);
    expect(find.byKey(const Key('stationDetailCloseButton')), findsOneWidget);

    // 2호선 기본 문맥
    expect(find.text('방배'), findsOneWidget);
    expect(find.text('낙성대'), findsOneWidget);
    expect(find.text('성수(외선)행'), findsOneWidget);

    final callsBeforeRefresh = realtime.callCount;
    await tester.tap(find.byKey(const Key('stationDetailRefreshButton')));
    await tester.pumpAndSettle();
    expect(realtime.callCount, greaterThan(callsBeforeRefresh));

    // 4호선 칩으로 문맥 바꾸기
    await tester.tap(find.byKey(const Key('stationLineBadgeTab-seoul-4')));
    await tester.pumpAndSettle();
    expect(find.text('총신대입구(이수)'), findsOneWidget);
    expect(find.text('남태령'), findsOneWidget);
    expect(find.text('성수(외선)행'), findsNothing);
    expect(find.text('불암산행'), findsOneWidget);

    // 선택한 호선 문맥이 시간표 진입에도 이어진다.
    await tester.tap(find.byKey(const Key('stationTimetableButton')));
    await tester.pumpAndSettle();
    final selectedChip = tester.widget<ChoiceChip>(
      find.byKey(const Key('stationTimetableLine-seoul-4')),
    );
    expect(selectedChip.selected, isTrue);
  });

  testWidgets('상단 실시간 배지는 흰 바탕에 빨강 테두리·빨강 글자다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: StationDetailScreen(
          repository: _SadangStationRepository(),
          realtimeRepository: _PerLineRealtimeRepository(),
          networkMapRepository: _AdaptiveNetworkMapRepository(),
          stationId: 'station-sadang',
          enableRealtimePolling: false,
        ),
      ),
    );
    await tester.pumpAndSettle();

    final badge = tester.widget<Container>(
      find.byKey(const Key('stationDetailStatusBadge')),
    );
    final shape = badge.decoration! as ShapeDecoration;
    final border = shape.shape as RoundedRectangleBorder;
    expect(shape.color, EasySubwayPalette.light.surface);
    expect(border.side.color, EasySubwayPalette.light.danger);
    final label = tester.widget<Text>(
      find.descendant(
        of: find.byKey(const Key('stationDetailStatusBadge')),
        matching: find.text('실시간'),
      ),
    );
    expect(label.style?.color, EasySubwayPalette.light.danger);
  });

  testWidgets('상단 상태 배지는 RealtimeSnapshotStatus 5종을 서로 다른 문구·색으로 구분한다', (
    tester,
  ) async {
    final cases = <(RealtimeSnapshot, String, Color, Color)>[
      (
        const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: '2026-12-18T05:14:00Z',
        ),
        '실시간',
        EasySubwayPalette.light.danger,
        EasySubwayPalette.light.surface,
      ),
      (
        const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.stale,
          receivedAt: '2026-12-18T05:14:00Z',
        ),
        '최근 도착 정보',
        EasySubwayPalette.light.warn,
        EasySubwayPalette.light.statusWarningSurface,
      ),
      (
        const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.unsupported,
          message: '이 역·노선은 실시간 도착 정보를 지원하지 않습니다. 시간표를 확인해 주세요.',
        ),
        '시간표',
        EasySubwayPalette.light.secondaryText,
        EasySubwayPalette.light.surface,
      ),
      (
        const RealtimeSnapshot.unavailable(),
        '실시간 정보 없음',
        EasySubwayPalette.light.secondaryText,
        EasySubwayPalette.light.surface,
      ),
    ];

    for (final (snapshot, expectedLabel, expectedTextColor, expectedFill)
        in cases) {
      await tester.pumpWidget(
        MaterialApp(
          home: StationDetailScreen(
            key: ValueKey('station-detail-${snapshot.status.name}'),
            repository: _SadangStationRepository(),
            realtimeRepository: _FixedStatusRealtimeRepository(snapshot),
            networkMapRepository: _AdaptiveNetworkMapRepository(),
            stationId: 'station-sadang',
            enableRealtimePolling: false,
          ),
        ),
      );
      await tester.pumpAndSettle();

      final badgeFinder = find.byKey(const Key('stationDetailStatusBadge'));
      final badge = tester.widget<Container>(badgeFinder);
      final shape = badge.decoration! as ShapeDecoration;
      expect(shape.color, expectedFill, reason: snapshot.status.name);
      final label = tester.widget<Text>(
        find.descendant(of: badgeFinder, matching: find.text(expectedLabel)),
      );
      expect(
        label.style?.color,
        expectedTextColor,
        reason: snapshot.status.name,
      );
      if (snapshot.status != RealtimeSnapshotStatus.fresh) {
        expect(
          find.descendant(of: badgeFinder, matching: find.text('실시간')),
          findsNothing,
          reason: '${snapshot.status.name} must not show live badge',
        );
      }
    }

    // loading 상태: 완료되지 않은 Future 동안 "불러오는 중" 배지를 표시한다.
    final pending = _PendingRealtimeRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: StationDetailScreen(
          key: const ValueKey('station-detail-loading'),
          repository: _SadangStationRepository(),
          realtimeRepository: pending,
          networkMapRepository: _AdaptiveNetworkMapRepository(),
          stationId: 'station-sadang',
          enableRealtimePolling: false,
        ),
      ),
    );
    await tester.pump();
    await tester.pump();

    final badgeFinder = find.byKey(const Key('stationDetailStatusBadge'));
    expect(
      find.descendant(of: badgeFinder, matching: find.text('불러오는 중')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: badgeFinder, matching: find.text('실시간')),
      findsNothing,
    );
  });

  testWidgets('방향 바 가운데 캡슐은 선택 호선 마크를 보여 주고 호선을 바꾸면 마크도 바뀐다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: StationDetailScreen(
          repository: _SadangStationRepository(),
          realtimeRepository: _PerLineRealtimeRepository(),
          networkMapRepository: _AdaptiveNetworkMapRepository(),
          stationId: 'station-sadang',
          enableRealtimePolling: false,
        ),
      ),
    );
    await tester.pumpAndSettle();

    final bar = find.byKey(const Key('stationDetailDirectionBar'));
    expect(
      find.descendant(
        of: bar,
        matching: find.byKey(const Key('stationLineBadge-seoul-2')),
      ),
      findsOneWidget,
    );

    await tester.tap(find.byKey(const Key('stationLineBadgeTab-seoul-4')));
    await tester.pumpAndSettle();
    expect(
      find.descendant(
        of: bar,
        matching: find.byKey(const Key('stationLineBadge-seoul-4')),
      ),
      findsOneWidget,
    );
  });

  testWidgets('액션 줄은 모서리를 둥글게 하고 출발은 보조 면, 도착은 강조 면으로 구분한다', (tester) async {
    await _pumpBody(
      tester,
      favoriteController: StationFavoriteToggleController(
        repository: _FavoriteRepository(),
        stationId: 'station-sadang',
        initiallyFavorite: false,
      ),
    );

    final row = find.byKey(const Key('stationDetailActionRow'));
    final material = tester.widget<Material>(row);
    final shape = material.shape! as RoundedRectangleBorder;
    expect(shape.borderRadius, BorderRadius.circular(EasySubwayRadius.control));
    final origin = tester.widget<Material>(
      find
          .ancestor(
            of: find.byKey(const Key('stationDetailSetOriginButton')),
            matching: find.byType(Material),
          )
          .first,
    );
    final destination = tester.widget<Material>(
      find
          .ancestor(
            of: find.byKey(const Key('stationDetailSetDestinationButton')),
            matching: find.byType(Material),
          )
          .first,
    );
    expect(origin.color, EasySubwayPalette.light.interactionSecondarySurface);
    expect(destination.color, EasySubwayPalette.light.accent);
  });

  testWidgets('방향 바 아래 실시간 2열 텍스트 뒤 액션 4칸, 출구, 시설, 주소·전화 순서다', (tester) async {
    await _pumpBody(
      tester,
      favoriteController: StationFavoriteToggleController(
        repository: _FavoriteRepository(),
        stationId: 'station-sadang',
        initiallyFavorite: false,
      ),
    );

    expect(find.text('지금 열차'), findsNothing);
    expect(find.text('도착 정보'), findsNothing);
    expect(find.text('전체 시간표'), findsNothing);
    expect(find.text('첫차·막차'), findsNothing);
    expect(find.text('역정보'), findsNothing);

    final directionTop = tester
        .getTopLeft(find.byKey(const Key('stationDetailDirectionBar')))
        .dy;
    final realtimeTop = tester
        .getTopLeft(find.byType(StationRealtimeSummary))
        .dy;
    final actionRow = find.byKey(const Key('stationDetailActionRow'));
    expect(actionRow, findsOneWidget);
    final actionTop = tester.getTopLeft(actionRow).dy;
    final exitTop = tester.getTopLeft(find.text('출구정보')).dy;
    final facilityTop = tester.getTopLeft(find.text('시설정보')).dy;
    final contactTop = tester.getTopLeft(find.text('주소 및 전화번호')).dy;
    expect(directionTop, lessThan(realtimeTop));
    expect(realtimeTop, lessThan(actionTop));
    expect(actionTop, lessThan(exitTop));
    expect(exitTop, lessThan(facilityTop));
    expect(facilityTop, lessThan(contactTop));

    // 액션 줄은 4칸이 한 줄이고 저장은 별 아이콘만 보인다.
    final origin = find.byKey(const Key('stationDetailSetOriginButton'));
    final destination = find.byKey(
      const Key('stationDetailSetDestinationButton'),
    );
    final timetable = find.byKey(const Key('stationTimetableButton'));
    final favorite = find.byKey(const Key('stationFavoriteToggleButton'));
    expect(find.text('출발'), findsOneWidget);
    expect(find.text('도착'), findsOneWidget);
    expect(find.text('시간표'), findsOneWidget);
    expect(origin, findsOneWidget);
    expect(destination, findsOneWidget);
    expect(timetable, findsOneWidget);
    expect(favorite, findsOneWidget);
    final tops = [
      tester.getTopLeft(origin).dy,
      tester.getTopLeft(destination).dy,
      tester.getTopLeft(timetable).dy,
      tester.getTopLeft(favorite).dy,
    ];
    for (final top in tops.skip(1)) {
      expect(top, closeTo(tops.first, 1.0));
    }
    expect(
      find.descendant(of: favorite, matching: find.text('저장')),
      findsNothing,
    );
    expect(find.bySemanticsLabel('사당역 즐겨찾기 저장'), findsOneWidget);

    // 실시간은 제목·카드 없이 두 열로 나뉘고 도착 시간과 기준 시각을 함께 보여 준다.
    expect(find.text('성수(외선)행'), findsOneWidget);
    expect(find.text('성수(내선)행'), findsOneWidget);
    expect(find.text('3분 30초'), findsOneWidget);
    expect(find.text('7분 16초'), findsOneWidget);
    expect(find.text('오후 2:14 기준'), findsOneWidget);
    expect(
      find.byKey(const Key('stationRealtimeColumnDivider')),
      findsOneWidget,
    );
    expect(tester.takeException(), isNull);

    // 공식 원천 platform_info 값(2호선 상대식/RIGHT/N, 화장실 밖)과 시설 정보 순서
    expect(find.text(keepWordsWholeIfSpaced('승강장 양쪽')), findsOneWidget);
    expect(find.text(keepWordsWholeIfSpaced('내리는 문 오른쪽')), findsOneWidget);
    expect(find.text(keepWordsWholeIfSpaced('화장실 개찰구 밖')), findsOneWidget);
    expect(find.text(keepWordsWholeIfSpaced('반대편 이동 불가능')), findsOneWidget);
    expect(find.byKey(const Key('stationFacilityDivider')), findsOneWidget);
    expect(find.byKey(const Key('stationFacilitySummary')), findsOneWidget);
    expect(
      tester
          .widget<Text>(find.byKey(const Key('stationFacilitySummary')))
          .textSpan!
          .toPlainText()
          .replaceAll('\u2060', ''),
      '엘리베이터',
    );
    expect(find.text('편의시설'), findsNothing);
    expect(find.text('교통약자정보'), findsNothing);
    expect(find.text('역 안 이동'), findsNothing);
  });

  testWidgets('공식 platformInfo 응답의 승강장·내리는 문·반대편·화장실을 시설정보에 채운다', (
    tester,
  ) async {
    final detail = StationDetail.fromJson(const {
      'id': 'station-sadang',
      'nameKo': '사당',
      'nameEn': 'Sadang',
      'region': '수도권',
      'dataQualityLevel': 'LEVEL_1',
      'lastVerifiedAt': '2026-09-27',
      'latitude': 37.4766,
      'longitude': 126.9816,
      'lines': [
        {
          'id': 'seoul-2',
          'name': '수도권 2호선',
          'color': '#00A84D',
          'stationCode': '226',
          'platformInfo':
              '{"oppositeCrossing":"N","platformType":"상대식","screenDoor":"Y","safetyGap":"Y","unloadDoor":"RIGHT","toiletGate":"OUTSIDE"}',
        },
      ],
    });

    await _pumpBody(
      tester,
      detail: detail,
      exits: const [_exit],
      facilities: const [_elevator],
    );

    expect(find.text(keepWordsWholeIfSpaced('승강장 양쪽')), findsOneWidget);
    expect(find.text(keepWordsWholeIfSpaced('내리는 문 오른쪽')), findsOneWidget);
    expect(find.text(keepWordsWholeIfSpaced('반대편 이동 불가능')), findsOneWidget);
    expect(find.text(keepWordsWholeIfSpaced('화장실 개찰구 밖')), findsOneWidget);
    expect(find.text('-'), findsNothing);
  });

  testWidgets('호선 칩을 바꾸면 시설정보 승강장·내리는 문·반대편도 선택 호선 값으로 바뀐다', (tester) async {
    tester.view.physicalSize = const Size(800, 3200);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        home: StationDetailScreen(
          repository: _PlatformStationRepository(),
          realtimeRepository: _PerLineRealtimeRepository(),
          networkMapRepository: _AdaptiveNetworkMapRepository(),
          stationId: 'station-sadang',
          enableRealtimePolling: false,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text(keepWordsWholeIfSpaced('승강장 양쪽')), findsOneWidget);
    expect(find.text(keepWordsWholeIfSpaced('내리는 문 오른쪽')), findsOneWidget);
    expect(find.text(keepWordsWholeIfSpaced('반대편 이동 불가능')), findsOneWidget);
    expect(find.text(keepWordsWholeIfSpaced('화장실 개찰구 밖')), findsOneWidget);

    await tester.tap(find.byKey(const Key('stationLineBadgeTab-seoul-4')));
    await tester.pumpAndSettle();

    expect(find.text(keepWordsWholeIfSpaced('승강장 중앙')), findsOneWidget);
    expect(find.text(keepWordsWholeIfSpaced('내리는 문 왼쪽')), findsOneWidget);
    expect(find.text(keepWordsWholeIfSpaced('반대편 이동 가능')), findsOneWidget);
    expect(find.text(keepWordsWholeIfSpaced('화장실 개찰구 안/밖')), findsOneWidget);
    expect(find.text(keepWordsWholeIfSpaced('승강장 양쪽')), findsNothing);
  });

  testWidgets('실시간 제공자 오류는 고정 오류 블록과 다시 시도 버튼 없이 안내 문구를 보여 준다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StationDetailBody(
            state: const StationDetailState(
              status: StationDetailStatus.success,
              detail: _sadang,
              realtimeSnapshot: RealtimeSnapshot.unavailable(),
              realtimeDirectionContexts: _directionContexts,
            ),
            onRetryRealtime: () {},
            onOpenFacilityReport: (_) async {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('지금 열차'), findsNothing);
    expect(find.text('실시간 정보 확인 불가'), findsNothing);
    expect(find.byKey(const Key('stationRealtimeRetryButton')), findsNothing);
    expect(
      find.text('실시간 정보를 불러오지 못했어요. 역 정보와 경로 검색은 계속 제공합니다.'),
      findsOneWidget,
    );
  });
}

class _SadangStationRepository implements StationSearchRepository {
  @override
  Future<StationDetail> getStationDetail(String stationId) async => _sadang;

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) async =>
      const [];

  @override
  Future<List<StationFacilityInfo>> listStationFacilities(
    String stationId,
  ) async => const [_elevator];

  @override
  Future<List<StationSearchResult>> searchStations(
    String query, {
    String? region,
  }) async => const [];

  @override
  Future<List<StationSearchResult>> searchNearbyStations(
    CurrentLocation location, {
    int radiusMeters = 2000,
    int limit = 10,
  }) async => const [];
}

class _PlatformStationRepository implements StationSearchRepository {
  @override
  Future<StationDetail> getStationDetail(String stationId) async {
    return StationDetail.fromJson(const {
      'id': 'station-sadang',
      'nameKo': '사당',
      'nameEn': 'Sadang',
      'region': '수도권',
      'dataQualityLevel': 'LEVEL_1',
      'lastVerifiedAt': '2026-09-27',
      'latitude': 37.4766,
      'longitude': 126.9816,
      'lines': [
        {
          'id': 'seoul-2',
          'name': '수도권 2호선',
          'color': '#00A84D',
          'stationCode': '226',
          'platformInfo':
              '{"oppositeCrossing":"N","platformType":"상대식","screenDoor":"Y","safetyGap":"Y","unloadDoor":"RIGHT","toiletGate":"OUTSIDE"}',
        },
        {
          'id': 'seoul-4',
          'name': '수도권 4호선',
          'color': '#00A5DE',
          'stationCode': '433',
          'platformInfo':
              '{"oppositeCrossing":"Y","platformType":"섬식","screenDoor":"Y","safetyGap":"Y","unloadDoor":"LEFT","toiletGate":"BOTH"}',
        },
      ],
    });
  }

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) async =>
      const [_exit];

  @override
  Future<List<StationFacilityInfo>> listStationFacilities(
    String stationId,
  ) async => const [_elevator];

  @override
  Future<List<StationSearchResult>> searchStations(
    String query, {
    String? region,
  }) async => const [];

  @override
  Future<List<StationSearchResult>> searchNearbyStations(
    CurrentLocation location, {
    int radiusMeters = 2000,
    int limit = 10,
  }) async => const [];
}

class _FixedStatusRealtimeRepository implements RealtimeRepository {
  const _FixedStatusRealtimeRepository(this.snapshot);

  final RealtimeSnapshot snapshot;

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async =>
      snapshot;
}

class _PendingRealtimeRepository implements RealtimeRepository {
  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) =>
      Completer<RealtimeSnapshot>().future;
}

class _PerLineRealtimeRepository implements RealtimeRepository {
  int callCount = 0;

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async {
    callCount++;
    if (query.lineId == 'seoul-4') {
      return const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: '2026-12-18T05:14:00Z',
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-4',
            stationName: '사당',
            destination: '불암산행',
            direction: '상행',
            trainNo: '4012',
            message: '전역 출발',
            etaSeconds: 120,
          ),
        ],
      );
    }
    return _snapshot;
  }
}

class _AdaptiveNetworkMapRepository implements NetworkMapRepository {
  @override
  Future<NetworkMapData> getNetworkMap({String? region, String? lineId}) async {
    NetworkMapStation station(
      String id,
      String nameKo,
      String lineId,
      int sequence,
    ) {
      return NetworkMapStation(
        id: id,
        nameKo: nameKo,
        nameEn: nameKo,
        region: '수도권',
        lineId: lineId,
        stationCode: '$sequence',
        sequence: sequence,
        position: const NetworkMapPosition(
          x: 0,
          y: 0,
          labelDx: 0,
          labelDy: 0,
          upPath: '',
          downPath: '',
          sourceId: 'fixture',
        ),
      );
    }

    return NetworkMapData(
      regions: const [NetworkMapRegion(name: '수도권')],
      selectedRegion: '수도권',
      lines: const [
        NetworkMapLine(
          id: 'seoul-2',
          name: '수도권 2호선',
          color: '#00A84D',
          region: '수도권',
        ),
        NetworkMapLine(
          id: 'seoul-4',
          name: '수도권 4호선',
          color: '#00A5DE',
          region: '수도권',
        ),
      ],
      stations: [
        station('station-nakseongdae', '낙성대', 'seoul-2', 18),
        station('station-sadang', '사당', 'seoul-2', 19),
        station('station-bangbae', '방배', 'seoul-2', 20),
        station('station-chongsin', '총신대입구(이수)', 'seoul-4', 27),
        station('station-sadang', '사당', 'seoul-4', 28),
        station('station-namtaeryeong', '남태령', 'seoul-4', 29),
      ],
      edges: const [
        NetworkMapEdge(
          id: 'edge-2a',
          lineId: 'seoul-2',
          fromStationId: 'station-bangbae',
          toStationId: 'station-sadang',
          accessibilityStatus: 'AVAILABLE',
          reliabilityScore: 100,
        ),
        NetworkMapEdge(
          id: 'edge-2b',
          lineId: 'seoul-2',
          fromStationId: 'station-sadang',
          toStationId: 'station-nakseongdae',
          accessibilityStatus: 'AVAILABLE',
          reliabilityScore: 100,
        ),
        NetworkMapEdge(
          id: 'edge-4a',
          lineId: 'seoul-4',
          fromStationId: 'station-chongsin',
          toStationId: 'station-sadang',
          accessibilityStatus: 'AVAILABLE',
          reliabilityScore: 100,
        ),
        NetworkMapEdge(
          id: 'edge-4b',
          lineId: 'seoul-4',
          fromStationId: 'station-sadang',
          toStationId: 'station-namtaeryeong',
          accessibilityStatus: 'AVAILABLE',
          reliabilityScore: 100,
        ),
      ],
      positionSources: const [],
    );
  }
}

class _FavoriteRepository implements FavoriteStationRepository {
  final List<FavoriteStation> _favorites = [];

  @override
  Future<List<FavoriteStation>> listFavoriteStations() async => [..._favorites];

  @override
  Future<FavoriteStation> saveFavoriteStation(
    String stationId, {
    String? lineId,
  }) async {
    const favorite = FavoriteStation(
      userId: 'local',
      stationId: 'station-sadang',
      nameKo: '사당',
      nameEn: 'Sadang',
      region: '수도권',
      dataQualityLevel: 'LEVEL_1',
      lastVerifiedAt: '2026-09-27',
      lines: [_line2],
      addedAt: '2026-12-18',
    );
    _favorites.add(favorite);
    return favorite;
  }

  @override
  Future<void> removeFavoriteStation(String stationId, {String? lineId}) async {
    _favorites.removeWhere((item) => item.stationId == stationId);
  }
}
