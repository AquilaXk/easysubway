part of 'realtime_train_projector.dart';

class _LineIndex {
  _LineIndex({
    required this.lineId,
    required this.providerLineId,
    required this.lineName,
    this.lineNameEn = '',
    this.lineNameJa = '',
    this.lineNameZhHans = '',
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
  final String lineNameEn;
  final String lineNameJa;
  final String lineNameZhHans;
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
