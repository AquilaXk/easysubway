import 'dart:io';

import 'package:easysubway_mobile/features/network_map/data/network_map_owner_labels_cache.dart';
import 'package:easysubway_mobile/features/network_map/data/network_map_owner_nodes_cache.dart';
import 'package:easysubway_mobile/features/network_map/domain/map_camera.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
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

    await tester.tap(find.byKey(const Key('realtimeTrainPopoverCloseButton')));
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('realtimeTrainPopover-seoul-4|4612')),
      findsNothing,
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
}
