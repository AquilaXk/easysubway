import 'dart:math' as math;
import 'dart:typed_data';

import 'package:flutter/widgets.dart';

import '../domain/flatbush_spatial_index.dart';
import '../domain/map_camera.dart';
import '../domain/route_map_design_space.dart';
import '../domain/route_map_owner_labels.dart';
import '../domain/structured_route_map.dart';
import 'route_map_label_layout.dart';
import 'route_map_label_placement.dart';
import 'structured_route_map_painter.dart';

// 큰 글자(1.3x/1.5x) 홈 노선도 역명 라벨 레이어.
//
// 바탕층(.vec)의 오너 SVG 역명은 고정 크기·고정 좌표로 구워져 있어 글자 배율을
// 따르지 않고, 대신 지도 배율이 조금이라도 줄면 주변 캡슐·표장과 빽빽하게 붙어
// 읽기 어려워진다. 1.0x 기본 경로는 기존 바탕층 라벨을 그대로 두고, 글자 배율이
// 1.0을 넘을 때만 바탕층 역명 텍스트를 걷어낸 뒤 이 레이어가 오너 앵커를 기준으로
// 배율만큼 키운 역명을 충돌 없이 다시 배치한다. 자리가 없는 낮은 우선순위 라벨은
// 숨기고(겹침 0 우선), 화면 밖으로 일부가 걸친 라벨은 그리지 않는다(잘림 0).

/// 배치된 역명 한 줄(design space px).
class RouteMapLargeTextLabelLine {
  const RouteMapLargeTextLabelLine({
    required this.text,
    required this.rect,
    required this.bold,
    required this.fontSizePx,
  });

  final String text;
  final Rect rect;
  final bool bold;

  /// 렌더 font-size(design px, 글자 배율 반영).
  final double fontSizePx;
}

class RouteMapLargeTextLabel {
  const RouteMapLargeTextLabel({
    required this.id,
    required this.priority,
    required this.bounds,
    required this.lines,
  });

  final String id;
  final int priority;
  final Rect bounds;
  final List<RouteMapLargeTextLabelLine> lines;
}

Size _measureLargeTextLabel(
  String text, {
  required bool bold,
  required double fontSize,
}) {
  final painter = TextPainter(
    text: TextSpan(
      text: text,
      style: routeMapLabelStyleFor(bold: bold, fontSizePx: fontSize),
    ),
    textDirection: TextDirection.ltr,
    maxLines: 1,
  )..layout();
  final size = painter.size;
  painter.dispose();
  return size;
}

class RouteMapLargeTextLabelLayout {
  const RouteMapLargeTextLabelLayout({
    required this.labels,
    required this.hiddenCount,
  });

  final List<RouteMapLargeTextLabel> labels;

  /// 충돌 없이 배치할 자리가 없어 숨긴 라벨 수(우선순위 숨김).
  final int hiddenCount;
}

const double _kNodeRadiusSourcePx = 2.5;
const double _kLabelClearanceSourcePx = 1.5;
const List<double> _kShiftStepsSourcePx = <double>[
  0,
  2,
  4,
  7,
  10,
  14,
  20,
  28,
  38,
  50,
  64,
];

int _priorityForRole(String role) => switch (role) {
  'transfer' => 0,
  'terminal' => 1,
  _ => 2,
};

Offset _unitForAnchor(RouteMapLabelAnchor anchor) => switch (anchor) {
  RouteMapLabelAnchor.right => const Offset(1, 0),
  RouteMapLabelAnchor.left => const Offset(-1, 0),
  RouteMapLabelAnchor.above => const Offset(0, -1),
  RouteMapLabelAnchor.below => const Offset(0, 1),
  RouteMapLabelAnchor.aboveRight => const Offset(0.7071, -0.7071),
  RouteMapLabelAnchor.belowRight => const Offset(0.7071, 0.7071),
  RouteMapLabelAnchor.aboveLeft => const Offset(-0.7071, -0.7071),
  RouteMapLabelAnchor.belowLeft => const Offset(-0.7071, 0.7071),
};

bool _overlapsOpen(Rect a, Rect b) =>
    a.left < b.right &&
    a.right > b.left &&
    a.top < b.bottom &&
    a.bottom > b.top;

Rect _lineRectFor({
  required Offset anchorDesign,
  required Size size,
  required RouteMapOwnerLabelAnchor anchor,
  required double fontSizeDesign,
}) {
  final top = anchorDesign.dy - 0.8 * fontSizeDesign;
  final left = switch (anchor) {
    RouteMapOwnerLabelAnchor.middle => anchorDesign.dx - size.width / 2,
    RouteMapOwnerLabelAnchor.end => anchorDesign.dx - size.width,
    RouteMapOwnerLabelAnchor.start => anchorDesign.dx,
  };
  return Rect.fromLTWH(left, top, size.width, size.height);
}

/// 큰 글자·다국어 역명 배치를 푼다. [entries]의 오너 SVG 앵커·글자 크기·줄 구성을
/// [labelScale]배로 키우고, 환승 캡슐·역 노드·로고 표장·앞서 배치한 라벨과
/// 겹치지 않는 첫 shift를 고른다. [localizedLabelByStationName]이 주어지면
/// 해당 역의 다국어 역명으로 치환해 렌더링한다.
RouteMapLargeTextLabelLayout solveRouteMapLargeTextLabelLayout({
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
  Map<String, String>? localizedLabelByStationName,
}) {
  final scale = design.designScale;
  final factor = labelScale.isFinite && labelScale > 1.0 ? labelScale : 1.0;
  final obstacles = <Rect>[
    ...routeMapTransferObstacleRects(map, design, basemap: true),
    for (final station in map.stations)
      if (station.labelClass != RouteMapLabelClass.transfer)
        Rect.fromCenter(
          center: design.toDesign(station.position),
          width: _kNodeRadiusSourcePx * scale * 2,
          height: _kNodeRadiusSourcePx * scale * 2,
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
    final localizedOverride = localizedLabelByStationName?[entry.station]
        ?.trim();
    final rawLines = localizedOverride != null && localizedOverride.isNotEmpty
        ? <RouteMapOwnerLabelLine>[
            RouteMapOwnerLabelLine(
              text: localizedOverride,
              position: entry.lines.isNotEmpty
                  ? entry.lines.first.position
                  : entry.position,
            ),
          ]
        : entry.lines.isNotEmpty
        ? entry.lines
        : <RouteMapOwnerLabelLine>[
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
      lines.add(
        RouteMapLargeTextLabelLine(
          text: rawLine.text,
          rect: _lineRectFor(
            anchorDesign: position * scale,
            size: size,
            anchor: entry.anchor,
            fontSizeDesign: fontSizeDesign,
          ),
          bold: bold,
          fontSizePx: fontSizeDesign,
        ),
      );
    }
    if (lines.isEmpty) {
      continue;
    }
    var bounds = lines.first.rect;
    for (final line in lines.skip(1)) {
      bounds = bounds.expandToInclude(line.rect);
    }
    candidates.add((
      label: RouteMapLargeTextLabel(
        id: '${entry.station}:${index++}',
        priority: _priorityForRole(entry.role),
        bounds: bounds,
        lines: lines,
      ),
      bounds: bounds,
    ));
  }

  candidates.sort((a, b) {
    final byPriority = a.label.priority.compareTo(b.label.priority);
    if (byPriority != 0) {
      return byPriority;
    }
    final byTop = a.bounds.top.compareTo(b.bounds.top);
    if (byTop != 0) {
      return byTop;
    }
    final byLeft = a.bounds.left.compareTo(b.bounds.left);
    return byLeft != 0 ? byLeft : a.label.id.compareTo(b.label.id);
  });

  final mapCenter = _entriesCenter(candidates);
  final clearance = _kLabelClearanceSourcePx * factor * scale;
  // Heuristic spatial grid cell size: ~48 design px scaled to match typical label
  // bounds so each rect spans ~1-4 buckets and collision checks stay O(1) amortized.
  final spatialGrid = _LargeTextRectSpatialGrid(math.max(16.0, 48.0 * scale));
  for (final obstacle in obstacles) {
    spatialGrid.insert(obstacle);
  }
  final labels = <RouteMapLargeTextLabel>[];
  var hidden = 0;
  for (final candidate in candidates) {
    final bounds = candidate.bounds;
    final order = routeMapMapOutwardAnchorOrder(bounds.center, mapCenter);
    RouteMapLargeTextLabel? placed;
    for (final step in _kShiftStepsSourcePx) {
      final shiftDistance = step * factor * scale;
      for (final anchor in order) {
        final unit = _unitForAnchor(anchor);
        final shift = step == 0 ? Offset.zero : unit * shiftDistance;
        final movedBounds = bounds.shift(shift);
        final probe = movedBounds.inflate(clearance);
        if (spatialGrid.overlapsAny(probe)) {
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
      if (placed != null) {
        break;
      }
    }
    if (placed == null) {
      hidden += 1;
      continue;
    }
    spatialGrid.insert(placed.bounds);
    labels.add(placed);
  }
  return RouteMapLargeTextLabelLayout(labels: labels, hiddenCount: hidden);
}

class _LargeTextRectSpatialGrid {
  _LargeTextRectSpatialGrid(this.cellSize);

  final double cellSize;
  final Map<int, List<Rect>> _cells = <int, List<Rect>>{};

  int _cellCoord(double value) => (value / cellSize).floor();

  int _cellKey(int cx, int cy) => (cx << 32) ^ (cy & 0xFFFFFFFF);

  void insert(Rect rect) {
    final minX = _cellCoord(rect.left);
    final maxX = _cellCoord(rect.right);
    final minY = _cellCoord(rect.top);
    final maxY = _cellCoord(rect.bottom);
    for (var cy = minY; cy <= maxY; cy++) {
      for (var cx = minX; cx <= maxX; cx++) {
        (_cells[_cellKey(cx, cy)] ??= <Rect>[]).add(rect);
      }
    }
  }

  bool overlapsAny(Rect probe) {
    final minX = _cellCoord(probe.left);
    final maxX = _cellCoord(probe.right);
    final minY = _cellCoord(probe.top);
    final maxY = _cellCoord(probe.bottom);
    for (var cy = minY; cy <= maxY; cy++) {
      for (var cx = minX; cx <= maxX; cx++) {
        final bucket = _cells[_cellKey(cx, cy)];
        if (bucket == null) {
          continue;
        }
        for (final rect in bucket) {
          if (_overlapsOpen(probe, rect)) {
            return true;
          }
        }
      }
    }
    return false;
  }
}

Offset _entriesCenter(
  List<({RouteMapLargeTextLabel label, Rect bounds})> candidates,
) {
  if (candidates.isEmpty) {
    return Offset.zero;
  }
  var minX = double.infinity, minY = double.infinity;
  var maxX = -double.infinity, maxY = -double.infinity;
  for (final candidate in candidates) {
    final b = candidate.bounds;
    minX = math.min(minX, b.left);
    minY = math.min(minY, b.top);
    maxX = math.max(maxX, b.right);
    maxY = math.max(maxY, b.bottom);
  }
  return Offset((minX + maxX) / 2, (minY + maxY) / 2);
}

/// 바탕층 위에 큰 글자·다국어 역명을 그리는 오버레이.
class RouteMapLargeTextLabelsOverlay extends StatefulWidget {
  const RouteMapLargeTextLabelsOverlay({
    super.key,
    required this.labelsByStationName,
    required this.map,
    required this.design,
    required this.camera,
    required this.sourceOrigin,
    required this.labelScale,
    required this.logoObstacleRectsSource,
    this.localizedLabelByStationName,
    this.avoidZoomControls = false,
    this.colors = RouteMapRenderColors.light,
    this.topInset = 0,
    this.bottomInset = 0,
  });

  final Map<String, List<RouteMapOwnerLabelEntry>> labelsByStationName;
  final StructuredRouteMap map;
  final RouteMapDesignSpace design;
  final MapCameraState camera;
  final Offset sourceOrigin;
  final double labelScale;
  final List<Rect> logoObstacleRectsSource;
  final Map<String, String>? localizedLabelByStationName;
  final bool avoidZoomControls;
  final RouteMapRenderColors colors;
  final double topInset;
  final double bottomInset;

  @override
  State<RouteMapLargeTextLabelsOverlay> createState() =>
      _RouteMapLargeTextLabelsOverlayState();
}

class _CompiledLargeTextLabel {
  const _CompiledLargeTextLabel({required this.bounds, required this.lines});

  final Rect bounds;
  final List<({TextPainter painter, Offset offset})> lines;
}

class _RouteMapLargeTextLabelsOverlayState
    extends State<RouteMapLargeTextLabelsOverlay> {
  RouteMapLargeTextLabelLayout? _layout;
  List<_CompiledLargeTextLabel>? _compiledLabels;
  FlatbushSpatialIndex _spatialIndex = FlatbushSpatialIndex.empty;
  Uint64List _visibleBitset = Uint64List(0);

  @override
  void initState() {
    super.initState();
    _rebuild();
  }

  @override
  void didUpdateWidget(covariant RouteMapLargeTextLabelsOverlay oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.labelsByStationName, widget.labelsByStationName) ||
        !identical(oldWidget.map, widget.map) ||
        oldWidget.design.designScale != widget.design.designScale ||
        oldWidget.labelScale != widget.labelScale ||
        oldWidget.colors != widget.colors ||
        !identical(
          oldWidget.localizedLabelByStationName,
          widget.localizedLabelByStationName,
        ) ||
        !_sameRects(
          oldWidget.logoObstacleRectsSource,
          widget.logoObstacleRectsSource,
        )) {
      _rebuild();
    }
  }

  bool _sameRects(List<Rect> a, List<Rect> b) {
    if (identical(a, b)) return true;
    if (a.length != b.length) return false;
    for (var i = 0; i < a.length; i += 1) {
      if (a[i] != b[i]) return false;
    }
    return true;
  }

  void _disposeCompiledLabels() {
    for (final label in _compiledLabels ?? const <_CompiledLargeTextLabel>[]) {
      for (final line in label.lines) {
        line.painter.dispose();
      }
    }
    _compiledLabels = null;
  }

  void _rebuild() {
    _disposeCompiledLabels();
    final entries = [
      for (final list in widget.labelsByStationName.values) ...list,
    ];
    final layout = solveRouteMapLargeTextLabelLayout(
      map: widget.map,
      design: widget.design,
      entries: entries,
      labelScale: widget.labelScale,
      logoObstacleRectsSource: widget.logoObstacleRectsSource,
      measureLabel: _measureLargeTextLabel,
      localizedLabelByStationName: widget.localizedLabelByStationName,
    );
    final compiled = <_CompiledLargeTextLabel>[];
    final spatialIndex = FlatbushSpatialIndex(layout.labels.length);
    for (final label in layout.labels) {
      final lines = <({TextPainter painter, Offset offset})>[
        for (final line in label.lines)
          (
            painter: TextPainter(
              text: TextSpan(
                text: line.text,
                style: routeMapLabelStyleFor(
                  bold: line.bold,
                  fontSizePx: line.fontSizePx,
                  colors: widget.colors,
                ),
              ),
              textDirection: TextDirection.ltr,
              maxLines: 1,
            )..layout(),
            offset: line.rect.topLeft,
          ),
      ];
      compiled.add(_CompiledLargeTextLabel(bounds: label.bounds, lines: lines));
      final bounds = label.bounds;
      spatialIndex.add(bounds.left, bounds.top, bounds.right, bounds.bottom);
    }
    spatialIndex.finish();
    _layout = layout;
    _compiledLabels = compiled;
    _spatialIndex = spatialIndex;
    _visibleBitset = Uint64List((compiled.length + 63) >> 6);
  }

  @override
  void dispose() {
    _disposeCompiledLabels();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_layout == null || _compiledLabels == null) {
      return const SizedBox.shrink();
    }
    return IgnorePointer(
      child: RepaintBoundary(
        child: CustomPaint(
          size: widget.camera.viewportSize,
          painter: _RouteMapLargeTextLabelsPainter(
            labels: _compiledLabels!,
            spatialIndex: _spatialIndex,
            visibleBitset: _visibleBitset,
            camera: widget.camera,
            designScale: widget.design.designScale,
            sourceOrigin: widget.sourceOrigin,
            topInset: widget.topInset,
            bottomInset: widget.bottomInset,
            avoidZoomControls: widget.avoidZoomControls,
          ),
        ),
      ),
    );
  }
}

class _RouteMapLargeTextLabelsPainter extends CustomPainter {
  _RouteMapLargeTextLabelsPainter({
    required this.labels,
    required this.spatialIndex,
    required this.visibleBitset,
    required this.camera,
    required this.designScale,
    required this.sourceOrigin,
    required this.topInset,
    required this.bottomInset,
    required this.avoidZoomControls,
  });

  final List<_CompiledLargeTextLabel> labels;
  final FlatbushSpatialIndex spatialIndex;
  final Uint64List visibleBitset;
  final MapCameraState camera;
  final double designScale;
  final Offset sourceOrigin;
  final double topInset;
  final double bottomInset;
  final bool avoidZoomControls;

  @visibleForTesting
  int debugLastQueriedCandidateCount = 0;

  @visibleForTesting
  int debugLastPaintedLabelCount = 0;

  bool _fitsVisibleViewport(Rect designBounds) {
    final vc = camera.viewportSize.center(Offset.zero);
    final centerX = camera.center.dx + sourceOrigin.dx;
    final centerY = camera.center.dy + sourceOrigin.dy;
    final left =
        vc.dx + (designBounds.left / designScale - centerX) * camera.scale;
    final top =
        vc.dy + (designBounds.top / designScale - centerY) * camera.scale;
    final right =
        vc.dx + (designBounds.right / designScale - centerX) * camera.scale;
    final bottom =
        vc.dy + (designBounds.bottom / designScale - centerY) * camera.scale;
    final width = camera.viewportSize.width;
    final height = camera.viewportSize.height;
    if (left < 0 ||
        top < topInset ||
        right > width ||
        bottom > height - bottomInset) {
      return false;
    }
    // 오른쪽 아래 떠 있는 현재 위치 버튼(56dp, right 20, bottom 32)과
    // 그 위 줌 컨트롤(+/- 48dp×2 + 8dp 간격 = 105dp)과 겹치면 라벨을 그리지 않는다.
    const buttonSize = 56.0;
    const zoomControlsExtraHeight = 105.0;
    const buttonRight = 20.0;
    const buttonBottom = 32.0;
    const buttonGap = 4.0;
    final stackHeight =
        buttonSize + (avoidZoomControls ? zoomControlsExtraHeight : 0.0);
    final buttonLeft = width - buttonRight - buttonSize - buttonGap;
    final buttonRightEdge = width - buttonRight + buttonGap;
    final buttonTop =
        height - bottomInset - buttonBottom - stackHeight - buttonGap;
    final buttonBottomEdge = height - bottomInset - buttonBottom + buttonGap;
    final hitsButton =
        right > buttonLeft &&
        left < buttonRightEdge &&
        bottom > buttonTop &&
        top < buttonBottomEdge;
    return !hitsButton;
  }

  @override
  void paint(Canvas canvas, Size size) {
    debugLastQueriedCandidateCount = 0;
    debugLastPaintedLabelCount = 0;
    if (labels.isEmpty || camera.scale <= 0) {
      return;
    }
    final width = camera.viewportSize.width;
    final height = camera.viewportSize.height;
    final visibleHeight = height - topInset - bottomInset;
    if (width <= 0 || visibleHeight <= 0) {
      return;
    }
    final vc = camera.viewportSize.center(Offset.zero);
    final centerX = camera.center.dx + sourceOrigin.dx;
    final centerY = camera.center.dy + sourceOrigin.dy;
    final invScale = designScale / camera.scale;
    final minX = centerX * designScale - vc.dx * invScale;
    final maxX = centerX * designScale + (width - vc.dx) * invScale;
    final minY = centerY * designScale + (topInset - vc.dy) * invScale;
    final maxY =
        centerY * designScale + (height - bottomInset - vc.dy) * invScale;

    visibleBitset.fillRange(0, visibleBitset.length, 0);
    spatialIndex.searchWithBitset(minX, minY, maxX, maxY, visibleBitset);

    canvas.save();
    canvas.clipRect(Offset.zero & size);
    canvas.translate(
      vc.dx - centerX * camera.scale,
      vc.dy - centerY * camera.scale,
    );
    canvas.scale(camera.scale / designScale);
    var queried = 0;
    var painted = 0;
    FlatbushSpatialIndex.scanBits(visibleBitset, (index) {
      queried += 1;
      final label = labels[index];
      if (!_fitsVisibleViewport(label.bounds)) {
        return;
      }
      painted += 1;
      for (final line in label.lines) {
        line.painter.paint(canvas, line.offset);
      }
    });
    canvas.restore();
    debugLastQueriedCandidateCount = queried;
    debugLastPaintedLabelCount = painted;
  }

  @override
  bool shouldRepaint(covariant _RouteMapLargeTextLabelsPainter oldDelegate) {
    return !identical(oldDelegate.labels, labels) ||
        oldDelegate.designScale != designScale ||
        oldDelegate.sourceOrigin != sourceOrigin ||
        oldDelegate.camera.center != camera.center ||
        oldDelegate.camera.scale != camera.scale ||
        oldDelegate.camera.viewportSize != camera.viewportSize ||
        oldDelegate.camera.revision != camera.revision ||
        oldDelegate.topInset != topInset ||
        oldDelegate.bottomInset != bottomInset ||
        oldDelegate.avoidZoomControls != avoidZoomControls;
  }
}
