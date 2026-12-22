import 'package:flutter/widgets.dart';

import 'app_localization_foundation.dart';

/// 앱 표시 언어 선택 모드. `system`은 기기 로케일을 따르고, 나머지는 저장된
/// 명시 선택을 시스템 로케일보다 우선한다.
enum AppLocaleMode {
  system('system', null),
  korean('ko', SupportedAppLocale.ko),
  english('en', SupportedAppLocale.en),
  japanese('ja', SupportedAppLocale.ja),
  chineseSimplified('zh', SupportedAppLocale.zh);

  const AppLocaleMode(this.storageValue, this.explicitLocale);

  final String storageValue;
  final SupportedAppLocale? explicitLocale;

  static AppLocaleMode fromStorageValue(String? value) {
    final normalized = value?.trim().toLowerCase();
    for (final mode in values) {
      if (mode.storageValue == normalized) {
        return mode;
      }
    }
    return AppLocaleMode.system;
  }
}

/// 언어 선택을 영속 저장하는 경계. 구현은 user DB의 `app_preferences`를 쓴다.
abstract interface class AppLocalePreferenceStore {
  Future<AppLocaleMode> readMode();

  Future<void> writeMode(AppLocaleMode mode);
}

/// 테스트·프리뷰용 메모리 저장소.
class MemoryAppLocalePreferenceStore implements AppLocalePreferenceStore {
  MemoryAppLocalePreferenceStore([this.mode = AppLocaleMode.system]);

  AppLocaleMode mode;

  @override
  Future<AppLocaleMode> readMode() async => mode;

  @override
  Future<void> writeMode(AppLocaleMode mode) async {
    this.mode = mode;
  }
}

/// 앱 루트 로케일 상태. 저장된 선택을 우선하고, 시스템 모드에서는 기기
/// 로케일 목록을 해석해 지원 언어가 없으면 한국어로 폴백한다.
class AppLocaleController extends ChangeNotifier {
  AppLocaleController({
    required this.store,
    AppLocaleMode initialMode = AppLocaleMode.system,
    this.systemLocalesProvider,
  }) : _mode = initialMode {
    _resolved = resolvedLocale;
  }

  factory AppLocaleController.inMemory({
    AppLocaleMode initialMode = AppLocaleMode.system,
    List<Locale> Function()? systemLocalesProvider,
  }) {
    return AppLocaleController(
      store: MemoryAppLocalePreferenceStore(initialMode),
      initialMode: initialMode,
      systemLocalesProvider: systemLocalesProvider,
    );
  }

  final AppLocalePreferenceStore store;
  final List<Locale> Function()? systemLocalesProvider;

  AppLocaleMode _mode;
  SupportedAppLocale _resolved = AppLocalePolicy.defaultFallbackLocale;

  AppLocaleMode get mode => _mode;

  SupportedAppLocale get resolvedLocale {
    final explicit = _mode.explicitLocale;
    if (explicit != null) {
      return explicit;
    }
    return AppLocalePolicy.resolveSystemLocales(_readSystemLocales());
  }

  Locale get locale => resolvedLocale.locale;

  List<Locale> _readSystemLocales() {
    final provider = systemLocalesProvider;
    if (provider != null) {
      return provider();
    }
    return WidgetsBinding.instance.platformDispatcher.locales;
  }

  void _refreshResolved({required bool notify}) {
    final next = resolvedLocale;
    if (next == _resolved) {
      return;
    }
    _resolved = next;
    if (notify) {
      notifyListeners();
    }
  }

  /// 시스템 로케일이 바뀌었을 때 시스템 모드에서만 즉시 재해석한다.
  void handleSystemLocalesChanged() {
    if (_mode != AppLocaleMode.system) {
      return;
    }
    _refreshResolved(notify: true);
  }

  /// 선택을 즉시 반영하고 저장한다. 저장 실패 시 이전 모드로 롤백한 뒤 예외를
  /// 다시 던진다.
  Future<void> setMode(AppLocaleMode nextMode) async {
    if (nextMode == _mode) {
      return;
    }
    final previousMode = _mode;
    final previousResolved = _resolved;
    _mode = nextMode;
    _refreshResolved(notify: true);
    // 저장 전에 해석 결과가 바뀌지 않은 경우(예: 시스템 ko → ko)도 UI 갱신.
    if (_resolved == previousResolved) {
      notifyListeners();
    }
    try {
      await store.writeMode(nextMode);
    } catch (_) {
      _mode = previousMode;
      _resolved = previousResolved;
      notifyListeners();
      rethrow;
    }
  }
}

/// 앱 트리 어디서든 [AppLocaleController]를 읽는 스코프.
class AppLocaleScope extends InheritedNotifier<AppLocaleController> {
  const AppLocaleScope({
    required AppLocaleController controller,
    required super.child,
    super.key,
  }) : super(notifier: controller);

  static AppLocaleController? maybeOf(BuildContext context) {
    return context
        .dependOnInheritedWidgetOfExactType<AppLocaleScope>()
        ?.notifier;
  }

  static AppLocaleController of(BuildContext context) {
    final controller = maybeOf(context);
    if (controller == null) {
      throw FlutterError(
        'AppLocaleScope.of() was called without an AppLocaleScope ancestor.',
      );
    }
    return controller;
  }
}
