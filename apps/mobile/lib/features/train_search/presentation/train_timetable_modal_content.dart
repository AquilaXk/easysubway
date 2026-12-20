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
  final String durationLabel;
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
                        fontSize: 17,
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
              const SizedBox(height: 8),

              Flexible(
                child: SingleChildScrollView(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Center(
                        child: Column(
                          children: [
                            Text(
                              dateFormatted,
                              style: const TextStyle(
                                fontSize: 13,
                                fontWeight: EasySubwayFontWeight.regular,
                                color:
                                    EasySubwayAccessibleColors.contentSecondary,
                              ),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              '${journey.trainType.labelKo} ${journey.trainNumber}',
                              style: const TextStyle(
                                fontSize: 22,
                                fontWeight: EasySubwayFontWeight.emphasis,
                                color:
                                    EasySubwayAccessibleColors.contentPrimary,
                                letterSpacing: -0.4,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 16),

                      // 출발·도착 시각 요약
                      Container(
                        decoration: ShapeDecoration(
                          color: EasySubwayAccessibleColors.surfaceDefault,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(
                              EasySubwayRadius.control,
                            ),
                            side: BorderSide(
                              color: borderColor,
                              width: highContrast ? 1.5 : 1,
                            ),
                          ),
                        ),
                        child: Column(
                          children: [
                            _stopRow(
                              stationName: journey.departureStationName,
                              roleLabel: '출발역',
                              timeLabel: departureTime,
                              isOrigin: true,
                              themeColor: primaryColor,
                            ),
                            Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 16,
                              ),
                              child: Row(
                                children: [
                                  const SizedBox(
                                    width: 14,
                                    child: Center(
                                      child: SizedBox(
                                        width: 2,
                                        height: 24,
                                        child: ColoredBox(
                                          color: EasySubwayAccessibleColors
                                              .borderSubtle,
                                        ),
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 10),
                                  Text(
                                    '소요 $durationLabel',
                                    style: const TextStyle(
                                      fontSize: 13,
                                      fontWeight: EasySubwayFontWeight.regular,
                                      color: EasySubwayAccessibleColors
                                          .contentSecondary,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            _stopRow(
                              stationName: journey.arrivalStationName,
                              roleLabel: '도착역',
                              timeLabel: arrivalTime,
                              isOrigin: false,
                              themeColor: primaryColor,
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 12),

                      // 어른 일반실 운임
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 16,
                          vertical: 14,
                        ),
                        decoration: ShapeDecoration(
                          color: EasySubwayAccessibleColors.surfaceDefault,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(
                              EasySubwayRadius.control,
                            ),
                            side: BorderSide(
                              color: borderColor,
                              width: highContrast ? 1.5 : 1,
                            ),
                          ),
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
                                fontSize: 16,
                                fontWeight: EasySubwayFontWeight.emphasis,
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
                const SizedBox(height: 14),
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
    required String roleLabel,
    required String timeLabel,
    required bool isOrigin,
    required Color themeColor,
  }) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      child: Row(
        children: [
          SizedBox(
            width: 14,
            height: 20,
            child: Center(
              child: Container(
                width: 8,
                height: 8,
                decoration: ShapeDecoration(
                  shape: const CircleBorder(),
                  color: themeColor,
                ),
              ),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Wrap(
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
                if (isOrigin)
                  const SubwayBadge(
                    label: '출발역',
                    backgroundColor:
                        EasySubwayAccessibleColors.surfaceBrandChrome,
                    foregroundColor:
                        EasySubwayAccessibleColors.interactionOnBrand,
                    borderColor:
                        EasySubwayAccessibleColors.interactionSecondaryBorder,
                    padding: EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                    fontSize: 12,
                  )
                else
                  const SubwayBadge.danger(
                    label: '도착역',
                    padding: EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                    fontSize: 12,
                  ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          Text(
            timeLabel,
            style: const TextStyle(
              fontSize: 16,
              fontWeight: EasySubwayFontWeight.emphasis,
              color: EasySubwayAccessibleColors.contentPrimary,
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
