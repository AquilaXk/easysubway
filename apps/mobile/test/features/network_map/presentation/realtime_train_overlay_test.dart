import 'dart:io';
import 'dart:ui' as ui;

import 'package:clock/clock.dart';
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/design_tokens.dart';
import 'package:easysubway_mobile/features/network_map/application/realtime_train_controller.dart';
import 'package:easysubway_mobile/features/network_map/data/network_map_owner_labels_cache.dart';
import 'package:easysubway_mobile/features/network_map/data/network_map_owner_nodes_cache.dart';
import 'package:easysubway_mobile/features/network_map/domain/map_camera.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
import 'package:easysubway_mobile/features/network_map/domain/realtime_train_coverage.dart';
import 'package:easysubway_mobile/features/network_map/domain/realtime_train_projector.dart';
import 'package:easysubway_mobile/features/network_map/presentation/network_map_canvas.dart';
import 'package:easysubway_mobile/features/network_map/presentation/network_map_overlay_inset.dart';
import 'package:easysubway_mobile/features/network_map/presentation/realtime_train_overlay.dart';
import 'package:easysubway_mobile/features/realtime/realtime_repository.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _StubTrainPositionRepository implements RealtimeTrainPositionRepository {
  _StubTrainPositionRepository(this.positions);

  final List<RealtimeTrainPosition> positions;
  int requestCount = 0;

  @override
  Future<RealtimeTrainPositionSnapshot> trainPositions(
    RealtimeTrainPositionQuery query,
  ) async {
    requestCount++;
    return RealtimeTrainPositionSnapshot(
      status: RealtimeSnapshotStatus.fresh,
      receivedAt: DateTime.now().toUtc().toIso8601String(),
      sourceNotice: '열차 위치는 GPS가 아니라 운행 정보 기준 위치입니다.',
      trainPositions: positions,
    );
  }
}

NetworkMapData _capitalCorridorData() => const NetworkMapData(
  regions: [NetworkMapRegion(name: '수도권')],
  selectedRegion: '수도권',
  lines: [
    NetworkMapLine(
      id: 'seoul-4',
      name: '수도권 4호선',
      color: '#00A5DE',
      region: '수도권',
    ),
  ],
  stations: [
    NetworkMapStation(
      id: 'st-sangnoksu',
      nameKo: '상록수',
      nameEn: 'Sangnoksu',
      region: '수도권',
      lineId: 'seoul-4',
      stationCode: '448',
      sequence: 1,
      position: NetworkMapPosition(
        x: 100,
        y: 120,
        labelDx: 0,
        labelDy: 0,
        upPath: '',
        downPath: '',
        sourceId: 'test',
      ),
    ),
    NetworkMapStation(
      id: 'st-handaeap',
      nameKo: '한대앞',
      nameEn: 'Handaeap',
      region: '수도권',
      lineId: 'seoul-4',
      stationCode: '449',
      sequence: 2,
      position: NetworkMapPosition(
        x: 200,
        y: 120,
        labelDx: 0,
        labelDy: 0,
        upPath: '',
        downPath: '',
        sourceId: 'test',
      ),
    ),
    NetworkMapStation(
      id: 'st-jungang',
      nameKo: '중앙',
      nameEn: 'Jungang',
      region: '수도권',
      lineId: 'seoul-4',
      stationCode: '450',
      sequence: 3,
      position: NetworkMapPosition(
        x: 300,
        y: 120,
        labelDx: 0,
        labelDy: 0,
        upPath: '',
        downPath: '',
        sourceId: 'test',
      ),
    ),
  ],
  edges: [
    NetworkMapEdge(
      id: 'e1',
      lineId: 'seoul-4',
      fromStationId: 'st-sangnoksu',
      toStationId: 'st-handaeap',
      accessibilityStatus: 'GOOD',
      reliabilityScore: 100,
    ),
    NetworkMapEdge(
      id: 'e2',
      lineId: 'seoul-4',
      fromStationId: 'st-handaeap',
      toStationId: 'st-jungang',
      accessibilityStatus: 'GOOD',
      reliabilityScore: 100,
    ),
  ],
  positionSources: [],
  lineTracks: [
    NetworkMapLineTrack(
      lineId: 'seoul-4',
      paths: ['M 100 120 L 200 120 L 300 120'],
    ),
  ],
);

class _StubTrainCongestionRepository
    implements RealtimeTrainCongestionRepository {
  _StubTrainCongestionRepository(this.handler);

  final Future<RealtimeTrainCongestionSnapshot> Function(
    RealtimeTrainCongestionQuery query,
  )
  handler;
  final List<RealtimeTrainCongestionQuery> calls = [];

  @override
  Future<RealtimeTrainCongestionSnapshot> trainCongestion(
    RealtimeTrainCongestionQuery query,
  ) {
    calls.add(query);
    return handler(query);
  }
}

RealtimeTrainCongestionSnapshot _tenCarCongestionSnapshot() {
  const grades = RealtimeTrainCongestionGrade.values;
  return RealtimeTrainCongestionSnapshot(
    status: RealtimeSnapshotStatus.fresh,
    cars: [
      for (var i = 1; i <= 10; i += 1)
        RealtimeTrainCarCongestion(
          carNumber: i,
          grade: grades[(i - 1) % grades.length],
          ratePercent: 35.5 + i,
        ),
    ],
  );
}

NetworkMapData _line3CorridorData() => const NetworkMapData(
  regions: [NetworkMapRegion(name: '수도권')],
  selectedRegion: '수도권',
  lines: [
    NetworkMapLine(
      id: 'line-41a8c75ec9d8',
      name: '수도권 3호선',
      color: '#EF7C1C',
      region: '수도권',
    ),
  ],
  stations: [
    NetworkMapStation(
      id: 'st-line3-1',
      nameKo: '상록수',
      nameEn: 'Sangnoksu',
      region: '수도권',
      lineId: 'line-41a8c75ec9d8',
      stationCode: '348',
      sequence: 1,
      position: NetworkMapPosition(
        x: 100,
        y: 120,
        labelDx: 0,
        labelDy: 0,
        upPath: '',
        downPath: '',
        sourceId: 'test',
      ),
    ),
    NetworkMapStation(
      id: 'st-line3-2',
      nameKo: '한대앞',
      nameEn: 'Handaeap',
      region: '수도권',
      lineId: 'line-41a8c75ec9d8',
      stationCode: '349',
      sequence: 2,
      position: NetworkMapPosition(
        x: 200,
        y: 120,
        labelDx: 0,
        labelDy: 0,
        upPath: '',
        downPath: '',
        sourceId: 'test',
      ),
    ),
    NetworkMapStation(
      id: 'st-line3-3',
      nameKo: '중앙',
      nameEn: 'Jungang',
      region: '수도권',
      lineId: 'line-41a8c75ec9d8',
      stationCode: '350',
      sequence: 3,
      position: NetworkMapPosition(
        x: 300,
        y: 120,
        labelDx: 0,
        labelDy: 0,
        upPath: '',
        downPath: '',
        sourceId: 'test',
      ),
    ),
  ],
  edges: [
    NetworkMapEdge(
      id: 'e1',
      lineId: 'line-41a8c75ec9d8',
      fromStationId: 'st-line3-1',
      toStationId: 'st-line3-2',
      accessibilityStatus: 'GOOD',
      reliabilityScore: 100,
    ),
    NetworkMapEdge(
      id: 'e2',
      lineId: 'line-41a8c75ec9d8',
      fromStationId: 'st-line3-2',
      toStationId: 'st-line3-3',
      accessibilityStatus: 'GOOD',
      reliabilityScore: 100,
    ),
  ],
  positionSources: [],
  lineTracks: [
    NetworkMapLineTrack(
      lineId: 'line-41a8c75ec9d8',
      paths: ['M 100 120 L 200 120 L 300 120'],
    ),
  ],
);

void _expectTrainCongestionCarLabel(
  WidgetTester tester,
  int carNumber,
  RealtimeTrainCongestionGrade grade,
  String rateLabel,
) {
  final cell = find.byKey(Key('realtimeTrainCarCongestion-$carNumber'));
  expect(cell, findsOneWidget);
  expect(
    find.descendant(of: cell, matching: find.text('$carNumber칸')),
    findsOneWidget,
  );
  expect(
    find.descendant(of: cell, matching: find.text(grade.label)),
    findsOneWidget,
  );
  expect(
    find.descendant(of: cell, matching: find.text(rateLabel)),
    findsOneWidget,
  );
}

void main() {
  setUp(() {
    primeNetworkMapOwnerLabelsCacheForTest(const {});
    primeNetworkMapOwnerNodesCacheForTest(const {});
  });

  tearDown(() {
    resetNetworkMapOwnerLabelsCacheForTest();
    resetNetworkMapOwnerNodesCacheForTest();
  });

  test('표준 열차 마커 SVG 자산이 참조 비율(42x18)로 존재한다', () {
    final svgFile = File('assets/icons/realtime_train_marker.svg');
    expect(svgFile.existsSync(), isTrue);
    final content = svgFile.readAsStringSync();
    expect(content, contains('viewBox="0 0 42 18"'));
  });

  test('화면 밖 열차는 AABB 뷰포트 컬링에서 제외된다', () {
    const camera = MapCameraState(
      sourceBounds: Rect.fromLTWH(0, 0, 1000, 1000),
      viewportSize: Size(360, 600),
      center: Offset(200, 200),
      scale: 2.0,
      minScale: 0.2,
      maxScale: 4.8,
      revision: 1,
    );
    const onScreenTrain = ProjectedRealtimeTrain(
      id: 'seoul-4|4001',
      canonicalLineId: 'seoul-4',
      lineName: '수도권 4호선',
      lineBadgeLabel: '4',
      lineColor: Color(0xFF00A5DE),
      trainNo: '4001',
      stationId: 'st-1',
      stationName: '상록수',
      destination: '당고개',
      direction: RealtimeTrainDirection.up,
      motionState: RealtimeTrainMotionState.arrived,
      sourcePosition: Offset(200, 200),
      headingRadians: 0,
      providerReceivedAt: '',
      sourceNotice: '열차 위치는 GPS가 아니라 운행 정보 기준 위치입니다.',
    );
    const offScreenTrain = ProjectedRealtimeTrain(
      id: 'seoul-4|4002',
      canonicalLineId: 'seoul-4',
      lineName: '수도권 4호선',
      lineBadgeLabel: '4',
      lineColor: Color(0xFF00A5DE),
      trainNo: '4002',
      stationId: 'st-2',
      stationName: '중앙',
      destination: '오이도',
      direction: RealtimeTrainDirection.down,
      motionState: RealtimeTrainMotionState.departed,
      sourcePosition: Offset(900, 900),
      headingRadians: 0,
      providerReceivedAt: '',
      sourceNotice: '열차 위치는 GPS가 아니라 운행 정보 기준 위치입니다.',
    );

    final culled = cullRealtimeTrainsForViewport(
      trains: const [onScreenTrain, offScreenTrain],
      camera: camera,
      sourceOrigin: Offset.zero,
      markerSize: kRealtimeTrainMarkerMinSize,
    );

    expect(culled, hasLength(1));
    expect(culled.single.train.trainNo, '4001');
    const markerSize = kRealtimeTrainMarkerMinSize;
    final baseScreenCenter = camera.sourceToViewportPoint(
      onScreenTrain.sourcePosition,
    );
    final expectedRightOffset = realtimeTrainRightLaneOffsetDp(
      markerSize: markerSize,
    );
    expect(
      expectedRightOffset - markerSize.height * 0.5,
      inInclusiveRange(1.5, 4.0),
    );
    expect(
      culled.single.screenCenter,
      Offset(baseScreenCenter.dx, baseScreenCenter.dy + expectedRightOffset),
    );

    final withBadge = cullRealtimeTrainsForViewport(
      trains: const [onScreenTrain, offScreenTrain],
      camera: camera,
      sourceOrigin: Offset.zero,
      markerSize: markerSize,
      transferBadges: const [
        RealtimeTrainTransferBadge(center: Offset(200, 200), radius: 9.0),
      ],
    );
    final clearedCenter = withBadge.single.screenCenter;
    expect(clearedCenter.dx, closeTo(baseScreenCenter.dx, 1e-6));
    expect(clearedCenter.dy, greaterThan(culled.single.screenCenter.dy));
    final clearance = 9.0 * camera.scale + kRealtimeTrainTransferBadgeGapDp;
    final edgeGap =
        clearedCenter.dy - baseScreenCenter.dy - markerSize.height * 0.5;
    expect(edgeGap, greaterThanOrEqualTo(clearance - 1e-6));
  });

  testWidgets('확대 배율에서 열차 오버레이를 표시하고 탭 시 운행 정보 팝오버를 열고 닫는다', (tester) async {
    final repo = _StubTrainPositionRepository(const [
      RealtimeTrainPosition(
        lineId: '1004',
        stationName: '한대앞',
        trainNo: '4612',
        trainStatus: '2',
        direction: '1',
        destination: '중앙',
      ),
    ]);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: NetworkMapObscuredTop(
            inset: const NetworkMapTopInsetMeasured(0),
            child: NetworkMapCanvas(
              data: _capitalCorridorData(),
              initialViewport: null,
              focusedStationId: null,
              preserveFocusedStationScale: false,
              selectedStationId: null,
              selectionClearRevision: 0,
              onSetOrigin: (_) {},
              onSetWaypoint: (_) {},
              onSetDestination: (_) {},
              onClearOrigin: () {},
              onClearWaypoint: () {},
              onClearDestination: () {},
              onViewportChanged: (_) {},
              onSelectionDismissed: () {},
              onStationTapped: (_) {},
              realtimeTrainPositionRepository: repo,
            ),
          ),
        ),
      ),
    );

    await tester.pumpAndSettle();

    expect(repo.requestCount, greaterThanOrEqualTo(1));
    expect(
      find.byKey(const Key('networkMapRealtimeTrainOverlay')),
      findsOneWidget,
    );
    final hitTarget = find.byKey(
      const Key('realtimeTrainHitTarget-seoul-4|4612'),
    );
    expect(hitTarget, findsOneWidget);

    await tester.tap(hitTarget);
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('realtimeTrainPopover-seoul-4|4612')),
      findsOneWidget,
    );
    expect(find.text('4612열차'), findsOneWidget);
    expect(find.text('중앙행 · 하행'), findsOneWidget);
    expect(find.text('한대앞역 출발'), findsOneWidget);
    expect(find.text('운행 정보 기준 위치'), findsOneWidget);
    expect(
      find.byKey(const Key('realtimeTrainPopoverExpressBadge')),
      findsNothing,
    );

    await tester.tap(find.byKey(const Key('realtimeTrainPopoverCloseButton')));
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('realtimeTrainPopover-seoul-4|4612')),
      findsNothing,
    );
  });

  test('RealtimeTrainPosition.fromJson은 급행 플래그를 엄격 파싱하고 미확인 값은 일반으로 둔다', () {
    Map<String, Object?> base(Map<String, Object?> extra) => {
      'lineId': '1004',
      'stationName': '한대앞',
      'trainNo': '4612',
      'trainStatus': '2',
      'direction': '1',
      'destination': '중앙',
      ...extra,
    };

    expect(
      RealtimeTrainPosition.fromJson(base({'express': true})).isExpress,
      isTrue,
    );
    expect(
      RealtimeTrainPosition.fromJson(base({'isExpress': true})).isExpress,
      isTrue,
    );
    expect(
      RealtimeTrainPosition.fromJson(base({'directAt': '1'})).isExpress,
      isTrue,
    );
    expect(
      RealtimeTrainPosition.fromJson(base({'directAt': '7'})).isExpress,
      isTrue,
    );
    expect(
      RealtimeTrainPosition.fromJson(base({'express': false})).isExpress,
      isFalse,
    );
    expect(
      RealtimeTrainPosition.fromJson(base({'directAt': '0'})).isExpress,
      isFalse,
    );
    expect(RealtimeTrainPosition.fromJson(base({})).isExpress, isFalse);
  });

  testWidgets('급행 열차는 오버레이와 팝오버에 급행 배지(급)와 스크린리더 라벨을 표시하고 일반 열차는 그대로 둔다', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    final repo = _StubTrainPositionRepository(const [
      RealtimeTrainPosition(
        lineId: '1004',
        stationName: '한대앞',
        trainNo: '4901',
        trainStatus: '2',
        direction: '1',
        destination: '오이도',
        isExpress: true,
      ),
    ]);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: NetworkMapObscuredTop(
            inset: const NetworkMapTopInsetMeasured(0),
            child: NetworkMapCanvas(
              data: _capitalCorridorData(),
              initialViewport: null,
              focusedStationId: null,
              preserveFocusedStationScale: false,
              selectedStationId: null,
              selectionClearRevision: 0,
              onSetOrigin: (_) {},
              onSetWaypoint: (_) {},
              onSetDestination: (_) {},
              onClearOrigin: () {},
              onClearWaypoint: () {},
              onClearDestination: () {},
              onViewportChanged: (_) {},
              onSelectionDismissed: () {},
              onStationTapped: (_) {},
              realtimeTrainPositionRepository: repo,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final hitTarget = find.byKey(
      const Key('realtimeTrainHitTarget-seoul-4|4901'),
    );
    expect(hitTarget, findsOneWidget);
    await tester.tap(hitTarget);
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('realtimeTrainPopoverExpressBadge')),
      findsOneWidget,
    );
    expect(find.text('급'), findsOneWidget);
    expect(find.bySemanticsLabel(RegExp('급행')), findsOneWidget);

    final customPaint = tester.widget<CustomPaint>(
      find.byKey(const Key('networkMapRealtimeTrainOverlay')),
    );
    final painter = customPaint.painter! as RealtimeTrainOverlayPainter;
    final expressMarker = painter.markers.single;
    final normalMarker = VisibleRealtimeTrainMarker(
      train: ProjectedRealtimeTrain(
        id: expressMarker.train.id,
        canonicalLineId: expressMarker.train.canonicalLineId,
        lineName: expressMarker.train.lineName,
        lineBadgeLabel: expressMarker.train.lineBadgeLabel,
        lineColor: expressMarker.train.lineColor,
        trainNo: expressMarker.train.trainNo,
        stationId: expressMarker.train.stationId,
        stationName: expressMarker.train.stationName,
        destination: expressMarker.train.destination,
        direction: expressMarker.train.direction,
        motionState: expressMarker.train.motionState,
        sourcePosition: expressMarker.train.sourcePosition,
        headingRadians: expressMarker.train.headingRadians,
        providerReceivedAt: expressMarker.train.providerReceivedAt,
        sourceNotice: expressMarker.train.sourceNotice,
        isCircularLine: expressMarker.train.isCircularLine,
        isExpress: false,
      ),
      screenCenter: expressMarker.screenCenter,
    );
    final nonExpressPainter = RealtimeTrainOverlayPainter(
      markers: [normalMarker],
      markerSize: painter.markerSize,
      badgePainters: painter.badgePainters,
      expressBadgePainter: painter.expressBadgePainter,
      bodyFillColor: painter.bodyFillColor,
      bodyStrokeColor: painter.bodyStrokeColor,
      selectedTrainId: painter.selectedTrainId,
    );
    expect(painter.shouldRepaint(nonExpressPainter), isTrue);

    final recordingCanvas = _RecordingCanvas();
    painter.paint(recordingCanvas, const Size(400, 300));
    expect(recordingCanvas.saveCount, recordingCanvas.restoreCount);
    expect(recordingCanvas.paragraphPositions.length, greaterThanOrEqualTo(2));
    expect(tester.takeException(), isNull);
    semantics.dispose();
  });

  testWidgets('지원 노선 열차를 탭하면 칸별 혼잡도 등급·혼잡률·등급 색상을 표시한다', (tester) async {
    final positionRepo = _StubTrainPositionRepository(const [
      RealtimeTrainPosition(
        lineId: '1004',
        stationName: '한대앞',
        trainNo: '4612',
        trainStatus: '2',
        direction: '1',
        destination: '중앙',
      ),
    ]);
    final congestionRepo = _StubTrainCongestionRepository(
      (_) async => _tenCarCongestionSnapshot(),
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: NetworkMapObscuredTop(
            inset: const NetworkMapTopInsetMeasured(0),
            child: NetworkMapCanvas(
              data: _capitalCorridorData(),
              initialViewport: null,
              focusedStationId: null,
              preserveFocusedStationScale: false,
              selectedStationId: null,
              selectionClearRevision: 0,
              onSetOrigin: (_) {},
              onSetWaypoint: (_) {},
              onSetDestination: (_) {},
              onClearOrigin: () {},
              onClearWaypoint: () {},
              onClearDestination: () {},
              onViewportChanged: (_) {},
              onSelectionDismissed: () {},
              onStationTapped: (_) {},
              realtimeTrainPositionRepository: positionRepo,
              realtimeTrainCongestionRepository: congestionRepo,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(
      find.byKey(const Key('realtimeTrainHitTarget-seoul-4|4612')),
    );
    await tester.pumpAndSettle();

    expect(congestionRepo.calls, hasLength(1));
    expect(congestionRepo.calls.single.lineId, 'seoul-4');
    expect(congestionRepo.calls.single.trainNo, '4612');
    expect(
      find.byKey(const Key('realtimeTrainCongestionSection')),
      findsOneWidget,
    );
    expect(find.text('칸별 혼잡도'), findsOneWidget);
    _expectTrainCongestionCarLabel(
      tester,
      1,
      RealtimeTrainCongestionGrade.relaxed,
      '36.5%',
    );
    _expectTrainCongestionCarLabel(
      tester,
      2,
      RealtimeTrainCongestionGrade.normal,
      '37.5%',
    );
    _expectTrainCongestionCarLabel(
      tester,
      3,
      RealtimeTrainCongestionGrade.caution,
      '38.5%',
    );
    _expectTrainCongestionCarLabel(
      tester,
      4,
      RealtimeTrainCongestionGrade.crowded,
      '39.5%',
    );
    _expectTrainCongestionCarLabel(
      tester,
      10,
      RealtimeTrainCongestionGrade.normal,
      '45.5%',
    );
    final firstCellDecorations = tester
        .widgetList<DecoratedBox>(
          find.descendant(
            of: find.byKey(const Key('realtimeTrainCarCongestion-1')),
            matching: find.byType(DecoratedBox),
          ),
        )
        .toList();
    expect(
      firstCellDecorations
          .map((box) => (box.decoration as ShapeDecoration).color)
          .toList(),
      contains(EasySubwayCongestionColors.relaxedSurface),
    );
  });

  testWidgets('비지원 노선 열차는 혼잡도를 조회하지 않고 혼잡도 UI·없음 문구도 표시하지 않는다', (tester) async {
    final positionRepo = _StubTrainPositionRepository(const [
      RealtimeTrainPosition(
        lineId: '1003',
        stationName: '한대앞',
        trainNo: '3612',
        trainStatus: '2',
        direction: '1',
        destination: '중앙',
      ),
    ]);
    final congestionRepo = _StubTrainCongestionRepository(
      (_) async => _tenCarCongestionSnapshot(),
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: NetworkMapObscuredTop(
            inset: const NetworkMapTopInsetMeasured(0),
            child: NetworkMapCanvas(
              data: _line3CorridorData(),
              initialViewport: null,
              focusedStationId: null,
              preserveFocusedStationScale: false,
              selectedStationId: null,
              selectionClearRevision: 0,
              onSetOrigin: (_) {},
              onSetWaypoint: (_) {},
              onSetDestination: (_) {},
              onClearOrigin: () {},
              onClearWaypoint: () {},
              onClearDestination: () {},
              onViewportChanged: (_) {},
              onSelectionDismissed: () {},
              onStationTapped: (_) {},
              realtimeTrainPositionRepository: positionRepo,
              realtimeTrainCongestionRepository: congestionRepo,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(
      find.byKey(const Key('realtimeTrainHitTarget-line-41a8c75ec9d8|3612')),
    );
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('realtimeTrainPopover-line-41a8c75ec9d8|3612')),
      findsOneWidget,
    );
    expect(congestionRepo.calls, isEmpty);
    expect(
      find.byKey(const Key('realtimeTrainCongestionSection')),
      findsNothing,
    );
    expect(find.textContaining('혼잡도'), findsNothing);
  });

  testWidgets('지원 노선이라도 혼잡도 조회가 실패하거나 데이터가 없으면 혼잡도 UI만 숨기고 열차 정보는 표시한다', (
    tester,
  ) async {
    final positionRepo = _StubTrainPositionRepository(const [
      RealtimeTrainPosition(
        lineId: '1004',
        stationName: '한대앞',
        trainNo: '4612',
        trainStatus: '2',
        direction: '1',
        destination: '중앙',
      ),
    ]);
    final congestionRepo = _StubTrainCongestionRepository(
      (_) async => const RealtimeTrainCongestionSnapshot(
        status: RealtimeSnapshotStatus.unavailable,
        fallbackCode: 'PROVIDER_UNAVAILABLE',
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: NetworkMapObscuredTop(
            inset: const NetworkMapTopInsetMeasured(0),
            child: NetworkMapCanvas(
              data: _capitalCorridorData(),
              initialViewport: null,
              focusedStationId: null,
              preserveFocusedStationScale: false,
              selectedStationId: null,
              selectionClearRevision: 0,
              onSetOrigin: (_) {},
              onSetWaypoint: (_) {},
              onSetDestination: (_) {},
              onClearOrigin: () {},
              onClearWaypoint: () {},
              onClearDestination: () {},
              onViewportChanged: (_) {},
              onSelectionDismissed: () {},
              onStationTapped: (_) {},
              realtimeTrainPositionRepository: positionRepo,
              realtimeTrainCongestionRepository: congestionRepo,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(
      find.byKey(const Key('realtimeTrainHitTarget-seoul-4|4612')),
    );
    await tester.pumpAndSettle();

    expect(congestionRepo.calls, hasLength(1));
    expect(
      find.byKey(const Key('realtimeTrainPopover-seoul-4|4612')),
      findsOneWidget,
    );
    expect(find.text('4612열차'), findsOneWidget);
    expect(find.text('한대앞역 출발'), findsOneWidget);
    expect(
      find.byKey(const Key('realtimeTrainCongestionSection')),
      findsNothing,
    );
    expect(find.textContaining('혼잡도'), findsNothing);
  });

  testWidgets('혼잡도 저장소가 교체되면 열린 열차 팝오버의 혼잡도 영역을 비운다', (tester) async {
    final positionRepo = _StubTrainPositionRepository(const [
      RealtimeTrainPosition(
        lineId: '1004',
        stationName: '한대앞',
        trainNo: '4612',
        trainStatus: '2',
        direction: '1',
        destination: '중앙',
      ),
    ]);
    final congestionRepo1 = _StubTrainCongestionRepository(
      (_) async => _tenCarCongestionSnapshot(),
    );
    final congestionRepo2 = _StubTrainCongestionRepository(
      (_) async => _tenCarCongestionSnapshot(),
    );
    Widget build(RealtimeTrainCongestionRepository congestionRepo) {
      return MaterialApp(
        home: Scaffold(
          body: NetworkMapObscuredTop(
            inset: const NetworkMapTopInsetMeasured(0),
            child: NetworkMapCanvas(
              data: _capitalCorridorData(),
              initialViewport: null,
              focusedStationId: null,
              preserveFocusedStationScale: false,
              selectedStationId: null,
              selectionClearRevision: 0,
              onSetOrigin: (_) {},
              onSetWaypoint: (_) {},
              onSetDestination: (_) {},
              onClearOrigin: () {},
              onClearWaypoint: () {},
              onClearDestination: () {},
              onViewportChanged: (_) {},
              onSelectionDismissed: () {},
              onStationTapped: (_) {},
              realtimeTrainPositionRepository: positionRepo,
              realtimeTrainCongestionRepository: congestionRepo,
            ),
          ),
        ),
      );
    }

    await tester.pumpWidget(build(congestionRepo1));
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('realtimeTrainHitTarget-seoul-4|4612')),
    );
    await tester.pumpAndSettle();
    expect(
      find.byKey(const Key('realtimeTrainCongestionSection')),
      findsOneWidget,
    );

    await tester.pumpWidget(build(congestionRepo2));
    await tester.pumpAndSettle();
    expect(
      find.byKey(const Key('realtimeTrainCongestionSection')),
      findsNothing,
    );
    expect(
      find.byKey(const Key('realtimeTrainPopover-seoul-4|4612')),
      findsOneWidget,
    );
  });

  testWidgets('비수도권(부산)에서는 확대 배율에서도 열차 위치 요청을 보내지 않는다', (tester) async {
    final repo = _StubTrainPositionRepository(const []);
    const busanData = NetworkMapData(
      regions: [NetworkMapRegion(name: '부산')],
      selectedRegion: '부산',
      lines: [
        NetworkMapLine(
          id: 'busan-1',
          name: '부산 1호선',
          color: '#F06A00',
          region: '부산',
        ),
      ],
      stations: [
        NetworkMapStation(
          id: 'st-busan-1',
          nameKo: '서면',
          nameEn: 'Seomyeon',
          region: '부산',
          lineId: 'busan-1',
          stationCode: '119',
          sequence: 1,
          position: NetworkMapPosition(
            x: 100,
            y: 100,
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
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: NetworkMapObscuredTop(
            inset: const NetworkMapTopInsetMeasured(0),
            child: NetworkMapCanvas(
              data: busanData,
              initialViewport: null,
              focusedStationId: null,
              preserveFocusedStationScale: false,
              selectedStationId: null,
              selectionClearRevision: 0,
              onSetOrigin: (_) {},
              onSetWaypoint: (_) {},
              onSetDestination: (_) {},
              onClearOrigin: () {},
              onClearWaypoint: () {},
              onClearDestination: () {},
              onViewportChanged: (_) {},
              onSelectionDismissed: () {},
              onStationTapped: (_) {},
              realtimeTrainPositionRepository: repo,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(repo.requestCount, 0);
    expect(
      find.byKey(const Key('networkMapRealtimeTrainOverlay')),
      findsNothing,
    );
  });

  test('hitTestRealtimeTrainMarker와 shouldRepaint가 경계 조건을 정확히 판정한다', () {
    const trainA = ProjectedRealtimeTrain(
      id: 'seoul-4|4001',
      canonicalLineId: 'seoul-4',
      lineName: '수도권 4호선',
      lineBadgeLabel: '4',
      lineColor: Color(0xFF00A5DE),
      trainNo: '4001',
      stationId: 'st-1',
      stationName: '상록수',
      destination: '당고개',
      direction: RealtimeTrainDirection.up,
      motionState: RealtimeTrainMotionState.arrived,
      sourcePosition: Offset(100, 100),
      headingRadians: 0,
      providerReceivedAt: '',
      sourceNotice: '',
    );
    const trainB = ProjectedRealtimeTrain(
      id: 'seoul-4|4002',
      canonicalLineId: 'seoul-4',
      lineName: '수도권 4호선',
      lineBadgeLabel: '4',
      lineColor: Color(0xFF00A5DE),
      trainNo: '4002',
      stationId: 'st-2',
      stationName: '한대앞',
      destination: '오이도',
      direction: RealtimeTrainDirection.down,
      motionState: RealtimeTrainMotionState.departed,
      sourcePosition: Offset(120, 100),
      headingRadians: 0,
      providerReceivedAt: '',
      sourceNotice: '',
    );
    const markers = [
      VisibleRealtimeTrainMarker(train: trainA, screenCenter: Offset(100, 100)),
      VisibleRealtimeTrainMarker(train: trainB, screenCenter: Offset(120, 100)),
    ];

    expect(
      hitTestRealtimeTrainMarker(
        viewportPoint: const Offset(100, 100),
        visibleMarkers: const [],
        markerSize: kRealtimeTrainMarkerMinSize,
      ),
      isNull,
    );
    expect(
      hitTestRealtimeTrainMarker(
        viewportPoint: const Offset(115, 100),
        visibleMarkers: markers,
        markerSize: kRealtimeTrainMarkerMaxSize,
      )?.train.trainNo,
      '4002',
    );
    expect(
      hitTestRealtimeTrainMarker(
        viewportPoint: const Offset(300, 300),
        visibleMarkers: markers,
        markerSize: kRealtimeTrainMarkerMinSize,
      ),
      isNull,
    );

    final basePainter = RealtimeTrainOverlayPainter(
      markers: markers,
      markerSize: kRealtimeTrainMarkerMinSize,
      badgePainters: const {},
      selectedTrainId: 'seoul-4|4001',
    );
    expect(
      basePainter.shouldRepaint(
        RealtimeTrainOverlayPainter(
          markers: markers,
          markerSize: kRealtimeTrainMarkerMinSize,
          badgePainters: const {},
          selectedTrainId: 'seoul-4|4001',
        ),
      ),
      isFalse,
    );
    expect(
      basePainter.shouldRepaint(
        RealtimeTrainOverlayPainter(
          markers: markers,
          markerSize: kRealtimeTrainMarkerMaxSize,
          badgePainters: const {},
          selectedTrainId: 'seoul-4|4001',
        ),
      ),
      isTrue,
    );
    expect(
      basePainter.shouldRepaint(
        RealtimeTrainOverlayPainter(
          markers: markers,
          markerSize: kRealtimeTrainMarkerMinSize,
          badgePainters: const {},
          selectedTrainId: 'seoul-4|4002',
        ),
      ),
      isTrue,
    );
  });

  testWidgets('RealtimeTrainOverlayLayer는 이동 애니메이션·배지 글꼴 캐시 갱신·컨트롤러 교체를 처리한다', (
    tester,
  ) async {
    var now = DateTime.utc(2026, 12, 20, 9, 0, 0);
    var moved = false;
    final data = const NetworkMapData(
      regions: [NetworkMapRegion(name: '수도권')],
      selectedRegion: '수도권',
      lines: [
        NetworkMapLine(
          id: 'line-6e39be0cb6e2',
          name: '수도권 경의중앙선',
          color: '#77C4A3',
          region: '수도권',
        ),
        NetworkMapLine(
          id: 'line-8604048b6430',
          name: '수도권 GTX-A',
          color: '#9A6292',
          region: '수도권',
        ),
      ],
      stations: [
        NetworkMapStation(
          id: 'st-gj-1',
          nameKo: '문산',
          nameEn: 'Munsan',
          region: '수도권',
          lineId: 'line-6e39be0cb6e2',
          stationCode: 'K335',
          sequence: 1,
          position: NetworkMapPosition(
            x: 100,
            y: 120,
            labelDx: 0,
            labelDy: 0,
            upPath: '',
            downPath: '',
            sourceId: 'test',
          ),
        ),
        NetworkMapStation(
          id: 'st-gj-2',
          nameKo: '파주',
          nameEn: 'Paju',
          region: '수도권',
          lineId: 'line-6e39be0cb6e2',
          stationCode: 'K334',
          sequence: 2,
          position: NetworkMapPosition(
            x: 180,
            y: 120,
            labelDx: 0,
            labelDy: 0,
            upPath: '',
            downPath: '',
            sourceId: 'test',
          ),
        ),
        NetworkMapStation(
          id: 'st-gtx-1',
          nameKo: '수서',
          nameEn: 'Suseo',
          region: '수도권',
          lineId: 'line-8604048b6430',
          stationCode: 'X108',
          sequence: 1,
          position: NetworkMapPosition(
            x: 140,
            y: 160,
            labelDx: 0,
            labelDy: 0,
            upPath: '',
            downPath: '',
            sourceId: 'test',
          ),
        ),
      ],
      edges: [
        NetworkMapEdge(
          id: 'e-gj',
          lineId: 'line-6e39be0cb6e2',
          fromStationId: 'st-gj-1',
          toStationId: 'st-gj-2',
          accessibilityStatus: 'GOOD',
          reliabilityScore: 100,
        ),
      ],
      positionSources: [],
    );
    final projector = RealtimeTrainProjector.fromMapData(
      data: data,
      structuredMap: data.toStructuredRouteMap(),
      lineColors: const {
        'line-6e39be0cb6e2': Color(0xFF77C4A3),
        'line-8604048b6430': Color(0xFF9A6292),
      },
    );

    final repo = _DynamicTrainPositionRepository((query) async {
      if (query.lineId == 'line-6e39be0cb6e2') {
        return RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: now.toIso8601String(),
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1063',
              stationName: moved ? '파주' : '문산',
              trainNo: '5001',
              trainStatus: '1',
              direction: '1',
              destination: '파주',
              providerReceivedAt: now.toIso8601String(),
            ),
          ],
        );
      }
      return RealtimeTrainPositionSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: now.toIso8601String(),
        trainPositions: [
          RealtimeTrainPosition(
            lineId: '1032',
            stationName: '수서',
            trainNo: 'A001',
            trainStatus: '1',
            direction: '1',
            destination: '수서',
            providerReceivedAt: now.toIso8601String(),
          ),
        ],
      );
    });
    final controller1 = RealtimeTrainController(
      repository: repo,
      pollInterval: const Duration(minutes: 5),
      lineCooldown: const Duration(seconds: 12),
      clockOverride: Clock(() => now),
    );
    final controller2 = RealtimeTrainController(
      repository: repo,
      pollInterval: const Duration(minutes: 5),
      clockOverride: Clock(() => now),
    );

    final lineGj = realtimeCoveredLineById('line-6e39be0cb6e2')!;
    final lineGtx = realtimeCoveredLineById('line-8604048b6430')!;
    controller1.updateContext(
      projector: projector,
      visibleByZoom: true,
      visibleLines: [lineGj, lineGtx],
    );
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 10)),
    );

    MapCameraState cameraFor(double scale) => MapCameraState(
      sourceBounds: const Rect.fromLTWH(0, 0, 400, 400),
      viewportSize: const Size(360, 600),
      center: const Offset(140, 140),
      scale: scale,
      minScale: 0.2,
      maxScale: 4.8,
      revision: 1,
    );

    // 1) 2글자('경의')·3글자('GTX') 배지를 작은 폰트 크기로 렌더.
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SizedBox(
            width: 360,
            height: 600,
            child: RealtimeTrainOverlayLayer(
              controller: controller1,
              camera: cameraFor(1.2),
              designScale: 1.34,
              sourceOrigin: Offset.zero,
              selectedTrainId: null,
            ),
          ),
        ),
      ),
    );
    expect(
      find.byKey(const Key('networkMapRealtimeTrainOverlay')),
      findsOneWidget,
    );

    // 2) 배율 증가로 markerSize/fontSize 변화(> 0.25) -> 기존 TextPainter dispose 후 재생성.
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SizedBox(
            width: 360,
            height: 600,
            child: RealtimeTrainOverlayLayer(
              controller: controller1,
              camera: cameraFor(4.0),
              designScale: 1.34,
              sourceOrigin: Offset.zero,
              selectedTrainId: null,
            ),
          ),
        ),
      ),
    );

    // 3) 열차 위치 이동 -> hasMovementInLatestTransition == true -> 900ms forward 애니메이션 구동.
    moved = true;
    now = now.add(const Duration(seconds: 20));
    await tester.runAsync(controller1.refreshNow);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 450));
    await tester.pump(const Duration(milliseconds: 500));

    // 4) didUpdateWidget에서 controller 교체 시 리스너를 재등록한다.
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SizedBox(
            width: 360,
            height: 600,
            child: RealtimeTrainOverlayLayer(
              controller: controller2,
              camera: cameraFor(4.0),
              designScale: 1.34,
              sourceOrigin: Offset.zero,
              selectedTrainId: null,
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.pumpWidget(const SizedBox.shrink());
    controller1.dispose();
    controller2.dispose();
  });

  testWidgets('NetworkMapCanvas는 라이프사이클·캔버스 히트·빈 곳 탭·축소 해제·저장소/권역 교체를 처리한다', (
    tester,
  ) async {
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    final repo1 = _StubTrainPositionRepository(const [
      RealtimeTrainPosition(
        lineId: '1004',
        stationName: '한대앞',
        trainNo: '4612',
        trainStatus: '2',
        direction: '1',
        destination: '중앙',
      ),
    ]);
    final repo2 = _StubTrainPositionRepository(const [
      RealtimeTrainPosition(
        lineId: '1004',
        stationName: '한대앞',
        trainNo: '4612',
        trainStatus: '2',
        direction: '1',
        destination: '중앙',
      ),
    ]);
    const busanData = NetworkMapData(
      regions: [NetworkMapRegion(name: '부산')],
      selectedRegion: '부산',
      lines: [
        NetworkMapLine(
          id: 'busan-1',
          name: '부산 1호선',
          color: '#F06A00',
          region: '부산',
        ),
      ],
      stations: [
        NetworkMapStation(
          id: 'st-busan-1',
          nameKo: '서면',
          nameEn: 'Seomyeon',
          region: '부산',
          lineId: 'busan-1',
          stationCode: '119',
          sequence: 1,
          position: NetworkMapPosition(
            x: 100,
            y: 100,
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
    );

    Widget buildCanvas({
      required NetworkMapData data,
      required RealtimeTrainPositionRepository repo,
      Rect? initialViewport,
      Size canvasSize = const Size(400, 700),
    }) {
      return MaterialApp(
        home: Scaffold(
          body: SizedBox(
            width: canvasSize.width,
            height: canvasSize.height,
            child: NetworkMapObscuredTop(
              inset: const NetworkMapTopInsetMeasured(0),
              child: NetworkMapCanvas(
                data: data,
                initialViewport: initialViewport,
                focusedStationId: null,
                preserveFocusedStationScale: false,
                selectedStationId: null,
                selectionClearRevision: 0,
                onSetOrigin: (_) {},
                onSetWaypoint: (_) {},
                onSetDestination: (_) {},
                onClearOrigin: () {},
                onClearWaypoint: () {},
                onClearDestination: () {},
                onViewportChanged: (_) {},
                onSelectionDismissed: () {},
                onStationTapped: (_) {},
                realtimeTrainPositionRepository: repo,
              ),
            ),
          ),
        ),
      );
    }

    await tester.pumpWidget(
      buildCanvas(data: _capitalCorridorData(), repo: repo1),
    );
    await tester.pumpAndSettle();

    // 라이프사이클 paused -> resumed 전환.
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    await tester.pump();
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();

    // 깊은 배율로 확대해 markerSize.width = 44.0 (hitRadius = 24.2 > hitWidth/2 = 24.0) 확보.
    // 열차 마커 중심을 기준으로 핀치 확대해 마커가 화면 밖으로 나가지 않도록 유지한다.
    final hitTarget = find.byKey(
      const Key('realtimeTrainHitTarget-seoul-4|4612'),
    );
    expect(hitTarget, findsOneWidget);
    final zoomCenter = tester.getCenter(hitTarget);
    final zoomIn1 = await tester.startGesture(
      zoomCenter + const Offset(-30, 0),
    );
    final zoomIn2 = await tester.startGesture(zoomCenter + const Offset(30, 0));
    await tester.pump();
    await zoomIn1.moveTo(zoomCenter + const Offset(-55, 0));
    await zoomIn2.moveTo(zoomCenter + const Offset(55, 0));
    await tester.pump();
    await zoomIn1.moveTo(zoomCenter + const Offset(-130, 0));
    await zoomIn2.moveTo(zoomCenter + const Offset(130, 0));
    await tester.pump();
    await zoomIn1.up();
    await zoomIn2.up();
    await tester.pumpAndSettle();

    // 1) 히트 타깃(48x48, 반폭 24.0) 바깥이면서 캔버스 히트 반경(44*0.55=24.2) 안쪽을 탭해
    //    _trySelectRealtimeTrainAt 경로로 선택 + 위쪽 팝오버 배치(preferredTop >= minTop) 검증.
    expect(hitTarget, findsOneWidget);
    final markerCenter = tester.getCenter(hitTarget);
    await tester.tapAt(markerCenter + const Offset(24.1, 0));
    await tester.pumpAndSettle();
    expect(
      find.byKey(const Key('realtimeTrainPopover-seoul-4|4612')),
      findsOneWidget,
    );

    // 2) 빈 캔버스 영역 탭 시 열차 선택 해제.
    await tester.tapAt(const Offset(10, 580));
    await tester.pumpAndSettle();
    expect(
      find.byKey(const Key('realtimeTrainPopover-seoul-4|4612')),
      findsNothing,
    );

    // 3) 다시 선택한 뒤 뷰포트 크기 축소로 배율이 임계 미만이 되면 열차 선택이 자동 해제된다.
    await tester.tap(hitTarget);
    await tester.pumpAndSettle();
    expect(
      find.byKey(const Key('realtimeTrainPopover-seoul-4|4612')),
      findsOneWidget,
    );
    await tester.pumpWidget(
      buildCanvas(
        data: _capitalCorridorData(),
        repo: repo1,
        canvasSize: const Size(80, 140),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      find.byKey(const Key('realtimeTrainPopover-seoul-4|4612')),
      findsNothing,
    );

    // 4) didUpdateWidget에서 repository 교체 및 권역 변경 처리.
    await tester.pumpWidget(
      buildCanvas(data: _capitalCorridorData(), repo: repo2),
    );
    await tester.pumpAndSettle();
    await tester.pumpWidget(buildCanvas(data: busanData, repo: repo2));
    await tester.pumpAndSettle();
  });

  test('RealtimeTrainOverlayPainter.shouldRepaint는 정지 동일 마커에서 false를 반환한다', () {
    const trainA = ProjectedRealtimeTrain(
      id: 'seoul-4|4001',
      canonicalLineId: 'seoul-4',
      lineName: '수도권 4호선',
      lineBadgeLabel: '4',
      lineColor: Color(0xFF00A5DE),
      trainNo: '4001',
      stationId: 'st-1',
      stationName: '상록수',
      destination: '당고개',
      direction: RealtimeTrainDirection.up,
      motionState: RealtimeTrainMotionState.arrived,
      sourcePosition: Offset(200, 200),
      headingRadians: 0,
      providerReceivedAt: '',
      sourceNotice: '',
    );
    final markers1 = [
      const VisibleRealtimeTrainMarker(
        train: trainA,
        screenCenter: Offset(100, 120),
      ),
    ];
    final markers2 = [
      const VisibleRealtimeTrainMarker(
        train: trainA,
        screenCenter: Offset(100, 120),
      ),
    ];
    final markersMoved = [
      VisibleRealtimeTrainMarker(
        train: trainA.copyWith(headingRadians: 1.0),
        screenCenter: const Offset(100, 120),
      ),
    ];

    final base = RealtimeTrainOverlayPainter(
      markers: markers1,
      markerSize: kRealtimeTrainMarkerMinSize,
      badgePainters: const {},
    );
    final sameRef = RealtimeTrainOverlayPainter(
      markers: markers1,
      markerSize: kRealtimeTrainMarkerMinSize,
      badgePainters: const {},
    );
    final valueEqual = RealtimeTrainOverlayPainter(
      markers: markers2,
      markerSize: kRealtimeTrainMarkerMinSize,
      badgePainters: const {},
    );
    final differentLength = RealtimeTrainOverlayPainter(
      markers: const [],
      markerSize: kRealtimeTrainMarkerMinSize,
      badgePainters: const {},
    );
    final differentHeading = RealtimeTrainOverlayPainter(
      markers: markersMoved,
      markerSize: kRealtimeTrainMarkerMinSize,
      badgePainters: const {},
    );
    final differentSize = RealtimeTrainOverlayPainter(
      markers: markers1,
      markerSize: kRealtimeTrainMarkerMaxSize,
      badgePainters: const {},
    );
    final differentSelection = RealtimeTrainOverlayPainter(
      markers: markers1,
      markerSize: kRealtimeTrainMarkerMinSize,
      badgePainters: const {},
      selectedTrainId: 'seoul-4|4001',
    );
    final differentBadgeLabel = RealtimeTrainOverlayPainter(
      markers: [
        VisibleRealtimeTrainMarker(
          train: ProjectedRealtimeTrain(
            id: trainA.id,
            canonicalLineId: trainA.canonicalLineId,
            lineName: trainA.lineName,
            lineBadgeLabel: '2',
            lineColor: trainA.lineColor,
            trainNo: trainA.trainNo,
            stationId: trainA.stationId,
            stationName: trainA.stationName,
            destination: trainA.destination,
            direction: trainA.direction,
            motionState: trainA.motionState,
            sourcePosition: trainA.sourcePosition,
            headingRadians: trainA.headingRadians,
            providerReceivedAt: trainA.providerReceivedAt,
            sourceNotice: trainA.sourceNotice,
          ),
          screenCenter: const Offset(100, 120),
        ),
      ],
      markerSize: kRealtimeTrainMarkerMinSize,
      badgePainters: const {},
    );
    final differentBadgeMap = RealtimeTrainOverlayPainter(
      markers: markers1,
      markerSize: kRealtimeTrainMarkerMinSize,
      badgePainters: <String, TextPainter>{},
    );

    expect(sameRef.shouldRepaint(base), isFalse);
    expect(valueEqual.shouldRepaint(base), isFalse);
    expect(differentLength.shouldRepaint(base), isTrue);
    expect(differentHeading.shouldRepaint(base), isTrue);
    expect(differentSize.shouldRepaint(base), isTrue);
    expect(differentSelection.shouldRepaint(base), isTrue);
    expect(differentBadgeLabel.shouldRepaint(base), isTrue);
    expect(differentBadgeMap.shouldRepaint(base), isTrue);
  });

  testWidgets('RealtimeTrainOverlayPainter는 배지 라벨을 마커 중심 기준으로 그린다', (
    tester,
  ) async {
    const train = ProjectedRealtimeTrain(
      id: 'seoul-4|4001',
      canonicalLineId: 'seoul-4',
      lineName: '수도권 4호선',
      lineBadgeLabel: '4',
      lineColor: Color(0xFF00A5DE),
      trainNo: '4001',
      stationId: 'st-1',
      stationName: '상록수',
      destination: '당고개',
      direction: RealtimeTrainDirection.up,
      motionState: RealtimeTrainMotionState.arrived,
      sourcePosition: Offset(100, 100),
      headingRadians: 0,
      providerReceivedAt: '',
      sourceNotice: '',
    );
    const marker = VisibleRealtimeTrainMarker(
      train: train,
      screenCenter: Offset(100, 120),
    );
    final labelPainter = TextPainter(
      text: const TextSpan(text: '4', style: TextStyle(fontSize: 8)),
      textDirection: TextDirection.ltr,
      maxLines: 1,
    )..layout();
    addTearDown(labelPainter.dispose);
    final canvas = _RecordingCanvas();

    RealtimeTrainOverlayPainter(
      markers: const [marker],
      markerSize: kRealtimeTrainMarkerMinSize,
      badgePainters: {'4': labelPainter},
    ).paint(canvas, const Size(360, 600));

    final expected =
        marker.screenCenter +
        Offset(
          -kRealtimeTrainMarkerMinSize.width * 0.14 - labelPainter.width * 0.5,
          -labelPainter.height * 0.5,
        );
    expect(canvas.paragraphPositions, hasLength(1));
    expect(canvas.paragraphPositions.single.dx, closeTo(expected.dx, 1e-6));
    expect(canvas.paragraphPositions.single.dy, closeTo(expected.dy, 1e-6));
    expect(canvas.saveCount, canvas.restoreCount);
  });

  testWidgets(
    'RealtimeTrainOverlayLayer는 동일 transitionGeneration의 controller 교체 시 캐시를 무효화한다',
    (tester) async {
      final data = _capitalCorridorData();
      final projector = RealtimeTrainProjector.fromMapData(
        data: data,
        structuredMap: data.toStructuredRouteMap(),
        lineColors: const {'seoul-4': Color(0xFF00A5DE)},
      );
      final line4 = realtimeCoveredLineById('seoul-4')!;
      final now = DateTime.utc(2026, 12, 21, 9, 0, 0);
      final controllerA = RealtimeTrainController(
        repository: _StubTrainPositionRepository(const [
          RealtimeTrainPosition(
            lineId: '1004',
            stationName: '한대앞',
            trainNo: '4101',
            trainStatus: '2',
            direction: '1',
            destination: '중앙',
          ),
        ]),
        pollInterval: const Duration(minutes: 5),
        clockOverride: Clock.fixed(now),
      );
      final controllerB = RealtimeTrainController(
        repository: _StubTrainPositionRepository(const [
          RealtimeTrainPosition(
            lineId: '1004',
            stationName: '상록수',
            trainNo: '4999',
            trainStatus: '1',
            direction: '0',
            destination: '한대앞',
          ),
        ]),
        pollInterval: const Duration(minutes: 5),
        clockOverride: Clock.fixed(now),
      );
      try {
        controllerA.updateContext(
          projector: projector,
          visibleByZoom: true,
          visibleLines: [line4],
        );
        controllerB.updateContext(
          projector: projector,
          visibleByZoom: true,
          visibleLines: [line4],
        );
        await tester.pump();
        expect(
          controllerA.transitionGeneration,
          controllerB.transitionGeneration,
        );

        const camera = MapCameraState(
          sourceBounds: Rect.fromLTWH(0, 0, 400, 400),
          viewportSize: Size(400, 400),
          center: Offset(200, 120),
          scale: 1.5,
          minScale: 0.5,
          maxScale: 4.0,
          revision: 1,
          initialScale: 1.0,
        );

        await tester.pumpWidget(
          MaterialApp(
            home: RealtimeTrainOverlayLayer(
              controller: controllerA,
              camera: camera,
              designScale: 1.0,
              sourceOrigin: Offset.zero,
              selectedTrainId: null,
            ),
          ),
        );
        await tester.pumpAndSettle();

        final paintA = tester.widget<CustomPaint>(
          find.byKey(const Key('networkMapRealtimeTrainOverlay')),
        );
        expect(
          (paintA.painter! as RealtimeTrainOverlayPainter)
              .markers
              .single
              .train
              .trainNo,
          '4101',
        );

        await tester.pumpWidget(
          MaterialApp(
            home: RealtimeTrainOverlayLayer(
              controller: controllerB,
              camera: camera,
              designScale: 1.0,
              sourceOrigin: Offset.zero,
              selectedTrainId: null,
            ),
          ),
        );
        await tester.pumpAndSettle();

        final paintB = tester.widget<CustomPaint>(
          find.byKey(const Key('networkMapRealtimeTrainOverlay')),
        );
        expect(
          (paintB.painter! as RealtimeTrainOverlayPainter)
              .markers
              .single
              .train
              .trainNo,
          '4999',
        );
      } finally {
        await tester.pumpWidget(const SizedBox.shrink());
        controllerA.dispose();
        controllerB.dispose();
      }
    },
  );

  testWidgets('열차 팝오버와 칸별 혼잡도 섹션은 관측 기준 시각을 화면과 시맨틱에 함께 표시한다', (tester) async {
    final handle = tester.ensureSemantics();
    const train = ProjectedRealtimeTrain(
      id: 'seoul-4|4612',
      canonicalLineId: 'seoul-4',
      lineName: '수도권 4호선',
      lineBadgeLabel: '4',
      lineColor: Color(0xFF00A5DE),
      trainNo: '4612',
      stationId: 'st-handaeap',
      stationName: '한대앞',
      destination: '중앙',
      direction: RealtimeTrainDirection.down,
      motionState: RealtimeTrainMotionState.departed,
      sourcePosition: Offset(200, 120),
      headingRadians: 0,
      providerReceivedAt: '2026-12-18T05:14:00Z',
      sourceNotice: '열차 위치는 GPS가 아니라 운행 정보 기준 위치입니다.',
    );
    const freshCongestion = RealtimeTrainCongestionSnapshot(
      status: RealtimeSnapshotStatus.fresh,
      dataUpdatedAt: '2026-12-18T05:15:00Z',
      cars: [
        RealtimeTrainCarCongestion(
          carNumber: 1,
          grade: RealtimeTrainCongestionGrade.relaxed,
          ratePercent: 25,
        ),
        RealtimeTrainCarCongestion(
          carNumber: 2,
          grade: RealtimeTrainCongestionGrade.normal,
          ratePercent: 55,
        ),
      ],
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SizedBox(
            width: 340,
            child: RealtimeTrainPopover(
              train: train,
              congestion: freshCongestion,
              onClose: () {},
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('realtimeTrainPopoverReceivedAt')),
      findsOneWidget,
    );
    expect(find.text('오후 2:14 기준'), findsOneWidget);
    expect(
      find.byKey(const Key('realtimeTrainCongestionReceivedAt')),
      findsOneWidget,
    );
    expect(find.text('오후 2:15 기준'), findsOneWidget);
    expect(find.bySemanticsLabel(RegExp('오후 2시 14분 기준')), findsOneWidget);
    final popoverLabel = tester
        .getSemantics(find.bySemanticsLabel(RegExp('^수도권 4호선 4612열차, ')))
        .getSemanticsData()
        .label;
    expect('운행 정보 기준 위치'.allMatches(popoverLabel), hasLength(1));

    // stale·unsupported·unavailable·loading 혼잡도는 Fail-Closed로 숨긴다.
    for (final status in const [
      RealtimeSnapshotStatus.loading,
      RealtimeSnapshotStatus.stale,
      RealtimeSnapshotStatus.unsupported,
      RealtimeSnapshotStatus.unavailable,
    ]) {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SizedBox(
              width: 340,
              child: RealtimeTrainPopover(
                train: train,
                congestion: RealtimeTrainCongestionSnapshot(
                  status: status,
                  dataUpdatedAt: '2026-12-18T05:15:00Z',
                  cars: freshCongestion.cars,
                ),
                onClose: () {},
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        find.byKey(const Key('realtimeTrainCongestionSection')),
        findsNothing,
        reason: 'congestion status=${status.name} must stay hidden',
      );
      expect(find.text('오후 2:14 기준'), findsOneWidget);
    }
    handle.dispose();
  });

  for (final (locale, expectedLine, expectedDest, expectedStatus) in const [
    (
      Locale('en'),
      'Line 4',
      'To Sadang · Downbound',
      'Seoul Station Arrived (stopped)',
    ),
    (Locale('ja'), '首都圏4号線', 'サダン行き · 下り', 'ソウル駅 到着（停車）'),
    (Locale('zh'), '首都圈4号线', '开往舍堂 · 下行', '首尔站 到站（停车）'),
  ]) {
    testWidgets('${locale.languageCode} 실시간 열차 팝오버는 노선명·행선지·역 상태를 번역 표시한다', (
      tester,
    ) async {
      final semantics = tester.ensureSemantics();
      const train = ProjectedRealtimeTrain(
        id: 'seoul-4|4801',
        canonicalLineId: 'seoul-4',
        lineName: '수도권 4호선',
        lineNameEn: 'Line 4',
        lineNameJa: '首都圏4号線',
        lineNameZhHans: '首都圈4号线',
        lineBadgeLabel: '4',
        lineColor: Color(0xFF00A5DE),
        trainNo: '4801',
        stationId: 'st-seoul',
        stationName: '서울역',
        stationNameEn: 'Seoul Station',
        stationNameJa: 'ソウル駅',
        stationNameZhHans: '首尔站',
        destination: '사당',
        destinationEn: 'Sadang',
        destinationJa: 'サダン',
        destinationZhHans: '舍堂',
        direction: RealtimeTrainDirection.down,
        motionState: RealtimeTrainMotionState.arrived,
        sourcePosition: Offset(100, 100),
        headingRadians: 0,
        providerReceivedAt: '2026-12-29T05:14:00Z',
        sourceNotice: '열차 위치는 GPS가 아니라 운행 정보 기준 위치입니다.',
      );

      await tester.pumpWidget(
        MaterialApp(
          key: ValueKey('train-popover-${locale.languageCode}'),
          locale: locale,
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: Scaffold(
            body: SizedBox(
              width: 340,
              child: RealtimeTrainPopover(train: train, onClose: () {}),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.bySemanticsLabel(RegExp(expectedLine)), findsOneWidget);
      expect(find.text(expectedDest), findsOneWidget);
      expect(find.text(expectedStatus), findsOneWidget);
      expect(find.bySemanticsLabel(RegExp('수도권 4호선')), findsNothing);
      expect(find.text('사당행 · 하행'), findsNothing);
      expect(tester.takeException(), isNull);
      semantics.dispose();
    });
  }
}

class _DynamicTrainPositionRepository
    implements RealtimeTrainPositionRepository {
  _DynamicTrainPositionRepository(this.handler);

  final Future<RealtimeTrainPositionSnapshot> Function(
    RealtimeTrainPositionQuery query,
  )
  handler;

  @override
  Future<RealtimeTrainPositionSnapshot> trainPositions(
    RealtimeTrainPositionQuery query,
  ) => handler(query);
}

class _RecordingCanvas implements ui.Canvas {
  final List<Offset> paragraphPositions = <Offset>[];
  final List<Offset> _translations = <Offset>[];
  double _tx = 0;
  double _ty = 0;
  int saveCount = 0;
  int restoreCount = 0;

  @override
  void save() {
    saveCount += 1;
    _translations.add(Offset(_tx, _ty));
  }

  @override
  void restore() {
    restoreCount += 1;
    final previous = _translations.removeLast();
    _tx = previous.dx;
    _ty = previous.dy;
  }

  @override
  void translate(double dx, double dy) {
    _tx += dx;
    _ty += dy;
  }

  @override
  void rotate(double radians) {}

  @override
  void drawParagraph(ui.Paragraph paragraph, Offset offset) {
    paragraphPositions.add(Offset(_tx + offset.dx, _ty + offset.dy));
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => null;
}
