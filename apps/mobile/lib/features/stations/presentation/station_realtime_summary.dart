import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/format/date_time_labels.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/l10n/station_name_l10n.dart';
import '../../realtime/realtime_repository.dart';
import '../domain/station_direction_context.dart';

/// 역 상세 방향 바 바로 아래 실시간 도착 요약.
///
/// 참조 앱처럼 섹션 제목과 카드 없이 2열 텍스트로 보여 준다. 각 행은 행선지와
/// 도착 상태(도착 시간·메시지)를 한 줄에 두고 도착 시간은 강조색으로 인라인
/// 표시한다. 두 방면일 때만 좌우 열을 나누고 3방면 이상·큰 글자에서는 세로로
/// 쌓는다. 실시간 조회 실패는 화면 고정 오류 블록을 두지 않고, 도착 데이터가
/// 있으면 그대로 보여 주며 없으면 영역을 비운다.
class StationRealtimeSummary extends StatelessWidget {
  const StationRealtimeSummary({
    required this.snapshot,
    this.onRetry,
    this.previousStation,
    this.nextStation,
    this.previousStationDisplayName,
    this.nextStationDisplayName,
    this.lineDirectionContexts = const <String, StationDirectionContext>{},
    super.key,
  });

  final RealtimeSnapshot snapshot;
  final VoidCallback? onRetry;

  /// 원천 방면 문자열과 대조할 한국어 인접역명.
  final String? previousStation;
  final String? nextStation;

  /// 화면 표시용 번역 인접역명. 없으면 [previousStation]·[nextStation]을 쓴다.
  final String? previousStationDisplayName;
  final String? nextStationDisplayName;

  /// 호선 id별 이전·다음 역 문맥. 환승역에서도 호선마다 다른 방면으로 묶는다.
  final Map<String, StationDirectionContext> lineDirectionContexts;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final isUnavailable = snapshot.status == RealtimeSnapshotStatus.unavailable;
    final title = switch (snapshot.status) {
      RealtimeSnapshotStatus.fresh => l10n.realtimeTitleArrivals,
      RealtimeSnapshotStatus.stale => l10n.realtimeTitleRecentArrivals,
      RealtimeSnapshotStatus.unsupported => l10n.realtimeTitleTimetableBased,
      RealtimeSnapshotStatus.unavailable => '',
      RealtimeSnapshotStatus.loading => l10n.realtimeTitleChecking,
    };
    final isRealtimeResult =
        snapshot.status == RealtimeSnapshotStatus.fresh ||
        snapshot.status == RealtimeSnapshotStatus.stale;
    final groups = snapshot.arrivals.isEmpty
        ? const <_RealtimeGroup>[]
        : _groupRealtimeArrivals(
            snapshot.arrivals,
            l10n: l10n,
            previousStation: previousStation,
            nextStation: nextStation,
            previousStationDisplayName: previousStationDisplayName,
            nextStationDisplayName: nextStationDisplayName,
            lineDirectionContexts: lineDirectionContexts,
          );

    final showArrivals =
        (isRealtimeResult || isUnavailable) && groups.isNotEmpty;
    if (snapshot.isNetworkFailure) {
      return const SizedBox.shrink();
    }
    final rawSummary = isRealtimeResult
        ? snapshot.summaryText
        : snapshot.messageOf(l10n);
    final summary = rawSummary.trim().isEmpty
        ? l10n.realtimeSummaryFallback
        : rawSummary.trim();
    final updatedClock = isRealtimeResult
        ? formatRealtimeReceivedAtOf(l10n, snapshot.receivedAt)
        : null;
    final updatedSpokenLabel = updatedClock == null
        ? ''
        : l10n.journeyBasisLabel(updatedClock.spoken);
    final semanticParts = [
      l10n.realtimeSemanticPrefix,
      if (title.isNotEmpty) title,
      if (showArrivals)
        for (final group in groups)
          for (final arrival in group.arrivals)
            '${_realtimeDestinationLabel(arrival, l10n)} ${_realtimeTimeLabel(arrival, l10n)}'
      else
        summary,
      if (updatedSpokenLabel.isNotEmpty) updatedSpokenLabel,
    ];
    final useTwoColumns =
        showArrivals &&
        groups.length == 2 &&
        MediaQuery.textScalerOf(context).scale(14) <= 18;

    if (!showArrivals) {
      return Semantics(
        container: true,
        label: semanticParts.join(', '),
        child: ExcludeSemantics(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (title.isNotEmpty) ...[
                Text(
                  title,
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    fontWeight: EasySubwayFontWeight.emphasis,
                    color: EasySubwayPalette.of(context).text,
                    height: 1.25,
                  ),
                ),
                const SizedBox(height: 6),
              ],
              Text(
                summary,
                style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  color: EasySubwayPalette.of(context).secondaryText,
                  height: 1.35,
                ),
              ),
            ],
          ),
        ),
      );
    }

    final columns = useTwoColumns
        ? IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Expanded(child: _RealtimeColumn(group: groups[0])),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  child: VerticalDivider(
                    key: const Key('stationRealtimeColumnDivider'),
                    width: 1,
                    thickness: 1,
                    color: EasySubwayPalette.of(context).arrivalColumnDivider,
                  ),
                ),
                Expanded(child: _RealtimeColumn(group: groups[1])),
              ],
            ),
          )
        : Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (var i = 0; i < groups.length; i++) ...[
                if (i > 0) const SizedBox(height: 6),
                _RealtimeColumn(group: groups[i]),
              ],
            ],
          );

    return Semantics(
      container: true,
      label: semanticParts.join(', '),
      child: ExcludeSemantics(child: columns),
    );
  }
}

class _RealtimeColumn extends StatelessWidget {
  const _RealtimeColumn({required this.group});

  final _RealtimeGroup group;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final arrival in group.arrivals)
          _RealtimeArrivalLine(arrival: arrival),
      ],
    );
  }
}

String _realtimeDestinationLabel(
  RealtimeArrival arrival,
  AppLocalizations l10n,
) {
  final cleanDest = arrival.destination.trim();
  final fallback = arrival.direction.trim().replaceAll('방면', '').trim();
  var source = cleanDest.isNotEmpty ? cleanDest : fallback;
  if (source.isEmpty || _isPureDirectionWord(source)) {
    return l10n.realtimeTrainFallback;
  }
  if (source.endsWith('행')) {
    source = source.substring(0, source.length - 1);
  }
  final rawDirection = arrival.direction;
  final circularSuffix = rawDirection.contains('외선')
      ? l10n.realtimeOuterLoopSuffix
      : (rawDirection.contains('내선') ? l10n.realtimeInnerLoopSuffix : null);
  if (circularSuffix != null &&
      !source.contains('외선') &&
      !source.contains('내선')) {
    source = '$source$circularSuffix';
  }
  return l10n.realtimeDirectionBound(source);
}

bool _isPureDirectionWord(String value) {
  final trimmed = value.trim();
  return trimmed == '상행' ||
      trimmed == '하행' ||
      trimmed == '내선' ||
      trimmed == '외선';
}

String _realtimeTimeLabel(RealtimeArrival arrival, AppLocalizations l10n) {
  final eta = arrival.etaSeconds;
  if (eta != null && eta > 0) {
    if (eta < 60) {
      return l10n.realtimeArrivingSoon;
    }
    final hours = eta ~/ 3600;
    final minutes = (eta % 3600) ~/ 60;
    final seconds = eta % 60;
    if (hours > 0) {
      return minutes == 0
          ? l10n.realtimeDurationHours(hours)
          : l10n.realtimeDurationHoursMinutes(hours, minutes);
    }
    return seconds == 0
        ? l10n.journeyMinutesLabel(minutes)
        : l10n.realtimeDurationMinutesSeconds(minutes, seconds);
  }
  final message = arrival.message.trim();
  final normalized = _normalizeProviderMessage(message);
  if (normalized == _providerPrevArriving) {
    return l10n.realtimeAtPreviousStationArriving;
  }
  if (normalized == _providerPrev) {
    return l10n.realtimeAtPreviousStation;
  }
  if (normalized == _providerArriving) {
    return l10n.realtimeArrivingSoon;
  }
  if (eta != null && eta <= 0) {
    return l10n.realtimeArrived;
  }
  if (normalized.isNotEmpty) {
    return normalized;
  }
  final position = _normalizePositionMessage(arrival.positionMessage);
  if (position.isNotEmpty) {
    return position;
  }
  return l10n.realtimeArrived;
}

class _RealtimeArrivalLine extends StatelessWidget {
  const _RealtimeArrivalLine({required this.arrival});

  final RealtimeArrival arrival;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Wrap(
        crossAxisAlignment: WrapCrossAlignment.end,
        spacing: 5,
        runSpacing: 2,
        children: [
          Text(
            _realtimeDestinationLabel(arrival, context.l10n),
            style: TextStyle(
              color: EasySubwayPalette.of(context).text,
              fontSize: 16,
              fontWeight: EasySubwayFontWeight.regular,
              height: 1.3,
            ),
          ),
          Text(
            _realtimeTimeLabel(arrival, context.l10n),
            style: TextStyle(
              color: EasySubwayPalette.of(context).red,
              fontSize: 16,
              fontWeight: EasySubwayFontWeight.emphasis,
              height: 1.3,
              fontFeatures: [const FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}

class _RealtimeGroup {
  const _RealtimeGroup({required this.direction, required this.arrivals});
  final String direction;
  final List<RealtimeArrival> arrivals;
}

List<_RealtimeGroup> _groupRealtimeArrivals(
  List<RealtimeArrival> arrivals, {
  required AppLocalizations l10n,
  String? previousStation,
  String? nextStation,
  String? previousStationDisplayName,
  String? nextStationDisplayName,
  Map<String, StationDirectionContext> lineDirectionContexts = const {},
}) {
  final map = <String, List<RealtimeArrival>>{};
  final fallbackPreviousDisplayName = _trimmedOrNull(
    previousStationDisplayName,
  );
  final fallbackNextDisplayName = _trimmedOrNull(nextStationDisplayName);
  for (final arrival in arrivals) {
    final lineContext = lineDirectionContexts[arrival.lineId];
    final previous = _trimmedOrNull(
      lineContext != null ? lineContext.previousStation : previousStation,
    );
    final next = _trimmedOrNull(
      lineContext != null ? lineContext.nextStation : nextStation,
    );
    final displayPrevious = lineContext != null && previous != null
        ? localizedStationName(
            l10n,
            previous,
            nameEn: lineContext.previousStationEn,
            nameJa: lineContext.previousStationJa,
            nameZhHans: lineContext.previousStationZhHans,
            nameZhHant: lineContext.previousStationZhHant,
          )
        : (fallbackPreviousDisplayName ?? previous);
    final displayNext = lineContext != null && next != null
        ? localizedStationName(
            l10n,
            next,
            nameEn: lineContext.nextStationEn,
            nameJa: lineContext.nextStationJa,
            nameZhHans: lineContext.nextStationZhHans,
            nameZhHant: lineContext.nextStationZhHant,
          )
        : (fallbackNextDisplayName ?? next);
    final dir = _resolveDirectionLabel(
      arrival,
      l10n,
      previousStation: previous,
      nextStation: next,
      displayPreviousStation: displayPrevious,
      displayNextStation: displayNext,
    );
    map.putIfAbsent(dir, () => []).add(arrival);
  }
  return [
    for (final entry in map.entries)
      _RealtimeGroup(direction: entry.key, arrivals: entry.value),
  ];
}

String? _trimmedOrNull(String? value) {
  final trimmed = value?.trim();
  return trimmed == null || trimmed.isEmpty ? null : trimmed;
}

String _resolveDirectionLabel(
  RealtimeArrival arrival,
  AppLocalizations l10n, {
  String? previousStation,
  String? nextStation,
  String? displayPreviousStation,
  String? displayNextStation,
}) {
  final rawDir = arrival.direction.trim();
  final dest = arrival.destination.trim();
  final isDown = rawDir.contains('하행') || rawDir.contains('외선');
  final isUp = rawDir.contains('상행') || rawDir.contains('내선');
  final displayPrevious = displayPreviousStation ?? previousStation;
  final displayNext = displayNextStation ?? nextStation;

  if (isDown && !isUp) {
    if (displayNext != null) {
      return l10n.realtimeDirectionToward(displayNext);
    }
  } else if (isUp && !isDown) {
    if (displayPrevious != null) {
      return l10n.realtimeDirectionToward(displayPrevious);
    }
  } else if (previousStation != null &&
      (rawDir.contains(previousStation) || dest.contains(previousStation))) {
    return l10n.realtimeDirectionToward(displayPrevious ?? previousStation);
  } else if (nextStation != null &&
      (rawDir.contains(nextStation) || dest.contains(nextStation))) {
    return l10n.realtimeDirectionToward(displayNext ?? nextStation);
  }

  if (rawDir.isNotEmpty && !_isGenericDirectionWord(rawDir)) {
    final cleaned = rawDir.replaceAll('방면', '').trim();
    final cleanRaw = cleaned.endsWith('행')
        ? cleaned.substring(0, cleaned.length - 1)
        : cleaned;
    return l10n.realtimeDirectionToward(cleanRaw);
  }

  final cleanDest = dest.endsWith('행')
      ? dest.substring(0, dest.length - 1)
      : dest;
  if (cleanDest.isNotEmpty && !_isGenericDirectionWord(cleanDest)) {
    return l10n.realtimeDirectionBound(cleanDest);
  }
  return l10n.realtimeTrainArrivingTitle;
}

bool _isGenericDirectionWord(String value) {
  final trimmed = value.trim();
  if (trimmed.isEmpty) {
    return false;
  }
  return trimmed.contains('상행') ||
      trimmed.contains('하행') ||
      trimmed.contains('내선') ||
      trimmed.contains('외선');
}

final _providerStatusMessagePattern = RegExp(
  r'^(전역(\s*(출발|도착|진입))?|당역(\s*(도착|진입))?|진입|도착|출발|\[?\d+\]?번째\s*전역(\s*\([^)]*\))?)$',
);
final _etaMessagePattern = RegExp(r'^\d+\s*분\s*(후|이내)$');

const _providerArriving = 'arriving';
const _providerPrev = 'previous_station';
const _providerPrevArriving = 'previous_station_arriving';

String _normalizeProviderMessage(String message) {
  final value = message.trim();
  if (value.isEmpty) {
    return '';
  }
  if (value == '곧 도착') {
    return _providerArriving;
  }
  if (!_providerStatusMessagePattern.hasMatch(value)) {
    return value;
  }
  if (value.contains('전역')) {
    return value.contains('도착') ? _providerPrevArriving : _providerPrev;
  }
  if (value.contains('당역') || value.contains('진입') || value.contains('도착')) {
    return _providerArriving;
  }
  return value;
}

String _normalizePositionMessage(String raw) {
  var value = raw.trim();
  if (value.isEmpty) {
    return '';
  }
  if (value.contains('전역') ||
      value.contains('당역') ||
      value.contains('곧 도착') ||
      _etaMessagePattern.hasMatch(value) ||
      value == '진입' ||
      value == '도착' ||
      value == '출발') {
    return '';
  }
  if (value.endsWith('진입')) {
    value = value.substring(0, value.length - 2).trim();
  }
  return value;
}
