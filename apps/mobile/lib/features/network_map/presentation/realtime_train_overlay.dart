import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../design_tokens.dart';
import '../../realtime/realtime_repository.dart';
import '../application/realtime_train_controller.dart';
import '../domain/map_camera.dart';
import '../domain/realtime_train_projector.dart';

/// 열차 관측 위치 갱신 시 마커를 새 좌표로 부드럽게 이동하는 보간 시간.
const Duration kRealtimeTrainTransitionDuration = Duration(milliseconds: 900);

/// 뷰포트 안에 들어오는 열차만 남기는 AABB 컬링 결과 항목.
class VisibleRealtimeTrainMarker {
  const VisibleRealtimeTrainMarker({
    required this.train,
    required this.screenCenter,
  });

  final ProjectedRealtimeTrain train;
  final Offset screenCenter;
}

/// 화면 밖 열차를 그리기·히트 테스트 전에 O(N) AABB 판정으로 제외한다.
List<VisibleRealtimeTrainMarker> cullRealtimeTrainsForViewport({
  required List<ProjectedRealtimeTrain> trains,
  required MapCameraState camera,
  required Offset sourceOrigin,
  required Size markerSize,
}) {
  if (trains.isEmpty || camera.viewportSize.isEmpty) {
    return const [];
  }
  final maxRadius =
      math.sqrt(
        markerSize.width * markerSize.width +
            markerSize.height * markerSize.height,
      ) *
      0.55;
  final halfW = camera.viewportSize.width * 0.5;
  final halfH = camera.viewportSize.height * 0.5;
  final scale = camera.scale;
  final originPlusCenterX = sourceOrigin.dx + camera.center.dx;
  final originPlusCenterY = sourceOrigin.dy + camera.center.dy;
  final maxDx = (halfW + maxRadius) / scale;
  final maxDy = (halfH + maxRadius) / scale;
  final visible = <VisibleRealtimeTrainMarker>[];
  for (final train in trains) {
    final relX = train.sourcePosition.dx - originPlusCenterX;
    final relY = train.sourcePosition.dy - originPlusCenterY;
    if (!relX.isFinite || !relY.isFinite) {
      continue;
    }
    if (relX.abs() > maxDx || relY.abs() > maxDy) {
      continue;
    }
    final screenX = halfW + relX * scale;
    final screenY = halfH + relY * scale;
    visible.add(
      VisibleRealtimeTrainMarker(
        train: train,
        screenCenter: Offset(screenX, screenY),
      ),
    );
  }
  return visible;
}

/// 화면 탭 지점([viewportPoint])에서 가장 가까운 가시 열차를 찾는다.
VisibleRealtimeTrainMarker? hitTestRealtimeTrainMarker({
  required Offset viewportPoint,
  required List<VisibleRealtimeTrainMarker> visibleMarkers,
  required Size markerSize,
}) {
  if (visibleMarkers.isEmpty) {
    return null;
  }
  final hitRadius = math.max(
    EasySubwayTouchTarget.iconOnly * 0.5,
    markerSize.width * 0.55,
  );
  final hitRadiusSq = hitRadius * hitRadius;
  VisibleRealtimeTrainMarker? best;
  var bestDistSq = hitRadiusSq;
  for (final marker in visibleMarkers) {
    final d = marker.screenCenter - viewportPoint;
    final distSq = d.distanceSquared;
    if (distSq <= bestDistSq) {
      bestDistSq = distSq;
      best = marker;
    }
  }
  return best;
}

/// 노선도 위에 실시간 열차 마커를 그리는 레이어.
///
/// 위치 전환이 일어날 때만 900ms [AnimationController]를 구동하고,
/// 정지 상태에서는 틱을 돌리지 않는다.
class RealtimeTrainOverlayLayer extends StatefulWidget {
  const RealtimeTrainOverlayLayer({
    required this.controller,
    required this.camera,
    required this.designScale,
    required this.sourceOrigin,
    required this.selectedTrainId,
    super.key,
  });

  final RealtimeTrainController controller;
  final MapCameraState camera;
  final double designScale;
  final Offset sourceOrigin;
  final String? selectedTrainId;

  @override
  State<RealtimeTrainOverlayLayer> createState() =>
      _RealtimeTrainOverlayLayerState();
}

class _RealtimeTrainOverlayLayerState extends State<RealtimeTrainOverlayLayer>
    with SingleTickerProviderStateMixin {
  late final AnimationController _animationController;
  late final Animation<double> _curvedProgress;
  final Map<String, TextPainter> _badgePainters = <String, TextPainter>{};
  double _badgePaintersFontSize = 0;
  TextPainter? _expressBadgePainter;
  String _expressBadgeText = '';
  double _expressBadgeFontSize = 0;
  int _lastGeneration = -1;
  List<VisibleRealtimeTrainMarker> _cachedVisible = const [];
  int _cachedGeneration = -1;
  double _cachedProgress = -1;
  MapCameraState? _cachedCamera;
  Offset? _cachedSourceOrigin;
  Size? _cachedMarkerSize;

  @override
  void initState() {
    super.initState();
    _animationController = AnimationController(
      vsync: this,
      duration: kRealtimeTrainTransitionDuration,
      value: 1.0,
    );
    _curvedProgress = CurvedAnimation(
      parent: _animationController,
      curve: Curves.easeOutCubic,
    );
    widget.controller.addListener(_handleControllerChanged);
    _lastGeneration = widget.controller.transitionGeneration;
  }

  @override
  void didUpdateWidget(covariant RealtimeTrainOverlayLayer oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.controller != widget.controller) {
      oldWidget.controller.removeListener(_handleControllerChanged);
      widget.controller.addListener(_handleControllerChanged);
      _lastGeneration = widget.controller.transitionGeneration;
      _cachedGeneration = -1;
      _cachedVisible = const [];
      _animationController.value = 1.0;
    }
  }

  void _handleControllerChanged() {
    if (!mounted) return;
    final generation = widget.controller.transitionGeneration;
    if (generation == _lastGeneration) return;
    _lastGeneration = generation;
    if (widget.controller.hasMovementInLatestTransition) {
      unawaited(_animationController.forward(from: 0.0));
    } else {
      _animationController.value = 1.0;
    }
    setState(() {});
  }

  void _ensureBadgePainters(
    List<VisibleRealtimeTrainMarker> markers,
    double fontSize,
  ) {
    if ((_badgePaintersFontSize - fontSize).abs() > 0.25) {
      for (final painter in _badgePainters.values) {
        painter.dispose();
      }
      _badgePainters.clear();
      _badgePaintersFontSize = fontSize;
    }
    for (final marker in markers) {
      final label = marker.train.lineBadgeLabel;
      if (_badgePainters.containsKey(label)) {
        continue;
      }
      final effectiveSize = label.length >= 3
          ? fontSize * 0.62
          : label.length == 2
          ? fontSize * 0.72
          : fontSize;
      final painter = TextPainter(
        text: TextSpan(
          text: label,
          style: TextStyle(
            color: EasySubwayColorPrimitives.neutralWhite,
            fontSize: effectiveSize,
            fontWeight: EasySubwayFontWeight.emphasis,
            height: 1.0,
          ),
        ),
        textDirection: TextDirection.ltr,
        maxLines: 1,
      )..layout();
      _badgePainters[label] = painter;
    }
  }

  TextPainter? _ensureExpressBadgePainter(
    List<VisibleRealtimeTrainMarker> markers,
    String label,
    double fontSize,
  ) {
    if (!markers.any((marker) => marker.train.isExpress)) {
      return _expressBadgePainter;
    }
    if (_expressBadgePainter != null &&
        _expressBadgeText == label &&
        (_expressBadgeFontSize - fontSize).abs() <= 0.25) {
      return _expressBadgePainter;
    }
    _expressBadgePainter?.dispose();
    final effectiveSize = label.length >= 3 ? fontSize * 0.65 : fontSize;
    final painter = TextPainter(
      text: TextSpan(
        text: label,
        style: TextStyle(
          color: EasySubwayColorPrimitives.neutralWhite,
          fontSize: effectiveSize,
          fontWeight: EasySubwayFontWeight.emphasis,
          height: 1.0,
        ),
      ),
      textDirection: TextDirection.ltr,
      maxLines: 1,
    )..layout();
    _expressBadgePainter = painter;
    _expressBadgeText = label;
    _expressBadgeFontSize = fontSize;
    return painter;
  }

  @override
  void dispose() {
    widget.controller.removeListener(_handleControllerChanged);
    _animationController.dispose();
    for (final painter in _badgePainters.values) {
      painter.dispose();
    }
    _badgePainters.clear();
    _expressBadgePainter?.dispose();
    _expressBadgePainter = null;
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!shouldShowRealtimeTrains(
      camera: widget.camera,
      designScale: widget.designScale,
    )) {
      return const SizedBox.shrink();
    }
    final markerSize = realtimeTrainMarkerSize(
      camera: widget.camera,
      designScale: widget.designScale,
    );
    return IgnorePointer(
      child: RepaintBoundary(
        child: AnimatedBuilder(
          animation: _curvedProgress,
          builder: (context, _) {
            final progress = _curvedProgress.value;
            final generation = widget.controller.transitionGeneration;
            final List<VisibleRealtimeTrainMarker> visible;
            if (_cachedGeneration == generation &&
                _cachedProgress == progress &&
                _cachedCamera == widget.camera &&
                _cachedSourceOrigin == widget.sourceOrigin &&
                _cachedMarkerSize == markerSize) {
              visible = _cachedVisible;
            } else {
              final trains = widget.controller.evaluateAt(progress);
              visible = cullRealtimeTrainsForViewport(
                trains: trains,
                camera: widget.camera,
                sourceOrigin: widget.sourceOrigin,
                markerSize: markerSize,
              );
              _cachedGeneration = generation;
              _cachedProgress = progress;
              _cachedCamera = widget.camera;
              _cachedSourceOrigin = widget.sourceOrigin;
              _cachedMarkerSize = markerSize;
              _cachedVisible = visible;
            }
            if (visible.isEmpty) {
              return const SizedBox.shrink();
            }
            _ensureBadgePainters(visible, markerSize.height * 0.48);
            final expressPainter = _ensureExpressBadgePainter(
              visible,
              context.l10n.realtimeExpressBadgeShort,
              markerSize.height * 0.42,
            );
            return CustomPaint(
              key: const Key('networkMapRealtimeTrainOverlay'),
              size: widget.camera.viewportSize,
              painter: RealtimeTrainOverlayPainter(
                markers: visible,
                markerSize: markerSize,
                badgePainters: _badgePainters,
                expressBadgePainter: expressPainter,
                selectedTrainId: widget.selectedTrainId,
                bodyFillColor: EasySubwayPalette.of(context).surface,
                bodyStrokeColor: EasySubwayPalette.of(context).ink,
              ),
            );
          },
        ),
      ),
    );
  }
}

class _RealtimeTrainMarkerGeometry {
  _RealtimeTrainMarkerGeometry._({
    required this.markerSize,
    required this.bodyRRect,
    required this.shadowRRect,
    required this.selectedRingRRect,
    required this.stoppedRingRRect,
    required this.stripeRect,
    required this.windshieldPath,
    required this.badgeRadius,
    required this.badgeCenterLocal,
  });

  factory _RealtimeTrainMarkerGeometry.forSize(Size markerSize) {
    final cached = _last;
    if (cached != null && cached.markerSize == markerSize) {
      return cached;
    }
    final w = markerSize.width;
    final h = markerSize.height;
    final halfH = h * 0.5;
    final bodyRect = Rect.fromCenter(center: Offset.zero, width: w, height: h);
    final bodyRRect = RRect.fromRectAndRadius(bodyRect, Radius.circular(halfH));
    final ringRadius = Radius.circular(halfH + 2.2);
    final glassBack = w * 0.25;
    final glassTip = w * 0.425;
    final windshield = Path()
      ..moveTo(glassBack, -halfH * 0.62)
      ..cubicTo(
        glassBack + w * 0.09,
        -halfH * 0.58,
        glassTip - w * 0.015,
        -halfH * 0.34,
        glassTip,
        0,
      )
      ..cubicTo(
        glassTip - w * 0.015,
        halfH * 0.34,
        glassBack + w * 0.09,
        halfH * 0.58,
        glassBack,
        halfH * 0.62,
      )
      ..cubicTo(
        glassBack + w * 0.035,
        halfH * 0.35,
        glassBack + w * 0.045,
        halfH * 0.18,
        glassBack + w * 0.045,
        0,
      )
      ..cubicTo(
        glassBack + w * 0.045,
        -halfH * 0.18,
        glassBack + w * 0.035,
        -halfH * 0.35,
        glassBack,
        -halfH * 0.62,
      )
      ..close();
    final built = _RealtimeTrainMarkerGeometry._(
      markerSize: markerSize,
      bodyRRect: bodyRRect,
      shadowRRect: bodyRRect.shift(const Offset(0, 1.2)),
      selectedRingRRect: RRect.fromRectAndRadius(
        bodyRect.inflate(2.4),
        ringRadius,
      ),
      stoppedRingRRect: RRect.fromRectAndRadius(
        bodyRect.inflate(1.6),
        ringRadius,
      ),
      stripeRect: Rect.fromLTWH(w * 0.09, -halfH, w * 0.08, h),
      windshieldPath: windshield,
      badgeRadius: h * 0.36,
      badgeCenterLocal: Offset(-w * 0.14, 0),
    );
    _last = built;
    return built;
  }

  static _RealtimeTrainMarkerGeometry? _last;

  final Size markerSize;
  final RRect bodyRRect;
  final RRect shadowRRect;
  final RRect selectedRingRRect;
  final RRect stoppedRingRRect;
  final Rect stripeRect;
  final Path windshieldPath;
  final double badgeRadius;
  final Offset badgeCenterLocal;
}

/// 참조 앱 실측 비율(약 2.4:1)·형태를 1:1로 맞춘 실시간 열차 마커 페인터.
class RealtimeTrainOverlayPainter extends CustomPainter {
  RealtimeTrainOverlayPainter({
    required this.markers,
    required this.markerSize,
    required this.badgePainters,
    this.expressBadgePainter,
    this.bodyFillColor = EasySubwayAccessibleColors.surfaceDefault,
    this.bodyStrokeColor = EasySubwayAccessibleColors.contentPrimary,
    this.selectedTrainId,
  });

  final List<VisibleRealtimeTrainMarker> markers;
  final Size markerSize;
  final Map<String, TextPainter> badgePainters;
  final TextPainter? expressBadgePainter;
  final Color bodyFillColor;
  final Color bodyStrokeColor;
  final String? selectedTrainId;

  static final Paint _expressFillPaint = Paint()
    ..style = PaintingStyle.fill
    ..color = EasySubwayAccessibleColors.red
    ..isAntiAlias = true;

  static final Paint _shadowPaint = Paint()
    ..style = PaintingStyle.fill
    ..color = EasySubwayFanMenuColors.pinClearShadow
    ..isAntiAlias = true;

  static final Paint _windshieldPaint = Paint()
    ..style = PaintingStyle.fill
    ..color = EasySubwayPopoverColors.surface
    ..isAntiAlias = true;

  static final Paint _badgeBorderPaint = Paint()
    ..style = PaintingStyle.stroke
    ..color = EasySubwayColorPrimitives.neutralWhite
    ..strokeWidth = 1.1
    ..isAntiAlias = true;

  static final Paint _accentPaint = Paint()
    ..style = PaintingStyle.fill
    ..isAntiAlias = true;

  static final Paint _ringPaint = Paint()
    ..style = PaintingStyle.stroke
    ..isAntiAlias = true;

  static final Paint _bodyFillPaint = Paint()
    ..style = PaintingStyle.fill
    ..isAntiAlias = true;

  static final Paint _bodyStrokePaint = Paint()
    ..style = PaintingStyle.stroke
    ..strokeWidth = 1.3
    ..isAntiAlias = true;

  @override
  void paint(Canvas canvas, Size size) {
    final geometry = _RealtimeTrainMarkerGeometry.forSize(markerSize);
    final bodyRRect = geometry.bodyRRect;
    final shadowRRect = geometry.shadowRRect;
    final selectedRingRRect = geometry.selectedRingRRect;
    final stoppedRingRRect = geometry.stoppedRingRRect;
    final stripeRect = geometry.stripeRect;
    final windshield = geometry.windshieldPath;
    final badgeRadius = geometry.badgeRadius;
    final badgeCenterLocal = geometry.badgeCenterLocal;
    _bodyFillPaint.color = bodyFillColor;
    _bodyStrokePaint.color = bodyStrokeColor;

    for (final marker in markers) {
      final train = marker.train;
      final isSelected = train.id == selectedTrainId;
      final isStopped = train.motionState == RealtimeTrainMotionState.arrived;

      canvas.save();
      canvas.translate(marker.screenCenter.dx, marker.screenCenter.dy);
      canvas.rotate(train.headingRadians);

      // 1) 정차 중 또는 선택 강조 외곽 링
      if (isSelected || isStopped) {
        _ringPaint
          ..color = train.lineColor.withValues(alpha: isSelected ? 0.9 : 0.45)
          ..strokeWidth = isSelected ? 2.2 : 1.5;
        canvas.drawRRect(
          isSelected ? selectedRingRRect : stoppedRingRRect,
          _ringPaint,
        );
      }

      // 2) 하단 드롭 섀도
      canvas.drawRRect(shadowRRect, _shadowPaint);

      // 3) 흰색 캡슐형 차체
      canvas.drawRRect(bodyRRect, _bodyFillPaint);

      // 4) 차체 내부 클립 후 노선색 띠 + 전두부 솔리드 윈드실드
      canvas.save();
      canvas.clipRRect(bodyRRect);

      _accentPaint.color = train.lineColor;
      canvas.drawRect(stripeRect, _accentPaint);
      canvas.drawPath(windshield, _windshieldPaint);
      canvas.restore();

      // 5) 차체 외곽선
      canvas.drawRRect(bodyRRect, _bodyStrokePaint);

      // 6) 노선 번호 원형 배지(숫자는 항상 정립 표시)
      canvas.save();
      canvas.translate(badgeCenterLocal.dx, badgeCenterLocal.dy);
      canvas.rotate(-train.headingRadians);
      canvas.drawCircle(Offset.zero, badgeRadius, _accentPaint);
      canvas.drawCircle(Offset.zero, badgeRadius, _badgeBorderPaint);
      final labelPainter = badgePainters[train.lineBadgeLabel];
      if (labelPainter != null) {
        canvas.translate(-labelPainter.width * 0.5, -labelPainter.height * 0.5);
        labelPainter.paint(canvas, Offset.zero);
      }
      canvas.restore();

      // 7) 급행 열차 표지(급) — 급행 플래그가 확인된 열차에만 정립 표시한다.
      final expressPainter = expressBadgePainter;
      if (train.isExpress && expressPainter != null) {
        canvas.save();
        canvas.translate(markerSize.width * 0.34, -markerSize.height * 0.44);
        canvas.rotate(-train.headingRadians);
        final pillWidth = math.max(
          markerSize.height * 0.66,
          expressPainter.width + 4.0,
        );
        final pillHeight = math.max(
          markerSize.height * 0.56,
          expressPainter.height + 2.5,
        );
        final pillRect = Rect.fromCenter(
          center: Offset.zero,
          width: pillWidth,
          height: pillHeight,
        );
        final pillRRect = RRect.fromRectAndRadius(
          pillRect,
          Radius.circular(pillHeight * 0.5),
        );
        canvas.drawRRect(pillRRect, _expressFillPaint);
        canvas.drawRRect(pillRRect, _badgeBorderPaint);
        expressPainter.paint(
          canvas,
          Offset(-expressPainter.width * 0.5, -expressPainter.height * 0.5),
        );
        canvas.restore();
      }

      canvas.restore();
    }
  }

  @override
  bool shouldRepaint(covariant RealtimeTrainOverlayPainter oldDelegate) {
    if (oldDelegate.markerSize != markerSize ||
        oldDelegate.selectedTrainId != selectedTrainId ||
        oldDelegate.bodyFillColor != bodyFillColor ||
        oldDelegate.bodyStrokeColor != bodyStrokeColor ||
        !identical(oldDelegate.badgePainters, badgePainters) ||
        !identical(oldDelegate.expressBadgePainter, expressBadgePainter)) {
      return true;
    }
    if (identical(oldDelegate.markers, markers)) {
      return false;
    }
    if (oldDelegate.markers.length != markers.length) {
      return true;
    }
    for (var i = 0; i < markers.length; i += 1) {
      final a = oldDelegate.markers[i];
      final b = markers[i];
      if (a.screenCenter != b.screenCenter ||
          a.train.id != b.train.id ||
          a.train.headingRadians != b.train.headingRadians ||
          a.train.motionState != b.train.motionState ||
          a.train.lineColor != b.train.lineColor ||
          a.train.lineBadgeLabel != b.train.lineBadgeLabel ||
          a.train.isExpress != b.train.isExpress) {
        return true;
      }
    }
    return false;
  }
}

/// 열차 마커 탭 시 표시하는 경량 운행 정보 팝오버.
class RealtimeTrainPopover extends StatelessWidget {
  const RealtimeTrainPopover({
    required this.train,
    required this.onClose,
    this.congestion,
    super.key,
  });

  final ProjectedRealtimeTrain train;
  final RealtimeTrainCongestionSnapshot? congestion;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final destinationText = train.destinationLabelOf(l10n);
    final trainLabel = l10n.realtimeTrainLabel(train.lineName, train.trainNo);
    final cars = congestion?.status == RealtimeSnapshotStatus.fresh
        ? congestion!.cars
        : const <RealtimeTrainCarCongestion>[];
    return Semantics(
      container: true,
      label: [
        trainLabel,
        if (train.isExpress) l10n.journeyExpressBadge,
        destinationText,
        train.statusSummaryOf(l10n),
        l10n.realtimeTrainPositionNote,
      ].join(', '),
      child: Material(
        key: Key('realtimeTrainPopover-${train.id}'),
        color: EasySubwayPopoverColors.surface,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(EasySubwayRadius.card),
          side: const BorderSide(color: EasySubwayPopoverColors.actionSurface),
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 4, 4, 10),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  SizedBox(
                    width: 20,
                    height: 20,
                    child: DecoratedBox(
                      decoration: ShapeDecoration(
                        color: train.lineColor,
                        shape: const CircleBorder(),
                      ),
                      child: Center(
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          child: Padding(
                            padding: const EdgeInsets.all(2),
                            child: Text(
                              train.lineBadgeLabel,
                              style: const TextStyle(
                                color: EasySubwayColorPrimitives.neutralWhite,
                                fontSize: 10,
                                fontWeight: EasySubwayFontWeight.emphasis,
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 6),
                  if (train.isExpress) ...[
                    DecoratedBox(
                      key: const Key('realtimeTrainPopoverExpressBadge'),
                      decoration: ShapeDecoration(
                        color: EasySubwayAccessibleColors.red,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(
                            EasySubwayRadius.control,
                          ),
                        ),
                      ),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 4,
                          vertical: 1.5,
                        ),
                        child: Text(
                          l10n.realtimeExpressBadgeShort,
                          style: const TextStyle(
                            color: EasySubwayColorPrimitives.neutralWhite,
                            fontSize: 10,
                            fontWeight: EasySubwayFontWeight.emphasis,
                            height: 1.1,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 5),
                  ],
                  Flexible(
                    child: Text(
                      l10n.realtimeTrainNumberLabel(train.trainNo),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: EasySubwayPopoverColors.onSurface,
                        fontSize: 13,
                        fontWeight: EasySubwayFontWeight.emphasis,
                      ),
                    ),
                  ),
                  const SizedBox(width: 4),
                  SizedBox(
                    width: EasySubwayTouchTarget.iconOnly,
                    height: EasySubwayTouchTarget.iconOnly,
                    child: IconButton(
                      key: const Key('realtimeTrainPopoverCloseButton'),
                      style: IconButton.styleFrom(
                        minimumSize: const Size.square(
                          EasySubwayTouchTarget.iconOnly,
                        ),
                        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        padding: EdgeInsets.zero,
                      ),
                      iconSize: 18,
                      tooltip: l10n.commonClose,
                      color: EasySubwayPopoverColors.onSurface,
                      onPressed: onClose,
                      icon: const AppSvgIcon.tabler(
                        'x',
                        size: 18,
                        color: EasySubwayPopoverColors.onSurface,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 4),
              Text(
                destinationText,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  color: EasySubwayPopoverColors.onSurface,
                  fontSize: 12,
                  fontWeight: EasySubwayFontWeight.regular,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                train.statusSummaryOf(l10n),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  color: EasySubwayPopoverColors.onSurface.withValues(
                    alpha: 0.85,
                  ),
                  fontSize: 12,
                ),
              ),
              if (cars.isNotEmpty) ...[
                const SizedBox(height: 8),
                _TrainCarCongestionSection(cars: cars),
              ],
              const SizedBox(height: 4),
              Text(
                l10n.realtimeTrainPositionNote,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  color: EasySubwayPopoverColors.onSurface.withValues(
                    alpha: 0.65,
                  ),
                  fontSize: 10,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

({Color surface, Color content}) _congestionPalette(
  RealtimeTrainCongestionGrade grade,
) {
  return switch (grade) {
    RealtimeTrainCongestionGrade.relaxed => (
      surface: EasySubwayCongestionColors.relaxedSurface,
      content: EasySubwayCongestionColors.relaxedContent,
    ),
    RealtimeTrainCongestionGrade.normal => (
      surface: EasySubwayCongestionColors.normalSurface,
      content: EasySubwayCongestionColors.normalContent,
    ),
    RealtimeTrainCongestionGrade.caution => (
      surface: EasySubwayCongestionColors.cautionSurface,
      content: EasySubwayCongestionColors.cautionContent,
    ),
    RealtimeTrainCongestionGrade.crowded => (
      surface: EasySubwayCongestionColors.crowdedSurface,
      content: EasySubwayCongestionColors.crowdedContent,
    ),
  };
}

class _TrainCarCongestionSection extends StatelessWidget {
  const _TrainCarCongestionSection({required this.cars});

  final List<RealtimeTrainCarCongestion> cars;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final summary = cars
        .map(
          (car) =>
              '${l10n.realtimeCarLabel(car.carNumber.toString())} '
              '${car.grade.labelOf(l10n)} ${car.rateLabel}',
        )
        .join(', ');
    return Semantics(
      container: true,
      label: l10n.realtimeCarCongestionSemantics(
        l10n.realtimeCarCongestionTitle,
        summary,
      ),
      child: ExcludeSemantics(
        child: Column(
          key: const Key('realtimeTrainCongestionSection'),
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const SizedBox(
              height: 1,
              width: double.infinity,
              child: ColoredBox(color: EasySubwayPopoverColors.actionSurface),
            ),
            const SizedBox(height: 8),
            Text(
              l10n.realtimeCarCongestionTitle,
              style: const TextStyle(
                color: EasySubwayPopoverColors.onSurface,
                fontSize: 11,
                fontWeight: EasySubwayFontWeight.emphasis,
                height: 1.1,
              ),
            ),
            const SizedBox(height: 6),
            Wrap(
              spacing: 8,
              runSpacing: 3,
              children: [
                for (final grade in RealtimeTrainCongestionGrade.values)
                  _CongestionLegendItem(grade: grade),
              ],
            ),
            const SizedBox(height: 6),
            LayoutBuilder(
              builder: (context, constraints) {
                const gap = 2.0;
                final cellWidth =
                    (constraints.maxWidth - gap * (cars.length - 1)) /
                    cars.length;
                return Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    for (var i = 0; i < cars.length; i += 1) ...[
                      if (i > 0) const SizedBox(width: gap),
                      SizedBox(
                        width: cellWidth,
                        child: _TrainCarCongestionCell(car: cars[i]),
                      ),
                    ],
                  ],
                );
              },
            ),
          ],
        ),
      ),
    );
  }
}

class _CongestionLegendItem extends StatelessWidget {
  const _CongestionLegendItem({required this.grade});

  final RealtimeTrainCongestionGrade grade;

  @override
  Widget build(BuildContext context) {
    final palette = _congestionPalette(grade);
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        SizedBox(
          width: 6,
          height: 6,
          child: DecoratedBox(
            decoration: ShapeDecoration(
              color: palette.content,
              shape: const CircleBorder(),
            ),
          ),
        ),
        const SizedBox(width: 3),
        Text(
          grade.labelOf(context.l10n),
          style: TextStyle(
            color: EasySubwayPopoverColors.onSurface.withValues(alpha: 0.78),
            fontSize: 8.5,
            height: 1.0,
          ),
        ),
      ],
    );
  }
}

class _TrainCarCongestionCell extends StatelessWidget {
  const _TrainCarCongestionCell({required this.car});

  final RealtimeTrainCarCongestion car;

  @override
  Widget build(BuildContext context) {
    final palette = _congestionPalette(car.grade);
    final secondary = EasySubwayPopoverColors.onSurface.withValues(alpha: 0.85);
    return KeyedSubtree(
      key: Key('realtimeTrainCarCongestion-${car.carNumber}'),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          SizedBox(
            width: double.infinity,
            height: 12,
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Text(
                context.l10n.realtimeCarLabel(car.carNumber.toString()),
                maxLines: 1,
                style: TextStyle(
                  color: secondary,
                  fontSize: 9,
                  fontWeight: EasySubwayFontWeight.emphasis,
                  height: 1.1,
                ),
              ),
            ),
          ),
          const SizedBox(height: 2),
          SizedBox(
            width: double.infinity,
            height: 22,
            child: DecoratedBox(
              decoration: ShapeDecoration(
                color: palette.surface,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(EasySubwayRadius.control),
                ),
              ),
              child: Center(
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 2),
                    child: Text(
                      car.grade.labelOf(context.l10n),
                      maxLines: 1,
                      style: TextStyle(
                        color: palette.content,
                        fontSize: 9,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        height: 1.0,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
          const SizedBox(height: 2),
          SizedBox(
            width: double.infinity,
            height: 12,
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Text(
                car.rateLabel,
                maxLines: 1,
                style: TextStyle(color: secondary, fontSize: 8.5, height: 1.0),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
