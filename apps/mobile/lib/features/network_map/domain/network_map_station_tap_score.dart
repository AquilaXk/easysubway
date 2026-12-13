class NetworkMapStationTapScore
    implements Comparable<NetworkMapStationTapScore> {
  const NetworkMapStationTapScore({
    required this.containsNode,
    required this.containsShape,
    required this.screenDistance,
    required this.stableKey,
  });

  final bool containsNode;
  final bool containsShape;
  final double screenDistance;
  final String stableKey;

  @override
  int compareTo(NetworkMapStationTapScore other) {
    final priority = comparePriority(
      aContainsNode: containsNode,
      aContainsShape: containsShape,
      aDistanceMetric: screenDistance,
      bContainsNode: other.containsNode,
      bContainsShape: other.containsShape,
      bDistanceMetric: other.screenDistance,
    );
    if (priority != 0) {
      return priority;
    }
    return stableKey.compareTo(other.stableKey);
  }

  /// 히트 테스트 핫 루프용 무할당 우선순위 비교기(노드 포함 → 형상 포함 → 거리 지표).
  /// `aDistanceMetric`·`bDistanceMetric`은 단조 증가 거리(예: 거리 또는 제곱거리)를 받는다.
  /// 반환값이 `0`일 때만 호출자가 `stableKey`를 지연 생성해 동률을 깬다.
  static int comparePriority({
    required bool aContainsNode,
    required bool aContainsShape,
    required double aDistanceMetric,
    required bool bContainsNode,
    required bool bContainsShape,
    required double bDistanceMetric,
  }) {
    final nodeComparison = _scoreBool(
      aContainsNode,
    ).compareTo(_scoreBool(bContainsNode));
    if (nodeComparison != 0) {
      return nodeComparison;
    }
    final containsComparison = _scoreBool(
      aContainsShape,
    ).compareTo(_scoreBool(bContainsShape));
    if (containsComparison != 0) {
      return containsComparison;
    }
    return aDistanceMetric.compareTo(bDistanceMetric);
  }

  static int _scoreBool(bool value) => value ? 0 : 1;
}
