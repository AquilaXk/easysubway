import 'dart:async';

import 'package:easysubway_mobile/features/realtime/realtime_repository.dart';
import 'package:easysubway_mobile/features/stations/application/station_detail_controller.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('StationDetailController는 실시간 폴링 틱으로 도착 정보를 주기적으로 갱신한다', () async {
    final searchRepo = _FakeSearchRepo();
    final realtimeRepo = _CountingRealtimeRepo();
    final controller = StationDetailController(
      repository: searchRepo,
      realtimeRepository: realtimeRepo,
      realtimePollingInterval: const Duration(milliseconds: 10),
    );
    addTearDown(controller.dispose);

    expect(controller.isRealtimePolling, isFalse);

    final polledToStale = Completer<void>();
    void onUpdate() {
      if (!polledToStale.isCompleted &&
          realtimeRepo.callCount >= 2 &&
          controller.state.realtimeSnapshot.status ==
              RealtimeSnapshotStatus.stale) {
        polledToStale.complete();
      }
    }

    controller.addListener(onUpdate);
    await controller.load('station-sangnoksu');
    expect(controller.state.status, StationDetailStatus.success);
    expect(controller.isRealtimePolling, isTrue);

    // 폴링 틱 후 상태 반영까지 결정적으로 대기(단순 delayed 30ms 경합 방지)
    await polledToStale.future.timeout(const Duration(seconds: 2));
    controller.removeListener(onUpdate);

    expect(realtimeRepo.callCount, greaterThanOrEqualTo(2));
    expect(
      controller.state.realtimeSnapshot.status,
      RealtimeSnapshotStatus.stale,
    );

    controller.stopRealtimePolling();
    expect(controller.isRealtimePolling, isFalse);
  });

  test('StationDetailController는 환승역 첫 호선이 미지원이어도 지원 노선 실시간을 조회한다', () async {
    // 신분당선(첫 호선) 미지원 응답이 2호선 도착 정보를 가리지 않아야 한다.
    final searchRepo = _TransferStationSearchRepo(const [
      StationSearchLine(
        id: 'shinbundang',
        name: '수도권 신분당',
        color: '#D4003B',
        stationCode: '4',
      ),
      StationSearchLine(
        id: 'seoul-2',
        name: '수도권 2호선',
        color: '#00A84D',
        stationCode: '23',
      ),
    ]);
    final realtimeRepo = _PerLineRealtimeRepo({
      'shinbundang': const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.unsupported,
        fallbackCode: 'MAPPING_MISSING',
        message: '이 역·노선은 실시간 도착 정보를 지원하지 않습니다. 시간표를 확인해 주세요.',
      ),
      'seoul-2': const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: '12:00:00',
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-2',
            stationName: '강남',
            destination: '성수',
            direction: '내선',
            trainNo: '2001',
            message: '2분 후',
            etaSeconds: 120,
          ),
        ],
      ),
    });
    final controller = StationDetailController(
      repository: searchRepo,
      realtimeRepository: realtimeRepo,
      enableRealtimePolling: false,
    );
    addTearDown(controller.dispose);

    await controller.load('station-gangnam');

    expect(
      controller.state.realtimeSnapshot.status,
      RealtimeSnapshotStatus.fresh,
    );
    expect(controller.state.realtimeSnapshot.arrivals.single.lineId, 'seoul-2');
    expect(
      realtimeRepo.queries.map((query) => query.lineId),
      containsAll(['shinbundang', 'seoul-2']),
    );
    expect(
      realtimeRepo.queries.every((query) => query.providerLineId == null),
      isTrue,
    );
  });

  test('StationDetailController는 환승역의 여러 호선 실시간 도착을 합친다', () async {
    final searchRepo = _TransferStationSearchRepo(const [
      StationSearchLine(
        id: 'seoul-2',
        name: '수도권 2호선',
        color: '#00A84D',
        stationCode: '226',
      ),
      StationSearchLine(
        id: 'seoul-4',
        name: '수도권 4호선',
        color: '#00A5DE',
        stationCode: '433',
      ),
    ]);
    final realtimeRepo = _PerLineRealtimeRepo({
      'seoul-2': const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: '12:00:00',
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-2',
            stationName: '사당',
            destination: '강남',
            direction: '내선',
            trainNo: '2002',
            message: '3분 후',
            etaSeconds: 180,
          ),
        ],
      ),
      'seoul-4': const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: '12:00:00',
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-4',
            stationName: '사당',
            destination: '오이도',
            direction: '하행',
            trainNo: '4002',
            message: '4분 후',
            etaSeconds: 240,
          ),
        ],
      ),
    });
    final controller = StationDetailController(
      repository: searchRepo,
      realtimeRepository: realtimeRepo,
      enableRealtimePolling: false,
    );
    addTearDown(controller.dispose);

    await controller.load('station-sadang');

    expect(
      controller.state.realtimeSnapshot.status,
      RealtimeSnapshotStatus.fresh,
    );
    expect(
      controller.state.realtimeSnapshot.arrivals.map(
        (arrival) => arrival.lineId,
      ),
      ['seoul-2', 'seoul-4'],
    );
  });

  test('StationDetailController는 일부 호선만 최신이면 오래된 호선 도착을 섞지 않는다', () async {
    final searchRepo = _TransferStationSearchRepo(const [
      StationSearchLine(
        id: 'seoul-2',
        name: '수도권 2호선',
        color: '#00A84D',
        stationCode: '226',
      ),
      StationSearchLine(
        id: 'seoul-4',
        name: '수도권 4호선',
        color: '#00A5DE',
        stationCode: '433',
      ),
    ]);
    final realtimeRepo = _PerLineRealtimeRepo({
      'seoul-2': const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: '12:00:00',
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-2',
            stationName: '사당',
            destination: '강남',
            direction: '내선',
            trainNo: '2002',
            message: '3분 후',
            etaSeconds: 180,
          ),
        ],
      ),
      'seoul-4': const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.stale,
        receivedAt: '12:00:05',
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-4',
            stationName: '사당',
            destination: '오이도',
            direction: '하행',
            trainNo: '4002',
            message: '4분 후',
            etaSeconds: 240,
          ),
        ],
      ),
    });
    final controller = StationDetailController(
      repository: searchRepo,
      realtimeRepository: realtimeRepo,
      enableRealtimePolling: false,
    );
    addTearDown(controller.dispose);

    await controller.load('station-sadang');

    final snapshot = controller.state.realtimeSnapshot;
    expect(snapshot.status, RealtimeSnapshotStatus.fresh);
    expect(snapshot.receivedAt, '12:00:00');
    expect(snapshot.arrivals.map((arrival) => arrival.lineId), ['seoul-2']);
  });

  test('StationDetailController는 한 호선 조회 예외가 다른 호선 실시간 도착을 막지 않는다', () async {
    final searchRepo = _TransferStationSearchRepo(const [
      StationSearchLine(
        id: 'seoul-2',
        name: '수도권 2호선',
        color: '#00A84D',
        stationCode: '226',
      ),
      StationSearchLine(
        id: 'seoul-4',
        name: '수도권 4호선',
        color: '#00A5DE',
        stationCode: '433',
      ),
    ]);
    final realtimeRepo = _PerLineRealtimeRepo(
      {
        'seoul-2': const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: '12:00:00',
          arrivals: [
            RealtimeArrival(
              lineId: 'seoul-2',
              stationName: '사당',
              destination: '강남',
              direction: '내선',
              trainNo: '2002',
              message: '3분 후',
              etaSeconds: 180,
            ),
          ],
        ),
      },
      errorByLineId: {'seoul-4': const RealtimeException('실시간 정보를 불러오지 못했어요.')},
    );
    final controller = StationDetailController(
      repository: searchRepo,
      realtimeRepository: realtimeRepo,
      enableRealtimePolling: false,
    );
    addTearDown(controller.dispose);

    await controller.load('station-sadang');

    final snapshot = controller.state.realtimeSnapshot;
    expect(snapshot.status, RealtimeSnapshotStatus.fresh);
    expect(snapshot.arrivals.single.lineId, 'seoul-2');
    expect(
      realtimeRepo.queries.map((query) => query.lineId),
      containsAll(['seoul-2', 'seoul-4']),
    );
  });

  test('실시간 실패 문구는 서버 응답 문구를 쓰고 내부 fallbackCode를 노출하지 않는다', () async {
    final searchRepo = _TransferStationSearchRepo(const [
      StationSearchLine(
        id: 'seoul-2',
        name: '수도권 2호선',
        color: '#00A84D',
        stationCode: '23',
      ),
    ]);
    const serverMessage =
        '실시간 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요. 역 정보와 경로 검색은 계속 이용할 수 있습니다.';
    final realtimeRepo = _PerLineRealtimeRepo({
      'seoul-2': RealtimeSnapshot.fromJson({
        'status': 'UNAVAILABLE',
        'fallbackCode': 'PROVIDER_ERROR',
        'message': serverMessage,
        'arrivals': <Object?>[],
      }),
    });
    final controller = StationDetailController(
      repository: searchRepo,
      realtimeRepository: realtimeRepo,
      enableRealtimePolling: false,
    );
    addTearDown(controller.dispose);

    await controller.load('station-gangnam');

    final snapshot = controller.state.realtimeSnapshot;
    expect(snapshot.status, RealtimeSnapshotStatus.unavailable);
    expect(snapshot.fallbackCode, 'PROVIDER_ERROR');
    expect(snapshot.message, serverMessage);
    expect(snapshot.message, isNot(contains('PROVIDER_ERROR')));
    expect(snapshot.message, isNot(contains('MAPPING_MISSING')));
  });

  test(
    'StationDetailController는 모든 호선이 실패하면 빈 코드와 메시지를 기본 오류 안내로 보정한다',
    () async {
      final searchRepo = _TransferStationSearchRepo(const [
        StationSearchLine(
          id: 'seoul-2',
          name: '수도권 2호선',
          color: '#00A84D',
          stationCode: '23',
        ),
      ]);
      final realtimeRepo = _PerLineRealtimeRepo({
        'seoul-2': const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.unavailable,
          fallbackCode: '',
          message: '   ',
        ),
      });
      final controller = StationDetailController(
        repository: searchRepo,
        realtimeRepository: realtimeRepo,
        enableRealtimePolling: false,
      );
      addTearDown(controller.dispose);

      await controller.load('station-gangnam');

      final snapshot = controller.state.realtimeSnapshot;
      expect(snapshot.status, RealtimeSnapshotStatus.unavailable);
      expect(snapshot.fallbackCode, 'PROVIDER_ERROR');
      expect(snapshot.message, const RealtimeSnapshot.unavailable().message);
    },
  );

  test(
    'StationDetailController는 모든 호선이 미지원이면 빈 메시지를 건너뛰고 지원 안내를 반환한다',
    () async {
      final searchRepo = _TransferStationSearchRepo(const [
        StationSearchLine(
          id: 'seoul-2',
          name: '수도권 2호선',
          color: '#00A84D',
          stationCode: '23',
        ),
        StationSearchLine(
          id: 'seoul-4',
          name: '수도권 4호선',
          color: '#00A5DE',
          stationCode: '433',
        ),
      ]);
      final realtimeRepo = _PerLineRealtimeRepo({
        'seoul-2': const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.unsupported,
          message: '   ',
        ),
        'seoul-4': const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.unsupported,
          message: '  이 노선은 실시간 도착 정보를 지원하지 않습니다.  ',
        ),
      });
      final controller = StationDetailController(
        repository: searchRepo,
        realtimeRepository: realtimeRepo,
        enableRealtimePolling: false,
      );
      addTearDown(controller.dispose);

      await controller.load('station-sadang');

      final snapshot = controller.state.realtimeSnapshot;
      expect(snapshot.status, RealtimeSnapshotStatus.unsupported);
      expect(snapshot.message, '이 노선은 실시간 도착 정보를 지원하지 않습니다.');
    },
  );

  test(
    'StationDetailController는 모든 호선이 빈 미지원 메시지를 주면 기본 지원 안내를 반환한다',
    () async {
      final searchRepo = _TransferStationSearchRepo(const [
        StationSearchLine(
          id: 'seoul-2',
          name: '수도권 2호선',
          color: '#00A84D',
          stationCode: '23',
        ),
      ]);
      final realtimeRepo = _PerLineRealtimeRepo({
        'seoul-2': const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.unsupported,
          message: '  ',
        ),
      });
      final controller = StationDetailController(
        repository: searchRepo,
        realtimeRepository: realtimeRepo,
        enableRealtimePolling: false,
      );
      addTearDown(controller.dispose);

      await controller.load('station-gangnam');

      final snapshot = controller.state.realtimeSnapshot;
      expect(snapshot.status, RealtimeSnapshotStatus.unsupported);
      expect(snapshot.message, '이 역·노선은 실시간 도착 정보를 지원하지 않습니다. 시간표를 확인해 주세요.');
    },
  );
}

class _FakeSearchRepo implements StationSearchRepository {
  @override
  Future<StationDetail> getStationDetail(String stationId) async {
    return const StationDetail(
      id: 'station-sangnoksu',
      nameKo: '상록수',
      nameEn: 'Sangnoksu',
      region: '수도권',
      dataQualityLevel: 'LEVEL_1',
      lastVerifiedAt: '2026-09-27',
      lines: [
        StationSearchLine(
          id: 'seoul-4',
          name: '수도권 4호선',
          color: '#00A5DE',
          stationCode: '450',
        ),
      ],
    );
  }

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) async => [];

  @override
  Future<List<StationFacilityInfo>> listStationFacilities(
    String stationId,
  ) async => [];

  @override
  Future<List<StationSearchResult>> searchStations(
    String query, {
    String? region,
  }) async => [];

  @override
  Future<List<StationSearchResult>> searchNearbyStations(
    CurrentLocation location, {
    int radiusMeters = 2000,
    int limit = 10,
  }) async => [];
}

class _CountingRealtimeRepo implements RealtimeRepository {
  int callCount = 0;

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async {
    callCount++;
    return RealtimeSnapshot(
      status: callCount >= 2
          ? RealtimeSnapshotStatus.stale
          : RealtimeSnapshotStatus.fresh,
      receivedAt: '12:00:00',
      arrivals: [
        RealtimeArrival(
          lineId: query.lineId,
          stationName: query.stationQueryName,
          destination: '오이도',
          direction: '하행',
          trainNo: '4501',
          message: '곧 도착',
          etaSeconds: 60,
        ),
      ],
    );
  }
}

class _TransferStationSearchRepo implements StationSearchRepository {
  _TransferStationSearchRepo(this.lines);

  final List<StationSearchLine> lines;

  @override
  Future<StationDetail> getStationDetail(String stationId) async {
    return StationDetail(
      id: stationId,
      nameKo: '강남',
      nameEn: 'Gangnam',
      region: '수도권',
      dataQualityLevel: 'LEVEL_1',
      lastVerifiedAt: '2026-09-27',
      lines: lines,
    );
  }

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) async => [];

  @override
  Future<List<StationFacilityInfo>> listStationFacilities(
    String stationId,
  ) async => [];

  @override
  Future<List<StationSearchResult>> searchStations(
    String query, {
    String? region,
  }) async => [];

  @override
  Future<List<StationSearchResult>> searchNearbyStations(
    CurrentLocation location, {
    int radiusMeters = 2000,
    int limit = 10,
  }) async => [];
}

class _PerLineRealtimeRepo implements RealtimeRepository {
  _PerLineRealtimeRepo(this.byLineId, {this.errorByLineId = const {}});

  final Map<String, RealtimeSnapshot> byLineId;
  final Map<String, Object> errorByLineId;
  final List<RealtimeStationQuery> queries = [];

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async {
    queries.add(query);
    final error = errorByLineId[query.lineId];
    if (error != null) {
      throw error;
    }
    return byLineId[query.lineId] ??
        const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.unsupported,
          fallbackCode: 'MAPPING_MISSING',
          message: '이 역·노선은 실시간 도착 정보를 지원하지 않습니다. 시간표를 확인해 주세요.',
        );
  }
}
