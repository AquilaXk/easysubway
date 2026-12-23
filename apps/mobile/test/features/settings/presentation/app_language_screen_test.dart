import 'package:easysubway_mobile/app/app_locale_host.dart';
import 'package:easysubway_mobile/core/l10n/app_locale_preference.dart';
import 'package:easysubway_mobile/core/l10n/app_localization_foundation.dart';
import 'package:easysubway_mobile/features/settings/presentation/app_language_screen.dart';
import 'package:easysubway_mobile/generated/l10n/app_localizations.dart';
import 'package:easysubway_mobile/mobile_error_reporter.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../../support/korean_test_font.dart';

class _FailingWriteStore implements AppLocalePreferenceStore {
  AppLocaleMode mode = AppLocaleMode.system;

  @override
  Future<AppLocaleMode> readMode() async => mode;

  @override
  Future<void> writeMode(AppLocaleMode mode) async {
    throw StateError('write failed');
  }
}

Widget _buildHost(AppLocaleController controller) {
  return AppLocaleHost(
    controller: controller,
    builder: (context, controller) => MaterialApp(
      locale: controller.locale,
      supportedLocales: AppLocalePolicy.supportedLocales,
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      theme: ThemeData(useMaterial3: true, fontFamily: 'NanumGothic'),
      home: AppLanguageScreen(controller: controller),
    ),
  );
}

void main() {
  setUpAll(loadKoreanTestFont);

  testWidgets('언어 선택 화면은 시스템 따르기와 4개 언어를 선택 목록으로 보여 준다', (tester) async {
    final controller = AppLocaleController(
      store: MemoryAppLocalePreferenceStore(),
      systemLocalesProvider: () => const [Locale('ko', 'KR')],
    );
    addTearDown(controller.dispose);

    await tester.pumpWidget(_buildHost(controller));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('languageSettingsScreen')), findsOneWidget);
    expect(find.text('언어'), findsOneWidget);
    expect(find.text('시스템 언어 따르기'), findsOneWidget);
    expect(find.text('한국어'), findsOneWidget);
    expect(find.text('English'), findsOneWidget);
    expect(find.text('日本語'), findsOneWidget);
    expect(find.text('中文 (简体)'), findsOneWidget);
    expect(find.textContaining('현재 표시 언어: 한국어'), findsOneWidget);
  });

  testWidgets('선택 즉시 앱 언어가 바뀌고 저장되며 재실행 시 복원된다', (tester) async {
    final store = MemoryAppLocalePreferenceStore();
    final controller = AppLocaleController(
      store: store,
      systemLocalesProvider: () => const [Locale('ko', 'KR')],
    );
    addTearDown(controller.dispose);

    await tester.pumpWidget(_buildHost(controller));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('languageOption-en')));
    await tester.pumpAndSettle();

    expect(controller.mode, AppLocaleMode.english);
    expect(store.mode, AppLocaleMode.english);
    expect(find.text('Language'), findsOneWidget);
    expect(find.text('Follow system language'), findsOneWidget);
    expect(find.textContaining('Currently shown in: English'), findsOneWidget);

    final restored = AppLocaleController(
      store: store,
      initialMode: await store.readMode(),
      systemLocalesProvider: () => const [Locale('ja', 'JP')],
    );
    addTearDown(restored.dispose);
    expect(restored.locale, const Locale('en'));
  });

  testWidgets('선택 항목은 체크 아이콘과 selected 시맨틱으로 상태를 전달한다', (tester) async {
    final controller = AppLocaleController(
      store: MemoryAppLocalePreferenceStore(),
      systemLocalesProvider: () => const [Locale('ko', 'KR')],
    );
    addTearDown(controller.dispose);
    final semantics = tester.ensureSemantics();
    try {
      await tester.pumpWidget(_buildHost(controller));
      await tester.pumpAndSettle();

      final systemTile = find.byKey(const Key('languageOption-system'));
      expect(
        tester.getSemantics(systemTile),
        isSemantics(
          label:
              '시스템 언어 따르기, '
              '기기 언어가 지원 언어면 그 언어로, 아니면 한국어로 표시해요.\n'
              '현재 표시 언어: 한국어',
          isButton: true,
          hasSelectedState: true,
          isSelected: true,
          isInMutuallyExclusiveGroup: true,
          hasTapAction: true,
        ),
      );
      final englishTile = find.byKey(const Key('languageOption-en'));
      expect(
        tester.getSemantics(englishTile),
        isSemantics(
          label: 'English',
          isButton: true,
          hasSelectedState: true,
          isSelected: false,
          isInMutuallyExclusiveGroup: true,
          hasTapAction: true,
        ),
      );

      await tester.tap(englishTile);
      await tester.pumpAndSettle();
      expect(
        tester.getSemantics(englishTile),
        isSemantics(
          label: 'English',
          isButton: true,
          hasSelectedState: true,
          isSelected: true,
          isInMutuallyExclusiveGroup: true,
          hasTapAction: true,
        ),
      );
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('저장 실패 시 이전 언어로 롤백하고 현재 언어로 오류를 알린다', (tester) async {
    final controller = AppLocaleController(
      store: _FailingWriteStore(),
      systemLocalesProvider: () => const [Locale('ko', 'KR')],
    );
    addTearDown(controller.dispose);

    await tester.pumpWidget(_buildHost(controller));
    await tester.pumpAndSettle();

    final reportedErrors = <FlutterErrorDetails>[];
    await runWithMobileErrorReporter(reportedErrors.add, () async {
      await tester.tap(find.byKey(const Key('languageOption-ja')));
      await tester.pumpAndSettle();
    });

    expect(reportedErrors, hasLength(1));
    expect(controller.mode, AppLocaleMode.system);
    expect(controller.locale, const Locale('ko'));
    expect(find.text('언어 설정을 저장하지 못했어요. 이전 언어로 되돌렸어요.'), findsOneWidget);
  });

  testWidgets('320dp·200% 글자에서도 언어 선택 화면이 넘치지 않는다', (tester) async {
    final controller = AppLocaleController(
      store: MemoryAppLocalePreferenceStore(),
      systemLocalesProvider: () => const [Locale('ko', 'KR')],
    );
    addTearDown(controller.dispose);

    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(
      MediaQuery(
        data: const MediaQueryData(
          size: Size(320, 640),
          textScaler: TextScaler.linear(2.0),
        ),
        child: _buildHost(controller),
      ),
    );
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(find.byKey(const Key('languageSettingsScreen')), findsOneWidget);
  });
}
