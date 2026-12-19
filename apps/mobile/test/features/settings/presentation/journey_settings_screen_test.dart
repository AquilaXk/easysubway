import 'package:easysubway_mobile/core/ui/selectable_option_row.dart';
import 'package:easysubway_mobile/features/settings/presentation/journey_excluded_lines_screen.dart';
import 'package:easysubway_mobile/features/settings/presentation/transfer_walk_time_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('제외 노선 화면은 노선을 토글하고 검색으로 목록을 거른다', (tester) async {
    final changes = <List<String>>[];
    await tester.pumpWidget(
      MaterialApp(
        home: JourneyExcludedLinesScreen(
          excludedLineIds: const ['1'],
          onChanged: (ids) async {
            changes.add(ids);
            return true;
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('1호선'), findsOneWidget);
    expect(find.text('2호선'), findsOneWidget);
    expect(
      tester
          .widget<Checkbox>(find.byKey(const Key('excludedLineCheckbox-1')))
          .value,
      isTrue,
    );

    await tester.tap(find.byKey(const Key('excludedLine-2')));
    await tester.pumpAndSettle();
    expect(changes, [
      const ['1', '2'],
    ]);
    expect(
      tester
          .widget<Checkbox>(find.byKey(const Key('excludedLineCheckbox-2')))
          .value,
      isTrue,
    );

    await tester.enterText(
      find.byKey(const Key('excludedLinesSearchField')),
      '신분당',
    );
    await tester.pumpAndSettle();
    expect(find.text('신분당선'), findsOneWidget);
    expect(find.text('2호선'), findsNothing);
  });

  testWidgets('제외 노선 저장 실패 시 선택을 되돌린다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: JourneyExcludedLinesScreen(
          excludedLineIds: const [],
          onChanged: (_) async => false,
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('excludedLine-2')));
    await tester.pumpAndSettle();
    expect(
      tester
          .widget<Checkbox>(find.byKey(const Key('excludedLineCheckbox-2')))
          .value,
      isFalse,
    );
  });

  testWidgets('환승 도보 시간 화면은 3.5/4.5/6.0km/h 3종을 노출하고 저장한다', (tester) async {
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

    expect(find.text('3.5km/h'), findsOneWidget);
    expect(find.text('4.5km/h'), findsOneWidget);
    expect(find.text('6.0km/h'), findsOneWidget);
    expect(
      tester
          .widget<AccessibleSelectableOptionRow>(
            find.ancestor(
              of: find.text('4.5km/h'),
              matching: find.byType(AccessibleSelectableOptionRow),
            ),
          )
          .selected,
      isTrue,
    );

    await tester.tap(find.byKey(const Key('transferWalkSpeed-3.5')));
    await tester.pumpAndSettle();
    expect(changes, [3.5]);
    expect(
      tester
          .widget<AccessibleSelectableOptionRow>(
            find.ancestor(
              of: find.text('3.5km/h'),
              matching: find.byType(AccessibleSelectableOptionRow),
            ),
          )
          .selected,
      isTrue,
    );
  });

  testWidgets('환승 도보 시간 저장 실패 시 이전 속도를 유지한다', (tester) async {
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
          .widget<AccessibleSelectableOptionRow>(
            find.ancestor(
              of: find.text('4.5km/h'),
              matching: find.byType(AccessibleSelectableOptionRow),
            ),
          )
          .selected,
      isTrue,
    );
  });
}
