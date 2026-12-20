import 'dart:ui' show Color, Offset;

import 'package:clock/clock.dart';
import 'package:easysubway_mobile/features/network_map/application/realtime_train_controller.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
import 'package:easysubway_mobile/features/network_map/domain/realtime_train_coverage.dart';
import 'package:easysubway_mobile/features/network_map/domain/realtime_train_projector.dart';
import 'package:easysubway_mobile/features/realtime/realtime_repository.dart';
import 'package:flutter_test/flutter_test.dart';

class _FakeTrainPositionRepository implements RealtimeTrainPositionRepository {
  _FakeTrainPositionRepository(this.handler);

  final Future<RealtimeTrainPositionSnapshot> Function(
    RealtimeTrainPositionQuery query,
  )
  handler;
  final List<RealtimeTrainPositionQuery> calls = [];

  @override
  Future<RealtimeTrainPositionSnapshot> trainPositions(
    RealtimeTrainPositionQuery query,
  ) {
    calls.add(query);
    return handler(query);
  }
}

RealtimeTrainProjector _buildProjector() {
  const data = NetworkMapData(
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
        id: 'st-1',
        nameKo: '상록수',
        nameEn: 'Sangnoksu',
        region: '수도권',
        lineId: 'seoul-4',
        stationCode: '448',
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
        id: 'st-2',
        nameKo: '한대앞',
        nameEn: 'Handaeap',
        region: '수도권',
        lineId: 'seoul-4',
        stationCode: '449',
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
        id: 'e1',
        lineId: 'seoul-4',
        fromStationId: 'st-1',
        toStationId: 'st-2',
        accessibilityStatus: 'GOOD',
        reliabilityScore: 100,
      ),
    ],
    positionSources: [],
  );
  return RealtimeTrainProjector.fromMapData(
    data: data,
    structuredMap: data.toStructuredRouteMap(),
    lineColors: const {'seoul-4': Color(0xFF00A5DE)},
  );
}

void main() {
  final line4 = realtimeCoveredLineById('seoul-4')!;

  test('배율 임계 미만에서는 요청을 보내지 않고 임계 이상에서만 조회한다', () async {
    final repo = _FakeTrainPositionRepository(
      (_) async => const RealtimeTrainPositionSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        trainPositions: [
          RealtimeTrainPosition(
            lineId: '1004',
            stationName: '상록수',
            trainNo: '4201',
            trainStatus: '1',
            direction: '1',
            destination: '한대앞',
          ),
        ],
      ),
    );
    final controller = RealtimeTrainController(
      repository: repo,
      pollInterval: const Duration(minutes: 5),
    );
    addTearDown(controller.dispose);
    final projector = _buildProjector();

    controller.updateContext(
      projector: projector,
      visibleByZoom: false,
      visibleLines: [line4],
    );
    await Future<void>.delayed(Duration.zero);
    expect(repo.calls, isEmpty);
    expect(controller.isPolling, isFalse);

    controller.updateContext(
      projector: projector,
      visibleByZoom: true,
      visibleLines: [line4],
    );
    await Future<void>.delayed(Duration.zero);
    expect(repo.calls, hasLength(1));
    expect(controller.isPolling, isTrue);
    expect(controller.evaluateAt(1.0), hasLength(1));
    expect(
      controller.evaluateAt(1.0).single.sourcePosition,
      const Offset(100, 100),
    );
  });

  test('동일 열차 위치가 갱신되면 이전 좌표에서 새 좌표로 보간하고 쿨다운·만료를 지킨다', () async {
    var now = DateTime.utc(2026, 12, 20, 9, 0, 0);
    var step = 0;
    final repo = _FakeTrainPositionRepository((_) async {
      step++;
      if (step == 1) {
        return const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '상록수',
              trainNo: '4201',
              trainStatus: '1',
              direction: '1',
              destination: '한대앞',
            ),
          ],
        );
      }
      if (step == 2) {
        return const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '한대앞',
              trainNo: '4201',
              trainStatus: '1',
              direction: '1',
              destination: '한대앞',
            ),
          ],
        );
      }
      return const RealtimeTrainPositionSnapshot.unavailable();
    });

    final controller = RealtimeTrainController(
      repository: repo,
      pollInterval: const Duration(minutes: 5),
      lineCooldown: const Duration(seconds: 12),
      staleTtl: const Duration(seconds: 90),
      clockOverride: Clock(() => now),
    );
    addTearDown(controller.dispose);
    final projector = _buildProjector();

    controller.updateContext(
      projector: projector,
      visibleByZoom: true,
      visibleLines: [line4],
    );
    await Future<void>.delayed(Duration.zero);
    expect(repo.calls, hasLength(1));
    expect(controller.hasMovementInLatestTransition, isFalse);

    // 5초 후 재요청은 lineCooldown(12초)으로 차단된다.
    now = now.add(const Duration(seconds: 5));
    await controller.refreshNow();
    expect(repo.calls, hasLength(1));

    // 15초 후 갱신: 상록수(100,100) -> 한대앞(200,100) 보간 확인.
    now = now.add(const Duration(seconds: 10));
    await controller.refreshNow();
    expect(repo.calls, hasLength(2));
    expect(controller.hasMovementInLatestTransition, isTrue);
    expect(
      controller.evaluateAt(0.0).single.sourcePosition,
      const Offset(100, 100),
    );
    expect(
      controller.evaluateAt(0.5).single.sourcePosition,
      const Offset(150, 100),
    );
    expect(
      controller.evaluateAt(1.0).single.sourcePosition,
      const Offset(200, 100),
    );

    // 20초 뒤 일시 unavailable은 직전 정상 스냅샷을 유지한다.
    now = now.add(const Duration(seconds: 20));
    await controller.refreshNow();
    expect(controller.evaluateAt(1.0), hasLength(1));

    // 95초 뒤 staleTtl 초과 시 만료 제거한다.
    now = now.add(const Duration(seconds: 95));
    await controller.refreshNow();
    expect(controller.evaluateAt(1.0), isEmpty);
  });

  test('비활성 전환 시 폴링 타이머를 중지하고 재활성화 시 재개한다', () async {
    final repo = _FakeTrainPositionRepository(
      (_) async => const RealtimeTrainPositionSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        trainPositions: [],
      ),
    );
    final controller = RealtimeTrainController(
      repository: repo,
      pollInterval: const Duration(minutes: 5),
    );
    addTearDown(controller.dispose);

    controller.updateContext(
      projector: _buildProjector(),
      visibleByZoom: true,
      visibleLines: [line4],
    );
    await Future<void>.delayed(Duration.zero);
    expect(controller.isPolling, isTrue);

    controller.setActive(false);
    expect(controller.isPolling, isFalse);

    controller.setActive(true);
    expect(controller.isPolling, isTrue);
  });

  test(
    '가시 노선이 maxLinesPerCycle을 넘어도 LRU·후속 배치로 뒤쪽 노선(seoul-4 등)이 기아에 빠지지 않는다',
    () async {
      var now = DateTime.utc(2026, 12, 20, 9, 0, 0);
      final repo = _FakeTrainPositionRepository(
        (q) async => RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          trainPositions: [
            RealtimeTrainPosition(
              lineId: q.providerLineId ?? '1004',
              stationName: '상록수',
              trainNo: '4201',
              trainStatus: '1',
              direction: '1',
              destination: '한대앞',
            ),
          ],
        ),
      );
      final controller = RealtimeTrainController(
        repository: repo,
        pollInterval: const Duration(minutes: 5),
        lineCooldown: const Duration(seconds: 12),
        maxLinesPerCycle: 2,
        overflowBatchDelay: const Duration(milliseconds: 20),
        clockOverride: Clock(() => now),
      );
      addTearDown(controller.dispose);

      final line1 = realtimeCoveredLineById('line-472a81add377')!;
      final line3 = realtimeCoveredLineById('line-41a8c75ec9d8')!;
      final line4Covered = realtimeCoveredLineById('seoul-4')!;

      controller.updateContext(
        projector: _buildProjector(),
        visibleByZoom: true,
        visibleLines: [line1, line3, line4Covered],
      );
      await Future<void>.delayed(Duration.zero);
      // 첫 배치(maxLinesPerCycle=2)에서는 2개 노선만 먼저 조회.
      expect(repo.calls, hasLength(2));

      // 후속 배치 지연(20ms) 후 미조회 잔여 노선(seoul-4)을 자동으로 이어서 조회한다.
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(repo.calls.map((c) => c.lineId), contains('seoul-4'));
      expect(controller.evaluateAt(1.0), hasLength(1));

      // 15초 후(쿨다운 초과) refreshNow는 가장 오래 전에 조회한 노선(line1, line3)부터 LRU 순환한다.
      repo.calls.clear();
      now = now.add(const Duration(seconds: 15));
      await controller.refreshNow();
      expect(repo.calls, hasLength(2));
    },
  );

  test('한 사이클 동시 다중 노선 응답은 단일 전환 세대로 묶어 보간 애니메이션 중단을 막는다', () async {
    final repo = _FakeTrainPositionRepository(
      (q) async => RealtimeTrainPositionSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        trainPositions: [
          RealtimeTrainPosition(
            lineId: q.providerLineId ?? '1004',
            stationName: '상록수',
            trainNo: '4201',
            trainStatus: '1',
            direction: '1',
            destination: '한대앞',
          ),
        ],
      ),
    );
    final controller = RealtimeTrainController(
      repository: repo,
      pollInterval: const Duration(minutes: 5),
      maxLinesPerCycle: 6,
    );
    addTearDown(controller.dispose);

    final line1 = realtimeCoveredLineById('line-472a81add377')!;
    final line4Covered = realtimeCoveredLineById('seoul-4')!;

    var notifications = 0;
    controller.addListener(() => notifications++);
    controller.updateContext(
      projector: _buildProjector(),
      visibleByZoom: true,
      visibleLines: [line1, line4Covered],
    );
    await Future<void>.delayed(const Duration(milliseconds: 10));
    // linesChanged 1회 + 배치 완료 1회 = 최대 2회(노선 수만큼 매번 재빌드하지 않음).
    expect(notifications, lessThanOrEqualTo(2));
  });
}
