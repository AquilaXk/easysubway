import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../design_tokens.dart';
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
  final cullRect = (Offset.zero & camera.viewportSize).inflate(maxRadius);
  final visible = <VisibleRealtimeTrainMarker>[];
  for (final train in trains) {
    final screenCenter = camera.sourceToViewportPoint(
      train.sourcePosition - sourceOrigin,
    );
    if (!screenCenter.dx.isFinite || !screenCenter.dy.isFinite) {
      continue;
    }
    if (!cullRect.contains(screenCenter)) {
      continue;
    }
    visible.add(
      VisibleRealtimeTrainMarker(train: train, screenCenter: screenCenter),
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
  int _lastGeneration = -1;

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

  @override
  void dispose() {
    widget.controller.removeListener(_handleControllerChanged);
    _animationController.dispose();
    for (final painter in _badgePainters.values) {
      painter.dispose();
    }
    _badgePainters.clear();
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
            final trains = widget.controller.evaluateAt(_curvedProgress.value);
            final visible = cullRealtimeTrainsForViewport(
              trains: trains,
              camera: widget.camera,
              sourceOrigin: widget.sourceOrigin,
              markerSize: markerSize,
            );
            if (visible.isEmpty) {
              return const SizedBox.shrink();
            }
            _ensureBadgePainters(visible, markerSize.height * 0.48);
            return CustomPaint(
              key: const Key('networkMapRealtimeTrainOverlay'),
              size: widget.camera.viewportSize,
              painter: RealtimeTrainOverlayPainter(
                markers: visible,
                markerSize: markerSize,
                badgePainters: _badgePainters,
                selectedTrainId: widget.selectedTrainId,
              ),
            );
          },
        ),
      ),
    );
  }
}

/// 참조 앱 실측 비율(약 2.4:1)·형태를 1:1로 맞춘 실시간 열차 마커 페인터.
class RealtimeTrainOverlayPainter extends CustomPainter {
  RealtimeTrainOverlayPainter({
    required this.markers,
    required this.markerSize,
    required this.badgePainters,
    this.selectedTrainId,
  });

  final List<VisibleRealtimeTrainMarker> markers;
  final Size markerSize;
  final Map<String, TextPainter> badgePainters;
  final String? selectedTrainId;

  static final Paint _shadowPaint = Paint()
    ..style = PaintingStyle.fill
    ..color = EasySubwayFanMenuColors.pinClearShadow
    ..isAntiAlias = true;

  static final Paint _bodyFillPaint = Paint()
    ..style = PaintingStyle.fill
    ..color = EasySubwayAccessibleColors.surfaceDefault
    ..isAntiAlias = true;

  static final Paint _bodyStrokePaint = Paint()
    ..style = PaintingStyle.stroke
    ..color = EasySubwayAccessibleColors.contentPrimary
    ..strokeWidth = 1.3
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

  @override
  void paint(Canvas canvas, Size size) {
    final w = markerSize.width;
    final h = markerSize.height;
    final halfH = h * 0.5;
    final bodyRect = Rect.fromCenter(center: Offset.zero, width: w, height: h);
    final bodyRRect = RRect.fromRectAndRadius(bodyRect, Radius.circular(halfH));
    final badgeRadius = h * 0.36;
    final badgeCenterLocal = Offset(-w * 0.14, 0);

    final accentPaint = Paint()
      ..style = PaintingStyle.fill
      ..isAntiAlias = true;
    final ringPaint = Paint()
      ..style = PaintingStyle.stroke
      ..isAntiAlias = true;

    for (final marker in markers) {
      final train = marker.train;
      final isSelected = train.id == selectedTrainId;
      final isStopped = train.motionState == RealtimeTrainMotionState.arrived;

      canvas.save();
      canvas.translate(marker.screenCenter.dx, marker.screenCenter.dy);
      canvas.rotate(train.headingRadians);

      // 1) 정차 중 또는 선택 강조 외곽 링
      if (isSelected || isStopped) {
        ringPaint
          ..color = train.lineColor.withValues(alpha: isSelected ? 0.9 : 0.45)
          ..strokeWidth = isSelected ? 2.2 : 1.5;
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            bodyRect.inflate(isSelected ? 2.4 : 1.6),
            Radius.circular(halfH + 2.2),
          ),
          ringPaint,
        );
      }

      // 2) 하단 드롭 섀도
      canvas.drawRRect(bodyRRect.shift(const Offset(0, 1.2)), _shadowPaint);

      // 3) 흰색 캡슐형 차체
      canvas.drawRRect(bodyRRect, _bodyFillPaint);

      // 4) 차체 내부 클립 후 노선색 띠 + 전두부 솔리드 윈드실드
      canvas.save();
      canvas.clipRRect(bodyRRect);

      accentPaint.color = train.lineColor;
      final stripeRect = Rect.fromLTWH(w * 0.09, -halfH, w * 0.08, h);
      canvas.drawRect(stripeRect, accentPaint);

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
      canvas.drawPath(windshield, _windshieldPaint);
      canvas.restore();

      // 5) 차체 외곽선
      canvas.drawRRect(bodyRRect, _bodyStrokePaint);

      // 6) 노선 번호 원형 배지(숫자는 항상 정립 표시)
      canvas.save();
      canvas.translate(badgeCenterLocal.dx, badgeCenterLocal.dy);
      canvas.rotate(-train.headingRadians);
      accentPaint.color = train.lineColor;
      canvas.drawCircle(Offset.zero, badgeRadius, accentPaint);
      canvas.drawCircle(Offset.zero, badgeRadius, _badgeBorderPaint);
      final labelPainter = badgePainters[train.lineBadgeLabel];
      if (labelPainter != null) {
        labelPainter.paint(
          canvas,
          Offset(-labelPainter.width * 0.5, -labelPainter.height * 0.5),
        );
      }
      canvas.restore();

      canvas.restore();
    }
  }

  @override
  bool shouldRepaint(covariant RealtimeTrainOverlayPainter oldDelegate) {
    return !identical(oldDelegate.markers, markers) ||
        oldDelegate.markerSize != markerSize ||
        oldDelegate.selectedTrainId != selectedTrainId;
  }
}

/// 열차 마커 탭 시 표시하는 경량 운행 정보 팝오버.
class RealtimeTrainPopover extends StatelessWidget {
  const RealtimeTrainPopover({
    required this.train,
    required this.onClose,
    super.key,
  });

  final ProjectedRealtimeTrain train;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    final destinationText = train.destinationLabel;
    return Semantics(
      container: true,
      label:
          '${train.lineName} ${train.trainNo}열차, $destinationText, ${train.statusSummary}, 운행 정보 기준 위치',
      child: Material(
        key: Key('realtimeTrainPopover-${train.id}'),
        color: EasySubwayPopoverColors.surface,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(EasySubwayRadius.card),
          side: const BorderSide(color: EasySubwayPopoverColors.actionSurface),
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 8, 10),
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
                  Flexible(
                    child: Text(
                      '${train.trainNo}열차',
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
                    width: 28,
                    height: 28,
                    child: IconButton(
                      key: const Key('realtimeTrainPopoverCloseButton'),
                      padding: EdgeInsets.zero,
                      iconSize: 16,
                      tooltip: '닫기',
                      color: EasySubwayPopoverColors.onSurface,
                      onPressed: onClose,
                      icon: const AppSvgIcon.tabler(
                        'x',
                        size: 16,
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
                train.statusSummary,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  color: EasySubwayPopoverColors.onSurface.withValues(
                    alpha: 0.85,
                  ),
                  fontSize: 12,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                '운행 정보 기준 위치',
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
