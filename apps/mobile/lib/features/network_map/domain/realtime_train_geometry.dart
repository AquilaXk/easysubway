part of 'realtime_train_projector.dart';

/// 누적 거리 테이블을 사전 계산한 단일 track sub-polyline.
/// 정점 목록을 Float64List 평면 배열로 한 번 순회해 누적 거리를 캐시하므로
/// 임의의 거리 `d` 샘플링이 O(log V) 이진 탐색으로 동작한다.
class _MeasuredPolyline {
  _MeasuredPolyline._(this.xs, this.ys, this.cumulativeDistances);

  factory _MeasuredPolyline.fromPoints(List<Offset> points) {
    final count = points.length;
    final xs = Float64List(count);
    final ys = Float64List(count);
    final cumulative = Float64List(count);
    var total = 0.0;
    for (var i = 0; i < count; i += 1) {
      final p = points[i];
      xs[i] = p.dx;
      ys[i] = p.dy;
      if (i > 0) {
        final dx = xs[i] - xs[i - 1];
        final dy = ys[i] - ys[i - 1];
        total += math.sqrt(dx * dx + dy * dy);
        cumulative[i] = total;
      }
    }
    return _MeasuredPolyline._(xs, ys, cumulative);
  }

  final Float64List xs;
  final Float64List ys;
  final Float64List cumulativeDistances;

  double get totalLength =>
      cumulativeDistances.isEmpty ? 0.0 : cumulativeDistances.last;

  /// [target]을 이 폴리라인에 최근접 투영한다. 반환: `(누적거리, 최근접 제곱거리)`.
  ({double distanceAlong, double sqDistance}) project(Offset target) {
    final tx = target.dx;
    final ty = target.dy;
    var bestSq = double.infinity;
    var bestAlong = 0.0;
    for (var i = 1; i < xs.length; i += 1) {
      final ax = xs[i - 1];
      final ay = ys[i - 1];
      final abx = xs[i] - ax;
      final aby = ys[i] - ay;
      final abLenSq = abx * abx + aby * aby;
      double t;
      if (abLenSq <= 0) {
        t = 0.0;
      } else {
        t = (((tx - ax) * abx) + ((ty - ay) * aby)) / abLenSq;
        if (t < 0.0) {
          t = 0.0;
        } else if (t > 1.0) {
          t = 1.0;
        }
      }
      final dx = tx - (ax + abx * t);
      final dy = ty - (ay + aby * t);
      final sq = dx * dx + dy * dy;
      if (sq < bestSq) {
        bestSq = sq;
        final segLen = cumulativeDistances[i] - cumulativeDistances[i - 1];
        bestAlong = cumulativeDistances[i - 1] + segLen * t;
      }
    }
    return (distanceAlong: bestAlong, sqDistance: bestSq);
  }

  /// 누적 거리 [distanceAlong] 위치의 좌표와 접선 방향각을 구한다.
  /// [forward]가 false면 역방향(감소 방향) 접선 각도를 돌려준다.
  ({Offset position, double headingRadians}) sampleAt(
    double distanceAlong, {
    required bool forward,
  }) {
    assert(xs.length >= 2);
    final clamped = distanceAlong.clamp(0.0, totalLength);
    var lo = 0;
    var hi = cumulativeDistances.length - 1;
    while (lo + 1 < hi) {
      final mid = (lo + hi) >> 1;
      if (cumulativeDistances[mid] <= clamped) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    if (!forward && lo > 0 && clamped <= cumulativeDistances[lo] + 1e-9) {
      hi = lo;
      lo -= 1;
    }
    final ax = xs[lo];
    final ay = ys[lo];
    final dx = xs[hi] - ax;
    final dy = ys[hi] - ay;
    final segStart = cumulativeDistances[lo];
    final segEnd = cumulativeDistances[hi];
    final segLen = segEnd - segStart;
    final t = segLen <= 0
        ? 0.0
        : ((clamped - segStart) / segLen).clamp(0.0, 1.0);
    final pos = Offset(ax + dx * t, ay + dy * t);
    final dirX = forward ? dx : -dx;
    final dirY = forward ? dy : -dy;
    final heading = (dirX * dirX + dirY * dirY) > 0
        ? math.atan2(dirY, dirX)
        : 0.0;
    return (position: pos, headingRadians: heading);
  }
}

class _ResolvedTrackSegment {
  const _ResolvedTrackSegment.polyline({
    required this.polyline,
    required this.distA,
    required this.distB,
  }) : start = Offset.zero,
       chord = Offset.zero,
       chordHeading = 0.0;

  const _ResolvedTrackSegment.chord({
    required this.start,
    required this.chord,
    required this.chordHeading,
  }) : polyline = null,
       distA = 0.0,
       distB = 0.0;

  final _MeasuredPolyline? polyline;
  final double distA;
  final double distB;
  final Offset start;
  final Offset chord;
  final double chordHeading;

  ({Offset position, double headingRadians}) sample(double clampedFraction) {
    final poly = polyline;
    if (poly != null) {
      final targetDist = distA + (distB - distA) * clampedFraction;
      return poly.sampleAt(targetDist, forward: distB >= distA);
    }
    return (
      position: Offset(
        start.dx + chord.dx * clampedFraction,
        start.dy + chord.dy * clampedFraction,
      ),
      headingRadians: chordHeading,
    );
  }
}
