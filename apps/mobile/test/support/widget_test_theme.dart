part of '../widget_test.dart';

void _registerThemeWidgetTests() {
  testWidgets('앱 Theme는 시그니처 ColorScheme 역할색을 사용한다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    final theme = Theme.of(tester.element(find.byType(HomeScreen)));
    expect(
      theme.filledButtonTheme.style?.backgroundColor?.resolve({
        WidgetState.pressed,
      }),
      EasySubwayAccessibleColors.interactionPrimaryPressed,
    );
    expect(theme.filledButtonTheme.style?.backgroundColor?.resolve({}), isNull);
    expect(
      theme.filledButtonTheme.style?.backgroundColor?.resolve({
        WidgetState.disabled,
      }),
      isNull,
    );
    _expectSignatureColorScheme(theme.colorScheme);
  });
}
