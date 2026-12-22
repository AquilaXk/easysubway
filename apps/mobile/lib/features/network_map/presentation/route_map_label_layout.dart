import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' show Color, Offset, Rect, Size;

import '../domain/route_map_design_space.dart';
import '../domain/structured_route_map.dart';
import 'route_map_label_placement.dart';
import 'route_map_transfer_marker.dart';

// 정적 라벨 레이아웃 솔버 (#1789 스펙 S3·S4).
//
// 지역 로드 시 1회, design space에서 라벨·뱃지 자리를 확정한다. 이후 팬·줌은
// 그림 전체 스케일이라 재배치가 없다 — "설계 스케일에서 충돌 없으면 모든
// 줌에서 충돌 없음"(균등 스케일 불변성). 전 역 라벨 전부 표시:
// 어떤 라벨도 숨기지 않으며, 물리적으로 불가피한 겹침만 최소화 배치 후
// unresolvedOverlapCount로 집계해 감사·튜닝 대상으로 남긴다.
//
// #2068 SVG 충실도(2026-07-26 오너 결정) 이후 이 솔버는 **구조화 노선도 모드
// 전용**이다. 바탕층(basemap) 모드는 오너 SVG 역명 라벨이 canonical SVG에 있어
// 앱이 라벨을 아예 그리지 않으므로(structured_route_map_painter.dart의
// [routeMapPictureLabelLayout]) 솔버를 호출하지 않는다. 그래서 옛 basemap 전용
// 경로(오너 앵커 고정 배치·권역 중앙값 font-size·노드/표장 장애물 시드·동명
// 폴백 억제·권역별 앵커 거리 게이트)는 전부 도달 불가가 되어 제거했다.

/// [solveRouteMapLabelLayout] 호출 횟수(디버그 계측). 바탕층 모드가 솔버를
/// 실제로 건너뛰는지(=라벨 미렌더 결정이 살아 있는지)를 게이트 테스트가 관측
/// 하는 신호다. 이름·용도는 `debugStructuredRouteMapPictureBuildCount`
/// (structured_route_map_painter.dart) 관례를 따르되, 게이트가 perf 로그 설정에
/// 의존하지 않도록 조건 없이 센다.
int debugRouteMapLabelSolverInvocationCount = 0;

/// 배치된 역명 라벨 (design space px). [bold]는 환승 또는 종착.
class RouteMapStaticLabel {
  const RouteMapStaticLabel({
    required this.id,
    required this.text,
    required this.rect,
    required this.bold,
    required this.fontSizePx,
  });

  /// `transfer:<stationId>` 또는 `<stationId>:<lineId>`.
  final String id;
  final String text;
  final Rect rect; // design space px — 실제 텍스트 rect.

  /// 렌더 font-size(design px). recordRouteMapPicture가 라벨을 이 크기로 그린다.
  final double fontSizePx;
  final bool bold;
}

/// 배치된 노선 뱃지 pill (design space px).
class RouteMapStaticBadge {
  const RouteMapStaticBadge({
    required this.lineId,
    required this.label,
    required this.rect,
    required this.fontSizePx,
  });

  final String lineId;
  final String label;
  final Rect rect; // design space px

  /// 렌더 font-size(design px) — [kRouteMapDesignBadgeFontPx].
  final double fontSizePx;
}

/// 정적 레이아웃 결과. [unresolvedOverlapCount]는 최소 겹침 fallback으로 강제
/// 배치된(=겹침을 못 피한) 라벨 수 — 데이터 품질 감사·튜닝용.
class RouteMapStaticLabelLayout {
  const RouteMapStaticLabelLayout({
    required this.labels,
    required this.badges,
    required this.unresolvedOverlapCount,
  });

  final List<RouteMapStaticLabel> labels;
  final List<RouteMapStaticBadge> badges;
  final int unresolvedOverlapCount;
}

/// 우선순위: 뱃지 -1 > 환승 0 > 주요 1 > 일반 2 (기존 규칙 유지).
int _priorityFor(RouteMapLabelClass labelClass) => switch (labelClass) {
  RouteMapLabelClass.transfer => 0,
  RouteMapLabelClass.major => 1,
  RouteMapLabelClass.regular => 2,
};

class _Candidate {
  _Candidate({
    required this.id,
    required this.text,
    required this.anchor,
    required this.size,
    required this.priority,
    required this.anchorPadding,
    required this.bold,
    required this.fontSizePx,
    this.badgeLineId,
  });
  final String id;
  final String text;
  final Offset anchor;
  final Size size;
  final int priority;
  final double anchorPadding;
  final bool bold;
  final double fontSizePx; // 렌더 font-size(design px).
  final String? badgeLineId; // null이면 역 라벨.
}

/// 환승 캡슐의 design space 외접 Rect — 라벨 배치의 선점 장애물(#1789).
/// painter와 같은 [routeMapTransferMarkers] 호출로 기하 정합을 보장한다
/// (색은 캡슐 기하에 영향이 없어 placeholder를 넘긴다).
List<Rect> routeMapTransferObstacleRects(
  StructuredRouteMap map,
  RouteMapDesignSpace design, {
  bool basemap = false,
}) {
  final rects = <Rect>[];
  for (final group in map.transferGroups) {
    final centers = [for (final p in group.memberPositions) design.toDesign(p)];
    if (basemap) {
      // basemap 모드의 화면 캡슐은 오너 SVG 것(구조화 캡슐 아님)이라 실측 반폭이
      // 크다. SVG 캡슐은 멤버 배지 중심을 잇는 직선 스타디움이므로, 멤버 design
      // 좌표 bounding box를 실측 반폭만큼 부풀린 rect가 실기 캡슐에 더 가깝다.
      if (centers.isEmpty) {
        continue;
      }
      var bounds = Rect.fromCenter(center: centers.first, width: 0, height: 0);
      for (final center in centers.skip(1)) {
        bounds = bounds.expandToInclude(
          Rect.fromCenter(center: center, width: 0, height: 0),
        );
      }
      rects.add(
        bounds.inflate(
          routeMapBasemapTransferCapsuleHalfWidthFor(centers.length),
        ),
      );
      continue;
    }
    final markers = routeMapTransferMarkers(
      memberCenters: centers,
      colors: List<Color>.filled(centers.length, const Color(0xFF000000)),
      designSpread:
          offsetsMaxPairwiseDistance(group.memberPositions) *
          design.designScale,
      dotRadius: kRouteMapTransferDotRadiusPx,
      dotGap: kRouteMapTransferDotGapPx,
      padding: kRouteMapTransferDotPaddingPx,
    );
    for (final marker in markers) {
      rects.add(marker.capsule.outerRect);
    }
  }
  return rects;
}

RouteMapStaticLabelLayout solveRouteMapLabelLayout({
  required StructuredRouteMap map,
  required RouteMapDesignSpace design,
  required Map<String, String> labelTextByStationId,
  required Map<String, String> badgeLabelByLineId,
  // measureLabel/measureBadge는 fontSize를 인자로 받아 솔버 시드 rect와 렌더가
  // 같은 크기를 쓰도록 한다 — 호출부는 kRouteMapDesignLabelFontPx/
  // kRouteMapDesignBadgeFontPx를 그대로 넘긴다.
  required Size Function(
    String text, {
    required bool bold,
    required double fontSize,
  })
  measureLabel,
  required Size Function(String text, {required double fontSize}) measureBadge,
}) {
  debugRouteMapLabelSolverInvocationCount += 1;
  final terminusIds = routeMapTerminusStationIds(map);
  final candidates = <_Candidate>[];

  // 1) 노선 뱃지: 끝점 + arc length 반복 (스펙 S4 — 노선 중간 확대에도 식별).
  for (final line in map.lines) {
    final label = badgeLabelByLineId[line.lineId];
    if (label == null || label.isEmpty) {
      continue;
    }
    final size = measureBadge(label, fontSize: kRouteMapDesignBadgeFontPx);
    var emitted = 0;
    void emit(Offset source) {
      candidates.add(
        _Candidate(
          id: 'badge:${line.lineId}:${emitted++}',
          text: label,
          anchor: design.toDesign(source),
          size: size,
          priority: -1,
          anchorPadding: kRouteMapDesignBadgeRadiusPx,
          bold: false,
          fontSizePx: kRouteMapDesignBadgeFontPx,
          badgeLineId: line.lineId,
        ),
      );
    }

    // 노선 뱃지는 **종점에만** 둔다(공식 노선도 관례). 선 따라 반복하면 역명을
    // 덮어 가독을 해친다 — 중간 구간은 선 색으로 노선을 식별한다(#1789 튜닝).
    //
    // anchor = 실제 양 극점(모든 조각 끝점 중 상호 최원 쌍). 다중 조각 노선에서
    // first/last가 중앙 조각 경계로 잡혀 뱃지가 도심을 덮던 문제를 고친다(#1789).
    final endpoints = <Offset>[];
    for (final polyline in line.polylines) {
      if (polyline.isEmpty) {
        continue;
      }
      endpoints.add(polyline.first);
      if (polyline.length > 1) {
        endpoints.add(polyline.last);
      }
    }
    Offset? a;
    Offset? b;
    var maxD = -1.0;
    for (var i = 0; i < endpoints.length; i += 1) {
      for (var j = i + 1; j < endpoints.length; j += 1) {
        final d = (endpoints[i] - endpoints[j]).distanceSquared;
        if (d > maxD) {
          maxD = d;
          a = endpoints[i];
          b = endpoints[j];
        }
      }
    }
    if (a != null) {
      emit(a);
    }
    if (b != null && b != a) {
      emit(b); // 순환선(양 극점 근접)은 a==b → 한 번만.
    }
  }

  // 2) 환승 라벨(그룹당 1) + 역 라벨(환승 멤버 제외).
  for (final group in map.transferGroups) {
    final text = labelTextByStationId[group.stationId];
    if (text == null || text.isEmpty) {
      continue;
    }
    final size = measureLabel(
      text,
      bold: true,
      fontSize: kRouteMapDesignLabelFontPx,
    );
    candidates.add(
      _Candidate(
        id: 'transfer:${group.stationId}',
        text: text,
        anchor: design.toDesign(group.centroid),
        size: size,
        priority: _priorityFor(RouteMapLabelClass.transfer),
        // 캡슐이 걸치는 폭까지 띄운다: 캡슐 짧은축 절반 + 멤버 이격 절반.
        anchorPadding:
            kRouteMapDesignBadgeRadiusPx +
            _memberSpread(group.memberPositions) * design.designScale / 2,
        bold: true,
        fontSizePx: kRouteMapDesignLabelFontPx,
      ),
    );
  }
  for (final station in map.stations) {
    if (station.labelClass == RouteMapLabelClass.transfer) {
      continue;
    }
    final text = labelTextByStationId[station.stationId];
    if (text == null || text.isEmpty) {
      continue;
    }
    final bold = terminusIds.contains(station.stationId);
    final size = measureLabel(
      text,
      bold: bold,
      fontSize: kRouteMapDesignLabelFontPx,
    );
    candidates.add(
      _Candidate(
        id: '${station.stationId}:${station.lineId}',
        text: text,
        anchor: design.toDesign(station.position),
        size: size,
        priority: _priorityFor(station.labelClass),
        anchorPadding: kRouteMapDesignStationRadiusPx,
        bold: bold,
        fontSizePx: kRouteMapDesignLabelFontPx,
      ),
    );
  }

  // 3) greedy 배치: 우선순위→id 정렬, 지도 중심 기준 outward 8방향 × gap 2단.
  //    전부 충돌이면 최소 겹침 면적 위치에 강제 배치(숨김 금지).
  candidates.sort((a, b) {
    final byPriority = a.priority.compareTo(b.priority);
    return byPriority != 0 ? byPriority : a.id.compareTo(b.id);
  });
  final mapCenter = _designBoundsCenter(map, design);
  final lineGrid = _RouteMapLineGrid.build(map, design);
  // 환승 캡슐은 라벨보다 먼저 자리를 선점한 장애물이다 — 라벨이 캡슐을 덮지
  // 않도록 시드한다(출력에는 포함되지 않음).
  final initialObstacles = routeMapTransferObstacleRects(map, design);
  final placedGrid = _PlacedRectSpatialGrid(
    capacity: initialObstacles.length + candidates.length,
  );
  for (final obstacle in initialObstacles) {
    placedGrid.add(obstacle);
  }
  final labels = <RouteMapStaticLabel>[];
  final badges = <RouteMapStaticBadge>[];
  var unresolved = 0;
  for (final candidate in candidates) {
    final order = routeMapMapOutwardAnchorOrder(candidate.anchor, mapCenter);
    // 라벨-라벨 겹침 0(하드 계약)을 먼저 만족한 뒤, 그중 선 겹침이 최소인 위치를
    // 고른다 — 라벨이 선을 안 덮도록(사실상 선에 수직인 바깥쪽으로 밀려난다).
    Rect? perfect; // 라벨 0 & 선 0.
    Rect? bestClear; // 라벨 0, 선 최소.
    var bestClearLine = double.infinity;
    Rect? bestFallback; // 라벨 겹침 최소(전부 충돌 시).
    var bestFallbackLabel = double.infinity;
    for (final gap in _kLabelGapSteps) {
      for (final anchor in order) {
        final rect = routeMapLabelRect(
          candidate.anchor,
          candidate.size,
          anchor,
          gap + candidate.anchorPadding,
        );
        final labelOverlap = placedGrid.overlapArea(rect);
        if (labelOverlap == 0) {
          final lineOverlap = lineGrid.overlapArea(rect);
          if (lineOverlap == 0) {
            perfect = rect;
            break;
          }
          if (lineOverlap < bestClearLine) {
            bestClearLine = lineOverlap;
            bestClear = rect;
          }
        }
        if (labelOverlap < bestFallbackLabel) {
          bestFallbackLabel = labelOverlap;
          bestFallback = rect;
        }
      }
      if (perfect != null) {
        break;
      }
    }
    final rect = perfect ?? bestClear ?? bestFallback!;
    if (perfect == null && bestClear == null) {
      unresolved += 1; // 라벨-라벨 겹침을 못 피한 경우만 집계.
    }
    placedGrid.add(rect);
    if (candidate.badgeLineId != null) {
      badges.add(
        RouteMapStaticBadge(
          lineId: candidate.badgeLineId!,
          label: candidate.text,
          rect: rect,
          fontSizePx: candidate.fontSizePx,
        ),
      );
    } else {
      labels.add(
        RouteMapStaticLabel(
          id: candidate.id,
          text: candidate.text,
          rect: rect,
          bold: candidate.bold,
          fontSizePx: candidate.fontSizePx,
        ),
      );
    }
  }
  return RouteMapStaticLabelLayout(
    labels: labels,
    badges: badges,
    unresolvedOverlapCount: unresolved,
  );
}

const List<double> _kLabelGapSteps = <double>[
  kRouteMapDesignLabelGapPx,
  kRouteMapDesignLabelGapPx + 6,
  kRouteMapDesignLabelGapPx + 12,
  kRouteMapDesignLabelGapPx + 18,
  kRouteMapDesignLabelGapPx + 24,
  kRouteMapDesignLabelGapPx + 30,
  kRouteMapDesignLabelGapPx + 36,
];

/// 평탄 `Float64List` AABB 공간 버킷으로 배치된 라벨 겹침 면적을 무할당 계산한다.
class _PlacedRectSpatialGrid {
  _PlacedRectSpatialGrid({required int capacity})
    : _bounds = Float64List(capacity * 4),
      _seenStamp = Uint32List(capacity);

  // 임의(휴리스틱) 값: 라벨 평균 폭(~50px)에 맞춘 2의 거듭제곱 버킷 셀 크기(역수 정확)
  static const double _cellSize = 64.0;
  static const double _invCellSize = 1.0 / _cellSize;

  final Float64List _bounds;
  final Uint32List _seenStamp;
  final Map<int, List<int>> _buckets = <int, List<int>>{};
  int _count = 0;
  int _stamp = 0;

  static int _bucketKey(int cx, int cy) => (cx << 32) | (cy & 0xFFFFFFFF);

  void add(Rect rect) {
    final index = _count;
    assert(index < _seenStamp.length);
    final o = index << 2;
    _bounds[o] = rect.left;
    _bounds[o + 1] = rect.top;
    _bounds[o + 2] = rect.right;
    _bounds[o + 3] = rect.bottom;
    _count = index + 1;

    final cx0 = (rect.left * _invCellSize).floor();
    final cx1 = (rect.right * _invCellSize).floor();
    final cy0 = (rect.top * _invCellSize).floor();
    final cy1 = (rect.bottom * _invCellSize).floor();
    for (var cy = cy0; cy <= cy1; cy += 1) {
      for (var cx = cx0; cx <= cx1; cx += 1) {
        (_buckets[_bucketKey(cx, cy)] ??= <int>[]).add(index);
      }
    }
  }

  double overlapArea(Rect rect) {
    if (_count == 0) return 0.0;
    final stamp = ++_stamp;
    final left = rect.left;
    final top = rect.top;
    final right = rect.right;
    final bottom = rect.bottom;
    final cx0 = (left * _invCellSize).floor();
    final cx1 = (right * _invCellSize).floor();
    final cy0 = (top * _invCellSize).floor();
    final cy1 = (bottom * _invCellSize).floor();
    final bounds = _bounds;
    final seen = _seenStamp;
    var total = 0.0;
    for (var cy = cy0; cy <= cy1; cy += 1) {
      for (var cx = cx0; cx <= cx1; cx += 1) {
        final bucket = _buckets[_bucketKey(cx, cy)];
        if (bucket == null) continue;
        for (var i = 0; i < bucket.length; i += 1) {
          final idx = bucket[i];
          if (seen[idx] == stamp) continue;
          seen[idx] = stamp;
          final o = idx << 2;
          final ox0 = bounds[o];
          final oy0 = bounds[o + 1];
          final ox1 = bounds[o + 2];
          final oy1 = bounds[o + 3];
          final ix0 = left > ox0 ? left : ox0;
          final ix1 = right < ox1 ? right : ox1;
          if (ix1 <= ix0) continue;
          final iy0 = top > oy0 ? top : oy0;
          final iy1 = bottom < oy1 ? bottom : oy1;
          if (iy1 <= iy0) continue;
          total += (ix1 - ix0) * (iy1 - iy0);
        }
      }
    }
    return total;
  }
}

/// 세그먼트 (ax,ay)→(bx,by)가 rect를 관통하나 — AABB 사전 기각 후 끝점 내부 or 4변 교차(정확 판정).
bool _segmentHitsRectCoords(
  double ax,
  double ay,
  double bx,
  double by,
  Rect r,
) {
  final minX = ax < bx ? ax : bx;
  final maxX = ax > bx ? ax : bx;
  if (maxX < r.left || minX > r.right) return false;
  final minY = ay < by ? ay : by;
  final maxY = ay > by ? ay : by;
  if (maxY < r.top || minY > r.bottom) return false;
  if ((ax >= r.left && ax < r.right && ay >= r.top && ay < r.bottom) ||
      (bx >= r.left && bx < r.right && by >= r.top && by < r.bottom)) {
    return true;
  }
  bool segCross(double p3x, double p3y, double p4x, double p4y) {
    final d1 = (p4x - p3x) * (ay - p3y) - (p4y - p3y) * (ax - p3x);
    final d2 = (p4x - p3x) * (by - p3y) - (p4y - p3y) * (bx - p3x);
    if ((d1 > 0) == (d2 > 0)) return false;
    final d3 = (bx - ax) * (p3y - ay) - (by - ay) * (p3x - ax);
    final d4 = (bx - ax) * (p4y - ay) - (by - ay) * (p4x - ax);
    return (d3 > 0) != (d4 > 0);
  }

  return segCross(r.left, r.top, r.right, r.top) ||
      segCross(r.right, r.top, r.right, r.bottom) ||
      segCross(r.right, r.bottom, r.left, r.bottom) ||
      segCross(r.left, r.bottom, r.left, r.top);
}

Float64List _collectDesignSegmentCoords(
  StructuredRouteMap map,
  RouteMapDesignSpace design,
) {
  var segCount = 0;
  for (final line in map.lines) {
    for (final poly in line.polylines) {
      if (poly.length > 1) {
        segCount += poly.length - 1;
      }
    }
  }
  final coords = Float64List(segCount * 4);
  var out = 0;
  for (final line in map.lines) {
    for (final poly in line.polylines) {
      if (poly.length < 2) continue;
      var prev = design.toDesign(poly[0]);
      for (var i = 1; i < poly.length; i += 1) {
        final cur = design.toDesign(poly[i]);
        coords[out] = prev.dx;
        coords[out + 1] = prev.dy;
        coords[out + 2] = cur.dx;
        coords[out + 3] = cur.dy;
        out += 4;
        prev = cur;
      }
    }
  }
  return coords;
}

bool _anySegmentHitsRect(Float64List segCoords, Rect rect) {
  for (var i = 0; i < segCoords.length; i += 4) {
    if (_segmentHitsRectCoords(
      segCoords[i],
      segCoords[i + 1],
      segCoords[i + 2],
      segCoords[i + 3],
      rect,
    )) {
      return true;
    }
  }
  return false;
}

/// 라벨 rect를 노선 track이 관통하는 라벨 수(#1789 실기기 클러터 게이트) — 선을
/// 덮는 라벨은 게이트에 없던 실기기 겹침의 주원인이다.
int routeMapLabelLineOverlapCount(
  RouteMapStaticLabelLayout layout,
  StructuredRouteMap map,
  RouteMapDesignSpace design,
) {
  final segCoords = _collectDesignSegmentCoords(map, design);
  var count = 0;
  for (final label in layout.labels) {
    if (_anySegmentHitsRect(segCoords, label.rect)) {
      count += 1;
    }
  }
  return count;
}

/// 뱃지가 노선 track / 역명 라벨을 덮는 수(#1789).
({int line, int label}) routeMapBadgeOverlapCounts(
  RouteMapStaticLabelLayout layout,
  StructuredRouteMap map,
  RouteMapDesignSpace design,
) {
  final segCoords = _collectDesignSegmentCoords(map, design);
  var line = 0, lbl = 0;
  for (final b in layout.badges) {
    if (_anySegmentHitsRect(segCoords, b.rect)) line += 1;
    if (layout.labels.any((l) => l.rect.overlaps(b.rect))) lbl += 1;
  }
  return (line: line, label: lbl);
}

double _memberSpread(List<Offset> positions) {
  var maxDistance = 0.0;
  for (var i = 0; i < positions.length; i += 1) {
    for (var j = i + 1; j < positions.length; j += 1) {
      maxDistance = math.max(
        maxDistance,
        (positions[i] - positions[j]).distance,
      );
    }
  }
  return maxDistance;
}

Offset _designBoundsCenter(StructuredRouteMap map, RouteMapDesignSpace design) {
  double? minX, minY, maxX, maxY;
  void visit(Offset p) {
    minX = math.min(minX ?? p.dx, p.dx);
    maxX = math.max(maxX ?? p.dx, p.dx);
    minY = math.min(minY ?? p.dy, p.dy);
    maxY = math.max(maxY ?? p.dy, p.dy);
  }

  for (final line in map.lines) {
    for (final polyline in line.polylines) {
      polyline.forEach(visit);
    }
  }
  for (final station in map.stations) {
    visit(station.position);
  }
  if (minX == null) {
    return Offset.zero;
  }
  return design.toDesign(Offset((minX! + maxX!) / 2, (minY! + maxY!) / 2));
}

/// 선을 장애물 셀로 마킹한 2D 1-bit `Uint64List` 비트맵 — 라벨이 선을 덮는지
/// 워드 단위 마스크 + SWAR popcount로 판정한다(#1789 라벨-선 회피).
///
/// 64-bit native Dart VM 전용(Android/iOS: `Uint64List` + 64-bit 쉬프트).
class _RouteMapLineGrid {
  _RouteMapLineGrid._(
    this._bits,
    this._minCx,
    this._minCy,
    this._width,
    this._height,
    this._rowWords,
    this._cell,
  ) : _cellArea = _cell * _cell;

  final Uint64List _bits;
  final int _minCx;
  final int _minCy;
  final int _width;
  final int _height;
  final int _rowWords;
  final double _cell;
  final double _cellArea;

  static int _popcount64(int x) {
    var v = x - ((x >>> 1) & 0x5555555555555555);
    v = (v & 0x3333333333333333) + ((v >>> 2) & 0x3333333333333333);
    v = (v + (v >>> 4)) & 0x0F0F0F0F0F0F0F0F;
    return ((v * 0x0101010101010101) >>> 56) & 0x7F;
  }

  static _RouteMapLineGrid build(
    StructuredRouteMap map,
    RouteMapDesignSpace design, {
    double cell = kRouteMapDesignLineWidthPx,
  }) {
    final segCoords = _collectDesignSegmentCoords(map, design);
    if (segCoords.isEmpty) {
      return _RouteMapLineGrid._(Uint64List(0), 0, 0, 0, 0, 0, cell);
    }
    var minX = segCoords[0];
    var maxX = segCoords[0];
    var minY = segCoords[1];
    var maxY = segCoords[1];
    for (var i = 0; i < segCoords.length; i += 2) {
      final x = segCoords[i];
      final y = segCoords[i + 1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    final minCx = (minX / cell).floor();
    final maxCx = (maxX / cell).floor();
    final minCy = (minY / cell).floor();
    final maxCy = (maxY / cell).floor();
    final width = maxCx - minCx + 1;
    final height = maxCy - minCy + 1;
    final rowWords = (width + 63) >> 6;
    final bits = Uint64List(height * rowWords);
    final halfCell = cell * 0.5;

    for (var i = 0; i < segCoords.length; i += 4) {
      final ax = segCoords[i];
      final ay = segCoords[i + 1];
      final bx = segCoords[i + 2];
      final by = segCoords[i + 3];
      final dx = bx - ax;
      final dy = by - ay;
      final steps = (math.sqrt(dx * dx + dy * dy) / halfCell).ceil();
      if (steps == 0) {
        final cx = (ax / cell).floor() - minCx;
        final cy = (ay / cell).floor() - minCy;
        if (cx >= 0 && cx < width && cy >= 0 && cy < height) {
          bits[cy * rowWords + (cx >> 6)] |= 1 << (cx & 63);
        }
        continue;
      }
      for (var s = 0; s <= steps; s += 1) {
        final t = s / steps;
        final px = ax + dx * t;
        final py = ay + dy * t;
        final cx = (px / cell).floor() - minCx;
        final cy = (py / cell).floor() - minCy;
        if (cx >= 0 && cx < width && cy >= 0 && cy < height) {
          bits[cy * rowWords + (cx >> 6)] |= 1 << (cx & 63);
        }
      }
    }
    return _RouteMapLineGrid._(
      bits,
      minCx,
      minCy,
      width,
      height,
      rowWords,
      cell,
    );
  }

  /// [rect]가 덮는 선-점유 셀의 면적(design px²). 없으면 0.
  double overlapArea(Rect rect) {
    if (_width == 0 || _height == 0) return 0.0;
    var x0 = (rect.left / _cell).floor() - _minCx;
    var x1 = (rect.right / _cell).ceil() - _minCx;
    var y0 = (rect.top / _cell).floor() - _minCy;
    var y1 = (rect.bottom / _cell).ceil() - _minCy;
    if (x0 < 0) x0 = 0;
    if (x1 > _width) x1 = _width;
    if (y0 < 0) y0 = 0;
    if (y1 > _height) y1 = _height;
    if (x0 >= x1 || y0 >= y1) return 0.0;

    final startWord = x0 >> 6;
    final endWord = (x1 - 1) >> 6;
    final startMask = -1 << (x0 & 63);
    final endShift = 64 - (x1 & 63);
    final endMask = (x1 & 63) == 0 ? -1 : (-1 >>> endShift);
    final bits = _bits;
    final rowWords = _rowWords;
    var count = 0;
    if (startWord == endWord) {
      final mask = startMask & endMask;
      for (var y = y0; y < y1; y += 1) {
        final word = bits[y * rowWords + startWord] & mask;
        if (word != 0) {
          count += _popcount64(word);
        }
      }
    } else {
      for (var y = y0; y < y1; y += 1) {
        final rowBase = y * rowWords;
        final first = bits[rowBase + startWord] & startMask;
        if (first != 0) count += _popcount64(first);
        for (var w = startWord + 1; w < endWord; w += 1) {
          final mid = bits[rowBase + w];
          if (mid != 0) count += _popcount64(mid);
        }
        final last = bits[rowBase + endWord] & endMask;
        if (last != 0) count += _popcount64(last);
      }
    }
    return count * _cellArea;
  }
}
