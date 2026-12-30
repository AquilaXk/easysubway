import 'dart:collection';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' show Color, Offset, Rect, Size;

import '../../../accessible_design.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/l10n/station_name_l10n.dart';
import '../../realtime/realtime_repository.dart';
import 'map_camera.dart';
import 'network_map_models.dart';
import 'realtime_train_coverage.dart';
import 'route_map_design_space.dart';
import 'structured_route_map.dart';

part 'realtime_train_geometry.dart';
part 'realtime_train_graph.dart';
part 'realtime_train_line_index.dart';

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

/// 실시간 열차 마커 근접 모서리와 선로 중심선 사이의 목표 여백(dp).
///
/// 참조 앱 실기기 실측(1.5~4dp) 범위 안에서, 차체 외곽 스트로크·정차/선택 링
/// (최대 +2.4dp)이 선로를 침범하지 않도록 3.0dp로 잡는다.
const double kRealtimeTrainRightLaneGapDp = 3.0;

/// 진행 방향(heading) 기준 오른편 단위 법선 벡터.
/// +X 오른쪽·+Y 아래쪽 좌표계에서 (cos θ, sin θ)의 오른쪽 법선은 (-sin θ, cos θ).
Offset realtimeTrainRightNormal(double headingRadians) =>
    Offset(-math.sin(headingRadians), math.cos(headingRadians));

/// 마커 중심에서 선로 중심선까지의 화면 오프셋(dp) = 마커 두께 절반 + 여백.
double realtimeTrainRightLaneOffsetDp({required Size markerSize}) =>
    markerSize.height * 0.5 + kRealtimeTrainRightLaneGapDp;

/// 현재 카메라 배율에서 마커 중심을 진행 방향 오른편으로 옮긴 source 좌표.
Offset realtimeTrainRightLaneSourcePosition({
  required Offset sourcePosition,
  required double headingRadians,
  required MapCameraState camera,
  required Size markerSize,
}) {
  if (!camera.scale.isFinite || camera.scale <= 0) {
    return sourcePosition;
  }
  final offsetSource =
      realtimeTrainRightLaneOffsetDp(markerSize: markerSize) / camera.scale;
  return sourcePosition +
      realtimeTrainRightNormal(headingRadians) * offsetSource;
}

/// 현재 카메라 배율에서 마커 중심을 진행 방향 오른편으로 옮긴 화면 좌표(dp).
Offset realtimeTrainRightLaneScreenCenter({
  required Offset sourcePosition,
  required double headingRadians,
  required MapCameraState camera,
  required Offset sourceOrigin,
  required Size markerSize,
}) {
  final base = camera.sourceToViewportPoint(sourcePosition - sourceOrigin);
  return base +
      realtimeTrainRightNormal(headingRadians) *
          realtimeTrainRightLaneOffsetDp(markerSize: markerSize);
}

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

  String get koreanLabel => labelOf(lookupAppLocalizations(const Locale('ko')));

  String labelOf(AppLocalizations l10n) => switch (this) {
    RealtimeTrainMotionState.approaching => l10n.realtimeMotionApproaching,
    RealtimeTrainMotionState.arrived => l10n.realtimeMotionArrived,
    RealtimeTrainMotionState.departed => l10n.realtimeMotionDeparted,
    RealtimeTrainMotionState.inTransit => l10n.realtimeMotionInTransit,
  };
}

/// 상행(내선) / 하행(외선) 진행 방향.
enum RealtimeTrainDirection {
  up,
  down;

  String koreanLabel({required bool isCircularLine}) => labelOf(
    lookupAppLocalizations(const Locale('ko')),
    isCircularLine: isCircularLine,
  );

  String labelOf(AppLocalizations l10n, {required bool isCircularLine}) =>
      switch (this) {
        RealtimeTrainDirection.up =>
          isCircularLine
              ? l10n.realtimeDirectionUpInner
              : l10n.realtimeDirectionUpbound,
        RealtimeTrainDirection.down =>
          isCircularLine
              ? l10n.realtimeDirectionUpOuter
              : l10n.realtimeDirectionDownbound,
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
    this.lineNameEn = '',
    this.lineNameJa = '',
    this.lineNameZhHans = '',
    required this.lineBadgeLabel,
    required this.lineColor,
    required this.trainNo,
    required this.stationId,
    required this.stationName,
    this.stationNameEn = '',
    this.stationNameJa = '',
    this.stationNameZhHans = '',
    this.stationNameZhHant = '',
    required this.destination,
    this.destinationEn = '',
    this.destinationJa = '',
    this.destinationZhHans = '',
    this.destinationZhHant = '',
    required this.direction,
    required this.motionState,
    required this.sourcePosition,
    required this.headingRadians,
    required this.providerReceivedAt,
    required this.sourceNotice,
    this.isCircularLine = false,
    this.isExpress = false,
  });

  /// 노선 + 열차번호 고유 식별자(이전 위치 보간 키).
  final String id;
  final String canonicalLineId;
  final String lineName;
  final String lineNameEn;
  final String lineNameJa;
  final String lineNameZhHans;
  final String lineBadgeLabel;
  final Color lineColor;
  final String trainNo;
  final String stationId;
  final String stationName;
  final String stationNameEn;
  final String stationNameJa;
  final String stationNameZhHans;
  final String stationNameZhHant;
  final String destination;
  final String destinationEn;
  final String destinationJa;
  final String destinationZhHans;
  final String destinationZhHant;
  final RealtimeTrainDirection direction;
  final RealtimeTrainMotionState motionState;

  /// `NetworkMapStation.position`과 동일한 raw source 좌표(원점 `geometry.origin` 차감 전).
  final Offset sourcePosition;

  /// 선로 진행 방향 각도(라디안, +X 오른쪽 = 0, 시계 방향 +Y).
  final double headingRadians;
  final String providerReceivedAt;
  final String sourceNotice;
  final bool isCircularLine;
  final bool isExpress;

  String localizedLineNameOf(AppLocalizations l10n) => localizedLineName(
    l10n,
    lineName,
    lineId: canonicalLineId,
    nameEn: lineNameEn,
    nameJa: lineNameJa,
    nameZhHans: lineNameZhHans,
  );

  String get directionLabel =>
      directionLabelOf(lookupAppLocalizations(const Locale('ko')));

  String directionLabelOf(AppLocalizations l10n) =>
      direction.labelOf(l10n, isCircularLine: isCircularLine);

  /// 팝오버·접근성 안내용 행선지 문자열('성수종착' -> '성수행', '응암순환(상선)' -> '응암순환').
  String get destinationLabel =>
      destinationLabelOf(lookupAppLocalizations(const Locale('ko')));

  String destinationLabelOf(AppLocalizations l10n) {
    final labels = directionLabelOf(l10n);
    final trimmed = destination.trim();
    if (trimmed.isEmpty) {
      return labels;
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
      return '$display · $labels';
    }
    if (display.endsWith('지선')) {
      return '$display · $labels';
    }
    if (display.endsWith('행') && display.length > 1) {
      final base = display.substring(0, display.length - 1);
      final localized = localizedStationName(
        l10n,
        base,
        nameEn: destinationEn,
        nameJa: destinationJa,
        nameZhHans: destinationZhHans,
        nameZhHant: destinationZhHant,
      );
      if (l10n.localeName == 'ko') {
        return '$display · $labels';
      }
      return '${l10n.realtimeDirectionBound(localized)} · $labels';
    }
    final localized = localizedStationName(
      l10n,
      display,
      nameEn: destinationEn,
      nameJa: destinationJa,
      nameZhHans: destinationZhHans,
      nameZhHant: destinationZhHant,
    );
    return '${l10n.realtimeDirectionBound(localized)} · $labels';
  }

  String get statusSummary =>
      statusSummaryOf(lookupAppLocalizations(const Locale('ko')));

  String statusSummaryOf(AppLocalizations l10n) {
    final localized = localizedStationName(
      l10n,
      stationName,
      nameEn: stationNameEn,
      nameJa: stationNameJa,
      nameZhHans: stationNameZhHans,
      nameZhHant: stationNameZhHant,
    );
    final stationBase = switch (l10n.localeName) {
      'ko' =>
        localized.endsWith('역') && localized.length > 1
            ? localized.substring(0, localized.length - 1)
            : localized,
      'ja' =>
        (localized.endsWith('駅') || localized.endsWith('역')) &&
                localized.length > 1
            ? localized.substring(0, localized.length - 1)
            : localized,
      'zh' =>
        (localized.endsWith('站') || localized.endsWith('역')) &&
                localized.length > 1
            ? localized.substring(0, localized.length - 1)
            : localized,
      _ => localized,
    };
    return l10n.realtimeTrainStatusSummary(
      stationBase,
      motionState.labelOf(l10n),
    );
  }

  ProjectedRealtimeTrain copyWith({
    Offset? sourcePosition,
    double? headingRadians,
  }) {
    return ProjectedRealtimeTrain(
      id: id,
      canonicalLineId: canonicalLineId,
      lineName: lineName,
      lineNameEn: lineNameEn,
      lineNameJa: lineNameJa,
      lineNameZhHans: lineNameZhHans,
      lineBadgeLabel: lineBadgeLabel,
      lineColor: lineColor,
      trainNo: trainNo,
      stationId: stationId,
      stationName: stationName,
      stationNameEn: stationNameEn,
      stationNameJa: stationNameJa,
      stationNameZhHans: stationNameZhHans,
      stationNameZhHant: stationNameZhHant,
      destination: destination,
      destinationEn: destinationEn,
      destinationJa: destinationJa,
      destinationZhHans: destinationZhHans,
      destinationZhHant: destinationZhHant,
      direction: direction,
      motionState: motionState,
      sourcePosition: sourcePosition ?? this.sourcePosition,
      headingRadians: headingRadians ?? this.headingRadians,
      providerReceivedAt: providerReceivedAt,
      sourceNotice: sourceNotice,
      isCircularLine: isCircularLine,
      isExpress: isExpress,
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

    final lineById = {for (final line in data.lines) line.id: line};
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
      final lineMeta = lineById[lineId];
      lineIndices[lineId] = _LineIndex(
        lineId: lineId,
        providerLineId: covered.providerLineId,
        lineName: lineMeta?.name ?? covered.providerLineName,
        lineNameEn: lineMeta?.nameEn ?? '',
        lineNameJa: lineMeta?.nameJa ?? '',
        lineNameZhHans: lineMeta?.nameZhHans ?? '',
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

      final rawDestination = raw.destination.trim();
      final destinationLookupKey =
          rawDestination.endsWith('종착') && rawDestination.length > 2
          ? rawDestination.substring(0, rawDestination.length - 2)
          : (rawDestination.endsWith('행') && rawDestination.length > 1
                ? rawDestination.substring(0, rawDestination.length - 1)
                : rawDestination);
      final destinationStation = destinationLookupKey.isEmpty
          ? null
          : lineIndex.resolveStation(destinationLookupKey);

      projected.add(
        ProjectedRealtimeTrain(
          id: id,
          canonicalLineId: canonicalLineId,
          lineName: lineIndex.lineName,
          lineNameEn: lineIndex.lineNameEn,
          lineNameJa: lineIndex.lineNameJa,
          lineNameZhHans: lineIndex.lineNameZhHans,
          lineBadgeLabel: lineIndex.lineBadgeLabel,
          lineColor: lineIndex.lineColor,
          trainNo: trainNo,
          stationId: station.id,
          stationName: station.nameKo,
          stationNameEn: station.nameEn,
          stationNameJa: station.nameJa,
          stationNameZhHans: station.nameZhHans,
          stationNameZhHant: station.nameZhHant,
          destination: rawDestination,
          destinationEn: destinationStation?.nameEn ?? '',
          destinationJa: destinationStation?.nameJa ?? '',
          destinationZhHans: destinationStation?.nameZhHans ?? '',
          destinationZhHant: destinationStation?.nameZhHant ?? '',
          direction: direction,
          motionState: motion,
          sourcePosition: placement.position,
          headingRadians: placement.headingRadians,
          providerReceivedAt: raw.providerReceivedAt.trim().isNotEmpty
              ? raw.providerReceivedAt
              : snapshot.receivedAt,
          sourceNotice: snapshot.sourceNotice.isEmpty
              ? '열차 위치는 GPS가 아니라 운행 정보 기준 위치입니다.'
              : snapshot.sourceNotice,
          isCircularLine: lineIndex.isCircular,
          isExpress: raw.isExpress,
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
  /// - 모든 열차의 진행 방향 오른편 배치는 렌더 단계의
  ///   [realtimeTrainRightLaneOffsetDp]가 마커 두께 절반 + 여백(dp)으로 담당한다.
  /// - 동일 방향 열차 2대 이상이 겹치면 선로 접선 방향으로 앞뒤 간격을 벌린다.
  List<ProjectedRealtimeTrain> _separateOverlappingTrains(
    List<ProjectedRealtimeTrain> trains,
  ) {
    if (trains.length < 2) {
      return trains;
    }
    const overlapDistanceSq = 16.0 * 16.0;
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
      for (final bucket in buckets) {
        bucket.sort((a, b) => trains[a].trainNo.compareTo(trains[b].trainNo));
        final count = bucket.length;
        for (var slot = 0; slot < count; slot += 1) {
          final idx = bucket[slot];
          final t = trains[idx];
          var delta = Offset.zero;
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
