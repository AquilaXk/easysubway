import 'dart:async';

import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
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
        '실시간 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요. 역 정보와 경로 검색은 계속 제공합니다.';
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
    expect(snapshot.isNetworkFailure, isFalse);
    expect(controller.realtimeFailureCount, 0);
  });

  test('서버 EMPTY_PROVIDER_RESULT는 네트워크 실패로 세지 않고 안내 문구를 유지한다', () async {
    final searchRepo = _TransferStationSearchRepo(const [
      StationSearchLine(
        id: 'seoul-2',
        name: '수도권 2호선',
        color: '#00A84D',
        stationCode: '23',
      ),
    ]);
    const serverMessage = '지금 확인되는 실시간 도착 정보가 없습니다. 시간표를 확인해 주세요.';
    final realtimeRepo = _PerLineRealtimeRepo({
      'seoul-2': RealtimeSnapshot.fromJson({
        'status': 'UNAVAILABLE',
        'fallbackCode': 'EMPTY_PROVIDER_RESULT',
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
    expect(snapshot.fallbackCode, 'EMPTY_PROVIDER_RESULT');
    expect(snapshot.message, serverMessage);
    expect(snapshot.isNetworkFailure, isFalse);
    expect(controller.realtimeFailureCount, 0);
  });

  test('전송 예외만 네트워크 실패로 세고 스낵바용 상태를 남긴다', () async {
    final searchRepo = _TransferStationSearchRepo(const [
      StationSearchLine(
        id: 'seoul-2',
        name: '수도권 2호선',
        color: '#00A84D',
        stationCode: '23',
      ),
    ]);
    final realtimeRepo = _PerLineRealtimeRepo(
      const {},
      errorByLineId: {
        'seoul-2': const RealtimeException(
          '인터넷 연결을 확인하지 못했어요.',
          isNetworkFailure: true,
        ),
      },
    );
    final controller = StationDetailController(
      repository: searchRepo,
      realtimeRepository: realtimeRepo,
      enableRealtimePolling: false,
    );
    addTearDown(controller.dispose);

    await controller.load('station-gangnam');

    final snapshot = controller.state.realtimeSnapshot;
    expect(snapshot.status, RealtimeSnapshotStatus.unavailable);
    expect(snapshot.fallbackCode, 'NETWORK_ERROR');
    expect(snapshot.isNetworkFailure, isTrue);
    expect(controller.realtimeFailureCount, 1);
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

  test('StationDetailController는 노선도 저장소에서 호선별 이전·다음 역 문맥을 보완한다', () async {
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
    final mapRepo = _FakeNetworkMapRepository(data: _sadangNetworkMapData());
    final controller = StationDetailController(
      repository: searchRepo,
      networkMapRepository: mapRepo,
      enableRealtimePolling: false,
    );
    addTearDown(controller.dispose);

    await controller.load('station-sadang');

    expect(mapRepo.requestedRegions, ['수도권']);
    final contexts = controller.state.realtimeDirectionContexts;
    expect(contexts['seoul-2']?.previousStation, '방배');
    expect(contexts['seoul-2']?.previousStationId, 'station-bangbae');
    expect(contexts['seoul-2']?.nextStation, '낙성대');
    expect(contexts['seoul-2']?.nextStationId, 'station-nakseongdae');
    expect(contexts['seoul-4']?.previousStation, '총신대입구(이수)');
    expect(contexts['seoul-4']?.previousStationId, 'station-chongsin');
    expect(contexts['seoul-4']?.nextStation, '남태령');
    expect(contexts['seoul-4']?.nextStationId, 'station-namtaeryeong');
  });

  test('재시도 중 실시간 상태가 로딩으로 바뀌고 중복 재시도 요청은 무시한다', () async {
    final searchRepo = _TransferStationSearchRepo(const [
      StationSearchLine(
        id: 'seoul-2',
        name: '수도권 2호선',
        color: '#00A84D',
        stationCode: '226',
      ),
    ]);
    final realtimeRepo = _SequencedRealtimeRepo();
    final controller = StationDetailController(
      repository: searchRepo,
      realtimeRepository: realtimeRepo,
      enableRealtimePolling: false,
    );
    addTearDown(controller.dispose);

    await controller.load('station-sadang');
    expect(
      controller.state.realtimeSnapshot.status,
      RealtimeSnapshotStatus.unavailable,
    );
    expect(controller.state.realtimeLineSnapshots, isNotEmpty);

    final firstRetry = controller.retryRealtime();
    final secondRetry = controller.retryRealtime();
    expect(
      controller.state.realtimeSnapshot.status,
      RealtimeSnapshotStatus.loading,
    );
    expect(controller.state.realtimeLineSnapshots, isEmpty);
    expect(realtimeRepo.callCount, 2);

    realtimeRepo.pending.complete(
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-2',
            stationName: '사당',
            destination: '성수',
            direction: '외선',
            trainNo: '2001',
            message: '2분 후',
            etaSeconds: 120,
          ),
        ],
      ),
    );
    await Future.wait([firstRetry, secondRetry]);
    expect(
      controller.state.realtimeSnapshot.status,
      RealtimeSnapshotStatus.fresh,
    );
    expect(realtimeRepo.callCount, 2);
  });

  test('실시간 새로고침이 실패하면 기존 도착 데이터를 유지하고 실패 횟수를 올린다', () async {
    final searchRepo = _TransferStationSearchRepo(const [
      StationSearchLine(
        id: 'seoul-2',
        name: '수도권 2호선',
        color: '#00A84D',
        stationCode: '226',
      ),
    ]);
    final realtimeRepo = _SequenceOutcomeRealtimeRepo([
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: '12:00:00',
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-2',
            stationName: '사당',
            destination: '성수',
            direction: '외선',
            trainNo: '2001',
            message: '2분 후',
            etaSeconds: 120,
          ),
        ],
      ),
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.unavailable,
        fallbackCode: 'NETWORK_ERROR',
        message: '인터넷 연결을 확인하지 못했어요.',
        isNetworkFailure: true,
      ),
    ]);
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
    expect(controller.realtimeFailureCount, 0);

    await controller.retryRealtime();

    expect(
      controller.state.realtimeSnapshot.status,
      RealtimeSnapshotStatus.stale,
    );
    expect(controller.state.realtimeSnapshot.arrivals, hasLength(1));
    expect(
      controller.state.realtimeLineSnapshots['seoul-2']?.status,
      RealtimeSnapshotStatus.stale,
    );
    expect(
      controller.state.realtimeLineSnapshots['seoul-2']?.arrivals,
      hasLength(1),
    );
    expect(controller.realtimeFailureCount, 1);
  });

  test('StationDetailController는 노선도 문맥 조회가 실패해도 역 상세를 연다', () async {
    final searchRepo = _TransferStationSearchRepo(const [
      StationSearchLine(
        id: 'seoul-2',
        name: '수도권 2호선',
        color: '#00A84D',
        stationCode: '226',
      ),
    ]);
    final controller = StationDetailController(
      repository: searchRepo,
      networkMapRepository: _FailingNetworkMapRepository(),
      enableRealtimePolling: false,
    );
    addTearDown(controller.dispose);

    await controller.load('station-sadang');

    expect(controller.state.status, StationDetailStatus.success);
    expect(controller.state.realtimeDirectionContexts, isEmpty);
  });

  test('이전 역의 진행 중 폴링이 끝나도 새 역의 진행 중 폴링 가드를 해제하지 않는다', () async {
    final pollCompleters = <Completer<RealtimeSnapshot>>[];
    final repo = _ControllableRealtimeRepo((query) {
      if (pollCompleters.isEmpty) {
        // 초기 로드 1회는 즉시 성공
        pollCompleters.add(Completer<RealtimeSnapshot>());
        return Future.value(const RealtimeSnapshot.unavailable());
      }
      final completer = Completer<RealtimeSnapshot>();
      pollCompleters.add(completer);
      return completer.future;
    });
    final controller = StationDetailController(
      repository: _TransferStationSearchRepo(const [
        StationSearchLine(
          id: 'seoul-2',
          name: '수도권 2호선',
          color: '#00A84D',
          stationCode: '222',
        ),
      ]),
      realtimeRepository: repo,
      realtimePollingInterval: const Duration(milliseconds: 20),
    );
    addTearDown(controller.dispose);

    await controller.load('station-a');
    // station-a의 첫 주기 폴링이 시작될 때까지 대기
    await Future<void>.delayed(const Duration(milliseconds: 30));
    expect(pollCompleters.length, 2);
    final stationAPoll = pollCompleters[1];

    // station-b로 전환 (초기 로드는 pendingCompleter[2] 사용, 즉시 완료시킨다)
    final loadB = controller.load('station-b');
    await Future<void>.delayed(Duration.zero);
    expect(pollCompleters.length, 3);
    pollCompleters[2].complete(const RealtimeSnapshot.unavailable());
    await loadB;

    // station-b의 첫 주기 폴링 시작
    await Future<void>.delayed(const Duration(milliseconds: 30));
    expect(pollCompleters.length, 4);
    final callsAfterStationBPollStart = repo.callCount;

    // 이제 오래된 station-a 폴링이 완료되더라도 station-b의 in-flight 가드는 유지돼야 한다.
    stationAPoll.complete(const RealtimeSnapshot.unavailable());
    await Future<void>.delayed(const Duration(milliseconds: 30));
    expect(repo.callCount, callsAfterStationBPollStart);

    // station-b 폴링 완료 후 정리
    pollCompleters[3].complete(const RealtimeSnapshot.unavailable());
    controller.stopRealtimePolling();
  });

  test('retryRealtime 도중 다른 역 load가 실패하면 이전 retry가 폴링을 재시작하지 않는다', () async {
    final retryCompleter = Completer<RealtimeSnapshot>();
    var firstLoadDone = false;
    final stationRepo = _SwitchableStationRepo();
    final realtimeRepo = _ControllableRealtimeRepo((query) {
      if (!firstLoadDone) {
        firstLoadDone = true;
        return Future.value(const RealtimeSnapshot.unavailable());
      }
      return retryCompleter.future;
    });
    final controller = StationDetailController(
      repository: stationRepo,
      realtimeRepository: realtimeRepo,
      realtimePollingInterval: const Duration(milliseconds: 50),
    );
    addTearDown(controller.dispose);

    await controller.load('station-a');
    expect(controller.isRealtimePolling, isTrue);

    final retryFuture = controller.retryRealtime();
    await Future<void>.delayed(Duration.zero);

    stationRepo.failNext = true;
    await controller.load('station-b');
    expect(controller.state.status, StationDetailStatus.failure);
    expect(controller.isRealtimePolling, isFalse);

    retryCompleter.complete(const RealtimeSnapshot.unavailable());
    await retryFuture;
    expect(controller.isRealtimePolling, isFalse);
  });

  test('4개 호선 환승역 15초 폴링은 현재 선택된 호선 1개만 조회하고 호선 전환 시 캐시·즉시 조회를 적용한다', () async {
    var currentTime = DateTime.utc(2026, 7, 10, 10, 0, 0);
    final searchRepo = _TransferStationSearchRepo(const [
      StationSearchLine(
        id: 'seoul-1',
        name: '수도권 1호선',
        color: '#0052A4',
        stationCode: '133',
      ),
      StationSearchLine(
        id: 'seoul-4',
        name: '수도권 4호선',
        color: '#00A5DE',
        stationCode: '426',
      ),
      StationSearchLine(
        id: 'arex',
        name: '공항철도',
        color: '#0090D2',
        stationCode: 'A01',
      ),
      StationSearchLine(
        id: 'gyeongui-jungang',
        name: '경의중앙선',
        color: '#77C4A3',
        stationCode: 'P313',
      ),
    ]);
    final polledLineIds = <String>[];
    var responseVersion = 0;
    final realtimeRepo = _ControllableRealtimeRepo((query) async {
      polledLineIds.add(query.lineId);
      responseVersion++;
      return RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: '10:00:0$responseVersion',
        arrivals: [
          RealtimeArrival(
            lineId: query.lineId,
            stationName: '서울역',
            destination: '목적지',
            direction: '상행',
            trainNo: 'T$responseVersion',
            message: '2분 후',
            etaSeconds: 120,
          ),
        ],
      );
    });
    final controller = StationDetailController(
      repository: searchRepo,
      realtimeRepository: realtimeRepo,
      realtimePollingInterval: const Duration(milliseconds: 15),
      now: () => currentTime,
    );
    addTearDown(controller.dispose);

    // 초기 로드 전 selectLine 호출은 안전하게 상태만 기록한다.
    await controller.selectLine('seoul-4');
    expect(controller.selectedLineId, 'seoul-4');

    await controller.load('station-seoul');
    expect(controller.selectedLineId, isNull);
    expect(polledLineIds, ['seoul-1', 'seoul-4', 'arex', 'gyeongui-jungang']);
    polledLineIds.clear();

    // 첫 주기 폴링은 기본 선택(첫 번째 호선 seoul-1) 1개만 요청한다(4→1, 75% 절감).
    final firstPollDone = Completer<void>();
    void watchFirstPoll() {
      if (!firstPollDone.isCompleted && polledLineIds.isNotEmpty) {
        firstPollDone.complete();
      }
    }

    controller.addListener(watchFirstPoll);
    await firstPollDone.future.timeout(const Duration(seconds: 2));
    controller.removeListener(watchFirstPoll);
    controller.stopRealtimePolling();
    expect(polledLineIds, ['seoul-1']);

    // 폴링 주기 이내 호선 전환은 캐시를 사용해 추가 네트워크 호출을 하지 않는다.
    polledLineIds.clear();
    await controller.selectLine('seoul-4');
    expect(controller.selectedLineId, 'seoul-4');
    expect(polledLineIds, isEmpty);

    // 동일 호선 재선택과 미존재 호선 선택은 네트워크 호출을 하지 않는다.
    await controller.selectLine('seoul-4');
    await controller.selectLine('unknown-line');
    expect(polledLineIds, isEmpty);

    // 캐시가 만료된 뒤 다른 호선으로 전환하면 해당 호선 1개만 즉시 조회한다.
    currentTime = currentTime.add(const Duration(seconds: 20));
    await controller.selectLine('arex');
    expect(polledLineIds, ['arex']);
    expect(
      controller.state.realtimeLineSnapshots['arex']?.arrivals,
      hasLength(1),
    );

    // 선택 호선(arex) 기준으로 다음 폴링 틱은 arex만 조회한다.
    polledLineIds.clear();
    final arexPollDone = Completer<void>();
    void watchArexPoll() {
      if (!arexPollDone.isCompleted && polledLineIds.isNotEmpty) {
        arexPollDone.complete();
      }
    }

    controller.addListener(watchArexPoll);
    controller.startRealtimePolling(interval: const Duration(milliseconds: 10));
    await arexPollDone.future.timeout(const Duration(seconds: 2));
    controller.removeListener(watchArexPoll);
    controller.stopRealtimePolling();
    expect(polledLineIds, ['arex']);
  });

  test(
    'selectLine 진행 중 새 역 load가 일어나면 이전 호선 응답을 버리고 빈 호선 역 폴링도 안전하게 건너뛴다',
    () async {
      var currentTime = DateTime.utc(2026, 7, 10, 10, 0, 0);
      final staleLineCompleter = Completer<RealtimeSnapshot>();
      var initialLoadDone = false;
      final realtimeRepo = _ControllableRealtimeRepo((query) {
        if (!initialLoadDone) {
          return Future.value(const RealtimeSnapshot.unavailable());
        }
        if (query.stationId == 'station-sadang' && query.lineId == 'seoul-4') {
          return staleLineCompleter.future;
        }
        return Future.value(const RealtimeSnapshot.unavailable());
      });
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
      final controller = StationDetailController(
        repository: searchRepo,
        realtimeRepository: realtimeRepo,
        enableRealtimePolling: false,
        realtimePollingInterval: const Duration(seconds: 15),
        now: () => currentTime,
      );
      addTearDown(controller.dispose);

      await controller.load('station-sadang');
      initialLoadDone = true;
      currentTime = currentTime.add(const Duration(seconds: 20));
      final staleSelect = controller.selectLine('seoul-4');
      await Future<void>.delayed(Duration.zero);

      // 다른 역 로드 후 이전 selectLine 응답이 도착해도 덮어쓰지 않는다.
      await controller.load('station-other');
      staleLineCompleter.complete(
        const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: '10:01:00',
          arrivals: [
            RealtimeArrival(
              lineId: 'seoul-4',
              stationName: '사당',
              destination: '오이도',
              direction: '하행',
              trainNo: '4002',
              message: '2분 후',
              etaSeconds: 120,
            ),
          ],
        ),
      );
      await staleSelect;
      expect(
        controller.state.realtimeSnapshot.status,
        RealtimeSnapshotStatus.unavailable,
      );

      // 노선이 비어 있는 역에서 폴링 틱이 돌아도 예외 없이 종료한다.
      final emptyLinesController = StationDetailController(
        repository: _TransferStationSearchRepo(const []),
        realtimeRepository: realtimeRepo,
        realtimePollingInterval: const Duration(milliseconds: 10),
      );
      addTearDown(emptyLinesController.dispose);
      await emptyLinesController.load('station-empty');
      await Future<void>.delayed(const Duration(milliseconds: 25));
      emptyLinesController.stopRealtimePolling();
      expect(
        emptyLinesController.state.realtimeSnapshot.status,
        RealtimeSnapshotStatus.unsupported,
      );
    },
  );

  test(
    'StationDetailController.selectLine은 새로 선택한 호선 실시간 도착 행선지의 다국어 역명도 해석한다',
    () async {
      final searchRepo = _LocalizedTransferSearchRepo(
        lines: const [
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
        ],
        recordsByKo: const {
          '성수': StationNameRecord(
            nameKo: '성수',
            nameEn: 'Seongsu',
            nameJa: 'ソンス',
            nameZhHans: '圣水',
          ),
          '당고개': StationNameRecord(
            nameKo: '당고개',
            nameEn: 'Danggogae',
            nameJa: 'タンゴゲ',
            nameZhHans: '堂岭',
          ),
        },
      );
      var line4Calls = 0;
      var currentTime = DateTime.utc(2026, 12, 29, 12, 0);
      final realtimeRepo = _ControllableRealtimeRepo((query) async {
        if (query.lineId == 'seoul-2') {
          return const RealtimeSnapshot(
            status: RealtimeSnapshotStatus.fresh,
            receivedAt: '12:00:00',
            arrivals: [
              RealtimeArrival(
                lineId: 'seoul-2',
                stationName: '사당',
                destination: '성수',
                direction: '내선',
                trainNo: '2001',
                message: '2분 후',
                etaSeconds: 120,
              ),
            ],
          );
        }
        line4Calls++;
        if (line4Calls == 1) {
          return const RealtimeSnapshot.unavailable();
        }
        return const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: '12:01:00',
          arrivals: [
            RealtimeArrival(
              lineId: 'seoul-4',
              stationName: '사당',
              destination: '당고개',
              direction: '상행',
              trainNo: '4001',
              message: '4분 후',
              etaSeconds: 240,
            ),
          ],
        );
      });
      final controller = StationDetailController(
        repository: searchRepo,
        realtimeRepository: realtimeRepo,
        enableRealtimePolling: false,
        now: () => currentTime,
      );
      addTearDown(controller.dispose);

      await controller.load('station-sadang', initialLineId: 'seoul-2');
      expect(
        controller.state.realtimeStationNamesByKo['성수']?.nameEn,
        'Seongsu',
      );
      expect(
        controller.state.realtimeStationNamesByKo.containsKey('당고개'),
        isFalse,
      );

      // 캐시 TTL 이후 4호선을 선택하면 단일 호선 재조회 경로가 새 행선지 다국어 역명을 해석한다.
      currentTime = currentTime.add(const Duration(seconds: 30));
      await controller.selectLine('seoul-4');
      expect(controller.selectedLineId, 'seoul-4');
      expect(
        controller.state.realtimeStationNamesByKo['당고개']?.nameEn,
        'Danggogae',
      );
      expect(controller.state.realtimeStationNamesByKo['당고개']?.nameJa, 'タンゴゲ');
      expect(
        controller.state.realtimeStationNamesByKo['당고개']?.nameZhHans,
        '堂岭',
      );
    },
  );

  test(
    'PROVIDER_QUOTA_EXCEEDED 응답 시 백그라운드 폴링은 quota backoff 동안 중단하고 수동 재시도는 허용한다',
    () async {
      var currentTime = DateTime.utc(2026, 12, 20, 9, 0, 0);
      final realtimeRepo = _ControllableRealtimeRepo((_) async {
        return const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.unavailable,
          fallbackCode: 'PROVIDER_QUOTA_EXCEEDED',
          message: '실시간 정보 조회가 잠시 제한되었습니다. 잠시 후 다시 시도해 주세요.',
        );
      });
      final controller = StationDetailController(
        repository: _FakeSearchRepo(),
        realtimeRepository: realtimeRepo,
        enableRealtimePolling: true,
        realtimePollingInterval: const Duration(milliseconds: 20),
        realtimeQuotaBackoff: const Duration(seconds: 60),
        now: () => currentTime,
      );
      addTearDown(controller.dispose);

      await controller.load('station-sangnoksu');
      expect(realtimeRepo.callCount, 1);

      // 백오프(60초) 이내에 여러 폴링 주기가 지나도 자동 백그라운드 재호출을 보내지 않는다.
      await Future<void>.delayed(const Duration(milliseconds: 70));
      expect(realtimeRepo.callCount, 1);

      // 수동 재시도는 백오프를 무시하고 즉시 호출한다.
      await controller.retryRealtime();
      expect(realtimeRepo.callCount, 2);

      // 백오프 경과 후에는 백그라운드 폴링이 재개된다.
      currentTime = currentTime.add(const Duration(seconds: 61));
      await Future<void>.delayed(const Duration(milliseconds: 45));
      expect(realtimeRepo.callCount, greaterThan(2));
    },
  );
}

class _ControllableRealtimeRepo implements RealtimeRepository {
  _ControllableRealtimeRepo(this._handler);

  final Future<RealtimeSnapshot> Function(RealtimeStationQuery query) _handler;
  int callCount = 0;

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) {
    callCount++;
    return _handler(query);
  }
}

class _SwitchableStationRepo extends _FakeSearchRepo {
  bool failNext = false;

  @override
  Future<StationDetail> getStationDetail(String stationId) async {
    if (failNext) {
      throw const StationSearchException('load failed');
    }
    return super.getStationDetail(stationId);
  }
}

NetworkMapData _sadangNetworkMapData() {
  NetworkMapStation station({
    required String id,
    required String nameKo,
    required String lineId,
    required int sequence,
  }) {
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
      station(
        id: 'station-nakseongdae',
        nameKo: '낙성대',
        lineId: 'seoul-2',
        sequence: 18,
      ),
      station(
        id: 'station-sadang',
        nameKo: '사당',
        lineId: 'seoul-2',
        sequence: 19,
      ),
      station(
        id: 'station-bangbae',
        nameKo: '방배',
        lineId: 'seoul-2',
        sequence: 20,
      ),
      station(
        id: 'station-sadang',
        nameKo: '사당',
        lineId: 'seoul-4',
        sequence: 28,
      ),
      station(
        id: 'station-chongsin',
        nameKo: '총신대입구(이수)',
        lineId: 'seoul-4',
        sequence: 27,
      ),
      station(
        id: 'station-namtaeryeong',
        nameKo: '남태령',
        lineId: 'seoul-4',
        sequence: 29,
      ),
    ],
    edges: const [
      NetworkMapEdge(
        id: 'edge-2-prev',
        lineId: 'seoul-2',
        fromStationId: 'station-bangbae',
        toStationId: 'station-sadang',
        accessibilityStatus: 'AVAILABLE',
        reliabilityScore: 100,
      ),
      NetworkMapEdge(
        id: 'edge-2-next',
        lineId: 'seoul-2',
        fromStationId: 'station-sadang',
        toStationId: 'station-nakseongdae',
        accessibilityStatus: 'AVAILABLE',
        reliabilityScore: 100,
      ),
      NetworkMapEdge(
        id: 'edge-4-prev',
        lineId: 'seoul-4',
        fromStationId: 'station-namtaeryeong',
        toStationId: 'station-sadang',
        accessibilityStatus: 'AVAILABLE',
        reliabilityScore: 100,
      ),
      NetworkMapEdge(
        id: 'edge-4-next',
        lineId: 'seoul-4',
        fromStationId: 'station-sadang',
        toStationId: 'station-chongsin',
        accessibilityStatus: 'AVAILABLE',
        reliabilityScore: 100,
      ),
    ],
    positionSources: const [],
  );
}

class _SequenceOutcomeRealtimeRepo implements RealtimeRepository {
  _SequenceOutcomeRealtimeRepo(this.snapshots);

  final List<RealtimeSnapshot> snapshots;
  int callCount = 0;

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async {
    final index = callCount < snapshots.length
        ? callCount
        : snapshots.length - 1;
    callCount++;
    return snapshots[index];
  }
}

class _SequencedRealtimeRepo implements RealtimeRepository {
  int callCount = 0;
  final pending = Completer<RealtimeSnapshot>();

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) {
    callCount++;
    if (callCount == 1) {
      return Future.value(const RealtimeSnapshot.unavailable());
    }
    return pending.future;
  }
}

class _FakeNetworkMapRepository implements NetworkMapRepository {
  _FakeNetworkMapRepository({required this.data});

  final NetworkMapData data;
  final requestedRegions = <String?>[];

  @override
  Future<NetworkMapData> getNetworkMap({String? region, String? lineId}) async {
    requestedRegions.add(region);
    return data;
  }
}

class _FailingNetworkMapRepository implements NetworkMapRepository {
  @override
  Future<NetworkMapData> getNetworkMap({String? region, String? lineId}) async {
    throw StateError('network map unavailable');
  }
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

class _LocalizedTransferSearchRepo extends _TransferStationSearchRepo
    implements StationLocalizedNameByKoreanRepository {
  _LocalizedTransferSearchRepo({
    required List<StationSearchLine> lines,
    required this.recordsByKo,
  }) : super(lines);

  final Map<String, StationNameRecord> recordsByKo;

  @override
  Future<Map<String, StationNameRecord>> findStationNameRecordsByKoreanNames(
    Iterable<String> koreanNames, {
    String? preferredRegion,
  }) async {
    return {
      for (final name in koreanNames)
        if (recordsByKo.containsKey(name)) name: recordsByKo[name]!,
    };
  }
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
