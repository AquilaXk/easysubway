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
    final now = DateTime.utc(2026, 12, 20, 9, 0, 0);
    final repo = _FakeTrainPositionRepository(
      (_) async => RealtimeTrainPositionSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: now.toIso8601String(),
        trainPositions: [
          RealtimeTrainPosition(
            lineId: '1004',
            stationName: '상록수',
            trainNo: '4201',
            trainStatus: '1',
            direction: '1',
            destination: '한대앞',
            providerReceivedAt: now.toIso8601String(),
          ),
        ],
      ),
    );
    final controller = RealtimeTrainController(
      repository: repo,
      pollInterval: const Duration(minutes: 5),
      clockOverride: Clock.fixed(now),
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
        return RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: now.toIso8601String(),
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '상록수',
              trainNo: '4201',
              trainStatus: '1',
              direction: '1',
              destination: '한대앞',
              providerReceivedAt: now.toIso8601String(),
            ),
          ],
        );
      }
      if (step == 2) {
        return RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: now.toIso8601String(),
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '한대앞',
              trainNo: '4201',
              trainStatus: '1',
              direction: '1',
              destination: '한대앞',
              providerReceivedAt: now.toIso8601String(),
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
    final now = DateTime.utc(2026, 12, 20, 9, 0, 0);
    final repo = _FakeTrainPositionRepository(
      (_) async => RealtimeTrainPositionSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: now.toIso8601String(),
        trainPositions: const [],
      ),
    );
    final controller = RealtimeTrainController(
      repository: repo,
      pollInterval: const Duration(minutes: 5),
      clockOverride: Clock.fixed(now),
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
          receivedAt: now.toIso8601String(),
          trainPositions: [
            RealtimeTrainPosition(
              lineId: q.providerLineId ?? '1004',
              stationName: '상록수',
              trainNo: '4201',
              trainStatus: '1',
              direction: '1',
              destination: '한대앞',
              providerReceivedAt: now.toIso8601String(),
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
    final now = DateTime.utc(2026, 12, 20, 9, 0, 0);
    final repo = _FakeTrainPositionRepository(
      (q) async => RealtimeTrainPositionSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: now.toIso8601String(),
        trainPositions: [
          RealtimeTrainPosition(
            lineId: q.providerLineId ?? '1004',
            stationName: '상록수',
            trainNo: '4201',
            trainStatus: '1',
            direction: '1',
            destination: '한대앞',
            providerReceivedAt: now.toIso8601String(),
          ),
        ],
      ),
    );
    final controller = RealtimeTrainController(
      repository: repo,
      pollInterval: const Duration(minutes: 5),
      maxLinesPerCycle: 6,
      clockOverride: Clock.fixed(now),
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

  test('STALE 스냅샷은 수용하지 않고 거부하며 기존 캐시도 즉시 제거한다', () async {
    var now = DateTime.utc(2026, 12, 20, 9, 0, 0);
    var step = 0;
    final repo = _FakeTrainPositionRepository((_) async {
      step++;
      if (step == 1) {
        return RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: now.toIso8601String(),
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '상록수',
              trainNo: '4201',
              trainStatus: '1',
              direction: '1',
              destination: '한대앞',
              providerReceivedAt: now.toIso8601String(),
            ),
          ],
        );
      }
      return RealtimeTrainPositionSnapshot(
        status: RealtimeSnapshotStatus.stale,
        receivedAt: now.toIso8601String(),
        trainPositions: [
          RealtimeTrainPosition(
            lineId: '1004',
            stationName: '한대앞',
            trainNo: '4201',
            trainStatus: '1',
            direction: '1',
            destination: '한대앞',
            providerReceivedAt: now.toIso8601String(),
          ),
        ],
      );
    });
    final controller = RealtimeTrainController(
      repository: repo,
      pollInterval: const Duration(minutes: 5),
      lineCooldown: const Duration(seconds: 12),
      clockOverride: Clock(() => now),
    );
    addTearDown(controller.dispose);

    controller.updateContext(
      projector: _buildProjector(),
      visibleByZoom: true,
      visibleLines: [line4],
    );
    await Future<void>.delayed(Duration.zero);
    expect(controller.evaluateAt(1.0), hasLength(1));

    // STALE 응답 수신 즉시 기존 캐시를 제거하고 새 STALE 데이터도 수용하지 않는다.
    now = now.add(const Duration(seconds: 15));
    await controller.refreshNow();
    expect(controller.evaluateAt(1.0), isEmpty);

    // STALE 응답이 반복되어도 TTL이 리셋되거나 열차가 복구되지 않는다.
    now = now.add(const Duration(seconds: 15));
    await controller.refreshNow();
    expect(controller.evaluateAt(1.0), isEmpty);
  });

  test(
    'unavailable 시 직전 스냅샷 유지 상한은 providerReceivedAt 실관측 경과 90초로 제한된다',
    () async {
      var now = DateTime.utc(2026, 12, 20, 9, 1, 0);
      var step = 0;
      final repo = _FakeTrainPositionRepository((_) async {
        step++;
        if (step == 1) {
          // 수신 시점에 이미 실관측 후 60초가 경과한 스냅샷(서버 TTL 누적 시나리오).
          return const RealtimeTrainPositionSnapshot(
            status: RealtimeSnapshotStatus.fresh,
            receivedAt: '2026-12-20T09:00:55Z',
            trainPositions: [
              RealtimeTrainPosition(
                lineId: '1004',
                stationName: '상록수',
                trainNo: '4201',
                trainStatus: '1',
                direction: '1',
                destination: '한대앞',
                providerReceivedAt: '2026-12-20T09:00:00Z',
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

      controller.updateContext(
        projector: _buildProjector(),
        visibleByZoom: true,
        visibleLines: [line4],
      );
      await Future<void>.delayed(Duration.zero);
      expect(controller.evaluateAt(1.0), hasLength(1));

      // +20초(실관측 경과 80초 <= 90초): 일시 unavailable 동안 유지.
      now = now.add(const Duration(seconds: 20));
      await controller.refreshNow();
      expect(controller.evaluateAt(1.0), hasLength(1));

      // +15초(수신 후 35초지만 실관측 경과 95초 > 90초): 서버 TTL 중첩 없이 즉시 만료 제거.
      now = now.add(const Duration(seconds: 15));
      await controller.refreshNow();
      expect(controller.evaluateAt(1.0), isEmpty);
    },
  );

  test('네트워크 예외 시 snapshot.receivedAt 기준 90초 초과 및 손상/만료 타임스탬프를 차단한다', () async {
    var now = DateTime.utc(2026, 12, 20, 9, 1, 0);
    var step = 0;
    final repo = _FakeTrainPositionRepository((_) async {
      step++;
      if (step == 1) {
        // providerReceivedAt이 비어 있으면 snapshot.receivedAt(50초 경과)을 실관측 기준으로 사용.
        return const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: '2026-12-20T09:00:10Z',
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '상록수',
              trainNo: '4201',
              trainStatus: '1',
              direction: '1',
              destination: '한대앞',
            ),
            // 이미 120초 지난 개별 열차와 손상된 타임스탬프 열차는 수신 시점에 폐기.
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '한대앞',
              trainNo: '4202',
              trainStatus: '1',
              direction: '1',
              destination: '한대앞',
              providerReceivedAt: '2026-12-20T08:59:00Z',
            ),
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '한대앞',
              trainNo: '4203',
              trainStatus: '1',
              direction: '1',
              destination: '한대앞',
              providerReceivedAt: 'invalid-timestamp',
            ),
          ],
        );
      }
      throw const RealtimeException('timeout');
    });
    final controller = RealtimeTrainController(
      repository: repo,
      pollInterval: const Duration(minutes: 5),
      lineCooldown: const Duration(seconds: 12),
      staleTtl: const Duration(seconds: 90),
      clockOverride: Clock(() => now),
    );
    addTearDown(controller.dispose);

    controller.updateContext(
      projector: _buildProjector(),
      visibleByZoom: true,
      visibleLines: [line4],
    );
    await Future<void>.delayed(Duration.zero);
    expect(controller.evaluateAt(1.0).map((t) => t.trainNo), ['4201']);

    // +30초(실관측 경과 80초 <= 90초): 예외 발생해도 아직 90초 이내라 유지.
    now = now.add(const Duration(seconds: 30));
    await controller.refreshNow();
    expect(controller.evaluateAt(1.0).map((t) => t.trainNo), ['4201']);

    // +15초(수신 후 45초지만 snapshot.receivedAt 경과 95초 > 90초): 예외 시 만료 제거.
    now = now.add(const Duration(seconds: 15));
    await controller.refreshNow();
    expect(controller.evaluateAt(1.0), isEmpty);
  });

  test('snapshot.receivedAt 형식이 손상된 fresh 응답은 수용하지 않고 기존 캐시도 비운다', () async {
    var now = DateTime.utc(2026, 12, 20, 9, 0, 0);
    var step = 0;
    final repo = _FakeTrainPositionRepository((_) async {
      step++;
      if (step == 1) {
        return RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: now.toIso8601String(),
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '상록수',
              trainNo: '4201',
              trainStatus: '1',
              direction: '1',
              destination: '한대앞',
              providerReceivedAt: now.toIso8601String(),
            ),
          ],
        );
      }
      return const RealtimeTrainPositionSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: 'corrupted-date',
        trainPositions: [
          RealtimeTrainPosition(
            lineId: '1004',
            stationName: '한대앞',
            trainNo: '4201',
            trainStatus: '1',
            direction: '1',
            destination: '한대앞',
            providerReceivedAt: '2026-12-20T09:00:15Z',
          ),
        ],
      );
    });
    final controller = RealtimeTrainController(
      repository: repo,
      pollInterval: const Duration(minutes: 5),
      lineCooldown: const Duration(seconds: 12),
      clockOverride: Clock(() => now),
    );
    addTearDown(controller.dispose);

    controller.updateContext(
      projector: _buildProjector(),
      visibleByZoom: true,
      visibleLines: [line4],
    );
    await Future<void>.delayed(Duration.zero);
    expect(controller.evaluateAt(1.0), hasLength(1));

    now = now.add(const Duration(seconds: 15));
    await controller.refreshNow();
    expect(controller.evaluateAt(1.0), isEmpty);
  });

  test(
    '실관측 시각(receivedAt·providerReceivedAt)이 모두 비거나 시간대 오프셋이 없으면 Fail-Closed 거부한다',
    () async {
      var now = DateTime.utc(2026, 12, 20, 9, 0, 0);
      var step = 0;
      final repo = _FakeTrainPositionRepository((_) async {
        step++;
        if (step == 1) {
          return RealtimeTrainPositionSnapshot(
            status: RealtimeSnapshotStatus.fresh,
            receivedAt: now.toIso8601String(),
            trainPositions: [
              RealtimeTrainPosition(
                lineId: '1004',
                stationName: '상록수',
                trainNo: '4201',
                trainStatus: '1',
                direction: '1',
                destination: '한대앞',
                providerReceivedAt: now.toIso8601String(),
              ),
            ],
          );
        }
        if (step == 2) {
          // 두 타임스탬프 모두 빈 fresh 응답: 클라이언트 시계로 폴백하지 않고 거부·캐시 제거.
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
        // 시간대 오프셋 없는 naive/date-only 타임스탬프도 거부.
        return const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: '2026-12-20T09:00:30',
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '한대앞',
              trainNo: '4201',
              trainStatus: '1',
              direction: '1',
              destination: '한대앞',
              providerReceivedAt: '2026-12-20',
            ),
          ],
        );
      });
      final controller = RealtimeTrainController(
        repository: repo,
        pollInterval: const Duration(minutes: 5),
        lineCooldown: const Duration(seconds: 12),
        clockOverride: Clock(() => now),
      );
      addTearDown(controller.dispose);

      controller.updateContext(
        projector: _buildProjector(),
        visibleByZoom: true,
        visibleLines: [line4],
      );
      await Future<void>.delayed(Duration.zero);
      expect(controller.evaluateAt(1.0), hasLength(1));

      now = now.add(const Duration(seconds: 15));
      await controller.refreshNow();
      expect(controller.evaluateAt(1.0), isEmpty);

      now = now.add(const Duration(seconds: 15));
      await controller.refreshNow();
      expect(controller.evaluateAt(1.0), isEmpty);
    },
  );

  test('단말기 시계가 서버보다 느려도 서버 관측 지연과 클라이언트 경과가 90초를 넘으면 만료 제거한다', () async {
    // 서버 UTC 09:01:00Z 대비 단말기 시계가 5분 느린 08:56:00Z 상황.
    var deviceNow = DateTime.utc(2026, 12, 20, 8, 56, 0);
    var step = 0;
    final repo = _FakeTrainPositionRepository((_) async {
      step++;
      if (step == 1) {
        // 서버 수신 시점에 이미 providerReceivedAt 기준 60초가 경과한 응답.
        return const RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: '2026-12-20T09:01:00Z',
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '상록수',
              trainNo: '4201',
              trainStatus: '1',
              direction: '1',
              destination: '한대앞',
              providerReceivedAt: '2026-12-20T09:00:00Z',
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
      clockOverride: Clock(() => deviceNow),
    );
    addTearDown(controller.dispose);

    controller.updateContext(
      projector: _buildProjector(),
      visibleByZoom: true,
      visibleLines: [line4],
    );
    await Future<void>.delayed(Duration.zero);
    expect(controller.evaluateAt(1.0), hasLength(1));

    // +20초(서버 지연 60초 + 클라이언트 경과 20초 = 80초 <= 90초): 유지.
    deviceNow = deviceNow.add(const Duration(seconds: 20));
    await controller.refreshNow();
    expect(controller.evaluateAt(1.0), hasLength(1));

    // +15초(서버 지연 60초 + 클라이언트 경과 35초 = 95초 > 90초): 느린 시계에도 즉시 만료 제거.
    deviceNow = deviceNow.add(const Duration(seconds: 15));
    await controller.refreshNow();
    expect(controller.evaluateAt(1.0), isEmpty);
  });

  test('권역 변경 시 캐시를 비우고 비지원 권역에서도 전환 상태를 초기화한다', () async {
    final now = DateTime.utc(2026, 12, 20, 9, 0, 0);
    final repo = _FakeTrainPositionRepository(
      (_) async => RealtimeTrainPositionSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: now.toIso8601String(),
        trainPositions: [
          RealtimeTrainPosition(
            lineId: '1004',
            stationName: '상록수',
            trainNo: '4201',
            trainStatus: '1',
            direction: '1',
            destination: '한대앞',
            providerReceivedAt: now.toIso8601String(),
          ),
        ],
      ),
    );
    final controller = RealtimeTrainController(
      repository: repo,
      pollInterval: const Duration(minutes: 5),
      clockOverride: Clock.fixed(now),
    );
    addTearDown(controller.dispose);

    controller.updateContext(
      projector: _buildProjector(),
      visibleByZoom: true,
      visibleLines: [line4],
    );
    await Future<void>.delayed(Duration.zero);
    expect(controller.transitions, hasLength(1));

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
      stations: [],
      edges: [],
      positionSources: [],
    );
    final busanProjector = RealtimeTrainProjector.fromMapData(
      data: busanData,
      structuredMap: busanData.toStructuredRouteMap(),
      lineColors: const {},
    );

    controller.updateContext(
      projector: busanProjector,
      visibleByZoom: true,
      visibleLines: const [],
    );
    expect(controller.transitions, isEmpty);
    expect(controller.isPolling, isFalse);
  });

  test('가시 노선 변경 디바운스·우선순위 정렬·LRU 미조회 선행·주기 폴링을 처리한다', () async {
    var now = DateTime.utc(2026, 12, 20, 9, 0, 0);
    final repo = _FakeTrainPositionRepository((q) async {
      if (q.lineId == 'seoul-4') {
        return RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: now.toIso8601String(),
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '상록수',
              trainNo: '4201',
              trainStatus: '1',
              direction: '1',
              destination: '한대앞',
              providerReceivedAt: now.toIso8601String(),
            ),
            // 첫 열차보다 더 이른 providerReceivedAt(earliestTrainObservedAt 갱신 검증).
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '한대앞',
              trainNo: '4202',
              trainStatus: '1',
              direction: '0',
              destination: '상록수',
              providerReceivedAt: now
                  .subtract(const Duration(seconds: 30))
                  .toIso8601String(),
            ),
          ],
        );
      }
      return RealtimeTrainPositionSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: now.toIso8601String(),
        trainPositions: const [],
      );
    });
    final controller = RealtimeTrainController(
      repository: repo,
      pollInterval: const Duration(milliseconds: 25),
      lineCooldown: const Duration(seconds: 12),
      viewportDebounce: const Duration(milliseconds: 20),
      staleTtl: const Duration(seconds: 90),
      clockOverride: Clock(() => now),
    );
    addTearDown(controller.dispose);
    final projector = _buildProjector();
    final line1 = realtimeCoveredLineById('line-472a81add377')!;
    final line3 = realtimeCoveredLineById('line-41a8c75ec9d8')!;

    // 1) zoomed-in + 빈 노선 목록 -> _pollTimer == null 유지.
    controller.updateContext(
      projector: projector,
      visibleByZoom: true,
      visibleLines: const [],
    );
    expect(controller.isPolling, isFalse);

    // 2) 노선 목록이 생기면 디바운스 예약(_pollTimer == null 상태).
    controller.updateContext(
      projector: projector,
      visibleByZoom: true,
      visibleLines: [line4, line1, line3],
      priorityLineId: 'seoul-4',
    );
    // 디바운스 실행 전에 같은 컨텍스트를 다시 전달하면 _pollTimer == null 분기로 폴링만 시작.
    controller.updateContext(
      projector: projector,
      visibleByZoom: true,
      visibleLines: [line1, line4, line3],
      priorityLineId: 'seoul-4',
    );
    expect(controller.isPolling, isTrue);

    // 주기 폴링(25ms) 틱으로 refreshNow가 실행된다.
    await Future<void>.delayed(const Duration(milliseconds: 60));
    expect(repo.calls.map((c) => c.lineId), contains('seoul-4'));
    expect(
      controller.evaluateAt(1.0).map((t) => t.trainNo),
      containsAll(['4201', '4202']),
    );

    // 3) 새 노선 추가(line2, line1): 기존 캐시가 있는 상태에서 linesChanged -> 디바운스 경유(active pollTimer 존재).
    //    미조회 노선(line-051552e50435)이 이미 조회된 seoul-4보다 앞에 오도록 구성해 LRU 정렬(aLast == null && bLast != null)도 검증.
    final line2 = realtimeCoveredLineById('seoul-2')!;
    final lineSeohae = realtimeCoveredLineById('line-051552e50435')!;
    now = now.add(const Duration(seconds: 15));
    controller.updateContext(
      projector: projector,
      visibleByZoom: true,
      visibleLines: [lineSeohae, line2, line4],
    );
    await Future<void>.delayed(const Duration(milliseconds: 45));
    expect(
      repo.calls.map((c) => c.lineId),
      containsAll(['seoul-2', 'line-051552e50435']),
    );

    // 4) 디바운스 중 비활성 전환 시 콜백이 조기 종료된다.
    controller.updateContext(
      projector: projector,
      visibleByZoom: true,
      visibleLines: [line4],
    );
    controller.setActive(false);
    await Future<void>.delayed(const Duration(milliseconds: 40));
    expect(controller.isPolling, isFalse);

    // 5) _pollTimer == null 상태에서 디바운스 타이머가 직접 폴링을 시작하는 경로.
    controller.setActive(true);
    controller.updateContext(
      projector: projector,
      visibleByZoom: true,
      visibleLines: const [],
    );
    controller.updateContext(
      projector: projector,
      visibleByZoom: true,
      visibleLines: [line4],
    );
    await Future<void>.delayed(const Duration(milliseconds: 45));
    expect(controller.isPolling, isTrue);
  });

  test('만료된 빈 스냅샷 거부·부분 열차 만료·빈 캐시 만료 정리를 정확히 수행한다', () async {
    var now = DateTime.utc(2026, 12, 20, 9, 1, 0);
    var step = 0;
    final repo = _FakeTrainPositionRepository((_) async {
      step++;
      if (step == 1) {
        // 열차 2대: 4201(30초 전 관측), 4202(현재 관측) -> 70초 뒤 4201만 부분 만료되고 4202는 유지.
        return RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: now.toIso8601String(),
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '상록수',
              trainNo: '4201',
              trainStatus: '1',
              direction: '1',
              destination: '한대앞',
              providerReceivedAt: now
                  .subtract(const Duration(seconds: 30))
                  .toIso8601String(),
            ),
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '한대앞',
              trainNo: '4202',
              trainStatus: '1',
              direction: '0',
              destination: '상록수',
              providerReceivedAt: now.toIso8601String(),
            ),
          ],
        );
      }
      if (step == 2) {
        return const RealtimeTrainPositionSnapshot.unavailable();
      }
      if (step == 3) {
        // 빈 fresh 스냅샷이지만 receivedAt이 이미 staleTtl(90초) 초과 -> 캐시 제거.
        return RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: now
              .subtract(const Duration(seconds: 120))
              .toIso8601String(),
          trainPositions: const [],
        );
      }
      if (step == 4) {
        // 신선한 빈 fresh 스냅샷 -> 빈 캐시로 저장 후 95초 뒤 만료 제거.
        return RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: now.toIso8601String(),
          trainPositions: const [],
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

    controller.updateContext(
      projector: _buildProjector(),
      visibleByZoom: true,
      visibleLines: [line4],
    );
    await Future<void>.delayed(Duration.zero);
    expect(controller.evaluateAt(1.0).map((t) => t.trainNo), ['4201', '4202']);

    // +70초: 4201(100초 경과)은 만료 제거되고 4202(70초 경과)만 남는다.
    now = now.add(const Duration(seconds: 70));
    await controller.refreshNow();
    expect(controller.evaluateAt(1.0).map((t) => t.trainNo), ['4202']);

    // 만료된 빈 fresh 스냅샷 수신 시 기존 캐시(4202)를 제거한다.
    now = now.add(const Duration(seconds: 15));
    await controller.refreshNow();
    expect(controller.evaluateAt(1.0), isEmpty);

    // 신선한 빈 fresh 스냅샷을 캐시한 뒤 95초 경과 시 빈 캐시 엔트리도 만료 정리한다.
    now = now.add(const Duration(seconds: 15));
    await controller.refreshNow();
    now = now.add(const Duration(seconds: 95));
    await controller.refreshNow();
    expect(controller.evaluateAt(1.0), isEmpty);
  });

  test('같은 권역에서 가시 노선이 비면 기존 열차 전환 상태를 즉시 비운다', () async {
    final now = DateTime.utc(2026, 12, 20, 9, 0, 0);
    final repo = _FakeTrainPositionRepository(
      (_) async => RealtimeTrainPositionSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: now.toIso8601String(),
        trainPositions: [
          RealtimeTrainPosition(
            lineId: '1004',
            stationName: '상록수',
            trainNo: '4201',
            trainStatus: '1',
            direction: '1',
            destination: '한대앞',
            providerReceivedAt: now.toIso8601String(),
          ),
        ],
      ),
    );
    final controller = RealtimeTrainController(
      repository: repo,
      pollInterval: const Duration(minutes: 5),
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
    expect(controller.transitions, hasLength(1));

    var notifications = 0;
    controller.addListener(() => notifications++);

    // 같은 projector(동일 권역)에서 지원 노선이 없는 구역으로 팬
    controller.updateContext(
      projector: projector,
      visibleByZoom: true,
      visibleLines: const [],
    );
    expect(controller.transitions, isEmpty);
    expect(controller.evaluateAt(1.0), isEmpty);
    expect(notifications, 1);
  });

  test(
    '네트워크 전송 실패와 제공자 오류를 hasNetworkFailure 플래그로 구분하고 정상 응답 시 해제한다',
    () async {
      var now = DateTime.utc(2026, 12, 20, 9, 0, 0);
      var step = 0;
      final repo = _FakeTrainPositionRepository((_) async {
        step++;
        if (step == 1) {
          throw const RealtimeException(
            '네트워크 연결을 확인해 주세요.',
            isNetworkFailure: true,
          );
        }
        if (step == 2) {
          throw const RealtimeException('실시간 열차 위치를 불러오지 못했어요.');
        }
        if (step == 3) {
          return const RealtimeTrainPositionSnapshot.unavailable(
            isNetworkFailure: true,
          );
        }
        return RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: now.toIso8601String(),
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '상록수',
              trainNo: '4201',
              trainStatus: '1',
              direction: '1',
              destination: '한대앞',
              providerReceivedAt: now.toIso8601String(),
            ),
          ],
        );
      });

      final controller = RealtimeTrainController(
        repository: repo,
        pollInterval: const Duration(minutes: 5),
        lineCooldown: const Duration(seconds: 12),
        clockOverride: Clock(() => now),
      );
      addTearDown(controller.dispose);

      controller.updateContext(
        projector: _buildProjector(),
        visibleByZoom: true,
        visibleLines: [line4],
      );
      await Future<void>.delayed(Duration.zero);
      expect(controller.hasNetworkFailure, isTrue);
      expect(controller.isLineNetworkFailure('seoul-4'), isTrue);

      now = now.add(const Duration(seconds: 15));
      await controller.refreshNow();
      expect(controller.hasNetworkFailure, isFalse);
      expect(controller.isLineNetworkFailure('seoul-4'), isFalse);

      now = now.add(const Duration(seconds: 15));
      await controller.refreshNow();
      expect(controller.hasNetworkFailure, isTrue);
      expect(controller.isLineNetworkFailure('seoul-4'), isTrue);

      now = now.add(const Duration(seconds: 15));
      await controller.refreshNow();
      expect(controller.hasNetworkFailure, isFalse);
      expect(controller.isLineNetworkFailure('seoul-4'), isFalse);
      expect(controller.evaluateAt(1.0), hasLength(1));
    },
  );

  test('RealtimeException 외 예외 발생 시 네트워크 실패 플래그를 해제하고 만료 캐시를 정리한다', () async {
    var now = DateTime.utc(2026, 12, 20, 9, 0, 0);
    var step = 0;
    final repo = _FakeTrainPositionRepository((_) async {
      step++;
      if (step == 1) {
        return RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: now.toIso8601String(),
          trainPositions: [
            RealtimeTrainPosition(
              lineId: '1004',
              stationName: '상록수',
              trainNo: '4201',
              trainStatus: '1',
              direction: '1',
              destination: '한대앞',
              providerReceivedAt: now.toIso8601String(),
            ),
          ],
        );
      }
      if (step == 2) {
        throw const RealtimeException(
          '네트워크 연결을 확인해 주세요.',
          isNetworkFailure: true,
        );
      }
      throw StateError('unexpected repository error');
    });

    final controller = RealtimeTrainController(
      repository: repo,
      pollInterval: const Duration(minutes: 5),
      lineCooldown: const Duration(seconds: 12),
      staleTtl: const Duration(seconds: 90),
      clockOverride: Clock(() => now),
    );
    addTearDown(controller.dispose);

    controller.updateContext(
      projector: _buildProjector(),
      visibleByZoom: true,
      visibleLines: [line4],
    );
    await Future<void>.delayed(Duration.zero);
    expect(controller.evaluateAt(1.0), hasLength(1));

    // 전송 계층 실패로 네트워크 실패 플래그가 설정된다.
    now = now.add(const Duration(seconds: 15));
    await controller.refreshNow();
    expect(controller.hasNetworkFailure, isTrue);
    expect(controller.isLineNetworkFailure('seoul-4'), isTrue);

    // 비-RealtimeException 발생 시 네트워크 실패 플래그를 해제하되 유효 캐시는 유지한다.
    now = now.add(const Duration(seconds: 15));
    await controller.refreshNow();
    expect(controller.hasNetworkFailure, isFalse);
    expect(controller.isLineNetworkFailure('seoul-4'), isFalse);
    expect(controller.evaluateAt(1.0), hasLength(1));

    // TTL 초과 후 비-RealtimeException 발생 시 만료 캐시도 즉시 제거한다.
    now = now.add(const Duration(seconds: 70));
    await controller.refreshNow();
    expect(controller.hasNetworkFailure, isFalse);
    expect(controller.evaluateAt(1.0), isEmpty);
  });

  test(
    'PROVIDER_QUOTA_EXCEEDED 응답 시 quotaBackoff 동안 추가 호출·후속 배치를 멈추고 만료 캐시는 제거한다',
    () async {
      var now = DateTime.utc(2026, 12, 20, 9, 0, 0);
      final line2 = realtimeCoveredLineById('seoul-2')!;
      final line3 = realtimeCoveredLineById('line-41a8c75ec9d8')!;
      var quotaExceeded = false;
      final repo = _FakeTrainPositionRepository((query) async {
        if (quotaExceeded) {
          return const RealtimeTrainPositionSnapshot(
            status: RealtimeSnapshotStatus.unavailable,
            fallbackCode: 'PROVIDER_QUOTA_EXCEEDED',
            message: '실시간 열차 위치 조회가 잠시 제한되었습니다. 잠시 후 다시 시도해 주세요.',
          );
        }
        return RealtimeTrainPositionSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: now.toIso8601String(),
          trainPositions: [
            RealtimeTrainPosition(
              lineId: query.providerLineId ?? '1004',
              stationName: '상록수',
              trainNo: '4201',
              trainStatus: '1',
              direction: '1',
              destination: '한대앞',
              providerReceivedAt: now.toIso8601String(),
            ),
          ],
        );
      });

      final controller = RealtimeTrainController(
        repository: repo,
        pollInterval: const Duration(minutes: 5),
        lineCooldown: const Duration(seconds: 12),
        staleTtl: const Duration(seconds: 90),
        maxLinesPerCycle: 1,
        overflowBatchDelay: const Duration(milliseconds: 20),
        quotaBackoff: const Duration(seconds: 60),
        clockOverride: Clock(() => now),
      );
      addTearDown(controller.dispose);

      controller.updateContext(
        projector: _buildProjector(),
        visibleByZoom: true,
        visibleLines: [line4],
      );
      await Future<void>.delayed(Duration.zero);
      expect(repo.calls, hasLength(1));
      expect(controller.evaluateAt(1.0), hasLength(1));

      // 쿼터 초과 전환 후 3개 노선으로 확장해 조회 -> 첫 배치 1건이 PROVIDER_QUOTA_EXCEEDED를 받으면
      // 후속 오버플로 배치도 차단되고 backoff(60초) 동안 추가 호출이 발생하지 않는다.
      quotaExceeded = true;
      now = now.add(const Duration(seconds: 20));
      controller.updateContext(
        projector: _buildProjector(),
        visibleByZoom: true,
        visibleLines: [line4, line2, line3],
      );
      await controller.refreshNow();
      final callsAfterQuota = repo.calls.length;
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(repo.calls.length, callsAfterQuota);

      // 30초 경과(backoff 60초 미만): 추가 원천 호출 없이 차단 유지.
      now = now.add(const Duration(seconds: 30));
      await controller.refreshNow();
      expect(repo.calls.length, callsAfterQuota);

      // +50초(초기 관측 기준 100초 > staleTtl 90초, backoff 80초 >= 60초):
      // 백오프 종료 후 재조회 가능해지고 만료 캐시도 제거된다.
      quotaExceeded = false;
      now = now.add(const Duration(seconds: 50));
      await controller.refreshNow();
      expect(repo.calls.length, greaterThan(callsAfterQuota));
    },
  );
}
