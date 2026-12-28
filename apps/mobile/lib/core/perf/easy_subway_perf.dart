import 'dart:developer' as developer;

import 'package:flutter/foundation.dart';

/// profile/release에서도 켤 수 있는 성능 계측 플래그.
///
/// ```bash
/// flutter run --profile --dart-define=EASY_SUBWAY_PERF_LOGS=true
/// ```
const bool easySubwayPerfLogsEnabled = bool.fromEnvironment(
  'EASY_SUBWAY_PERF_LOGS',
);

/// [easySubwayPerfLogsEnabled]일 때만 Timeline 이벤트와 로그를 남긴다.
/// flag가 꺼져 있으면 release 경로에 부작용이 없다.
void easySubwayPerfLog(String message) {
  if (!easySubwayPerfLogsEnabled) {
    return;
  }
  developer.log(message, name: 'EasySubwayPerf');
}

/// Timeline에 동기 구간을 기록한다. flag가 꺼져 있으면 [action]만 실행한다.
T easySubwayPerfTimeSync<T>(String name, T Function() action) {
  if (!easySubwayPerfLogsEnabled) {
    return action();
  }
  final task = developer.TimelineTask()..start(name);
  final sw = Stopwatch()..start();
  try {
    return action();
  } finally {
    sw.stop();
    task.finish(arguments: {'elapsedMicros': sw.elapsedMicroseconds});
    easySubwayPerfLog('$name ${sw.elapsedMicroseconds}µs');
  }
}

/// Timeline에 비동기 구간을 기록한다. flag가 꺼져 있으면 [action]만 실행한다.
Future<T> easySubwayPerfTimeAsync<T>(
  String name,
  Future<T> Function() action,
) async {
  if (!easySubwayPerfLogsEnabled) {
    return action();
  }
  final task = developer.TimelineTask()..start(name);
  final sw = Stopwatch()..start();
  try {
    return await action();
  } finally {
    sw.stop();
    task.finish(arguments: {'elapsedMicros': sw.elapsedMicroseconds});
    easySubwayPerfLog('$name ${sw.elapsedMicroseconds}µs');
  }
}

/// 콜드 스타트 구간 계측 1건의 불변 스냅샷.
@immutable
final class EasySubwayStartupSpan {
  const EasySubwayStartupSpan({
    required this.phase,
    required this.elapsedMicros,
    required this.sinceMainMicros,
    this.details = const <String, String>{},
  });

  final String phase;
  final int elapsedMicros;
  final int sinceMainMicros;
  final Map<String, String> details;

  double get elapsedMs => elapsedMicros / 1000.0;
  double get sinceMainMs => sinceMainMicros / 1000.0;

  String toLogLine() {
    final buffer = StringBuffer('easySubwayStartup ')
      ..write('phase=$phase ')
      ..write('elapsedMs=${elapsedMs.toStringAsFixed(2)} ')
      ..write('sinceMainMs=${sinceMainMs.toStringAsFixed(2)}');
    if (details.isNotEmpty) {
      final keys = details.keys.toList()..sort();
      for (final key in keys) {
        buffer.write(' $key=${details[key]}');
      }
    }
    return buffer.toString();
  }
}

/// 앱 콜드 스타트(`main()` 진입 → 첫 프레임 → 첫 정보 표시) 구간 계측기.
///
/// profile 빌드(`kProfileMode`) 또는 `--dart-define=EASY_SUBWAY_PERF_LOGS=true`
/// (단 release 제외)일 때만 logcat/Timeline에 구조화 라인을 남긴다.
/// release 빌드(`kReleaseMode`)에서는 완전 no-op이라 프로덕션 오버헤드가 없다.
class EasySubwayStartupTracker {
  bool _debugForceEnabled = false;
  Stopwatch? _sessionStopwatch;
  bool _firstFrameRecorded = false;
  bool _firstInfoDisplayedRecorded = false;
  final List<EasySubwayStartupSpan> _spans = <EasySubwayStartupSpan>[];

  bool get _emitLogLines =>
      !kReleaseMode && (kProfileMode || easySubwayPerfLogsEnabled);

  bool get isEnabled => _emitLogLines || _debugForceEnabled;

  List<EasySubwayStartupSpan> get spans =>
      List<EasySubwayStartupSpan>.unmodifiable(_spans);

  bool get hasFirstInfoDisplayed => _firstInfoDisplayedRecorded;

  /// 테스트에서만 메모리 내 콜드 스타트 스팬 수집을 강제한다.
  @visibleForTesting
  void setDebugForceEnabled(bool enabled) {
    _debugForceEnabled = enabled;
  }

  /// 테스트 간 상태 격리용 초기화.
  @visibleForTesting
  void resetForTest() {
    _sessionStopwatch = null;
    _firstFrameRecorded = false;
    _firstInfoDisplayedRecorded = false;
    _spans.clear();
  }

  /// `main()` 진입 시점에 새 콜드 스타트 세션을 시작한다.
  void startSession() {
    if (!isEnabled) {
      return;
    }
    _spans.clear();
    _firstFrameRecorded = false;
    _firstInfoDisplayedRecorded = false;
    _sessionStopwatch = Stopwatch()..start();
    _recordSpan(
      phase: 'main_start',
      elapsedMicros: 0,
      sinceMainMicros: 0,
      details: const <String, String>{},
    );
  }

  /// 단발 마커(예: `run_app`)를 현재 세션 경과 시각으로 남긴다.
  void recordMark(
    String phase, {
    Map<String, String> details = const <String, String>{},
  }) {
    if (!isEnabled) {
      return;
    }
    final sinceMainMicros = _ensureSessionStopwatch().elapsedMicroseconds;
    _recordSpan(
      phase: phase,
      elapsedMicros: 0,
      sinceMainMicros: sinceMainMicros,
      details: details,
    );
  }

  /// 첫 프레임 완료 시점을 세션당 1회 기록한다.
  void recordFirstFrameOnce() {
    if (!isEnabled || _firstFrameRecorded) {
      return;
    }
    _firstFrameRecorded = true;
    recordMark('first_frame');
  }

  /// 첫 실제 정보 표시(노선도 첫 렌더 또는 온보딩 시작 화면 첫 렌더)를 세션당 1회 기록한다.
  void recordFirstInfoDisplayedOnce({required String surface}) {
    if (!isEnabled || _firstInfoDisplayedRecorded) {
      return;
    }
    _firstInfoDisplayedRecorded = true;
    recordMark(
      'first_info_displayed',
      details: <String, String>{'surface': surface},
    );
  }

  /// 동기 초기화 구간을 측정한다. 비활성 시 [action]만 직접 호출한다.
  T measureSync<T>(
    String phase,
    T Function() action, {
    Map<String, String> details = const <String, String>{},
  }) {
    if (!isEnabled) {
      return action();
    }
    final session = _ensureSessionStopwatch();
    final task = _emitLogLines
        ? (developer.TimelineTask()..start('startup.$phase'))
        : null;
    final sw = Stopwatch()..start();
    try {
      return action();
    } finally {
      sw.stop();
      final elapsedMicros = sw.elapsedMicroseconds;
      final sinceMainMicros = session.elapsedMicroseconds;
      task?.finish(
        arguments: <String, Object>{
          'elapsedMicros': elapsedMicros,
          'sinceMainMicros': sinceMainMicros,
        },
      );
      _recordSpan(
        phase: phase,
        elapsedMicros: elapsedMicros,
        sinceMainMicros: sinceMainMicros,
        details: details,
      );
    }
  }

  /// 비동기 초기화 구간을 측정한다. 비활성 시 [action]만 직접 실행한다.
  Future<T> measureAsync<T>(
    String phase,
    Future<T> Function() action, {
    Map<String, String> details = const <String, String>{},
  }) async {
    if (!isEnabled) {
      return action();
    }
    final session = _ensureSessionStopwatch();
    final task = _emitLogLines
        ? (developer.TimelineTask()..start('startup.$phase'))
        : null;
    final sw = Stopwatch()..start();
    try {
      return await action();
    } finally {
      sw.stop();
      final elapsedMicros = sw.elapsedMicroseconds;
      final sinceMainMicros = session.elapsedMicroseconds;
      task?.finish(
        arguments: <String, Object>{
          'elapsedMicros': elapsedMicros,
          'sinceMainMicros': sinceMainMicros,
        },
      );
      _recordSpan(
        phase: phase,
        elapsedMicros: elapsedMicros,
        sinceMainMicros: sinceMainMicros,
        details: details,
      );
    }
  }

  EasySubwayStartupSpan? lastSpan(String phase) {
    for (var i = _spans.length - 1; i >= 0; i--) {
      if (_spans[i].phase == phase) {
        return _spans[i];
      }
    }
    return null;
  }

  Stopwatch _ensureSessionStopwatch() {
    return _sessionStopwatch ??= (Stopwatch()..start());
  }

  void _recordSpan({
    required String phase,
    required int elapsedMicros,
    required int sinceMainMicros,
    required Map<String, String> details,
  }) {
    final span = EasySubwayStartupSpan(
      phase: phase,
      elapsedMicros: elapsedMicros,
      sinceMainMicros: sinceMainMicros,
      details: details.isEmpty
          ? const <String, String>{}
          : Map<String, String>.unmodifiable(details),
    );
    _spans.add(span);
    if (_emitLogLines) {
      debugPrintSynchronously(span.toLogLine());
    }
  }
}

/// 프로세스 전역 콜드 스타트 계측 인스턴스.
final EasySubwayStartupTracker easySubwayStartupTracker =
    EasySubwayStartupTracker();
