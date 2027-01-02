import 'dart:async';

import 'package:easysubway_mobile/features/journey/application/journey_search_controller.dart';
import 'package:easysubway_mobile/features/journey/domain/journey_repository.dart';
import 'package:easysubway_mobile/features/journey/domain/journey_line_options.dart';
import 'package:easysubway_mobile/generated/journey_v3/journey_v3_contract.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../../support/journey_result_fixture.dart';

void main() {
  test('검색은 V3 세션 한 번과 search 한 번만 실행하고 IDLE에서 SEARCHING으로 전이한다', () async {
    final repository = _Repository();
    final attestor = _Attestor();
    final controller = JourneySearchController(
      repository: repository,
      attestor: attestor,
      now: () => DateTime.utc(2026, 8, 12),
      requestIdGenerator: () => '01J9VV0K000000000000000000',
    );
    final command = const JourneySearchCommand(
      originStationId: 'origin',
      destinationStationId: 'destination',
      departure: JourneyDepartureNow(),
      timePolicy: TimePolicy.timetableRequired,
      walkingPace: WalkingPace.standard,
      mobilityProfile: MobilityProfile.standard,
      constraintMode: ConstraintMode.none,
      maxTransfers: 1,
      alternativeCount: 1,
    );

    final future = controller.search(command);

    expect(controller.state.status, JourneySearchStatus.searching);
    await future;

    expect(repository.sessionRequests, 1);
    expect(repository.searchRequests, 1);
    expect(attestor.hashes, hasLength(1));
    expect(attestor.hashes.single, matches(RegExp(r'^[A-Za-z0-9_-]{43}$')));
    expect(controller.state.status, JourneySearchStatus.failure);
    expect(controller.state.failure, JourneySearchFailure.unavailable);
  });

  test('retry는 완료된 마지막 command만 새 ULID로 한 번 재시도하고 유효 session을 재사용한다', () async {
    final repository = _Repository();
    final ids = <String>[
      '01J9VV0K000000000000000000',
      '01J9VV0K000000000000000001',
    ].iterator;
    final controller = JourneySearchController(
      repository: repository,
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
      requestIdGenerator: () {
        ids.moveNext();
        return ids.current;
      },
    );
    final command = const JourneySearchCommand(
      originStationId: 'origin',
      destinationStationId: 'destination',
      departure: JourneyDepartureNow(),
      timePolicy: TimePolicy.timetableRequired,
      walkingPace: WalkingPace.slow,
      mobilityProfile: MobilityProfile.standard,
      constraintMode: ConstraintMode.none,
      maxTransfers: 1,
      alternativeCount: 1,
    );

    await controller.search(command);
    await controller.retry();

    expect(repository.sessionRequests, 1);
    expect(repository.requestIds, <String>[
      '01J9VV0K000000000000000000',
      '01J9VV0K000000000000000001',
    ]);
    expect(repository.walkingPaces, <WalkingPace>[
      WalkingPace.slow,
      WalkingPace.slow,
    ]);
  });

  test('동일 command는 값 동등성과 hash를 보존한다', () {
    final equal = _command();

    expect(equal, _command());
    expect(equal.hashCode, _command().hashCode);
    expect(
      equal,
      isNot(
        const JourneySearchCommand(
          originStationId: 'origin',
          destinationStationId: 'destination',
          departure: JourneyDepartureNow(),
          timePolicy: TimePolicy.timetableRequired,
          walkingPace: WalkingPace.fast,
          mobilityProfile: MobilityProfile.standard,
          constraintMode: ConstraintMode.none,
          maxTransfers: 1,
          alternativeCount: 1,
        ),
      ),
    );
    expect(
      equal,
      isNot(
        const JourneySearchCommand(
          originStationId: 'other',
          destinationStationId: 'destination',
          departure: JourneyDepartureNow(),
          timePolicy: TimePolicy.timetableRequired,
          walkingPace: WalkingPace.standard,
          mobilityProfile: MobilityProfile.standard,
          constraintMode: ConstraintMode.none,
          maxTransfers: 1,
          alternativeCount: 1,
        ),
      ),
    );
  });

  test(
    'SEARCHING listener reset은 session·search·cache side effect 없이 현재 task를 폐기한다',
    () async {
      final repository = _Repository();
      final controller = JourneySearchController(
        repository: repository,
        attestor: _Attestor(),
        now: () => DateTime.utc(2026, 8, 12),
      );
      controller.addListener(() {
        if (controller.state.status == JourneySearchStatus.searching) {
          controller.reset();
        }
      });

      await controller.search(_command());

      expect(repository.sessionRequests, 0);
      expect(repository.searchRequests, 0);
      expect(controller.state.status, JourneySearchStatus.idle);
    },
  );

  test(
    'SEARCHING listener의 supersede는 inner task를 current in-flight로 보존한다',
    () async {
      final repository = _Repository();
      final controller = JourneySearchController(
        repository: repository,
        attestor: _Attestor(),
        now: () => DateTime.utc(2026, 8, 12),
      );
      final replacement = const JourneySearchCommand(
        originStationId: 'replacement',
        destinationStationId: 'destination',
        departure: JourneyDepartureNow(),
        timePolicy: TimePolicy.timetableRequired,
        walkingPace: WalkingPace.standard,
        mobilityProfile: MobilityProfile.standard,
        constraintMode: ConstraintMode.none,
        maxTransfers: 1,
        alternativeCount: 1,
      );
      Future<void>? replacementTask;
      var replaced = false;
      controller.addListener(() {
        if (!replaced &&
            controller.state.status == JourneySearchStatus.searching) {
          replaced = true;
          replacementTask = controller.search(replacement);
        }
      });

      await controller.search(_command());
      await replacementTask;

      expect(repository.searchRequests, 1);
      expect(repository.originIds, <String>['replacement']);
    },
  );

  test('401은 cache를 무효화하지만 자동 재시도 없이 다음 명시 search만 새 session을 발급한다', () async {
    final repository = _Repository()
      ..searchFailures.add(
        JourneyRejectedFailure(
          JourneyOperation.searchJourneys,
          statusCode: 401,
          error: JourneyV3Error(
            contractVersion: JourneyErrorContractVersion.journeyErrorV1,
            requestId: '01J9VV0K000000000000000000',
            code: JourneyErrorCode.routeSessionRequired,
            retryable: false,
            occurredAt: DateTime.utc(2026, 8, 12),
          ),
          disposition: JourneyErrorDispositions.lookup(
            JourneyOperation.searchJourneys,
            401,
            JourneyErrorCode.routeSessionRequired,
          ),
        ),
      );
    final controller = JourneySearchController(
      repository: repository,
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
      requestIdGenerator: () => '01J9VV0K000000000000000000',
    );

    await controller.search(_command());
    expect(repository.sessionRequests, 1);
    expect(repository.searchRequests, 1);
    await controller.search(_command());

    expect(repository.sessionRequests, 2);
    expect(repository.searchRequests, 2);
  });

  test('stale 401은 newer session cache를 무효화하지 않는다', () async {
    final repository = _Repository()..pendingSearch = true;
    final controller = JourneySearchController(
      repository: repository,
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
    );
    final newer = const JourneySearchCommand(
      originStationId: 'newer',
      destinationStationId: 'destination',
      departure: JourneyDepartureNow(),
      timePolicy: TimePolicy.timetableRequired,
      walkingPace: WalkingPace.standard,
      mobilityProfile: MobilityProfile.standard,
      constraintMode: ConstraintMode.none,
      maxTransfers: 1,
      alternativeCount: 1,
    );

    final old = controller.search(_command());
    await Future<void>.delayed(Duration.zero);
    repository.pendingSearch = false;
    await controller.search(newer);
    repository.completePendingSearchError(_sessionRequired401());
    await old;
    await controller.search(newer);

    expect(repository.sessionRequests, 1);
    expect(repository.searchRequests, 3);
  });

  test(
    'session issuance transport failure는 cache를 남기지 않고 다음 명시 search에서 다시 발급한다',
    () async {
      final repository = _Repository()
        ..sessionFailures.add(
          const JourneyTransportFailure(
            JourneyOperation.issueJourneySession,
            'private provider failure',
          ),
        );
      final controller = JourneySearchController(
        repository: repository,
        attestor: _Attestor(),
        now: () => DateTime.utc(2026, 8, 12),
        requestIdGenerator: () => '01J9VV0K000000000000000000',
      );

      await controller.search(_command());
      expect(controller.state.failure, JourneySearchFailure.sessionUnavailable);
      expect(repository.sessionRequests, 1);
      await controller.search(_command());

      expect(repository.sessionRequests, 2);
      expect(repository.searchRequests, 1);
    },
  );

  test('command 없음·in-flight·dispose 상태의 retry는 fail-closed no-op이다', () async {
    final repository = _Repository()..pendingSession = true;
    final controller = JourneySearchController(
      repository: repository,
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
    );

    await controller.retry();
    final pending = controller.search(_command());
    await Future<void>.delayed(Duration.zero);
    await controller.retry();
    expect(repository.sessionRequests, 1);
    controller.dispose();
    await controller.retry();
    repository.completeSession();
    await pending;
    expect(repository.searchRequests, 0);
  });

  test(
    'protocol·rejected·unknown 오류는 raw detail 없이 안전한 enum으로만 노출한다',
    () async {
      final cases = <(Object, JourneySearchFailure)>[
        (
          const JourneyProtocolFailure(
            JourneyOperation.searchJourneys,
            cause: 'private protocol body',
          ),
          JourneySearchFailure.protocol,
        ),
        (
          JourneyRejectedFailure(
            JourneyOperation.searchJourneys,
            statusCode: 422,
            error: JourneyV3Error(
              contractVersion: JourneyErrorContractVersion.journeyErrorV1,
              requestId: '01J9VV0K000000000000000000',
              code: JourneyErrorCode.routeNotFound,
              retryable: false,
              occurredAt: DateTime.utc(2026, 8, 12),
            ),
            disposition: JourneyErrorDispositions.lookup(
              JourneyOperation.searchJourneys,
              422,
              JourneyErrorCode.routeNotFound,
            ),
          ),
          JourneySearchFailure.requestRejected,
        ),
        (
          StateError('raw token should never surface'),
          JourneySearchFailure.sessionUnavailable,
        ),
      ];
      for (final (failure, expected) in cases) {
        final controller = JourneySearchController(
          repository: _Repository()..searchFailure = failure,
          attestor: _Attestor(),
          now: () => DateTime.utc(2026, 8, 12),
        );
        await controller.search(_command());
        expect(controller.state.failure, expected);
        expect(controller.state.failure.toString(), isNot(contains('raw')));
      }
    },
  );

  test('현재 Journey 실패는 reporter에 한 번만 기록하고 typed failure를 유지한다', () async {
    final reporter = _RecordingJourneyErrorReporter();
    final controller = JourneySearchController(
      repository: _Repository(),
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
      reportNonFatalError: reporter.record,
    );

    await controller.search(_command());

    expect(reporter.calls, 1);
    expect(controller.state.failure, JourneySearchFailure.unavailable);
  });

  test('stale·disposed Journey 실패는 reporter에 기록하지 않는다', () async {
    final repository = _Repository()..pendingSession = true;
    final reporter = _RecordingJourneyErrorReporter();
    final controller = JourneySearchController(
      repository: repository,
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
      reportNonFatalError: reporter.record,
    );

    final stale = controller.search(_command());
    await Future<void>.delayed(Duration.zero);
    controller.reset();
    repository.completeSessionAt(0);
    await stale;
    expect(reporter.calls, 0);

    repository.pendingSession = true;
    final disposed = controller.search(_command());
    await Future<void>.delayed(Duration.zero);
    controller.dispose();
    repository.completeSessionAt(1);
    await disposed;
    expect(reporter.calls, 0);
  });

  test('reporter failure는 Journey typed failure를 바꾸지 않는다', () async {
    final reporter = _RecordingJourneyErrorReporter()
      ..failure = StateError('reporting unavailable');
    final controller = JourneySearchController(
      repository: _Repository(),
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
      reportNonFatalError: reporter.record,
    );

    await controller.search(_command());

    expect(reporter.calls, 1);
    expect(controller.state.failure, JourneySearchFailure.unavailable);
  });

  test('완료되지 않는 reporter도 Journey failure와 retry를 막지 않는다', () async {
    final reporter = _RecordingJourneyErrorReporter()..neverCompletes = true;
    final controller = JourneySearchController(
      repository: _Repository(),
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
      reportNonFatalError: reporter.record,
    );
    var notifications = 0;
    controller.addListener(() => notifications++);

    await controller.search(_command());

    expect(reporter.calls, 1);
    expect(controller.state.failure, JourneySearchFailure.unavailable);
    expect(notifications, greaterThanOrEqualTo(2));

    await controller.retry();
    expect(controller.state.failure, JourneySearchFailure.unavailable);
    expect(reporter.calls, 2);
  });

  test('reset 뒤 late session issuance는 search 또는 cache를 재개하지 않는다', () async {
    final repository = _Repository()..pendingSession = true;
    final controller = JourneySearchController(
      repository: repository,
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
      requestIdGenerator: () => '01J9VV0K000000000000000000',
    );
    final command = const JourneySearchCommand(
      originStationId: 'origin',
      destinationStationId: 'destination',
      departure: JourneyDepartureNow(),
      timePolicy: TimePolicy.timetableRequired,
      walkingPace: WalkingPace.standard,
      mobilityProfile: MobilityProfile.standard,
      constraintMode: ConstraintMode.none,
      maxTransfers: 1,
      alternativeCount: 1,
    );

    final search = controller.search(command);
    await Future<void>.delayed(Duration.zero);
    controller.reset();
    repository.completeSession();
    await search;

    expect(repository.searchRequests, 0);
    expect(controller.state.status, JourneySearchStatus.idle);
    await controller.search(command);
    expect(repository.sessionRequests, 2);
  });

  test('reset 직후 새 search는 이전 issuance를 재사용하지 않고 새 session만 사용한다', () async {
    final repository = _Repository()..pendingSession = true;
    final controller = JourneySearchController(
      repository: repository,
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
      requestIdGenerator: () => '01J9VV0K000000000000000000',
    );

    final old = controller.search(_command());
    await Future<void>.delayed(Duration.zero);
    controller.reset();
    final current = controller.search(_command());
    await Future<void>.delayed(Duration.zero);
    expect(repository.sessionRequests, 2);

    repository.completeSessionAt(1);
    await current;
    expect(repository.searchRequests, 1);
    repository.completeSessionAt(0);
    await old;

    expect(repository.searchRequests, 1);
    await controller.search(_command());
    expect(repository.sessionRequests, 2);
  });

  test('superseded shared-session waiter는 backend search를 시작하지 않는다', () async {
    final repository = _Repository()..pendingSession = true;
    final controller = JourneySearchController(
      repository: repository,
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
      requestIdGenerator: () => '01J9VV0K000000000000000000',
    );
    final other = const JourneySearchCommand(
      originStationId: 'other-origin',
      destinationStationId: 'destination',
      departure: JourneyDepartureNow(),
      timePolicy: TimePolicy.timetableRequired,
      walkingPace: WalkingPace.standard,
      mobilityProfile: MobilityProfile.standard,
      constraintMode: ConstraintMode.none,
      maxTransfers: 1,
      alternativeCount: 1,
    );

    final first = controller.search(_command());
    await Future<void>.delayed(Duration.zero);
    final second = controller.search(other);
    repository.completeSession();
    await Future.wait(<Future<void>>[first, second]);

    expect(repository.searchRequests, 1);
    expect(repository.originIds, <String>['other-origin']);
  });

  test(
    'generated integrity spec의 canonical nonce hash를 그대로 attestor에 보낸다',
    () async {
      final attestor = _Attestor();
      final controller = JourneySearchController(
        repository: _Repository(),
        attestor: attestor,
        now: () => DateTime.utc(2026, 8, 12),
        requestIdGenerator: () => '01J9VV0K000000000000000000',
        nonceGenerator: (_) => 'AAAAAAAAAAAAAAAAAAAAAA',
      );

      await controller.search(_command());

      expect(attestor.hashes, <String>[
        'oiyD4z8SIUGWUKR8znsbTQ1Z26WO43JHm3RUZLuwErU',
      ]);
    },
  );

  test('dispose 뒤 late issuance는 backend·state·notify를 건드리지 않는다', () async {
    final repository = _Repository()..pendingSession = true;
    final controller = JourneySearchController(
      repository: repository,
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
    );
    var notifications = 0;
    controller.addListener(() => notifications++);

    final pending = controller.search(_command());
    await Future<void>.delayed(Duration.zero);
    final beforeDispose = notifications;
    controller.dispose();
    repository.completeSession();
    await pending;

    expect(repository.searchRequests, 0);
    expect(notifications, beforeDispose);
  });

  test('이미 만료된 response는 current success 없이 protocol failure로 닫는다', () async {
    final timers = <_ManualTimer>[];
    final controller = JourneySearchController(
      repository: _Repository()..success = _success(),
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12, 0, 5),
      requestIdGenerator: () => '01J9VV0K000000000000000000',
      expiryTimerFactory: (duration, callback) {
        final timer = _ManualTimer(callback);
        timers.add(timer);
        return timer;
      },
    );

    await controller.search(_command());

    expect(controller.state.status, JourneySearchStatus.failure);
    expect(controller.state.failure, JourneySearchFailure.protocol);
    expect(controller.state.response, isNull);
    expect(controller.state.selectedSnapshot, isNull);
    expect(timers, isEmpty);
  });

  test(
    'backward clock correction은 still-valid response expiry를 재예약한다',
    () async {
      var current = DateTime.utc(2026, 8, 12);
      final timers = <_ManualTimer>[];
      final controller = JourneySearchController(
        repository: _Repository()..success = _success(),
        attestor: _Attestor(),
        now: () => current,
        requestIdGenerator: () => '01J9VV0K000000000000000000',
        expiryTimerFactory: (duration, callback) {
          final timer = _ManualTimer(callback);
          timers.add(timer);
          return timer;
        },
      );

      await controller.search(_command());
      current = DateTime.utc(2026, 8, 11, 23, 59);
      timers.single.invokeEvenIfCancelled();

      expect(controller.state.status, JourneySearchStatus.success);
      expect(timers, hasLength(2));

      current = DateTime.utc(2026, 8, 12, 0, 5);
      timers.last.invokeEvenIfCancelled();
      expect(controller.state.status, JourneySearchStatus.failure);
      expect(controller.state.failure, JourneySearchFailure.protocol);
    },
  );

  test('forward clock correction은 selection 전에 stale success를 제거한다', () async {
    var current = DateTime.utc(2026, 8, 12);
    final timers = <_ManualTimer>[];
    final controller = JourneySearchController(
      repository: _Repository()..success = _success(),
      attestor: _Attestor(),
      now: () => current,
      requestIdGenerator: () => '01J9VV0K000000000000000000',
      expiryTimerFactory: (duration, callback) {
        final timer = _ManualTimer(callback);
        timers.add(timer);
        return timer;
      },
    );

    await controller.search(_command());
    current = DateTime.utc(2026, 8, 12, 0, 6);

    expect(controller.selectJourney('journey-1'), isFalse);
    expect(controller.state.status, JourneySearchStatus.failure);
    expect(controller.state.failure, JourneySearchFailure.protocol);
    expect(controller.state.response, isNull);
    expect(timers.single.isActive, isFalse);
  });

  test('old expiry는 newer response·reset·dispose state를 무효화하지 않는다', () async {
    final timers = <_ManualTimer>[];
    final repository = _Repository()..success = _success();
    final controller = JourneySearchController(
      repository: repository,
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
      requestIdGenerator: () => '01J9VV0K000000000000000000',
      expiryTimerFactory: (duration, callback) {
        final timer = _ManualTimer(callback);
        timers.add(timer);
        return timer;
      },
    );

    await controller.search(_command());
    final oldTimer = timers.single;
    repository.success = _success(
      queryId: 'replacement-query',
      validUntil: DateTime.utc(2026, 8, 12, 0, 10),
    );
    await controller.search(
      const JourneySearchCommand(
        originStationId: 'replacement-origin',
        destinationStationId: 'destination',
        departure: JourneyDepartureNow(),
        timePolicy: TimePolicy.timetableRequired,
        walkingPace: WalkingPace.standard,
        mobilityProfile: MobilityProfile.standard,
        constraintMode: ConstraintMode.none,
        maxTransfers: 1,
        alternativeCount: 1,
      ),
    );

    expect(oldTimer.isActive, isFalse);
    oldTimer.invokeEvenIfCancelled();
    expect(controller.state.response!.queryId, 'replacement-query');

    final replacementTimer = timers.last;
    controller.reset();
    expect(replacementTimer.isActive, isFalse);
    replacementTimer.invokeEvenIfCancelled();
    expect(controller.state.status, JourneySearchStatus.idle);

    controller.dispose();
    replacementTimer.invokeEvenIfCancelled();
  });

  test('성공은 첫 후보를 기본 선택하고 exact journeyId만 명시 선택한다', () async {
    final response = _success();
    final controller = JourneySearchController(
      repository: _Repository()..success = response,
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
      requestIdGenerator: () => '01J9VV0K000000000000000000',
    );

    await controller.search(_command());

    expect(controller.state.status, JourneySearchStatus.success);
    expect(controller.state.response, same(response));
    expect(controller.state.failure, isNull);
    // 기본 선택은 서버 순서의 첫 후보다(#423).
    expect(controller.state.selectedJourneyId, 'journey-2');
    expect(controller.state.selectedSnapshot!.journey.journeyId, 'journey-2');

    expect(controller.selectJourney('journey-1'), isTrue);
    expect(controller.state.response, same(response));
    expect(controller.state.selectedJourneyId, 'journey-1');
    final snapshot = controller.state.selectedSnapshot!;
    expect(snapshot.contractVersion, response.contractVersion);
    expect(snapshot.requestId, response.requestId);
    expect(snapshot.queryId, response.queryId);
    expect(snapshot.calculatedAt, response.calculatedAt);
    expect(snapshot.validUntil, response.validUntil);
    expect(snapshot.effectiveDepartureTime, response.effectiveDepartureTime);
    expect(snapshot.serviceDate.toString(), response.serviceDate.toString());
    expect(snapshot.serviceTimezone, response.serviceTimezone);
    expect(
      snapshot.requestPolicy.timePolicy,
      response.requestPolicy.timePolicy,
    );
    expect(
      snapshot.requestPolicy.walkingPace,
      response.requestPolicy.walkingPace,
    );
    expect(
      snapshot.requestPolicy.mobilityProfile,
      response.requestPolicy.mobilityProfile,
    );
    expect(
      snapshot.requestPolicy.constraintMode,
      response.requestPolicy.constraintMode,
    );
    expect(snapshot.requestPolicy.maxTransfers, 1);
    expect(snapshot.requestPolicy.alternativeCount, 1);
    expect(snapshot.sourceIdentity.routeBundleId, 'route');
    expect(snapshot.sourceIdentity.routeBundleSha256, 'a' * 64);
    expect(snapshot.sourceIdentity.timetableSnapshotId, 'timetable');
    expect(snapshot.sourceIdentity.accessibilitySnapshotId, 'accessibility');
    expect(snapshot.sourceIdentity.realtimeSnapshotId, isNull);
    expect(snapshot.journey.journeyId, 'journey-1');
    expect(
      snapshot.journey.fare,
      same(
        response.journeys
            .singleWhere((journey) => journey.journeyId == 'journey-1')
            .fare,
      ),
    );
    expect(
      () => snapshot.journey.accessibility.reasonCodes.add('MUTATED'),
      throwsUnsupportedError,
    );
    expect(
      () => snapshot.journey.legs.add(
        const JourneyExitLeg(fromStationId: 'destination', durationSeconds: 0),
      ),
      throwsUnsupportedError,
    );
    expect(controller.selectJourney('missing'), isFalse);
    expect(controller.state.selectedSnapshot, same(snapshot));

    final next = controller.search(_command());
    expect(controller.state.status, JourneySearchStatus.searching);
    expect(controller.state.selectedJourneyId, isNull);
    expect(controller.state.selectedSnapshot, isNull);
    await next;
    expect(controller.state.status, JourneySearchStatus.success);
    expect(controller.state.selectedJourneyId, 'journey-2');
    expect(controller.state.selectedSnapshot, isNot(same(snapshot)));
  });

  test('제외 노선을 사용하는 경로 후보는 결과에서 제거하고 남은 후보를 선택한다', () async {
    final repository = _Repository()
      ..success = _success(
        journeys: [
          _rideJourney('journey-line-2', 'line-2'),
          _rideJourney('journey-line-1', 'line-1'),
        ],
      );
    final controller = JourneySearchController(
      repository: repository,
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
      requestIdGenerator: () => '01J9VV0K000000000000000000',
      excludedLineIds: const {'2'},
    );

    await controller.search(_command());

    expect(controller.state.status, JourneySearchStatus.success);
    expect(
      controller.state.response!.journeys.map((journey) => journey.journeyId),
      ['journey-line-1'],
    );
    expect(controller.state.selectedJourneyId, 'journey-line-1');
  });

  test('모든 후보가 제외 노선을 사용하면 allJourneysExcluded 실패로 전이한다', () async {
    final repository = _Repository()
      ..success = _success(
        journeys: [_rideJourney('journey-line-2', 'seoul-2')],
      );
    final controller = JourneySearchController(
      repository: repository,
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
      requestIdGenerator: () => '01J9VV0K000000000000000000',
      excludedLineIds: const {'2'},
    );

    await controller.search(_command());

    expect(controller.state.status, JourneySearchStatus.failure);
    expect(controller.state.failure, JourneySearchFailure.allJourneysExcluded);
  });

  test('활성 토폴로지 22개 노선의 해시 lineId도 카탈로그 키로 제외한다', () async {
    const hashLineIds = <String, String>{
      'line-472a81add377': '1',
      'seoul-2': '2',
      'line-41a8c75ec9d8': '3',
      'seoul-4': '4',
      'line-80fc4d5350d4': '5',
      'line-3f41718e0833': '6',
      'line-15b3b8a93259': '7',
      'line-2b2d9eaa53d0': '8',
      'line-f0e747248a31': '9',
      'line-558d0bd8312d': 'suin-bundang',
      'line-6e39be0cb6e2': 'gyeongui-jungang',
      'line-54a7b980b7c3': 'gyeongchun',
      'line-e9e9a5b520a4': 'airport',
      'line-e4939a4b4713': 'gyeonggang',
      'line-051552e50435': 'seohae',
      'shinbundang': 'shinbundang',
      'line-aefa08ccc0a9': 'sillim',
      'line-30886152e4f8': 'ui-sinseol',
      'line-828f04afc588': 'everline',
      'line-5500c1600f71': 'gimpo-gold',
      'line-8604048b6430': 'gtxa',
      'line-62096860ab09': 'uijeongbu',
    };
    for (final entry in hashLineIds.entries) {
      final repository = _Repository()
        ..success = _success(
          journeys: [_rideJourney('journey-${entry.value}', entry.key)],
        );
      final controller = JourneySearchController(
        repository: repository,
        attestor: _Attestor(),
        now: () => DateTime.utc(2026, 8, 12),
        excludedLineIds: {entry.value},
      );

      await controller.search(_command());

      expect(
        controller.state.failure,
        JourneySearchFailure.allJourneysExcluded,
        reason: '${entry.key} -> ${entry.value}',
      );
    }
  });

  test('급행 옵션은 express leg만 제외하고 일반 노선 옵션은 급행도 제외한다', () async {
    final repository = _Repository()
      ..success = _success(
        journeys: [
          _rideJourney(
            'journey-express-1',
            'line-472a81add377',
            servicePattern: JourneyServicePattern.express,
          ),
          _rideJourney(
            'journey-local-1',
            'line-472a81add377',
            servicePattern: JourneyServicePattern.local,
          ),
        ],
      );
    final controller = JourneySearchController(
      repository: repository,
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
      excludedLineIds: const {'1-express'},
    );

    await controller.search(_command());

    expect(controller.state.status, JourneySearchStatus.success);
    expect(
      controller.state.response!.journeys.map((journey) => journey.journeyId),
      ['journey-local-1'],
    );

    final repository2 = _Repository()
      ..success = _success(
        journeys: [
          _rideJourney(
            'journey-express-9',
            'line-f0e747248a31',
            servicePattern: JourneyServicePattern.express,
          ),
          _rideJourney(
            'journey-express-1',
            'line-472a81add377',
            servicePattern: JourneyServicePattern.express,
          ),
        ],
      );
    final controller2 = JourneySearchController(
      repository: repository2,
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
      excludedLineIds: const {'1'},
    );

    await controller2.search(_command());

    expect(controller2.state.status, JourneySearchStatus.success);
    expect(
      controller2.state.response!.journeys.map((journey) => journey.journeyId),
      ['journey-express-9'],
    );
  });

  test('카탈로그 밖 lineId는 조용히 무시하지 않고 비치명 진단으로 보고한다', () async {
    final reported = <Object>[];
    final repository = _Repository()
      ..success = _success(
        journeys: [_rideJourney('journey-incheon', 'line-98718184f016')],
      );
    final controller = JourneySearchController(
      repository: repository,
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
      reportNonFatalError: (error, _) => reported.add(error),
      excludedLineIds: const {'2'},
    );

    await controller.search(_command());

    expect(controller.state.status, JourneySearchStatus.success);
    expect(
      controller.state.response!.journeys.map((journey) => journey.journeyId),
      ['journey-incheon'],
    );
    expect(reported, hasLength(1));
    expect(reported.single, isA<UnmappedJourneyLineId>());
    expect(
      (reported.single as UnmappedJourneyLineId).lineId,
      'line-98718184f016',
    );
  });

  test('카탈로그 밖 ID를 저장값으로 직접 넣어도 원문 일치로 제외하지 않는다', () async {
    final reported = <Object>[];
    final repository = _Repository()
      ..success = _success(
        journeys: [_rideJourney('journey-incheon2', 'line-42b5805f3b5a')],
      );
    final controller = JourneySearchController(
      repository: repository,
      attestor: _Attestor(),
      now: () => DateTime.utc(2026, 8, 12),
      reportNonFatalError: (error, _) => reported.add(error),
      excludedLineIds: const {'line-42b5805f3b5a'},
    );

    await controller.search(_command());

    expect(controller.state.status, JourneySearchStatus.success);
    expect(
      controller.state.response!.journeys.map((journey) => journey.journeyId),
      ['journey-incheon2'],
    );
    expect(reported, hasLength(1));
    expect(
      (reported.single as UnmappedJourneyLineId).lineId,
      'line-42b5805f3b5a',
    );
  });

  test(
    '보조 막차 command.excludeLines의 급행 키·별칭은 표준 급행 키로 매핑되어 급행 leg만 제외한다',
    () async {
      final lateNightNow = DateTime.utc(2026, 10, 23, 14, 40);
      final searchDeparture = DateTime.utc(2026, 10, 23, 14, 43);
      final lastDeparture = DateTime.utc(2026, 10, 23, 14, 55);
      final allowedJourney = _rideJourney(
        'journey-allowed-line2',
        'line-2',
        departureTime: searchDeparture,
      );

      Future<
        ({
          JourneySearchState state,
          List<JourneyProfileRequest> profileRequests,
        })
      >
      runSupplementaryCheck({
        required List<String> excludeLines,
        required Journey lastJourney,
      }) async {
        final repository = FixtureJourneyRepository(
          now: lateNightNow,
          serviceDate: '2026-10-23',
          stairFreeAlternative: null,
          enableProfile: true,
          journeys: [allowedJourney],
          profileJourneysResult: [lastJourney],
        );
        final controller = JourneySearchController(
          repository: repository,
          attestor: _Attestor(),
          now: () => lateNightNow,
        );
        addTearDown(controller.dispose);

        await controller.search(
          JourneySearchCommand(
            originStationId: 'origin',
            destinationStationId: 'destination',
            departure: const JourneyDepartureNow(),
            timePolicy: TimePolicy.timetableRequired,
            walkingPace: WalkingPace.standard,
            mobilityProfile: MobilityProfile.standard,
            constraintMode: ConstraintMode.none,
            maxTransfers: 1,
            alternativeCount: 1,
            excludeLines: excludeLines,
          ),
        );
        await controller.pendingLastConnectionCheck;
        return (
          state: controller.state,
          profileRequests: repository.profileRequests,
        );
      }

      // 1) 급행 표준 키('1-express')는 1호선 급행 보조 막차만 Fail-Closed로 폐기하고 완행은 허용한다.
      final excludedLine1Express = await runSupplementaryCheck(
        excludeLines: const ['1-express'],
        lastJourney: _rideJourney(
          'last-line1-express',
          'line-472a81add377',
          servicePattern: JourneyServicePattern.express,
          departureTime: lastDeparture,
        ),
      );
      expect(excludedLine1Express.state.status, JourneySearchStatus.success);
      expect(excludedLine1Express.profileRequests, hasLength(1));
      expect(excludedLine1Express.profileRequests.single.excludeLines, const [
        '1-express',
      ]);
      expect(excludedLine1Express.state.lastConnection, isNull);

      final allowedLine1Local = await runSupplementaryCheck(
        excludeLines: const ['1-express'],
        lastJourney: _rideJourney(
          'last-line1-local',
          'line-472a81add377',
          servicePattern: JourneyServicePattern.local,
          departureTime: lastDeparture,
        ),
      );
      expect(allowedLine1Local.state.status, JourneySearchStatus.success);
      expect(
        allowedLine1Local.state.lastConnection?.lastConnectionJourneyId,
        'last-line1-local',
      );
      expect(
        allowedLine1Local.state.lastConnection?.latestFeasibleDeparture,
        lastDeparture,
      );

      // 2) 급행 별칭('  LINE-9-EXPRESS  ')은 표준 키 '9-express'로 정규화되어 9호선 급행만 폐기한다.
      final excludedLine9Express = await runSupplementaryCheck(
        excludeLines: const ['  LINE-9-EXPRESS  '],
        lastJourney: _rideJourney(
          'last-line9-express',
          'line-f0e747248a31',
          servicePattern: JourneyServicePattern.express,
          departureTime: lastDeparture,
        ),
      );
      expect(excludedLine9Express.state.status, JourneySearchStatus.success);
      expect(excludedLine9Express.profileRequests, hasLength(1));
      expect(excludedLine9Express.profileRequests.single.excludeLines, const [
        '  LINE-9-EXPRESS  ',
      ]);
      expect(excludedLine9Express.state.lastConnection, isNull);

      final allowedLine9Local = await runSupplementaryCheck(
        excludeLines: const ['  LINE-9-EXPRESS  '],
        lastJourney: _rideJourney(
          'last-line9-local',
          'line-f0e747248a31',
          servicePattern: JourneyServicePattern.local,
          departureTime: lastDeparture,
        ),
      );
      expect(allowedLine9Local.state.status, JourneySearchStatus.success);
      expect(
        allowedLine9Local.state.lastConnection?.lastConnectionJourneyId,
        'last-line9-local',
      );
      expect(
        allowedLine9Local.state.lastConnection?.latestFeasibleDeparture,
        lastDeparture,
      );
    },
  );

  test(
    '세션 예산 소진 429(retryable=false)는 세션을 무효화해 다음 명시 검색이 새 세션을 발급하고, 에지 429(retryable=true)는 세션을 유지한다',
    () async {
      final now = DateTime.utc(2026, 8, 12, 0, 1);
      final repository = _Repository()
        ..profileFailures.add(
          JourneyRejectedFailure(
            JourneyOperation.profileJourneys,
            statusCode: 429,
            error: JourneyV3Error(
              contractVersion: JourneyErrorContractVersion.journeyErrorV1,
              requestId: '01J9VV0K000000000000000000',
              code: JourneyErrorCode.routeRateLimited,
              retryable: false,
              occurredAt: now,
            ),
            disposition: JourneyErrorDispositions.lookup(
              JourneyOperation.profileJourneys,
              429,
              JourneyErrorCode.routeRateLimited,
            ),
          ),
        )
        ..searchFailures.add(
          JourneyRejectedFailure(
            JourneyOperation.searchJourneys,
            statusCode: 429,
            error: JourneyV3Error(
              contractVersion: JourneyErrorContractVersion.journeyErrorV1,
              requestId: '00000000000000000000000000',
              code: JourneyErrorCode.routeRateLimited,
              retryable: true,
              occurredAt: now,
            ),
            disposition: JourneyErrorDispositions.lookup(
              JourneyOperation.searchJourneys,
              429,
              JourneyErrorCode.routeRateLimited,
            ),
          ),
        );
      final controller = JourneySearchController(
        repository: repository,
        attestor: _Attestor(),
        now: () => now,
        requestIdGenerator: () => '01J9VV0K000000000000000000',
      );
      addTearDown(controller.dispose);

      const lastTrainCommand = JourneySearchCommand(
        originStationId: 'station-gangnam',
        destinationStationId: 'station-2af75c3d707b',
        departure: JourneyDepartureNow(),
        timePolicy: TimePolicy.timetableRequired,
        walkingPace: WalkingPace.standard,
        mobilityProfile: MobilityProfile.standard,
        constraintMode: ConstraintMode.none,
        maxTransfers: 3,
        alternativeCount: 3,
        profileTemporalQuery: JourneyLastConnectionQuery(
          serviceDate: '2027-01-02',
        ),
      );

      // 1) 세션 예산 소진 429(retryable=false): disposition 보존 + 세션 무효화(자동 재시도 없음)
      await controller.search(lastTrainCommand);
      expect(controller.state.status, JourneySearchStatus.failure);
      expect(
        controller.state.rejection?.error.code,
        JourneyErrorCode.routeRateLimited,
      );
      expect(repository.sessionRequests, 1);

      // 2) 다음 명시 검색은 600초 TTL을 기다리지 않고 즉시 새 세션을 발급한다.
      // 이번에는 에지 429(retryable=true)이므로 세션을 유지한다.
      await controller.search(_command());
      expect(repository.sessionRequests, 2);

      // 3) 에지 429 직후 재검색은 기존 세션을 그대로 재사용한다.
      repository.success = _success();
      await controller.search(_command());
      expect(repository.sessionRequests, 2);
      expect(controller.state.status, JourneySearchStatus.success);
    },
  );

  test(
    '보조 심야 막차 조회가 세션 예산 소진 429(retryable=false)로 거절되면 기존 결과는 유지하되 세션을 즉시 무효화한다',
    () async {
      // 2026-08-12 22:00 KST (= 13:00Z)
      final lateNightNow = DateTime.utc(2026, 8, 12, 13, 0);
      final journey = _rideJourney(
        'j-night',
        'seoul-2',
        departureTime: lateNightNow.add(const Duration(minutes: 2)),
      );
      final repository = _Repository(sessionNow: lateNightNow)
        ..success = JourneySearchSuccess(
          contractVersion: JourneyContractVersion.journeySearchV3,
          requestId: '01J9VV0K000000000000000000',
          queryId: 'query-night',
          calculatedAt: lateNightNow,
          validUntil: lateNightNow.add(const Duration(minutes: 10)),
          effectiveDepartureTime: lateNightNow,
          serviceDate: JourneyDate.parse('2026-08-12'),
          serviceTimezone: 'Asia/Seoul',
          serviceDayCutoff: '03:00',
          stairFreeAlternative: const JourneyStairFreeAlternative(
            status: JourneyStairFreeAlternativeStatus.included,
            facilityStatus: JourneyStairFreeFacilityStatus.applied,
          ),
          sourceIdentity: JourneySourceIdentity(
            routeBundleId: 'route',
            routeBundleSha256: 'a' * 64,
            timetableSnapshotId: 'timetable',
            accessibilitySnapshotId: 'accessibility',
            realtimeSnapshotId: null,
          ),
          requestPolicy: const JourneyRequestPolicy(
            timePolicy: TimePolicy.timetableRequired,
            walkingPace: WalkingPace.standard,
            mobilityProfile: MobilityProfile.standard,
            constraintMode: ConstraintMode.none,
            maxTransfers: 1,
            alternativeCount: 1,
          ),
          journeys: [journey],
        )
        ..profileFailures.add(
          JourneyRejectedFailure(
            JourneyOperation.profileJourneys,
            statusCode: 429,
            error: JourneyV3Error(
              contractVersion: JourneyErrorContractVersion.journeyErrorV1,
              requestId: '01J9VV0K000000000000000001',
              code: JourneyErrorCode.routeRateLimited,
              retryable: false,
              occurredAt: lateNightNow,
            ),
            disposition: JourneyErrorDispositions.lookup(
              JourneyOperation.profileJourneys,
              429,
              JourneyErrorCode.routeRateLimited,
            ),
          ),
        );
      final controller = JourneySearchController(
        repository: repository,
        attestor: _Attestor(),
        now: () => lateNightNow,
        requestIdGenerator: () => '01J9VV0K000000000000000000',
      );
      addTearDown(controller.dispose);

      await controller.search(_command());
      await controller.pendingLastConnectionCheck;

      expect(controller.state.status, JourneySearchStatus.success);
      expect(controller.state.lastConnection, isNull);
      expect(repository.sessionRequests, 1);

      // 보조 막차 조회가 세션을 무효화했으므로 다음 검색은 새 세션을 발급한다.
      await controller.search(_command());
      expect(repository.sessionRequests, 2);
    },
  );
}

Journey _rideJourney(
  String id,
  String lineId, {
  JourneyServicePattern servicePattern = JourneyServicePattern.local,
  DateTime? departureTime,
}) {
  final departure = departureTime ?? DateTime.utc(2026, 8, 12);
  final arrival = departure.add(const Duration(minutes: 5));
  return Journey(
    journeyId: id,
    status: JourneyStatus.found,
    planSource: JourneyPlanSource.serverTimetableRaptor,
    plannedDepartureTime: departure,
    plannedArrivalTime: arrival,
    realtimeDepartureTime: null,
    realtimeArrivalTime: null,
    durationSeconds: 300,
    transferCount: 0,
    walkingDistanceMeters: 0,
    timeSource: JourneyTimeSource.timetable,
    accessibility: const JourneyAccessibility(
      result: JourneyAccessibilityResult.verified,
      stairFree: false,
      reasonCodes: <String>[],
    ),
    legs: <JourneyLeg>[
      JourneyRideLeg(
        lineId: lineId,
        tripId: 'trip',
        directionStationId: 'destination',
        fromStationId: 'origin',
        toStationId: 'destination',
        plannedDepartureTime: departure,
        plannedArrivalTime: arrival,
        realtimeDepartureTime: null,
        realtimeArrivalTime: null,
        servicePattern: servicePattern,
        stops: const <JourneyRideStop>[],
      ),
    ],
    fare: const JourneyFare(
      status: JourneyFareStatus.unavailable,
      sourceSnapshotIds: <String>[],
    ),
  );
}

JourneySearchCommand _command() => const JourneySearchCommand(
  originStationId: 'origin',
  destinationStationId: 'destination',
  departure: JourneyDepartureNow(),
  timePolicy: TimePolicy.timetableRequired,
  walkingPace: WalkingPace.standard,
  mobilityProfile: MobilityProfile.standard,
  constraintMode: ConstraintMode.none,
  maxTransfers: 1,
  alternativeCount: 1,
);

JourneySearchSuccess _success({
  String queryId = 'query',
  DateTime? validUntil,
  List<Journey>? journeys,
}) => JourneySearchSuccess(
  contractVersion: JourneyContractVersion.journeySearchV3,
  requestId: '01J9VV0K000000000000000000',
  queryId: queryId,
  calculatedAt: DateTime.utc(2026, 8, 12),
  validUntil: validUntil ?? DateTime.utc(2026, 8, 12, 0, 5),
  effectiveDepartureTime: DateTime.utc(2026, 8, 12),
  serviceDate: JourneyDate.parse('2026-08-12'),
  serviceTimezone: 'Asia/Seoul',
  serviceDayCutoff: '03:00',
  stairFreeAlternative: const JourneyStairFreeAlternative(
    status: JourneyStairFreeAlternativeStatus.included,
    facilityStatus: JourneyStairFreeFacilityStatus.applied,
  ),
  sourceIdentity: JourneySourceIdentity(
    routeBundleId: 'route',
    routeBundleSha256: 'a' * 64,
    timetableSnapshotId: 'timetable',
    accessibilitySnapshotId: 'accessibility',
    realtimeSnapshotId: null,
  ),
  requestPolicy: const JourneyRequestPolicy(
    timePolicy: TimePolicy.timetableRequired,
    walkingPace: WalkingPace.standard,
    mobilityProfile: MobilityProfile.standard,
    constraintMode: ConstraintMode.none,
    maxTransfers: 1,
    alternativeCount: 1,
  ),
  journeys: journeys ?? <Journey>[_journey('journey-2'), _journey('journey-1')],
);

Journey _journey(String id) => Journey(
  journeyId: id,
  status: JourneyStatus.found,
  planSource: JourneyPlanSource.serverTimetableRaptor,
  plannedDepartureTime: DateTime.utc(2026, 8, 12),
  plannedArrivalTime: DateTime.utc(2026, 8, 12, 0, 5),
  realtimeDepartureTime: null,
  realtimeArrivalTime: null,
  durationSeconds: 300,
  transferCount: 0,
  walkingDistanceMeters: 0,
  timeSource: JourneyTimeSource.timetable,
  accessibility: const JourneyAccessibility(
    result: JourneyAccessibilityResult.verified,
    stairFree: false,
    reasonCodes: <String>[],
  ),
  legs: const <JourneyLeg>[
    JourneyEntryLeg(fromStationId: 'origin', durationSeconds: 0),
  ],
  fare: const JourneyFare(
    status: JourneyFareStatus.unavailable,
    sourceSnapshotIds: <String>[],
  ),
);

JourneyRejectedFailure _sessionRequired401() => JourneyRejectedFailure(
  JourneyOperation.searchJourneys,
  statusCode: 401,
  error: JourneyV3Error(
    contractVersion: JourneyErrorContractVersion.journeyErrorV1,
    requestId: '01J9VV0K000000000000000000',
    code: JourneyErrorCode.routeSessionRequired,
    retryable: false,
    occurredAt: DateTime.utc(2026, 8, 12),
  ),
  disposition: JourneyErrorDispositions.lookup(
    JourneyOperation.searchJourneys,
    401,
    JourneyErrorCode.routeSessionRequired,
  ),
);

class _Attestor implements JourneyV3IntegrityAttestor {
  final List<String> hashes = <String>[];

  @override
  Future<String> attest(String requestHash) async {
    hashes.add(requestHash);
    return 'integrity-token';
  }
}

class _RecordingJourneyErrorReporter {
  int calls = 0;
  Object? failure;
  bool neverCompletes = false;

  Future<void> record(Object error, StackTrace stackTrace) async {
    calls++;
    final currentFailure = failure;
    if (currentFailure != null) throw currentFailure;
    if (neverCompletes) await Completer<void>().future;
  }
}

class _Repository implements JourneyRepository {
  _Repository({this.sessionNow});

  final DateTime? sessionNow;
  int sessionRequests = 0;
  int searchRequests = 0;
  final List<String> requestIds = <String>[];
  final List<String> originIds = <String>[];
  final List<WalkingPace> walkingPaces = <WalkingPace>[];
  bool pendingSession = false;
  JourneySearchSuccess? success;
  Object? searchFailure;
  bool pendingSearch = false;
  final List<Object> searchFailures = <Object>[];
  final List<Object> profileFailures = <Object>[];
  final List<Object> sessionFailures = <Object>[];
  final List<Completer<JourneySessionResponse>> _sessionCompleters =
      <Completer<JourneySessionResponse>>[];
  final _pendingSearch = Completer<JourneySearchSuccess>();

  @override
  Future<JourneySessionResponse> issueSession(
    JourneySessionRequest request,
  ) async {
    sessionRequests++;
    if (sessionFailures.isNotEmpty) throw sessionFailures.removeAt(0);
    if (pendingSession) {
      final completer = Completer<JourneySessionResponse>();
      _sessionCompleters.add(completer);
      return completer.future;
    }
    return buildFixtureJourneySessionResponse(
      issuedAt: sessionNow,
      ttl: const Duration(minutes: 10),
    );
  }

  @override
  Future<JourneySearchSuccess> searchJourneys(
    JourneySearchRequest request, {
    required String sessionToken,
  }) async {
    searchRequests++;
    requestIds.add(request.requestId);
    originIds.add(request.originStationId);
    walkingPaces.add(request.walkingPace);
    if (pendingSearch) return _pendingSearch.future;
    final successful = success;
    if (successful != null) return successful;
    final failure = searchFailure;
    if (failure != null) throw failure;
    if (searchFailures.isNotEmpty) throw searchFailures.removeAt(0);
    throw const JourneyTransportFailure(
      JourneyOperation.searchJourneys,
      'offline',
    );
  }

  @override
  Future<StationTimetableSearchSuccess> searchStationTimetables(
    StationTimetableSearchRequest request, {
    required String sessionToken,
  }) async => throw const JourneyTransportFailure(
    JourneyOperation.searchStationTimetables,
    'unused in journey controller test',
  );

  @override
  Future<JourneyProfileSuccess> profileJourneys(
    JourneyProfileRequest request, {
    required String sessionToken,
  }) async {
    if (profileFailures.isNotEmpty) throw profileFailures.removeAt(0);
    throw const JourneyTransportFailure(
      JourneyOperation.profileJourneys,
      'unused in journey controller test',
    );
  }

  void completeSession() {
    completeSessionAt(0);
  }

  void completeSessionAt(int index) {
    pendingSession = false;
    _sessionCompleters[index].complete(
      buildFixtureJourneySessionResponse(ttl: const Duration(minutes: 10)),
    );
  }

  void completePendingSearchError(Object error) {
    _pendingSearch.completeError(error);
  }
}

class _ManualTimer implements Timer {
  _ManualTimer(this._callback);

  final void Function() _callback;
  bool _active = true;

  @override
  bool get isActive => _active;

  @override
  int get tick => 0;

  @override
  void cancel() => _active = false;

  void invokeEvenIfCancelled() => _callback();
}
