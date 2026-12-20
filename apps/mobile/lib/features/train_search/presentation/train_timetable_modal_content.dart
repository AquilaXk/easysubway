part of 'train_search_screen.dart';

class _TrainTimetableModalContent extends StatefulWidget {
  const _TrainTimetableModalContent({
    required this.journey,
    required this.date,
    required this.departureTime,
    required this.arrivalTime,
    required this.fare,
    required this.weekday,
    required this.dateFormatted,
    this.onOpenKorailTalk,
  });

  final TrainJourney journey;
  final DateTime date;
  final String departureTime;
  final String arrivalTime;
  final String fare;
  final String weekday;
  final String dateFormatted;
  final ValueChanged<TrainJourney>? onOpenKorailTalk;

  @override
  State<_TrainTimetableModalContent> createState() =>
      _TrainTimetableModalContentState();
}

class _TrainTimetableModalContentState
    extends State<_TrainTimetableModalContent> {
  int _selectedTab = 0; // 0: 기차 시각, 1: 운임요금

  @override
  Widget build(BuildContext context) {
    final journey = widget.journey;
    final highContrast = MediaQuery.highContrastOf(context);
    final primaryColor = _trainModalPrimaryColor(
      journey.trainType,
      highContrast: highContrast,
    );

    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.of(context).size.height * 0.75,
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 12, 20, 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Top Header & Close
              Row(
                children: [
                  const SizedBox(width: EasySubwayTouchTarget.general),
                  const Expanded(
                    child: Text(
                      '기차 시간표 · 운임',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: 16,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        color: EasySubwayAccessibleColors.text,
                      ),
                    ),
                  ),
                  IconButton(
                    tooltip: '닫기',
                    style: IconButton.styleFrom(
                      minimumSize: const Size.square(
                        EasySubwayTouchTarget.general,
                      ),
                      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      padding: EdgeInsets.zero,
                    ),
                    icon: const AppSvgIcon.tabler(
                      'x',
                      size: 22,
                      color: EasySubwayAccessibleColors.secondaryText,
                    ),
                    onPressed: () => Navigator.pop(context),
                  ),
                ],
              ),
              const SizedBox(height: 8),

              // Date & Train Name (Screen 3 1:1)
              Center(
                child: Column(
                  children: [
                    Text(
                      '${widget.dateFormatted} (${widget.weekday})',
                      style: const TextStyle(
                        fontSize: 13,
                        fontWeight: EasySubwayFontWeight.regular,
                        color: EasySubwayAccessibleColors.secondaryText,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      '${journey.trainType.labelKo} ${journey.trainNumber}',
                      style: const TextStyle(
                        fontSize: 22,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        color: EasySubwayAccessibleColors.text,
                        letterSpacing: -0.5,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),

              // Segmented Control: 기차 시각 | 운임요금 (Screen 3 1:1)
              SubwaySegmentedTabs<int>(
                options: const [
                  SubwaySegmentOption<int>(value: 0, label: '기차 시각'),
                  SubwaySegmentOption<int>(value: 1, label: '운임요금'),
                ],
                selectedValue: _selectedTab,
                onChanged: (value) => setState(() => _selectedTab = value),
              ),
              const SizedBox(height: 16),

              // Content Table
              Flexible(
                child: SingleChildScrollView(
                  child: _selectedTab == 0
                      ? _buildTimetableTable(primaryColor)
                      : _buildFareTable(highContrast: highContrast),
                ),
              ),
              if (widget.onOpenKorailTalk != null) ...[
                const SizedBox(height: 16),
                ConstrainedBox(
                  constraints: const BoxConstraints(
                    minWidth: double.infinity,
                    minHeight: 52,
                  ),
                  child: FilledButton.icon(
                    key: const Key('trainModalKorailTalkButton'),
                    onPressed: () => widget.onOpenKorailTalk!(journey),
                    icon: const AppSvgIcon.tabler('external-link', size: 20),
                    label: const Text(
                      '코레일+ 에서 예매',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: 17,
                        fontWeight: EasySubwayFontWeight.emphasis,
                      ),
                    ),
                    style: FilledButton.styleFrom(
                      backgroundColor: primaryColor,
                      foregroundColor: EasySubwayAccessibleColors.surface,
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

  Widget _buildTimetableTable(Color themeColor) {
    final journey = widget.journey;
    return Container(
      decoration: ShapeDecoration(
        color: EasySubwayAccessibleColors.surface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          side: const BorderSide(color: EasySubwayAccessibleColors.line),
        ),
      ),
      child: Column(
        children: [
          // Table header
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
            decoration: const ShapeDecoration(
              color: EasySubwayAccessibleColors.surfaceScaffold,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.vertical(
                  top: Radius.circular(EasySubwayRadius.control),
                ),
              ),
            ),
            child: const Row(
              children: [
                Expanded(
                  flex: 3,
                  child: Text(
                    '정차역',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: EasySubwayFontWeight.regular,
                      color: EasySubwayAccessibleColors.secondaryText,
                    ),
                  ),
                ),
                Expanded(
                  flex: 2,
                  child: Text(
                    '도착',
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: EasySubwayFontWeight.regular,
                      color: EasySubwayAccessibleColors.secondaryText,
                    ),
                  ),
                ),
                Expanded(
                  flex: 2,
                  child: Text(
                    '출발',
                    textAlign: TextAlign.right,
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: EasySubwayFontWeight.regular,
                      color: EasySubwayAccessibleColors.secondaryText,
                    ),
                  ),
                ),
              ],
            ),
          ),
          const Divider(height: 1, color: EasySubwayAccessibleColors.line),

          // Departure Stop
          _stopRow(
            stationName: journey.departureStationName,
            isOrigin: true,
            isDestination: false,
            arrivalTime: '-',
            departureTime: widget.departureTime,
            themeColor: themeColor,
          ),
          const Divider(
            height: 1,
            color: EasySubwayAccessibleColors.surfaceScaffold,
            indent: 16,
            endIndent: 16,
          ),

          // Intermediate Stop (for trips > 40 min)
          Builder(
            builder: (context) {
              final intermediateName = switch (journey.departureStationName) {
                '오송' => '공주',
                '수서' => '평택지제',
                '서울' when journey.arrivalStationName == '대전' => '천안아산',
                '서울' => '대전',
                _ => '천안아산',
              };
              final showIntermediate =
                  journey.durationMinutes > 40 &&
                  journey.departureStationName != intermediateName &&
                  journey.arrivalStationName != intermediateName;

              if (!showIntermediate) return const SizedBox.shrink();
              return Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  _stopRow(
                    stationName: intermediateName,
                    isOrigin: false,
                    isDestination: false,
                    arrivalTime: _formatTime(
                      widget.journey.departureAt.add(
                        Duration(
                          minutes: (widget.journey.durationMinutes * 0.45)
                              .round(),
                        ),
                      ),
                    ),
                    departureTime: _formatTime(
                      widget.journey.departureAt.add(
                        Duration(
                          minutes: (widget.journey.durationMinutes * 0.48)
                              .round(),
                        ),
                      ),
                    ),
                    themeColor: themeColor,
                  ),
                  const Divider(
                    height: 1,
                    color: EasySubwayAccessibleColors.surfaceScaffold,
                    indent: 16,
                    endIndent: 16,
                  ),
                ],
              );
            },
          ),

          // Arrival Stop
          _stopRow(
            stationName: journey.arrivalStationName,
            isOrigin: false,
            isDestination: true,
            arrivalTime: widget.arrivalTime,
            departureTime: '-',
            themeColor: themeColor,
          ),
        ],
      ),
    );
  }

  Widget _stopRow({
    required String stationName,
    required bool isOrigin,
    required bool isDestination,
    required String arrivalTime,
    required String departureTime,
    required Color themeColor,
  }) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      child: Row(
        children: [
          Expanded(
            flex: 3,
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.center,
              children: [
                SizedBox(
                  width: 14,
                  height: 24,
                  child: Stack(
                    alignment: Alignment.center,
                    children: [
                      Positioned(
                        top: isOrigin ? 12 : 0,
                        bottom: isDestination ? 12 : 0,
                        width: 2,
                        child: Container(
                          color: EasySubwayAccessibleColors.line,
                        ),
                      ),
                      Container(
                        width: 8,
                        height: 8,
                        decoration: ShapeDecoration(
                          shape: const CircleBorder(),
                          color: isOrigin || isDestination
                              ? themeColor
                              : EasySubwayAccessibleColors.mutedText,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Wrap(
                    spacing: 6,
                    runSpacing: 4,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(
                        stationName,
                        style: TextStyle(
                          fontSize: 14,
                          fontWeight: isOrigin || isDestination
                              ? EasySubwayFontWeight.emphasis
                              : EasySubwayFontWeight.regular,
                          color: EasySubwayAccessibleColors.text,
                        ),
                      ),
                      if (isOrigin)
                        const SubwayBadge(
                          label: '출발역',
                          backgroundColor:
                              EasySubwayAccessibleColors.surfaceBrandChrome,
                          foregroundColor:
                              EasySubwayAccessibleColors.interactionOnBrand,
                          borderColor: EasySubwayAccessibleColors
                              .interactionSecondaryBorder,
                          padding: EdgeInsets.symmetric(
                            horizontal: 6,
                            vertical: 2,
                          ),
                          fontSize: 12,
                        )
                      else if (isDestination)
                        const SubwayBadge.danger(
                          label: '도착역',
                          padding: EdgeInsets.symmetric(
                            horizontal: 6,
                            vertical: 2,
                          ),
                          fontSize: 12,
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 6),
          Expanded(
            flex: 2,
            child: FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.center,
              child: Text(
                arrivalTime,
                maxLines: 1,
                softWrap: false,
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: isDestination
                      ? EasySubwayFontWeight.emphasis
                      : EasySubwayFontWeight.regular,
                  color: isDestination
                      ? EasySubwayAccessibleColors.text
                      : EasySubwayAccessibleColors.secondaryText,
                ),
              ),
            ),
          ),
          Expanded(
            flex: 2,
            child: FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.centerRight,
              child: Text(
                departureTime,
                maxLines: 1,
                softWrap: false,
                textAlign: TextAlign.right,
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: isOrigin
                      ? EasySubwayFontWeight.emphasis
                      : EasySubwayFontWeight.regular,
                  color: isOrigin
                      ? EasySubwayAccessibleColors.text
                      : EasySubwayAccessibleColors.secondaryText,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildFareTable({bool highContrast = false}) {
    final fare = widget.journey.adultFareWon;
    final specialFare = (fare * 1.4).round();
    final childFare = (fare * 0.5).round();
    final seniorFare = (fare * 0.7).round();

    return Container(
      decoration: ShapeDecoration(
        color: EasySubwayAccessibleColors.surface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          side: const BorderSide(color: EasySubwayAccessibleColors.line),
        ),
      ),
      child: Column(
        children: [
          _fareRow(
            '일반실 (어른)',
            '${_formatWon(fare)}원',
            isBold: true,
            highContrast: highContrast,
          ),
          const Divider(height: 1, color: EasySubwayAccessibleColors.line),
          _fareRow('특실 / 우등실 (어른)', '${_formatWon(specialFare)}원'),
          const Divider(height: 1, color: EasySubwayAccessibleColors.line),
          _fareRow('어린이 (만 6~12세)', '${_formatWon(childFare)}원'),
          const Divider(height: 1, color: EasySubwayAccessibleColors.line),
          _fareRow('경로 (만 65세 이상, 평일)', '${_formatWon(seniorFare)}원'),
        ],
      ),
    );
  }

  Widget _fareRow(
    String title,
    String price, {
    bool isBold = false,
    bool highContrast = false,
  }) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Expanded(
            child: Text(
              title,
              style: TextStyle(
                fontSize: 13,
                fontWeight: isBold
                    ? EasySubwayFontWeight.emphasis
                    : EasySubwayFontWeight.regular,
                color: EasySubwayAccessibleColors.text,
              ),
            ),
          ),
          const SizedBox(width: 8),
          Text(
            price,
            style: TextStyle(
              fontSize: 14,
              fontWeight: EasySubwayFontWeight.regular,
              color: isBold
                  ? (highContrast
                        ? EasySubwayAccessibleColors.highContrastText
                        : EasySubwayAccessibleColors.interactionOnBrand)
                  : EasySubwayAccessibleColors.text,
            ),
          ),
        ],
      ),
    );
  }

  String _formatWon(int value) {
    final digits = value.toString();
    final buffer = StringBuffer();
    for (var index = 0; index < digits.length; index++) {
      if (index > 0 && (digits.length - index) % 3 == 0) buffer.write(',');
      buffer.write(digits[index]);
    }
    return buffer.toString();
  }

  String _formatTime(DateTime value) {
    final korea = value.toUtc().add(const Duration(hours: 9));
    return '${korea.hour.toString().padLeft(2, '0')}:'
        '${korea.minute.toString().padLeft(2, '0')}';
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
