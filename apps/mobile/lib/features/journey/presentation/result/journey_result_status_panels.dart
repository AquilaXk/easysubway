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

  static const _style = TextStyle(
    fontSize: 14,
    color: EasySubwayAccessibleColors.mutedText,
    fontFeatures: [FontFeature.tabularFigures()],
  );

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Divider(height: 1, color: EasySubwayAccessibleColors.line),
        Padding(
          padding: EdgeInsets.symmetric(
            horizontal: horizontalPadding,
            vertical: EasySubwaySpacing.md,
          ),
          child: LayoutBuilder(
            builder: (context, constraints) {
              final scaler = MediaQuery.textScalerOf(context);
              final isScaledUp = scaler.scale(1.0) > 1.01;
              final baseStyle = DefaultTextStyle.of(
                context,
              ).style.merge(_style);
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
                  style: _style,
                );
              }
              return Wrap(
                key: const Key('journey-basis-row'),
                spacing: 4,
                runSpacing: 2,
                children: [
                  for (final token in _basisTokens(label))
                    Text(token, style: _style),
                ],
              );
            },
          ),
        ),
        const Divider(height: 1, color: EasySubwayAccessibleColors.line),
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
          _notice(notices[index]),
        ],
      ],
    );
  }

  Widget _notice(JourneyStairStatusNotice notice) {
    const content = EasySubwayAccessibleColors.statusWarningContent;
    return Semantics(
      container: true,
      label: notice.semanticsLabel,
      child: ExcludeSemantics(
        child: Container(
          key: Key('journey-stair-status-${notice.kind.name}'),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: ShapeDecoration(
            color: EasySubwayAccessibleColors.statusWarningSurface,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                notice.title,
                style: const TextStyle(
                  fontSize: 14,
                  fontWeight: EasySubwayFontWeight.emphasis,
                  color: content,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                notice.body,
                style: const TextStyle(
                  fontSize: 13,
                  color: EasySubwayAccessibleColors.contentSecondary,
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
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: EasySubwayFontWeight.emphasis,
                    color: EasySubwayAccessibleColors.text,
                  ),
                ),
                if (detail != null) ...[
                  const SizedBox(height: 4),
                  Text(
                    detail,
                    key: const Key('journey-failure-detail'),
                    style: const TextStyle(
                      fontSize: 13,
                      color: EasySubwayAccessibleColors.contentSecondary,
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
            backgroundColor: EasySubwayAccessibleColors.primary,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
            ),
          ),
          onPressed: onShowStandardRoutes,
          child: const Text('일반 경로 보기'),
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
          child: const Text('출발·도착역 다시 선택'),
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
    final label = '이동 방법 ${steps.length}단계';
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
                      style: const TextStyle(
                        fontSize: 13,
                        fontWeight: EasySubwayFontWeight.regular,
                        color: EasySubwayAccessibleColors.secondaryText,
                      ),
                    ),
                  ),
                  const SizedBox(width: 2),
                  AppSvgIcon.tabler(
                    expanded ? 'chevron-up' : 'chevron-down',
                    size: 18,
                    color: EasySubwayAccessibleColors.secondaryText,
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
                    style: const TextStyle(
                      fontSize: 14,
                      height: 1.35,
                      color: EasySubwayAccessibleColors.text,
                    ),
                  ),
                ),
            ],
          ),
      ],
    );
  }
}
