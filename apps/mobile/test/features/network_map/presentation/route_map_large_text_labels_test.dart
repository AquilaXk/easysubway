import 'dart:math' as math;

import 'package:easysubway_mobile/features/network_map/domain/map_camera.dart';
import 'package:easysubway_mobile/features/network_map/domain/route_map_design_space.dart';
import 'package:easysubway_mobile/features/network_map/domain/route_map_owner_labels.dart';
import 'package:easysubway_mobile/features/network_map/domain/structured_route_map.dart';
import 'package:easysubway_mobile/features/network_map/presentation/route_map_label_layout.dart';
import 'package:easysubway_mobile/features/network_map/presentation/route_map_label_placement.dart';
import 'package:easysubway_mobile/features/network_map/presentation/route_map_large_text_labels.dart';
import 'package:easysubway_mobile/features/network_map/presentation/structured_route_map_painter.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Size _measureLabel(
  String text, {
  required bool bold,
  required double fontSize,
}) => Size(text.length * fontSize * 0.9, fontSize * 1.2);

RouteMapOwnerLabelEntry _entry(
  String station, {
  String role = 'ordinary',
  double x = 100,
  double y = 100,
  double fontSizePx = 16,
  RouteMapOwnerLabelAnchor anchor = RouteMapOwnerLabelAnchor.start,
  List<RouteMapOwnerLabelLine> lines = const [],
}) => RouteMapOwnerLabelEntry(
  station: station,
  role: role,
  position: Offset(x, y),
  anchor: anchor,
  fontSizePx: fontSizePx,
  lines: lines,
);

StructuredRouteMap _map({
  List<RouteMapStructuredStation> stations = const [],
  List<RouteMapTransferGroup> transferGroups = const [],
}) => StructuredRouteMap(
  lines: const [],
  stations: stations,
  transferGroups: transferGroups,
);

void main() {
  test('큰 글자 라벨은 주어진 배율만큼 커지고, 겹침 없이 배치된다', () {
    final map = _map(
      stations: [
        const RouteMapStructuredStation(
          stationId: 'a',
          lineId: 'L1',
          sequence: 0,
          position: Offset(0, 0),
          labelPolygon: [],
          labelClass: RouteMapLabelClass.regular,
        ),
      ],
    );
    final layout = solveRouteMapLargeTextLabelLayout(
      map: map,
      design: const RouteMapDesignSpace(designScale: 1),
      entries: [
        _entry('가나다', x: 100, y: 100),
        _entry('라마', x: 100, y: 100, role: 'ordinary'),
      ],
      labelScale: 1.5,
      logoObstacleRectsSource: const [],
      measureLabel: _measureLabel,
    );
    expect(layout.labels, isNotEmpty);
    expect(layout.hiddenCount, greaterThanOrEqualTo(0));
    // 같은 자리에 두 라벨을 넣었으므로 최소 하나는 다른 자리로 밀리거나 숨는다.
    final rects = [
      for (final label in layout.labels)
        for (final line in label.lines) line.rect,
    ];
    for (var i = 0; i < rects.length; i += 1) {
      for (var j = i + 1; j < rects.length; j += 1) {
        final overlap = rects[i].intersect(rects[j]);
        expect(
          overlap.width > 0 && overlap.height > 0,
          isFalse,
          reason: '큰 글자 라벨 $i와 $j가 겹친다',
        );
        expect(rects[i], isNot(rects[j]), reason: '같은 자리에 두 라벨이 겹쳐 놓였다');
      }
    }
    final placed = layout.labels.first;
    expect(placed.lines.first.fontSizePx, closeTo(16 * 1.5, 0.001));
  });

  test('충돌 자리가 없으면 낮은 우선순위 라벨을 숨겨 겹침 0을 유지한다', () {
    final obstructions = [
      for (var i = 0; i < 100; i += 1) _entry('장애$i', x: 100, y: 100),
    ];
    final map = _map();
    final layout = solveRouteMapLargeTextLabelLayout(
      map: map,
      design: const RouteMapDesignSpace(designScale: 1),
      entries: obstructions,
      labelScale: 2.0,
      logoObstacleRectsSource: const [],
      measureLabel: _measureLabel,
    );
    expect(layout.labels.length + layout.hiddenCount, obstructions.length);
    expect(layout.hiddenCount, greaterThan(0));
    final rects = [
      for (final label in layout.labels)
        for (final line in label.lines) line.rect,
    ];
    for (var i = 0; i < rects.length; i += 1) {
      for (var j = i + 1; j < rects.length; j += 1) {
        final overlap = rects[i].intersect(rects[j]);
        expect(
          overlap.width > 0 && overlap.height > 0,
          isFalse,
          reason: '숨김 후에도 라벨 $i와 $j가 겹친다',
        );
      }
    }
  });

  test('로고 표장 장애물 위로 라벨을 놓지 않는다', () {
    const logo = Rect.fromLTRB(100, 95, 140, 110);
    final layout = solveRouteMapLargeTextLabelLayout(
      map: _map(),
      design: const RouteMapDesignSpace(designScale: 1),
      entries: [_entry('서울역', x: 100, y: 105, role: 'transfer')],
      labelScale: 1.5,
      logoObstacleRectsSource: const [logo],
      measureLabel: _measureLabel,
    );
    for (final label in layout.labels) {
      for (final line in label.lines) {
        final overlap = line.rect.intersect(logo);
        expect(
          overlap.width > 0 && overlap.height > 0,
          isFalse,
          reason: '${label.id} 라벨이 로고 표장을 덮는다',
        );
      }
    }
  });

  test('환승 캡슐 장애물과 라벨이 겹치지 않는다', () {
    final map = _map(
      stations: const [
        RouteMapStructuredStation(
          stationId: 't',
          lineId: 'L1',
          sequence: 0,
          position: Offset(100, 100),
          labelPolygon: [],
          labelClass: RouteMapLabelClass.transfer,
        ),
      ],
      transferGroups: const [
        RouteMapTransferGroup(
          stationId: 't',
          lineIds: ['L1', 'L2'],
          centroid: Offset(100, 100),
          memberPositions: [Offset(100, 100), Offset(100, 100)],
        ),
      ],
    );
    final design = const RouteMapDesignSpace(designScale: 1);
    final capsules = routeMapTransferObstacleRects(map, design, basemap: true);
    expect(capsules, hasLength(1));
    final layout = solveRouteMapLargeTextLabelLayout(
      map: map,
      design: design,
      entries: [
        _entry('환승역', x: 100, y: 100, role: 'transfer'),
        _entry('일반역', x: 100, y: 100, role: 'ordinary'),
      ],
      labelScale: 1.5,
      logoObstacleRectsSource: const [],
      measureLabel: _measureLabel,
    );
    for (final label in layout.labels) {
      for (final line in label.lines) {
        for (final capsule in capsules) {
          final overlap = line.rect.intersect(capsule);
          expect(
            overlap.width > 0 && overlap.height > 0,
            isFalse,
            reason: '${label.id} 라벨이 환승 캡슐을 덮는다',
          );
        }
      }
    }
  });

  test('다줄 오너 라벨은 각 줄을 배율에 맞춰 키우고 전체 경계를 합친다', () {
    final layout = solveRouteMapLargeTextLabelLayout(
      map: _map(),
      design: const RouteMapDesignSpace(designScale: 1),
      entries: [
        _entry(
          '서울역',
          x: 100,
          y: 100,
          lines: const [
            RouteMapOwnerLabelLine(text: '서울역', position: Offset(100, 100)),
            RouteMapOwnerLabelLine(text: 'Seoul', position: Offset(100, 116)),
          ],
        ),
      ],
      labelScale: 1.5,
      logoObstacleRectsSource: const [],
      measureLabel: _measureLabel,
    );
    expect(layout.labels, hasLength(1));
    expect(layout.labels.single.lines, hasLength(2));
    expect(
      layout.labels.single.bounds.height,
      greaterThanOrEqualTo(
        layout.labels.single.lines[1].rect.bottom -
            layout.labels.single.lines[0].rect.top,
      ),
    );
  });

  testWidgets('큰 글자 역명 오버레이는 표시 가능한 라벨만 그리고 갱신·정리한다', (tester) async {
    const viewport = Size(400, 800);
    const camera = MapCameraState(
      sourceBounds: Rect.fromLTWH(0, 0, 1200, 1200),
      viewportSize: viewport,
      center: Offset(500, 500),
      scale: 1,
      minScale: 0.5,
      maxScale: 4,
      revision: 0,
    );
    const design = RouteMapDesignSpace(designScale: 1);
    final map = _map(
      stations: const [
        RouteMapStructuredStation(
          stationId: 'center',
          lineId: 'L1',
          sequence: 0,
          position: Offset(500, 500),
          labelPolygon: [],
          labelClass: RouteMapLabelClass.regular,
        ),
      ],
    );
    final labels = {
      '서울역': [
        _entry('서울역', x: 500, y: 500, role: 'transfer'),
        _entry('왼쪽밖', x: -80, y: 500),
        _entry('위쪽밖', x: 500, y: 20),
        _entry('오른쪽밖', x: 1000, y: 500),
        _entry('아래쪽밖', x: 500, y: 900),
        _entry('버튼근처', x: 600, y: 820),
      ],
    };
    final obstacles = <Rect>[const Rect.fromLTRB(450, 450, 550, 480)];
    Widget overlay({
      Map<String, List<RouteMapOwnerLabelEntry>>? source,
      StructuredRouteMap? sourceMap,
      RouteMapDesignSpace designSpace = design,
      double labelScale = 1.5,
      RouteMapRenderColors colors = RouteMapRenderColors.light,
      List<Rect> logoObstacles = const [],
      MapCameraState? cameraState,
    }) => MaterialApp(
      home: Scaffold(
        body: SizedBox(
          width: viewport.width,
          height: viewport.height,
          child: RouteMapLargeTextLabelsOverlay(
            labelsByStationName: source ?? labels,
            map: sourceMap ?? map,
            design: designSpace,
            camera: cameraState ?? camera,
            sourceOrigin: Offset.zero,
            labelScale: labelScale,
            logoObstacleRectsSource: logoObstacles,
            colors: colors,
            topInset: 10,
            bottomInset: 10,
          ),
        ),
      ),
    );

    await tester.pumpWidget(overlay(logoObstacles: obstacles));
    expect(find.byType(RouteMapLargeTextLabelsOverlay), findsOneWidget);
    expect(tester.takeException(), isNull);
    final paint = tester
        .widgetList<CustomPaint>(find.byType(CustomPaint))
        .firstWhere((widget) => widget.painter != null);
    final dynamic painter = paint.painter!;
    expect(painter.shouldRepaint(painter), isFalse);

    // 같은 입력(별도 Rect 목록, 같은 값)은 다시 만들지 않는다.
    await tester.pumpWidget(
      overlay(logoObstacles: <Rect>[const Rect.fromLTRB(450, 450, 550, 480)]),
    );
    // 다른 값의 Rect 목록은 다시 만든다.
    await tester.pumpWidget(
      overlay(logoObstacles: <Rect>[const Rect.fromLTRB(440, 440, 540, 470)]),
    );
    await tester.pumpWidget(
      overlay(
        logoObstacles: <Rect>[const Rect.fromLTRB(440, 440, 540, 470)],
        colors: RouteMapRenderColors.dark,
      ),
    );
    await tester.pumpWidget(
      overlay(
        logoObstacles: <Rect>[const Rect.fromLTRB(440, 440, 540, 470)],
        colors: RouteMapRenderColors.dark,
        labelScale: 1.8,
      ),
    );
    await tester.pumpWidget(
      overlay(
        logoObstacles: <Rect>[const Rect.fromLTRB(440, 440, 540, 470)],
        colors: RouteMapRenderColors.dark,
        labelScale: 1.8,
        designSpace: const RouteMapDesignSpace(designScale: 2),
      ),
    );
    await tester.pumpWidget(
      overlay(
        logoObstacles: <Rect>[const Rect.fromLTRB(440, 440, 540, 470)],
        colors: RouteMapRenderColors.dark,
        labelScale: 1.8,
        designSpace: const RouteMapDesignSpace(designScale: 2),
        sourceMap: _map(),
      ),
    );
    await tester.pumpWidget(
      overlay(
        logoObstacles: <Rect>[const Rect.fromLTRB(440, 440, 540, 470)],
        colors: RouteMapRenderColors.dark,
        labelScale: 1.8,
        designSpace: const RouteMapDesignSpace(designScale: 2),
        sourceMap: _map(),
        source: {
          '새역': [_entry('새역', x: 500, y: 500)],
        },
      ),
    );
    await tester.pumpWidget(
      overlay(
        logoObstacles: <Rect>[const Rect.fromLTRB(440, 440, 540, 470)],
        colors: RouteMapRenderColors.dark,
        labelScale: 1.8,
        designSpace: const RouteMapDesignSpace(designScale: 2),
        sourceMap: _map(),
        source: {
          '새역': [_entry('새역', x: 500, y: 500)],
        },
        cameraState: camera.copyWith(scale: 1.2),
      ),
    );
    await tester.pumpWidget(const SizedBox.shrink());
    expect(tester.takeException(), isNull);
  });

  test('logoObstacles sidecar를 source rect로 파싱한다', () {
    const json = '''
    {
      "regions": {"seoul": []},
      "logoObstacles": {
        "seoul": [
          {"x": 110.0, "y": 50.0, "halfWidth": 10.0, "halfHeight": 5.0}
        ]
      }
    }
    ''';
    expect(parseRouteMapLogoObstacleRectsForRegion(json, 'seoul'), const [
      Rect.fromLTRB(100, 45, 120, 55),
    ]);
    expect(parseRouteMapLogoObstacleRectsForRegion(json, 'busan'), isEmpty);
    expect(
      parseRouteMapLogoObstacleRectsForRegion('{"regions": {}}', 'seoul'),
      isEmpty,
    );
  });

  test('균일 공간 격자 배치가 O(N²) 브루트포스 오라클과 100% 동일한 좌표를 출력한다', () {
    final rng = math.Random(20261226);
    const roles = ['transfer', 'terminal', 'ordinary'];
    const anchors = [
      RouteMapOwnerLabelAnchor.start,
      RouteMapOwnerLabelAnchor.middle,
      RouteMapOwnerLabelAnchor.end,
    ];
    final stations = <RouteMapStructuredStation>[
      for (var i = 0; i < 180; i++)
        RouteMapStructuredStation(
          stationId: 'st-$i',
          lineId: 'L${i % 4}',
          sequence: i,
          position: Offset(
            (i % 15) * 42.0 + rng.nextDouble() * 14.0,
            (i ~/ 15) * 38.0 + rng.nextDouble() * 14.0,
          ),
          labelPolygon: const [],
          labelClass: i % 9 == 0
              ? RouteMapLabelClass.transfer
              : RouteMapLabelClass.regular,
        ),
    ];
    final map = _map(stations: stations);
    final entries = <RouteMapOwnerLabelEntry>[
      for (var i = 0; i < 220; i++)
        _entry(
          '역명$i',
          role: roles[i % roles.length],
          x: (i % 16) * 36.0 + rng.nextDouble() * 12.0,
          y: (i ~/ 16) * 32.0 + rng.nextDouble() * 12.0,
          fontSizePx: i % 3 == 0 ? 14 : 12,
          anchor: anchors[i % anchors.length],
        ),
    ];
    final logos = <Rect>[
      const Rect.fromLTRB(50, 50, 120, 80),
      const Rect.fromLTRB(320, 180, 410, 220),
    ];
    const design = RouteMapDesignSpace(designScale: 1.5);
    const labelScale = 1.6;

    final actual = solveRouteMapLargeTextLabelLayout(
      map: map,
      design: design,
      entries: entries,
      labelScale: labelScale,
      logoObstacleRectsSource: logos,
      measureLabel: _measureLabel,
    );
    final oracle = _bruteForceSolveLargeTextLabelLayout(
      map: map,
      design: design,
      entries: entries,
      labelScale: labelScale,
      logoObstacleRectsSource: logos,
      measureLabel: _measureLabel,
    );

    expect(actual.hiddenCount, oracle.hiddenCount);
    expect(actual.labels.length, oracle.labels.length);
    for (var i = 0; i < actual.labels.length; i++) {
      final a = actual.labels[i];
      final b = oracle.labels[i];
      expect(a.id, b.id);
      expect(a.priority, b.priority);
      expect(a.bounds, b.bounds);
      expect(a.lines.length, b.lines.length);
      for (var j = 0; j < a.lines.length; j++) {
        expect(a.lines[j].text, b.lines[j].text);
        expect(a.lines[j].rect, b.lines[j].rect);
        expect(a.lines[j].bold, b.lines[j].bold);
        expect(a.lines[j].fontSizePx, b.lines[j].fontSizePx);
      }
    }
  });

  testWidgets('동적 라벨 페인터는 Flatbush 공간 인덱스로 뷰포트 밖 라벨을 컬링한다', (tester) async {
    const viewport = Size(400, 400);
    const design = RouteMapDesignSpace(designScale: 1);
    final spreadEntries = <RouteMapOwnerLabelEntry>[
      for (var row = 0; row < 10; row++)
        for (var col = 0; col < 12; col++)
          _entry('역$row-$col', x: 100.0 + col * 600.0, y: 100.0 + row * 600.0),
    ];
    final labelsByStation = <String, List<RouteMapOwnerLabelEntry>>{
      for (final entry in spreadEntries) entry.station: [entry],
    };

    Widget buildOverlay(MapCameraState cameraState, {double topInset = 0}) =>
        MaterialApp(
          home: Scaffold(
            body: SizedBox(
              width: viewport.width,
              height: viewport.height,
              child: RouteMapLargeTextLabelsOverlay(
                labelsByStationName: labelsByStation,
                map: _map(),
                design: design,
                camera: cameraState,
                sourceOrigin: Offset.zero,
                labelScale: 1.5,
                logoObstacleRectsSource: const [],
                topInset: topInset,
              ),
            ),
          ),
        );

    const focusedCamera = MapCameraState(
      sourceBounds: Rect.fromLTWH(0, 0, 8000, 8000),
      viewportSize: viewport,
      center: Offset(720, 700),
      scale: 1,
      minScale: 0.5,
      maxScale: 4,
      revision: 0,
    );

    await tester.pumpWidget(buildOverlay(focusedCamera));
    expect(tester.takeException(), isNull);
    final customPaint = tester
        .widgetList<CustomPaint>(
          find.descendant(
            of: find.byType(RouteMapLargeTextLabelsOverlay),
            matching: find.byType(CustomPaint),
          ),
        )
        .first;
    final dynamic painter = customPaint.painter!;
    // 전체 120개 라벨 중 뷰포트 AABB 교차 후보만 조회하고 보이는 1개만 그린다.
    expect(painter.debugLastQueriedCandidateCount as int, lessThanOrEqualTo(4));
    expect(painter.debugLastPaintedLabelCount as int, 1);

    // 다른 좌표로 팬하면 해당 영역 라벨만 다시 컬링해 그린다.
    await tester.pumpWidget(
      buildOverlay(
        focusedCamera.copyWith(center: const Offset(3720, 3700), revision: 1),
      ),
    );
    final dynamic pannedPainter = tester
        .widgetList<CustomPaint>(
          find.descendant(
            of: find.byType(RouteMapLargeTextLabelsOverlay),
            matching: find.byType(CustomPaint),
          ),
        )
        .first
        .painter!;
    expect(
      pannedPainter.debugLastQueriedCandidateCount as int,
      lessThanOrEqualTo(4),
    );
    expect(pannedPainter.debugLastPaintedLabelCount as int, 1);

    // 가시 높이가 0 이하이면 즉시 반환해 0건 조회·0건 페인트한다.
    await tester.pumpWidget(buildOverlay(focusedCamera, topInset: 400));
    final dynamic collapsedPainter = tester
        .widgetList<CustomPaint>(
          find.descendant(
            of: find.byType(RouteMapLargeTextLabelsOverlay),
            matching: find.byType(CustomPaint),
          ),
        )
        .first
        .painter!;
    expect(collapsedPainter.debugLastQueriedCandidateCount as int, 0);
    expect(collapsedPainter.debugLastPaintedLabelCount as int, 0);
  });
}

RouteMapLargeTextLabelLayout _bruteForceSolveLargeTextLabelLayout({
  required StructuredRouteMap map,
  required RouteMapDesignSpace design,
  required Iterable<RouteMapOwnerLabelEntry> entries,
  required double labelScale,
  required List<Rect> logoObstacleRectsSource,
  required Size Function(
    String text, {
    required bool bold,
    required double fontSize,
  })
  measureLabel,
}) {
  bool overlapsOpen(Rect a, Rect b) =>
      a.left < b.right &&
      a.right > b.left &&
      a.top < b.bottom &&
      a.bottom > b.top;

  Offset unitFor(RouteMapLabelAnchor anchor) => switch (anchor) {
    RouteMapLabelAnchor.right => const Offset(1, 0),
    RouteMapLabelAnchor.left => const Offset(-1, 0),
    RouteMapLabelAnchor.above => const Offset(0, -1),
    RouteMapLabelAnchor.below => const Offset(0, 1),
    RouteMapLabelAnchor.aboveRight => const Offset(0.7071, -0.7071),
    RouteMapLabelAnchor.belowRight => const Offset(0.7071, 0.7071),
    RouteMapLabelAnchor.aboveLeft => const Offset(-0.7071, -0.7071),
    RouteMapLabelAnchor.belowLeft => const Offset(-0.7071, 0.7071),
  };

  final scale = design.designScale;
  final factor = labelScale.isFinite && labelScale > 1.0 ? labelScale : 1.0;
  final obstacles = <Rect>[
    ...routeMapTransferObstacleRects(map, design, basemap: true),
    for (final station in map.stations)
      if (station.labelClass != RouteMapLabelClass.transfer)
        Rect.fromCenter(
          center: design.toDesign(station.position),
          width: 2.5 * scale * 2,
          height: 2.5 * scale * 2,
        ),
    for (final rect in logoObstacleRectsSource)
      Rect.fromLTRB(
        rect.left * scale,
        rect.top * scale,
        rect.right * scale,
        rect.bottom * scale,
      ),
  ];

  final candidates = <({RouteMapLargeTextLabel label, Rect bounds})>[];
  var index = 0;
  for (final entry in entries) {
    final bold = entry.role != 'ordinary';
    final fontSizeDesign = entry.fontSizePx * factor * scale;
    final rawLines = entry.lines.isNotEmpty
        ? entry.lines
        : [
            RouteMapOwnerLabelLine(
              text: entry.station,
              position: entry.position,
            ),
          ];
    final basePosition = rawLines.first.position;
    final lines = <RouteMapLargeTextLabelLine>[];
    for (final rawLine in rawLines) {
      final position = Offset(
        basePosition.dx + (rawLine.position.dx - basePosition.dx) * factor,
        basePosition.dy + (rawLine.position.dy - basePosition.dy) * factor,
      );
      final size = measureLabel(
        rawLine.text,
        bold: bold,
        fontSize: fontSizeDesign,
      );
      final anchorDesign = position * scale;
      final top = anchorDesign.dy - 0.8 * fontSizeDesign;
      final left = switch (entry.anchor) {
        RouteMapOwnerLabelAnchor.middle => anchorDesign.dx - size.width / 2,
        RouteMapOwnerLabelAnchor.end => anchorDesign.dx - size.width,
        RouteMapOwnerLabelAnchor.start => anchorDesign.dx,
      };
      lines.add(
        RouteMapLargeTextLabelLine(
          text: rawLine.text,
          rect: Rect.fromLTWH(left, top, size.width, size.height),
          bold: bold,
          fontSizePx: fontSizeDesign,
        ),
      );
    }
    var bounds = lines.first.rect;
    for (final line in lines.skip(1)) {
      bounds = bounds.expandToInclude(line.rect);
    }
    final priority = switch (entry.role) {
      'transfer' => 0,
      'terminal' => 1,
      _ => 2,
    };
    candidates.add((
      label: RouteMapLargeTextLabel(
        id: '${entry.station}:${index++}',
        priority: priority,
        bounds: bounds,
        lines: lines,
      ),
      bounds: bounds,
    ));
  }

  candidates.sort((a, b) {
    final byPriority = a.label.priority.compareTo(b.label.priority);
    if (byPriority != 0) return byPriority;
    final byTop = a.bounds.top.compareTo(b.bounds.top);
    if (byTop != 0) return byTop;
    final byLeft = a.bounds.left.compareTo(b.bounds.left);
    return byLeft != 0 ? byLeft : a.label.id.compareTo(b.label.id);
  });

  var minX = double.infinity, minY = double.infinity;
  var maxX = -double.infinity, maxY = -double.infinity;
  for (final c in candidates) {
    minX = math.min(minX, c.bounds.left);
    minY = math.min(minY, c.bounds.top);
    maxX = math.max(maxX, c.bounds.right);
    maxY = math.max(maxY, c.bounds.bottom);
  }
  final mapCenter = Offset((minX + maxX) / 2, (minY + maxY) / 2);
  final clearance = 1.5 * factor * scale;
  const steps = <double>[0, 2, 4, 7, 10, 14, 20, 28, 38, 50, 64];
  final placedBounds = <Rect>[];
  final labels = <RouteMapLargeTextLabel>[];
  var hidden = 0;

  for (final candidate in candidates) {
    final order = routeMapMapOutwardAnchorOrder(
      candidate.bounds.center,
      mapCenter,
    );
    RouteMapLargeTextLabel? placed;
    for (final step in steps) {
      final shiftDistance = step * factor * scale;
      for (final anchor in order) {
        final shift = step == 0 ? Offset.zero : unitFor(anchor) * shiftDistance;
        final movedBounds = candidate.bounds.shift(shift);
        final probe = movedBounds.inflate(clearance);
        if (obstacles.any((o) => overlapsOpen(probe, o)) ||
            placedBounds.any((o) => overlapsOpen(probe, o))) {
          continue;
        }
        placed = RouteMapLargeTextLabel(
          id: candidate.label.id,
          priority: candidate.label.priority,
          bounds: movedBounds,
          lines: [
            for (final line in candidate.label.lines)
              RouteMapLargeTextLabelLine(
                text: line.text,
                rect: line.rect.shift(shift),
                bold: line.bold,
                fontSizePx: line.fontSizePx,
              ),
          ],
        );
        break;
      }
      if (placed != null) break;
    }
    if (placed == null) {
      hidden += 1;
      continue;
    }
    placedBounds.add(placed.bounds);
    labels.add(placed);
  }
  return RouteMapLargeTextLabelLayout(labels: labels, hiddenCount: hidden);
}
