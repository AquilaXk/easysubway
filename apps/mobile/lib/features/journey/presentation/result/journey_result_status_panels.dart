part of 'journey_result_widgets.dart';

/// `오전 12:36 기준 (출발 대기 4시간 35분)` 줄. 위아래 구분선으로 요약과 상세를 나눈다.
class JourneyBasisRow extends StatelessWidget {
  const JourneyBasisRow({
    required this.label,
    this.horizontalPadding = 0,
    super.key,
  });

  final String label;
  final double horizontalPadding;

  static TextStyle _style(EasySubwayPalette colors) => TextStyle(
    fontSize: EasySubwayTypography.bodySmall,
    color: colors.inkMuted,
    fontFeatures: [const FontFeature.tabularFigures()],
  );

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final style = _style(colors);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Divider(height: 1, color: colors.line),
        Padding(
          padding: EdgeInsets.symmetric(
            horizontal: horizontalPadding,
            vertical: EasySubwaySpacing.md,
          ),
          child: LayoutBuilder(
            builder: (context, constraints) {
              final scaler = MediaQuery.textScalerOf(context);
              final isScaledUp = scaler.scale(1.0) > 1.01;
              final baseStyle = DefaultTextStyle.of(context).style.merge(style);
              final fits = JourneyResultSummaryView._fitsSummarySingleLine(
                label,
                baseStyle,
                scaler,
                constraints.maxWidth,
              );
              if (fits || (!isScaledUp && constraints.maxWidth >= 260)) {
                return Text(
                  label,
                  key: const Key('journey-basis-row'),
                  style: style,
                );
              }
              return Wrap(
                key: const Key('journey-basis-row'),
                spacing: 4,
                runSpacing: 2,
                children: [
                  for (final token in _basisTokens(label))
                    Text(token, style: style),
                ],
              );
            },
          ),
        ),
        Divider(height: 1, color: colors.line),
      ],
    );
  }

  static List<String> _basisTokens(String label) {
    final parenIdx = label.indexOf(' (');
    if (parenIdx <= 0) {
      return [_bindUnits(label)];
    }
    final prefix = label.substring(0, parenIdx).replaceAll(' ', '\u00A0');
    final suffix = label
        .substring(parenIdx + 1)
        .replaceAll('출발 대기 ', '출발\u00A0대기\u00A0');
    return [prefix, _bindUnits(suffix)];
  }

  static final _durationUnitPattern = RegExp(r'(\d+)\s*(시간|분)');

  static String _bindUnits(String text) {
    return text.replaceAllMapped(
      _durationUnitPattern,
      (match) => '${match.group(1)}\u2060${match.group(2)}',
    );
  }
}

({Color surface, Color accent, String iconName}) _lastTrainTone(
  EasySubwayPalette colors,
  JourneyLastTrainWarningTier tier,
) => switch (tier) {
  JourneyLastTrainWarningTier.critical => (
    surface: colors.statusDangerSurface,
    accent: colors.statusDangerContent,
    iconName: 'alert-triangle',
  ),
  JourneyLastTrainWarningTier.uncertain => (
    surface: colors.statusInfoSurface,
    accent: colors.statusInfoContent,
    iconName: 'info-circle',
  ),
  JourneyLastTrainWarningTier.tight || JourneyLastTrainWarningTier.normal => (
    surface: colors.statusWarningSurface,
    accent: colors.statusWarningContent,
    iconName: 'clock',
  ),
};

/// 경로 목록 카드·요약 카드에 표시하는 막차 경고 인라인 배지(아이콘+텍스트 병기).
class JourneyLastTrainInlineBadge extends StatelessWidget {
  const JourneyLastTrainInlineBadge({
    required this.warning,
    this.compact = false,
    super.key,
  });

  final JourneyLastTrainWarning warning;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final label = warning.badgeLabel;
    if (!warning.showsInlineBadge || label == null) {
      return const SizedBox.shrink();
    }
    final colors = EasySubwayPalette.of(context);
    final tone = _lastTrainTone(colors, warning.tier);
    return Container(
      padding: EdgeInsets.symmetric(
        horizontal: compact ? 6 : 8,
        vertical: compact ? 2 : 4,
      ),
      decoration: ShapeDecoration(
        color: tone.surface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          side: BorderSide(color: tone.accent),
        ),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          AppSvgIcon.tabler(
            tone.iconName,
            size: compact ? 12 : 14,
            color: tone.accent,
          ),
          const SizedBox(width: 4),
          Flexible(
            child: Text(
              label,
              style: TextStyle(
                fontSize: compact
                    ? EasySubwayTypography.micro
                    : EasySubwayTypography.caption,
                fontWeight: EasySubwayFontWeight.emphasis,
                color: tone.accent,
                height: 1.25,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// 경로 상세 상단의 막차 경고 배너(`critical`·`uncertain`에서만 노출).
class JourneyLastTrainImminentBanner extends StatelessWidget {
  const JourneyLastTrainImminentBanner({required this.warning, super.key});

  final JourneyLastTrainWarning warning;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final tone = _lastTrainTone(colors, warning.tier);
    final scaler = MediaQuery.textScalerOf(context);
    final titleLineHeight = scaler.scale(14) * 1.3;
    final bodyStyle = TextStyle(
      fontSize: EasySubwayTypography.label,
      color: colors.ink,
      height: 1.35,
      fontFeatures: const [FontFeature.tabularFigures()],
    );
    final basisLabel = warning.scheduleBasisLabel;
    final basisLineHeight = scaler.scale(EasySubwayTypography.caption) * 1.3;
    final basisStyle = TextStyle(
      fontSize: EasySubwayTypography.caption,
      color: colors.inkSecondary,
      height: 1.3,
    );
    return Semantics(
      container: true,
      label: warning.semanticsLabel,
      child: ExcludeSemantics(
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: ShapeDecoration(
            color: tone.surface,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
              side: BorderSide(color: tone.accent),
            ),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SizedBox(
                height: titleLineHeight,
                child: Center(
                  child: AppSvgIcon.tabler(
                    tone.iconName,
                    size: 18,
                    color: tone.accent,
                  ),
                ),
              ),
              const SizedBox(width: EasySubwaySpacing.sm),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      warning.title,
                      style: TextStyle(
                        fontSize: EasySubwayTypography.bodySmall,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        color: tone.accent,
                        height: 1.3,
                      ),
                    ),
                    const SizedBox(height: 2),
                    if (warning.tier == JourneyLastTrainWarningTier.uncertain)
                      Text(
                        keepWordsWholeIfSpaced(warning.body),
                        style: bodyStyle,
                      )
                    else
                      LayoutBuilder(
                        builder: (context, constraints) {
                          final baseStyle = DefaultTextStyle.of(
                            context,
                          ).style.merge(bodyStyle);
                          final fits =
                              JourneyResultSummaryView._fitsSummarySingleLine(
                                warning.body,
                                baseStyle,
                                scaler,
                                constraints.maxWidth,
                              );
                          if (fits) {
                            return Text(warning.body, style: bodyStyle);
                          }
                          final clauses = _bodyClauses(warning.body);
                          return Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              for (final clause in clauses)
                                Text(clause, style: bodyStyle),
                            ],
                          );
                        },
                      ),
                    if (basisLabel != null) ...[
                      const SizedBox(height: 4),
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          SizedBox(
                            height: basisLineHeight,
                            child: Center(
                              child: AppSvgIcon.tabler(
                                'calendar',
                                size: 14,
                                color: colors.inkSecondary,
                              ),
                            ),
                          ),
                          const SizedBox(width: 4),
                          Expanded(child: Text(basisLabel, style: basisStyle)),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  static final _clauseSplitPattern = RegExp(r'\s*·\s*|・');
  static final _unitBindPattern = RegExp(r'(\d+)(\s*)(분|min|分|分钟)');

  static List<String> _bodyClauses(String body) {
    final parts = body
        .split(_clauseSplitPattern)
        .map((part) => part.trim())
        .where((part) => part.isNotEmpty)
        .toList(growable: false);
    if (parts.length < 2) {
      return [_bindUnits(body)];
    }
    return [for (final part in parts) _bindUnits(part)];
  }

  static String _bindUnits(String text) {
    return text.replaceAllMapped(
      _unitBindPattern,
      (match) =>
          '${match.group(1)}${match.group(2)!.isEmpty ? '\u2060' : '\u00A0'}${match.group(3)}',
    );
  }
}

/// 출발·도착역 실시간 엘리베이터 고장 안내 배너.
class JourneyElevatorOutageBanner extends StatelessWidget {
  const JourneyElevatorOutageBanner({required this.notice, super.key});

  final JourneyElevatorOutageNotice notice;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final accent = colors.statusWarningContent;
    final scaler = MediaQuery.textScalerOf(context);
    final titleLineHeight = scaler.scale(14) * 1.3;
    return Semantics(
      container: true,
      label: notice.semanticsLabel,
      child: ExcludeSemantics(
        child: Container(
          key: Key('journey-elevator-outage-${notice.scope.name}'),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: ShapeDecoration(
            color: colors.statusWarningSurface,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
              side: BorderSide(color: accent),
            ),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SizedBox(
                height: titleLineHeight,
                child: Center(
                  child: AppSvgIcon.tabler(
                    'alert-triangle',
                    size: 18,
                    color: accent,
                  ),
                ),
              ),
              const SizedBox(width: EasySubwaySpacing.sm),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      keepWordsWholeIfSpaced(notice.title),
                      style: TextStyle(
                        fontSize: EasySubwayTypography.bodySmall,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        color: accent,
                        height: 1.3,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      keepWordsWholeIfSpaced(notice.body),
                      style: TextStyle(
                        fontSize: EasySubwayTypography.label,
                        color: colors.ink,
                        height: 1.35,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// 경로 후보 위의 계단 상태 안내(#441). 안내마다 한 덩어리로 읽힌다.
class JourneyStairStatusNotices extends StatelessWidget {
  const JourneyStairStatusNotices({required this.notices, super.key});

  final List<JourneyStairStatusNotice> notices;

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var index = 0; index < notices.length; index++) ...[
          if (index > 0) const SizedBox(height: 8),
          _notice(context, notices[index]),
        ],
      ],
    );
  }

  Widget _notice(BuildContext context, JourneyStairStatusNotice notice) {
    final colors = EasySubwayPalette.of(context);
    final content = colors.warn;
    return Semantics(
      container: true,
      label: notice.semanticsLabel,
      child: ExcludeSemantics(
        child: Container(
          key: Key('journey-stair-status-${notice.kind.name}'),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: ShapeDecoration(
            color: colors.statusWarningSurface,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                notice.title,
                style: TextStyle(
                  fontSize: EasySubwayTypography.bodySmall,
                  fontWeight: EasySubwayFontWeight.emphasis,
                  color: content,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                notice.body,
                style: TextStyle(
                  fontSize: EasySubwayTypography.label,
                  color: colors.inkSecondary,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// 계단 없는 경로만 요청했는데 그런 경로가 없을 때(422
/// `ACCESSIBILITY_CONSTRAINT_UNSATISFIED`) 사실과 다음 행동을 보여 준다(#441).
class JourneyStepFreeUnavailablePanel extends StatelessWidget {
  const JourneyStepFreeUnavailablePanel({
    required this.copy,
    required this.onShowStandardRoutes,
    required this.onReselectStations,
    super.key,
  });

  final JourneyFailureCopy copy;

  /// null이면 누를 수 없다(알림 전환 중).
  final VoidCallback? onShowStandardRoutes;
  final VoidCallback onReselectStations;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final detail = copy.detail;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          container: true,
          label: [copy.message, ?detail].join(' '),
          child: ExcludeSemantics(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  copy.message,
                  key: const Key('journey-failure-message'),
                  style: TextStyle(
                    fontSize: EasySubwayTypography.body,
                    fontWeight: EasySubwayFontWeight.emphasis,
                    color: EasySubwayPalette.of(context).text,
                  ),
                ),
                if (detail != null) ...[
                  const SizedBox(height: 4),
                  Text(
                    detail,
                    key: const Key('journey-failure-detail'),
                    style: TextStyle(
                      fontSize: EasySubwayTypography.label,
                      color: colors.inkSecondary,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        FilledButton(
          key: const Key('journey-show-standard-routes-button'),
          style: FilledButton.styleFrom(
            minimumSize: const Size.fromHeight(48),
            backgroundColor: EasySubwayPalette.of(context).primary,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
            ),
          ),
          onPressed: onShowStandardRoutes,
          child: Text(context.l10n.journeyShowStandardRoutes),
        ),
        const SizedBox(height: 8),
        OutlinedButton(
          key: const Key('journey-failure-action-button'),
          style: OutlinedButton.styleFrom(
            minimumSize: const Size.fromHeight(48),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
            ),
          ),
          onPressed: onReselectStations,
          child: Text(context.l10n.journeyActionChangeStations),
        ),
      ],
    );
  }
}

/// 환승 노드 아래의 이동 안내 단계(#451). 단계 문장은 원천 문장 그대로이고,
/// 토글에는 단계 수만 적는다. 단계가 없으면 아무것도 그리지 않는다.
class JourneyTransferGuideSteps extends StatelessWidget {
  const JourneyTransferGuideSteps({
    required this.legIndex,
    required this.steps,
    required this.expanded,
    required this.onToggle,
    super.key,
  });

  final int legIndex;
  final List<String> steps;
  final bool expanded;
  final VoidCallback onToggle;

  @override
  Widget build(BuildContext context) {
    if (steps.isEmpty) return const SizedBox.shrink();
    final label = context.l10n.journeyTransferGuideStepsCount(steps.length);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Semantics(
          button: true,
          expanded: expanded,
          label: label,
          onTap: onToggle,
          excludeSemantics: true,
          child: InkWell(
            key: Key('journey-transfer-guide-toggle-$legIndex'),
            onTap: onToggle,
            borderRadius: BorderRadius.circular(EasySubwayRadius.control),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 48),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Flexible(
                    child: Text(
                      label,
                      style: TextStyle(
                        fontSize: EasySubwayTypography.label,
                        fontWeight: EasySubwayFontWeight.regular,
                        color: EasySubwayPalette.of(context).secondaryText,
                      ),
                    ),
                  ),
                  const SizedBox(width: 2),
                  AppSvgIcon.tabler(
                    expanded ? 'chevron-up' : 'chevron-down',
                    size: 18,
                    color: EasySubwayPalette.of(context).secondaryText,
                  ),
                ],
              ),
            ),
          ),
        ),
        if (expanded)
          Column(
            key: Key('journey-transfer-guide-steps-$legIndex'),
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              for (final step in steps)
                Padding(
                  padding: const EdgeInsets.only(bottom: 6),
                  child: Text(
                    step,
                    style: TextStyle(
                      fontSize: EasySubwayTypography.bodySmall,
                      height: 1.35,
                      color: EasySubwayPalette.of(context).text,
                    ),
                  ),
                ),
            ],
          ),
      ],
    );
  }
}
