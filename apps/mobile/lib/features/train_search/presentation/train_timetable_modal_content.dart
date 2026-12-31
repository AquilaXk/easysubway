part of 'train_search_screen.dart';

class _TrainTimetableModalContent extends StatelessWidget {
  const _TrainTimetableModalContent({
    required this.journey,
    required this.departureTime,
    required this.arrivalTime,
    required this.durationLabel,
    required this.fareLabel,
    required this.dateFormatted,
    this.onOpenBooking,
  });

  final TrainJourney journey;
  final String departureTime;
  final String arrivalTime;
  final String? durationLabel;
  final String fareLabel;
  final String dateFormatted;
  final Future<void> Function(TrainJourney)? onOpenBooking;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final highContrast = MediaQuery.highContrastOf(context);
    final primaryColor = _trainEmphasisColor(
      highContrast: highContrast,
      colors: EasySubwayPalette.of(context),
    );
    final borderColor = highContrast
        ? EasySubwayPalette.of(context).highContrastText
        : EasySubwayPalette.of(context).borderSubtle;

    return SafeArea(
      key: const Key('trainModalSheet'),
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * 0.78,
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 12, 20, 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  const SizedBox(width: EasySubwayTouchTarget.iconOnly),
                  Expanded(
                    child: Semantics(
                      header: true,
                      child: Text(
                        l10n.trainSearchTrainDetailTitle,
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: EasySubwayTypography.title,
                          fontWeight: EasySubwayFontWeight.emphasis,
                          color: EasySubwayPalette.of(context).contentPrimary,
                        ),
                      ),
                    ),
                  ),
                  IconButton(
                    key: const Key('trainModalCloseButton'),
                    tooltip: l10n.commonClose,
                    style: IconButton.styleFrom(
                      minimumSize: const Size.square(
                        EasySubwayTouchTarget.iconOnly,
                      ),
                      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      padding: EdgeInsets.zero,
                    ),
                    icon: AppSvgIcon.tabler(
                      'x',
                      size: 22,
                      color: EasySubwayPalette.of(context).contentPrimary,
                    ),
                    onPressed: () => Navigator.pop(context),
                  ),
                ],
              ),
              const SizedBox(height: 6),

              Flexible(
                child: SingleChildScrollView(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      // 3단 헤더 위계: 날짜 → 구간(출발 → 도착) → 열차종·번호
                      Column(
                        children: [
                          Text(
                            dateFormatted,
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              fontSize: EasySubwayTypography.label,
                              fontWeight: EasySubwayFontWeight.regular,
                              color: EasySubwayPalette.of(
                                context,
                              ).contentSecondary,
                              fontFeatures: _tabularFigures,
                            ),
                          ),
                          const SizedBox(height: 6),
                          Wrap(
                            alignment: WrapAlignment.center,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            spacing: 6,
                            runSpacing: 4,
                            children: [
                              Text(
                                journey.departureStationName,
                                style: TextStyle(
                                  fontSize: EasySubwayTypography.title,
                                  fontWeight: EasySubwayFontWeight.emphasis,
                                  color: EasySubwayPalette.of(
                                    context,
                                  ).contentPrimary,
                                  letterSpacing: -0.3,
                                ),
                              ),
                              AppSvgIcon.tabler(
                                'arrow-right',
                                size: 17,
                                color: EasySubwayPalette.of(
                                  context,
                                ).contentSecondary,
                              ),
                              Text(
                                journey.arrivalStationName,
                                style: TextStyle(
                                  fontSize: EasySubwayTypography.title,
                                  fontWeight: EasySubwayFontWeight.emphasis,
                                  color: EasySubwayPalette.of(
                                    context,
                                  ).contentPrimary,
                                  letterSpacing: -0.3,
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 6),
                          Wrap(
                            alignment: WrapAlignment.center,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            spacing: 6,
                            runSpacing: 4,
                            children: [
                              AppSvgIcon.tabler(
                                'train',
                                size: 18,
                                color: primaryColor,
                              ),
                              Text(
                                '${journey.trainType.labelOf(l10n)} ${journey.trainNumber}',
                                style: TextStyle(
                                  fontSize: EasySubwayTypography.titleLarge,
                                  fontWeight: EasySubwayFontWeight.emphasis,
                                  color: primaryColor,
                                  letterSpacing: -0.4,
                                  fontFeatures: _tabularFigures,
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                      const SizedBox(height: 16),
                      Divider(height: 1, thickness: 1, color: borderColor),

                      // 출발·도착 타임라인
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 8),
                        child: Column(
                          children: [
                            _stopRow(
                              context,
                              stationName: journey.departureStationName,
                              timeLabel: departureTime,
                              isOrigin: true,
                              themeColor: primaryColor,
                              highContrast: highContrast,
                            ),
                            Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 4,
                              ),
                              child: Row(
                                children: [
                                  SizedBox(
                                    width: 24,
                                    child: Center(
                                      child: SizedBox(
                                        width: 2,
                                        height: 24,
                                        child: ColoredBox(color: borderColor),
                                      ),
                                    ),
                                  ),
                                  if (durationLabel
                                      case final String label) ...[
                                    const SizedBox(width: 10),
                                    AppSvgIcon.tabler(
                                      'clock',
                                      size: 14,
                                      color: EasySubwayPalette.of(
                                        context,
                                      ).inkMuted,
                                    ),
                                    const SizedBox(width: 5),
                                    Flexible(
                                      child: Text(
                                        label,
                                        style: TextStyle(
                                          fontSize: EasySubwayTypography.label,
                                          fontWeight:
                                              EasySubwayFontWeight.regular,
                                          color: EasySubwayPalette.of(
                                            context,
                                          ).inkSecondary,
                                          fontFeatures: _tabularFigures,
                                        ),
                                      ),
                                    ),
                                  ],
                                ],
                              ),
                            ),
                            _stopRow(
                              context,
                              stationName: journey.arrivalStationName,
                              timeLabel: arrivalTime,
                              isOrigin: false,
                              themeColor: primaryColor,
                              highContrast: highContrast,
                            ),
                          ],
                        ),
                      ),
                      Divider(height: 1, thickness: 1, color: borderColor),

                      // 어른 일반실 운임
                      Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 4,
                          vertical: 14,
                        ),
                        child: Wrap(
                          alignment: WrapAlignment.spaceBetween,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          spacing: 8,
                          runSpacing: 4,
                          children: [
                            Text(
                              l10n.trainSearchAdultStandardClass,
                              style: TextStyle(
                                fontSize: EasySubwayTypography.bodySmall,
                                fontWeight: EasySubwayFontWeight.regular,
                                color: EasySubwayPalette.of(
                                  context,
                                ).contentSecondary,
                              ),
                            ),
                            Text(
                              fareLabel,
                              style: TextStyle(
                                fontSize: EasySubwayTypography.section,
                                fontWeight: EasySubwayFontWeight.emphasis,
                                fontFeatures: _tabularFigures,
                                color: highContrast
                                    ? EasySubwayPalette.of(
                                        context,
                                      ).highContrastText
                                    : EasySubwayPalette.of(
                                        context,
                                      ).contentPrimary,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              if (onOpenBooking != null) ...[
                Divider(height: 1, thickness: 1, color: borderColor),
                const SizedBox(height: 12),
                Text(
                  l10n.trainSearchBookingNotice,
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: EasySubwayTypography.label,
                    fontWeight: EasySubwayFontWeight.regular,
                    color: EasySubwayPalette.of(context).contentSecondary,
                  ),
                ),
                const SizedBox(height: 10),
                ConstrainedBox(
                  constraints: const BoxConstraints(
                    minWidth: double.infinity,
                    minHeight: 52,
                  ),
                  child: FilledButton.icon(
                    key: const Key('trainModalBookingButton'),
                    onPressed: () => unawaited(onOpenBooking!(journey)),
                    icon: const AppSvgIcon.tabler('external-link', size: 18),
                    label: Text(
                      l10n.trainSearchBookOnKorail,
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: EasySubwayTypography.title,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        color: EasySubwayPalette.of(context).onPrimary,
                      ),
                    ),
                    style: FilledButton.styleFrom(
                      backgroundColor: _trainActionColor(
                        highContrast: highContrast,
                        colors: EasySubwayPalette.of(context),
                      ),
                      foregroundColor: EasySubwayPalette.of(context).onPrimary,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(
                          EasySubwayRadius.control,
                        ),
                      ),
                      elevation: 0,
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _stopRow(
    BuildContext context, {
    required String stationName,
    required String timeLabel,
    required bool isOrigin,
    required Color themeColor,
    required bool highContrast,
  }) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 10),
      child: Row(
        children: [
          SizedBox(
            width: 24,
            child: Center(
              child: AppSvgIcon.tabler(
                isOrigin ? 'send' : 'map-pin',
                size: 16,
                color: themeColor,
              ),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Wrap(
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 8,
              runSpacing: 4,
              children: [
                Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text(
                      stationName,
                      style: TextStyle(
                        fontSize: EasySubwayTypography.section,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        color: EasySubwayPalette.of(context).contentPrimary,
                      ),
                    ),
                    SubwayBadge(
                      label: isOrigin
                          ? context.l10n.searchSlotOrigin
                          : context.l10n.searchSlotDestination,
                      backgroundColor: isOrigin
                          ? EasySubwayPalette.of(context).surfaceBrandChrome
                          : EasySubwayPalette.of(context).surfaceSubtle,
                      foregroundColor: isOrigin
                          ? (highContrast
                                ? EasySubwayPalette.of(context).highContrastText
                                : EasySubwayPalette.of(
                                    context,
                                  ).interactionOnBrand)
                          : (highContrast
                                ? EasySubwayPalette.of(context).highContrastText
                                : EasySubwayPalette.of(
                                    context,
                                  ).contentSecondary),
                      borderColor: highContrast
                          ? EasySubwayPalette.of(context).highContrastText
                          : (isOrigin
                                ? EasySubwayPalette.of(
                                    context,
                                  ).interactionSecondaryBorder
                                : EasySubwayPalette.of(context).borderSubtle),
                      padding: EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: highContrast ? 5 : 3,
                      ),
                      fontSize: EasySubwayTypography.caption,
                    ),
                  ],
                ),
                Text(
                  timeLabel,
                  style: TextStyle(
                    fontSize: EasySubwayTypography.section,
                    fontWeight: EasySubwayFontWeight.emphasis,
                    color: EasySubwayPalette.of(context).contentPrimary,
                    fontFeatures: _tabularFigures,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

Future<bool> defaultTrainLaunchUrl(
  Uri uri, {
  Future<bool> Function(Uri)? canLaunch,
  Future<bool> Function(Uri, {LaunchMode mode})? launch,
}) async {
  try {
    final check = canLaunch ?? canLaunchUrl;
    final run = launch ?? launchUrl;
    if (await check(uri)) {
      return await run(uri, mode: LaunchMode.externalApplication);
    }
  } on PlatformException {
    return false;
  } on MissingPluginException {
    return false;
  } on ArgumentError {
    return false;
  }
  return false;
}
