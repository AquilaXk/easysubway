import 'dart:async';

import 'package:easysubway_mobile/app/home_screen.dart';
import 'package:easysubway_mobile/app/network_map_screen.dart';
import 'package:easysubway_mobile/features/mobility_profile/mobility_profile_policy.dart';
import 'package:easysubway_mobile/features/onboarding/onboarding.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/easy_subway_app_fixture.dart';

void main() {
  testWidgets(
    'HomeScreen은 다른 탭 전환 시 NetworkMapScreen을 Offstage+TickerMode(false)로 유지하고 복귀 시 즉시 재활성화한다',
    (tester) async {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          initialOnboardingState: const OnboardingState.completed(
            result: OnboardingResult(
              preset: MobilityPreset.standard,
              preferences: OnboardingViewPreferences.defaults(),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byType(HomeScreen), findsOneWidget);
      expect(find.byType(NetworkMapScreen), findsOneWidget);
      final mapStateBefore = tester.state(find.byType(NetworkMapScreen));

      // 좌측 메뉴를 열어 설정 탭으로 이동한다.
      await tester.tap(find.byKey(const Key('networkMapMenuButton')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('networkMapMenuSettingsButton')));
      await tester.pumpAndSettle();

      // 시각 트리에서는 숨겨지지만 Offstage 안에 동일 State가 유지되고 TickerMode는 꺼진다.
      expect(find.byType(NetworkMapScreen), findsNothing);
      final offstageFinder = find.byType(NetworkMapScreen, skipOffstage: false);
      expect(offstageFinder, findsOneWidget);
      expect(tester.state(offstageFinder), same(mapStateBefore));
      expect(
        TickerMode.valuesOf(tester.element(offstageFinder)).enabled,
        isFalse,
      );

      // 설정 탭에서 SnackBar를 띄운 채 하위 라우트를 push해도 오프스테이지 지도와 Hero 태그가 충돌하지 않는다.
      final settingsContext = tester.element(
        find.byKey(const Key('settingsBackButton')),
      );
      ScaffoldMessenger.of(
        settingsContext,
      ).showSnackBar(const SnackBar(content: Text('이동 조건 변경 알림')));
      await tester.pump();
      unawaited(
        Navigator.of(settingsContext).push(
          MaterialPageRoute<void>(
            builder: (_) => const Scaffold(key: Key('pushedSettingsDetail')),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(find.byKey(const Key('pushedSettingsDetail')), findsOneWidget);
      Navigator.of(
        tester.element(find.byKey(const Key('pushedSettingsDetail'))),
      ).pop();
      await tester.pumpAndSettle();

      // 뒤로 돌아오면 동일 NetworkMapScreen 인스턴스가 즉시 활성화된다.
      await tester.tap(find.byKey(const Key('settingsBackButton')));
      await tester.pumpAndSettle();
      expect(find.byType(NetworkMapScreen), findsOneWidget);
      expect(tester.state(find.byType(NetworkMapScreen)), same(mapStateBefore));
      expect(
        TickerMode.valuesOf(
          tester.element(find.byType(NetworkMapScreen)),
        ).enabled,
        isTrue,
      );

      // EasySubwayApp 언마운트 시 _viewPreferencesNotifier 등 상태가 예외 없이 dispose된다.
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
    },
  );
}
