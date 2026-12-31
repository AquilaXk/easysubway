part of 'realtime_train_overlay.dart';

class RealtimeTrainPopover extends StatelessWidget {
  const RealtimeTrainPopover({
    required this.train,
    required this.onClose,
    this.congestion,
    super.key,
  });

  final ProjectedRealtimeTrain train;
  final RealtimeTrainCongestionSnapshot? congestion;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final destinationText = train.destinationLabelOf(l10n);
    final trainLabel = l10n.realtimeTrainLabel(
      train.localizedLineNameOf(l10n),
      train.trainNo,
    );
    final cars = congestion?.status == RealtimeSnapshotStatus.fresh
        ? congestion!.cars
        : const <RealtimeTrainCarCongestion>[];
    final observedClock = formatRealtimeReceivedAtOf(
      l10n,
      train.providerReceivedAt,
    );
    final observedVisible = observedClock == null
        ? null
        : l10n.journeyBasisLabel(observedClock.visible);
    final observedSpoken = observedClock == null
        ? null
        : l10n.journeyBasisLabel(observedClock.spoken);
    final congestionRawTime = congestion == null
        ? ''
        : (congestion!.dataUpdatedAt.trim().isNotEmpty
              ? congestion!.dataUpdatedAt
              : congestion!.receivedAt);
    final congestionClock = cars.isEmpty
        ? null
        : formatRealtimeReceivedAtOf(l10n, congestionRawTime);
    return Semantics(
      container: true,
      label: [
        trainLabel,
        if (train.isExpress) l10n.journeyExpressBadge,
        destinationText,
        train.statusSummaryOf(l10n),
        ?observedSpoken,
        l10n.realtimeTrainPositionNote,
      ].join(', '),
      child: Material(
        key: Key('realtimeTrainPopover-${train.id}'),
        color: EasySubwayPopoverColors.surface,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(EasySubwayRadius.card),
          side: const BorderSide(color: EasySubwayPopoverColors.actionSurface),
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 4, 4, 10),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              LayoutBuilder(
                builder: (context, constraints) {
                  final bounded = constraints.hasBoundedWidth;
                  final trainNumberText = ExcludeSemantics(
                    child: Text(
                      l10n.realtimeTrainNumberLabel(train.trainNo),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: EasySubwayPopoverColors.onSurface,
                        fontSize: EasySubwayTypography.label,
                        fontWeight: EasySubwayFontWeight.emphasis,
                      ),
                    ),
                  );
                  return Row(
                    mainAxisSize: bounded ? MainAxisSize.max : MainAxisSize.min,
                    children: [
                      SizedBox(
                        width: 20,
                        height: 20,
                        child: DecoratedBox(
                          decoration: ShapeDecoration(
                            color: train.lineColor,
                            shape: const CircleBorder(),
                          ),
                          child: Center(
                            child: FittedBox(
                              fit: BoxFit.scaleDown,
                              child: Padding(
                                padding: const EdgeInsets.all(2),
                                child: ExcludeSemantics(
                                  child: Text(
                                    train.lineBadgeLabel,
                                    style: const TextStyle(
                                      color: EasySubwayColorPrimitives
                                          .neutralWhite,
                                      fontSize: EasySubwayTypography.badge,
                                      fontWeight: EasySubwayFontWeight.emphasis,
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 6),
                      if (train.isExpress) ...[
                        DecoratedBox(
                          key: const Key('realtimeTrainPopoverExpressBadge'),
                          decoration: ShapeDecoration(
                            color: EasySubwayAccessibleColors.red,
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(
                                EasySubwayRadius.control,
                              ),
                            ),
                          ),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 4,
                              vertical: 1.5,
                            ),
                            child: ExcludeSemantics(
                              child: Text(
                                l10n.realtimeExpressBadgeShort,
                                style: const TextStyle(
                                  color: EasySubwayColorPrimitives.neutralWhite,
                                  fontSize: EasySubwayTypography.badge,
                                  fontWeight: EasySubwayFontWeight.emphasis,
                                  height: 1.1,
                                ),
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(width: 5),
                      ],
                      if (bounded)
                        Expanded(child: trainNumberText)
                      else
                        Flexible(child: trainNumberText),
                      const SizedBox(width: 4),
                      SizedBox(
                        width: EasySubwayTouchTarget.iconOnly,
                        height: EasySubwayTouchTarget.iconOnly,
                        child: IconButton(
                          key: const Key('realtimeTrainPopoverCloseButton'),
                          style: IconButton.styleFrom(
                            minimumSize: const Size.square(
                              EasySubwayTouchTarget.iconOnly,
                            ),
                            tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                            padding: EdgeInsets.zero,
                          ),
                          iconSize: 18,
                          tooltip: l10n.commonClose,
                          color: EasySubwayPopoverColors.onSurface,
                          onPressed: onClose,
                          icon: const AppSvgIcon.tabler(
                            'x',
                            size: 18,
                            color: EasySubwayPopoverColors.onSurface,
                          ),
                        ),
                      ),
                    ],
                  );
                },
              ),
              const SizedBox(height: 4),
              ExcludeSemantics(
                child: Text(
                  destinationText,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    color: EasySubwayPopoverColors.onSurface,
                    fontSize: EasySubwayTypography.caption,
                    fontWeight: EasySubwayFontWeight.regular,
                  ),
                ),
              ),
              const SizedBox(height: 2),
              ExcludeSemantics(
                child: Text(
                  train.statusSummaryOf(l10n),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: EasySubwayPopoverColors.onSurface.withValues(
                      alpha: 0.85,
                    ),
                    fontSize: EasySubwayTypography.caption,
                  ),
                ),
              ),
              if (cars.isNotEmpty) ...[
                const SizedBox(height: 8),
                _TrainCarCongestionSection(
                  cars: cars,
                  observedClock: congestionClock,
                ),
              ],
              const SizedBox(height: 4),
              Wrap(
                spacing: 6,
                runSpacing: 2,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  ExcludeSemantics(
                    child: Text(
                      l10n.realtimeTrainPositionNote,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        color: EasySubwayPopoverColors.onSurface.withValues(
                          alpha: 0.65,
                        ),
                        fontSize: EasySubwayTypography.badge,
                      ),
                    ),
                  ),
                  if (observedVisible != null)
                    ExcludeSemantics(
                      child: Text(
                        observedVisible,
                        key: const Key('realtimeTrainPopoverReceivedAt'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          color: EasySubwayPopoverColors.onSurface.withValues(
                            alpha: 0.78,
                          ),
                          fontSize: EasySubwayTypography.badge,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

({Color surface, Color content}) _congestionPalette(
  RealtimeTrainCongestionGrade grade,
) {
  return switch (grade) {
    RealtimeTrainCongestionGrade.relaxed => (
      surface: EasySubwayCongestionColors.relaxedSurface,
      content: EasySubwayCongestionColors.relaxedContent,
    ),
    RealtimeTrainCongestionGrade.normal => (
      surface: EasySubwayCongestionColors.normalSurface,
      content: EasySubwayCongestionColors.normalContent,
    ),
    RealtimeTrainCongestionGrade.caution => (
      surface: EasySubwayCongestionColors.cautionSurface,
      content: EasySubwayCongestionColors.cautionContent,
    ),
    RealtimeTrainCongestionGrade.crowded => (
      surface: EasySubwayCongestionColors.crowdedSurface,
      content: EasySubwayCongestionColors.crowdedContent,
    ),
  };
}

class _TrainCarCongestionSection extends StatelessWidget {
  const _TrainCarCongestionSection({required this.cars, this.observedClock});

  final List<RealtimeTrainCarCongestion> cars;
  final ({String visible, String spoken})? observedClock;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final observed = observedClock;
    final summary = cars
        .map(
          (car) =>
              '${l10n.realtimeCarLabel(car.carNumber.toString())} '
              '${car.grade.labelOf(l10n)} ${car.rateLabel}',
        )
        .join(', ');
    final semanticHeader = observed == null
        ? l10n.realtimeCarCongestionTitle
        : '${l10n.realtimeCarCongestionTitle}, '
              '${l10n.journeyBasisLabel(observed.spoken)}';
    return Semantics(
      container: true,
      label: l10n.realtimeCarCongestionSemantics(semanticHeader, summary),
      child: ExcludeSemantics(
        child: Column(
          key: const Key('realtimeTrainCongestionSection'),
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const SizedBox(
              height: 1,
              width: double.infinity,
              child: ColoredBox(color: EasySubwayPopoverColors.actionSurface),
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: Text(
                    l10n.realtimeCarCongestionTitle,
                    style: const TextStyle(
                      color: EasySubwayPopoverColors.onSurface,
                      fontSize: EasySubwayTypography.micro,
                      fontWeight: EasySubwayFontWeight.emphasis,
                      height: 1.1,
                    ),
                  ),
                ),
                if (observed != null)
                  Text(
                    l10n.journeyBasisLabel(observed.visible),
                    key: const Key('realtimeTrainCongestionReceivedAt'),
                    style: TextStyle(
                      color: EasySubwayPopoverColors.onSurface.withValues(
                        alpha: 0.78,
                      ),
                      fontSize: EasySubwayTypography.badge,
                      height: 1.1,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
              ],
            ),
            const SizedBox(height: 6),
            Wrap(
              spacing: 8,
              runSpacing: 3,
              children: [
                for (final grade in RealtimeTrainCongestionGrade.values)
                  _CongestionLegendItem(grade: grade),
              ],
            ),
            const SizedBox(height: 6),
            LayoutBuilder(
              builder: (context, constraints) {
                const gap = 2.0;
                final cellWidth =
                    (constraints.maxWidth - gap * (cars.length - 1)) /
                    cars.length;
                return Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    for (var i = 0; i < cars.length; i += 1) ...[
                      if (i > 0) const SizedBox(width: gap),
                      SizedBox(
                        width: cellWidth,
                        child: _TrainCarCongestionCell(car: cars[i]),
                      ),
                    ],
                  ],
                );
              },
            ),
          ],
        ),
      ),
    );
  }
}

class _CongestionLegendItem extends StatelessWidget {
  const _CongestionLegendItem({required this.grade});

  final RealtimeTrainCongestionGrade grade;

  @override
  Widget build(BuildContext context) {
    final palette = _congestionPalette(grade);
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        SizedBox(
          width: 6,
          height: 6,
          child: DecoratedBox(
            decoration: ShapeDecoration(
              color: palette.content,
              shape: const CircleBorder(),
            ),
          ),
        ),
        const SizedBox(width: 3),
        Text(
          grade.labelOf(context.l10n),
          style: TextStyle(
            color: EasySubwayPopoverColors.onSurface.withValues(alpha: 0.78),
            fontSize: EasySubwayTypography.badge,
            height: 1.0,
          ),
        ),
      ],
    );
  }
}

class _TrainCarCongestionCell extends StatelessWidget {
  const _TrainCarCongestionCell({required this.car});

  final RealtimeTrainCarCongestion car;

  @override
  Widget build(BuildContext context) {
    final palette = _congestionPalette(car.grade);
    final secondary = EasySubwayPopoverColors.onSurface.withValues(alpha: 0.85);
    return KeyedSubtree(
      key: Key('realtimeTrainCarCongestion-${car.carNumber}'),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          SizedBox(
            width: double.infinity,
            height: 12,
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Text(
                context.l10n.realtimeCarLabel(car.carNumber.toString()),
                maxLines: 1,
                style: TextStyle(
                  color: secondary,
                  fontSize: EasySubwayTypography.badge,
                  fontWeight: EasySubwayFontWeight.emphasis,
                  height: 1.1,
                ),
              ),
            ),
          ),
          const SizedBox(height: 2),
          SizedBox(
            width: double.infinity,
            height: 22,
            child: DecoratedBox(
              decoration: ShapeDecoration(
                color: palette.surface,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(EasySubwayRadius.control),
                ),
              ),
              child: Center(
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 2),
                    child: Text(
                      car.grade.labelOf(context.l10n),
                      maxLines: 1,
                      style: TextStyle(
                        color: palette.content,
                        fontSize: EasySubwayTypography.badge,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        height: 1.0,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
          const SizedBox(height: 2),
          SizedBox(
            width: double.infinity,
            height: 12,
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Text(
                car.rateLabel,
                maxLines: 1,
                style: TextStyle(
                  color: secondary,
                  fontSize: EasySubwayTypography.badge,
                  height: 1.0,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
