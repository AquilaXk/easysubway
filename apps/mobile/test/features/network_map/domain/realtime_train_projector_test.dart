import 'dart:math' as math;
import 'dart:ui' show Color, Locale, Offset, Rect, Size;

import 'package:easysubway_mobile/core/l10n/l10n.dart';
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

    test('같은 역에 상·하행 열차가 겹치면 각 진행 방향 오른편으로 분리된다', () {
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
      final camera = _cameraAtScale(1.2);
      const designScale = 1.34;
      final markerSize = realtimeTrainMarkerSize(
        camera: camera,
        designScale: designScale,
      );
      final expectedOffsetSource =
          realtimeTrainRightLaneOffsetDp(markerSize: markerSize) / camera.scale;
      final displayPositions = [
        for (final train in projected)
          realtimeTrainRightLaneSourcePosition(
            sourcePosition: train.sourcePosition,
            headingRadians: train.headingRadians,
            camera: camera,
            markerSize: markerSize,
          ),
      ];
      expect(
        (displayPositions[0] - displayPositions[1]).distance,
        greaterThan(expectedOffsetSource),
      );
      for (var i = 0; i < projected.length; i += 1) {
        final delta = displayPositions[i] - projected[i].sourcePosition;
        final expectedNormal = realtimeTrainRightNormal(
          projected[i].headingRadians,
        );
        expect(
          delta.dx,
          closeTo(expectedNormal.dx * expectedOffsetSource, 1e-6),
        );
        expect(
          delta.dy,
          closeTo(expectedNormal.dy * expectedOffsetSource, 1e-6),
        );
      }
    });

    test('단일 열차도 진행 방향 오른편에 배치되고 마커 모서리-선로 여백이 1.5~4dp다', () {
      final data = _sampleLine4Data();
      final projector = RealtimeTrainProjector.fromMapData(
        data: data,
        structuredMap: data.toStructuredRouteMap(),
        lineColors: const {'seoul-4': Color(0xFF00A5DE)},
      );
      final camera = _cameraAtScale(1.2);
      const designScale = 1.34;
      final markerSize = realtimeTrainMarkerSize(
        camera: camera,
        designScale: designScale,
      );
      final edgeGapDp =
          realtimeTrainRightLaneOffsetDp(markerSize: markerSize) -
          markerSize.height * 0.5;
      expect(edgeGapDp, inInclusiveRange(1.5, 4.0));

      // 도착(사당, 다음 역 남태령=아래 방향) 단일 열차: 오른편(왼쪽)으로 이동.
      final verticalDown = projector
          .projectLine(
            canonicalLineId: 'seoul-4',
            snapshot: const RealtimeTrainPositionSnapshot(
              status: RealtimeSnapshotStatus.fresh,
              trainPositions: [
                RealtimeTrainPosition(
                  lineId: '1004',
                  stationName: '사당',
                  trainNo: '4301',
                  trainStatus: '1',
                  direction: '1',
                  destination: '남태령',
                ),
              ],
            ),
          )
          .single;
      final downDisplay = realtimeTrainRightLaneSourcePosition(
        sourcePosition: verticalDown.sourcePosition,
        headingRadians: verticalDown.headingRadians,
        camera: camera,
        markerSize: markerSize,
      );
      expect(downDisplay.dx, lessThan(verticalDown.sourcePosition.dx));
      expect(downDisplay.dy, closeTo(verticalDown.sourcePosition.dy, 1e-6));

      // 출발(사당 -> 남태령 아래)과 수평 오른쪽 진행: 선로 아래(+Y)로 이동.
      final horizontalRight = projector
          .projectLine(
            canonicalLineId: 'seoul-4',
            snapshot: const RealtimeTrainPositionSnapshot(
              status: RealtimeSnapshotStatus.fresh,
              trainPositions: [
                RealtimeTrainPosition(
                  lineId: '1004',
                  stationName: '이수',
                  trainNo: '4302',
                  trainStatus: '2',
                  direction: '1',
                  destination: '사당',
                ),
              ],
            ),
          )
          .single;
      final rightDisplay = realtimeTrainRightLaneSourcePosition(
        sourcePosition: horizontalRight.sourcePosition,
        headingRadians: horizontalRight.headingRadians,
        camera: camera,
        markerSize: markerSize,
      );
      expect(rightDisplay.dy, greaterThan(horizontalRight.sourcePosition.dy));

      // 반대 방향(왼쪽 진행): 진행 방향 오른편은 선로 위(-Y).
      final leftDisplaySource = realtimeTrainRightLaneSourcePosition(
        sourcePosition: const Offset(100, 100),
        headingRadians: math.pi,
        camera: camera,
        markerSize: markerSize,
      );
      expect(leftDisplaySource.dy, lessThan(100));
      expect(leftDisplaySource.dx, closeTo(100, 1e-6));

      // 위쪽 진행: 오른편은 화면 오른쪽(+X).
      final upDisplaySource = realtimeTrainRightLaneSourcePosition(
        sourcePosition: const Offset(100, 100),
        headingRadians: -math.pi / 2,
        camera: camera,
        markerSize: markerSize,
      );
      expect(upDisplaySource.dx, greaterThan(100));
      expect(upDisplaySource.dy, closeTo(100, 1e-6));
    });

    test('사선 구간 반대 방향 쌍 마커는 오른편 규칙을 지키며 환승 배지를 피한다', () {
      const transferId = 'st-transfer';
      final data = NetworkMapData(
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
            id: 'seoul-2',
            name: '수도권 2호선',
            color: '#00A84D',
            region: '수도권',
          ),
        ],
        stations: [
          _station(
            id: 'st-prev',
            nameKo: '이전',
            lineId: 'seoul-4',
            sequence: 1,
            x: 160,
            y: 240,
          ),
          _station(
            id: transferId,
            nameKo: '환승',
            lineId: 'seoul-4',
            sequence: 2,
            x: 200,
            y: 200,
          ),
          _station(
            id: 'st-next',
            nameKo: '다음',
            lineId: 'seoul-4',
            sequence: 3,
            x: 240,
            y: 160,
          ),
          _station(
            id: transferId,
            nameKo: '환승',
            lineId: 'seoul-2',
            sequence: 1,
            x: 200,
            y: 200,
          ),
        ],
        edges: const [
          NetworkMapEdge(
            id: 'diag-e1',
            lineId: 'seoul-4',
            fromStationId: 'st-prev',
            toStationId: transferId,
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'diag-e2',
            lineId: 'seoul-4',
            fromStationId: transferId,
            toStationId: 'st-next',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
        ],
        positionSources: const [],
        lineTracks: const [
          NetworkMapLineTrack(
            lineId: 'seoul-4',
            paths: ['M 160 240 L 200 200 L 240 160'],
          ),
        ],
      );
      final projector = RealtimeTrainProjector.fromMapData(
        data: data,
        structuredMap: data.toStructuredRouteMap(),
        lineColors: const {'seoul-4': Color(0xFF00A5DE)},
      );
      expect(projector.transferBadges, hasLength(1));
      expect(projector.transferBadges.single.center, const Offset(200, 200));
      expect(projector.transferBadges.single.radius, greaterThan(0));

      final projected = projector.projectLine(
        canonicalLineId: 'seoul-4',
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '환승',
              trainNo: '5101',
              trainStatus: '1',
              direction: '0',
              destination: '이전',
            ),
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '환승',
              trainNo: '5102',
              trainStatus: '1',
              direction: '1',
              destination: '다음',
            ),
          ],
        ),
      );
      expect(projected, hasLength(2));
      final camera = _cameraAtScale(1.2);
      const designScale = 1.34;
      final markerSize = realtimeTrainMarkerSize(
        camera: camera,
        designScale: designScale,
      );
      final badge = projector.transferBadges.single;
      final badgeScreenCenter = camera.sourceToViewportPoint(badge.center);
      final clearance =
          badge.radius * camera.scale + kRealtimeTrainTransferBadgeGapDp;
      final clearedCenters = <Offset>[];
      for (final train in projected) {
        final base = realtimeTrainRightLaneScreenCenter(
          sourcePosition: train.sourcePosition,
          headingRadians: train.headingRadians,
          camera: camera,
          sourceOrigin: Offset.zero,
          markerSize: markerSize,
        );
        final cleared = realtimeTrainRightLaneScreenCenter(
          sourcePosition: train.sourcePosition,
          headingRadians: train.headingRadians,
          camera: camera,
          sourceOrigin: Offset.zero,
          markerSize: markerSize,
          transferBadges: projector.transferBadges,
        );
        clearedCenters.add(cleared);
        final clearedSource = realtimeTrainRightLaneSourcePosition(
          sourcePosition: train.sourcePosition,
          headingRadians: train.headingRadians,
          camera: camera,
          markerSize: markerSize,
          transferBadges: projector.transferBadges,
        );
        expect(
          (camera.sourceToViewportPoint(clearedSource) - cleared).distance,
          closeTo(0, 1e-6),
        );
        final normal = realtimeTrainRightNormal(train.headingRadians);
        final shift = cleared - base;
        expect(shift.dx * normal.dx + shift.dy * normal.dy, greaterThan(0));
        expect(shift.dx * normal.dy - shift.dy * normal.dx, closeTo(0, 1e-6));
        // 마커 몸체(회전 사각형)와 환승 배지 원의 최단 거리가 여백 이상이다.
        final cosHeading = math.cos(train.headingRadians);
        final sinHeading = math.sin(train.headingRadians);
        final delta = badgeScreenCenter - cleared;
        final localX = delta.dx * cosHeading + delta.dy * sinHeading;
        final localY = -delta.dx * sinHeading + delta.dy * cosHeading;
        final dx =
            localX -
            localX.clamp(-markerSize.width * 0.5, markerSize.width * 0.5);
        final dy =
            localY -
            localY.clamp(-markerSize.height * 0.5, markerSize.height * 0.5);
        expect(
          math.sqrt(dx * dx + dy * dy),
          greaterThanOrEqualTo(clearance - 1e-6),
        );
      }
      expect(
        (clearedCenters[0] - clearedCenters[1]).distance,
        greaterThan(
          (projected[0].sourcePosition - projected[1].sourcePosition).distance,
        ),
      );
    });

    test('대각선 구간 heading은 선로 접선 방향과 일치한다', () {
      // 수도권 4호선 한성대입구(2052,929) 인접 구간(성신여대입구 2106,868 /
      // 혜화 2004,984)과 같은 기울기의 대각선 트랙.
      final data = NetworkMapData(
        regions: const [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: const [
          NetworkMapLine(
            id: 'seoul-4',
            name: '수도권 4호선',
            color: '#00A5DE',
            region: '수도권',
          ),
        ],
        stations: [
          _station(
            id: 'st-seongsin',
            nameKo: '성신여대입구',
            lineId: 'seoul-4',
            sequence: 1,
            x: 2106,
            y: 868,
          ),
          _station(
            id: 'st-hanseong',
            nameKo: '한성대입구',
            lineId: 'seoul-4',
            sequence: 2,
            x: 2052,
            y: 929,
          ),
          _station(
            id: 'st-hyehwa',
            nameKo: '혜화',
            lineId: 'seoul-4',
            sequence: 3,
            x: 2004,
            y: 984,
          ),
        ],
        edges: const [
          NetworkMapEdge(
            id: 'diag-4-e1',
            lineId: 'seoul-4',
            fromStationId: 'st-seongsin',
            toStationId: 'st-hanseong',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'diag-4-e2',
            lineId: 'seoul-4',
            fromStationId: 'st-hanseong',
            toStationId: 'st-hyehwa',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
        ],
        positionSources: const [],
        lineTracks: const [
          NetworkMapLineTrack(
            lineId: 'seoul-4',
            paths: ['M 2106 868 L 2052 929 L 2004 984'],
          ),
        ],
      );
      final projector = RealtimeTrainProjector.fromMapData(
        data: data,
        structuredMap: data.toStructuredRouteMap(),
        lineColors: const {'seoul-4': Color(0xFF00A5DE)},
      );
      final trains = projector.projectLine(
        canonicalLineId: 'seoul-4',
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '한성대입구',
              trainNo: '4401',
              trainStatus: '1',
              direction: '1',
              destination: '혜화',
            ),
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '한성대입구',
              trainNo: '4402',
              trainStatus: '1',
              direction: '0',
              destination: '성신여대입구',
            ),
          ],
        ),
      );
      expect(trains, hasLength(2));
      final byNo = {for (final t in trains) t.trainNo: t};

      const toHyehwa = Offset(2004 - 2052, 984 - 929);
      const toSeongsin = Offset(2106 - 2052, 868 - 929);
      final expectedToHyehwa = math.atan2(toHyehwa.dy, toHyehwa.dx);
      final expectedToSeongsin = math.atan2(toSeongsin.dy, toSeongsin.dx);
      final headingToHyehwa = byNo['4401']!.headingRadians;
      final headingToSeongsin = byNo['4402']!.headingRadians;

      expect(headingToHyehwa, closeTo(expectedToHyehwa, 1e-6));
      expect(headingToSeongsin, closeTo(expectedToSeongsin, 1e-6));

      // heading 단위벡터가 트랙 접선과 나란하고(내적 1), 법선과 수직(내적 0)이다.
      for (final (heading, tangent) in [
        (headingToHyehwa, toHyehwa),
        (headingToSeongsin, toSeongsin),
      ]) {
        final headingUnit = Offset(math.cos(heading), math.sin(heading));
        final tangentUnit = tangent / tangent.distance;
        expect(
          headingUnit.dx * tangentUnit.dx + headingUnit.dy * tangentUnit.dy,
          closeTo(1.0, 1e-6),
        );
        expect(
          headingUnit.dx * (-tangentUnit.dy) + headingUnit.dy * tangentUnit.dx,
          closeTo(0.0, 1e-6),
        );
      }

      // 반대 방향 두 열차의 마커 장축은 각자의 인접 선분 접선과 나란하다.
      expect(
        math.cos(headingToHyehwa - headingToSeongsin),
        closeTo(math.cos(expectedToHyehwa - expectedToSeongsin), 1e-6),
      );
    });

    test('같은 역·같은 방향 열차 2대가 겹치면 선로 진행 방향으로 분리된다', () {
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
              trainNo: '4201',
              trainStatus: '1',
              direction: '1',
              destination: '남태령',
            ),
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '사당',
              trainNo: '4202',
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
        greaterThan(10.0),
      );
    });

    test('2호선 순환 본선은 내선(시계=seq 감소)·외선(반시계=seq 증가)을 지키고 지선으로 새지 않는다', () {
      // 시계(내선): 시청(1) <- 충정로(2) <- 사당(3) <- 건대(4) <- 성수(5) <- 뚝섬(6) <- 시청(1)
      // 지선: 성수(5) - 용답(6)
      final line2Data = NetworkMapData(
        regions: const [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: const [
          NetworkMapLine(
            id: 'seoul-2',
            name: '수도권 2호선',
            color: '#00A84D',
            region: '수도권',
          ),
        ],
        stations: [
          _station(
            id: 's1',
            nameKo: '시청',
            lineId: 'seoul-2',
            sequence: 1,
            x: 100,
            y: 100,
          ),
          _station(
            id: 's2',
            nameKo: '충정로',
            lineId: 'seoul-2',
            sequence: 2,
            x: 100,
            y: 200,
          ),
          _station(
            id: 's3',
            nameKo: '사당',
            lineId: 'seoul-2',
            sequence: 3,
            x: 200,
            y: 250,
          ),
          _station(
            id: 's4',
            nameKo: '건대입구',
            lineId: 'seoul-2',
            sequence: 4,
            x: 300,
            y: 200,
          ),
          _station(
            id: 's5',
            nameKo: '성수',
            lineId: 'seoul-2',
            sequence: 5,
            x: 300,
            y: 100,
          ),
          _station(
            id: 's6',
            nameKo: '뚝섬',
            lineId: 'seoul-2',
            sequence: 6,
            x: 200,
            y: 100,
          ),
          _station(
            id: 'sb1',
            nameKo: '용답',
            lineId: 'seoul-2',
            sequence: 6,
            x: 350,
            y: 50,
          ),
        ],
        edges: const [
          NetworkMapEdge(
            id: 'e1',
            lineId: 'seoul-2',
            fromStationId: 's1',
            toStationId: 's2',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e2',
            lineId: 'seoul-2',
            fromStationId: 's2',
            toStationId: 's3',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e3',
            lineId: 'seoul-2',
            fromStationId: 's3',
            toStationId: 's4',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e4',
            lineId: 'seoul-2',
            fromStationId: 's4',
            toStationId: 's5',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e5',
            lineId: 'seoul-2',
            fromStationId: 's5',
            toStationId: 's6',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e6',
            lineId: 'seoul-2',
            fromStationId: 's6',
            toStationId: 's1',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'eb1',
            lineId: 'seoul-2',
            fromStationId: 's5',
            toStationId: 'sb1',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
        ],
        positionSources: const [],
      );

      final projector = RealtimeTrainProjector.fromMapData(
        data: line2Data,
        structuredMap: line2Data.toStructuredRouteMap(),
        lineColors: const {'seoul-2': Color(0xFF00A84D)},
      );

      final trains = projector.projectLine(
        canonicalLineId: 'seoul-2',
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            // 건대입구(4) 내선(0, 시계) 출발 -> 사당(3) 방면(왼쪽 아래)이어야 한다(성수종착이라도 BFS로 성수(5)로 역주행 금지).
            RealtimeTrainPosition(
              lineId: '1002',
              stationName: '건대입구',
              trainNo: '2002',
              trainStatus: '2',
              direction: '0',
              destination: '성수종착',
            ),
            // 성수(5) 외선(1, 반시계) 출발 -> 본선 뚝섬(6, x=200, y=100) 방면이어야 하며 용답(x=350, y=50)으로 빠지면 안 된다.
            RealtimeTrainPosition(
              lineId: '1002',
              stationName: '성수',
              trainNo: '2001',
              trainStatus: '2',
              direction: '1',
              destination: '성수종착',
            ),
            // 제공기관 별칭 '성수지선' 역명 해석 확인
            RealtimeTrainPosition(
              lineId: '1002',
              stationName: '성수지선',
              trainNo: '1652',
              trainStatus: '1',
              direction: '1',
              destination: '용답',
            ),
          ],
        ),
      );

      final byNo = {for (final t in trains) t.trainNo: t};
      expect(byNo.keys, containsAll(['2002', '2001', '1652']));
      // 2002(건대입구 300,200 -> 사당 200,250): x < 300, y > 200
      expect(byNo['2002']!.sourcePosition.dx, lessThan(300));
      expect(byNo['2002']!.sourcePosition.dy, greaterThan(200));
      expect(byNo['2002']!.destinationLabel, '성수행 · 내선');
      // 2001(성수 300,100 -> 뚝섬 200,100): x < 300, y == 100 (용답 x=350 쪽 아님)
      expect(byNo['2001']!.sourcePosition.dx, lessThan(300));
      expect(byNo['2001']!.sourcePosition.dy, closeTo(100, 0.5));
      expect(byNo['1652']!.stationId, 's5');
    });

    test('6호선 응암순환은 단방향 루프를 따르고 7호선 구역명·연장 시퀀스 리셋을 정확히 처리한다', () {
      // 6호선: 응암(1) -> 역촌(2) -> 불광(3) -> 독바위(4) -> 연신내(5) -> 구산(6) -> 응암(1), 응암(1) - 새절(7) - 봉화산(8)
      final line6Data = NetworkMapData(
        regions: const [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: const [
          NetworkMapLine(
            id: 'line-3f41718e0833',
            name: '수도권 6호선',
            color: '#CD7C2F',
            region: '수도권',
          ),
        ],
        stations: [
          _station(
            id: 'l6-1',
            nameKo: '응암',
            lineId: 'line-3f41718e0833',
            sequence: 1,
            x: 100,
            y: 200,
          ),
          _station(
            id: 'l6-2',
            nameKo: '역촌',
            lineId: 'line-3f41718e0833',
            sequence: 2,
            x: 150,
            y: 150,
          ),
          _station(
            id: 'l6-3',
            nameKo: '불광',
            lineId: 'line-3f41718e0833',
            sequence: 3,
            x: 200,
            y: 100,
          ),
          _station(
            id: 'l6-4',
            nameKo: '독바위',
            lineId: 'line-3f41718e0833',
            sequence: 4,
            x: 200,
            y: 50,
          ),
          _station(
            id: 'l6-5',
            nameKo: '연신내',
            lineId: 'line-3f41718e0833',
            sequence: 5,
            x: 100,
            y: 50,
          ),
          _station(
            id: 'l6-6',
            nameKo: '구산',
            lineId: 'line-3f41718e0833',
            sequence: 6,
            x: 80,
            y: 120,
          ),
          _station(
            id: 'l6-7',
            nameKo: '새절',
            lineId: 'line-3f41718e0833',
            sequence: 7,
            x: 100,
            y: 300,
          ),
          _station(
            id: 'l6-8',
            nameKo: '봉화산',
            lineId: 'line-3f41718e0833',
            sequence: 8,
            x: 100,
            y: 400,
          ),
        ],
        edges: const [
          NetworkMapEdge(
            id: 'e12',
            lineId: 'line-3f41718e0833',
            fromStationId: 'l6-1',
            toStationId: 'l6-2',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e23',
            lineId: 'line-3f41718e0833',
            fromStationId: 'l6-2',
            toStationId: 'l6-3',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e34',
            lineId: 'line-3f41718e0833',
            fromStationId: 'l6-3',
            toStationId: 'l6-4',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e45',
            lineId: 'line-3f41718e0833',
            fromStationId: 'l6-4',
            toStationId: 'l6-5',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e56',
            lineId: 'line-3f41718e0833',
            fromStationId: 'l6-5',
            toStationId: 'l6-6',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e61',
            lineId: 'line-3f41718e0833',
            fromStationId: 'l6-6',
            toStationId: 'l6-1',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e17',
            lineId: 'line-3f41718e0833',
            fromStationId: 'l6-1',
            toStationId: 'l6-7',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e78',
            lineId: 'line-3f41718e0833',
            fromStationId: 'l6-7',
            toStationId: 'l6-8',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
        ],
        positionSources: const [],
      );

      final line6Projector = RealtimeTrainProjector.fromMapData(
        data: line6Data,
        structuredMap: line6Data.toStructuredRouteMap(),
        lineColors: const {'line-3f41718e0833': Color(0xFFCD7C2F)},
      );

      final l6Trains = line6Projector.projectLine(
        canonicalLineId: 'line-3f41718e0833',
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            // 불광(200,100) 봉화산행 출발 -> 단방향 독바위(200,50, y < 100) 방면이어야 한다(역촌으로 역주행 금지).
            RealtimeTrainPosition(
              lineId: '1006',
              stationName: '불광',
              trainNo: '6101',
              trainStatus: '2',
              direction: '1',
              destination: '봉화산',
            ),
            // 응암(100,200) 응암순환(상선) 출발 -> 역촌(150,150, x > 100, y < 200) 방면.
            RealtimeTrainPosition(
              lineId: '1006',
              stationName: '응암',
              trainNo: '6102',
              trainStatus: '2',
              direction: '0',
              destination: '응암순환(상선)',
            ),
          ],
        ),
      );
      final l6ByNo = {for (final t in l6Trains) t.trainNo: t};
      expect(l6ByNo['6101']!.sourcePosition.dy, lessThan(100));
      expect(l6ByNo['6102']!.sourcePosition.dx, greaterThan(100));
      expect(l6ByNo['6102']!.sourcePosition.dy, lessThan(200));
      expect(l6ByNo['6102']!.destinationLabel, '응암순환 · 상행');

      // 7호선: 장암(1) - 자양(20) - 온수(42) - 까치울(1) - 부천종합운동장(2)
      final line7Data = NetworkMapData(
        regions: const [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: const [
          NetworkMapLine(
            id: 'line-15b3b8a93259',
            name: '수도권 7호선',
            color: '#747F00',
            region: '수도권',
          ),
        ],
        stations: [
          _station(
            id: 'l7-jangam',
            nameKo: '장암',
            lineId: 'line-15b3b8a93259',
            sequence: 1,
            x: 100,
            y: 100,
          ),
          _station(
            id: 'l7-jayang',
            nameKo: '자양',
            lineId: 'line-15b3b8a93259',
            sequence: 20,
            x: 200,
            y: 100,
          ),
          _station(
            id: 'l7-onsu',
            nameKo: '온수',
            lineId: 'line-15b3b8a93259',
            sequence: 42,
            x: 300,
            y: 100,
          ),
          _station(
            id: 'l7-kkachiul',
            nameKo: '까치울',
            lineId: 'line-15b3b8a93259',
            sequence: 1,
            x: 400,
            y: 100,
          ),
          _station(
            id: 'l7-bucheon',
            nameKo: '부천종합운동장',
            lineId: 'line-15b3b8a93259',
            sequence: 2,
            x: 500,
            y: 100,
          ),
        ],
        edges: const [
          NetworkMapEdge(
            id: 'e71',
            lineId: 'line-15b3b8a93259',
            fromStationId: 'l7-jangam',
            toStationId: 'l7-jayang',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e72',
            lineId: 'line-15b3b8a93259',
            fromStationId: 'l7-jayang',
            toStationId: 'l7-onsu',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e73',
            lineId: 'line-15b3b8a93259',
            fromStationId: 'l7-onsu',
            toStationId: 'l7-kkachiul',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e74',
            lineId: 'line-15b3b8a93259',
            fromStationId: 'l7-kkachiul',
            toStationId: 'l7-bucheon',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
        ],
        positionSources: const [],
      );
      final line7Projector = RealtimeTrainProjector.fromMapData(
        data: line7Data,
        structuredMap: line7Data.toStructuredRouteMap(),
        lineColors: const {'line-15b3b8a93259': Color(0xFF747F00)},
      );
      final l7Trains = line7Projector.projectLine(
        canonicalLineId: 'line-15b3b8a93259',
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            // 구역명 '뚝섬유원지' -> '자양' 해석
            RealtimeTrainPosition(
              lineId: '1007',
              stationName: '뚝섬유원지',
              trainNo: '7247',
              trainStatus: '1',
              direction: '1',
              destination: '온수',
            ),
            // 온수(seq=42) 하행(1) 출발(행선지가 온수 자체라 위상 순서 폴백) -> 까치울(x=400, +X) 방면
            RealtimeTrainPosition(
              lineId: '1007',
              stationName: '온수',
              trainNo: '7231',
              trainStatus: '2',
              direction: '1',
              destination: '온수',
            ),
          ],
        ),
      );
      final l7ByNo = {for (final t in l7Trains) t.trainNo: t};
      expect(l7ByNo['7247']?.stationId, 'l7-jayang');
      expect(l7ByNo['7231']!.sourcePosition.dx, greaterThan(300));
    });

    test('stationId:lineId 복합 엣지 ID를 해석해 GTX-A 분리 구간이 연결되지 않는다', () {
      const gtxLineId = 'line-8604048b6430';
      final gtxData = NetworkMapData(
        regions: const [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: const [
          NetworkMapLine(
            id: gtxLineId,
            name: '수도권 GTX-A',
            color: '#9A6292',
            region: '수도권',
          ),
        ],
        stations: [
          _station(
            id: 'st-suseo',
            nameKo: '수서',
            lineId: gtxLineId,
            sequence: 1,
            x: 2700,
            y: 2100,
          ),
          _station(
            id: 'st-dongtan',
            nameKo: '동탄',
            lineId: gtxLineId,
            sequence: 4,
            x: 2200,
            y: 2450,
          ),
          _station(
            id: 'st-seoul',
            nameKo: '서울역',
            lineId: gtxLineId,
            sequence: 5,
            x: 1650,
            y: 1330,
          ),
          _station(
            id: 'st-yeonsinnae',
            nameKo: '연신내',
            lineId: gtxLineId,
            sequence: 6,
            x: 1160,
            y: 670,
          ),
        ],
        edges: const [
          // DriftStationRepository가 내려주는 `stationId:lineId` 복합 키 형식
          NetworkMapEdge(
            id: 'e-south',
            lineId: gtxLineId,
            fromStationId: 'st-suseo:$gtxLineId',
            toStationId: 'st-dongtan:$gtxLineId',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e-north',
            lineId: gtxLineId,
            fromStationId: 'st-seoul:$gtxLineId',
            toStationId: 'st-yeonsinnae:$gtxLineId',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
        ],
        positionSources: const [],
      );

      final projector = RealtimeTrainProjector.fromMapData(
        data: gtxData,
        structuredMap: gtxData.toStructuredRouteMap(),
        lineColors: const {gtxLineId: Color(0xFF9A6292)},
      );

      final trains = projector.projectLine(
        canonicalLineId: gtxLineId,
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            // 서울역(1650,1330)에서 서울역 종착 출발 보고: 동탄(y=2450) 쪽으로 절대 튀면 안 된다.
            RealtimeTrainPosition(
              lineId: '1032',
              stationName: '서울역',
              trainNo: '1213',
              trainStatus: '2',
              direction: '1',
              destination: '서울역',
            ),
            // 서울역에서 운정중앙(상행) 출발 보고: 연신내(x=1160, y=670) 북서쪽 선로로 이동.
            RealtimeTrainPosition(
              lineId: '1032',
              stationName: '서울역',
              trainNo: '1214',
              trainStatus: '2',
              direction: '0',
              destination: '연신내',
            ),
          ],
        ),
      );
      final byNo = {for (final t in trains) t.trainNo: t};
      expect(byNo['1213']!.sourcePosition, const Offset(1650, 1330));
      expect(byNo['1214']!.sourcePosition.dy, lessThan(1330));
      expect(byNo['1214']!.sourcePosition.dx, lessThan(1650));
    });

    test('lerpAngleRadians는 ±pi 경계를 최단 회전 경로로 보간한다', () {
      final mid = lerpAngleRadians(math.pi * 0.9, -math.pi * 0.9, 0.5);
      expect(mid.abs(), closeTo(math.pi, 0.01));
    });

    test('6호선 본선(새절~신내)은 응암순환 루프에도 topoOrder가 역전되지 않아 봉화산·신내 종착 폴백이 정방향이다', () {
      const line6Id = 'line-3f41718e0833';
      final line6Data = NetworkMapData(
        regions: const [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: const [
          NetworkMapLine(
            id: line6Id,
            name: '수도권 6호선',
            color: '#CD7C2F',
            region: '수도권',
          ),
        ],
        stations: [
          _station(
            id: 'l6-1',
            nameKo: '응암',
            lineId: line6Id,
            sequence: 1,
            x: 100,
            y: 200,
          ),
          _station(
            id: 'l6-2',
            nameKo: '역촌',
            lineId: line6Id,
            sequence: 2,
            x: 150,
            y: 150,
          ),
          _station(
            id: 'l6-3',
            nameKo: '불광',
            lineId: line6Id,
            sequence: 3,
            x: 200,
            y: 100,
          ),
          _station(
            id: 'l6-4',
            nameKo: '독바위',
            lineId: line6Id,
            sequence: 4,
            x: 200,
            y: 50,
          ),
          _station(
            id: 'l6-5',
            nameKo: '연신내',
            lineId: line6Id,
            sequence: 5,
            x: 100,
            y: 50,
          ),
          _station(
            id: 'l6-6',
            nameKo: '구산',
            lineId: line6Id,
            sequence: 6,
            x: 80,
            y: 120,
          ),
          _station(
            id: 'l6-7',
            nameKo: '새절',
            lineId: line6Id,
            sequence: 7,
            x: 100,
            y: 300,
          ),
          _station(
            id: 'l6-37',
            nameKo: '화랑대',
            lineId: line6Id,
            sequence: 37,
            x: 200,
            y: 300,
          ),
          _station(
            id: 'l6-38',
            nameKo: '봉화산',
            lineId: line6Id,
            sequence: 38,
            x: 300,
            y: 300,
          ),
          _station(
            id: 'l6-39',
            nameKo: '신내',
            lineId: line6Id,
            sequence: 39,
            x: 400,
            y: 300,
          ),
        ],
        edges: const [
          NetworkMapEdge(
            id: 'e12',
            lineId: line6Id,
            fromStationId: 'l6-1',
            toStationId: 'l6-2',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e23',
            lineId: line6Id,
            fromStationId: 'l6-2',
            toStationId: 'l6-3',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e34',
            lineId: line6Id,
            fromStationId: 'l6-3',
            toStationId: 'l6-4',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e45',
            lineId: line6Id,
            fromStationId: 'l6-4',
            toStationId: 'l6-5',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e56',
            lineId: line6Id,
            fromStationId: 'l6-5',
            toStationId: 'l6-6',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e61',
            lineId: line6Id,
            fromStationId: 'l6-6',
            toStationId: 'l6-1',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e17',
            lineId: line6Id,
            fromStationId: 'l6-1',
            toStationId: 'l6-7',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e737',
            lineId: line6Id,
            fromStationId: 'l6-7',
            toStationId: 'l6-37',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e3738',
            lineId: line6Id,
            fromStationId: 'l6-37',
            toStationId: 'l6-38',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e3839',
            lineId: line6Id,
            fromStationId: 'l6-38',
            toStationId: 'l6-39',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
        ],
        positionSources: const [],
      );

      final projector = RealtimeTrainProjector.fromMapData(
        data: line6Data,
        structuredMap: line6Data.toStructuredRouteMap(),
        lineColors: const {line6Id: Color(0xFFCD7C2F)},
      );

      final trains = projector.projectLine(
        canonicalLineId: line6Id,
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            // 봉화산행 하행이 봉화산역 진입(Step 4 폴백): 화랑대(200)->봉화산(300) 78% 구간(+X)이어야 함.
            RealtimeTrainPosition(
              lineId: '1006',
              stationName: '봉화산',
              trainNo: '6201',
              trainStatus: '0',
              direction: '1',
              destination: '봉화산',
            ),
            // 봉화산행 하행이 봉화산역 도착: 봉화산(300,300), +X 방향.
            RealtimeTrainPosition(
              lineId: '1006',
              stationName: '봉화산',
              trainNo: '6202',
              trainStatus: '1',
              direction: '1',
              destination: '봉화산',
            ),
            // 신내행 하행이 신내역 진입(Step 4 폴백): 봉화산(300)->신내(400) 78% 구간(+X)이어야 함.
            RealtimeTrainPosition(
              lineId: '1006',
              stationName: '신내',
              trainNo: '6203',
              trainStatus: '0',
              direction: '1',
              destination: '신내',
            ),
            // 신내행 하행이 신내역 도착: 신내(400,300), +X 방향(역방향 pi 금지).
            RealtimeTrainPosition(
              lineId: '1006',
              stationName: '신내',
              trainNo: '6204',
              trainStatus: '1',
              direction: '1',
              destination: '신내',
            ),
          ],
        ),
      );
      final byNo = {for (final t in trains) t.trainNo: t};
      expect(byNo['6201']!.sourcePosition.dx, closeTo(278, 1.0));
      expect(byNo['6201']!.headingRadians, closeTo(0.0, 0.05));
      expect(byNo['6202']!.sourcePosition, const Offset(300, 300));
      expect(byNo['6202']!.headingRadians, closeTo(0.0, 0.05));
      expect(byNo['6203']!.sourcePosition.dx, closeTo(378, 1.0));
      expect(byNo['6203']!.headingRadians, closeTo(0.0, 0.05));
      expect(byNo['6204']!.sourcePosition, const Offset(400, 300));
      expect(byNo['6204']!.headingRadians, closeTo(0.0, 0.05));
    });

    test('2호선 신정지선은 까치산 leaf가 루트로 잡히지 않아 종착역 진입·도착·출발 폴백이 정방향이다', () {
      final line2Data = NetworkMapData(
        regions: const [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: const [
          NetworkMapLine(
            id: 'seoul-2',
            name: '수도권 2호선',
            color: '#00A84D',
            region: '수도권',
          ),
        ],
        stations: [
          _station(
            id: 's1',
            nameKo: '시청',
            lineId: 'seoul-2',
            sequence: 1,
            x: 500,
            y: 100,
          ),
          _station(
            id: 's11',
            nameKo: '신도림',
            lineId: 'seoul-2',
            sequence: 11,
            x: 400,
            y: 200,
          ),
          _station(
            id: 's34',
            nameKo: '성수',
            lineId: 'seoul-2',
            sequence: 34,
            x: 600,
            y: 200,
          ),
          _station(
            id: 'sj12',
            nameKo: '도림천',
            lineId: 'seoul-2',
            sequence: 12,
            x: 300,
            y: 200,
          ),
          _station(
            id: 'sj13',
            nameKo: '양천구청',
            lineId: 'seoul-2',
            sequence: 13,
            x: 200,
            y: 200,
          ),
          _station(
            id: 'sj14',
            nameKo: '신정네거리',
            lineId: 'seoul-2',
            sequence: 14,
            x: 100,
            y: 200,
          ),
          _station(
            id: 'sj15',
            nameKo: '까치산',
            lineId: 'seoul-2',
            sequence: 15,
            x: 0,
            y: 200,
          ),
          _station(
            id: 'ss35',
            nameKo: '용답',
            lineId: 'seoul-2',
            sequence: 35,
            x: 700,
            y: 200,
          ),
          _station(
            id: 'ss38',
            nameKo: '신설동',
            lineId: 'seoul-2',
            sequence: 38,
            x: 800,
            y: 200,
          ),
        ],
        edges: const [
          NetworkMapEdge(
            id: 'e-loop-1',
            lineId: 'seoul-2',
            fromStationId: 's1',
            toStationId: 's11',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e-loop-2',
            lineId: 'seoul-2',
            fromStationId: 's11',
            toStationId: 's34',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e-loop-3',
            lineId: 'seoul-2',
            fromStationId: 's34',
            toStationId: 's1',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e-sj-1',
            lineId: 'seoul-2',
            fromStationId: 's11',
            toStationId: 'sj12',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e-sj-2',
            lineId: 'seoul-2',
            fromStationId: 'sj12',
            toStationId: 'sj13',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e-sj-3',
            lineId: 'seoul-2',
            fromStationId: 'sj13',
            toStationId: 'sj14',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e-sj-4',
            lineId: 'seoul-2',
            fromStationId: 'sj14',
            toStationId: 'sj15',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e-ss-1',
            lineId: 'seoul-2',
            fromStationId: 's34',
            toStationId: 'ss35',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e-ss-2',
            lineId: 'seoul-2',
            fromStationId: 'ss35',
            toStationId: 'ss38',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
        ],
        positionSources: const [],
      );

      final projector = RealtimeTrainProjector.fromMapData(
        data: line2Data,
        structuredMap: line2Data.toStructuredRouteMap(),
        lineColors: const {'seoul-2': Color(0xFF00A84D)},
      );

      final trains = projector.projectLine(
        canonicalLineId: 'seoul-2',
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            // 까치산행 하행(외선) 까치산역 진입(Step 4 폴백): 신정네거리(100)->까치산(0) 78%(dx≈22), -X(pi).
            RealtimeTrainPosition(
              lineId: '1002',
              stationName: '까치산',
              trainNo: '2501',
              trainStatus: '0',
              direction: '1',
              destination: '까치산',
            ),
            // 까치산행 하행(외선) 까치산역 도착: 까치산(0,200), -X(pi).
            RealtimeTrainPosition(
              lineId: '1002',
              stationName: '까치산',
              trainNo: '2502',
              trainStatus: '1',
              direction: '1',
              destination: '까치산',
            ),
            // 신도림 방면 상행(내선) 까치산역 출발(행선지 공백 Step 4 폴백): 까치산(0)->신정네거리(100) 28%(dx≈28), +X(0).
            RealtimeTrainPosition(
              lineId: '1002',
              stationName: '까치산',
              trainNo: '2503',
              trainStatus: '2',
              direction: '0',
              destination: '',
            ),
          ],
        ),
      );
      final byNo = {for (final t in trains) t.trainNo: t};
      expect(byNo['2501']!.sourcePosition.dx, closeTo(22, 1.0));
      expect(byNo['2501']!.headingRadians.abs(), closeTo(math.pi, 0.05));
      expect(byNo['2502']!.sourcePosition, const Offset(0, 200));
      expect(byNo['2502']!.headingRadians.abs(), closeTo(math.pi, 0.05));
      expect(byNo['2503']!.sourcePosition.dx, closeTo(28, 1.0));
      expect(byNo['2503']!.headingRadians, closeTo(0.0, 0.05));
    });

    test('경의중앙선 서울역 지선은 시퀀스 단차(가좌23-신촌21-서울역22)에도 종착 폴백이 정방향이다', () {
      const gjLineId = 'line-6e39be0cb6e2';
      final gjData = NetworkMapData(
        regions: const [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: const [
          NetworkMapLine(
            id: gjLineId,
            name: '수도권 경의중앙선',
            color: '#77C4A3',
            region: '수도권',
          ),
        ],
        stations: [
          _station(
            id: 'gj-imjin',
            nameKo: '임진강',
            lineId: gjLineId,
            sequence: 2,
            x: 0,
            y: 100,
          ),
          _station(
            id: 'gj-gajwa',
            nameKo: '가좌',
            lineId: gjLineId,
            sequence: 23,
            x: 100,
            y: 100,
          ),
          _station(
            id: 'gj-hongdae',
            nameKo: '홍대입구',
            lineId: gjLineId,
            sequence: 24,
            x: 200,
            y: 150,
          ),
          _station(
            id: 'gj-sinchon',
            nameKo: '신촌',
            lineId: gjLineId,
            sequence: 21,
            x: 200,
            y: 100,
          ),
          _station(
            id: 'gj-seoul',
            nameKo: '서울역',
            lineId: gjLineId,
            sequence: 22,
            x: 300,
            y: 100,
          ),
        ],
        edges: const [
          NetworkMapEdge(
            id: 'egj1',
            lineId: gjLineId,
            fromStationId: 'gj-imjin',
            toStationId: 'gj-gajwa',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'egj2',
            lineId: gjLineId,
            fromStationId: 'gj-gajwa',
            toStationId: 'gj-hongdae',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'egj3',
            lineId: gjLineId,
            fromStationId: 'gj-gajwa',
            toStationId: 'gj-sinchon',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'egj4',
            lineId: gjLineId,
            fromStationId: 'gj-sinchon',
            toStationId: 'gj-seoul',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
        ],
        positionSources: const [],
      );

      final projector = RealtimeTrainProjector.fromMapData(
        data: gjData,
        structuredMap: gjData.toStructuredRouteMap(),
        lineColors: const {gjLineId: Color(0xFF77C4A3)},
      );

      final trains = projector.projectLine(
        canonicalLineId: gjLineId,
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            // 신촌 하행 진입(행선지 공백 Step 4 폴백): 가좌(100)->신촌(200) 78%(dx≈178).
            RealtimeTrainPosition(
              lineId: '1063',
              stationName: '신촌',
              trainNo: '5001',
              trainStatus: '0',
              direction: '1',
              destination: '',
            ),
            // 서울역행 하행 서울역 진입(Step 4 폴백): 신촌(200)->서울역(300) 78%(dx≈278).
            RealtimeTrainPosition(
              lineId: '1063',
              stationName: '서울역',
              trainNo: '5002',
              trainStatus: '0',
              direction: '1',
              destination: '서울역',
            ),
          ],
        ),
      );
      final byNo = {for (final t in trains) t.trainNo: t};
      expect(byNo['5001']!.sourcePosition.dx, closeTo(178, 1.0));
      expect(byNo['5001']!.headingRadians, closeTo(0.0, 0.05));
      expect(byNo['5002']!.sourcePosition.dx, closeTo(278, 1.0));
      expect(byNo['5002']!.headingRadians, closeTo(0.0, 0.05));
    });

    test('빈 값·미지 trainStatus/direction 및 raw.lineId 불일치 항목은 추정 폴백 없이 폐기한다', () {
      expect(parseRealtimeTrainMotionState(''), isNull);
      expect(parseRealtimeTrainMotionState('99'), isNull);
      expect(parseRealtimeTrainMotionState('알수없음'), isNull);
      expect(
        parseRealtimeTrainMotionState('3'),
        RealtimeTrainMotionState.inTransit,
      );

      expect(parseRealtimeTrainDirection(''), isNull);
      expect(parseRealtimeTrainDirection('2'), isNull);
      expect(parseRealtimeTrainDirection('unknown'), isNull);
      expect(parseRealtimeTrainDirection('0'), RealtimeTrainDirection.up);
      expect(parseRealtimeTrainDirection('1'), RealtimeTrainDirection.down);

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
            // 정상 4호선 항목
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '사당',
              trainNo: '4301',
              trainStatus: '1',
              direction: '1',
              destination: '남태령',
            ),
            // 빈 trainStatus -> 폐기
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '사당',
              trainNo: '4302',
              trainStatus: '',
              direction: '1',
              destination: '남태령',
            ),
            // 미지 trainStatus -> 폐기
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '사당',
              trainNo: '4303',
              trainStatus: '9',
              direction: '1',
              destination: '남태령',
            ),
            // 빈 direction -> 폐기
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '사당',
              trainNo: '4304',
              trainStatus: '1',
              direction: '',
              destination: '남태령',
            ),
            // 미지 direction -> 폐기
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '사당',
              trainNo: '4305',
              trainStatus: '1',
              direction: '9',
              destination: '남태령',
            ),
            // 타 노선 providerLineId(2호선 1002) -> 역명이 일치해도 폐기
            RealtimeTrainPosition(
              lineId: '1002',
              stationName: '사당',
              trainNo: '2306',
              trainStatus: '1',
              direction: '1',
              destination: '남태령',
            ),
            // 빈 lineId 및 내부 canonicalLineId 혼입 -> 폐기
            RealtimeTrainPosition(
              lineId: '',
              stationName: '사당',
              trainNo: '4307',
              trainStatus: '1',
              direction: '1',
              destination: '남태령',
            ),
            RealtimeTrainPosition(
              lineId: 'seoul-4',
              stationName: '사당',
              trainNo: '4308',
              trainStatus: '1',
              direction: '1',
              destination: '남태령',
            ),
          ],
        ),
      );

      expect(projected.map((t) => t.trainNo), ['4301']);

      // fresh가 아닌 스냅샷(stale/unavailable/unsupported)은 projectLine 단독 호출에서도 투영하지 않는다.
      for (final status in const [
        RealtimeSnapshotStatus.stale,
        RealtimeSnapshotStatus.unavailable,
        RealtimeSnapshotStatus.unsupported,
        RealtimeSnapshotStatus.loading,
      ]) {
        final rejected = projector.projectLine(
          canonicalLineId: 'seoul-4',
          snapshot: RealtimeTrainPositionSnapshot(
            status: status,
            trainPositions: const [
              RealtimeTrainPosition(
                lineId: '1004',
                stationName: '사당',
                trainNo: '4301',
                trainStatus: '1',
                direction: '1',
                destination: '남태령',
              ),
            ],
          ),
        );
        expect(rejected, isEmpty, reason: 'status=$status must fail closed');
      }
    });

    test('저시퀀스 지선 stub이 연결된 비순환 노선에서도 본선 topoOrder가 역전되지 않는다', () {
      const gjLineId = 'line-6e39be0cb6e2';
      final branchStubData = NetworkMapData(
        regions: const [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: const [
          NetworkMapLine(
            id: gjLineId,
            name: '수도권 경의중앙선',
            color: '#77C4A3',
            region: '수도권',
          ),
        ],
        stations: [
          _station(
            id: 'm-a',
            nameKo: '임진강',
            lineId: gjLineId,
            sequence: 2,
            x: 0,
            y: 100,
          ),
          _station(
            id: 'm-b',
            nameKo: '문산',
            lineId: gjLineId,
            sequence: 3,
            x: 100,
            y: 100,
          ),
          _station(
            id: 'm-c',
            nameKo: '가좌',
            lineId: gjLineId,
            sequence: 4,
            x: 200,
            y: 100,
          ),
          _station(
            id: 'm-d',
            nameKo: '홍대입구',
            lineId: gjLineId,
            sequence: 5,
            x: 300,
            y: 100,
          ),
          // 분기역(4)에 붙은 sequence=1 단일 지선 stub(1-hop 규칙만 쓰면 루트로 오선정되어 본선을 뒤집는다).
          _station(
            id: 'm-x',
            nameKo: '신촌',
            lineId: gjLineId,
            sequence: 1,
            x: 200,
            y: 200,
          ),
        ],
        edges: const [
          NetworkMapEdge(
            id: 'e1',
            lineId: gjLineId,
            fromStationId: 'm-a',
            toStationId: 'm-b',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e2',
            lineId: gjLineId,
            fromStationId: 'm-b',
            toStationId: 'm-c',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e3',
            lineId: gjLineId,
            fromStationId: 'm-c',
            toStationId: 'm-d',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e4',
            lineId: gjLineId,
            fromStationId: 'm-c',
            toStationId: 'm-x',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
        ],
        positionSources: const [],
      );

      final projector = RealtimeTrainProjector.fromMapData(
        data: branchStubData,
        structuredMap: branchStubData.toStructuredRouteMap(),
        lineColors: const {gjLineId: Color(0xFF77C4A3)},
      );

      final trains = projector.projectLine(
        canonicalLineId: gjLineId,
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            // 본선 문산(100,100) 하행 진입(Step 4 폴백): 임진강(0)->문산(100) 78%(dx≈78), +X 방향이어야 함.
            RealtimeTrainPosition(
              lineId: '1063',
              stationName: '문산',
              trainNo: '5101',
              trainStatus: '0',
              direction: '1',
              destination: '',
            ),
          ],
        ),
      );
      expect(trains.single.sourcePosition.dx, closeTo(78, 1.0));
      expect(trains.single.headingRadians, closeTo(0.0, 0.05));
    });
  });

  test('routeMapDesignSpaceFor 기본값과 결합 시 임계 계산이 일관된다', () {
    final data = _sampleLine4Data();
    final design = routeMapDesignSpaceFor(data.toStructuredRouteMap());
    expect(design.designScale, greaterThan(0));
  });

  group('라벨·각도 보간·역명 괄호·운행 상태 경계 케이스', () {
    test(
      'destinationLabel·statusSummary·copyWith·lerpAngleRadians 경계 동작을 검증한다',
      () {
        const base = ProjectedRealtimeTrain(
          id: 'seoul-4|4901',
          canonicalLineId: 'seoul-4',
          lineName: '수도권 4호선',
          lineBadgeLabel: '4',
          lineColor: Color(0xFF00A5DE),
          trainNo: '4901',
          stationId: 'st-seoul',
          stationName: '서울역',
          destination: '',
          direction: RealtimeTrainDirection.up,
          motionState: RealtimeTrainMotionState.inTransit,
          sourcePosition: Offset(10, 20),
          headingRadians: 0.5,
          providerReceivedAt: '',
          sourceNotice: '',
        );

        expect(base.destinationLabel, '상행');
        expect(base.statusSummary, '서울역 운행 중');

        const withBranchDest = ProjectedRealtimeTrain(
          id: 'seoul-2|2901',
          canonicalLineId: 'seoul-2',
          lineName: '수도권 2호선',
          lineBadgeLabel: '2',
          lineColor: Color(0xFF00A84D),
          trainNo: '2901',
          stationId: 'st-seongsu',
          stationName: '성수',
          destination: '성수지선',
          direction: RealtimeTrainDirection.down,
          motionState: RealtimeTrainMotionState.arrived,
          sourcePosition: Offset(10, 20),
          headingRadians: 0.5,
          providerReceivedAt: '',
          sourceNotice: '',
        );
        expect(withBranchDest.destinationLabel, '성수지선 · 하행');

        final headingOnly = base.copyWith(headingRadians: 1.5);
        expect(headingOnly.sourcePosition, const Offset(10, 20));
        expect(headingOnly.headingRadians, 1.5);

        final posOnly = base.copyWith(sourcePosition: const Offset(30, 40));
        expect(posOnly.sourcePosition, const Offset(30, 40));
        expect(posOnly.headingRadians, 0.5);

        // 각도 차이가 pi를 넘으면 최단 회전 경로(음의 delta)로 보간한다.
        final wrapped = lerpAngleRadians(0.1, math.pi * 2 - 0.1, 0.5);
        expect(wrapped, closeTo(0.0, 0.01));
      },
    );

    test('괄호 역명 추출·종착역 방향·운행중(inTransit)·6호선 하행 응암순환·분기 0-길이 벡터를 처리한다', () {
      // 1) 괄호 안 부역명 및 '역' 접미사 제거(base/exact/sub), approaching(prev==null), inTransit(prev!=null & prev==null)
      final data = NetworkMapData(
        regions: const [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: const [
          NetworkMapLine(
            id: 'seoul-4',
            name: '수도권 4호선',
            color: '#00A5DE',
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
      );
      final projector = RealtimeTrainProjector.fromMapData(
        data: data,
        structuredMap: data.toStructuredRouteMap(),
        lineColors: const {'seoul-4': Color(0xFF00A5DE)},
      );

      final trains = projector.projectLine(
        canonicalLineId: 'seoul-4',
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            // 앞부분 '사당역(2호선)' -> _stripParen에서 '역' 제거
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '사당역(2호선)',
              trainNo: '4801',
              trainStatus: '3', // inTransit (prev != null)
              direction: '1',
              destination: '남태령',
            ),
            // 괄호 안 baseName('사당역') -> _extractParen에서 '역' 제거 + innerParen 매칭
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '미지명(사당역)',
              trainNo: '4802',
              trainStatus: '1',
              direction: '1',
              destination: '남태령',
            ),
            // 괄호 안 subName('이수') -> innerParen -> stationBySubName 매칭 + 시발역 approaching(prev==null, next!=null)
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '미지명(이수)',
              trainNo: '4803',
              trainStatus: '0', // approaching with prev==null, next!=null
              direction: '1',
              destination: '남태령',
            ),
            // 시발역 inTransit(prev==null, next!=null)
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '총신대입구(이수)',
              trainNo: '4804',
              trainStatus: '3', // inTransit with prev==null, next!=null
              direction: '1',
              destination: '남태령',
            ),
            // 종착역(남태령) 하행(미지 행선지): next==null, neighbors.length==1
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '남태령',
              trainNo: '4805',
              trainStatus: '1',
              direction: '1',
              destination: '미지종착',
            ),
          ],
        ),
      );
      final byNo = {for (final t in trains) t.trainNo: t};
      expect(byNo['4801']!.stationId, 'st-sadang');
      expect(byNo['4801']!.motionState, RealtimeTrainMotionState.inTransit);
      // 4801과 4804가 같은 구간(x≈148)에 겹치므로 선로 방향으로 분리된다.
      expect(byNo['4801']!.sourcePosition.dx, closeTo(148, 8.0));
      expect(byNo['4802']!.stationId, 'st-sadang');
      expect(byNo['4803']!.stationId, 'st-isu');
      expect(byNo['4803']!.sourcePosition, const Offset(100, 100));
      expect(byNo['4804']!.sourcePosition.dx, closeTo(148, 8.0));
      expect(byNo['4805']!.stationId, 'st-namtaeryeong');

      // 2) 6호선 응암에서 하행 + 행선지 '응암순환' -> destination.contains('응암순환') 분기로 루프 진입.
      const line6Id = 'line-3f41718e0833';
      final line6Data = NetworkMapData(
        regions: const [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: const [
          NetworkMapLine(
            id: line6Id,
            name: '수도권 6호선',
            color: '#CD7C2F',
            region: '수도권',
          ),
        ],
        stations: [
          _station(
            id: 'l6-1',
            nameKo: '응암',
            lineId: line6Id,
            sequence: 1,
            x: 100,
            y: 200,
          ),
          _station(
            id: 'l6-2',
            nameKo: '역촌',
            lineId: line6Id,
            sequence: 2,
            x: 150,
            y: 150,
          ),
          _station(
            id: 'l6-3',
            nameKo: '구산',
            lineId: line6Id,
            sequence: 3,
            x: 80,
            y: 120,
          ),
          _station(
            id: 'l6-4',
            nameKo: '새절',
            lineId: line6Id,
            sequence: 4,
            x: 100,
            y: 300,
          ),
        ],
        edges: const [
          NetworkMapEdge(
            id: 'e12',
            lineId: line6Id,
            fromStationId: 'l6-1',
            toStationId: 'l6-2',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e23',
            lineId: line6Id,
            fromStationId: 'l6-2',
            toStationId: 'l6-3',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e31',
            lineId: line6Id,
            fromStationId: 'l6-3',
            toStationId: 'l6-1',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'e14',
            lineId: line6Id,
            fromStationId: 'l6-1',
            toStationId: 'l6-4',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
        ],
        positionSources: const [],
      );
      final line6Projector = RealtimeTrainProjector.fromMapData(
        data: line6Data,
        structuredMap: line6Data.toStructuredRouteMap(),
        lineColors: const {line6Id: Color(0xFFCD7C2F)},
      );
      final l6 = line6Projector.projectLine(
        canonicalLineId: line6Id,
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1006',
              stationName: '응암',
              trainNo: '6801',
              trainStatus: '2',
              direction: '1', // down이지만 행선지에 '응암순환' 포함 -> 루프 진입(역촌 방면)
              destination: '응암순환',
            ),
          ],
        ),
      );
      expect(l6.single.sourcePosition.dx, greaterThan(100));
      expect(l6.single.sourcePosition.dy, lessThan(200));

      // 3) 분기역에서 next와 동일 좌표(nextLen <= 0)일 때 _pickOppositeNeighbor 폴백 검증.
      final zeroLenBranchData = NetworkMapData(
        regions: const [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: const [
          NetworkMapLine(
            id: 'seoul-4',
            name: '수도권 4호선',
            color: '#00A5DE',
            region: '수도권',
          ),
        ],
        stations: [
          _station(
            id: 'b-hub',
            nameKo: '분기',
            lineId: 'seoul-4',
            sequence: 2,
            x: 100,
            y: 100,
          ),
          _station(
            id: 'b-next',
            nameKo: '중첩다음',
            lineId: 'seoul-4',
            sequence: 3,
            x: 100,
            y: 100,
          ),
          _station(
            id: 'b-a',
            nameKo: '가지A',
            lineId: 'seoul-4',
            sequence: 1,
            x: 50,
            y: 100,
          ),
          _station(
            id: 'b-b',
            nameKo: '가지B',
            lineId: 'seoul-4',
            sequence: 4,
            x: 100,
            y: 150,
          ),
        ],
        edges: const [
          NetworkMapEdge(
            id: 'eb1',
            lineId: 'seoul-4',
            fromStationId: 'b-hub',
            toStationId: 'b-next',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'eb2',
            lineId: 'seoul-4',
            fromStationId: 'b-hub',
            toStationId: 'b-a',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'eb3',
            lineId: 'seoul-4',
            fromStationId: 'b-hub',
            toStationId: 'b-b',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
        ],
        positionSources: const [],
      );
      final branchProjector = RealtimeTrainProjector.fromMapData(
        data: zeroLenBranchData,
        structuredMap: zeroLenBranchData.toStructuredRouteMap(),
        lineColors: const {'seoul-4': Color(0xFF00A5DE)},
      );
      final branchTrains = branchProjector.projectLine(
        canonicalLineId: 'seoul-4',
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '분기',
              trainNo: '4899',
              trainStatus: '0',
              direction: '1',
              destination: '중첩다음',
            ),
          ],
        ),
      );
      expect(branchTrains, hasLength(1));

      // 4) edges가 비어 있을 때 sequence 순서로 인접 그래프를 보강하고 동일 sequence는 stationCode로 정렬한다.
      const noEdgesData = NetworkMapData(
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
            id: 'ne-2',
            nameKo: '역B',
            nameEn: 'B',
            region: '수도권',
            lineId: 'seoul-4',
            stationCode: '402',
            sequence: 1,
            position: NetworkMapPosition(
              x: 200,
              y: 100,
              labelDx: 0,
              labelDy: 0,
              upPath: '',
              downPath: '',
              sourceId: 'test',
            ),
          ),
          NetworkMapStation(
            id: 'ne-1',
            nameKo: '역A',
            nameEn: 'A',
            region: '수도권',
            lineId: 'seoul-4',
            stationCode: '401',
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
      final noEdgesProjector = RealtimeTrainProjector.fromMapData(
        data: noEdgesData,
        structuredMap: noEdgesData.toStructuredRouteMap(),
        lineColors: const {'seoul-4': Color(0xFF00A5DE)},
      );
      final noEdgesTrains = noEdgesProjector.projectLine(
        canonicalLineId: 'seoul-4',
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '역A',
              trainNo: '4850',
              trainStatus: '2',
              direction: '1',
              destination: '역B',
            ),
          ],
        ),
      );
      expect(noEdgesTrains.single.sourcePosition.dx, greaterThan(100));

      // 단절된 컴포넌트 행선지(_firstHopCache null) 및 동일 좌표 인접 역(chordLen <= 0) 경계 처리.
      const edgeCaseData = NetworkMapData(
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
            id: 'st-same-a',
            nameKo: '동일좌표A',
            nameEn: 'SameA',
            region: '수도권',
            lineId: 'seoul-4',
            stationCode: '401',
            sequence: 1,
            position: NetworkMapPosition(
              x: 150,
              y: 150,
              labelDx: 0,
              labelDy: 0,
              upPath: '',
              downPath: '',
              sourceId: 'test',
            ),
          ),
          NetworkMapStation(
            id: 'st-same-b',
            nameKo: '동일좌표B',
            nameEn: 'SameB',
            region: '수도권',
            lineId: 'seoul-4',
            stationCode: '402',
            sequence: 2,
            position: NetworkMapPosition(
              x: 150,
              y: 150,
              labelDx: 0,
              labelDy: 0,
              upPath: '',
              downPath: '',
              sourceId: 'test',
            ),
          ),
          NetworkMapStation(
            id: 'st-island',
            nameKo: '고립역',
            nameEn: 'Island',
            region: '수도권',
            lineId: 'seoul-4',
            stationCode: '499',
            sequence: 99,
            position: NetworkMapPosition(
              x: 500,
              y: 500,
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
            id: 'e-same-ab',
            lineId: 'seoul-4',
            fromStationId: 'st-same-a',
            toStationId: 'st-same-b',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
        ],
        positionSources: [],
      );
      final edgeCaseProjector = RealtimeTrainProjector.fromMapData(
        data: edgeCaseData,
        structuredMap: edgeCaseData.toStructuredRouteMap(),
        lineColors: const {'seoul-4': Color(0xFF00A5DE)},
      );
      final edgeCaseTrains = edgeCaseProjector.projectLine(
        canonicalLineId: 'seoul-4',
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '동일좌표A',
              trainNo: '4851',
              trainStatus: '2',
              direction: '1',
              destination: '고립역',
            ),
          ],
        ),
      );
      expect(edgeCaseTrains.single.sourcePosition, const Offset(150, 150));
      expect(edgeCaseTrains.single.headingRadians, 0.0);
    });

    test('경강선 제공기관 실운영 약칭 세종왕릉을 세종대왕릉으로 해석한다', () {
      const gyeonggangLineId = 'line-e4939a4b4713';
      final data = NetworkMapData(
        regions: const [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: const [
          NetworkMapLine(
            id: gyeonggangLineId,
            name: '수도권 경강선',
            color: '#0054A6',
            region: '수도권',
          ),
        ],
        stations: [
          _station(
            id: 'station-5ba75cc204b9',
            nameKo: '판교',
            lineId: gyeonggangLineId,
            sequence: 1,
            x: 100,
            y: 100,
          ),
          _station(
            id: 'station-9962dc552778',
            nameKo: '부발',
            lineId: gyeonggangLineId,
            sequence: 10,
            x: 200,
            y: 100,
          ),
          _station(
            id: 'station-f8b144d198db',
            nameKo: '세종대왕릉',
            lineId: gyeonggangLineId,
            sequence: 11,
            x: 300,
            y: 100,
          ),
          _station(
            id: 'station-7b086a7c477a',
            nameKo: '여주',
            lineId: gyeonggangLineId,
            sequence: 12,
            x: 400,
            y: 100,
          ),
        ],
        edges: const [
          NetworkMapEdge(
            id: 'gg-1',
            lineId: gyeonggangLineId,
            fromStationId: 'station-5ba75cc204b9',
            toStationId: 'station-9962dc552778',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'gg-2',
            lineId: gyeonggangLineId,
            fromStationId: 'station-9962dc552778',
            toStationId: 'station-f8b144d198db',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'gg-3',
            lineId: gyeonggangLineId,
            fromStationId: 'station-f8b144d198db',
            toStationId: 'station-7b086a7c477a',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
        ],
        positionSources: const [],
      );
      final projector = RealtimeTrainProjector.fromMapData(
        data: data,
        structuredMap: data.toStructuredRouteMap(),
        lineColors: const {gyeonggangLineId: Color(0xFF0054A6)},
      );

      final trains = projector.projectLine(
        canonicalLineId: gyeonggangLineId,
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1081',
              stationName: '세종왕릉',
              trainNo: '7612',
              trainStatus: '0',
              direction: '0',
              destination: '판교',
            ),
          ],
        ),
      );

      expect(trains, hasLength(1));
      expect(trains.single.stationId, 'station-f8b144d198db');
      expect(trains.single.stationName, '세종대왕릉');
      // 여주(400) -> 세종대왕릉(300) 진입(0.78) -> x ≈ 322, 진행 방향 -X(π)
      expect(trains.single.sourcePosition.dx, closeTo(322.0, 0.5));
      expect(trains.single.headingRadians.abs(), closeTo(math.pi, 0.05));
    });

    test('7호선 인천·부천 구간은 실관측 역·상태만 투영하고 비정상·stale 스냅샷은 추정 배치하지 않는다', () {
      const line7Id = 'line-15b3b8a93259';
      final data = NetworkMapData(
        regions: const [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: const [
          NetworkMapLine(
            id: line7Id,
            name: '수도권 7호선',
            color: '#747F00',
            region: '수도권',
          ),
        ],
        stations: [
          _station(
            id: 'station-3f057ea30a7d',
            nameKo: '장암',
            lineId: line7Id,
            sequence: 1,
            x: 1100,
            y: 1800,
          ),
          _station(
            id: 'station-0fe1a97dd89c',
            nameKo: '온수',
            lineId: line7Id,
            sequence: 42,
            x: 933,
            y: 1766,
          ),
          _station(
            id: 'station-899129ade388',
            nameKo: '까치울',
            lineId: line7Id,
            sequence: 1,
            x: 933,
            y: 1680,
          ),
          _station(
            id: 'station-a8457c7435d9',
            nameKo: '부천시청',
            lineId: line7Id,
            sequence: 5,
            x: 784,
            y: 1463,
          ),
          _station(
            id: 'station-662a880cfe7d',
            nameKo: '부평구청',
            lineId: line7Id,
            sequence: 9,
            x: 553,
            y: 1598,
          ),
          _station(
            id: 'station-6ca3b5e00e68',
            nameKo: '산곡',
            lineId: line7Id,
            sequence: 10,
            x: 479,
            y: 1541,
          ),
          _station(
            id: 'station-57db2f1fb4f6',
            nameKo: '석남(거북시장)',
            lineId: line7Id,
            sequence: 11,
            x: 444,
            y: 1502,
          ),
        ],
        edges: const [
          NetworkMapEdge(
            id: 'l7-e1',
            lineId: line7Id,
            fromStationId: 'station-3f057ea30a7d',
            toStationId: 'station-0fe1a97dd89c',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'l7-e2',
            lineId: line7Id,
            fromStationId: 'station-0fe1a97dd89c',
            toStationId: 'station-899129ade388',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'l7-e3',
            lineId: line7Id,
            fromStationId: 'station-899129ade388',
            toStationId: 'station-a8457c7435d9',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'l7-e4',
            lineId: line7Id,
            fromStationId: 'station-a8457c7435d9',
            toStationId: 'station-662a880cfe7d',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'l7-e5',
            lineId: line7Id,
            fromStationId: 'station-662a880cfe7d',
            toStationId: 'station-6ca3b5e00e68',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
          NetworkMapEdge(
            id: 'l7-e6',
            lineId: line7Id,
            fromStationId: 'station-6ca3b5e00e68',
            toStationId: 'station-57db2f1fb4f6',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
        ],
        positionSources: const [],
      );
      final projector = RealtimeTrainProjector.fromMapData(
        data: data,
        structuredMap: data.toStructuredRouteMap(),
        lineColors: const {line7Id: Color(0xFF747F00)},
      );

      final fresh = projector.projectLine(
        canonicalLineId: line7Id,
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            // 부평구청 하행 도착(석남행) -> 정차 위치 정확 배치
            RealtimeTrainPosition(
              lineId: '1007',
              stationName: '부평구청',
              trainNo: '7349',
              trainStatus: '1',
              direction: '1',
              destination: '석남',
            ),
            // 석남(거북시장) 단축 역명 '석남' 하행 진입 -> 산곡(479,1541) -> 석남(444,1502) 구간
            RealtimeTrainPosition(
              lineId: '1007',
              stationName: '석남',
              trainNo: '7345',
              trainStatus: '0',
              direction: '1',
              destination: '석남',
            ),
            // 미지 상태 코드·미지 방향·미등록 역명은 추정 배치 없이 폐기
            RealtimeTrainPosition(
              lineId: '1007',
              stationName: '부천시청',
              trainNo: '7991',
              trainStatus: '9',
              direction: '1',
              destination: '석남',
            ),
            RealtimeTrainPosition(
              lineId: '1007',
              stationName: '부천시청',
              trainNo: '7992',
              trainStatus: '1',
              direction: '',
              destination: '석남',
            ),
            RealtimeTrainPosition(
              lineId: '1007',
              stationName: '미확인역',
              trainNo: '7993',
              trainStatus: '1',
              direction: '1',
              destination: '석남',
            ),
          ],
        ),
      );
      final byNo = {for (final t in fresh) t.trainNo: t};
      expect(byNo.keys, unorderedEquals(['7349', '7345']));
      expect(byNo['7349']!.stationId, 'station-662a880cfe7d');
      expect(byNo['7349']!.sourcePosition, const Offset(553, 1598));
      expect(byNo['7345']!.stationId, 'station-57db2f1fb4f6');
      expect(byNo['7345']!.sourcePosition.dx, lessThan(479));
      expect(byNo['7345']!.sourcePosition.dx, greaterThan(444));
      expect(byNo['7345']!.sourceNotice, contains('GPS가 아니라'));

      // STALE·UNAVAILABLE 스냅샷은 추정 위치를 만들지 않고 빈 목록 반환
      for (final rejectedStatus in const [
        RealtimeSnapshotStatus.stale,
        RealtimeSnapshotStatus.unavailable,
      ]) {
        final rejected = projector.projectLine(
          canonicalLineId: line7Id,
          snapshot: RealtimeTrainPositionSnapshot(
            status: rejectedStatus,
            trainPositions: const [
              RealtimeTrainPosition(
                lineId: '1007',
                stationName: '부천시청',
                trainNo: '7349',
                trainStatus: '1',
                direction: '1',
                destination: '석남',
              ),
            ],
          ),
        );
        expect(rejected, isEmpty);
      }
    });

    test('투영된 실시간 열차는 4개 언어 역명·행선지·노선명을 제공하고 중복 접미사를 막는다', () {
      const i18nData = NetworkMapData(
        regions: [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: [
          NetworkMapLine(
            id: 'seoul-4',
            name: '수도권 4호선',
            nameEn: 'Line 4',
            nameJa: '首都圏4号線',
            nameZhHans: '首都圈4号线',
            color: '#00A5DE',
            region: '수도권',
          ),
        ],
        stations: [
          NetworkMapStation(
            id: 'st-seoul',
            nameKo: '서울역',
            nameEn: 'Seoul Station',
            nameJa: 'ソウル駅',
            nameZhHans: '首尔站',
            nameZhHant: '首爾驛',
            region: '수도권',
            lineId: 'seoul-4',
            stationCode: '426',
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
          NetworkMapStation(
            id: 'st-sadang',
            nameKo: '사당',
            nameEn: 'Sadang',
            nameJa: 'サダン',
            nameZhHans: '舍堂',
            region: '수도권',
            lineId: 'seoul-4',
            stationCode: '433',
            sequence: 2,
            position: NetworkMapPosition(
              x: 200,
              y: 100,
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
            id: 'e-seoul-sadang',
            lineId: 'seoul-4',
            fromStationId: 'st-seoul',
            toStationId: 'st-sadang',
            accessibilityStatus: 'GOOD',
            reliabilityScore: 100,
          ),
        ],
        positionSources: [],
      );
      final projector = RealtimeTrainProjector.fromMapData(
        data: i18nData,
        structuredMap: i18nData.toStructuredRouteMap(),
        lineColors: const {'seoul-4': Color(0xFF00A5DE)},
      );

      final trains = projector.projectLine(
        canonicalLineId: 'seoul-4',
        snapshot: const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '서울역',
              trainNo: '4801',
              trainStatus: '1',
              direction: '1',
              destination: '사당',
            ),
          ],
        ),
      );
      final train = trains.single;
      final ko = lookupAppLocalizations(const Locale('ko'));
      final en = lookupAppLocalizations(const Locale('en'));
      final ja = lookupAppLocalizations(const Locale('ja'));
      final zh = lookupAppLocalizations(const Locale('zh'));

      expect(train.localizedLineNameOf(ko), '수도권 4호선');
      expect(train.localizedLineNameOf(en), 'Line 4');
      expect(train.localizedLineNameOf(ja), '首都圏4号線');
      expect(train.localizedLineNameOf(zh), '首都圈4号线');

      expect(train.statusSummaryOf(ko), '서울역 도착(정차)');
      expect(train.statusSummaryOf(en), 'Seoul Station Arrived (stopped)');
      expect(train.statusSummaryOf(ja), 'ソウル駅 到着（停車）');
      expect(train.statusSummaryOf(zh), '首尔站 到站（停车）');

      expect(train.destinationLabelOf(ko), '사당행 · 하행');
      expect(train.destinationLabelOf(en), 'To Sadang · Downbound');
      expect(train.destinationLabelOf(ja), 'サダン行き · 下り');
      expect(train.destinationLabelOf(zh), '开往舍堂 · 下行');
    });
  });
}
