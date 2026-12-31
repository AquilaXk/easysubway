import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/format/date_time_labels.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/l10n/station_name_l10n.dart';
import '../../realtime/realtime_repository.dart';
import '../domain/station_direction_context.dart';
import '../domain/station_repositories.dart';

/// 서버 실시간 신선도 허용 한계(`RealtimeGatewayService.PROVIDER_FRESHNESS_TTL = 90s`).
/// 이 한계를 넘으면 로컬 카운트다운을 즉시 중단해 오래된 스냅샷을 가공하지 않는다.
const Duration kStationRealtimeFreshCountdownTtl = Duration(seconds: 90);

/// 역 상세 방향 바 바로 아래 실시간 도착 요약.
///
/// 참조 앱처럼 섹션 제목과 카드 없이 2열 텍스트로 보여 준다. 각 행은 행선지와
/// 도착 상태(도착 시간·메시지)를 한 줄에 두고 도착 시간은 강조색으로 인라인
/// 표시한다. 두 방면일 때만 좌우 열을 나누고 3방면 이상·큰 글자에서는 세로로
/// 쌓는다. 실시간 조회 실패는 화면 고정 오류 블록을 두지 않고, 도착 데이터가
/// 있으면 그대로 보여 주며 없으면 영역을 비운다.
class StationRealtimeSummary extends StatefulWidget {
  const StationRealtimeSummary({
    required this.snapshot,
    this.onRetry,
    this.previousStation,
    this.nextStation,
    this.previousStationDisplayName,
    this.nextStationDisplayName,
    this.lineDirectionContexts = const <String, StationDirectionContext>{},
    this.stationNamesByKo = const <String, StationNameRecord>{},
    this.now,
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

  /// 실시간 도착 행선지·방면 한국어 역명을 언어별로 바꾸기 위한 카탈로그 맵.
  final Map<String, StationNameRecord> stationNamesByKo;

  /// 테스트 결정성을 위한 현재 시각 공급자. 생략하면 [DateTime.now]를 쓴다.
  final DateTime Function()? now;

  @override
  State<StationRealtimeSummary> createState() => _StationRealtimeSummaryState();
}

class _StationRealtimeSummaryState extends State<StationRealtimeSummary> {
  Timer? _countdownTimer;
  DateTime? _receivedAtUtc;
  int _elapsedSeconds = 0;

  DateTime _currentNowUtc() => (widget.now ?? DateTime.now)().toUtc();

  @override
  void initState() {
    super.initState();
    _syncCountdownTimer();
  }

  @override
  void didUpdateWidget(covariant StationRealtimeSummary oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.snapshot != widget.snapshot || oldWidget.now != widget.now) {
      _syncCountdownTimer();
    }
  }

  @override
  void dispose() {
    _countdownTimer?.cancel();
    _countdownTimer = null;
    super.dispose();
  }

  void _syncCountdownTimer() {
    _countdownTimer?.cancel();
    _countdownTimer = null;
    _receivedAtUtc = null;
    _elapsedSeconds = 0;

    final snapshot = widget.snapshot;
    if (snapshot.status != RealtimeSnapshotStatus.fresh) {
      return;
    }
    final parsedReceivedAt = DateTime.tryParse(
      snapshot.receivedAt.trim(),
    )?.toUtc();
    if (parsedReceivedAt == null) {
      return;
    }
    final hasTickableEta = snapshot.arrivals.any(
      (arrival) => arrival.etaSeconds != null && arrival.etaSeconds! > 1,
    );
    if (!hasTickableEta) {
      return;
    }
    final elapsed = _currentNowUtc().difference(parsedReceivedAt);
    if (elapsed < Duration.zero ||
        elapsed >= kStationRealtimeFreshCountdownTtl) {
      return;
    }
    _receivedAtUtc = parsedReceivedAt;
    _elapsedSeconds = elapsed.inSeconds;
    _countdownTimer = Timer.periodic(
      const Duration(seconds: 1),
      _handleCountdownTick,
    );
  }

  void _handleCountdownTick(Timer timer) {
    final elapsed = _currentNowUtc().difference(_receivedAtUtc!);
    if (elapsed < Duration.zero ||
        elapsed >= kStationRealtimeFreshCountdownTtl) {
      timer.cancel();
      _countdownTimer = null;
      return;
    }
    final nextElapsed = elapsed.inSeconds;
    if (nextElapsed != _elapsedSeconds) {
      setState(() => _elapsedSeconds = nextElapsed);
    }
  }

  @override
  Widget build(BuildContext context) {
    final snapshot = widget.snapshot;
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
            previousStation: widget.previousStation,
            nextStation: widget.nextStation,
            previousStationDisplayName: widget.previousStationDisplayName,
            nextStationDisplayName: widget.nextStationDisplayName,
            lineDirectionContexts: widget.lineDirectionContexts,
            stationNamesByKo: widget.stationNamesByKo,
          );

    final showArrivals =
        (isRealtimeResult || isUnavailable) && groups.isNotEmpty;
    if (snapshot.isNetworkFailure) {
      return const SizedBox.shrink();
    }
    final isStaleArrivals =
        snapshot.status == RealtimeSnapshotStatus.stale ||
        (isUnavailable && showArrivals);
    final rawSummary = isRealtimeResult
        ? snapshot.summaryText
        : snapshot.messageOf(l10n);
    final summary = rawSummary.trim().isEmpty
        ? l10n.realtimeSummaryFallback
        : rawSummary.trim();
    final updatedClock = (isRealtimeResult || (isUnavailable && showArrivals))
        ? formatRealtimeReceivedAtOf(l10n, snapshot.receivedAt)
        : null;
    final updatedVisibleLabel = updatedClock == null
        ? ''
        : l10n.journeyBasisLabel(updatedClock.visible);
    final updatedSpokenLabel = updatedClock == null
        ? ''
        : l10n.journeyBasisLabel(updatedClock.spoken);
    final semanticTitle = isStaleArrivals
        ? l10n.realtimeTitleRecentArrivals
        : title;
    final semanticParts = [
      l10n.realtimeSemanticPrefix,
      if (semanticTitle.isNotEmpty) semanticTitle,
      if (showArrivals)
        for (final group in groups)
          for (final arrival in group.arrivals)
            '${_realtimeDestinationLabel(arrival, l10n, stationNamesByKo: widget.stationNamesByKo)} ${_realtimeTimeLabel(arrival, l10n, elapsedSeconds: _elapsedSeconds)}'
      else
        summary,
      if (updatedSpokenLabel.isNotEmpty) updatedSpokenLabel,
    ];
    final allowTwoColumns =
        showArrivals &&
        groups.length == 2 &&
        MediaQuery.textScalerOf(context).scale(14) <= 18;
    final palette = EasySubwayPalette.of(context);

    if (!showArrivals) {
      final titleColor = snapshot.status == RealtimeSnapshotStatus.stale
          ? palette.warn
          : palette.text;
      return Semantics(
        container: true,
        label: semanticParts.join(', '),
        child: ExcludeSemantics(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (title.isNotEmpty || updatedVisibleLabel.isNotEmpty) ...[
                Wrap(
                  key: const Key('stationRealtimeMetaRow'),
                  spacing: 6,
                  runSpacing: 2,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    if (title.isNotEmpty)
                      Text(
                        title,
                        key: snapshot.status == RealtimeSnapshotStatus.stale
                            ? const Key('stationRealtimeStaleLabel')
                            : null,
                        style: Theme.of(context).textTheme.titleMedium
                            ?.copyWith(
                              fontWeight: EasySubwayFontWeight.emphasis,
                              color: titleColor,
                              height: 1.25,
                            ),
                      ),
                    if (updatedVisibleLabel.isNotEmpty)
                      Text(
                        updatedVisibleLabel,
                        key: const Key('stationRealtimeReceivedAtLabel'),
                        style: TextStyle(
                          color: palette.inkSecondary,
                          fontSize: EasySubwayTypography.caption,
                          fontWeight: EasySubwayFontWeight.regular,
                          height: 1.25,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 6),
              ],
              Text(
                summary,
                style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  color: palette.secondaryText,
                  height: 1.35,
                ),
              ),
            ],
          ),
        ),
      );
    }

    Widget buildStackedColumns() => Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var i = 0; i < groups.length; i++) ...[
          if (i > 0) const SizedBox(height: 6),
          _RealtimeColumn(
            group: groups[i],
            elapsedSeconds: _elapsedSeconds,
            isStale: isStaleArrivals,
            stationNamesByKo: widget.stationNamesByKo,
          ),
        ],
      ],
    );

    final columns = allowTwoColumns
        ? LayoutBuilder(
            builder: (context, constraints) {
              final useTwoColumns = _fitsTwoColumns(
                context: context,
                constraints: constraints,
                groups: groups,
                l10n: l10n,
                elapsedSeconds: _elapsedSeconds,
                stationNamesByKo: widget.stationNamesByKo,
              );
              if (!useTwoColumns) {
                return buildStackedColumns();
              }
              return IntrinsicHeight(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Expanded(
                      child: _RealtimeColumn(
                        group: groups[0],
                        elapsedSeconds: _elapsedSeconds,
                        isStale: isStaleArrivals,
                        stationNamesByKo: widget.stationNamesByKo,
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 12),
                      child: VerticalDivider(
                        key: const Key('stationRealtimeColumnDivider'),
                        width: 1,
                        thickness: 1,
                        color: palette.arrivalColumnDivider,
                      ),
                    ),
                    Expanded(
                      child: _RealtimeColumn(
                        group: groups[1],
                        elapsedSeconds: _elapsedSeconds,
                        isStale: isStaleArrivals,
                        stationNamesByKo: widget.stationNamesByKo,
                      ),
                    ),
                  ],
                ),
              );
            },
          )
        : buildStackedColumns();

    final showMetaRow = isStaleArrivals || updatedVisibleLabel.isNotEmpty;
    final body = showMetaRow
        ? Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Wrap(
                key: const Key('stationRealtimeMetaRow'),
                spacing: 6,
                runSpacing: 2,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  if (isStaleArrivals)
                    Text(
                      l10n.realtimeTitleRecentArrivals,
                      key: const Key('stationRealtimeStaleLabel'),
                      style: TextStyle(
                        color: palette.warn,
                        fontSize: EasySubwayTypography.caption,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        height: 1.25,
                      ),
                    ),
                  if (updatedVisibleLabel.isNotEmpty)
                    Text(
                      updatedVisibleLabel,
                      key: const Key('stationRealtimeReceivedAtLabel'),
                      style: TextStyle(
                        color: palette.inkSecondary,
                        fontSize: EasySubwayTypography.caption,
                        fontWeight: EasySubwayFontWeight.regular,
                        height: 1.25,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 6),
              columns,
            ],
          )
        : columns;

    return Semantics(
      container: true,
      label: semanticParts.join(', '),
      child: ExcludeSemantics(child: body),
    );
  }
}

class _RealtimeColumn extends StatelessWidget {
  const _RealtimeColumn({
    required this.group,
    required this.elapsedSeconds,
    required this.isStale,
    required this.stationNamesByKo,
  });

  final _RealtimeGroup group;
  final int elapsedSeconds;
  final bool isStale;
  final Map<String, StationNameRecord> stationNamesByKo;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final arrival in group.arrivals)
          _RealtimeArrivalLine(
            arrival: arrival,
            elapsedSeconds: elapsedSeconds,
            isStale: isStale,
            stationNamesByKo: stationNamesByKo,
          ),
      ],
    );
  }
}

String _localizeRealtimeStationToken(
  String raw,
  AppLocalizations l10n,
  Map<String, StationNameRecord> stationNamesByKo,
) {
  final record = resolveStationNameRecordByKoreanName(raw, stationNamesByKo);
  if (record == null) {
    return raw;
  }
  return localizedStationName(
    l10n,
    raw,
    nameEn: record.nameEn,
    nameJa: record.nameJa,
    nameZhHans: record.nameZhHans,
    nameZhHant: record.nameZhHant,
  );
}

String _realtimeDestinationLabel(
  RealtimeArrival arrival,
  AppLocalizations l10n, {
  Map<String, StationNameRecord> stationNamesByKo = const {},
}) {
  final cleanDest = arrival.destination.trim();
  final fallback = arrival.direction.trim().replaceAll('방면', '').trim();
  var source = cleanDest.isNotEmpty ? cleanDest : fallback;
  if (source.isEmpty || _isPureDirectionWord(source)) {
    return l10n.realtimeTrainFallback;
  }
  if (source.endsWith('행')) {
    source = source.substring(0, source.length - 1);
  }
  source = _localizeRealtimeStationToken(source, l10n, stationNamesByKo);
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

int? _effectiveEtaSeconds(RealtimeArrival arrival, int elapsedSeconds) {
  final eta = arrival.etaSeconds;
  if (eta == null || eta <= 0 || elapsedSeconds <= 0) {
    return eta;
  }
  // 로컬 1초 카운트다운은 서버 확인 없이 0 이하("도착")를 임의로 만들어내지 않는다.
  return math.max(1, eta - elapsedSeconds);
}

String _realtimeTimeLabel(
  RealtimeArrival arrival,
  AppLocalizations l10n, {
  int elapsedSeconds = 0,
}) {
  final eta = _effectiveEtaSeconds(arrival, elapsedSeconds);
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

const _realtimeInlineSpacing = 5.0;
const _realtimeDividerSlotWidth = 25.0;

bool _fitsTwoColumns({
  required BuildContext context,
  required BoxConstraints constraints,
  required List<_RealtimeGroup> groups,
  required AppLocalizations l10n,
  required int elapsedSeconds,
  required Map<String, StationNameRecord> stationNamesByKo,
}) {
  if (!constraints.hasBoundedWidth) {
    return true;
  }
  final columnWidth = (constraints.maxWidth - _realtimeDividerSlotWidth) / 2;
  if (columnWidth <= 0) {
    return false;
  }
  final baseStyle = DefaultTextStyle.of(context).style;
  final destStyle = baseStyle.copyWith(
    fontSize: EasySubwayTypography.section,
    fontWeight: EasySubwayFontWeight.regular,
    height: 1.3,
  );
  final etaStyle = baseStyle.copyWith(
    fontSize: EasySubwayTypography.section,
    fontWeight: EasySubwayFontWeight.emphasis,
    height: 1.3,
    fontFeatures: const [FontFeature.tabularFigures()],
  );
  final painter = TextPainter(
    textDirection: Directionality.of(context),
    textScaler: MediaQuery.textScalerOf(context),
    maxLines: 1,
  );
  try {
    for (final group in groups) {
      for (final arrival in group.arrivals) {
        painter.text = TextSpan(
          text: _realtimeDestinationLabel(
            arrival,
            l10n,
            stationNamesByKo: stationNamesByKo,
          ),
          style: destStyle,
        );
        painter.layout();
        final destWidth = painter.width;
        painter.text = TextSpan(
          text: _realtimeTimeLabel(
            arrival,
            l10n,
            elapsedSeconds: elapsedSeconds,
          ),
          style: etaStyle,
        );
        painter.layout();
        if (destWidth + _realtimeInlineSpacing + painter.width > columnWidth) {
          return false;
        }
      }
    }
    return true;
  } finally {
    painter.dispose();
  }
}

class _RealtimeArrivalLine extends StatelessWidget {
  const _RealtimeArrivalLine({
    required this.arrival,
    required this.elapsedSeconds,
    required this.isStale,
    required this.stationNamesByKo,
  });

  final RealtimeArrival arrival;
  final int elapsedSeconds;
  final bool isStale;
  final Map<String, StationNameRecord> stationNamesByKo;

  @override
  Widget build(BuildContext context) {
    final palette = EasySubwayPalette.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Wrap(
        crossAxisAlignment: WrapCrossAlignment.end,
        spacing: _realtimeInlineSpacing,
        runSpacing: 2,
        children: [
          Text(
            _realtimeDestinationLabel(
              arrival,
              context.l10n,
              stationNamesByKo: stationNamesByKo,
            ),
            style: TextStyle(
              color: palette.text,
              fontSize: EasySubwayTypography.section,
              fontWeight: EasySubwayFontWeight.regular,
              height: 1.3,
            ),
          ),
          Text(
            _realtimeTimeLabel(
              arrival,
              context.l10n,
              elapsedSeconds: elapsedSeconds,
            ),
            style: TextStyle(
              color: isStale ? palette.warn : palette.red,
              fontSize: EasySubwayTypography.section,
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
  Map<String, StationNameRecord> stationNamesByKo = const {},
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
      stationNamesByKo: stationNamesByKo,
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
  Map<String, StationNameRecord> stationNamesByKo = const {},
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
    return l10n.realtimeDirectionToward(
      _localizeRealtimeStationToken(cleanRaw, l10n, stationNamesByKo),
    );
  }

  final cleanDest = dest.endsWith('행')
      ? dest.substring(0, dest.length - 1)
      : dest;
  if (cleanDest.isNotEmpty && !_isGenericDirectionWord(cleanDest)) {
    return l10n.realtimeDirectionBound(
      _localizeRealtimeStationToken(cleanDest, l10n, stationNamesByKo),
    );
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
