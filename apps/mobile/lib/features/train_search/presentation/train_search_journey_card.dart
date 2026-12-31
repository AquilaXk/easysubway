part of 'train_search_screen.dart';

extension _TrainSearchJourneyCard on _TrainSearchScreenState {
  Widget _journeyCard(
    TrainJourney journey, {
    required String sectionTitle,
    required bool isOutbound,
    required String keySuffix,
  }) {
    final l10n = context.l10n;
    final highContrast = MediaQuery.highContrastOf(context);
    final borderColor = highContrast
        ? EasySubwayPalette.of(context).highContrastText
        : EasySubwayPalette.of(context).borderSubtle;
    final fare = _formatFare(journey.adultFareWon);
    final fareSemantics = journey.adultFareWon > 0
        ? l10n.trainSearchAdultOneFare(fare)
        : l10n.trainSearchFareCheckKorailSemantics;
    final departureTime = _formatTime(journey.departureAt);
    final arrivalTime = _formatArrivalTime(journey);
    final durationLabel = TrainDurationFormatter.formatLabelOf(
      journey.durationMinutes,
      l10n,
    );
    final durationSemantics = TrainDurationFormatter.formatSemanticsOf(
      journey.durationMinutes,
      l10n,
    );
    final trainTypeLabel = journey.trainType.labelOf(l10n);
    final legPrefix = isOutbound ? 'outbound' : 'inbound';
    final semanticsLabel = [
      l10n.journeyTimelineDepartureTitle(journey.departureStationName),
      l10n.journeyTimelineArrivalTitle(journey.arrivalStationName),
      '$trainTypeLabel ${journey.trainNumber}',
      l10n.journeySummaryDepart(departureTime),
      l10n.journeySummaryArrive(arrivalTime),
      ?durationSemantics,
      fareSemantics,
    ].join(', ');
    final isScaledUp = MediaQuery.textScalerOf(context).scale(16) > 22;

    final focalRouteStyle = TextStyle(
      color: EasySubwayPalette.of(context).contentPrimary,
      fontSize: EasySubwayTypography.title,
      fontWeight: EasySubwayFontWeight.emphasis,
      letterSpacing: -0.4,
      fontFeatures: _tabularFigures,
      height: 1.25,
    );

    final bookingFgColor = highContrast
        ? EasySubwayPalette.of(context).highContrastText
        : EasySubwayPalette.of(context).interactionOnBrand;
    final bookingBgColor = highContrast
        ? EasySubwayPalette.of(context).surfaceDefault
        : EasySubwayPalette.of(context).surfaceBrandChrome;

    final upperSummary = Semantics(
      button: true,
      container: true,
      label: semanticsLabel,
      onTap: () => _showTrainTimetableModal(context, journey),
      child: ExcludeSemantics(
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            onTap: () => _showTrainTimetableModal(context, journey),
            splashColor: Colors.transparent,
            highlightColor: Colors.transparent,
            splashFactory: NoSplash.splashFactory,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: [
                      Expanded(
                        child: Wrap(
                          crossAxisAlignment: WrapCrossAlignment.center,
                          spacing: 8,
                          runSpacing: 4,
                          children: [
                            _trainTypeBadge(
                              journey,
                              highContrast: highContrast,
                            ),
                            Text(
                              journey.trainNumber,
                              style: TextStyle(
                                color: EasySubwayPalette.of(
                                  context,
                                ).contentSecondary,
                                fontSize: EasySubwayTypography.bodySmall,
                                fontWeight: EasySubwayFontWeight.emphasis,
                                fontFeatures: _tabularFigures,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            l10n.networkMapPopoverDetail,
                            style: TextStyle(
                              color: EasySubwayPalette.of(context).contentMuted,
                              fontSize: EasySubwayTypography.caption,
                              fontWeight: EasySubwayFontWeight.regular,
                            ),
                          ),
                          const SizedBox(width: 2),
                          AppSvgIcon.tabler(
                            'chevron-right',
                            size: 14,
                            color: EasySubwayPalette.of(context).contentMuted,
                          ),
                        ],
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Wrap(
                    crossAxisAlignment: WrapCrossAlignment.center,
                    spacing: 6,
                    runSpacing: 4,
                    children: [
                      Text(
                        '${journey.departureStationName}($departureTime)',
                        style: focalRouteStyle,
                      ),
                      AppSvgIcon.tabler(
                        'arrow-right',
                        size: 18,
                        color: EasySubwayPalette.of(context).contentSecondary,
                      ),
                      Text(
                        '${journey.arrivalStationName}($arrivalTime)',
                        style: focalRouteStyle,
                      ),
                    ],
                  ),
                  if (durationLabel != null) ...[
                    const SizedBox(height: 6),
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        AppSvgIcon.tabler(
                          'clock',
                          size: 14,
                          color: EasySubwayPalette.of(context).contentMuted,
                        ),
                        const SizedBox(width: 5),
                        Flexible(
                          child: Text(
                            durationLabel,
                            style: TextStyle(
                              color: EasySubwayPalette.of(
                                context,
                              ).contentSecondary,
                              fontSize: EasySubwayTypography.label,
                              fontWeight: EasySubwayFontWeight.regular,
                              fontFeatures: _tabularFigures,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );

    final bookingPrefix = _resultIsRoundTrip ? '$sectionTitle, ' : '';
    final fareCell = Semantics(
      button: true,
      container: true,
      label: l10n.trainSearchFareSemantics(
        bookingPrefix,
        trainTypeLabel,
        journey.trainNumber,
        fare,
      ),
      onTap: () => _showTrainTimetableModal(context, journey),
      child: ExcludeSemantics(
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            onTap: () => _showTrainTimetableModal(context, journey),
            splashColor: Colors.transparent,
            highlightColor: Colors.transparent,
            splashFactory: NoSplash.splashFactory,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 54),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 8,
                ),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Text(
                      l10n.trainSearchAdultStandardClass,
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        color: EasySubwayPalette.of(context).contentSecondary,
                        fontSize: EasySubwayTypography.caption,
                        fontWeight: EasySubwayFontWeight.regular,
                        height: 1.2,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      fare,
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        color: EasySubwayPalette.of(context).contentPrimary,
                        fontSize: EasySubwayTypography.section,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        fontFeatures: _tabularFigures,
                        height: 1.25,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );

    final bookingCell = Semantics(
      button: true,
      container: true,
      label: l10n.trainSearchBookingSemantics(
        bookingPrefix,
        trainTypeLabel,
        journey.trainNumber,
        departureTime,
      ),
      onTap: () => _openKorailBooking(journey),
      child: ExcludeSemantics(
        child: Material(
          color: bookingBgColor,
          child: InkWell(
            key: Key('trainSearchBookingButton-$legPrefix-$keySuffix'),
            onTap: () => _openKorailBooking(journey),
            splashColor: Colors.transparent,
            highlightColor: Colors.transparent,
            splashFactory: NoSplash.splashFactory,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 54),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 8,
                ),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Text(
                      l10n.trainSearchOfficialBooking,
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        color: EasySubwayPalette.of(context).contentSecondary,
                        fontSize: EasySubwayTypography.caption,
                        fontWeight: EasySubwayFontWeight.regular,
                        height: 1.2,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          l10n.trainSearchBookAction,
                          style: TextStyle(
                            fontSize: EasySubwayTypography.title,
                            fontWeight: EasySubwayFontWeight.emphasis,
                            color: bookingFgColor,
                            height: 1.25,
                          ),
                        ),
                        const SizedBox(width: 4),
                        AppSvgIcon.tabler(
                          'external-link',
                          size: 14,
                          color: bookingFgColor,
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );

    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: DecoratedBox(
        key: Key('trainSearchJourneyCard-$legPrefix-$keySuffix'),
        decoration: ShapeDecoration(
          color: EasySubwayPalette.of(context).surfaceDefault,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          ),
        ),
        child: DecoratedBox(
          position: DecorationPosition.foreground,
          decoration: ShapeDecoration(
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
              side: BorderSide(
                color: borderColor,
                width: highContrast ? 1.5 : 1,
              ),
            ),
          ),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(EasySubwayRadius.control),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                upperSummary,
                Divider(height: 1, thickness: 1, color: borderColor),
                if (isScaledUp) ...[
                  fareCell,
                  Divider(height: 1, thickness: 1, color: borderColor),
                  bookingCell,
                ] else
                  IntrinsicHeight(
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Expanded(child: fareCell),
                        SizedBox(
                          width: 1,
                          child: ColoredBox(color: borderColor),
                        ),
                        Expanded(child: bookingCell),
                      ],
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Future<bool> _openKorailBooking(TrainJourney journey) async {
    final bookingUri = KorailBookingLink.buildUri(journey);
    final launcher = widget.onLaunchUrl ?? defaultTrainLaunchUrl;
    final ok = await launcher(bookingUri);
    if (!ok && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(context.l10n.trainSearchBookingOpenFailed)),
      );
    }
    return ok;
  }

  void _showTrainTimetableModal(BuildContext context, TrainJourney journey) {
    final actualDepartureDate = _dateOnly(_koreaTime(journey.departureAt));
    unawaited(
      showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        backgroundColor: EasySubwayPalette.of(context).surfaceDefault,
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(
            top: Radius.circular(EasySubwayRadius.control),
          ),
        ),
        builder: (modalContext) => _TrainTimetableModalContent(
          journey: journey,
          departureTime: _formatTime(journey.departureAt),
          arrivalTime: _formatArrivalTime(journey),
          durationLabel: TrainDurationFormatter.formatLabelOf(
            journey.durationMinutes,
            context.l10n,
          ),
          fareLabel: journey.adultFareWon > 0
              ? context.l10n.trainSearchFareWon(
                  _formatNumber(journey.adultFareWon),
                )
              : context.l10n.trainSearchFareCheckKorail,
          dateFormatted: _formatDateWithWeekday(actualDepartureDate),
          onOpenBooking: (selected) async {
            final ok = await _openKorailBooking(selected);
            if (!ok && modalContext.mounted) {
              Navigator.of(modalContext).pop();
            }
          },
        ),
      ),
    );
  }
}
