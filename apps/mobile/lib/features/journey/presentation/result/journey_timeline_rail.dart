part of 'journey_timeline.dart';

/// 선 칸의 한 구간. 탑승은 노선색 실선, 걷기는 회색 점선이다.
class _Track {
  const _Track.solid(this.color) : dotted = false;
  const _Track.walk(this.color) : dotted = true;

  final Color color;
  final bool dotted;
}

enum _StepMarkerKind { boarding, alighting, endpoint }

class _StepMarker {
  const _StepMarker.boarding({required this.color, required this.time})
    : kind = _StepMarkerKind.boarding,
      svgIconName = null;

  const _StepMarker.alighting({required this.color, required this.time})
    : kind = _StepMarkerKind.alighting,
      svgIconName = null;

  const _StepMarker.endpoint({
    required this.svgIconName,
    required this.color,
    required this.time,
  }) : kind = _StepMarkerKind.endpoint;

  final _StepMarkerKind kind;
  final String? svgIconName;
  final Color color;
  final String time;
}

class _RailSpec {
  const _RailSpec({this.above, this.below, this.marker, this.stopDot = false});

  _RailSpec.walk(Color color)
    : above = _Track.walk(color),
      below = _Track.walk(color),
      marker = null,
      stopDot = false;

  final _Track? above;
  final _Track? below;
  final _StepMarker? marker;
  final bool stopDot;
}

class _Rail extends StatelessWidget {
  const _Rail({required this.spec});

  final _RailSpec spec;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final marker = spec.marker;
    if (marker == null) {
      return CustomPaint(
        painter: _ContinuousRailPainter(spec, stopDotColor: colors.surface),
        child: const SizedBox.expand(),
      );
    }

    const aboveHeight = EasySubwaySpacing.md;
    return Column(
      children: [
        Stack(
          alignment: Alignment.topCenter,
          children: [
            Positioned.fill(
              child: CustomPaint(
                painter: _MarkerHeaderTrackPainter(
                  above: spec.above,
                  below: spec.below,
                  aboveHeight: aboveHeight,
                ),
              ),
            ),
            Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const SizedBox(height: aboveHeight),
                _markerIcon(context, marker),
                const SizedBox(height: 2),
                _markerTime(context, marker),
              ],
            ),
          ],
        ),
        if (spec.below case final track?)
          Expanded(
            child: SizedBox(
              width: double.infinity,
              child: CustomPaint(
                painter: _TrackSegmentPainter(
                  track: track,
                  topInset: track.dotted ? 3 : 0,
                  bottomInset: 0,
                ),
              ),
            ),
          )
        else ...[
          const SizedBox(height: 8),
          const Spacer(),
        ],
      ],
    );
  }

  Widget _markerIcon(BuildContext context, _StepMarker marker) {
    final colors = EasySubwayPalette.of(context);
    if (marker.kind == _StepMarkerKind.alighting) {
      final mutedTone = colors.inkMuted.withValues(alpha: 0.65);
      return SizedBox.square(
        dimension: _markerDiameter,
        child: DecoratedBox(
          decoration: ShapeDecoration(
            color: colors.surface,
            shape: CircleBorder(side: BorderSide(color: mutedTone, width: 1.5)),
          ),
          child: Center(
            child: AppSvgIcon.tabler('walk', size: 15, color: mutedTone),
          ),
        ),
      );
    }
    if (marker.kind == _StepMarkerKind.boarding) {
      return SizedBox.square(
        dimension: _markerDiameter,
        child: DecoratedBox(
          decoration: ShapeDecoration(
            color: colors.surface,
            shape: CircleBorder(
              side: BorderSide(color: marker.color, width: 1.5),
            ),
          ),
          child: Center(
            child: AppSvgIcon(
              'assets/icons/journey_subway_front.svg',
              size: 16,
              color: marker.color,
            ),
          ),
        ),
      );
    }
    return SizedBox.square(
      dimension: _markerDiameter,
      child: Center(
        child: SizedBox.square(
          dimension: _endpointDiameter,
          child: DecoratedBox(
            decoration: ShapeDecoration(
              color: colors.surface,
              shape: CircleBorder(
                side: BorderSide(color: marker.color, width: 1.5),
              ),
            ),
            child: Center(
              child: AppSvgIcon.tabler(
                marker.svgIconName!,
                size: 14,
                color: marker.color,
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _markerTime(BuildContext context, _StepMarker marker) {
    final colors = EasySubwayPalette.of(context);
    return DecoratedBox(
      decoration: ShapeDecoration(
        color: colors.surface,
        shape: RoundedRectangleBorder(
          side: BorderSide(color: colors.inkMuted.withValues(alpha: 0.35)),
          borderRadius: BorderRadius.circular(EasySubwayRadius.control / 2),
        ),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(
          horizontal: _chipHorizontalPadding,
          vertical: 1,
        ),
        child: Text(marker.time, maxLines: 1, style: _chipStyle(colors)),
      ),
    );
  }
}

const _endpointDiameter = 24.0;

class _MarkerHeaderTrackPainter extends CustomPainter {
  const _MarkerHeaderTrackPainter({
    required this.above,
    required this.below,
    required this.aboveHeight,
  });

  final _Track? above;
  final _Track? below;
  final double aboveHeight;

  @override
  void paint(Canvas canvas, Size size) {
    final x = size.width / 2;
    final markerCenterY = aboveHeight + _markerDiameter / 2;
    if (above case final track?) {
      if (track.dotted) {
        final end = aboveHeight - 2;
        if (end > 0) _paintTrackSpan(canvas, track, x, 0, end);
      } else {
        _paintTrackSpan(canvas, track, x, 0, markerCenterY);
      }
    }
    if (below case final track? when !track.dotted) {
      _paintTrackSpan(canvas, track, x, markerCenterY, size.height);
    }
  }

  @override
  bool shouldRepaint(_MarkerHeaderTrackPainter oldDelegate) =>
      oldDelegate.above != above ||
      oldDelegate.below != below ||
      oldDelegate.aboveHeight != aboveHeight;
}

class _ContinuousRailPainter extends CustomPainter {
  _ContinuousRailPainter(this.spec, {required this.stopDotColor});

  final _RailSpec spec;
  final Color stopDotColor;

  @override
  void paint(Canvas canvas, Size size) {
    final x = size.width / 2;
    final above = spec.above;
    final below = spec.below;
    if (above != null && below != null && above.dotted && below.dotted) {
      _paintTrackSpan(canvas, above, x, 0, size.height);
    } else {
      final split = size.height / 2;
      if (above != null) {
        _paintTrackSpan(canvas, above, x, 0, split);
      }
      if (below != null) {
        _paintTrackSpan(canvas, below, x, split, size.height);
      }
    }
    if (spec.stopDot) {
      canvas.drawCircle(
        Offset(x, size.height / 2),
        _stopDotRadius,
        Paint()..color = stopDotColor,
      );
    }
  }

  @override
  bool shouldRepaint(_ContinuousRailPainter oldDelegate) =>
      oldDelegate.spec != spec || oldDelegate.stopDotColor != stopDotColor;
}

class _TrackSegmentPainter extends CustomPainter {
  const _TrackSegmentPainter({
    required this.track,
    required this.topInset,
    required this.bottomInset,
  });

  final _Track track;
  final double topInset;
  final double bottomInset;

  @override
  void paint(Canvas canvas, Size size) {
    final start = topInset;
    final end = size.height - bottomInset;
    if (end <= start) return;
    _paintTrackSpan(canvas, track, size.width / 2, start, end);
  }

  @override
  bool shouldRepaint(_TrackSegmentPainter oldDelegate) =>
      oldDelegate.track != track ||
      oldDelegate.topInset != topInset ||
      oldDelegate.bottomInset != bottomInset;
}

void _paintTrackSpan(
  Canvas canvas,
  _Track track,
  double x,
  double top,
  double bottom,
) {
  if (!track.dotted) {
    final paint = Paint()..color = track.color;
    canvas.drawRect(
      Rect.fromLTRB(
        x - _rideTrackWidth / 2,
        top,
        x + _rideTrackWidth / 2,
        bottom,
      ),
      paint,
    );
    return;
  }
  final paint = Paint()..color = track.color.withValues(alpha: 0.40);
  for (
    var y = top + _walkDotGap / 2;
    y <= bottom - _walkDotRadius;
    y += _walkDotGap
  ) {
    canvas.drawCircle(Offset(x, y), _walkDotRadius, paint);
  }
}
