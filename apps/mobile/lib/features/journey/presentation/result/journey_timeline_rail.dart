part of 'journey_timeline.dart';

/// 선 칸의 한 구간. 탑승은 노선색 실선, 걷기는 회색 점선이다.
class _Track {
  const _Track.solid(this.color) : dotted = false;
  const _Track.walk()
    : color = EasySubwayAccessibleColors.contentMuted,
      dotted = true;

  final Color color;
  final bool dotted;
}

enum _StepMarkerKind { boarding, alighting, endpoint }

class _StepMarker {
  const _StepMarker.boarding({
    required this.svgIconName,
    required this.color,
    required this.time,
  }) : kind = _StepMarkerKind.boarding;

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

  const _RailSpec.walk()
    : above = const _Track.walk(),
      below = const _Track.walk(),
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
    final marker = spec.marker;
    if (marker == null) {
      return CustomPaint(
        painter: _ContinuousRailPainter(spec),
        child: const SizedBox.expand(),
      );
    }

    return Column(
      children: [
        if (spec.above case final track?)
          SizedBox(
            height: EasySubwaySpacing.md,
            width: double.infinity,
            child: CustomPaint(
              painter: _TrackSegmentPainter(
                track: track,
                topInset: 0,
                bottomInset: 3,
              ),
            ),
          )
        else
          const SizedBox(height: EasySubwaySpacing.md),
        _markerIcon(marker),
        const SizedBox(height: 3),
        _markerTime(marker),
        if (spec.below case final track?)
          Expanded(
            child: SizedBox(
              width: double.infinity,
              child: CustomPaint(
                painter: _TrackSegmentPainter(
                  track: track,
                  topInset: 4,
                  bottomInset: 0,
                ),
              ),
            ),
          )
        else
          const Spacer(),
      ],
    );
  }

  Widget _markerIcon(_StepMarker marker) {
    if (marker.kind == _StepMarkerKind.alighting) {
      return SizedBox.square(
        dimension: _markerDiameter,
        child: Center(
          child: SizedBox.square(
            dimension: _alightingDiameter,
            child: DecoratedBox(
              decoration: ShapeDecoration(
                color: EasySubwayAccessibleColors.surface,
                shape: CircleBorder(
                  side: BorderSide(color: marker.color, width: 2.5),
                ),
              ),
              child: Center(
                child: SizedBox.square(
                  dimension: 10,
                  child: DecoratedBox(
                    decoration: ShapeDecoration(
                      color: marker.color,
                      shape: const CircleBorder(),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
    }
    final diameter = marker.kind == _StepMarkerKind.endpoint
        ? _alightingDiameter
        : _markerDiameter;
    final iconSize = marker.kind == _StepMarkerKind.endpoint ? 14.0 : 16.0;
    return SizedBox.square(
      dimension: _markerDiameter,
      child: Center(
        child: SizedBox.square(
          dimension: diameter,
          child: DecoratedBox(
            decoration: ShapeDecoration(
              color: EasySubwayAccessibleColors.surface,
              shape: CircleBorder(
                side: BorderSide(color: marker.color, width: 2),
              ),
            ),
            child: Center(
              child: AppSvgIcon.tabler(
                marker.svgIconName!,
                size: iconSize,
                color: marker.color,
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _markerTime(_StepMarker marker) {
    return DecoratedBox(
      decoration: ShapeDecoration(
        color: EasySubwayAccessibleColors.surface,
        shape: RoundedRectangleBorder(
          side: const BorderSide(color: EasySubwayAccessibleColors.line),
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
        ),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(
          horizontal: _chipHorizontalPadding,
          vertical: 1,
        ),
        child: Text(marker.time, maxLines: 1, style: _chipStyle),
      ),
    );
  }
}

const _alightingDiameter = 24.0;

class _ContinuousRailPainter extends CustomPainter {
  _ContinuousRailPainter(this.spec);

  final _RailSpec spec;

  @override
  void paint(Canvas canvas, Size size) {
    final x = size.width / 2;
    final split = size.height / 2;
    if (spec.above case final track?) {
      _paintTrackSpan(canvas, track, x, 0, split);
    }
    if (spec.below case final track?) {
      _paintTrackSpan(canvas, track, x, split, size.height);
    }
    if (spec.stopDot) {
      canvas.drawCircle(
        Offset(x, size.height / 2),
        _stopDotRadius,
        Paint()..color = EasySubwayAccessibleColors.surface,
      );
    }
  }

  @override
  bool shouldRepaint(_ContinuousRailPainter oldDelegate) =>
      oldDelegate.spec != spec;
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
  final paint = Paint()..color = track.color;
  if (!track.dotted) {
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
  for (
    var y = top + _walkDotGap / 2;
    y <= bottom - _walkDotRadius;
    y += _walkDotGap
  ) {
    canvas.drawCircle(Offset(x, y), _walkDotRadius, paint);
  }
}
