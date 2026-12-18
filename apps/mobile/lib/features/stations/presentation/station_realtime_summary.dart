import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/format/date_time_labels.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../realtime/realtime_repository.dart';
import '../domain/station_direction_context.dart';

/// 역 상세 방향 바 바로 아래 실시간 도착 요약.
///
/// 참조 앱처럼 섹션 제목과 카드 없이 2열 텍스트로 보여 준다. 각 행은 행선지와
/// 도착 상태(도착 시간·메시지)를 한 줄에 두고 도착 시간은 강조색으로 인라인
/// 표시한다. 두 방면일 때만 좌우 열을 나누고 3방면 이상·큰 글자에서는 세로로
/// 쌓는다. 오류·미표시 상태는 같은 문구를 카드 없이 보여 주고 재시도 버튼을
/// 유지한다.
class StationRealtimeSummary extends StatelessWidget {
  const StationRealtimeSummary({
    required this.snapshot,
    required this.onRetry,
    this.previousStation,
    this.nextStation,
    this.lineDirectionContexts = const <String, StationDirectionContext>{},
    super.key,
  });

  final RealtimeSnapshot snapshot;
  final VoidCallback onRetry;
  final String? previousStation;
  final String? nextStation;

  /// 호선 id별 이전·다음 역 문맥. 환승역에서도 호선마다 다른 방면으로 묶는다.
  final Map<String, StationDirectionContext> lineDirectionContexts;

  @override
  Widget build(BuildContext context) {
    final title = switch (snapshot.status) {
      RealtimeSnapshotStatus.fresh => '도착 정보',
      RealtimeSnapshotStatus.stale => '최근 도착 정보',
      RealtimeSnapshotStatus.unsupported => '시간표 기준',
      RealtimeSnapshotStatus.unavailable => '실시간 정보 확인 불가',
      RealtimeSnapshotStatus.loading => '실시간 정보 확인 중',
    };
    // 실시간 조회가 실패로 끝난 경우에만 다시 시도를 권한다. 미지원 노선은
    // 재시도해도 결과가 같으므로 버튼을 노출하지 않는다.
    final canRetry = snapshot.status == RealtimeSnapshotStatus.unavailable;
    final isRealtimeResult =
        snapshot.status == RealtimeSnapshotStatus.fresh ||
        snapshot.status == RealtimeSnapshotStatus.stale;
    final rawSummary = isRealtimeResult
        ? snapshot.summaryText
        : snapshot.message;
    final summary = rawSummary.trim().isEmpty
        ? '역 정보와 경로 검색은 계속 이용할 수 있습니다.'
        : rawSummary.trim();
    final updatedClock =
        snapshot.status == RealtimeSnapshotStatus.fresh ||
            snapshot.status == RealtimeSnapshotStatus.stale
        ? formatRealtimeReceivedAt(snapshot.receivedAt)
        : null;
    final updatedSpokenLabel = updatedClock == null
        ? ''
        : '${updatedClock.spoken} 기준';
    final groups = snapshot.arrivals.isEmpty
        ? const <_RealtimeGroup>[]
        : _groupRealtimeArrivals(
            snapshot.arrivals,
            previousStation: previousStation,
            nextStation: nextStation,
            lineDirectionContexts: lineDirectionContexts,
          );

    final showArrivals = isRealtimeResult && groups.isNotEmpty;
    final semanticParts = [
      '실시간 열차',
      title,
      if (showArrivals)
        for (final group in groups)
          for (final arrival in group.arrivals)
            '${_realtimeDestinationLabel(arrival)} ${_realtimeTimeLabel(arrival)}'
      else
        summary,
      if (updatedSpokenLabel.isNotEmpty) updatedSpokenLabel,
      if (canRetry) '다시 시도할 수 있어요',
    ];
    final useTwoColumns =
        showArrivals &&
        groups.length == 2 &&
        MediaQuery.textScalerOf(context).scale(14) <= 18;

    if (!showArrivals) {
      return Semantics(
        container: true,
        label: semanticParts.join(', '),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ExcludeSemantics(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                      fontWeight: EasySubwayFontWeight.emphasis,
                      color: EasySubwayAccessibleColors.text,
                      height: 1.25,
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    summary,
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: EasySubwayAccessibleColors.secondaryText,
                      height: 1.35,
                    ),
                  ),
                ],
              ),
            ),
            if (canRetry) ...[
              const SizedBox(height: 8),
              OutlinedButton.icon(
                key: const Key('stationRealtimeRetryButton'),
                onPressed: onRetry,
                style: OutlinedButton.styleFrom(
                  minimumSize: const Size(48, 48),
                ),
                icon: const AppSvgIcon.tabler(
                  'refresh',
                  size: 19,
                  color: EasySubwayAccessibleColors.primary,
                ),
                label: const Text('다시 시도'),
              ),
            ],
          ],
        ),
      );
    }

    final columns = useTwoColumns
        ? IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Expanded(child: _RealtimeColumn(group: groups[0])),
                const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 12),
                  child: VerticalDivider(
                    key: Key('stationRealtimeColumnDivider'),
                    width: 1,
                    thickness: 1,
                    color: EasySubwayAccessibleColors.arrivalColumnDivider,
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

String _realtimeDestinationLabel(RealtimeArrival arrival) {
  final cleanDest = arrival.destination.trim();
  final fallback = arrival.direction.trim().replaceAll('방면', '').trim();
  var source = cleanDest.isNotEmpty ? cleanDest : fallback;
  if (source.isEmpty || _isPureDirectionWord(source)) {
    return '열차';
  }
  if (source.endsWith('행')) {
    source = source.substring(0, source.length - 1);
  }
  final rawDirection = arrival.direction;
  final circularSuffix = rawDirection.contains('외선')
      ? '(외선)'
      : (rawDirection.contains('내선') ? '(내선)' : null);
  if (circularSuffix != null &&
      !source.contains('외선') &&
      !source.contains('내선')) {
    source = '$source$circularSuffix';
  }
  return '$source행';
}

bool _isPureDirectionWord(String value) {
  final trimmed = value.trim();
  return trimmed == '상행' ||
      trimmed == '하행' ||
      trimmed == '내선' ||
      trimmed == '외선';
}

String _realtimeTimeLabel(RealtimeArrival arrival) {
  final eta = arrival.etaSeconds;
  if (eta != null && eta > 0) {
    if (eta < 60) {
      return '곧 도착';
    }
    final hours = eta ~/ 3600;
    final minutes = (eta % 3600) ~/ 60;
    final seconds = eta % 60;
    if (hours > 0) {
      return minutes == 0 ? '$hours시간' : '$hours시간 $minutes분';
    }
    return seconds == 0 ? '$minutes분' : '$minutes분 $seconds초';
  }
  final message = arrival.message.trim();
  final normalized = _normalizeProviderMessage(message);
  final isProviderStatus =
      normalized == '곧 도착' || _providerStatusMessagePattern.hasMatch(message);
  if (normalized == '전역' || normalized == '전역 도착') {
    return normalized;
  }
  if (normalized == '곧 도착' ||
      (isProviderStatus &&
          (message.contains('당역') ||
              message.contains('진입') ||
              message.contains('도착')))) {
    return '도착';
  }
  if (eta != null && eta <= 0) {
    return '도착';
  }
  if (normalized.isNotEmpty) {
    return normalized;
  }
  final position = _normalizePositionMessage(arrival.positionMessage);
  if (position.isNotEmpty) {
    return position;
  }
  return '도착';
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
            _realtimeDestinationLabel(arrival),
            style: const TextStyle(
              color: EasySubwayAccessibleColors.text,
              fontSize: 16,
              fontWeight: EasySubwayFontWeight.regular,
              height: 1.3,
            ),
          ),
          Text(
            _realtimeTimeLabel(arrival),
            style: const TextStyle(
              color: EasySubwayAccessibleColors.red,
              fontSize: 16,
              fontWeight: EasySubwayFontWeight.emphasis,
              height: 1.3,
              fontFeatures: [FontFeature.tabularFigures()],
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
  String? previousStation,
  String? nextStation,
  Map<String, StationDirectionContext> lineDirectionContexts = const {},
}) {
  final map = <String, List<RealtimeArrival>>{};
  for (final arrival in arrivals) {
    final lineContext = lineDirectionContexts[arrival.lineId];
    final previous = _trimmedOrNull(
      lineContext != null ? lineContext.previousStation : previousStation,
    );
    final next = _trimmedOrNull(
      lineContext != null ? lineContext.nextStation : nextStation,
    );
    final dir = _resolveDirectionLabel(
      arrival,
      previousStation: previous,
      nextStation: next,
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
  RealtimeArrival arrival, {
  String? previousStation,
  String? nextStation,
}) {
  final rawDir = arrival.direction.trim();
  final dest = arrival.destination.trim();
  final isDown = rawDir.contains('하행') || rawDir.contains('외선');
  final isUp = rawDir.contains('상행') || rawDir.contains('내선');

  if (isDown && !isUp) {
    if (nextStation != null) {
      return '$nextStation 방면';
    }
  } else if (isUp && !isDown) {
    if (previousStation != null) {
      return '$previousStation 방면';
    }
  } else if (previousStation != null &&
      (rawDir.contains(previousStation) || dest.contains(previousStation))) {
    return '$previousStation 방면';
  } else if (nextStation != null &&
      (rawDir.contains(nextStation) || dest.contains(nextStation))) {
    return '$nextStation 방면';
  }

  if (rawDir.isNotEmpty && !_isGenericDirectionWord(rawDir)) {
    final cleanRaw = rawDir.endsWith('행')
        ? rawDir.substring(0, rawDir.length - 1)
        : rawDir;
    return cleanRaw.endsWith('방면') ? cleanRaw : '$cleanRaw 방면';
  }

  final cleanDest = dest.endsWith('행')
      ? dest.substring(0, dest.length - 1)
      : dest;
  if (cleanDest.isNotEmpty && !_isGenericDirectionWord(cleanDest)) {
    return '$cleanDest행';
  }
  return '열차 도착';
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

String _normalizeProviderMessage(String message) {
  final value = message.trim();
  if (value.isEmpty) {
    return '';
  }
  if (value == '곧 도착') {
    return '곧 도착';
  }
  if (!_providerStatusMessagePattern.hasMatch(value)) {
    return value;
  }
  if (value.contains('전역')) {
    return value.contains('도착') ? '전역 도착' : '전역';
  }
  if (value.contains('당역') || value.contains('진입') || value.contains('도착')) {
    return '곧 도착';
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
