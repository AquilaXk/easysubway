import 'dart:ui' show SemanticsAction, Tristate;

import 'package:easysubway_mobile/features/settings/presentation/journey_excluded_lines_screen.dart';
import 'package:easysubway_mobile/features/settings/presentation/transfer_walk_time_screen.dart';
import 'package:easysubway_mobile/generated/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('제외 노선 화면은 참조 앱의 안내·섹션·순서·급행 옵션을 노출한다', (tester) async {
    final semantics = tester.ensureSemantics();
    final changes = <List<String>>[];
    await tester.pumpWidget(
      MaterialApp(
        home: JourneyExcludedLinesScreen(
          excludedLineIds: const ['1-express'],
          onChanged: (ids) async {
            changes.add(ids);
            return true;
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byType(TextField), findsNothing);
    expect(find.byKey(const Key('excludedLinesSearchField')), findsNothing);
    expect(
      find.text('길찾기 제외할 노선을 선택하세요. 선택된 노선은 길찾기 시 제외됩니다. (단, 수도권에 한해 제공됩니다.)'),
      findsOneWidget,
    );
    expect(find.text('급행열차'), findsOneWidget);
    expect(find.text('일반열차'), findsOneWidget);

    const expectedLabels = [
      '1호선 급행',
      '9호선 급행',
      '경의중앙선',
      '경춘선',
      '공항철도',
      '신분당선',
      'GTX-A',
    ];
    for (final label in expectedLabels) {
      expect(find.text(label), findsOneWidget);
    }
    expect(find.text('제외하기'), findsNWidgets(expectedLabels.length - 1));
    expect(find.text('제외 해제'), findsOneWidget);

    for (var index = 1; index < expectedLabels.length; index++) {
      final previous = tester.getTopLeft(find.text(expectedLabels[index - 1]));
      final current = tester.getTopLeft(find.text(expectedLabels[index]));
      expect(
        previous.dy,
        lessThan(current.dy),
        reason: '${expectedLabels[index - 1]} -> ${expectedLabels[index]}',
      );
    }
    expect(
      tester.getTopLeft(find.text('급행열차')).dy,
      lessThan(tester.getTopLeft(find.text('1호선 급행')).dy),
    );
    expect(
      tester.getTopLeft(find.text('9호선 급행')).dy,
      lessThan(tester.getTopLeft(find.text('일반열차')).dy),
    );

    final airportLabelSemantics = tester.getSemantics(find.text('공항철도'));
    final airportToggleSemantics = tester.getSemantics(
      find.byKey(const Key('excludedLineToggle-airport')),
    );
    expect(airportLabelSemantics.id, isNot(airportToggleSemantics.id));
    expect(airportToggleSemantics.label, '공항철도, 제외하기');
    expect(
      tester
          .getSemantics(find.byKey(const Key('excludedLineToggle-1-express')))
          .label,
      '1호선 급행, 제외 해제',
    );
    expect(
      airportToggleSemantics.getSemanticsData().hasAction(SemanticsAction.tap),
      isTrue,
    );
    expect(
      tester
          .getSemantics(find.byKey(const Key('excludedLineToggle-1-express')))
          .flagsCollection
          .isSelected,
      Tristate.isTrue,
    );
    expect(
      tester
          .getSemantics(find.byKey(const Key('excludedLineToggle-9-express')))
          .flagsCollection
          .isSelected,
      Tristate.isFalse,
    );

    await tester.tap(find.byKey(const Key('excludedLineToggle-airport')));
    await tester.pumpAndSettle();
    expect(changes, [
      const ['1-express', 'airport'],
    ]);
    expect(
      tester
          .getSemantics(find.byKey(const Key('excludedLineToggle-airport')))
          .flagsCollection
          .isSelected,
      Tristate.isTrue,
    );

    await tester.tap(find.byKey(const Key('excludedLineToggle-1-express')));
    await tester.pumpAndSettle();
    expect(changes, [
      const ['1-express', 'airport'],
      const ['airport'],
    ]);
    expect(
      tester
          .getSemantics(find.byKey(const Key('excludedLineToggle-1-express')))
          .flagsCollection
          .isSelected,
      Tristate.isFalse,
    );
    semantics.dispose();
  });

  testWidgets('제외 노선 저장 실패 시 선택을 되돌린다', (tester) async {
    final semantics = tester.ensureSemantics();
    await tester.pumpWidget(
      MaterialApp(
        home: JourneyExcludedLinesScreen(
          excludedLineIds: const [],
          onChanged: (_) async => false,
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('excludedLineToggle-airport')));
    await tester.pumpAndSettle();
    expect(
      tester
          .getSemantics(find.byKey(const Key('excludedLineToggle-airport')))
          .flagsCollection
          .isSelected,
      Tristate.isFalse,
    );
    semantics.dispose();
  });

  testWidgets('환승 도보 시간 화면은 안내문과 빠른·보통·느린 순서로 3종을 노출하고 저장한다', (tester) async {
    final semantics = tester.ensureSemantics();
    final changes = <double>[];
    await tester.pumpWidget(
      MaterialApp(
        home: TransferWalkTimeScreen(
          initialSpeedKmh: 4.5,
          onChanged: (speed) async {
            changes.add(speed);
            return true;
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(
      find.text('내 걸음 속도에 맞는 환승 도보 시간을 선택해 주세요. 선택된 걸음을 반영하여 환승 도보 시간을 안내합니다.'),
      findsOneWidget,
    );
    expect(find.text('빠른 걸음'), findsOneWidget);
    expect(find.text('보통 걸음'), findsOneWidget);
    expect(find.text('느린 걸음'), findsOneWidget);
    expect(find.text('6.0km/h'), findsOneWidget);
    expect(find.text('4.5km/h'), findsOneWidget);
    expect(find.text('3.5km/h'), findsOneWidget);

    final fastRect = tester.getTopLeft(find.text('빠른 걸음'));
    final standardRect = tester.getTopLeft(find.text('보통 걸음'));
    final slowRect = tester.getTopLeft(find.text('느린 걸음'));
    expect(fastRect.dy, lessThan(standardRect.dy));
    expect(standardRect.dy, lessThan(slowRect.dy));

    expect(
      tester
          .getSemantics(find.byKey(const Key('transferWalkSpeed-4.5')))
          .flagsCollection
          .isSelected,
      Tristate.isTrue,
    );
    expect(
      tester
          .getSemantics(find.byKey(const Key('transferWalkSpeed-6.0')))
          .flagsCollection
          .isSelected,
      Tristate.isFalse,
    );

    await tester.tap(find.byKey(const Key('transferWalkSpeed-3.5')));
    await tester.pumpAndSettle();
    expect(changes, [3.5]);
    expect(
      tester
          .getSemantics(find.byKey(const Key('transferWalkSpeed-3.5')))
          .flagsCollection
          .isSelected,
      Tristate.isTrue,
    );
    semantics.dispose();
  });

  testWidgets('환승 도보 시간 화면은 스크린리더 탭 동작으로도 속도를 저장한다', (tester) async {
    final semantics = tester.ensureSemantics();
    final changes = <double>[];
    await tester.pumpWidget(
      MaterialApp(
        home: TransferWalkTimeScreen(
          initialSpeedKmh: 4.5,
          onChanged: (speed) async {
            changes.add(speed);
            return true;
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    final fastNode = tester.getSemantics(
      find.byKey(const Key('transferWalkSpeed-3.5')),
    );
    expect(fastNode.getSemanticsData().hasAction(SemanticsAction.tap), isTrue);
    fastNode.owner!.performAction(fastNode.id, SemanticsAction.tap);
    await tester.pumpAndSettle();
    expect(changes, [3.5]);
    semantics.dispose();
  });

  testWidgets('환승 도보 시간 저장 실패 시 이전 속도를 유지한다', (tester) async {
    final semantics = tester.ensureSemantics();
    await tester.pumpWidget(
      MaterialApp(
        home: TransferWalkTimeScreen(
          initialSpeedKmh: 4.5,
          onChanged: (_) async => false,
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('transferWalkSpeed-6.0')));
    await tester.pumpAndSettle();
    expect(
      tester
          .getSemantics(find.byKey(const Key('transferWalkSpeed-4.5')))
          .flagsCollection
          .isSelected,
      Tristate.isTrue,
    );
    expect(
      tester
          .getSemantics(find.byKey(const Key('transferWalkSpeed-6.0')))
          .flagsCollection
          .isSelected,
      Tristate.isFalse,
    );
    semantics.dispose();
  });

  testWidgets('제외 노선 화면은 en/ja/zh 로케일에서 모든 노선명·시맨틱을 현지화하고 키 영속성을 유지한다', (
    tester,
  ) async {
    final cases =
        <
          ({
            Locale locale,
            List<String> expectedLabels,
            String airportSemantics,
          })
        >[
          (
            locale: const Locale('en'),
            expectedLabels: const [
              'Line 1 Express',
              'Line 9 Express',
              'Gyeongui–Jungang Line',
              'Gyeongchun Line',
              'Airport Railroad',
              'Shinbundang Line',
              'GTX-A',
            ],
            airportSemantics: 'Airport Railroad, Exclude',
          ),
          (
            locale: const Locale('ja'),
            expectedLabels: const [
              '1号線 急行',
              '9号線 急行',
              '京義・中央線',
              '京春線',
              '空港鉄道',
              '新盆唐線',
              'GTX-A線',
            ],
            airportSemantics: '空港鉄道, 除外する',
          ),
          (
            locale: const Locale('zh'),
            expectedLabels: const [
              '1号线 急行',
              '9号线 急行',
              '京义·中央线',
              '京春线',
              '机场铁路',
              '新盆唐线',
              'GTX-A线',
            ],
            airportSemantics: '机场铁路, 排除',
          ),
        ];

    for (final testCase in cases) {
      final semantics = tester.ensureSemantics();
      final changes = <List<String>>[];
      await tester.pumpWidget(
        MaterialApp(
          key: UniqueKey(),
          locale: testCase.locale,
          supportedLocales: AppLocalizations.supportedLocales,
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          home: MediaQuery(
            data: const MediaQueryData(
              size: Size(320, 720),
              textScaler: TextScaler.linear(2.0),
            ),
            child: JourneyExcludedLinesScreen(
              excludedLineIds: const ['1-express'],
              onChanged: (ids) async {
                changes.add(ids);
                return true;
              },
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      for (final label in testCase.expectedLabels) {
        await tester.scrollUntilVisible(find.text(label), 160);
        expect(find.text(label), findsOneWidget);
      }
      expect(find.text('공항철도'), findsNothing);
      expect(find.text('1호선 급행'), findsNothing);

      final airportToggle = find.byKey(const Key('excludedLineToggle-airport'));
      await tester.scrollUntilVisible(airportToggle, 160);
      expect(
        tester.getSemantics(airportToggle).label,
        testCase.airportSemantics,
      );
      await tester.tap(airportToggle);
      await tester.pumpAndSettle();
      expect(changes, [
        const ['1-express', 'airport'],
      ]);
      expect(tester.takeException(), isNull);
      semantics.dispose();
    }
  });
}
