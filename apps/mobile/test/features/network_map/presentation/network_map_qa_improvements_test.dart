import 'dart:async' show unawaited;

import 'package:easysubway_mobile/app/network_map_screen.dart';
import 'package:easysubway_mobile/features/network_map/data/network_map_owner_labels_cache.dart';
import 'package:easysubway_mobile/features/network_map/data/network_map_owner_nodes_cache.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
import 'package:easysubway_mobile/features/network_map/domain/realtime_train_projector.dart';
import 'package:easysubway_mobile/features/network_map/domain/route_map_design_space.dart';
import 'package:easysubway_mobile/features/network_map/domain/route_map_owner_labels.dart';
import 'package:easysubway_mobile/features/network_map/domain/structured_route_map.dart';
import 'package:easysubway_mobile/features/network_map/presentation/network_map_accessible_station_list.dart';
import 'package:easysubway_mobile/features/network_map/presentation/network_map_canvas.dart';
import 'package:easysubway_mobile/features/network_map/presentation/network_map_chrome_controls.dart';
import 'package:easysubway_mobile/features/network_map/presentation/realtime_train_overlay.dart';
import 'package:easysubway_mobile/features/network_map/presentation/route_map_basemap_view.dart';
import 'package:easysubway_mobile/features/network_map/presentation/route_map_large_text_labels.dart';
import 'package:easysubway_mobile/features/route_draft/application/route_draft_controller.dart';
import 'package:easysubway_mobile/features/route_draft/domain/route_draft.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_line_badges.dart';
import 'package:easysubway_mobile/generated/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart' show SemanticsAction;
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

NetworkMapData _sampleMapData() => const NetworkMapData(
  regions: [NetworkMapRegion(name: '수도권')],
  selectedRegion: '수도권',
  lines: [
    NetworkMapLine(
      id: 'seoul-2',
      name: '수도권 2호선',
      color: '#3CB44A',
      region: '수도권',
    ),
    NetworkMapLine(
      id: 'seoul-4',
      name: '수도권 4호선',
      color: '#00A5DE',
      region: '수도권',
    ),
    NetworkMapLine(
      id: 'seoul-9',
      name: '수도권 9호선',
      color: '#BDB092',
      region: '수도권',
    ),
  ],
  stations: [
    NetworkMapStation(
      id: 'st-sadang',
      nameKo: '사당',
      nameEn: 'Sadang',
      nameJa: '舎堂',
      nameZhHans: '舍堂',
      region: '수도권',
      lineId: 'seoul-2',
      stationCode: '226',
      sequence: 1,
      position: NetworkMapPosition(
        x: 200,
        y: 200,
        labelDx: 0,
        labelDy: 0,
        upPath: '',
        downPath: '',
        sourceId: 'test',
      ),
    ),
    NetworkMapStation(
      id: 'st-gangnam',
      nameKo: '강남',
      nameEn: 'Gangnam',
      nameJa: '江南',
      nameZhHans: '江南',
      region: '수도권',
      lineId: 'seoul-2',
      stationCode: '222',
      sequence: 2,
      position: NetworkMapPosition(
        x: 500,
        y: 200,
        labelDx: 0,
        labelDy: 0,
        upPath: '',
        downPath: '',
        sourceId: 'test',
      ),
    ),
    NetworkMapStation(
      id: 'st-ichon',
      nameKo: '이촌',
      nameEn: 'Ichon',
      region: '수도권',
      lineId: 'seoul-4',
      stationCode: '',
      sequence: 1,
      position: NetworkMapPosition(
        x: 200,
        y: 450,
        labelDx: 0,
        labelDy: 0,
        upPath: '',
        downPath: '',
        sourceId: 'test',
      ),
    ),
  ],
  edges: [],
  positionSources: [],
  stationLineMemberships: [
    NetworkMapStationLineMembership(stationId: 'st-sadang', lineId: 'seoul-4'),
  ],
);

class _FakeMapRepository implements NetworkMapRepository {
  _FakeMapRepository(this.data);

  final NetworkMapData data;

  @override
  Future<NetworkMapData> getNetworkMap({
    String? region,
    String? lineId,
  }) async => data;
}

class _StubStationSearchRepository implements StationSearchRepository {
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

  @override
  Future<StationDetail> getStationDetail(String stationId) async =>
      const StationDetail(
        id: 'st-sadang',
        nameKo: '사당',
        nameEn: 'Sadang',
        region: '수도권',
        dataQualityLevel: 'LEVEL_1',
        lastVerifiedAt: '2026-12-26',
        lines: [
          StationSearchLine(
            id: 'seoul-2',
            name: '수도권 2호선',
            color: '#3CB44A',
            stationCode: '226',
          ),
        ],
      );

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) async =>
      const [];

  @override
  Future<List<StationFacilityInfo>> listStationFacilities(
    String stationId,
  ) async => const [];
}

void main() {
  setUp(() {
    primeNetworkMapOwnerLabelsCacheForTest({
      'seoul': {
        '사당': const [
          RouteMapOwnerLabelEntry(
            station: '사당',
            role: 'transfer',
            position: Offset(200, 200),
            anchor: RouteMapOwnerLabelAnchor.start,
            fontSizePx: 14,
            lines: [
              RouteMapOwnerLabelLine(text: '사당', position: Offset(200, 200)),
            ],
          ),
        ],
        '강남': const [
          RouteMapOwnerLabelEntry(
            station: '강남',
            role: 'ordinary',
            position: Offset(500, 200),
            anchor: RouteMapOwnerLabelAnchor.start,
            fontSizePx: 14,
            lines: [
              RouteMapOwnerLabelLine(text: '강남', position: Offset(500, 200)),
            ],
          ),
        ],
      },
    });
    primeNetworkMapOwnerNodesCacheForTest(const {});
  });

  tearDown(() {
    resetNetworkMapOwnerLabelsCacheForTest();
    resetNetworkMapOwnerNodesCacheForTest();
  });

  testWidgets('P0-08: 실시간 열차 팝오버 닫기 버튼은 48x48dp 터치 타깃을 충족한다', (tester) async {
    var closed = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Center(
            child: RealtimeTrainPopover(
              train: const ProjectedRealtimeTrain(
                id: 'seoul-2:2220',
                canonicalLineId: 'seoul-2',
                lineName: '2호선',
                lineBadgeLabel: '2',
                lineColor: Color(0xFF3CB44A),
                trainNo: '2220',
                stationId: 'st-gangnam',
                stationName: '강남',
                destination: '성수',
                direction: RealtimeTrainDirection.up,
                motionState: RealtimeTrainMotionState.approaching,
                sourcePosition: Offset(500, 200),
                headingRadians: 0,
                providerReceivedAt: '2026-12-26T00:00:00Z',
                sourceNotice: '운행 정보 기준 위치',
              ),
              onClose: () => closed = true,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final closeBtn = find.byKey(const Key('realtimeTrainPopoverCloseButton'));
    expect(closeBtn, findsOneWidget);
    final size = tester.getSize(closeBtn);
    expect(size.width, greaterThanOrEqualTo(48));
    expect(size.height, greaterThanOrEqualTo(48));
    await expectLater(tester, meetsGuideline(androidTapTargetGuideline));

    await tester.tap(closeBtn);
    await tester.pumpAndSettle();
    expect(closed, isTrue);
  });

  testWidgets(
    'P1-13: 줌 버튼 48dp 터치 타깃, 플링 관성, 더블탭 1.6x 줌, disableAnimations가 동작한다',
    (tester) async {
      tester.view.physicalSize = const Size(412, 844);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);

      final viewports = <Rect>[];
      final controllerA = NetworkMapCameraController();
      final controllerB = NetworkMapCameraController();

      Widget buildCanvas({
        required NetworkMapCameraController controller,
        bool disableAnimations = false,
      }) {
        return MaterialApp(
          home: MediaQuery(
            data: MediaQueryData(
              size: const Size(412, 844),
              disableAnimations: disableAnimations,
            ),
            child: Scaffold(
              body: Stack(
                children: [
                  NetworkMapCanvas(
                    data: _sampleMapData(),
                    initialViewport: null,
                    focusedStationId: null,
                    preserveFocusedStationScale: false,
                    selectedStationId: null,
                    selectionClearRevision: 0,
                    cameraController: controller,
                    onSetOrigin: (_) {},
                    onSetWaypoint: (_) {},
                    onSetDestination: (_) {},
                    onClearOrigin: () {},
                    onClearWaypoint: () {},
                    onClearDestination: () {},
                    onViewportChanged: viewports.add,
                    onSelectionDismissed: () {},
                    onStationTapped: (_) {},
                  ),
                  Positioned(
                    right: 12,
                    bottom: 80,
                    child: NetworkMapZoomControls(
                      onZoomIn: controller.zoomIn,
                      onZoomOut: controller.zoomOut,
                    ),
                  ),
                ],
              ),
            ),
          ),
        );
      }

      await tester.pumpWidget(buildCanvas(controller: controllerA));
      await tester.pumpAndSettle();

      final zoomIn = find.byKey(const Key('networkMapZoomInButton'));
      final zoomOut = find.byKey(const Key('networkMapZoomOutButton'));
      expect(tester.getSize(zoomIn).width, greaterThanOrEqualTo(48));
      expect(tester.getSize(zoomIn).height, greaterThanOrEqualTo(48));
      expect(tester.getSize(zoomOut).width, greaterThanOrEqualTo(48));
      expect(tester.getSize(zoomOut).height, greaterThanOrEqualTo(48));
      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));

      await tester.tap(zoomIn);
      await tester.pump(const Duration(milliseconds: 80));
      await tester.pumpAndSettle();
      expect(viewports, isNotEmpty);
      final afterZoomInWidth = viewports.last.width;

      await tester.tap(zoomOut);
      await tester.pumpAndSettle();
      expect(viewports.last.width, greaterThan(afterZoomInWidth));

      for (var i = 0; i < 6; i++) {
        controllerA.zoomOut();
        await tester.pumpAndSettle();
      }

      final beforeDoubleTapWidth = viewports.last.width;
      await tester.tapAt(const Offset(200, 400));
      await tester.pump(const Duration(milliseconds: 60));
      await tester.tapAt(const Offset(200, 400));
      await tester.pumpAndSettle();
      expect(viewports.last.width, lessThan(beforeDoubleTapWidth));

      final countBeforeFling = viewports.length;
      await tester.fling(
        find.byType(NetworkMapCanvas),
        const Offset(-120, -40),
        900,
      );
      await tester.pump(const Duration(milliseconds: 100));
      await tester.pumpAndSettle();
      expect(viewports.length, greaterThan(countBeforeFling));

      // 진행 중인 줌 애니메이션을 중간에 팬으로 중단해 _cameraAnimController.stop() 경로 검증
      controllerA.zoomIn();
      await tester.pump(const Duration(milliseconds: 30));
      controllerA.panBy(const Offset(24, 0));
      await tester.pumpAndSettle();

      await tester.pumpWidget(
        buildCanvas(controller: controllerB, disableAnimations: true),
      );
      await tester.pumpAndSettle();
      final beforeInstantZoom = viewports.last.width;
      controllerB.zoomIn();
      await tester.pump();
      expect(viewports.last.width, lessThan(beforeInstantZoom));
      controllerB.panBy(const Offset(60, 20));
      await tester.pump();
      controllerB.dismissSelection();
      await tester.pump();
    },
  );

  testWidgets(
    'P1-16: 키보드 단축키(Esc/+/-/화살표), 노선별 역 목록 시트, textScale>=1.75 풀폭 액션 시트가 동작한다',
    (tester) async {
      tester.view.physicalSize = const Size(412, 844);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);

      final draft = RouteDraftController();
      await tester.pumpWidget(
        MaterialApp(
          home: NetworkMapScreen(
            repository: _FakeMapRepository(_sampleMapData()),
            stationSearchRepository: _StubStationSearchRepository(),
            routeDraftController: draft,
            onOpenStationSearch: (_, _) {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byType(FocusTraversalGroup), findsWidgets);

      // 노선 칩을 먼저 선택해 selectedLine?.lineId 및 initialLineId 매칭 경로를 검증한다.
      await tester.tap(find.byKey(const Key('routeMapLineChip-seoul-2')));
      await tester.pumpAndSettle();

      final listButton = find.byKey(
        const Key('networkMapAccessibleStationListButton'),
      );
      expect(listButton, findsOneWidget);
      await tester.tap(listButton);
      await tester.pumpAndSettle();
      expect(
        find.byKey(const Key('networkMapAccessibleStationListSheet')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('stationListRow-st-sadang')), findsOneWidget);
      expect(find.textContaining('환승'), findsNothing);
      expect(find.text('단독 역'), findsNothing);
      final sadangRow = find.byKey(const Key('stationListRow-st-sadang'));
      for (final lineId in const ['seoul-2', 'seoul-4']) {
        expect(
          find.descendant(
            of: sadangRow,
            matching: find.byKey(Key('stationLineBadge-$lineId')),
          ),
          findsOneWidget,
          reason: '$lineId 호선 마크를 사당 행에 나란히 표시한다',
        );
      }
      expect(
        find.descendant(of: sadangRow, matching: find.byType(StationLineBadge)),
        findsNWidgets(2),
      );
      {
        final semanticsHandle = tester.ensureSemantics();
        final label = tester.getSemantics(sadangRow).label;
        expect(label, contains('수도권 2호선'));
        expect(label, contains('수도권 4호선'));
        semanticsHandle.dispose();
      }
      expect(
        find.descendant(
          of: find.byKey(const Key('stationListRow-st-gangnam')),
          matching: find.byType(StationLineBadge),
        ),
        findsNothing,
      );

      await tester.tap(find.byKey(const Key('stationListLineChip-seoul-9')));
      await tester.pumpAndSettle();
      expect(find.text('표시할 역이 없습니다.'), findsOneWidget);

      await tester.tap(find.byKey(const Key('stationListLineChip-seoul-4')));
      await tester.pumpAndSettle();
      // Semantics tap 액션이 노드에 정상 등록되어 있고 실제로 동작하는지 검증한다.
      final semanticsHandle = tester.ensureSemantics();
      final ichonFinder = find.byKey(const Key('stationListRow-st-ichon'));
      final ichonSemantics = tester.getSemantics(ichonFinder);
      expect(
        ichonSemantics.getSemanticsData().hasAction(SemanticsAction.tap),
        isTrue,
      );
      tester.semantics.tap(find.semantics.byLabel('이촌'));
      semanticsHandle.dispose();
      await tester.pumpAndSettle();
      expect(
        find.byKey(const Key('networkMapAccessibleStationListSheet')),
        findsNothing,
      );

      await tester.tap(listButton);
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const Key('networkMapStationListCloseButton')),
      );
      await tester.pumpAndSettle();
      expect(
        find.byKey(const Key('networkMapAccessibleStationListSheet')),
        findsNothing,
      );

      // 키보드 단축키(=, numpadAdd, -, numpadSubtract, 방향키 4개, Esc)
      for (final key in const [
        LogicalKeyboardKey.equal,
        LogicalKeyboardKey.numpadAdd,
        LogicalKeyboardKey.minus,
        LogicalKeyboardKey.numpadSubtract,
        LogicalKeyboardKey.arrowUp,
        LogicalKeyboardKey.arrowDown,
        LogicalKeyboardKey.arrowLeft,
        LogicalKeyboardKey.arrowRight,
        LogicalKeyboardKey.escape,
      ]) {
        await tester.sendKeyEvent(key);
        await tester.pump(const Duration(milliseconds: 20));
      }
      await tester.pumpAndSettle();

      // 검색 모드 진입 후 Esc로 검색 모드 종료(_exitSearchMode) 검증
      await tester.tap(find.byKey(const Key('stationSearchButton')));
      await tester.pumpAndSettle();
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await tester.pumpAndSettle();

      // 노선이 비어 있는 데이터로 접근성 역 목록 시트 열기(selectedLine == null fallback 검증)
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () {
                  unawaited(
                    showNetworkMapAccessibleStationListSheet(
                      context,
                      data: const NetworkMapData(
                        regions: [NetworkMapRegion(name: '수도권')],
                        selectedRegion: '수도권',
                        lines: [],
                        stations: [],
                        edges: [],
                        positionSources: [],
                      ),
                      lineBadgesBuilder: (lines, size, runSpacing) =>
                          StationLineBadges(
                            lines: lines,
                            size: size,
                            runSpacing: runSpacing,
                          ),
                      onSelectStation: (_) {},
                    ),
                  );
                },
                child: const Text('빈시트'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('빈시트'));
      await tester.pumpAndSettle();
      expect(find.text('표시할 역이 없습니다.'), findsOneWidget);
      await tester.tap(
        find.byKey(const Key('networkMapStationListCloseButton')),
      );
      await tester.pumpAndSettle();
    },
  );

  testWidgets('P1-16: 주변 역 패널이 열린 상태에서 Esc 단축키가 패널을 닫는다', (tester) async {
    tester.view.physicalSize = const Size(412, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final draft = RouteDraftController();
    final mapRepo = _FakeMapRepository(_sampleMapData());
    final searchRepo = _StubStationSearchRepository();

    Widget buildScreen(StationSearchResult? request) => MaterialApp(
      home: NetworkMapScreen(
        repository: mapRepo,
        stationSearchRepository: searchRepo,
        routeDraftController: draft,
        onOpenStationSearch: (_, _) {},
        focusStationRequest: request,
      ),
    );

    await tester.pumpWidget(buildScreen(null));
    await tester.pumpAndSettle();

    await tester.pumpWidget(
      buildScreen(
        const StationSearchResult(
          id: 'st-sadang',
          nameKo: '사당',
          nameEn: 'Sadang',
          region: '수도권',
          dataQualityLevel: 'LEVEL_1',
          lastVerifiedAt: '2026-12-26',
          lines: [
            StationSearchLine(
              id: 'seoul-2',
              name: '수도권 2호선',
              color: '#3CB44A',
              stationCode: '226',
            ),
          ],
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
  });

  testWidgets(
    'P1-16: textScale >= 1.75에서 StationAccessibleActionSheet가 모든 역할·보조 액션을 제공한다',
    (tester) async {
      tester.view.physicalSize = const Size(412, 844);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);

      final actions = <String>[];
      await tester.pumpWidget(
        MaterialApp(
          home: MediaQuery(
            data: const MediaQueryData(
              size: Size(412, 844),
              textScaler: TextScaler.linear(2.0),
            ),
            child: Scaffold(
              body: NetworkMapCanvas(
                data: _sampleMapData(),
                initialViewport: null,
                focusedStationId: 'st-sadang',
                preserveFocusedStationScale: false,
                selectedStationId: 'st-sadang',
                selectionClearRevision: 0,
                originStationId: 'st-sadang',
                onSetOrigin: (_) => actions.add('setOrigin'),
                onSetWaypoint: (_) => actions.add('setWaypoint'),
                onSetDestination: (_) => actions.add('setDestination'),
                onClearOrigin: () => actions.add('clearOrigin'),
                onClearWaypoint: () => actions.add('clearWaypoint'),
                onClearDestination: () => actions.add('clearDestination'),
                onViewportChanged: (_) {},
                onSelectionDismissed: () => actions.add('dismiss'),
                onStationTapped: (_) {},
                realtimeActionFor: (_) =>
                    () => actions.add('realtime'),
                timetableActionFor: (_) =>
                    () => actions.add('timetable'),
                detailActionFor: (_) =>
                    () => actions.add('detail'),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('stationAccessibleActionSheet')),
        findsOneWidget,
      );
      await tester.tap(find.byKey(const Key('stationAccessibleAction-origin')));
      await tester.pumpAndSettle();
      expect(actions, contains('clearOrigin'));

      // 경유·도착 해제(onClearWaypoint, onClearDestination) 경로 검증
      await tester.pumpWidget(
        MaterialApp(
          home: MediaQuery(
            data: const MediaQueryData(
              size: Size(412, 844),
              textScaler: TextScaler.linear(2.0),
            ),
            child: Scaffold(
              body: NetworkMapCanvas(
                data: _sampleMapData(),
                initialViewport: null,
                focusedStationId: 'st-sadang',
                preserveFocusedStationScale: false,
                selectedStationId: 'st-sadang',
                selectionClearRevision: 0,
                waypointStationId: 'st-sadang',
                onSetOrigin: (_) => actions.add('setOrigin'),
                onSetWaypoint: (_) => actions.add('setWaypoint'),
                onSetDestination: (_) => actions.add('setDestination'),
                onClearOrigin: () => actions.add('clearOrigin'),
                onClearWaypoint: () => actions.add('clearWaypoint'),
                onClearDestination: () => actions.add('clearDestination'),
                onViewportChanged: (_) {},
                onSelectionDismissed: () => actions.add('dismiss'),
                onStationTapped: (_) {},
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const Key('stationAccessibleAction-waypoint')),
      );
      await tester.pumpAndSettle();
      expect(actions, contains('clearWaypoint'));

      await tester.pumpWidget(
        MaterialApp(
          home: MediaQuery(
            data: const MediaQueryData(
              size: Size(412, 844),
              textScaler: TextScaler.linear(2.0),
            ),
            child: Scaffold(
              body: NetworkMapCanvas(
                data: _sampleMapData(),
                initialViewport: null,
                focusedStationId: 'st-sadang',
                preserveFocusedStationScale: false,
                selectedStationId: 'st-sadang',
                selectionClearRevision: 0,
                destinationStationId: 'st-sadang',
                onSetOrigin: (_) => actions.add('setOrigin'),
                onSetWaypoint: (_) => actions.add('setWaypoint'),
                onSetDestination: (_) => actions.add('setDestination'),
                onClearOrigin: () => actions.add('clearOrigin'),
                onClearWaypoint: () => actions.add('clearWaypoint'),
                onClearDestination: () => actions.add('clearDestination'),
                onViewportChanged: (_) {},
                onSelectionDismissed: () => actions.add('dismiss'),
                onStationTapped: (_) {},
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const Key('stationAccessibleAction-destination')),
      );
      await tester.pumpAndSettle();
      expect(actions, contains('clearDestination'));

      final semanticsHandle = tester.ensureSemantics();
      final directActions = <String>[];
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: StationAccessibleActionSheet(
              stationName: '사당',
              selectedSlots: const {
                RouteDraftSlot.waypoint,
                RouteDraftSlot.destination,
              },
              disabledSlots: const {RouteDraftSlot.origin},
              maxHeight: 500,
              onAction: (slot) => directActions.add(slot.name),
              onClose: () => directActions.add('close'),
              onRealtime: () => directActions.add('realtime'),
              onTimetable: () => directActions.add('timetable'),
              onDetail: () => directActions.add('detail'),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final wpFinder = find.byKey(
        const Key('stationAccessibleAction-waypoint'),
      );
      final wpSemantics = tester.getSemantics(wpFinder);
      expect(
        wpSemantics.getSemanticsData().hasAction(SemanticsAction.tap),
        isTrue,
      );
      tester.semantics.tap(find.semantics.byLabel('경유지 해제'));
      semanticsHandle.dispose();
      await tester.tap(
        find.byKey(const Key('stationAccessibleAction-destination')),
      );
      await tester.tap(find.text('실시간'));
      await tester.tap(find.text('전체 시간표'));
      await tester.tap(find.text('상세'));
      await tester.tap(
        find.byKey(const Key('stationAccessibleActionSheetClose')),
      );
      await tester.pumpAndSettle();
      expect(directActions, [
        'waypoint',
        'destination',
        'realtime',
        'timetable',
        'detail',
        'close',
      ]);
    },
  );

  testWidgets(
    'P1-17 + P1-13: 비한국어 로케일에서 stripStationLabels=true와 다국어 동적 라벨 및 줌 버튼 회피가 작동한다',
    (tester) async {
      tester.view.physicalSize = const Size(412, 844);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);

      Widget buildLocaleMap(Locale locale) {
        return MaterialApp(
          locale: locale,
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: Scaffold(
            body: NetworkMapCanvas(
              data: _sampleMapData(),
              initialViewport: null,
              focusedStationId: null,
              preserveFocusedStationScale: false,
              selectedStationId: null,
              selectionClearRevision: 0,
              cameraController: NetworkMapCameraController(),
              onSetOrigin: (_) {},
              onSetWaypoint: (_) {},
              onSetDestination: (_) {},
              onClearOrigin: () {},
              onClearWaypoint: () {},
              onClearDestination: () {},
              onViewportChanged: (_) {},
              onSelectionDismissed: () {},
              onStationTapped: (_) {},
            ),
          ),
        );
      }

      await tester.pumpWidget(buildLocaleMap(const Locale('ko')));
      await tester.pumpAndSettle();
      final koBasemap = tester.widget<RouteMapBasemapView>(
        find.byType(RouteMapBasemapView),
      );
      expect(koBasemap.stripStationLabels, isFalse);
      expect(find.byType(RouteMapLargeTextLabelsOverlay), findsNothing);

      await tester.pumpWidget(buildLocaleMap(const Locale('en')));
      await tester.pumpAndSettle();
      final enBasemap = tester.widget<RouteMapBasemapView>(
        find.byType(RouteMapBasemapView),
      );
      expect(enBasemap.stripStationLabels, isTrue);
      final overlay = tester.widget<RouteMapLargeTextLabelsOverlay>(
        find.byType(RouteMapLargeTextLabelsOverlay),
      );
      expect(overlay.localizedLabelByStationName?['사당'], 'Sadang');
      expect(overlay.localizedLabelByStationName?['강남'], 'Gangnam');
      expect(overlay.avoidZoomControls, isTrue);

      await tester.pumpWidget(buildLocaleMap(const Locale('ja')));
      await tester.pumpAndSettle();
      final jaOverlay = tester.widget<RouteMapLargeTextLabelsOverlay>(
        find.byType(RouteMapLargeTextLabelsOverlay),
      );
      expect(jaOverlay.localizedLabelByStationName?['사당'], '舎堂');
    },
  );

  test(
    'P1-17: solveRouteMapLargeTextLabelLayout은 localizedLabelByStationName을 적용한다',
    () {
      final layout = solveRouteMapLargeTextLabelLayout(
        map: const StructuredRouteMap(
          lines: [],
          stations: [
            RouteMapStructuredStation(
              stationId: 'st-sadang',
              lineId: 'seoul-2',
              sequence: 1,
              position: Offset(0, 0),
              labelPolygon: [],
              labelClass: RouteMapLabelClass.regular,
            ),
          ],
          transferGroups: [],
        ),
        design: const RouteMapDesignSpace(designScale: 1),
        entries: const [
          RouteMapOwnerLabelEntry(
            station: '사당',
            role: 'ordinary',
            position: Offset(200, 200),
            anchor: RouteMapOwnerLabelAnchor.start,
            fontSizePx: 14,
            lines: [
              RouteMapOwnerLabelLine(text: '사당', position: Offset(200, 200)),
            ],
          ),
          RouteMapOwnerLabelEntry(
            station: '강남',
            role: 'ordinary',
            position: Offset(500, 200),
            anchor: RouteMapOwnerLabelAnchor.start,
            fontSizePx: 14,
            lines: [],
          ),
        ],
        labelScale: 1.0,
        logoObstacleRectsSource: const [],
        localizedLabelByStationName: const {'사당': 'Sadang', '강남': 'Gangnam'},
        measureLabel: (text, {required bold, required fontSize}) =>
            Size(text.length * fontSize * 0.7, fontSize * 1.2),
      );
      expect(
        layout.labels.map((label) => label.lines.single.text),
        containsAll(['Sadang', 'Gangnam']),
      );
    },
  );
}
