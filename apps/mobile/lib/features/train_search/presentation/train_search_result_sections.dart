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
            color: EasySubwayAccessibleColors.surfaceDefault,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
              side: const BorderSide(
                color: EasySubwayAccessibleColors.statusDangerContent,
              ),
            ),
          ),
          child: Column(
            children: [
              const AppSvgIcon.tabler(
                'alert-circle',
                color: EasySubwayAccessibleColors.statusDangerContent,
                size: 28,
              ),
              const SizedBox(height: 8),
              Text(
                error,
                textAlign: TextAlign.center,
                style: const TextStyle(
                  color: EasySubwayAccessibleColors.contentPrimary,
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
              padding: EdgeInsets.symmetric(vertical: 28),
              child: Text(
                '선택한 조건에 운행 열차가 없습니다.',
                key: Key('trainSearchEmpty'),
                style: TextStyle(
                  fontSize: 14,
                  color: EasySubwayAccessibleColors.contentSecondary,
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
          color: EasySubwayAccessibleColors.surfaceDefault,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(EasySubwayRadius.control),
            side: const BorderSide(
              color: EasySubwayAccessibleColors.borderSubtle,
            ),
          ),
        ),
        child: Text(
          '일부 열차종($labels)은 제공기관 응답을 받지 못해 결과에서 제외했습니다.',
          style: const TextStyle(
            fontSize: 13,
            color: EasySubwayAccessibleColors.contentPrimary,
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
    final highContrast = MediaQuery.highContrastOf(context);
    final borderColor = highContrast
        ? EasySubwayAccessibleColors.highContrastText
        : EasySubwayAccessibleColors.borderSubtle;
    final fromName = isOutbound
        ? (_departure?.name ?? '')
        : (_arrival?.name ?? '');
    final toName = isOutbound
        ? (_arrival?.name ?? '')
        : (_departure?.name ?? '');
    final legDate = isOutbound
        ? _departureDate
        : (_returnDate ?? _departureDate);
    final selectedFilter = isOutbound
        ? _outboundFilterType
        : _inboundFilterType;
    final canGoPrev = isOutbound ? _canGoPreviousDay : _canGoPreviousReturnDay;
    final canGoNext = isOutbound ? _canGoNextDay : _canGoNextReturnDay;
    final onPrevDay = isOutbound ? _goToPreviousDay : _goToPreviousReturnDay;
    final onNextDay = isOutbound ? _goToNextDay : _goToNextReturnDay;
    final prevKey = isOutbound
        ? const Key('trainSearchPrevDayButton')
        : const Key('trainSearchReturnPrevDayButton');
    final nextKey = isOutbound
        ? const Key('trainSearchNextDayButton')
        : const Key('trainSearchReturnNextDayButton');
    final dateButtonKey = isOutbound
        ? const Key('trainSearchResultDateButton')
        : const Key('trainSearchReturnResultDateButton');
    final prevLabel = _resultIsRoundTrip
        ? (isOutbound ? '가는 날 이전 날짜' : '오는 날 이전 날짜')
        : '이전 날짜';
    final nextLabel = _resultIsRoundTrip
        ? (isOutbound ? '가는 날 다음 날짜' : '오는 날 다음 날짜')
        : '다음 날짜';
    final dateButtonLabel =
        '${_resultIsRoundTrip ? (isOutbound ? '가는 날' : '오는 날') : '출발일'} '
        '${_formatDateWithWeekday(legDate)}, 날짜 변경';

    var filteredJourneys = journeys;
    if (isOutbound && _departureMinHour != null) {
      final baseKstDay = _legBaseKstDay(journeys, legDate);
      filteredJourneys = filteredJourneys
          .where(
            (j) =>
                _effectiveDepartureHour(j.departureAt, baseKstDay) >=
                _departureMinHour!,
          )
          .toList();
    }
    if (selectedFilter != null) {
      filteredJourneys = filteredJourneys
          .where((j) => j.trainType == selectedFilter)
          .toList();
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // 결과 헤더: 날짜 이동 + 구간·편수 요약 + 열차종 필터
        DecoratedBox(
          decoration: ShapeDecoration(
            color: EasySubwayAccessibleColors.surfaceDefault,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
              side: BorderSide(
                color: borderColor,
                width: highContrast ? 1.5 : 1,
              ),
            ),
          ),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    _dayStepperButton(
                      buttonKey: prevKey,
                      iconName: 'chevron-left',
                      label: prevLabel,
                      enabled: canGoPrev,
                      highContrast: highContrast,
                      borderColor: borderColor,
                      onTap: onPrevDay,
                    ),
                    const SizedBox(width: 6),
                    Flexible(
                      child: Semantics(
                        button: true,
                        enabled: !_loading,
                        label: dateButtonLabel,
                        onTap: _loading
                            ? null
                            : () => _pickDate(
                                returnDate: !isOutbound,
                                resubmitOnSelect: true,
                              ),
                        child: ExcludeSemantics(
                          child: InkWell(
                            key: dateButtonKey,
                            onTap: _loading
                                ? null
                                : () => _pickDate(
                                    returnDate: !isOutbound,
                                    resubmitOnSelect: true,
                                  ),
                            borderRadius: BorderRadius.circular(
                              EasySubwayRadius.control,
                            ),
                            splashColor: Colors.transparent,
                            highlightColor: Colors.transparent,
                            splashFactory: NoSplash.splashFactory,
                            child: ConstrainedBox(
                              constraints: const BoxConstraints(
                                minHeight: EasySubwayTouchTarget.iconOnly,
                              ),
                              child: Padding(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 8,
                                ),
                                child: FittedBox(
                                  fit: BoxFit.scaleDown,
                                  child: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Text(
                                        _formatDateWithWeekday(legDate),
                                        maxLines: 1,
                                        softWrap: false,
                                        style: const TextStyle(
                                          fontSize: 17,
                                          fontWeight:
                                              EasySubwayFontWeight.emphasis,
                                          color: EasySubwayAccessibleColors
                                              .contentPrimary,
                                          letterSpacing: -0.3,
                                          fontFeatures: _tabularFigures,
                                        ),
                                      ),
                                      const SizedBox(width: 6),
                                      AppSvgIcon.tabler(
                                        'calendar',
                                        size: 18,
                                        color: highContrast
                                            ? EasySubwayAccessibleColors
                                                  .highContrastText
                                            : EasySubwayAccessibleColors
                                                  .contentSecondary,
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 6),
                    _dayStepperButton(
                      buttonKey: nextKey,
                      iconName: 'chevron-right',
                      label: nextLabel,
                      enabled: canGoNext,
                      highContrast: highContrast,
                      borderColor: borderColor,
                      onTap: onNextDay,
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                DecoratedBox(
                  decoration: ShapeDecoration(
                    color: EasySubwayAccessibleColors.surfaceSubtle,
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
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 10,
                    ),
                    child: Wrap(
                      alignment: WrapAlignment.spaceBetween,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: 8,
                      runSpacing: 6,
                      children: [
                        Wrap(
                          crossAxisAlignment: WrapCrossAlignment.center,
                          spacing: 5,
                          runSpacing: 2,
                          children: [
                            AppSvgIcon.tabler(
                              'send',
                              size: 14,
                              color: _trainActionColor(
                                highContrast: highContrast,
                              ),
                            ),
                            Text(
                              fromName,
                              style: const TextStyle(
                                fontSize: 15,
                                fontWeight: EasySubwayFontWeight.emphasis,
                                color:
                                    EasySubwayAccessibleColors.contentPrimary,
                              ),
                            ),
                            const AppSvgIcon.tabler(
                              'arrow-right',
                              size: 14,
                              color: EasySubwayAccessibleColors.contentMuted,
                            ),
                            AppSvgIcon.tabler(
                              'map-pin',
                              size: 14,
                              color: _trainActionColor(
                                highContrast: highContrast,
                              ),
                            ),
                            Text(
                              toName,
                              style: const TextStyle(
                                fontSize: 15,
                                fontWeight: EasySubwayFontWeight.emphasis,
                                color:
                                    EasySubwayAccessibleColors.contentPrimary,
                              ),
                            ),
                          ],
                        ),
                        Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              title,
                              style: TextStyle(
                                fontSize: 13,
                                fontWeight: EasySubwayFontWeight.emphasis,
                                color: _trainEmphasisColor(
                                  highContrast: highContrast,
                                ),
                              ),
                            ),
                            const SizedBox(width: 6),
                            Text(
                              '${filteredJourneys.length}편',
                              style: const TextStyle(
                                fontSize: 13,
                                fontWeight: EasySubwayFontWeight.regular,
                                color:
                                    EasySubwayAccessibleColors.contentSecondary,
                                fontFeatures: _tabularFigures,
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 6),
                Wrap(
                  spacing: 6,
                  runSpacing: 0,
                  children: [
                    _trainTypeFilterChip(
                      label: '전체',
                      semanticsLabel: _resultIsRoundTrip ? '$title 전체' : '전체',
                      isSelected: selectedFilter == null,
                      highContrast: highContrast,
                      onTap: () => _updateState(() {
                        if (isOutbound) {
                          _outboundFilterType = null;
                        } else {
                          _inboundFilterType = null;
                        }
                      }),
                    ),
                    for (final type in TrainSearchTrainType.values)
                      _trainTypeFilterChip(
                        label: type.labelKo,
                        semanticsLabel: _resultIsRoundTrip
                            ? '$title ${type.labelKo}'
                            : type.labelKo,
                        isSelected: selectedFilter == type,
                        highContrast: highContrast,
                        onTap: () => _updateState(() {
                          if (isOutbound) {
                            _outboundFilterType = type;
                          } else {
                            _inboundFilterType = type;
                          }
                        }),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 10),
        if (filteredJourneys.isEmpty)
          Container(
            padding: const EdgeInsets.symmetric(vertical: 28),
            alignment: Alignment.center,
            child: const Text(
              '운행 열차가 없습니다.',
              style: TextStyle(
                fontSize: 14,
                color: EasySubwayAccessibleColors.contentSecondary,
                fontWeight: EasySubwayFontWeight.regular,
              ),
            ),
          )
        else
          ..._buildJourneyCards(
            filteredJourneys,
            sectionTitle: title,
            isOutbound: isOutbound,
          ),
      ],
    );
  }

  List<Widget> _buildJourneyCards(
    List<TrainJourney> journeys, {
    required String sectionTitle,
    required bool isOutbound,
  }) {
    final seenTrainNumbers = <String, int>{};
    return [
      for (final journey in journeys)
        () {
          final seenCount = seenTrainNumbers.update(
            journey.trainNumber,
            (value) => value + 1,
            ifAbsent: () => 1,
          );
          final keySuffix = seenCount == 1
              ? journey.trainNumber
              : '${journey.trainNumber}-${journey.trainType.apiValue}-${journey.departureAt.millisecondsSinceEpoch}';
          return _journeyCard(
            journey,
            sectionTitle: sectionTitle,
            isOutbound: isOutbound,
            keySuffix: keySuffix,
          );
        }(),
    ];
  }

  Widget _dayStepperButton({
    required Key buttonKey,
    required String iconName,
    required String label,
    required bool enabled,
    required bool highContrast,
    required Color borderColor,
    required VoidCallback onTap,
  }) {
    final iconColor = enabled
        ? EasySubwayAccessibleColors.contentPrimary
        : (highContrast
              ? EasySubwayAccessibleColors.highContrastSecondary
              : EasySubwayAccessibleColors.contentMuted);
    final circleBgColor = enabled
        ? EasySubwayAccessibleColors.surfaceDefault
        : EasySubwayAccessibleColors.surfaceSubtle;
    final circleBorderColor = enabled
        ? borderColor
        : (highContrast
              ? EasySubwayAccessibleColors.highContrastSecondary
              : EasySubwayAccessibleColors.borderSubtle);

    return Semantics(
      button: true,
      enabled: enabled,
      label: label,
      onTap: enabled ? onTap : null,
      child: ExcludeSemantics(
        child: InkWell(
          key: buttonKey,
          onTap: enabled ? onTap : null,
          customBorder: const CircleBorder(),
          splashColor: Colors.transparent,
          highlightColor: Colors.transparent,
          splashFactory: NoSplash.splashFactory,
          child: SizedBox(
            width: EasySubwayTouchTarget.iconOnly,
            height: EasySubwayTouchTarget.iconOnly,
            child: Center(
              widthFactor: 1,
              heightFactor: 1,
              child: DecoratedBox(
                decoration: ShapeDecoration(
                  color: circleBgColor,
                  shape: CircleBorder(
                    side: BorderSide(
                      color: circleBorderColor,
                      width: highContrast ? 1.5 : 1,
                    ),
                  ),
                ),
                child: Padding(
                  padding: const EdgeInsets.all(7),
                  child: AppSvgIcon.tabler(
                    iconName,
                    size: 18,
                    color: iconColor,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _trainTypeFilterChip({
    required String label,
    required String semanticsLabel,
    required bool isSelected,
    required bool highContrast,
    required VoidCallback onTap,
  }) {
    final selectedFill = _trainEmphasisColor(highContrast: highContrast);
    final unselectedBorder = highContrast
        ? EasySubwayAccessibleColors.highContrastText
        : EasySubwayAccessibleColors.borderSubtle;
    return Semantics(
      button: true,
      selected: isSelected,
      label: semanticsLabel,
      onTap: onTap,
      child: ExcludeSemantics(
        child: InkWell(
          onTap: onTap,
          splashColor: Colors.transparent,
          highlightColor: Colors.transparent,
          splashFactory: NoSplash.splashFactory,
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          child: ConstrainedBox(
            constraints: const BoxConstraints(
              minWidth: EasySubwayTouchTarget.iconOnly,
              minHeight: EasySubwayTouchTarget.iconOnly,
            ),
            child: Center(
              widthFactor: 1,
              heightFactor: 1,
              child: DecoratedBox(
                decoration: ShapeDecoration(
                  color: isSelected
                      ? selectedFill
                      : EasySubwayAccessibleColors.surfaceDefault,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(
                      EasySubwayRadius.control,
                    ),
                    side: BorderSide(
                      color: isSelected ? selectedFill : unselectedBorder,
                      width: highContrast ? 1.5 : 1,
                    ),
                  ),
                ),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 10,
                    vertical: 7,
                  ),
                  child: Text(
                    label,
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: isSelected
                          ? EasySubwayFontWeight.emphasis
                          : EasySubwayFontWeight.regular,
                      color: isSelected
                          ? EasySubwayAccessibleColors.onPrimary
                          : EasySubwayAccessibleColors.contentSecondary,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _trainTypeBadge(TrainJourney journey, {required bool highContrast}) {
    final highSpeed = _isHighSpeedTrain(journey.trainType);
    final bgColor = highSpeed
        ? _trainEmphasisColor(highContrast: highContrast)
        : (highContrast
              ? EasySubwayAccessibleColors.surfaceDefault
              : EasySubwayAccessibleColors.surfaceBrandChrome);
    final fgColor = highSpeed
        ? EasySubwayAccessibleColors.onPrimary
        : (highContrast
              ? EasySubwayAccessibleColors.highContrastText
              : EasySubwayAccessibleColors.interactionOnBrand);
    final borderSide = highSpeed
        ? BorderSide.none
        : BorderSide(
            color: highContrast
                ? EasySubwayAccessibleColors.highContrastText
                : EasySubwayAccessibleColors.interactionSecondaryBorder,
            width: highContrast ? 1.5 : 1,
          );

    return DecoratedBox(
      decoration: ShapeDecoration(
        color: bgColor,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          side: borderSide,
        ),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            AppSvgIcon.tabler('train', size: 14, color: fgColor),
            const SizedBox(width: 4),
            Flexible(
              child: Text(
                journey.trainType.labelKo,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  color: fgColor,
                  fontSize: 13,
                  fontWeight: EasySubwayFontWeight.emphasis,
                  height: 1.2,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _journeyCard(
    TrainJourney journey, {
    required String sectionTitle,
    required bool isOutbound,
    required String keySuffix,
  }) {
    final highContrast = MediaQuery.highContrastOf(context);
    final borderColor = highContrast
        ? EasySubwayAccessibleColors.highContrastText
        : EasySubwayAccessibleColors.borderSubtle;
    final fare = _formatFare(journey.adultFareWon);
    final fareSemantics = journey.adultFareWon > 0
        ? '성인 1인 $fare'
        : '운임 코레일 확인';
    final departureTime = _formatTime(journey.departureAt);
    final arrivalTime = _formatArrivalTime(journey);
    final durationLabel = TrainDurationFormatter.formatLabel(
      journey.durationMinutes,
    );
    final durationSemantics = TrainDurationFormatter.formatSemantics(
      journey.durationMinutes,
    );
    final legPrefix = isOutbound ? 'outbound' : 'inbound';
    final semanticsLabel = [
      '${journey.departureStationName} 출발',
      '${journey.arrivalStationName} 도착',
      '${journey.trainType.labelKo} ${journey.trainNumber}',
      '$departureTime 출발',
      '$arrivalTime 도착',
      ?durationSemantics,
      fareSemantics,
    ].join(', ');
    final isScaledUp = MediaQuery.textScalerOf(context).scale(16) > 22;

    const focalRouteStyle = TextStyle(
      color: EasySubwayAccessibleColors.contentPrimary,
      fontSize: 19,
      fontWeight: EasySubwayFontWeight.emphasis,
      letterSpacing: -0.4,
      fontFeatures: _tabularFigures,
      height: 1.25,
    );

    final bookingFgColor = highContrast
        ? EasySubwayAccessibleColors.highContrastText
        : EasySubwayAccessibleColors.interactionOnBrand;
    final bookingBgColor = highContrast
        ? EasySubwayAccessibleColors.surfaceDefault
        : EasySubwayAccessibleColors.surfaceBrandChrome;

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
                              style: const TextStyle(
                                color:
                                    EasySubwayAccessibleColors.contentSecondary,
                                fontSize: 14,
                                fontWeight: EasySubwayFontWeight.emphasis,
                                fontFeatures: _tabularFigures,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                      const Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            '상세',
                            style: TextStyle(
                              color: EasySubwayAccessibleColors.contentMuted,
                              fontSize: 12,
                              fontWeight: EasySubwayFontWeight.regular,
                            ),
                          ),
                          SizedBox(width: 2),
                          AppSvgIcon.tabler(
                            'chevron-right',
                            size: 14,
                            color: EasySubwayAccessibleColors.contentMuted,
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
                      const AppSvgIcon.tabler(
                        'arrow-right',
                        size: 18,
                        color: EasySubwayAccessibleColors.contentSecondary,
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
                        const AppSvgIcon.tabler(
                          'clock',
                          size: 14,
                          color: EasySubwayAccessibleColors.contentMuted,
                        ),
                        const SizedBox(width: 5),
                        Flexible(
                          child: Text(
                            durationLabel,
                            style: const TextStyle(
                              color:
                                  EasySubwayAccessibleColors.contentSecondary,
                              fontSize: 13,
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
      label:
          '$bookingPrefix${journey.trainType.labelKo} ${journey.trainNumber}, '
          '어른 일반실 $fare, 열차 상세 보기',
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
                    const Text(
                      '어른 일반실',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        color: EasySubwayAccessibleColors.contentSecondary,
                        fontSize: 12,
                        fontWeight: EasySubwayFontWeight.regular,
                        height: 1.2,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      fare,
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                        color: EasySubwayAccessibleColors.contentPrimary,
                        fontSize: 16,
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
      label:
          '$bookingPrefix${journey.trainType.labelKo} ${journey.trainNumber}, '
          '$departureTime 출발, 코레일 예매 페이지 열기',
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
                    const Text(
                      '공식 예매',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        color: EasySubwayAccessibleColors.contentSecondary,
                        fontSize: 12,
                        fontWeight: EasySubwayFontWeight.regular,
                        height: 1.2,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          '예매하기',
                          style: TextStyle(
                            fontSize: 16,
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
          color: EasySubwayAccessibleColors.surfaceDefault,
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
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('코레일 예매 페이지를 열 수 없습니다.')));
    }
    return ok;
  }

  void _showTrainTimetableModal(BuildContext context, TrainJourney journey) {
    final actualDepartureDate = _dateOnly(_koreaTime(journey.departureAt));
    unawaited(
      showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        backgroundColor: EasySubwayAccessibleColors.surfaceDefault,
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(
            top: Radius.circular(EasySubwayRadius.control),
          ),
        ),
        builder: (modalContext) => _TrainTimetableModalContent(
          journey: journey,
          departureTime: _formatTime(journey.departureAt),
          arrivalTime: _formatArrivalTime(journey),
          durationLabel: TrainDurationFormatter.formatLabel(
            journey.durationMinutes,
          ),
          fareLabel: journey.adultFareWon > 0
              ? '${_formatNumber(journey.adultFareWon)}원'
              : '코레일에서 확인',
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
