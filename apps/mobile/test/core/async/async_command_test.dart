import 'dart:async';

import 'package:easysubway_mobile/core/async/async_command.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('AsyncState', () {
    test('네 가지 sealed 상태의 getter와 동등성이 결정론적으로 동작한다', () {
      const idle = AsyncIdle<int>();
      const loading = AsyncLoading<int>(previousValue: 10);
      const data = AsyncData<int>(42);
      final stack = StackTrace.current;
      final error = StateError('boom');
      final failed = AsyncError<int>(error, stack, previousValue: 42);

      expect(idle.isIdle, isTrue);
      expect(idle.isLoading, isFalse);
      expect(idle.hasData, isFalse);
      expect(idle.hasError, isFalse);
      expect(idle.valueOrNull, isNull);
      expect(idle.errorOrNull, isNull);
      expect(idle, const AsyncIdle<int>());
      expect(idle.hashCode, const AsyncIdle<int>().hashCode);

      expect(loading.isIdle, isFalse);
      expect(loading.isLoading, isTrue);
      expect(loading.hasData, isFalse);
      expect(loading.hasError, isFalse);
      expect(loading.valueOrNull, 10);
      expect(loading.errorOrNull, isNull);
      expect(loading, const AsyncLoading<int>(previousValue: 10));
      expect(
        loading.hashCode,
        const AsyncLoading<int>(previousValue: 10).hashCode,
      );

      expect(data.isIdle, isFalse);
      expect(data.isLoading, isFalse);
      expect(data.hasData, isTrue);
      expect(data.hasError, isFalse);
      expect(data.valueOrNull, 42);
      expect(data.errorOrNull, isNull);
      expect(data, const AsyncData<int>(42));
      expect(data.hashCode, const AsyncData<int>(42).hashCode);

      expect(failed.isIdle, isFalse);
      expect(failed.isLoading, isFalse);
      expect(failed.hasData, isFalse);
      expect(failed.hasError, isTrue);
      expect(failed.valueOrNull, 42);
      expect(failed.errorOrNull, same(error));
      expect(failed, AsyncError<int>(error, stack, previousValue: 42));
      expect(
        failed.hashCode,
        AsyncError<int>(error, stack, previousValue: 42).hashCode,
      );

      // exhaustive switch가 모든 변형을 컴파일 타임에 커버한다.
      final labels = <AsyncState<int>>[idle, loading, data, failed]
          .map(
            (state) => switch (state) {
              AsyncIdle<int>() => 'idle',
              AsyncLoading<int>(:final previousValue) =>
                'loading:$previousValue',
              AsyncData<int>(:final value) => 'data:$value',
              AsyncError<int>(:final error) => 'error:$error',
            },
          )
          .toList();
      expect(labels, [
        'idle',
        'loading:10',
        'data:42',
        'error:Bad state: boom',
      ]);
    });
  });

  group('Command0', () {
    test('성공·실패·previousValue 보존과 dropWhileRunning 중복 차단을 검증한다', () async {
      final gate = Completer<int>();
      var calls = 0;
      final command = Command0<int>(() {
        calls += 1;
        if (calls == 1) {
          return gate.future;
        }
        throw StateError('second failed');
      });
      final states = <AsyncState<int>>[];
      command.addListener(() => states.add(command.value));

      expect(command.state, const AsyncIdle<int>());
      expect(command.isRunning, isFalse);

      final first = command.execute();
      expect(command.isRunning, isTrue);
      // 실행 중 재호출은 dropWhileRunning 정책으로 무시된다.
      expect(await command.execute(), isNull);
      expect(calls, 1);

      gate.complete(7);
      final firstResult = await first;
      expect(firstResult, const AsyncData<int>(7));
      expect(command.state, const AsyncData<int>(7));

      final secondResult = await command.execute();
      expect(secondResult, isA<AsyncError<int>>());
      expect(command.state.hasError, isTrue);
      expect(command.state.valueOrNull, 7);
      expect(command.state.errorOrNull, isA<StateError>());
      expect(states.length, 4);

      command.reset();
      expect(command.state, const AsyncIdle<int>());
      // 이미 idle이면 중복 알림을 보내지 않는다.
      final countAfterReset = states.length;
      command.reset();
      expect(states.length, countAfterReset);

      command.dispose();
      // dispose 이후 reset과 execute는 예외 없이 무시된다.
      command.reset();
      expect(await command.execute(), isNull);
    });
  });

  group('Command1', () {
    test('latestOnly 정책은 늦게 도착한 이전 세대 성공·오류를 모두 폐기한다', () async {
      final firstGate = Completer<String>();
      final secondGate = Completer<String>();
      final thirdGate = Completer<String>();
      final command = Command1<String, String>(
        (arg) => switch (arg) {
          'first' => firstGate.future,
          'second' => secondGate.future,
          _ => thirdGate.future,
        },
        concurrency: CommandConcurrencyPolicy.latestOnly,
      );

      final firstRun = command.execute('first');
      final secondRun = command.execute('second');

      secondGate.complete('fresh');
      expect(await secondRun, const AsyncData<String>('fresh'));
      expect(command.state, const AsyncData<String>('fresh'));

      // 이전 세대 완료는 무시된다.
      firstGate.complete('stale');
      expect(await firstRun, isNull);
      expect(command.state, const AsyncData<String>('fresh'));

      // 이전 세대 실패도 reset·새 세대 이후에는 무시된다.
      final thirdRun = command.execute('third');
      command.reset();
      thirdGate.completeError(StateError('stale error'));
      expect(await thirdRun, isNull);
      expect(command.state, const AsyncIdle<String>());
      command.dispose();
    });

    test('실행 중 dispose되면 완료 후 notifyListeners를 호출하지 않는다', () async {
      final gate = Completer<String>();
      final command = Command1<String, int>((_) => gate.future);
      var notifications = 0;
      command.addListener(() => notifications += 1);

      final pending = command.execute(1);
      expect(notifications, 1);
      command.dispose();
      gate.complete('late');

      expect(await pending, isNull);
      expect(notifications, 1);
    });
  });
}
