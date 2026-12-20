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
    final highContrast = MediaQuery.highContrastOf(context);
    final primaryColor = _trainEmphasisColor(highContrast: highContrast);
    final borderColor = highContrast
        ? EasySubwayAccessibleColors.highContrastText
        : EasySubwayAccessibleColors.borderSubtle;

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
                  const Expanded(
                    child: Text(
                      '열차 상세',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: 16,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        color: EasySubwayAccessibleColors.contentPrimary,
                      ),
                    ),
                  ),
                  IconButton(
                    key: const Key('trainModalCloseButton'),
                    tooltip: '닫기',
                    style: IconButton.styleFrom(
                      minimumSize: const Size.square(
                        EasySubwayTouchTarget.iconOnly,
                      ),
                      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      padding: EdgeInsets.zero,
                    ),
                    icon: const AppSvgIcon.tabler(
                      'x',
                      size: 22,
                      color: EasySubwayAccessibleColors.contentPrimary,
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
                            style: const TextStyle(
                              fontSize: 13,
                              fontWeight: EasySubwayFontWeight.regular,
                              color:
                                  EasySubwayAccessibleColors.contentSecondary,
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
                                style: const TextStyle(
                                  fontSize: 18,
                                  fontWeight: EasySubwayFontWeight.emphasis,
                                  color:
                                      EasySubwayAccessibleColors.contentPrimary,
                                  letterSpacing: -0.3,
                                ),
                              ),
                              const AppSvgIcon.tabler(
                                'arrow-right',
                                size: 17,
                                color:
                                    EasySubwayAccessibleColors.contentSecondary,
                              ),
                              Text(
                                journey.arrivalStationName,
                                style: const TextStyle(
                                  fontSize: 18,
                                  fontWeight: EasySubwayFontWeight.emphasis,
                                  color:
                                      EasySubwayAccessibleColors.contentPrimary,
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
                                '${journey.trainType.labelKo} ${journey.trainNumber}',
                                style: TextStyle(
                                  fontSize: 20,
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
                                    const AppSvgIcon.tabler(
                                      'clock',
                                      size: 14,
                                      color: EasySubwayAccessibleColors
                                          .contentMuted,
                                    ),
                                    const SizedBox(width: 5),
                                    Flexible(
                                      child: Text(
                                        label,
                                        style: const TextStyle(
                                          fontSize: 13,
                                          fontWeight:
                                              EasySubwayFontWeight.regular,
                                          color: EasySubwayAccessibleColors
                                              .contentSecondary,
                                          fontFeatures: _tabularFigures,
                                        ),
                                      ),
                                    ),
                                  ],
                                ],
                              ),
                            ),
                            _stopRow(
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
                            const Text(
                              '어른 일반실',
                              style: TextStyle(
                                fontSize: 14,
                                fontWeight: EasySubwayFontWeight.regular,
                                color:
                                    EasySubwayAccessibleColors.contentSecondary,
                              ),
                            ),
                            Text(
                              fareLabel,
                              style: TextStyle(
                                fontSize: 17,
                                fontWeight: EasySubwayFontWeight.emphasis,
                                fontFeatures: _tabularFigures,
                                color: highContrast
                                    ? EasySubwayAccessibleColors
                                          .highContrastText
                                    : EasySubwayAccessibleColors.contentPrimary,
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
                const Text(
                  '코레일 공식 예매 페이지로 이동합니다.',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: EasySubwayFontWeight.regular,
                    color: EasySubwayAccessibleColors.contentSecondary,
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
                    label: const Text(
                      '코레일에서 예매',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: 16,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        color: EasySubwayAccessibleColors.onPrimary,
                      ),
                    ),
                    style: FilledButton.styleFrom(
                      backgroundColor: _trainActionColor(
                        highContrast: highContrast,
                      ),
                      foregroundColor: EasySubwayAccessibleColors.onPrimary,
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

  Widget _stopRow({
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
                      style: const TextStyle(
                        fontSize: 16,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        color: EasySubwayAccessibleColors.contentPrimary,
                      ),
                    ),
                    SubwayBadge(
                      label: isOrigin ? '출발역' : '도착역',
                      backgroundColor: isOrigin
                          ? EasySubwayAccessibleColors.surfaceBrandChrome
                          : EasySubwayAccessibleColors.surfaceSubtle,
                      foregroundColor: isOrigin
                          ? (highContrast
                                ? EasySubwayAccessibleColors.highContrastText
                                : EasySubwayAccessibleColors.interactionOnBrand)
                          : (highContrast
                                ? EasySubwayAccessibleColors.highContrastText
                                : EasySubwayAccessibleColors.contentSecondary),
                      borderColor: highContrast
                          ? EasySubwayAccessibleColors.highContrastText
                          : (isOrigin
                                ? EasySubwayAccessibleColors
                                      .interactionSecondaryBorder
                                : EasySubwayAccessibleColors.borderSubtle),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 3,
                      ),
                      fontSize: 12,
                    ),
                  ],
                ),
                Text(
                  timeLabel,
                  style: const TextStyle(
                    fontSize: 17,
                    fontWeight: EasySubwayFontWeight.emphasis,
                    color: EasySubwayAccessibleColors.contentPrimary,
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
