import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/format/date_time_labels.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../design_tokens.dart';
import '../../realtime/realtime_repository.dart';
import '../domain/station_direction_context.dart';

const _stationRealtimeSummaryRadius = BorderRadius.all(
  Radius.circular(EasySubwayRadius.card),
);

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

  /// 호선 id별 이전·다음 역 문맥. 환승역에서도 호선마다 다른 방면 제목을 쓴다.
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
    final summary = snapshot.summaryText.trim().isEmpty
        ? '역 정보와 경로 검색은 계속 이용할 수 있습니다.'
        : snapshot.summaryText.trim();
    final updatedClock =
        snapshot.status == RealtimeSnapshotStatus.fresh ||
            snapshot.status == RealtimeSnapshotStatus.stale
        ? formatRealtimeReceivedAt(snapshot.receivedAt)
        : null;
    final updatedLabel = updatedClock == null
        ? ''
        : '${updatedClock.visible} 기준';
    final updatedSpokenLabel = updatedClock == null
        ? ''
        : '${updatedClock.spoken} 기준';
    final semanticParts = [
      '실시간 열차',
      title,
      summary,
      if (updatedSpokenLabel.isNotEmpty) updatedSpokenLabel,
      if (canRetry) '다시 시도할 수 있어요',
    ];
    final groups = snapshot.arrivals.isEmpty
        ? const <_RealtimeGroup>[]
        : _groupRealtimeArrivals(
            snapshot.arrivals,
            previousStation: previousStation,
            nextStation: nextStation,
            lineDirectionContexts: lineDirectionContexts,
          );

    final isRealtimeResult =
        snapshot.status == RealtimeSnapshotStatus.fresh ||
        snapshot.status == RealtimeSnapshotStatus.stale;
    final useTwoColumns =
        isRealtimeResult &&
        groups.length == 2 &&
        MediaQuery.textScalerOf(context).scale(14) <= 18;
    final titleRow = Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        const AppSvgIcon.tabler(
          'clock',
          color: EasySubwayAccessibleColors.primary,
          size: 21,
        ),
        const SizedBox(width: EasySubwaySpacing.sm),
        Expanded(
          child: Text(
            title,
            style: Theme.of(context).textTheme.titleMedium?.copyWith(
              fontWeight: EasySubwayFontWeight.emphasis,
              color: EasySubwayAccessibleColors.text,
              height: 1.25,
            ),
          ),
        ),
      ],
    );
    final updatedText = updatedLabel.isEmpty
        ? null
        : Text(
            updatedLabel,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
              color: EasySubwayAccessibleColors.mutedText,
              height: 1.3,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          );

    if (useTwoColumns) {
      return Semantics(
        container: true,
        label: semanticParts.join(', '),
        child: ExcludeSemantics(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 4),
                child: titleRow,
              ),
              const SizedBox(height: EasySubwaySpacing.sm),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(child: _RealtimeDirectionCard(group: groups[0])),
                  const SizedBox(width: EasySubwaySpacing.sm),
                  Expanded(child: _RealtimeDirectionCard(group: groups[1])),
                ],
              ),
              if (updatedText != null) ...[
                const SizedBox(height: EasySubwaySpacing.sm),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 4),
                  child: updatedText,
                ),
              ],
            ],
          ),
        ),
      );
    }

    return Semantics(
      container: true,
      label: semanticParts.join(', '),
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.all(EasySubwaySpacing.lg),
        decoration: const ShapeDecoration(
          color: EasySubwayAccessibleColors.surfaceDefault,
          shape: RoundedRectangleBorder(
            borderRadius: _stationRealtimeSummaryRadius,
            side: BorderSide(color: EasySubwayAccessibleColors.line),
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            ExcludeSemantics(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  titleRow,
                  if (groups.isNotEmpty) ...[
                    const SizedBox(height: EasySubwaySpacing.sm),
                    for (var g = 0; g < groups.length; g++) ...[
                      if (g > 0)
                        const Divider(
                          height: EasySubwaySpacing.lg,
                          color: EasySubwayAccessibleColors.line,
                        )
                      else
                        const Divider(
                          height: EasySubwaySpacing.md,
                          color: EasySubwayAccessibleColors.borderSubtle,
                        ),
                      Padding(
                        padding: const EdgeInsets.only(
                          bottom: EasySubwaySpacing.xs,
                        ),
                        child: Text(
                          groups[g].direction,
                          style: const TextStyle(
                            color: EasySubwayAccessibleColors.secondaryText,
                            fontSize: 13,
                            fontWeight: EasySubwayFontWeight.emphasis,
                          ),
                        ),
                      ),
                      for (var i = 0; i < groups[g].arrivals.length; i++) ...[
                        if (i > 0)
                          const Divider(
                            height: 1,
                            color: EasySubwayAccessibleColors.borderSubtle,
                          ),
                        _StationRealtimeRow(arrival: groups[g].arrivals[i]),
                      ],
                    ],
                  ] else ...[
                    const SizedBox(height: EasySubwaySpacing.sm),
                    Text(
                      summary,
                      style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                        color: EasySubwayAccessibleColors.text,
                        height: 1.35,
                      ),
                    ),
                  ],
                  if (updatedText != null) ...[
                    const SizedBox(height: EasySubwaySpacing.sm),
                    updatedText,
                  ],
                ],
              ),
            ),
            if (canRetry) ...[
              const SizedBox(height: 10),
              Align(
                alignment: Alignment.centerLeft,
                child: OutlinedButton.icon(
                  key: const Key('stationRealtimeRetryButton'),
                  onPressed: onRetry,
                  icon: const AppSvgIcon.tabler(
                    'refresh',
                    size: 19,
                    color: EasySubwayAccessibleColors.primary,
                  ),
                  label: const Text('다시 시도'),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _RealtimeDirectionCard extends StatelessWidget {
  const _RealtimeDirectionCard({required this.group});

  final _RealtimeGroup group;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 2),
      decoration: const ShapeDecoration(
        color: EasySubwayAccessibleColors.surfaceDefault,
        shape: RoundedRectangleBorder(
          borderRadius: _stationRealtimeSummaryRadius,
          side: BorderSide(color: EasySubwayAccessibleColors.line),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  group.direction,
                  style: const TextStyle(
                    color: EasySubwayAccessibleColors.secondaryText,
                    fontSize: 14,
                    fontWeight: EasySubwayFontWeight.emphasis,
                    height: 1.25,
                  ),
                ),
              ),
              const AppSvgIcon.tabler(
                'chevron-right',
                size: 16,
                color: EasySubwayAccessibleColors.mutedText,
              ),
            ],
          ),
          const Divider(
            height: EasySubwaySpacing.md,
            color: EasySubwayAccessibleColors.borderSubtle,
          ),
          for (var i = 0; i < group.arrivals.length; i++) ...[
            if (i > 0)
              const Divider(
                height: 1,
                color: EasySubwayAccessibleColors.borderSubtle,
              ),
            _StationRealtimeRow(arrival: group.arrivals[i], compact: true),
          ],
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

String _buildStatusSubtext({
  required String positionLabel,
  required String message,
  required String etaText,
}) {
  final value = message.trim();
  final statusMessage =
      value.isEmpty ||
          value == etaText ||
          value == positionLabel ||
          _etaMessagePattern.hasMatch(value) ||
          value == '곧 도착' ||
          value.contains('도착') ||
          value.contains('출발') ||
          value.contains('진입') ||
          value.contains('전역') ||
          value.contains('당역') ||
          value.contains('이내')
      ? ''
      : value;
  if (positionLabel.isEmpty) {
    return statusMessage;
  }
  return statusMessage.isEmpty
      ? positionLabel
      : '$positionLabel ($statusMessage)';
}

class _StationRealtimeRow extends StatelessWidget {
  const _StationRealtimeRow({required this.arrival, this.compact = false});
  final RealtimeArrival arrival;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final eta = arrival.etaSeconds;
    final pos = arrival.positionMessage.trim();
    final msg = arrival.message.trim();
    final normalizedMsg = _normalizeProviderMessage(msg);
    final positionLabel = _normalizePositionMessage(pos);

    final String etaText;
    final bool isSoon;
    if (eta != null && eta > 0) {
      if (eta < 60) {
        etaText = '곧 도착';
        isSoon = true;
      } else if (eta <= 3600) {
        final minutes = (eta / 60).round();
        if (minutes <= 0) {
          etaText = '곧 도착';
          isSoon = true;
        } else {
          etaText = '$minutes분 뒤 도착';
          isSoon = false;
        }
      } else {
        final hours = eta ~/ 3600;
        final minutes = (eta % 3600) ~/ 60;
        etaText = minutes == 0 ? '$hours시간 뒤 도착' : '$hours시간 $minutes분 뒤 도착';
        isSoon = false;
      }
    } else if (normalizedMsg == '곧 도착' ||
        (!msg.contains('전역') &&
            (msg.contains('당역') || msg.contains('도착') || msg.contains('진입')))) {
      etaText = '곧 도착';
      isSoon = true;
    } else if (normalizedMsg.contains('전역') || msg.contains('전역')) {
      etaText = normalizedMsg.isNotEmpty
          ? normalizedMsg
          : (positionLabel.isNotEmpty ? positionLabel : '전역 도착');
      isSoon = false;
    } else if (positionLabel.isNotEmpty) {
      etaText = positionLabel;
      isSoon = false;
    } else {
      etaText = normalizedMsg.isNotEmpty ? normalizedMsg : '곧 도착';
      isSoon = etaText == '곧 도착';
    }

    final cleanDest = arrival.destination.trim().isNotEmpty
        ? arrival.destination.trim()
        : arrival.direction.replaceAll('방면', '').trim();
    final destination = cleanDest.isEmpty || _isGenericDirectionWord(cleanDest)
        ? '열차'
        : (cleanDest.endsWith('행') ? cleanDest : '$cleanDest행');

    final isWarning =
        !isSoon &&
        (etaText == '1분 뒤 도착' ||
            etaText == '2분 뒤 도착' ||
            etaText == '3분 뒤 도착' ||
            etaText.startsWith('1분') ||
            etaText.startsWith('2분') ||
            etaText.startsWith('3분') ||
            (eta != null && eta > 0 && eta <= 180));
    final isPrevStation =
        !isSoon &&
        !isWarning &&
        (etaText.contains('전역') || pos.contains('전역') || msg.contains('전역'));
    final Color badgeBg;
    final Color badgeBorder;
    final Color badgeText;
    if (isSoon) {
      badgeBg = EasySubwayColorPrimitives.statusDangerSoft;
      badgeBorder = EasySubwayColorPrimitives.statusDanger;
      badgeText = EasySubwayColorPrimitives.statusDanger;
    } else if (isWarning) {
      badgeBg = EasySubwayAccessibleColors.statusWarningSurface;
      badgeBorder = EasySubwayAccessibleColors.amberBorder;
      badgeText = EasySubwayAccessibleColors.amber;
    } else if (isPrevStation) {
      badgeBg = EasySubwayAccessibleColors.surfaceBrandChrome;
      badgeBorder = EasySubwayAccessibleColors.brandSignatureMedium;
      badgeText = EasySubwayAccessibleColors.primary;
    } else {
      badgeBg = EasySubwayAccessibleColors.surfaceDefault;
      badgeBorder = EasySubwayAccessibleColors.line;
      badgeText = EasySubwayAccessibleColors.text;
    }

    final statusSubtext = _buildStatusSubtext(
      positionLabel: positionLabel,
      message: msg,
      etaText: etaText,
    );
    if (compact) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.only(top: 1),
              child: AppSvgIcon.tabler(
                'train',
                size: 16,
                color: isSoon
                    ? EasySubwayColorPrimitives.statusDanger
                    : (isWarning
                          ? EasySubwayAccessibleColors.amber
                          : EasySubwayAccessibleColors.primary),
              ),
            ),
            const SizedBox(width: 5),
            Expanded(
              flex: 5,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    destination,
                    style: const TextStyle(
                      color: EasySubwayAccessibleColors.text,
                      fontSize: 14,
                      fontWeight: EasySubwayFontWeight.regular,
                      height: 1.25,
                    ),
                  ),
                  if (statusSubtext.isNotEmpty) ...[
                    const SizedBox(height: 2),
                    Text(
                      statusSubtext,
                      style: const TextStyle(
                        color: EasySubwayAccessibleColors.secondaryText,
                        fontSize: 12,
                        fontWeight: EasySubwayFontWeight.regular,
                        height: 1.25,
                      ),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(width: 4),
            Expanded(
              flex: 6,
              // 좁은 2열 폭에서도 도착 시간을 말줄임으로 자르지 않도록 줄 수를
              // 제한하지 않고 오른쪽 정렬로 줄바꿈한다.
              child: Text(
                etaText,
                textAlign: TextAlign.right,
                style: TextStyle(
                  color: badgeText,
                  fontSize: 13,
                  fontWeight: EasySubwayFontWeight.emphasis,
                  height: 1.25,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ),
          ],
        ),
      );
    }
    final isScaledUp = MediaQuery.textScalerOf(context).scale(15) > 20;

    final destinationBlock = Row(
      mainAxisSize: isScaledUp ? MainAxisSize.min : MainAxisSize.max,
      children: [
        AppSvgIcon.tabler(
          'train',
          size: 18,
          color: isSoon
              ? EasySubwayColorPrimitives.statusDanger
              : (isWarning
                    ? EasySubwayAccessibleColors.amber
                    : EasySubwayAccessibleColors.primary),
        ),
        const SizedBox(width: EasySubwaySpacing.sm),
        Flexible(
          child: Wrap(
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: EasySubwaySpacing.sm,
            runSpacing: 2,
            children: [
              Text(
                destination,
                style: const TextStyle(
                  color: EasySubwayAccessibleColors.text,
                  fontSize: 15,
                  fontWeight: EasySubwayFontWeight.regular,
                ),
              ),
              if (statusSubtext.isNotEmpty)
                Text(
                  statusSubtext,
                  style: const TextStyle(
                    color: EasySubwayAccessibleColors.secondaryText,
                    fontSize: 13,
                    fontWeight: EasySubwayFontWeight.regular,
                  ),
                ),
            ],
          ),
        ),
      ],
    );

    final badge = Container(
      padding: const EdgeInsets.symmetric(
        horizontal: EasySubwaySpacing.sm,
        vertical: EasySubwaySpacing.xs,
      ),
      decoration: ShapeDecoration(
        color: badgeBg,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          side: BorderSide(color: badgeBorder),
        ),
      ),
      child: Text(
        etaText,
        style: TextStyle(
          color: badgeText,
          fontSize: 13,
          fontWeight: EasySubwayFontWeight.emphasis,
          fontFeatures: const [FontFeature.tabularFigures()],
        ),
      ),
    );

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: isScaledUp
          ? SizedBox(
              width: double.infinity,
              child: Wrap(
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: EasySubwaySpacing.sm,
                runSpacing: 6,
                children: [destinationBlock, badge],
              ),
            )
          : Row(
              children: [
                Expanded(child: destinationBlock),
                const SizedBox(width: EasySubwaySpacing.sm),
                badge,
              ],
            ),
    );
  }
}
