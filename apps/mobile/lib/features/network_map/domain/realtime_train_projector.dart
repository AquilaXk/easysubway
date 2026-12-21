import 'dart:collection';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' show Color, Offset, Rect, Size;

import '../../../accessible_design.dart';
import '../../realtime/realtime_repository.dart';
import 'map_camera.dart';
import 'network_map_models.dart';
import 'realtime_train_coverage.dart';
import 'route_map_design_space.dart';
import 'structured_route_map.dart';

/// 실시간 열차 마커가 나타나기 시작하는 최소 역 간 화면 간격(dp).
///
/// 참조 앱 실기기(SM-A175N) 배율 대조 근거:
/// - 개요 배율(역 출구 미표시, 화면 폭 ~1.1km)에서는 열차를 숨긴다.
/// - 역 상세 배율(출구·승강장 노출, 화면 폭 ~550m)부터 열차가 표시된다.
/// 우리 수도권 노선도에서는 중앙 인접 역 간격이 42dp 이상일 때 역 간 선로 위에
/// 열차 마커(최소 길이 32dp)가 역명을 덮지 않고 읽힌다.
const double kRealtimeTrainMinStationSpacingDp = 42.0;

/// 참조 앱 실기기(SM-A175N, density 2.8125x)에서 실측한 열차 마커 비율(약 2.38:1)
/// 기반 크기(dp).
/// - 임계 배율 직후: 32.0 × 13.5 dp (비율 2.37:1, 역명 가림 최소화)
/// - 깊은 확대 배율: 44.0 × 18.5 dp (비율 2.38:1, 참조 앱 역 상세 41.6×17.1 dp 정합)
const Size kRealtimeTrainMarkerMinSize = Size(32.0, 13.5);
const Size kRealtimeTrainMarkerMaxSize = Size(44.0, 18.5);

/// 마커 크기가 [kRealtimeTrainMarkerMinSize]에서 [kRealtimeTrainMarkerMaxSize]로
/// 선형 확장되는 상한 역 간격(dp).
const double kRealtimeTrainMaxScaleStationSpacingDp = 120.0;

/// 제공기관 `updnLine=0(상행)`이 `station_lines.line_sequence` 증가 방향과 일치하는 노선.
/// (일반 노선과 2호선 본선은 `0(상행·내선)`=sequence 감소, `1(하행·외선)`=sequence 증가.)
const Set<String> _kReversedDirectionSequenceLineIds = {'line-30886152e4f8'};

/// 6호선 응암순환 단방향 루프 노선 ID.
const String _kLine6OneWayLoopId = 'line-3f41718e0833';

/// GTX-A 노선 ID(북부 서울역~운정중앙 구간은 상행이 운정중앙 방면).
const String _kGtxALineId = 'line-8604048b6430';

/// 제공기관 실운영 역명·행선지 관용 표기를 노선도 역명으로 정규화하는 노선별 별칭.
const Map<String, Map<String, String>> _kProviderStationAliasesByLine = {
  'seoul-2': {'성수지선': '성수', '성수종착': '성수', '신도림지선': '신도림'},
  'line-15b3b8a93259': {'뚝섬유원지': '자양'},
  'line-3f41718e0833': {'응암순환': '응암'},
  'line-e4939a4b4713': {'세종왕릉': '세종대왕릉'},
};

/// 현재 카메라 배율에서 인접 역 간 중앙값 화면 거리(dp).
double realtimeTrainStationSpacingDp({
  required MapCameraState camera,
  required double designScale,
}) {
  if (designScale <= 0 || !designScale.isFinite || !camera.scale.isFinite) {
    return 0;
  }
  return (kRouteMapDesignStationSpacingPx / designScale) * camera.scale;
}

/// 현재 카메라 배율이 실시간 열차 표시 임계 이상인지 판정한다.
bool shouldShowRealtimeTrains({
  required MapCameraState camera,
  required double designScale,
}) {
  return realtimeTrainStationSpacingDp(
        camera: camera,
        designScale: designScale,
      ) >=
      kRealtimeTrainMinStationSpacingDp;
}

/// 현재 카메라 배율에 맞는 열차 마커 화면 크기(dp).
Size realtimeTrainMarkerSize({
  required MapCameraState camera,
  required double designScale,
}) {
  final spacingDp = realtimeTrainStationSpacingDp(
    camera: camera,
    designScale: designScale,
  );
  final span =
      kRealtimeTrainMaxScaleStationSpacingDp -
      kRealtimeTrainMinStationSpacingDp;
  final t = ((spacingDp - kRealtimeTrainMinStationSpacingDp) / span).clamp(
    0.0,
    1.0,
  );
  return Size(
    kRealtimeTrainMarkerMinSize.width +
        (kRealtimeTrainMarkerMaxSize.width -
                kRealtimeTrainMarkerMinSize.width) *
            t,
    kRealtimeTrainMarkerMinSize.height +
        (kRealtimeTrainMarkerMaxSize.height -
                kRealtimeTrainMarkerMinSize.height) *
            t,
  );
}

/// 운행 정보 기준 열차 상태.
enum RealtimeTrainMotionState {
  approaching,
  arrived,
  departed,
  inTransit;

  String get koreanLabel => switch (this) {
    RealtimeTrainMotionState.approaching => '진입',
    RealtimeTrainMotionState.arrived => '도착(정차)',
    RealtimeTrainMotionState.departed => '출발',
    RealtimeTrainMotionState.inTransit => '운행 중',
  };
}

/// 상행(내선) / 하행(외선) 진행 방향.
enum RealtimeTrainDirection {
  up,
  down;

  String koreanLabel({required bool isCircularLine}) => switch (this) {
    RealtimeTrainDirection.up => isCircularLine ? '내선' : '상행',
    RealtimeTrainDirection.down => isCircularLine ? '외선' : '하행',
  };
}

/// 운행 상태 코드/문자열을 정규화한다. 빈 값·미지 코드는 추정하지 않고 null을 반환한다.
RealtimeTrainMotionState? parseRealtimeTrainMotionState(String raw) {
  final normalized = raw.trim();
  return switch (normalized) {
    '0' || '진입' => RealtimeTrainMotionState.approaching,
    '1' || '도착' => RealtimeTrainMotionState.arrived,
    '2' || '출발' => RealtimeTrainMotionState.departed,
    '3' ||
    '전역출발' ||
    '전역 출발' ||
    '운행중' ||
    '운행 중' => RealtimeTrainMotionState.inTransit,
    _ => null,
  };
}

/// 진행 방향 코드/문자열을 정규화한다. 빈 값·미지 코드는 추정하지 않고 null을 반환한다.
RealtimeTrainDirection? parseRealtimeTrainDirection(String raw) {
  final normalized = raw.trim();
  return switch (normalized) {
    '0' || '상행' || '내선' || '내선순환' || '상선' => RealtimeTrainDirection.up,
    '1' || '하행' || '외선' || '외선순환' || '하선' => RealtimeTrainDirection.down,
    _ => null,
  };
}

/// 노선도 좌표계 위에 투영된 실시간 열차 1대.
class ProjectedRealtimeTrain {
  const ProjectedRealtimeTrain({
    required this.id,
    required this.canonicalLineId,
    required this.lineName,
    required this.lineBadgeLabel,
    required this.lineColor,
    required this.trainNo,
    required this.stationId,
    required this.stationName,
    required this.destination,
    required this.direction,
    required this.motionState,
    required this.sourcePosition,
    required this.headingRadians,
    required this.providerReceivedAt,
    required this.sourceNotice,
    this.isCircularLine = false,
  });

  /// 노선 + 열차번호 고유 식별자(이전 위치 보간 키).
  final String id;
  final String canonicalLineId;
  final String lineName;
  final String lineBadgeLabel;
  final Color lineColor;
  final String trainNo;
  final String stationId;
  final String stationName;
  final String destination;
  final RealtimeTrainDirection direction;
  final RealtimeTrainMotionState motionState;

  /// `NetworkMapStation.position`과 동일한 raw source 좌표(원점 `geometry.origin` 차감 전).
  final Offset sourcePosition;

  /// 선로 진행 방향 각도(라디안, +X 오른쪽 = 0, 시계 방향 +Y).
  final double headingRadians;
  final String providerReceivedAt;
  final String sourceNotice;
  final bool isCircularLine;

  String get directionLabel =>
      direction.koreanLabel(isCircularLine: isCircularLine);

  /// 팝오버·접근성 안내용 행선지 문자열('성수종착' -> '성수행', '응암순환(상선)' -> '응암순환').
  String get destinationLabel {
    final trimmed = destination.trim();
    if (trimmed.isEmpty) {
      return directionLabel;
    }
    var display = trimmed;
    if (display.endsWith('종착') && display.length > 2) {
      display = display.substring(0, display.length - 2);
    }
    if (display.contains('순환')) {
      final paren = display.indexOf('(');
      if (paren > 0) {
        display = display.substring(0, paren);
      }
      return '$display · $directionLabel';
    }
    if (display.endsWith('지선') || display.endsWith('행')) {
      return '$display · $directionLabel';
    }
    return '$display행 · $directionLabel';
  }

  String get statusSummary {
    final stationLabel = stationName.endsWith('역')
        ? stationName
        : '$stationName역';
    return '$stationLabel ${motionState.koreanLabel}';
  }

  ProjectedRealtimeTrain copyWith({
    Offset? sourcePosition,
    double? headingRadians,
  }) {
    return ProjectedRealtimeTrain(
      id: id,
      canonicalLineId: canonicalLineId,
      lineName: lineName,
      lineBadgeLabel: lineBadgeLabel,
      lineColor: lineColor,
      trainNo: trainNo,
      stationId: stationId,
      stationName: stationName,
      destination: destination,
      direction: direction,
      motionState: motionState,
      sourcePosition: sourcePosition ?? this.sourcePosition,
      headingRadians: headingRadians ?? this.headingRadians,
      providerReceivedAt: providerReceivedAt,
      sourceNotice: sourceNotice,
      isCircularLine: isCircularLine,
    );
  }
}

/// 두 각도(라디안) 사이 최단 회전 경로 선형 보간.
double lerpAngleRadians(double a, double b, double t) {
  var delta = (b - a) % (math.pi * 2);
  if (delta > math.pi) {
    delta -= math.pi * 2;
  }
  return a + delta * t;
}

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

class _LineIndex {
  _LineIndex({
    required this.lineId,
    required this.providerLineId,
    required this.lineName,
    required this.lineBadgeLabel,
    required this.lineColor,
    required this.isCircular,
    required this.stationsById,
    required this.stationsBySequence,
    required this.stationByExactName,
    required this.stationByBaseName,
    required this.stationBySubName,
    required this.adjacency,
    required this.cycleStationIds,
    required this.topoOrder,
    required this.polylines,
    required this.bounds,
  });

  final String lineId;
  final String providerLineId;
  final String lineName;
  final String lineBadgeLabel;
  final Color lineColor;
  final bool isCircular;
  final Map<String, NetworkMapStation> stationsById;
  final List<NetworkMapStation> stationsBySequence;
  final Map<String, NetworkMapStation> stationByExactName;
  final Map<String, NetworkMapStation> stationByBaseName;
  final Map<String, NetworkMapStation> stationBySubName;
  final Map<String, List<String>> adjacency;
  final Set<String> cycleStationIds;
  final Map<String, int> topoOrder;
  final List<_MeasuredPolyline> polylines;
  final Rect bounds;
  final Map<String, String?> _firstHopCache = <String, String?>{};
  final Map<String, _ResolvedTrackSegment> _segmentCache =
      <String, _ResolvedTrackSegment>{};

  /// 역명 문자열을 이 노선의 커버리지 내 역으로 해석한다.
  NetworkMapStation? resolveStation(String rawName) {
    final key = _normalizeStationKey(rawName);
    if (key.isEmpty) {
      return null;
    }
    final direct = _lookupNormalizedStation(key);
    if (direct != null) {
      return direct;
    }
    final aliases = _kProviderStationAliasesByLine[lineId];
    if (aliases != null) {
      final baseKey = _stripParen(key);
      final aliased = aliases[key] ?? aliases[baseKey];
      if (aliased != null) {
        final resolved = _lookupNormalizedStation(
          _normalizeStationKey(aliased),
        );
        if (resolved != null) {
          return resolved;
        }
      }
    }
    return null;
  }

  NetworkMapStation? _lookupNormalizedStation(String key) {
    final exact = stationByExactName[key];
    if (exact != null) {
      return exact;
    }
    final baseKey = _stripParen(key);
    final base = stationByBaseName[baseKey] ?? stationByExactName[baseKey];
    if (base != null) {
      return base;
    }
    final sub = stationBySubName[baseKey];
    if (sub != null) {
      return sub;
    }
    final innerParen = _extractParen(key);
    if (innerParen != null) {
      return stationByBaseName[innerParen] ??
          stationByExactName[innerParen] ??
          stationBySubName[innerParen];
    }
    return null;
  }

  /// [station]에서 [destination]·[direction]을 반영해 `(prev, next)` 인접 역을 구한다.
  ({NetworkMapStation? prev, NetworkMapStation? next}) resolveNeighbors(
    NetworkMapStation station, {
    required RealtimeTrainDirection direction,
    required String destination,
  }) {
    final neighborIds = adjacency[station.id] ?? const <String>[];
    final neighbors = [for (final id in neighborIds) ?stationsById[id]];
    if (neighbors.isEmpty) {
      return (prev: null, next: null);
    }

    // 1) 6호선 응암순환 단방향 루프 전용 처리(응암->역촌->불광->독바위->연신내->구산->응암->새절).
    if (lineId == _kLine6OneWayLoopId && cycleStationIds.contains(station.id)) {
      return _resolveLine6OneWayLoopNeighbors(
        station,
        neighbors: neighbors,
        direction: direction,
        destination: destination,
      );
    }

    final destStation = resolveStation(destination);

    // 2) 2호선 순환 본선(43역)은 무방향 BFS를 쓰면 원의 짧은 쪽으로 역주행하므로,
    //    지선 행선지가 아닌 한 내선(시계=sequence 감소)/외선(반시계=sequence 증가) 규약을 따른다.
    if (isCircular && cycleStationIds.contains(station.id)) {
      final destOnBranch =
          destStation != null && !cycleStationIds.contains(destStation.id);
      if (destOnBranch) {
        final towardDest = _firstHopToward(station.id, destStation.id);
        final next = towardDest == null ? null : stationsById[towardDest];
        if (next != null) {
          final prev = _pickOppositeNeighbor(station, neighbors, next);
          return (prev: prev, next: next);
        }
      }
      final loopNeighbors = [
        for (final n in neighbors)
          if (cycleStationIds.contains(n.id)) n,
      ];
      if (loopNeighbors.isNotEmpty) {
        return _resolveCircularLoopNeighbors(
          station,
          loopNeighbors: loopNeighbors,
          direction: direction,
        );
      }
    }

    // 3) 일반·분기·지선 노선: 행선지 역이 같은 노선에 해석되면 BFS 최단 경로 첫 홉으로 진행 방향 확정.
    if (destStation != null && destStation.id != station.id) {
      final towardDest = _firstHopToward(station.id, destStation.id);
      final next = towardDest == null ? null : stationsById[towardDest];
      if (next != null) {
        final prev = _pickOppositeNeighbor(station, neighbors, next);
        return (prev: prev, next: next);
      }
    }

    // 4) 행선지로 결정할 수 없으면 위상 순서(topoOrder, 없으면 sequence) + 노선 방향 규약으로 판정.
    final reverse =
        _kReversedDirectionSequenceLineIds.contains(lineId) ||
        (lineId == _kGtxALineId && station.sequence >= 5);
    final wantHigherOrder =
        (direction == RealtimeTrainDirection.down) ^ reverse;

    final stationOrder = topoOrder[station.id] ?? station.sequence;
    NetworkMapStation? next;
    NetworkMapStation? prev;
    for (final candidate in neighbors) {
      final candidateOrder = topoOrder[candidate.id] ?? candidate.sequence;
      final delta = candidateOrder - stationOrder;
      if (delta == 0) {
        continue;
      }
      if ((delta > 0) == wantHigherOrder) {
        next ??= candidate;
      } else {
        prev ??= candidate;
      }
    }
    return (prev: prev, next: next);
  }

  ({NetworkMapStation? prev, NetworkMapStation? next})
  _resolveCircularLoopNeighbors(
    NetworkMapStation station, {
    required List<NetworkMapStation> loopNeighbors,
    required RealtimeTrainDirection direction,
  }) {
    // 2호선 본선: 시청(1)->충정로(2)->...->사당(19)->성수(34)->을지로입구(43)->시청(1).
    // 외선(down, 반시계) = sequence 증가, 내선(up, 시계) = sequence 감소.
    final wantHigherSequence = direction == RealtimeTrainDirection.down;
    final wrapThreshold = math.max(2, cycleStationIds.length ~/ 2);
    NetworkMapStation? next;
    NetworkMapStation? prev;
    for (final candidate in loopNeighbors) {
      final delta = candidate.sequence - station.sequence;
      if (delta == 0) continue;
      final isHigher = delta.abs() > wrapThreshold ? delta < 0 : delta > 0;
      if (isHigher == wantHigherSequence) {
        next ??= candidate;
      } else {
        prev ??= candidate;
      }
    }
    return (prev: prev, next: next);
  }

  ({NetworkMapStation? prev, NetworkMapStation? next})
  _resolveLine6OneWayLoopNeighbors(
    NetworkMapStation station, {
    required List<NetworkMapStation> neighbors,
    required RealtimeTrainDirection direction,
    required String destination,
  }) {
    final loopNeighbors = [
      for (final n in neighbors)
        if (cycleStationIds.contains(n.id)) n,
    ]..sort((a, b) => a.sequence.compareTo(b.sequence));
    final outsideNeighbors = [
      for (final n in neighbors)
        if (!cycleStationIds.contains(n.id)) n,
    ];

    if (outsideNeighbors.isNotEmpty) {
      // 응암(분기역): 상행·응암순환은 루프 진입(새절->응암->역촌), 하행은 루프 탈출(구산->응암->새절).
      final enterLoop =
          direction == RealtimeTrainDirection.up ||
          destination.contains('응암순환');
      final stem = outsideNeighbors.first;
      final entryNeighbor = loopNeighbors.isNotEmpty
          ? loopNeighbors.first
          : null;
      final exitNeighbor = loopNeighbors.isNotEmpty ? loopNeighbors.last : null;
      return enterLoop
          ? (prev: stem, next: entryNeighbor)
          : (prev: exitNeighbor, next: stem);
    }

    // 역촌(2)->불광(3)->독바위(4)->연신내(5)->구산(6)->응암(1) 단방향 순환.
    final wrapThreshold = math.max(2, cycleStationIds.length ~/ 2);
    NetworkMapStation? next;
    NetworkMapStation? prev;
    for (final candidate in loopNeighbors) {
      final delta = candidate.sequence - station.sequence;
      if (delta == 0) continue;
      final isForward = delta.abs() > wrapThreshold ? delta < 0 : delta > 0;
      if (isForward) {
        next ??= candidate;
      } else {
        prev ??= candidate;
      }
    }
    return (prev: prev, next: next);
  }

  NetworkMapStation? _pickOppositeNeighbor(
    NetworkMapStation station,
    List<NetworkMapStation> neighbors,
    NetworkMapStation next,
  ) {
    final others = neighbors.where((n) => n.id != next.id).toList();
    if (others.isEmpty) {
      return null;
    }
    if (others.length == 1) {
      return others.first;
    }
    // 분기역에서는 next 벡터와 가장 반대 방향(내적 최소) 이웃을 prev로 선택.
    final cur = _offsetOf(station);
    final nextVec = _offsetOf(next) - cur;
    final nextLen = nextVec.distance;
    if (nextLen <= 0) {
      return others.first;
    }
    final ux = nextVec.dx / nextLen;
    final uy = nextVec.dy / nextLen;
    NetworkMapStation best = others.first;
    var bestDot = double.infinity;
    for (final candidate in others) {
      final v = _offsetOf(candidate) - cur;
      final len = v.distance;
      if (len <= 0) continue;
      final dot = (v.dx / len) * ux + (v.dy / len) * uy;
      if (dot < bestDot) {
        bestDot = dot;
        best = candidate;
      }
    }
    return best;
  }

  String? _firstHopToward(String startId, String targetId) {
    final cacheKey = '$startId\x00$targetId';
    if (_firstHopCache.containsKey(cacheKey)) {
      return _firstHopCache[cacheKey];
    }
    final queue = Queue<String>()..add(startId);
    final firstHop = <String, String>{};
    final visited = <String>{startId};
    while (queue.isNotEmpty) {
      final current = queue.removeFirst();
      final neighbors = adjacency[current];
      if (neighbors == null) continue;
      for (final next in neighbors) {
        if (!visited.add(next)) continue;
        final hop = current == startId ? next : firstHop[current]!;
        if (next == targetId) {
          _firstHopCache[cacheKey] = hop;
          return hop;
        }
        firstHop[next] = hop;
        queue.add(next);
      }
    }
    _firstHopCache[cacheKey] = null;
    return null;
  }

  /// 두 인접 역 [from] → [to] 사이 선로 위 [fraction] (0..1) 지점 좌표와 진행 각도.
  ({Offset position, double headingRadians}) sampleSegment(
    NetworkMapStation from,
    NetworkMapStation to,
    double fraction,
  ) {
    final clamped = fraction.clamp(0.0, 1.0);
    final cacheKey = '${from.id}\x00${to.id}';
    final cached = _segmentCache[cacheKey];
    if (cached != null) {
      return cached.sample(clamped);
    }
    final a = _offsetOf(from);
    final b = _offsetOf(to);
    final chord = b - a;
    final chordLen = chord.distance;
    if (chordLen <= 0) {
      final resolved = _ResolvedTrackSegment.chord(
        start: a,
        chord: Offset.zero,
        chordHeading: 0.0,
      );
      _segmentCache[cacheKey] = resolved;
      return resolved.sample(clamped);
    }

    // track polyline 투영 허용 오차: 역 간 직선 거리의 35% 이내.
    final maxSnapSq = math.max(25.0, (chordLen * 0.35) * (chordLen * 0.35));
    _MeasuredPolyline? bestPoly;
    var bestDistA = 0.0;
    var bestDistB = 0.0;
    var bestScore = double.infinity;
    for (final poly in polylines) {
      final pa = poly.project(a);
      if (pa.sqDistance > maxSnapSq) continue;
      final pb = poly.project(b);
      if (pb.sqDistance > maxSnapSq) continue;
      final arcLen = (pb.distanceAlong - pa.distanceAlong).abs();
      // 순환선 wrap 등 비정상 우회 방지: 호 길이가 직선 거리의 2.5배를 넘으면 제외.
      if (arcLen <= 0 || arcLen > chordLen * 2.5) continue;
      final score = pa.sqDistance + pb.sqDistance;
      if (score < bestScore) {
        bestScore = score;
        bestPoly = poly;
        bestDistA = pa.distanceAlong;
        bestDistB = pb.distanceAlong;
      }
    }

    final resolved = bestPoly != null
        ? _ResolvedTrackSegment.polyline(
            polyline: bestPoly,
            distA: bestDistA,
            distB: bestDistB,
          )
        : _ResolvedTrackSegment.chord(
            start: a,
            chord: chord,
            chordHeading: math.atan2(chord.dy, chord.dx),
          );
    _segmentCache[cacheKey] = resolved;
    return resolved.sample(clamped);
  }
}

/// 노선도 데이터에서 1회 구축해 재사용하는 실시간 열차 투영 인덱스.
class RealtimeTrainProjector {
  RealtimeTrainProjector._(this._lineIndices, {required this.selectedRegion});

  factory RealtimeTrainProjector.fromMapData({
    required NetworkMapData data,
    required StructuredRouteMap structuredMap,
    required Map<String, Color> lineColors,
  }) {
    if (!isRealtimeTrainCoverageRegion(data.selectedRegion)) {
      return RealtimeTrainProjector._(
        const {},
        selectedRegion: data.selectedRegion,
      );
    }

    final lineNameById = {for (final line in data.lines) line.id: line.name};
    final polylinesByLineId = <String, List<_MeasuredPolyline>>{
      for (final geom in structuredMap.lines)
        geom.lineId: [
          for (final pts in geom.polylines)
            if (pts.length >= 2) _MeasuredPolyline.fromPoints(pts),
        ],
    };

    // 커버리지 내 노선·역만 수집한다(19개 노선·699역 경계 엄수).
    final stationsByLine = <String, List<NetworkMapStation>>{};
    for (final station in data.stations) {
      if (!isRealtimeTrainCoveredStation(
        stationId: station.id,
        lineId: station.lineId,
      )) {
        continue;
      }
      (stationsByLine[station.lineId] ??= []).add(station);
    }

    final edgesByLine = <String, List<NetworkMapEdge>>{};
    for (final edge in data.edges) {
      if (realtimeCoveredLineById(edge.lineId) == null) {
        continue;
      }
      (edgesByLine[edge.lineId] ??= []).add(edge);
    }

    final lineIndices = <String, _LineIndex>{};
    for (final entry in stationsByLine.entries) {
      final lineId = entry.key;
      final stations = List<NetworkMapStation>.of(entry.value)
        ..sort((a, b) => a.sequence.compareTo(b.sequence));
      if (stations.isEmpty) continue;

      final stationsById = <String, NetworkMapStation>{};
      final byExact = <String, NetworkMapStation>{};
      final byBase = <String, NetworkMapStation>{};
      final bySub = <String, NetworkMapStation>{};
      var minX = double.infinity;
      var maxX = double.negativeInfinity;
      var minY = double.infinity;
      var maxY = double.negativeInfinity;

      for (final station in stations) {
        stationsById[station.id] = station;
        final exactKey = _normalizeStationKey(station.nameKo);
        if (exactKey.isNotEmpty) {
          byExact.putIfAbsent(exactKey, () => station);
          final baseKey = _stripParen(exactKey);
          if (baseKey.isNotEmpty) {
            byBase.putIfAbsent(baseKey, () => station);
          }
          final subKey = _extractParen(exactKey);
          if (subKey != null && subKey.isNotEmpty) {
            bySub.putIfAbsent(subKey, () => station);
          }
        }
        final x = station.position.x.toDouble();
        final y = station.position.y.toDouble();
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }

      // 인접 그래프 구축(edges 우선, 없으면 sequence 순서로 보강).
      // DriftStationRepository._networkMapRideEdges는 `stationId:lineId` 복합 노드 ID를
      // 담아 내려주므로 bare stationId와 복합 ID를 모두 해석한다.
      final adjacencySet = <String, Set<String>>{};
      for (final edge in edgesByLine[lineId] ?? const <NetworkMapEdge>[]) {
        final fromId = _resolveEdgeStationId(
          edge.fromStationId,
          lineId,
          stationsById,
        );
        final toId = _resolveEdgeStationId(
          edge.toStationId,
          lineId,
          stationsById,
        );
        if (fromId == null || toId == null || fromId == toId) {
          continue;
        }
        (adjacencySet[fromId] ??= <String>{}).add(toId);
        (adjacencySet[toId] ??= <String>{}).add(fromId);
      }
      if (adjacencySet.isEmpty && stations.length >= 2) {
        for (var i = 1; i < stations.length; i += 1) {
          final a = stations[i - 1].id;
          final b = stations[i].id;
          if (a == b) continue;
          (adjacencySet[a] ??= <String>{}).add(b);
          (adjacencySet[b] ??= <String>{}).add(a);
        }
      }
      final adjacency = {
        for (final e in adjacencySet.entries)
          e.key: List<String>.unmodifiable(e.value),
      };

      final covered = realtimeCoveredLineById(lineId)!;
      final isCircular = lineId == 'seoul-2';
      final cycleStationIds = _computeCycleStationIds(adjacency);
      final topoOrder = _computeTopologicalOrder(
        stations: stations,
        stationsById: stationsById,
        adjacency: adjacency,
        cycleStationIds: cycleStationIds,
      );
      lineIndices[lineId] = _LineIndex(
        lineId: lineId,
        providerLineId: covered.providerLineId,
        lineName: lineNameById[lineId] ?? covered.providerLineName,
        lineBadgeLabel: covered.badgeShortLabel,
        lineColor:
            lineColors[lineId] ?? EasySubwayAccessibleColors.contentMuted,
        isCircular: isCircular,
        stationsById: stationsById,
        stationsBySequence: stations,
        stationByExactName: byExact,
        stationByBaseName: byBase,
        stationBySubName: bySub,
        adjacency: adjacency,
        cycleStationIds: cycleStationIds,
        topoOrder: topoOrder,
        polylines: polylinesByLineId[lineId] ?? const [],
        bounds: Rect.fromLTRB(minX, minY, maxX, maxY),
      );
    }

    return RealtimeTrainProjector._(
      lineIndices,
      selectedRegion: data.selectedRegion,
    );
  }

  final String selectedRegion;
  final Map<String, _LineIndex> _lineIndices;

  bool get hasCoverage => _lineIndices.isNotEmpty;

  /// 현재 뷰포트([visibleRawSourceRect])에 역이 1개 이상 들어오는 지원 노선 목록.
  /// 화면 밖 노선은 폴링 대상에서 제외한다.
  List<RealtimeCoveredLine> visibleCoveredLines(Rect visibleRawSourceRect) {
    if (_lineIndices.isEmpty || visibleRawSourceRect.isEmpty) {
      return const [];
    }
    final result = <RealtimeCoveredLine>[];
    for (final entry in _lineIndices.entries) {
      final lineIndex = entry.value;
      if (!lineIndex.bounds.overlaps(visibleRawSourceRect)) {
        continue;
      }
      var hasVisibleStation = false;
      for (final station in lineIndex.stationsBySequence) {
        if (visibleRawSourceRect.contains(_offsetOf(station))) {
          hasVisibleStation = true;
          break;
        }
      }
      if (!hasVisibleStation) {
        continue;
      }
      final covered = realtimeCoveredLineById(entry.key);
      if (covered != null) {
        result.add(covered);
      }
    }
    return result;
  }

  /// 단일 노선의 실시간 열차 목록을 노선도 좌표와 진행 각도로 투영한다.
  /// 커버리지 밖 역·매핑 실패 항목은 추정 위치를 만들지 않고 제외한다.
  List<ProjectedRealtimeTrain> projectLine({
    required String canonicalLineId,
    required RealtimeTrainPositionSnapshot snapshot,
  }) {
    final lineIndex = _lineIndices[canonicalLineId];
    if (lineIndex == null ||
        snapshot.status != RealtimeSnapshotStatus.fresh ||
        snapshot.trainPositions.isEmpty) {
      return const [];
    }

    final projected = <ProjectedRealtimeTrain>[];
    final seenIds = <String>{};
    for (final raw in snapshot.trainPositions) {
      if (raw.lineId.trim() != lineIndex.providerLineId) {
        // 대상 노선의 제공기관 노선 ID와 불일치하는 항목은 교차 노선 오투영을 막기 위해 폐기한다.
        continue;
      }
      final trainNo = raw.trainNo.trim();
      if (trainNo.isEmpty) continue;

      final station = lineIndex.resolveStation(raw.stationName);
      if (station == null) {
        // 커버리지 밖 역이거나 식별 불가 역명 → 추정 배치 금지.
        continue;
      }
      final direction = parseRealtimeTrainDirection(raw.direction);
      final motion = parseRealtimeTrainMotionState(raw.trainStatus);
      if (direction == null || motion == null) {
        // 빈 값·미지 운행 상태/방향은 추정 폴백 없이 해당 열차를 폐기한다.
        continue;
      }
      final id = '$canonicalLineId|$trainNo';
      if (!seenIds.add(id)) continue;
      final neighbors = lineIndex.resolveNeighbors(
        station,
        direction: direction,
        destination: raw.destination,
      );

      final placement = _resolvePlacement(
        lineIndex: lineIndex,
        station: station,
        prev: neighbors.prev,
        next: neighbors.next,
        motion: motion,
      );

      projected.add(
        ProjectedRealtimeTrain(
          id: id,
          canonicalLineId: canonicalLineId,
          lineName: lineIndex.lineName,
          lineBadgeLabel: lineIndex.lineBadgeLabel,
          lineColor: lineIndex.lineColor,
          trainNo: trainNo,
          stationId: station.id,
          stationName: station.nameKo,
          destination: raw.destination.trim(),
          direction: direction,
          motionState: motion,
          sourcePosition: placement.position,
          headingRadians: placement.headingRadians,
          providerReceivedAt: raw.providerReceivedAt,
          sourceNotice: snapshot.sourceNotice.isEmpty
              ? '열차 위치는 GPS가 아니라 운행 정보 기준 위치입니다.'
              : snapshot.sourceNotice,
          isCircularLine: lineIndex.isCircular,
        ),
      );
    }

    return _separateOverlappingTrains(projected);
  }

  ({Offset position, double headingRadians}) _resolvePlacement({
    required _LineIndex lineIndex,
    required NetworkMapStation station,
    required NetworkMapStation? prev,
    required NetworkMapStation? next,
    required RealtimeTrainMotionState motion,
  }) {
    final stationOffset = _offsetOf(station);
    switch (motion) {
      case RealtimeTrainMotionState.arrived:
        final heading = next != null
            ? lineIndex.sampleSegment(station, next, 0.0).headingRadians
            : prev != null
            ? lineIndex.sampleSegment(prev, station, 1.0).headingRadians
            : 0.0;
        return (position: stationOffset, headingRadians: heading);
      case RealtimeTrainMotionState.approaching:
        if (prev != null) {
          return lineIndex.sampleSegment(prev, station, 0.78);
        }
        final heading = next != null
            ? lineIndex.sampleSegment(station, next, 0.0).headingRadians
            : 0.0;
        return (position: stationOffset, headingRadians: heading);
      case RealtimeTrainMotionState.departed:
        if (next != null) {
          return lineIndex.sampleSegment(station, next, 0.28);
        }
        final heading = prev != null
            ? lineIndex.sampleSegment(prev, station, 1.0).headingRadians
            : 0.0;
        return (position: stationOffset, headingRadians: heading);
      case RealtimeTrainMotionState.inTransit:
        if (prev != null) {
          return lineIndex.sampleSegment(prev, station, 0.48);
        }
        if (next != null) {
          return lineIndex.sampleSegment(station, next, 0.48);
        }
        return (position: stationOffset, headingRadians: 0.0);
    }
  }

  /// 같은 역·구간에서 겹친 열차를 분리한다.
  /// - 상/하행 반대 방향 열차는 진행 방향 오른편 선로로 좌우 분리한다.
  /// - 동일 방향 열차 2대 이상이 겹치면 선로 접선 방향으로 앞뒤 간격을 벌린다.
  List<ProjectedRealtimeTrain> _separateOverlappingTrains(
    List<ProjectedRealtimeTrain> trains,
  ) {
    if (trains.length < 2) {
      return trains;
    }
    const overlapDistanceSq = 16.0 * 16.0;
    const rightLaneShiftSource = 5.5;
    const sameDirectionStaggerSource = 14.0;
    final adjusted = List<ProjectedRealtimeTrain>.of(trains);
    final visited = List<bool>.filled(trains.length, false);

    for (var i = 0; i < trains.length; i += 1) {
      if (visited[i]) continue;
      final cluster = <int>[i];
      visited[i] = true;
      var cursor = 0;
      while (cursor < cluster.length) {
        final current = cluster[cursor++];
        for (var j = 0; j < trains.length; j += 1) {
          if (visited[j]) continue;
          final d = trains[current].sourcePosition - trains[j].sourcePosition;
          if (d.distanceSquared <= overlapDistanceSq) {
            visited[j] = true;
            cluster.add(j);
          }
        }
      }
      if (cluster.length < 2) continue;

      // 동일 방향 그룹(진행각 차이 60도 이내)으로 묶는다.
      final buckets = <List<int>>[];
      for (final idx in cluster) {
        final h = trains[idx].headingRadians;
        List<int>? targetBucket;
        for (final bucket in buckets) {
          if (math.cos(h - trains[bucket.first].headingRadians) > 0.5) {
            targetBucket = bucket;
            break;
          }
        }
        if (targetBucket != null) {
          targetBucket.add(idx);
        } else {
          buckets.add([idx]);
        }
      }
      final hasDistinctDirections = buckets.length >= 2;

      for (final bucket in buckets) {
        bucket.sort((a, b) => trains[a].trainNo.compareTo(trains[b].trainNo));
        final count = bucket.length;
        for (var slot = 0; slot < count; slot += 1) {
          final idx = bucket[slot];
          final t = trains[idx];
          var delta = Offset.zero;
          if (hasDistinctDirections) {
            // +X 오른쪽, +Y 아래쪽 좌표계에서 진행 벡터 (cos θ, sin θ)의 오른편 법선은 (-sin θ, cos θ).
            delta +=
                Offset(
                  -math.sin(t.headingRadians),
                  math.cos(t.headingRadians),
                ) *
                rightLaneShiftSource;
          }
          if (count >= 2) {
            final centered = slot - (count - 1) * 0.5;
            delta +=
                Offset(math.cos(t.headingRadians), math.sin(t.headingRadians)) *
                (centered * sameDirectionStaggerSource);
          }
          adjusted[idx] = t.copyWith(sourcePosition: t.sourcePosition + delta);
        }
      }
    }
    return List<ProjectedRealtimeTrain>.unmodifiable(adjusted);
  }
}

/// 2-core 가지치기로 노선 그래프의 순환 루프(2호선 본선·6호선 응암순환) 소속 역 집합을 추출한다.
Set<String> _computeCycleStationIds(Map<String, List<String>> adjacency) {
  if (adjacency.length < 3) {
    return const {};
  }
  final degree = <String, int>{
    for (final entry in adjacency.entries) entry.key: entry.value.length,
  };
  final queue = Queue<String>();
  for (final entry in degree.entries) {
    if (entry.value <= 1) {
      queue.add(entry.key);
    }
  }
  final pruned = <String>{};
  while (queue.isNotEmpty) {
    final id = queue.removeFirst();
    if (!pruned.add(id)) continue;
    for (final neighbor in adjacency[id] ?? const <String>[]) {
      if (pruned.contains(neighbor)) continue;
      final nextDeg = (degree[neighbor] ?? 0) - 1;
      degree[neighbor] = nextDeg;
      if (nextDeg <= 1) {
        queue.add(neighbor);
      }
    }
  }
  return {
    for (final id in adjacency.keys)
      if (!pruned.contains(id)) id,
  };
}

/// 연결 요소별로 시점 역(sequence 증가 방향의 차수 1 시점 → 순환 루프 소속 역 →
/// 종점 leaf → 비순환 내부 역 순, 동률 시 최소 sequence·stationCode)에서 BFS 위상 깊이를 계산한다.
///
/// - 6호선(응암순환 루프 + 새절~신내 본선)·2호선(순환 본선 + 신정·성수지선)처럼
///   순환 루프가 한쪽 끝에 붙은 노선에서 반대쪽 종점 leaf(신내·까치산)가 루트로
///   선택되어 비순환 구간이 sequence와 역전되는 문제를 막는다.
/// - 7호선(온수 42→까치울 1)처럼 연장 구간에서 sequence가 리셋되는 노선에서도
///   시점 leaf(장암 1)가 내부 리셋 역(까치울 1)보다 우선하므로 단조 순서를 유지한다.
/// - 연결 요소의 비순환 엣지에 역전이 발생하면 같은 요소 내 다른 후보 루트와
///   비순환 엣지 sequence 정합 점수(aligned - inverted)를 비교해 저시퀀스 지선
///   stub이 본선을 반전시키는 경우까지 보정한다.
Map<String, int> _computeTopologicalOrder({
  required List<NetworkMapStation> stations,
  required Map<String, NetworkMapStation> stationsById,
  required Map<String, List<String>> adjacency,
  required Set<String> cycleStationIds,
}) {
  int rootTier(NetworkMapStation station) {
    final neighbors = adjacency[station.id] ?? const <String>[];
    if (neighbors.length == 1) {
      final neighbor = stationsById[neighbors.first];
      if (neighbor != null && neighbor.sequence > station.sequence) {
        return 0;
      }
      return 2;
    }
    if (cycleStationIds.contains(station.id)) {
      return 1;
    }
    if (neighbors.isEmpty) {
      return 2;
    }
    return 3;
  }

  Map<String, int> bfsFrom(String rootId) {
    final depths = <String, int>{rootId: 0};
    final queue = Queue<String>()..add(rootId);
    while (queue.isNotEmpty) {
      final current = queue.removeFirst();
      final depth = depths[current]!;
      for (final next in adjacency[current] ?? const <String>[]) {
        if (depths.containsKey(next)) continue;
        depths[next] = depth + 1;
        queue.add(next);
      }
    }
    return depths;
  }

  ({int aligned, int inverted}) nonCycleAlignment(Map<String, int> depths) {
    var aligned = 0;
    var inverted = 0;
    for (final entry in depths.entries) {
      final u = entry.key;
      final su = stationsById[u];
      if (su == null) continue;
      final du = entry.value;
      for (final v in adjacency[u] ?? const <String>[]) {
        if (u.compareTo(v) >= 0) continue;
        if (cycleStationIds.contains(u) && cycleStationIds.contains(v)) {
          continue;
        }
        final sv = stationsById[v];
        final dv = depths[v];
        if (sv == null || dv == null) continue;
        final dSeq = sv.sequence - su.sequence;
        final dTopo = dv - du;
        if (dSeq == 0 || dTopo == 0) continue;
        if ((dTopo > 0) == (dSeq > 0)) {
          aligned++;
        } else {
          inverted++;
        }
      }
    }
    return (aligned: aligned, inverted: inverted);
  }

  final order = <String, int>{};
  final candidates = List<NetworkMapStation>.of(stations)
    ..sort((a, b) {
      final tierCmp = rootTier(a).compareTo(rootTier(b));
      if (tierCmp != 0) return tierCmp;
      final seqCmp = a.sequence.compareTo(b.sequence);
      if (seqCmp != 0) return seqCmp;
      return a.stationCode.compareTo(b.stationCode);
    });

  for (final root in candidates) {
    if (order.containsKey(root.id)) continue;
    var bestDepths = bfsFrom(root.id);
    final initial = nonCycleAlignment(bestDepths);
    if (initial.inverted > 0) {
      var bestScore = initial.aligned - initial.inverted;
      var checkedCycleCandidate = cycleStationIds.contains(root.id);
      for (final alt in candidates) {
        if (alt.id == root.id || !bestDepths.containsKey(alt.id)) continue;
        final tier = rootTier(alt);
        if (tier == 3) continue;
        if (tier == 1) {
          if (checkedCycleCandidate) continue;
          checkedCycleCandidate = true;
        }
        final altDepths = bfsFrom(alt.id);
        final altAlignment = nonCycleAlignment(altDepths);
        final altScore = altAlignment.aligned - altAlignment.inverted;
        if (altScore > bestScore) {
          bestScore = altScore;
          bestDepths = altDepths;
        }
      }
    }
    order.addAll(bestDepths);
  }
  return order;
}

Offset _offsetOf(NetworkMapStation station) =>
    Offset(station.position.x.toDouble(), station.position.y.toDouble());

String? _resolveEdgeStationId(
  String endpoint,
  String lineId,
  Map<String, NetworkMapStation> stationsById,
) {
  if (stationsById.containsKey(endpoint)) {
    return endpoint;
  }
  final suffix = ':$lineId';
  if (endpoint.endsWith(suffix)) {
    final stripped = endpoint.substring(0, endpoint.length - suffix.length);
    if (stationsById.containsKey(stripped)) {
      return stripped;
    }
  }
  return null;
}

final RegExp _kStationWhitespacePattern = RegExp(r'\s+');

String _normalizeStationKey(String raw) {
  var value = raw.trim().replaceAll(_kStationWhitespacePattern, '');
  if (value.length > 1 && value.endsWith('역')) {
    value = value.substring(0, value.length - 1);
  }
  return value;
}

String _stripParen(String normalized) {
  final idx = normalized.indexOf('(');
  if (idx <= 0) return normalized;
  var head = normalized.substring(0, idx);
  if (head.length > 1 && head.endsWith('역')) {
    head = head.substring(0, head.length - 1);
  }
  return head;
}

String? _extractParen(String normalized) {
  final open = normalized.indexOf('(');
  final close = normalized.indexOf(')', open + 1);
  if (open < 0 || close <= open + 1) return null;
  var inner = normalized.substring(open + 1, close);
  if (inner.length > 1 && inner.endsWith('역')) {
    inner = inner.substring(0, inner.length - 1);
  }
  return inner.isEmpty ? null : inner;
}
