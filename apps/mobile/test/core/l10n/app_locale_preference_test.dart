import 'package:drift/drift.dart' show Variable;
import 'package:easysubway_mobile/core/database/user/user_database.dart'
    as user_db;
import 'package:easysubway_mobile/core/l10n/app_locale_preference.dart';
import 'package:easysubway_mobile/core/l10n/app_localization_foundation.dart';
import 'package:easysubway_mobile/features/settings/data/drift_app_locale_preference_store.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

class _FailingStore implements AppLocalePreferenceStore {
  AppLocaleMode mode = AppLocaleMode.system;
  int writes = 0;

  @override
  Future<AppLocaleMode> readMode() async => mode;

  @override
  Future<void> writeMode(AppLocaleMode mode) async {
    writes++;
    throw StateError('write failed');
  }
}

void main() {
  group('AppLocaleMode 저장 값', () {
    test('지원 모드 5종을 저장 문자열로 왕복하고 미지 값은 system으로 폴백한다', () {
      expect(AppLocaleMode.system.storageValue, 'system');
      expect(AppLocaleMode.korean.storageValue, 'ko');
      expect(AppLocaleMode.english.storageValue, 'en');
      expect(AppLocaleMode.japanese.storageValue, 'ja');
      expect(AppLocaleMode.chineseSimplified.storageValue, 'zh');
      for (final mode in AppLocaleMode.values) {
        expect(AppLocaleMode.fromStorageValue(mode.storageValue), mode);
      }
      expect(AppLocaleMode.fromStorageValue(null), AppLocaleMode.system);
      expect(AppLocaleMode.fromStorageValue(''), AppLocaleMode.system);
      expect(AppLocaleMode.fromStorageValue('fr'), AppLocaleMode.system);
    });
  });

  group('AppLocaleController 시스템 자동·사용자 우선', () {
    test('저장 선택이 없으면 시스템 로케일을 순서대로 해석하고 미지원이면 한국어다', () {
      List<Locale> locales = const [Locale('ja', 'JP')];
      final controller = AppLocaleController(
        store: MemoryAppLocalePreferenceStore(),
        systemLocalesProvider: () => locales,
      );
      addTearDown(controller.dispose);

      expect(controller.mode, AppLocaleMode.system);
      expect(controller.locale, const Locale('ja'));
      expect(controller.resolvedLocale, SupportedAppLocale.ja);

      locales = const [Locale('zh', 'CN'), Locale('en', 'US')];
      controller.handleSystemLocalesChanged();
      expect(controller.locale, const Locale('zh'));

      locales = const [Locale('fr', 'FR'), Locale('de', 'DE')];
      controller.handleSystemLocalesChanged();
      expect(controller.locale, const Locale('ko'));

      locales = const [Locale('zh', 'TW')];
      controller.handleSystemLocalesChanged();
      expect(controller.locale, const Locale('ko'));
    });

    test('사용자가 고른 언어는 시스템 로케일보다 우선하고 저장된다', () async {
      final store = MemoryAppLocalePreferenceStore();
      List<Locale> locales = const [Locale('ko', 'KR')];
      final controller = AppLocaleController(
        store: store,
        systemLocalesProvider: () => locales,
      );
      addTearDown(controller.dispose);

      await controller.setMode(AppLocaleMode.english);
      expect(controller.mode, AppLocaleMode.english);
      expect(controller.locale, const Locale('en'));
      expect(store.mode, AppLocaleMode.english);

      locales = const [Locale('ja', 'JP')];
      controller.handleSystemLocalesChanged();
      expect(controller.locale, const Locale('en'));

      final restored = AppLocaleController(
        store: store,
        initialMode: await store.readMode(),
        systemLocalesProvider: () => locales,
      );
      addTearDown(restored.dispose);
      expect(restored.mode, AppLocaleMode.english);
      expect(restored.locale, const Locale('en'));
    });

    test('저장 실패 시 이전 모드와 로케일로 롤백한다', () async {
      final store = _FailingStore();
      final controller = AppLocaleController(
        store: store,
        systemLocalesProvider: () => const [Locale('ko', 'KR')],
      );
      addTearDown(controller.dispose);

      await expectLater(
        controller.setMode(AppLocaleMode.japanese),
        throwsStateError,
      );
      expect(controller.mode, AppLocaleMode.system);
      expect(controller.locale, const Locale('ko'));
      expect(store.writes, 1);
    });
  });

  group('DriftAppLocalePreferenceStore', () {
    late user_db.UserDatabase database;
    late DriftAppLocalePreferenceStore store;

    setUp(() async {
      database = user_db.UserDatabase.memory();
      store = DriftAppLocalePreferenceStore(userDatabase: database);
    });

    tearDown(() async {
      await database.close();
    });

    test('선택 모드를 app_preferences에 저장하고 다시 읽는다', () async {
      expect(await store.readMode(), AppLocaleMode.system);
      await store.writeMode(AppLocaleMode.japanese);
      await store.writeMode(AppLocaleMode.chineseSimplified);
      expect(await store.readMode(), AppLocaleMode.chineseSimplified);
      final rows = await database
          .customSelect(
            'SELECT key, value FROM app_preferences WHERE key = ?',
            variables: const [Variable<String>(appLocalePreferenceKey)],
          )
          .get();
      expect(rows, hasLength(1));
      expect(rows.single.read<String>('value'), 'zh');
    });

    test('알 수 없는 저장 값은 system으로 해석한다', () async {
      await database.customStatement(
        "INSERT INTO app_preferences (key, value, updated_at) "
        "VALUES (?, ?, 1750000000)",
        [appLocalePreferenceKey, 'fr'],
      );
      expect(await store.readMode(), AppLocaleMode.system);
    });
  });
}
