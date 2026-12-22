import 'dart:ui';

import 'package:easysubway_mobile/features/network_map/domain/route_map_design_space.dart';
import 'package:easysubway_mobile/features/network_map/domain/route_map_owner_labels.dart';
import 'package:easysubway_mobile/features/network_map/domain/structured_route_map.dart';
import 'package:easysubway_mobile/features/network_map/presentation/route_map_label_layout.dart';
import 'package:easysubway_mobile/features/network_map/presentation/route_map_large_text_labels.dart';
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
}
