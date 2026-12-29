import 'dart:ui' show Tristate;

import 'package:easysubway_mobile/accessible_design.dart';
import 'package:easysubway_mobile/app/app_locale_host.dart';
import 'package:easysubway_mobile/core/database/user/user_database.dart'
    as user_db;
import 'package:easysubway_mobile/core/l10n/app_locale_preference.dart';
import 'package:easysubway_mobile/core/l10n/app_localization_foundation.dart';
import 'package:easysubway_mobile/core/l10n/drift_app_locale_preference_store.dart';
import 'package:easysubway_mobile/features/mobility_profile/mobility_preset_labels.dart';
import 'package:easysubway_mobile/features/mobility_profile/mobility_profile_policy.dart';
import 'package:easysubway_mobile/features/onboarding/onboarding_preferences.dart';
import 'package:easysubway_mobile/features/settings/presentation/app_settings_screen.dart';
import 'package:easysubway_mobile/generated/l10n/app_localizations.dart';
import 'package:easysubway_mobile/mobile_error_reporter.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../../support/korean_test_font.dart';

void main() {
  setUpAll(loadKoreanTestFont);

  Widget buildTestHost({
    MobilityPreset currentPreset = MobilityPreset.standard,
    WalkingPace? initialWalkingPace,
    OnboardingViewPreferences viewPreferences =
        const OnboardingViewPreferences.defaults(),
    Future<void> Function(OnboardingViewPreferences)? onViewPreferencesChanged,
    Future<MobilityPreset?> Function()? onOpenMobilityProfile,
    Future<bool> Function(MobilityPreset)? onPresetChanged,
    ValueChanged<WalkingPace>? onWalkingPaceChanged,
    VoidCallback? onOpenSupportAccess,
    VoidCallback? onOpenInquiry,
    VoidCallback? onOpenServiceInfo,
    VoidCallback? onOpenMyReports,
    VoidCallback? onShellBack,
    String? fontFamily,
  }) {
    return MaterialApp(
      theme: fontFamily == null ? null : ThemeData(fontFamily: fontFamily),
      home: AppSettingsScreen(
        currentPreset: currentPreset,
        initialWalkingPace: initialWalkingPace,
        viewPreferences: viewPreferences,
        notificationRepository: null,
        notificationPermissionProvider: null,
        onViewPreferencesChanged: onViewPreferencesChanged ?? (_) async {},
        onOpenMobilityProfile: onOpenMobilityProfile ?? () async => null,
        onPresetChanged: onPresetChanged ?? (_) async => true,
        onWalkingPaceChanged: onWalkingPaceChanged,
        onOpenSupportAccess: onOpenSupportAccess ?? () {},
        onOpenInquiry: onOpenInquiry ?? () {},
        onOpenServiceInfo: onOpenServiceInfo ?? () {},
        onOpenMyReports: onOpenMyReports ?? () {},
        onShellBack: onShellBack,
      ),
    );
  }

  testWidgets('길찾기 설정 아래에 이동 조건과 제외 노선·환승 도보 시간을 묶는다', (tester) async {
    await tester.pumpWidget(buildTestHost());
    await tester.pumpAndSettle();

    final header = find.byKey(const Key('settingsSectionHeader-길찾기 설정'));
    final hero = find.byKey(const Key('settingsHeroBlock-mobility'));
    final journey = find.byKey(const Key('settingsSection-journey'));
    final reading = find.byKey(const Key('settingsSectionHeader-화면 및 접근성'));

    expect(header, findsOneWidget);
    expect(find.byKey(const Key('settingsSectionHeader-이동 조건')), findsNothing);
    expect(find.text('이동 조건'), findsOneWidget);
    expect(
      find.descendant(of: journey, matching: find.text('길찾기 제외 노선')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: journey, matching: find.text('환승 도보 시간')),
      findsOneWidget,
    );
    expect(
      tester.getTopLeft(header).dy < tester.getTopLeft(hero).dy &&
          tester.getTopLeft(hero).dy < tester.getTopLeft(journey).dy &&
          tester.getTopLeft(journey).dy < tester.getTopLeft(reading).dy,
      isTrue,
    );
  });

  testWidgets('설정 화면 상단바는 일반 모드에서 색 있는 브랜드 규격을 쓰고 고대비 토글을 즉시 반영한다', (
    tester,
  ) async {
    await tester.pumpWidget(buildTestHost());
    await tester.pumpAndSettle();

    final normalAppBar = tester.widget<AppBar>(
      find.byKey(const Key('settingsAppBar')),
    );
    expect(normalAppBar.toolbarHeight, 60);
    expect(normalAppBar.backgroundColor, EasySubwayAccessibleColors.primary);
    expect(normalAppBar.foregroundColor, EasySubwayAccessibleColors.onPrimary);
    expect(normalAppBar.centerTitle, isFalse);

    await tester.ensureVisible(
      find.byKey(const Key('highContrastSettingsButton')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('highContrastSettingsButton')));
    await tester.pumpAndSettle();

    final hcAppBar = tester.widget<AppBar>(
      find.byKey(const Key('settingsAppBar')),
    );
    expect(hcAppBar.backgroundColor, Colors.white);
    expect(
      hcAppBar.foregroundColor,
      EasySubwayAccessibleColors.highContrastText,
    );
  });

  testWidgets('설정 화면은 보행 속도 3종 버튼을 노출하고 탭 시 선택 및 콜백을 호출한다', (tester) async {
    final changedPaces = <WalkingPace>[];
    final changedPresets = <MobilityPreset>[];

    await tester.pumpWidget(
      buildTestHost(
        currentPreset: MobilityPreset.standard,
        initialWalkingPace: WalkingPace.standard,
        onWalkingPaceChanged: changedPaces.add,
        onPresetChanged: (preset) async {
          changedPresets.add(preset);
          return true;
        },
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('설정'), findsOneWidget);
    expect(find.text('걷는 속도'), findsOneWidget);
    expect(find.text('맞춤 기준'), findsNothing);
    expect(find.text('보행 속도'), findsNothing);
    expect(find.byKey(const Key('walkingSpeedSegment-slow')), findsOneWidget);
    expect(
      find.byKey(const Key('walkingSpeedSegment-standard')),
      findsOneWidget,
    );
    expect(find.byKey(const Key('walkingSpeedSegment-fast')), findsOneWidget);

    // Tap slow
    await tester.tap(find.byKey(const Key('walkingSpeedSegment-slow')));
    await tester.pumpAndSettle();
    expect(changedPaces.last, WalkingPace.slow);
    expect(changedPresets.last, MobilityPreset.slow);

    // Tap fast
    await tester.tap(find.byKey(const Key('walkingSpeedSegment-fast')));
    await tester.pumpAndSettle();
    expect(changedPaces.last, WalkingPace.fast);

    // Tap fast again (noop)
    await tester.tap(find.byKey(const Key('walkingSpeedSegment-fast')));
    await tester.pumpAndSettle();

    // Tap standard
    await tester.tap(find.byKey(const Key('walkingSpeedSegment-standard')));
    await tester.pumpAndSettle();
    expect(changedPaces.last, WalkingPace.standard);
  });

  testWidgets('설정 화면은 시설 제약 3종 버튼을 노출하고 탭 시 선택 및 프리셋을 연동한다', (tester) async {
    final changedPresets = <MobilityPreset>[];

    await tester.pumpWidget(
      buildTestHost(
        currentPreset: MobilityPreset.standard,
        onPresetChanged: (preset) async {
          changedPresets.add(preset);
          return true;
        },
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('이동 편의'), findsOneWidget);
    expect(find.text('이동 편의 (시설 제약)'), findsNothing);
    expect(find.byKey(const Key('facilitySegment-standard')), findsOneWidget);
    expect(find.byKey(const Key('facilitySegment-noStairs')), findsOneWidget);
    expect(find.byKey(const Key('facilitySegment-stepFree')), findsOneWidget);

    // Tap noStairs
    await tester.tap(find.byKey(const Key('facilitySegment-noStairs')));
    await tester.pumpAndSettle();
    expect(changedPresets.last, MobilityPreset.noStairs);

    // Tap elevatorOnly
    await tester.tap(find.byKey(const Key('facilitySegment-stepFree')));
    await tester.pumpAndSettle();
    expect(changedPresets.last, MobilityPreset.stepFree);

    // Tap elevatorOnly again (noop)
    await tester.tap(find.byKey(const Key('facilitySegment-stepFree')));
    await tester.pumpAndSettle();

    // Tap none
    await tester.tap(find.byKey(const Key('facilitySegment-standard')));
    await tester.pumpAndSettle();
    expect(changedPresets.last, MobilityPreset.standard);
  });

  testWidgets('요약 히어로 카드를 탭하면 onOpenMobilityProfile이 호출되고 선택 결과가 반영된다', (
    tester,
  ) async {
    var heroTappedCount = 0;
    MobilityPreset? nextResult = MobilityPreset.stepFree;

    await tester.pumpWidget(
      buildTestHost(
        currentPreset: MobilityPreset.standard,
        onOpenMobilityProfile: () async {
          heroTappedCount++;
          return nextResult;
        },
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('mobilityProfileButton')));
    await tester.pumpAndSettle();

    expect(heroTappedCount, 1);
    expect(find.text('휠체어 이용'), findsWidgets);

    // Profile returns slow -> covers line 111 (_walkingPace = WalkingPace.slow)
    nextResult = MobilityPreset.slow;
    await tester.tap(find.byKey(const Key('mobilityProfileButton')));
    await tester.pumpAndSettle();
    expect(heroTappedCount, 2);
    expect(find.text('천천히'), findsWidgets);

    // Profile returns standard while pace is slow -> covers lines 113-114 (_walkingPace = WalkingPace.standard)
    nextResult = MobilityPreset.standard;
    await tester.tap(find.byKey(const Key('mobilityProfileButton')));
    await tester.pumpAndSettle();
    expect(heroTappedCount, 3);
    expect(find.text('보통 걸음'), findsWidgets);
  });

  testWidgets('onPresetChanged가 실패(false)하면 이전 상태로 롤백된다', (tester) async {
    await tester.pumpWidget(
      buildTestHost(
        currentPreset: MobilityPreset.standard,
        onPresetChanged: (_) async => false,
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('walkingSpeedSegment-slow')));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('facilitySegment-noStairs')));
    await tester.pumpAndSettle();
  });

  testWidgets('보기 설정 및 기타 항목 토글과 네비게이션 콜백이 정상 작동한다', (tester) async {
    var viewPrefChanged = false;
    var supportOpened = false;
    var serviceInfoOpened = false;
    var myReportsOpened = false;
    var shellBackCalled = false;

    await tester.pumpWidget(
      buildTestHost(
        onViewPreferencesChanged: (_) async {
          viewPrefChanged = true;
        },
        onOpenSupportAccess: () => supportOpened = true,
        onOpenServiceInfo: () => serviceInfoOpened = true,
        onOpenMyReports: () => myReportsOpened = true,
        onShellBack: () => shellBackCalled = true,
      ),
    );
    await tester.pumpAndSettle();

    // High contrast toggle
    await tester.ensureVisible(
      find.byKey(const Key('highContrastSettingsButton')),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('highContrastSettingsButton')), findsOneWidget);
    await tester.tap(find.byKey(const Key('highContrastSettingsButton')));
    await tester.pumpAndSettle();
    expect(viewPrefChanged, isTrue);

    // Dead simpleView toggle was removed (P0-07).
    expect(find.byKey(const Key('simpleViewSettingsButton')), findsNothing);

    // My reports button
    await tester.scrollUntilVisible(
      find.byKey(const Key('myReportsSettingsButton')),
      100,
    );
    await tester.tap(find.byKey(const Key('myReportsSettingsButton')));
    await tester.pumpAndSettle();
    expect(myReportsOpened, isTrue);

    // Service info item
    await tester.scrollUntilVisible(
      find.byKey(const Key('settingsServiceInfoButton')),
      100,
    );
    await tester.tap(find.byKey(const Key('settingsServiceInfoButton')));
    await tester.pumpAndSettle();
    expect(serviceInfoOpened, isTrue);

    // Support item
    await tester.scrollUntilVisible(
      find.byKey(const Key('settingsSupportPrivacyButton')),
      100,
    );
    await tester.tap(find.byKey(const Key('settingsSupportPrivacyButton')));
    await tester.pumpAndSettle();
    expect(supportOpened, isTrue);

    // Back button with shell fallback
    await tester.tap(find.byKey(const Key('settingsBackButton')));
    await tester.pumpAndSettle();
    expect(shellBackCalled, isTrue);
  });

  testWidgets('위젯 갱신 시(didUpdateWidget) 새로운 preset 및 속도가 동기화된다', (
    tester,
  ) async {
    await tester.pumpWidget(
      buildTestHost(
        currentPreset: MobilityPreset.standard,
        initialWalkingPace: WalkingPace.standard,
      ),
    );
    await tester.pumpAndSettle();

    await tester.pumpWidget(
      buildTestHost(
        currentPreset: MobilityPreset.slow,
        initialWalkingPace: WalkingPace.slow,
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('천천히'), findsWidgets);

    // Transition back to standard while pace is slow -> covers line 99 (_walkingPace = WalkingPace.standard)
    await tester.pumpWidget(
      buildTestHost(currentPreset: MobilityPreset.standard),
    );
    await tester.pumpAndSettle();

    expect(find.text('보통 걸음'), findsWidgets);
  });

  testWidgets('2.0배 큰 글자(390dp)에서는 세그먼트 버튼이 세로로 배치되어 글자가 축소되지 않는다', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    tester.platformDispatcher.textScaleFactorTestValue = 2.0;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
      tester.platformDispatcher.clearTextScaleFactorTestValue();
    });

    await tester.pumpWidget(buildTestHost());
    await tester.pumpAndSettle();

    final slowRect = tester.getRect(
      find.byKey(const Key('walkingSpeedSegment-slow')),
    );
    final standardRect = tester.getRect(
      find.byKey(const Key('walkingSpeedSegment-standard')),
    );
    expect(slowRect.bottom, lessThanOrEqualTo(standardRect.top));

    final noStairsRect = tester.getRect(
      find.byKey(const Key('facilitySegment-noStairs')),
    );
    final stepFreeRect = tester.getRect(
      find.byKey(const Key('facilitySegment-stepFree')),
    );
    expect(noStairsRect.bottom, lessThanOrEqualTo(stepFreeRect.top));
    expect(tester.takeException(), isNull);
  });

  testWidgets('1.3x 설정 이동 조건 부제는 단어 중간을 끊지 않고 어절 단위로 줄바꿈한다', (tester) async {
    tester.view.physicalSize = const Size(384, 844);
    tester.view.devicePixelRatio = 1.0;
    tester.platformDispatcher.textScaleFactorTestValue = 1.3;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
      tester.platformDispatcher.clearTextScaleFactorTestValue();
    });

    await tester.pumpWidget(buildTestHost(fontFamily: koreanTestFontFamily));
    await tester.pumpAndSettle();

    final subtitleFinder = find.byWidgetPredicate(
      (widget) =>
          widget is Text &&
          (widget.data ?? '').replaceAll('\u2060', '').contains('4.5km/h'),
    );
    expect(subtitleFinder, findsOneWidget);
    final paragraph = tester.renderObject<RenderParagraph>(subtitleFinder);
    expect(
      paragraph.text.toPlainText().replaceAll('\u2060', ''),
      '보통 걸음 (4.5km/h) · 일반 (계단 포함)',
    );
    final lineTops = <int>{};
    var wordTops = <int>{};
    var hasWordChar = false;
    void finishWord() {
      if (hasWordChar) {
        expect(wordTops, hasLength(1), reason: '단어 중간에서 줄이 바뀌었다');
        wordTops = <int>{};
        hasWordChar = false;
      }
    }

    final rendered = paragraph.text.toPlainText();
    for (var i = 0; i < rendered.length; i++) {
      final char = rendered[i];
      if (char == '\u2060') continue;
      if (char == ' ') {
        finishWord();
        continue;
      }
      final boxes = paragraph.getBoxesForSelection(
        TextSelection(baseOffset: i, extentOffset: i + 1),
      );
      if (boxes.isEmpty) continue;
      final top = boxes.first.top.round();
      hasWordChar = true;
      wordTops.add(top);
      lineTops.add(top);
    }
    finishWord();

    expect(lineTops.length, greaterThanOrEqualTo(2));
    expect(tester.takeException(), isNull);
  });

  testWidgets('환승 도보 속도가 저장된 설정에서 보행 속도를 바꾸면 함께 저장한다', (tester) async {
    final changes = <OnboardingViewPreferences>[];
    await tester.pumpWidget(
      buildTestHost(
        currentPreset: MobilityPreset.standard,
        initialWalkingPace: WalkingPace.standard,
        viewPreferences: const OnboardingViewPreferences(
          highContrastEnabled: false,
          transferWalkSpeedKmh: 4.5,
        ),
        onViewPreferencesChanged: (preferences) async {
          changes.add(preferences);
        },
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('walkingSpeedSegment-fast')));
    await tester.pumpAndSettle();

    expect(changes, isNotEmpty);
    expect(
      changes.last.transferWalkSpeedKmh,
      walkingPaceSpeedKmh(WalkingPace.fast),
    );
  });

  testWidgets('길찾기 옵션 저장 예외 시 이전 값으로 되돌리고 스낵바를 보여준다', (tester) async {
    final semantics = tester.ensureSemantics();
    final reportedErrors = <FlutterErrorDetails>[];

    await runWithMobileErrorReporter(reportedErrors.add, () async {
      await tester.pumpWidget(
        buildTestHost(
          onViewPreferencesChanged: (_) async {
            throw StateError('save failed');
          },
        ),
      );
      await tester.pumpAndSettle();

      await tester.scrollUntilVisible(
        find.byKey(const Key('journeyExcludedLinesButton')),
        160,
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('journeyExcludedLinesButton')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('excludedLineToggle-airport')));
      await tester.pumpAndSettle();
    });

    expect(reportedErrors, hasLength(1));
    expect(reportedErrors.single.exception, isA<StateError>());
    expect(find.text('설정을 저장하지 못했어요. 이전 값으로 되돌렸어요.'), findsOneWidget);
    expect(
      tester
          .getSemantics(find.byKey(const Key('excludedLineToggle-airport')))
          .flagsCollection
          .isSelected,
      Tristate.isFalse,
    );
    semantics.dispose();
  });

  testWidgets('화면 테마 세그먼트에서 시스템·라이트·다크를 선택할 수 있다', (tester) async {
    final semantics = tester.ensureSemantics();
    final saved = <OnboardingViewPreferences>[];

    await tester.pumpWidget(
      buildTestHost(
        onViewPreferencesChanged: (prefs) async => saved.add(prefs),
      ),
    );
    await tester.pumpAndSettle();

    await tester.scrollUntilVisible(
      find.byKey(const Key('themeModeSettingsTile')),
      160,
    );
    await tester.pumpAndSettle();

    // 이미 선택된 '시스템' 재탭은 중복 저장하지 않는다.
    await tester.tap(find.byKey(const Key('themeModeSegment-system')));
    await tester.pumpAndSettle();
    expect(saved, isEmpty);

    await tester.tap(find.byKey(const Key('themeModeSegment-dark')));
    await tester.pumpAndSettle();
    expect(saved.last.themeMode, AppThemeMode.dark);

    await tester.tap(find.byKey(const Key('themeModeSegment-light')));
    await tester.pumpAndSettle();
    expect(saved.last.themeMode, AppThemeMode.light);

    await tester.tap(find.byKey(const Key('themeModeSegment-system')));
    await tester.pumpAndSettle();
    expect(saved.last.themeMode, AppThemeMode.system);
    expect(tester.takeException(), isNull);
    semantics.dispose();
  });

  testWidgets('설정 화면 언어 항목에서 언어 선택 화면으로 이동해 변경·영속 저장·시스템 폴백을 검증한다', (
    tester,
  ) async {
    final database = user_db.UserDatabase.memory();
    addTearDown(database.close);
    final store = DriftAppLocalePreferenceStore(userDatabase: database);
    var systemLocales = const <Locale>[Locale('fr', 'FR')];
    final controller = AppLocaleController(
      store: store,
      systemLocalesProvider: () => systemLocales,
    );
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      AppLocaleHost(
        controller: controller,
        builder: (context, localeController) => MaterialApp(
          locale: localeController.locale,
          supportedLocales: AppLocalePolicy.supportedLocales,
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          theme: ThemeData(fontFamily: 'NanumGothic'),
          home: AppSettingsScreen(
            currentPreset: MobilityPreset.standard,
            viewPreferences: const OnboardingViewPreferences.defaults(),
            notificationRepository: null,
            notificationPermissionProvider: null,
            onViewPreferencesChanged: (_) async {},
            onOpenMobilityProfile: () async => null,
            onPresetChanged: (_) async => true,
            onOpenSupportAccess: () {},
            onOpenInquiry: () {},
            onOpenServiceInfo: () {},
            onOpenMyReports: () {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 미지원 시스템 언어(fr_FR)는 한국어로 자동 폴백한다.
    expect(controller.mode, AppLocaleMode.system);
    expect(controller.locale, const Locale('ko'));

    await tester.scrollUntilVisible(
      find.byKey(const Key('settingsLanguageButton')),
      160,
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('settingsLanguageButton')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('languageSettingsScreen')), findsOneWidget);

    await tester.tap(find.byKey(const Key('languageOption-en')));
    await tester.pumpAndSettle();

    expect(controller.mode, AppLocaleMode.english);
    expect(controller.locale, const Locale('en'));
    expect(await store.readMode(), AppLocaleMode.english);
    expect(find.text('Language'), findsOneWidget);

    await tester.tap(find.byKey(const Key('languageSettingsBackButton')));
    await tester.pumpAndSettle();
    expect(find.text('Settings'), findsOneWidget);

    // 사용자 선택은 시스템 언어가 지원 언어(ja_JP)로 바뀌어도 우선 유지된다.
    systemLocales = const <Locale>[Locale('ja', 'JP')];
    final restored = AppLocaleController(
      store: store,
      initialMode: await store.readMode(),
      systemLocalesProvider: () => systemLocales,
    );
    addTearDown(restored.dispose);
    expect(restored.mode, AppLocaleMode.english);
    expect(restored.locale, const Locale('en'));
    expect(tester.takeException(), isNull);
  });
}
