part of 'train_search_screen.dart';

extension _TrainSearchResultSections on _TrainSearchScreenState {
  Widget _resultBody() {
    if (_loading) {
      return Semantics(
        label: '기차 검색 중',
        liveRegion: true,
        child: const Center(
          child: Padding(
            padding: EdgeInsets.all(32),
            child: CircularProgressIndicator(
              key: Key('trainSearchLoading'),
              color: EasySubwayAccessibleColors.primary,
            ),
          ),
        ),
      );
    }
    if (_error case final String error) {
      return Semantics(
        liveRegion: true,
        child: Container(
          key: const Key('trainSearchError'),
          padding: const EdgeInsets.all(20),
          decoration: ShapeDecoration(
            color: EasySubwayAccessibleColors.surface,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
              side: const BorderSide(color: EasySubwayAccessibleColors.red),
            ),
          ),
          child: Column(
            children: [
              const AppSvgIcon.tabler(
                'alert-circle',
                color: EasySubwayAccessibleColors.red,
                size: 28,
              ),
              const SizedBox(height: 8),
              Text(
                error,
                textAlign: TextAlign.center,
                style: const TextStyle(
                  color: EasySubwayAccessibleColors.text,
                  fontWeight: EasySubwayFontWeight.regular,
                ),
              ),
              const SizedBox(height: 12),
              OutlinedButton(
                key: const Key('trainSearchRetryButton'),
                onPressed: _submit,
                style: OutlinedButton.styleFrom(
                  side: const BorderSide(
                    color:
                        EasySubwayAccessibleColors.interactionSecondaryBorder,
                  ),
                  foregroundColor:
                      EasySubwayAccessibleColors.interactionOnBrand,
                  minimumSize: const Size(
                    EasySubwayTouchTarget.iconOnly,
                    EasySubwayTouchTarget.iconOnly,
                  ),
                ),
                child: const Text('다시 시도'),
              ),
            ],
          ),
        ),
      );
    }
    final result = _result;
    if (result == null) {
      return const SizedBox(key: Key('trainSearchInitial'));
    }
    final unavailableNotice = result.unavailableTrainTypes.isEmpty
        ? null
        : _unavailableTrainTypesNotice(result.unavailableTrainTypes);
    if (result.outbound.isEmpty && result.inbound.isEmpty) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (unavailableNotice != null) ...[
            unavailableNotice,
            const SizedBox(height: 12),
          ],
          const Center(
            child: Padding(
              padding: EdgeInsets.symmetric(vertical: 24),
              child: Text(
                '선택한 조건에 운행 열차가 없습니다.',
                key: Key('trainSearchEmpty'),
                style: TextStyle(
                  color: EasySubwayAccessibleColors.secondaryText,
                  fontWeight: EasySubwayFontWeight.regular,
                ),
              ),
            ),
          ),
        ],
      );
    }
    return Column(
      key: const Key('trainSearchResults'),
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (unavailableNotice != null) ...[
          unavailableNotice,
          const SizedBox(height: 12),
        ],
        _journeySection('가는 열차', result.outbound, isOutbound: true),
        if (_resultIsRoundTrip) ...[
          const SizedBox(height: 20),
          _journeySection('오는 열차', result.inbound, isOutbound: false),
        ],
      ],
    );
  }

  Widget _unavailableTrainTypesNotice(
    List<TrainSearchTrainType> unavailableTrainTypes,
  ) {
    final labels = unavailableTrainTypes.map((type) => type.labelKo).join(', ');
    return Semantics(
      liveRegion: true,
      child: Container(
        key: const Key('trainSearchUnavailableNotice'),
        width: double.infinity,
        padding: const EdgeInsets.all(14),
        decoration: ShapeDecoration(
          color: EasySubwayAccessibleColors.surface,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(EasySubwayRadius.control),
            side: const BorderSide(color: EasySubwayAccessibleColors.line),
          ),
        ),
        child: Text(
          '일부 열차종($labels)은 제공기관 응답을 받지 못해 결과에서 제외했습니다.',
          style: const TextStyle(
            fontSize: 14,
            color: EasySubwayAccessibleColors.text,
            fontWeight: EasySubwayFontWeight.regular,
          ),
        ),
      ),
    );
  }

  Widget _journeySection(
    String title,
    List<TrainJourney> journeys, {
    required bool isOutbound,
  }) {
    final departureName = _departure?.name ?? '';
    final arrivalName = _arrival?.name ?? '';

    final filteredJourneys = _resultsFilterType == null
        ? journeys
        : journeys.where((j) => j.trainType == _resultsFilterType).toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // Screen 2 Header: Origin → Destination & Date navigator
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          decoration: ShapeDecoration(
            color: EasySubwayAccessibleColors.surface,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
              side: const BorderSide(color: EasySubwayAccessibleColors.line),
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Expanded(
                    child: Text(
                      '$departureName → $arrivalName',
                      style: const TextStyle(
                        fontSize: 17,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        color: EasySubwayAccessibleColors.text,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Text(
                    title,
                    style: const TextStyle(
                      fontSize: 12,
                      fontWeight: EasySubwayFontWeight.regular,
                      color: EasySubwayAccessibleColors.interactionOnBrand,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Semantics(
                    button: true,
                    enabled: _canGoPreviousDay,
                    label: '이전 날짜',
                    child: ExcludeSemantics(
                      child: InkWell(
                        key: const Key('trainSearchPrevDayButton'),
                        onTap: _canGoPreviousDay ? _goToPreviousDay : null,
                        borderRadius: BorderRadius.circular(
                          EasySubwayRadius.control,
                        ),
                        child: SizedBox(
                          width: EasySubwayTouchTarget.iconOnly,
                          height: EasySubwayTouchTarget.iconOnly,
                          child: Center(
                            child: AppSvgIcon.tabler(
                              'chevron-left',
                              size: 20,
                              color: _canGoPreviousDay
                                  ? EasySubwayAccessibleColors.secondaryText
                                  : EasySubwayAccessibleColors.line,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 4),
                  Flexible(
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(
                        _formatDate(_departureDate),
                        maxLines: 1,
                        softWrap: false,
                        style: const TextStyle(
                          fontSize: 15,
                          fontWeight: EasySubwayFontWeight.regular,
                          color: EasySubwayAccessibleColors.secondaryText,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 4),
                  Semantics(
                    button: true,
                    label: '다음 날짜',
                    child: ExcludeSemantics(
                      child: InkWell(
                        key: const Key('trainSearchNextDayButton'),
                        onTap: _goToNextDay,
                        borderRadius: BorderRadius.circular(
                          EasySubwayRadius.control,
                        ),
                        child: const SizedBox(
                          width: EasySubwayTouchTarget.iconOnly,
                          height: EasySubwayTouchTarget.iconOnly,
                          child: Center(
                            child: AppSvgIcon.tabler(
                              'chevron-right',
                              size: 20,
                              color: EasySubwayAccessibleColors.secondaryText,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),

              // Train Type Filter Tabs (Screen 2 1:1)
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  children: [
                    _trainTypeFilterChip(
                      label: '전체',
                      isSelected: _resultsFilterType == null,
                      onTap: () =>
                          _updateState(() => _resultsFilterType = null),
                    ),
                    for (final type in TrainSearchTrainType.values) ...[
                      const SizedBox(width: 6),
                      _trainTypeFilterChip(
                        label: type.labelKo,
                        isSelected: _resultsFilterType == type,
                        onTap: () =>
                            _updateState(() => _resultsFilterType = type),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 10),
        if (filteredJourneys.isEmpty)
          Container(
            padding: const EdgeInsets.symmetric(vertical: 24),
            alignment: Alignment.center,
            child: const Text(
              '운행 열차가 없습니다.',
              style: TextStyle(
                color: EasySubwayAccessibleColors.secondaryText,
                fontWeight: EasySubwayFontWeight.regular,
              ),
            ),
          )
        else
          for (final journey in filteredJourneys)
            _journeyCard(journey, isOutbound: isOutbound),
      ],
    );
  }

  Widget _trainTypeFilterChip({
    required String label,
    required bool isSelected,
    required VoidCallback onTap,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(EasySubwayRadius.control),
      child: ConstrainedBox(
        constraints: const BoxConstraints(
          minWidth: EasySubwayTouchTarget.iconOnly,
          minHeight: EasySubwayTouchTarget.iconOnly,
        ),
        child: Container(
          alignment: Alignment.center,
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
          decoration: ShapeDecoration(
            color: isSelected
                ? EasySubwayAccessibleColors.interactionOnBrand
                : EasySubwayAccessibleColors.surfaceScaffold,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
              side: BorderSide(
                color: isSelected
                    ? EasySubwayAccessibleColors.interactionOnBrand
                    : EasySubwayAccessibleColors.line,
              ),
            ),
          ),
          child: Text(
            label,
            style: TextStyle(
              fontSize: 13,
              fontWeight: isSelected
                  ? EasySubwayFontWeight.emphasis
                  : EasySubwayFontWeight.regular,
              color: isSelected
                  ? EasySubwayAccessibleColors.surface
                  : EasySubwayAccessibleColors.secondaryText,
            ),
          ),
        ),
      ),
    );
  }

  Widget _journeyCard(TrainJourney journey, {required bool isOutbound}) {
    final fare = '${_formatNumber(journey.adultFareWon)}원';
    final departureTime = _formatTime(journey.departureAt);
    final arrivalTime = _formatArrivalTime(journey);
    final semanticsLabel =
        '${journey.departureStationName} 출발, '
        '${journey.arrivalStationName} 도착, '
        '${journey.trainType.labelKo} ${journey.trainNumber}, '
        '$departureTime 출발, $arrivalTime 도착, '
        '${journey.durationMinutes}분 소요, 성인 1인 $fare';

    // Train badge color matching Screen 2 (SRT burgundy, KTX blue)
    final badgeColor = _trainOperatorBadgeColor(journey.trainType);
    final isScaledUp = MediaQuery.textScalerOf(context).scale(16) > 22;

    final trainSummaryColumn = Semantics(
      button: true,
      container: true,
      label: semanticsLabel,
      onTap: () => _showTrainTimetableModal(context, journey),
      child: ExcludeSemantics(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // Top train badge (interactive -> opens Screen 3)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
              decoration: ShapeDecoration(
                color: badgeColor,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(EasySubwayRadius.control),
                ),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Flexible(
                    child: Text(
                      '${journey.trainType.labelKo} ${journey.trainNumber}',
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: EasySubwayAccessibleColors.surface,
                        fontSize: 13,
                        fontWeight: EasySubwayFontWeight.regular,
                      ),
                    ),
                  ),
                  const SizedBox(width: 2),
                  const AppSvgIcon.tabler(
                    'chevron-right',
                    size: 14,
                    color: EasySubwayAccessibleColors.surface,
                  ),
                ],
              ),
            ),
            const SizedBox(height: 10),
            if (isScaledUp)
              Wrap(
                spacing: 4,
                runSpacing: 2,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(
                    '$departureTime → $arrivalTime',
                    style: const TextStyle(
                      color: EasySubwayAccessibleColors.text,
                      fontSize: 18,
                      fontWeight: EasySubwayFontWeight.emphasis,
                      letterSpacing: -0.5,
                    ),
                  ),
                  Text(
                    '· ${journey.durationMinutes}분',
                    style: const TextStyle(
                      color: EasySubwayAccessibleColors.text,
                      fontSize: 18,
                      fontWeight: EasySubwayFontWeight.emphasis,
                      letterSpacing: -0.5,
                    ),
                  ),
                ],
              )
            else
              Text(
                '$departureTime → $arrivalTime · ${journey.durationMinutes}분',
                style: const TextStyle(
                  color: EasySubwayAccessibleColors.text,
                  fontSize: 18,
                  fontWeight: EasySubwayFontWeight.emphasis,
                  letterSpacing: -0.5,
                ),
              ),
            const SizedBox(height: 6),
            // Seat Status & Fare
            Wrap(
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 8,
              runSpacing: 4,
              children: [
                const SubwayBadge.good(
                  label: '일반 예매가능',
                  padding: EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                ),
                Text(
                  fare,
                  style: const TextStyle(
                    color: EasySubwayAccessibleColors.text,
                    fontSize: 15,
                    fontWeight: EasySubwayFontWeight.regular,
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );

    final korailAction = Semantics(
      button: true,
      container: true,
      label: '${journey.trainType.labelKo} ${journey.trainNumber}, 코레일+ 열기',
      onTap: () => _openKorailTalk(journey),
      child: ExcludeSemantics(
        child: InkWell(
          key: Key('trainSearchKorailTalkButton-${journey.trainNumber}'),
          onTap: () => _openKorailTalk(journey),
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          child: ConstrainedBox(
            constraints: const BoxConstraints(
              minWidth: EasySubwayTouchTarget.iconOnly,
              minHeight: EasySubwayTouchTarget.iconOnly,
            ),
            child: Container(
              alignment: Alignment.center,
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: ShapeDecoration(
                color: EasySubwayAccessibleColors.surfaceBrandChrome,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(EasySubwayRadius.control),
                  side: const BorderSide(
                    color:
                        EasySubwayAccessibleColors.interactionSecondaryBorder,
                  ),
                ),
              ),
              child: const Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  AppSvgIcon.tabler(
                    'external-link',
                    size: 14,
                    color: EasySubwayAccessibleColors.interactionOnBrand,
                  ),
                  SizedBox(width: 4),
                  Text(
                    '코레일+',
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: EasySubwayFontWeight.emphasis,
                      color: EasySubwayAccessibleColors.interactionOnBrand,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );

    return Container(
      key: Key(
        'trainSearchJourneyCard-${isOutbound ? 'outbound' : 'inbound'}-${journey.trainNumber}',
      ),
      margin: const EdgeInsets.only(bottom: 10),
      decoration: ShapeDecoration(
        color: EasySubwayAccessibleColors.surface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          side: const BorderSide(color: EasySubwayAccessibleColors.line),
        ),
      ),
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          excludeFromSemantics: true,
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          onTap: () => _showTrainTimetableModal(context, journey),
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: isScaledUp
                ? Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      trainSummaryColumn,
                      const SizedBox(height: 10),
                      korailAction,
                    ],
                  )
                : Row(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      Expanded(child: trainSummaryColumn),
                      const SizedBox(width: 8),
                      korailAction,
                    ],
                  ),
          ),
        ),
      ),
    );
  }

  Future<bool> _openKorailTalk(TrainJourney journey) async {
    final isSrt = journey.trainType == TrainSearchTrainType.srt;
    final appSchemes = isSrt
        ? [Uri.parse('srt://'), Uri.parse('korailtalk://')]
        : [Uri.parse('korailtalk://'), Uri.parse('korail://')];
    final webUrl = Uri.parse(
      isSrt ? 'https://etk.srail.kr' : 'https://m.korail.com',
    );

    final launcher = widget.onLaunchUrl ?? defaultTrainLaunchUrl;

    for (final scheme in appSchemes) {
      if (await launcher(scheme)) {
        return true;
      }
    }
    final ok = await launcher(webUrl);
    if (!ok && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('코레일+ 또는 예매 페이지를 열 수 없습니다.')),
      );
    }
    return ok;
  }

  void _showTrainTimetableModal(BuildContext context, TrainJourney journey) {
    unawaited(
      showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        backgroundColor: EasySubwayAccessibleColors.surface,
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(
            top: Radius.circular(EasySubwayRadius.control),
          ),
        ),
        builder: (modalContext) => _TrainTimetableModalContent(
          journey: journey,
          date: _departureDate,
          departureTime: _formatTime(journey.departureAt),
          arrivalTime: _formatArrivalTime(journey),
          fare: '${_formatNumber(journey.adultFareWon)}원',
          weekday: _weekdayKo(_departureDate),
          dateFormatted: _formatDate(_departureDate),
          onOpenKorailTalk: _openKorailTalk,
        ),
      ),
    );
  }
}
