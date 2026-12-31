part of 'journey_timeline.dart';

/// 승차·하차 단계 제목(`1호선 소요산역 >`, `창동역 >`). [onTap]이 있으면 역 정보를
/// 여는 버튼이고 `>`를 붙인다.
class _StationHeading extends StatelessWidget {
  const _StationHeading({
    required this.stationHeading,
    required this.semanticsLabel,
    required this.onTap,
    this.lineName,
    this.lineInk,
    super.key,
  });

  final String? lineName;
  final Color? lineInk;
  final String stationHeading;
  final String semanticsLabel;
  final VoidCallback? onTap;

  static TextStyle _style(EasySubwayPalette colors) => TextStyle(
    fontSize: EasySubwayTypography.title,
    fontWeight: EasySubwayFontWeight.emphasis,
    color: colors.ink,
  );

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final style = _style(colors);
    final isScaledUp = MediaQuery.textScalerOf(context).scale(17) > 24;
    final Widget text = isScaledUp
        ? Wrap(
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 6,
            runSpacing: 2,
            children: [
              if (lineName case final name?)
                Text(name, style: style.copyWith(color: lineInk)),
              Text(stationHeading, style: style),
            ],
          )
        : Text.rich(
            TextSpan(
              children: [
                if (lineName case final name?)
                  TextSpan(
                    text: '$name ',
                    style: style.copyWith(color: lineInk),
                  ),
                TextSpan(text: stationHeading),
              ],
            ),
            style: style,
          );
    final tap = onTap;
    return Semantics(
      button: tap != null,
      header: true,
      label: tap == null
          ? semanticsLabel
          : context.l10n.journeyStationHeadingSemantics(semanticsLabel),
      onTap: tap,
      excludeSemantics: true,
      child: tap == null
          ? text
          : InkWell(
              onTap: tap,
              child: ConstrainedBox(
                constraints: const BoxConstraints(
                  minHeight: EasySubwayTouchTarget.iconOnly,
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Flexible(child: text),
                    const SizedBox(width: 2),
                    AppSvgIcon.tabler(
                      'chevron-right',
                      size: 15,
                      color: colors.ink,
                    ),
                  ],
                ),
              ),
            ),
    );
  }
}

/// 승차 단계 오른쪽의 `실시간`·`시간표` 칩.
class _StationChip extends StatelessWidget {
  const _StationChip({
    required this.label,
    required this.semanticsLabel,
    required this.onPressed,
    this.pillAlignment = Alignment.center,
    super.key,
  });

  final String label;
  final String semanticsLabel;
  final VoidCallback onPressed;
  final AlignmentGeometry pillAlignment;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    return Semantics(
      button: true,
      label: semanticsLabel,
      excludeSemantics: true,
      onTap: onPressed,
      child: InkWell(
        onTap: onPressed,
        borderRadius: BorderRadius.circular(EasySubwayRadius.sheet),
        child: ConstrainedBox(
          constraints: const BoxConstraints(
            minWidth: EasySubwayTouchTarget.iconOnly,
            minHeight: EasySubwayTouchTarget.iconOnly,
          ),
          child: Align(
            alignment: pillAlignment,
            widthFactor: 1,
            heightFactor: 1,
            child: DecoratedBox(
              decoration: ShapeDecoration(
                color: colors.surface,
                shape: RoundedRectangleBorder(
                  side: BorderSide(color: colors.line),
                  borderRadius: BorderRadius.circular(EasySubwayRadius.sheet),
                ),
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 5,
                ),
                child: Text(
                  label,
                  style: TextStyle(
                    fontSize: EasySubwayTypography.label,
                    color: colors.ink,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// 승차 단계의 열차 카드. 출발 시각과, 서버가 실시간 출발을 준 열차만 남은 분을
/// 빨강으로 쓴다. 행선지와 첫차·막차 표시는 서버 응답에 없어 쓰지 않는다.
class _TrainCard extends StatelessWidget {
  const _TrainCard({required this.node});

  final JourneyRideNode node;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    return Semantics(
      label: node.trainSemanticsLabel,
      child: ExcludeSemantics(
        child: SizedBox(
          width: double.infinity,
          child: DecoratedBox(
            key: Key('journey-train-card-${node.legIndex}'),
            decoration: ShapeDecoration(
              color: colors.surface,
              shape: RoundedRectangleBorder(
                side: BorderSide(color: colors.line),
                borderRadius: BorderRadius.circular(EasySubwayRadius.control),
              ),
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: 14,
                vertical: EasySubwaySpacing.md,
              ),
              child: Wrap(
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: EasySubwaySpacing.sm,
                runSpacing: 2,
                children: [
                  Text(
                    context.l10n.journeyDepartureTimeShort(node.departureTime),
                    style: TextStyle(
                      fontSize: EasySubwayTypography.bodySmall,
                      fontWeight: EasySubwayFontWeight.emphasis,
                      color: colors.ink,
                      fontFeatures: [const FontFeature.tabularFigures()],
                    ),
                  ),
                  if (node.remainingLabel case final remaining?)
                    Text(
                      remaining,
                      key: Key('journey-train-remaining-${node.legIndex}'),
                      style: TextStyle(
                        fontSize: EasySubwayTypography.bodySmall,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        color: colors.danger,
                        fontFeatures: [const FontFeature.tabularFigures()],
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
