part of 'realtime_train_projector.dart';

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
