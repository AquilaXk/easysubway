import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/presentation/service_pattern_badge.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('ServicePatternBadge.itxCheongchun은 4개 로케일 라벨을 표시한다', (
    tester,
  ) async {
    const cases = <(Locale, String)>[
      (Locale('ko'), 'ITX-청춘'),
      (Locale('en'), 'ITX-Cheongchun'),
      (Locale('ja'), 'ITX-青春'),
      (Locale('zh'), 'ITX-青春'),
    ];
    for (final (locale, expectedLabel) in cases) {
      await tester.pumpWidget(
        MaterialApp(
          locale: locale,
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: const Scaffold(body: ServicePatternBadge.itxCheongchun()),
        ),
      );
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('servicePatternItxCheongchunBadge')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('servicePatternExpressBadge')), findsNothing);
      expect(find.text(expectedLabel), findsOneWidget);
      expect(tester.takeException(), isNull);
    }
  });

  testWidgets('ServicePatternBadge는 일반 출발을 숨기고 급행 출발만 급행 배지로 표시한다', (
    tester,
  ) async {
    const localDep = StationTimetableDeparture(
      directionName: '상행',
      seconds: 36000,
      destination: '청량리',
    );
    const expressDep = StationTimetableDeparture(
      directionName: '상행',
      seconds: 36600,
      destination: '청량리',
      servicePattern: 'EXPRESS',
    );

    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: Column(
            children: [
              ServicePatternBadge(departure: localDep),
              ServicePatternBadge(departure: expressDep),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('servicePatternExpressBadge')), findsOneWidget);
    expect(
      find.byKey(const Key('servicePatternItxCheongchunBadge')),
      findsNothing,
    );
    expect(find.text('급행'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
