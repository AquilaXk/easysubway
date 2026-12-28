import 'dart:async' show unawaited;

import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
import 'package:easysubway_mobile/features/network_map/presentation/network_map_accessible_station_list.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_line_badges.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

NetworkMapPosition _position(int x, int y) => NetworkMapPosition(
  x: x,
  y: y,
  labelDx: 0,
  labelDy: 0,
  upPath: '',
  downPath: '',
  sourceId: 'capture',
);

NetworkMapLine _line(
  String id,
  String name,
  String nameEn,
  String nameJa,
  String nameZhHans,
  String color,
) => NetworkMapLine(
  id: id,
  name: name,
  nameEn: nameEn,
  nameJa: nameJa,
  nameZhHans: nameZhHans,
  color: color,
  region: '수도권',
);

final _lines = [
  _line('seoul-1', '수도권 1호선', 'Line 1', '首都圏1号線', '首都圈1号线', '#0052A4'),
  _line('seoul-2', '수도권 2호선', 'Line 2', '首都圏2号線', '首都圈2号线', '#00A84D'),
  _line('seoul-3', '수도권 3호선', 'Line 3', '首都圏3号線', '首都圈3号线', '#EF7C1C'),
  _line('seoul-4', '수도권 4호선', 'Line 4', '首都圏4号線', '首都圈4号线', '#00A5DE'),
  _line('seoul-5', '수도권 5호선', 'Line 5', '首都圏5号線', '首都圈5号线', '#996CAC'),
  _line('seoul-7', '수도권 7호선', 'Line 7', '首都圏7号線', '首都圈7号线', '#747F00'),
  _line('airport', '수도권 공항철도', 'Airport Railroad', '空港鉄道', '机场铁道', '#0090D2'),
  _line(
    'gyeongui',
    '수도권 경의중앙선',
    'Gyeongui-Jungang Line',
    '京義中央線',
    '京义中央线',
    '#77C4A3',
  ),
];

final _sampleData = NetworkMapData(
  regions: const [NetworkMapRegion(name: '수도권')],
  selectedRegion: '수도권',
  lines: _lines,
  stations: [
    _station(
      id: 'st-sadang',
      nameKo: '사당',
      nameEn: 'Sadang',
      nameJa: '舎堂',
      nameZhHans: '舍堂',
      lineId: 'seoul-2',
      stationCode: '226',
      sequence: 1,
      x: 100,
      y: 100,
    ),
    _station(
      id: 'st-sadang',
      nameKo: '사당',
      nameEn: 'Sadang',
      nameJa: '舎堂',
      nameZhHans: '舍堂',
      lineId: 'seoul-4',
      stationCode: '433',
      sequence: 1,
      x: 100,
      y: 100,
    ),
    _station(
      id: 'st-gangnam',
      nameKo: '강남',
      nameEn: 'Gangnam',
      nameJa: '江南',
      nameZhHans: '江南',
      lineId: 'seoul-2',
      stationCode: '222',
      sequence: 2,
      x: 200,
      y: 100,
    ),
    _station(
      id: 'st-hongdae',
      nameKo: '홍대입구',
      nameEn: 'Hongik Univ.',
      nameJa: '弘大入口',
      nameZhHans: '弘大入口',
      lineId: 'seoul-2',
      stationCode: '239',
      sequence: 3,
      x: 300,
      y: 100,
    ),
    _station(
      id: 'st-jongno3ga',
      nameKo: '종로3가',
      nameEn: 'Jongno 3-ga',
      nameJa: '鍾路3街',
      nameZhHans: '钟路3街',
      lineId: 'seoul-1',
      stationCode: '130',
      sequence: 1,
      x: 100,
      y: 300,
    ),
    _station(
      id: 'st-jongno3ga',
      nameKo: '종로3가',
      nameEn: 'Jongno 3-ga',
      nameJa: '鍾路3街',
      nameZhHans: '钟路3街',
      lineId: 'seoul-3',
      stationCode: '329',
      sequence: 2,
      x: 100,
      y: 300,
    ),
    _station(
      id: 'st-jongno3ga',
      nameKo: '종로3가',
      nameEn: 'Jongno 3-ga',
      nameJa: '鍾路3街',
      nameZhHans: '钟路3街',
      lineId: 'seoul-5',
      stationCode: '534',
      sequence: 3,
      x: 100,
      y: 300,
    ),
    _station(
      id: 'st-gasan',
      nameKo: '가산디지털단지',
      nameEn: 'Gasan Digital Complex',
      nameJa: '加山デジタル団地',
      nameZhHans: '加山数码园区',
      lineId: 'seoul-1',
      stationCode: 'P142',
      sequence: 2,
      x: 200,
      y: 300,
    ),
    _station(
      id: 'st-gasan',
      nameKo: '가산디지털단지',
      nameEn: 'Gasan Digital Complex',
      nameJa: '加山デジタル団地',
      nameZhHans: '加山数码园区',
      lineId: 'seoul-7',
      stationCode: '746',
      sequence: 4,
      x: 200,
      y: 300,
    ),
  ],
  edges: const [],
  positionSources: const [],
  stationLineMemberships: const [
    NetworkMapStationLineMembership(stationId: 'st-sadang', lineId: 'seoul-2'),
    NetworkMapStationLineMembership(stationId: 'st-sadang', lineId: 'seoul-4'),
    NetworkMapStationLineMembership(stationId: 'st-gangnam', lineId: 'seoul-2'),
    NetworkMapStationLineMembership(stationId: 'st-hongdae', lineId: 'seoul-2'),
    NetworkMapStationLineMembership(stationId: 'st-hongdae', lineId: 'airport'),
    NetworkMapStationLineMembership(
      stationId: 'st-hongdae',
      lineId: 'gyeongui',
    ),
    NetworkMapStationLineMembership(
      stationId: 'st-jongno3ga',
      lineId: 'seoul-1',
    ),
    NetworkMapStationLineMembership(
      stationId: 'st-jongno3ga',
      lineId: 'seoul-3',
    ),
    NetworkMapStationLineMembership(
      stationId: 'st-jongno3ga',
      lineId: 'seoul-5',
    ),
    NetworkMapStationLineMembership(stationId: 'st-gasan', lineId: 'seoul-1'),
    NetworkMapStationLineMembership(stationId: 'st-gasan', lineId: 'seoul-7'),
  ],
);

NetworkMapStation _station({
  required String id,
  required String nameKo,
  required String nameEn,
  required String nameJa,
  required String nameZhHans,
  required String lineId,
  required String stationCode,
  required int sequence,
  required int x,
  required int y,
}) => NetworkMapStation(
  id: id,
  nameKo: nameKo,
  nameEn: nameEn,
  nameJa: nameJa,
  nameZhHans: nameZhHans,
  region: '수도권',
  lineId: lineId,
  stationCode: stationCode,
  sequence: sequence,
  position: _position(x, y),
);

Future<void> _pumpStationList(
  WidgetTester tester, {
  required String initialLineId,
  Locale locale = const Locale('ko'),
  double textScale = 1,
}) async {
  tester.view.physicalSize = const Size(390 * 2, 844 * 2);
  tester.view.devicePixelRatio = 2.0;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(
    MaterialApp(
      locale: locale,
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(
          context,
        ).copyWith(textScaler: TextScaler.linear(textScale)),
        child: child!,
      ),
      home: Scaffold(
        body: Builder(
          builder: (context) => TextButton(
            onPressed: () {
              unawaited(
                showNetworkMapAccessibleStationListSheet(
                  context,
                  data: _sampleData,
                  initialLineId: initialLineId,
                  lineBadgesBuilder: (lines, size, runSpacing) =>
                      StationLineBadges(
                        lines: lines,
                        size: size,
                        runSpacing: runSpacing,
                      ),
                  onSelectStation: (_) {},
                ),
              );
            },
            child: const Text('열기'),
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
  await tester.tap(find.text('열기'));
  await tester.pumpAndSettle();
}

List<Rect> _badgeRects(WidgetTester tester, Finder row) {
  final badges = find.descendant(
    of: row,
    matching: find.byType(StationLineBadge),
  );
  return [
    for (final element in badges.evaluate())
      tester.getRect(
        find.byElementPredicate((candidate) => candidate == element),
      ),
  ];
}

void main() {
  testWidgets('환승역 행은 현재 노선을 포함한 모든 호선 마크를 나란히 표시한다', (tester) async {
    await _pumpStationList(tester, initialLineId: 'seoul-2');

    final sadangRow = find.byKey(const Key('stationListRow-st-sadang'));
    expect(sadangRow, findsOneWidget);
    for (final lineId in const ['seoul-2', 'seoul-4']) {
      expect(
        find.descendant(
          of: sadangRow,
          matching: find.byKey(Key('stationLineBadge-$lineId')),
        ),
        findsOneWidget,
      );
    }
    final sadangRects = _badgeRects(tester, sadangRow);
    expect(sadangRects, hasLength(2));
    expect(sadangRects[0].top, closeTo(sadangRects[1].top, 0.5));
    expect(sadangRects[0].right, lessThanOrEqualTo(sadangRects[1].left));
    expect(find.textContaining('환승'), findsNothing);
    expect(find.text('단독 역'), findsNothing);

    final gangnamRow = find.byKey(const Key('stationListRow-st-gangnam'));
    expect(
      find.descendant(of: gangnamRow, matching: find.byType(StationLineBadge)),
      findsNothing,
    );

    final hongdaeRow = find.byKey(const Key('stationListRow-st-hongdae'));
    for (final lineId in const ['seoul-2', 'airport', 'gyeongui']) {
      expect(
        find.descendant(
          of: hongdaeRow,
          matching: find.byKey(Key('stationLineBadge-$lineId')),
        ),
        findsOneWidget,
      );
    }
    final hongdaeRects = _badgeRects(tester, hongdaeRow);
    expect(hongdaeRects, hasLength(3));
    for (var index = 1; index < hongdaeRects.length; index++) {
      expect(
        hongdaeRects[index - 1].top,
        closeTo(hongdaeRects[index].top, 0.5),
      );
      expect(
        hongdaeRects[index - 1].right,
        lessThanOrEqualTo(hongdaeRects[index].left),
      );
    }

    final semanticsHandle = tester.ensureSemantics();
    final sadangLabel = tester.getSemantics(sadangRow).label;
    expect(sadangLabel, contains('사당'));
    expect(sadangLabel, contains('수도권 2호선'));
    expect(sadangLabel, contains('수도권 4호선'));
    final hongdaeLabel = tester.getSemantics(hongdaeRow).label;
    expect(hongdaeLabel, contains('수도권 2호선'));
    expect(hongdaeLabel, contains('수도권 공항철도'));
    expect(hongdaeLabel, contains('수도권 경의중앙선'));
    final gangnamLabel = tester.getSemantics(gangnamRow).label;
    expect(gangnamLabel, '강남');
    semanticsHandle.dispose();
  });

  testWidgets('3개 이상 호선 역과 긴 역명은 글자 2배에서도 겹침·잘림 없이 모든 마크를 표시한다', (
    tester,
  ) async {
    await _pumpStationList(tester, initialLineId: 'seoul-1', textScale: 2.0);

    final rowFinder = find.byKey(const Key('stationListRow-st-jongno3ga'));
    expect(rowFinder, findsOneWidget);
    final rowRect = tester.getRect(rowFinder);
    for (final lineId in const ['seoul-1', 'seoul-3', 'seoul-5']) {
      final badge = find.descendant(
        of: rowFinder,
        matching: find.byKey(Key('stationLineBadge-$lineId')),
      );
      expect(badge, findsOneWidget);
      final rect = tester.getRect(badge);
      expect(rect.left, greaterThanOrEqualTo(rowRect.left - 0.5));
      expect(rect.right, lessThanOrEqualTo(rowRect.right + 0.5));
      expect(rect.top, greaterThanOrEqualTo(rowRect.top - 0.5));
      expect(rect.bottom, lessThanOrEqualTo(rowRect.bottom + 0.5));
    }
    final jongnoRects = _badgeRects(tester, rowFinder);
    expect(jongnoRects, hasLength(3));
    for (var i = 0; i < jongnoRects.length; i++) {
      for (var j = i + 1; j < jongnoRects.length; j++) {
        expect(jongnoRects[i].overlaps(jongnoRects[j]), isFalse);
      }
    }

    final gasanRow = find.byKey(const Key('stationListRow-st-gasan'));
    expect(gasanRow, findsOneWidget);
    final gasanRect = tester.getRect(gasanRow);
    expect(gasanRect.right, lessThanOrEqualTo(390));
    for (final lineId in const ['seoul-1', 'seoul-7']) {
      final badge = find.descendant(
        of: gasanRow,
        matching: find.byKey(Key('stationLineBadge-$lineId')),
      );
      expect(badge, findsOneWidget);
      final rect = tester.getRect(badge);
      expect(rect.left, greaterThanOrEqualTo(gasanRect.left - 0.5));
      expect(rect.right, lessThanOrEqualTo(gasanRect.right + 0.5));
    }
    final gasanRects = _badgeRects(tester, gasanRow);
    expect(gasanRects, hasLength(2));
    expect(gasanRects[0].overlaps(gasanRects[1]), isFalse);
    expect(tester.takeException(), isNull);
  });

  for (final locale in const [Locale('en'), Locale('ja'), Locale('zh')]) {
    testWidgets('${locale.languageCode} 로케일에서도 환승역 호선 마크와 시맨틱이 유지된다', (
      tester,
    ) async {
      await _pumpStationList(tester, initialLineId: 'seoul-2', locale: locale);

      final sadangRow = find.byKey(const Key('stationListRow-st-sadang'));
      for (final lineId in const ['seoul-2', 'seoul-4']) {
        expect(
          find.descendant(
            of: sadangRow,
            matching: find.byKey(Key('stationLineBadge-$lineId')),
          ),
          findsOneWidget,
        );
      }
      final semanticsHandle = tester.ensureSemantics();
      final label = tester.getSemantics(sadangRow).label;
      final expectedLines = switch (locale.languageCode) {
        'en' => const ['Line 2', 'Line 4'],
        'ja' => const ['首都圏2号線', '首都圏4号線'],
        _ => const ['首都圈2号线', '首都圈4号线'],
      };
      for (final expected in expectedLines) {
        expect(label, contains(expected));
      }
      semanticsHandle.dispose();
      expect(find.textContaining('환승'), findsNothing);
      expect(find.textContaining('단독'), findsNothing);
      expect(tester.takeException(), isNull);
    });
  }
}
