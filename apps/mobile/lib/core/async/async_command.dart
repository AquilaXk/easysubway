import 'package:flutter/foundation.dart';

/// Exhaustive Dart 3 state machine representing an asynchronous value lifecycle.
sealed class AsyncState<T> {
  const AsyncState();

  bool get isIdle => switch (this) {
    AsyncIdle<T>() => true,
    AsyncLoading<T>() || AsyncData<T>() || AsyncError<T>() => false,
  };

  bool get isLoading => switch (this) {
    AsyncLoading<T>() => true,
    AsyncIdle<T>() || AsyncData<T>() || AsyncError<T>() => false,
  };

  bool get hasData => switch (this) {
    AsyncData<T>() => true,
    AsyncIdle<T>() || AsyncLoading<T>() || AsyncError<T>() => false,
  };

  bool get hasError => switch (this) {
    AsyncError<T>() => true,
    AsyncIdle<T>() || AsyncLoading<T>() || AsyncData<T>() => false,
  };

  T? get valueOrNull => switch (this) {
    AsyncIdle<T>() => null,
    AsyncLoading<T>(:final previousValue) => previousValue,
    AsyncData<T>(:final value) => value,
    AsyncError<T>(:final previousValue) => previousValue,
  };

  Object? get errorOrNull => switch (this) {
    AsyncError<T>(:final error) => error,
    AsyncIdle<T>() || AsyncLoading<T>() || AsyncData<T>() => null,
  };
}

/// Initial state before any execution has started or after [AsyncCommandBase.reset].
final class AsyncIdle<T> extends AsyncState<T> {
  const AsyncIdle();

  @override
  bool operator ==(Object other) => other is AsyncIdle<T>;

  @override
  int get hashCode => runtimeType.hashCode;
}

/// In-flight state while an async action is running, optionally preserving the last value.
final class AsyncLoading<T> extends AsyncState<T> {
  const AsyncLoading({this.previousValue});

  final T? previousValue;

  @override
  bool operator ==(Object other) =>
      other is AsyncLoading<T> && other.previousValue == previousValue;

  @override
  int get hashCode => Object.hash(runtimeType, previousValue);
}

/// Terminal success state holding a non-error result [value].
final class AsyncData<T> extends AsyncState<T> {
  const AsyncData(this.value);

  final T value;

  @override
  bool operator ==(Object other) =>
      other is AsyncData<T> && other.value == value;

  @override
  int get hashCode => Object.hash(runtimeType, value);
}

/// Terminal failure state holding [error], [stackTrace], and optional [previousValue].
final class AsyncError<T> extends AsyncState<T> {
  const AsyncError(this.error, this.stackTrace, {this.previousValue});

  final Object error;
  final StackTrace stackTrace;
  final T? previousValue;

  @override
  bool operator ==(Object other) =>
      other is AsyncError<T> &&
      other.error == error &&
      other.stackTrace == stackTrace &&
      other.previousValue == previousValue;

  @override
  int get hashCode =>
      Object.hash(runtimeType, error, stackTrace, previousValue);
}

/// Controls how overlapping executions of an [AsyncCommandBase] are handled.
enum CommandConcurrencyPolicy {
  /// Drops overlapping calls while an execution is already running.
  dropWhileRunning,

  /// Starts the new call and discards any completion from earlier generations.
  latestOnly,
}

/// Lightweight [ChangeNotifier]-backed async command without external DI/state packages.
abstract class AsyncCommandBase<T> extends ChangeNotifier
    implements ValueListenable<AsyncState<T>> {
  AsyncCommandBase({
    this.concurrency = CommandConcurrencyPolicy.dropWhileRunning,
  });

  final CommandConcurrencyPolicy concurrency;

  AsyncState<T> _state = AsyncIdle<T>();
  int _generation = 0;
  bool _disposed = false;

  @override
  AsyncState<T> get value => _state;

  AsyncState<T> get state => _state;

  bool get isRunning => _state is AsyncLoading<T>;

  /// Resets state to [AsyncIdle] and invalidates any in-flight execution.
  void reset() {
    if (_disposed) {
      return;
    }
    _generation += 1;
    if (_state is AsyncIdle<T>) {
      return;
    }
    _state = AsyncIdle<T>();
    notifyListeners();
  }

  @protected
  Future<AsyncState<T>?> runGuarded(Future<T> Function() action) async {
    if (_disposed) {
      return null;
    }
    if (concurrency == CommandConcurrencyPolicy.dropWhileRunning && isRunning) {
      return null;
    }
    final generation = ++_generation;
    _state = AsyncLoading<T>(previousValue: _state.valueOrNull);
    notifyListeners();

    try {
      final result = await action();
      if (_disposed || generation != _generation) {
        return null;
      }
      final nextState = AsyncData<T>(result);
      _state = nextState;
      notifyListeners();
      return nextState;
    } catch (error, stackTrace) {
      if (_disposed || generation != _generation) {
        return null;
      }
      final nextState = AsyncError<T>(
        error,
        stackTrace,
        previousValue: _state.valueOrNull,
      );
      _state = nextState;
      notifyListeners();
      return nextState;
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _generation += 1;
    super.dispose();
  }
}

/// Zero-argument async command.
final class Command0<T> extends AsyncCommandBase<T> {
  Command0(
    this._action, {
    super.concurrency = CommandConcurrencyPolicy.dropWhileRunning,
  });

  final Future<T> Function() _action;

  Future<AsyncState<T>?> execute() => runGuarded(_action);
}

/// Single-argument async command.
final class Command1<T, A> extends AsyncCommandBase<T> {
  Command1(
    this._action, {
    super.concurrency = CommandConcurrencyPolicy.dropWhileRunning,
  });

  final Future<T> Function(A argument) _action;

  Future<AsyncState<T>?> execute(A argument) =>
      runGuarded(() => _action(argument));
}
