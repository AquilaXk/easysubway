import 'dart:math' as math;
import 'dart:ui' show Color, Offset, Rect, Size;

import 'package:easysubway_mobile/features/network_map/domain/map_camera.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
import 'package:easysubway_mobile/features/network_map/domain/realtime_train_projector.dart';
import 'package:easysubway_mobile/features/network_map/domain/route_map_design_space.dart';
import 'package:easysubway_mobile/features/realtime/realtime_repository.dart';
import 'package:flutter_test/flutter_test.dart';

MapCameraState _cameraAtScale(double scale) => MapCameraState(
  sourceBounds: const Rect.fromLTWH(0, 0, 2000, 2000),
  viewportSize: const Size(384, 602),
  center: const Offset(200, 100),
  scale: scale,
  minScale: 0.2261,
  maxScale: 4.8,
  revision: 1,
  initialScale: 0.84,
);

NetworkMapStation _station({
  required String id,
  required String nameKo,
  required String lineId,
  required int sequence,
  required int x,
  required int y,
}) => NetworkMapStation(
  id: id,
  nameKo: nameKo,
  nameEn: nameKo,
  region: '수도권',
  lineId: lineId,
  stationCode: '$sequence',
  sequence: sequence,
  position: NetworkMapPosition(
    x: x,
    y: y,
    labelDx: 0,
    labelDy: 0,
    upPath: '',
    downPath: '',
    sourceId: 'test',
  ),
);

NetworkMapData _sampleLine4Data() => NetworkMapData(
  regions: const [NetworkMapRegion(name: '수도권')],
  selectedRegion: '수도권',
  lines: const [
    NetworkMapLine(
      id: 'seoul-4',
      name: '수도권 4호선',
      color: '#00A5DE',
      region: '수도권',
    ),
    NetworkMapLine(
      id: 'line-5500c1600f71',
      name: '수도권 김포골드라인',
      color: '#A17800',
      region: '수도권',
    ),
  ],
  stations: [
    _station(
      id: 'st-isu',
      nameKo: '총신대입구(이수)',
      lineId: 'seoul-4',
      sequence: 1,
      x: 100,
      y: 100,
    ),
    _station(
      id: 'st-sadang',
      nameKo: '사당',
      lineId: 'seoul-4',
      sequence: 2,
      x: 200,
      y: 100,
    ),
    _station(
      id: 'st-namtaeryeong',
      nameKo: '남태령',
      lineId: 'seoul-4',
      sequence: 3,
      x: 200,
      y: 200,
    ),
    _station(
      id: 'st-gimpo-airport',
      nameKo: '김포공항',
      lineId: 'line-5500c1600f71',
      sequence: 1,
      x: 150,
      y: 150,
    ),
  ],
  edges: const [
    NetworkMapEdge(
      id: 'e1',
      lineId: 'seoul-4',
      fromStationId: 'st-isu',
      toStationId: 'st-sadang',
      accessibilityStatus: 'GOOD',
      reliabilityScore: 100,
    ),
    NetworkMapEdge(
      id: 'e2',
      lineId: 'seoul-4',
      fromStationId: 'st-sadang',
      toStationId: 'st-namtaeryeong',
      accessibilityStatus: 'GOOD',
      reliabilityScore: 100,
    ),
  ],
  positionSources: const [],
  lineTracks: const [
    NetworkMapLineTrack(
      lineId: 'seoul-4',
      paths: ['M 100 100 L 150 80 L 200 100 L 200 200'],
    ),
  ],
);

void main() {
  group('배율 임계 및 마커 크기 정책', () {
    test('수도권 개요·초기 배율에서는 숨기고 확대 임계 이상에서 표시한다', () {
      const capitalDesignScale = 1.34;
      expect(
        shouldShowRealtimeTrains(
          camera: _cameraAtScale(0.2261),
          designScale: capitalDesignScale,
        ),
        isFalse,
      );
      expect(
        shouldShowRealtimeTrains(
          camera: _cameraAtScale(0.84),
          designScale: capitalDesignScale,
        ),
        isFalse,
      );
      expect(
        shouldShowRealtimeTrains(
          camera: _cameraAtScale(1.20),
          designScale: capitalDesignScale,
        ),
        isTrue,
      );
    });

    test('마커 크기는 참조 비율(2.38:1) 최소(32.0x13.5)에서 최대(44.0x18.5)로 보간된다', () {
      const designScale = 1.34;
      final atThreshold = realtimeTrainMarkerSize(
        camera: _cameraAtScale(1.18),
        designScale: designScale,
      );
      final atDeep = realtimeTrainMarkerSize(
        camera: _cameraAtScale(3.6),
        designScale: designScale,
      );

      expect(atThreshold.width, closeTo(32.0, 0.4));
      expect(atThreshold.height, closeTo(13.5, 0.3));
      expect(atDeep, equals(kRealtimeTrainMarkerMaxSize));
    });

    test('비정상 designScale(0·음수·NaN)은 안전하게 미표시로 닫는다', () {
      expect(
        shouldShowRealtimeTrains(camera: _cameraAtScale(2.0), designScale: 0),
        isFalse,
      );
      expect(
        shouldShowRealtimeTrains(camera: _cameraAtScale(2.0), designScale: -1),
        isFalse,
      );
      expect(
        shouldShowRealtimeTrains(
          camera: _cameraAtScale(2.0),
          designScale: double.nan,
        ),
        isFalse,
      );
    });
  });

  group('열차 좌표 투영 및 커버리지 경계', () {
    test('운행 상태(도착·진입·출발·운행중)를 선로 폴리라인 위에 투영한다', () {
      final data = _sampleLine4Data();
      final structured = data.toStructuredRouteMap();
      final projector = RealtimeTrainProjector.fromMapData(
        data: data,
        structuredMap: structured,
        lineColors: const {'seoul-4': Color(0xFF00A5DE)},
      );

      final snapshot = const RealtimeTrainPositionSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        sourceNotice: '열차 위치는 GPS가 아니라 운행 정보 기준 위치입니다.',
        trainPositions: [
          RealtimeTrainPosition(
            lineId: '1004',
            stationName: '사당',
            trainNo: '4001',
            trainStatus: '1', // 도착
            direction: '1', // 하행(남태령 방면)
            destination: '남태령',
          ),
          RealtimeTrainPosition(
            lineId: '1004',
            stationName: '사당',
            trainNo: '4002',
            trainStatus: '0', // 진입(이수 -> 사당)
            direction: '1',
            destination: '남태령',
          ),
          RealtimeTrainPosition(
            lineId: '1004',
            stationName: '사당',
            trainNo: '4003',
            trainStatus: '2', // 출발(사당 -> 남태령)
            direction: '1',
            destination: '남태령',
          ),
          RealtimeTrainPosition(
            lineId: '1004',
            stationName: '이수', // 괄호 부역명 매칭
            trainNo: '4004',
            trainStatus: '1',
            direction: '1',
            destination: '남태령',
          ),
        ],
      );

      final trains = projector.projectLine(
        canonicalLineId: 'seoul-4',
        snapshot: snapshot,
      );
      expect(trains, hasLength(4));

      final byNo = {for (final t in trains) t.trainNo: t};
      // 도착: 사당역 정확히 위치, 아래쪽(+Y, pi/2) 향함
      expect(byNo['4001']!.motionState, RealtimeTrainMotionState.arrived);
      expect(byNo['4001']!.sourcePosition, const Offset(200, 100));
      expect(byNo['4001']!.headingRadians, closeTo(math.pi / 2, 0.05));

      // 진입: 이수(100,100) -> 경유(150,80) -> 사당(200,100) 폴리라인의 78% 지점(y < 100)
      expect(byNo['4002']!.motionState, RealtimeTrainMotionState.approaching);
      expect(byNo['4002']!.sourcePosition.dx, greaterThan(165));
      expect(byNo['4002']!.sourcePosition.dx, lessThan(200));
      expect(byNo['4002']!.sourcePosition.dy, lessThan(100));

      // 출발: 사당(200,100) -> 남태령(200,200)의 28% 지점
      expect(byNo['4003']!.motionState, RealtimeTrainMotionState.departed);
      expect(byNo['4003']!.sourcePosition.dx, closeTo(200, 0.1));
      expect(byNo['4003']!.sourcePosition.dy, closeTo(128, 0.5));

      // 괄호 부역명('이수' -> '총신대입구(이수)') 매칭
      expect(byNo['4004']!.stationId, 'st-isu');
    });

    test('식별 불가 역과 커버리지 밖 노선·권역은 추정 위치를 만들지 않고 제외한다', () {
      final data = _sampleLine4Data();
      final projector = RealtimeTrainProjector.fromMapData(
        data: data,
        structuredMap: data.toStructuredRouteMap(),
        lineColors: const {'seoul-4': Color(0xFF00A5DE)},
      );

      final visible = projector.visibleCoveredLines(
        const Rect.fromLTWH(0, 0, 400, 400),
      );
      expect(visible.map((l) => l.lineId), ['seoul-4']);

      final projected = projector.projectLine(
        canonicalLineId: 'seoul-4',
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '없는역',
              trainNo: '4999',
              trainStatus: '1',
              direction: '0',
              destination: '당고개',
            ),
          ],
        ),
      );
      expect(projected, isEmpty);

      // 비수도권(부산)은 커버리지 자체가 비어 있다.
      final busanData = const NetworkMapData(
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
        stations: [],
        edges: [],
        positionSources: [],
      );
      final busanProjector = RealtimeTrainProjector.fromMapData(
        data: busanData,
        structuredMap: busanData.toStructuredRouteMap(),
        lineColors: const {},
      );
      expect(busanProjector.hasCoverage, isFalse);
    });

    test('같은 역에 상·하행 열차가 겹치면 진행 방향 오른편으로 분리된다', () {
      final data = _sampleLine4Data();
      final projector = RealtimeTrainProjector.fromMapData(
        data: data,
        structuredMap: data.toStructuredRouteMap(),
        lineColors: const {'seoul-4': Color(0xFF00A5DE)},
      );

      final projected = projector.projectLine(
        canonicalLineId: 'seoul-4',
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '사당',
              trainNo: '4101',
              trainStatus: '1',
              direction: '0',
              destination: '총신대입구(이수)',
            ),
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '사당',
              trainNo: '4102',
              trainStatus: '1',
              direction: '1',
              destination: '남태령',
            ),
          ],
        ),
      );

      expect(projected, hasLength(2));
      expect(
        (projected[0].sourcePosition - projected[1].sourcePosition).distance,
        greaterThan(4.0),
      );
    });

    test('lerpAngleRadians는 ±pi 경계를 최단 회전 경로로 보간한다', () {
      final mid = lerpAngleRadians(math.pi * 0.9, -math.pi * 0.9, 0.5);
      expect(mid.abs(), closeTo(math.pi, 0.01));
    });
  });

  test('routeMapDesignSpaceFor 기본값과 결합 시 임계 계산이 일관된다', () {
    final data = _sampleLine4Data();
    final design = routeMapDesignSpaceFor(data.toStructuredRouteMap());
    expect(design.designScale, greaterThan(0));
  });
}
