part of 'train_search_screen.dart';

extension _TrainSearchResultSections on _TrainSearchScreenState {
  Widget _resultBody() {
    final l10n = context.l10n;
    if (_loading) {
      return Semantics(
        label: l10n.trainSearchLoading,
        liveRegion: true,
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(32),
            child: CircularProgressIndicator(
              key: const Key('trainSearchLoading'),
              color: EasySubwayPalette.of(context).primary,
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
            color: EasySubwayPalette.of(context).surfaceDefault,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
              side: BorderSide(
                color: EasySubwayPalette.of(context).statusDangerContent,
              ),
            ),
          ),
          child: Column(
            children: [
              AppSvgIcon.tabler(
                'alert-circle',
                color: EasySubwayPalette.of(context).statusDangerContent,
                size: 28,
              ),
              const SizedBox(height: 8),
              Text(
                error,
                textAlign: TextAlign.center,
                style: TextStyle(
                  color: EasySubwayPalette.of(context).contentPrimary,
                  fontWeight: EasySubwayFontWeight.regular,
                ),
              ),
              const SizedBox(height: 12),
              OutlinedButton(
                key: const Key('trainSearchRetryButton'),
                onPressed: _submit,
                style: OutlinedButton.styleFrom(
                  side: BorderSide(
                    color: EasySubwayPalette.of(
                      context,
                    ).interactionSecondaryBorder,
                  ),
                  foregroundColor: EasySubwayPalette.of(
                    context,
                  ).interactionOnBrand,
                  minimumSize: const Size(
                    EasySubwayTouchTarget.iconOnly,
                    EasySubwayTouchTarget.iconOnly,
                  ),
                ),
                child: Text(l10n.commonRetry),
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
          Center(
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 28),
              child: Text(
                l10n.trainSearchEmptyResults,
                key: const Key('trainSearchEmpty'),
                style: TextStyle(
                  fontSize: EasySubwayTypography.bodySmall,
                  color: EasySubwayPalette.of(context).contentSecondary,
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
        _journeySection(
          l10n.trainSearchOutboundSection,
          result.outbound,
          isOutbound: true,
        ),
        if (_resultIsRoundTrip) ...[
          const SizedBox(height: 20),
          _journeySection(
            l10n.trainSearchInboundSection,
            result.inbound,
            isOutbound: false,
          ),
        ],
      ],
    );
  }

  Widget _unavailableTrainTypesNotice(
    List<TrainSearchTrainType> unavailableTrainTypes,
  ) {
    final l10n = context.l10n;
    final labels = unavailableTrainTypes
        .map((type) => type.labelOf(l10n))
        .join(', ');
    return Semantics(
      liveRegion: true,
      child: Container(
        key: const Key('trainSearchUnavailableNotice'),
        width: double.infinity,
        padding: const EdgeInsets.all(14),
        decoration: ShapeDecoration(
          color: EasySubwayPalette.of(context).surfaceDefault,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(EasySubwayRadius.control),
            side: BorderSide(color: EasySubwayPalette.of(context).borderSubtle),
          ),
        ),
        child: Text(
          l10n.trainSearchUnavailableNotice(labels),
          style: TextStyle(
            fontSize: EasySubwayTypography.label,
            color: EasySubwayPalette.of(context).contentPrimary,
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
    final l10n = context.l10n;
    final highContrast = MediaQuery.highContrastOf(context);
    final borderColor = highContrast
        ? EasySubwayPalette.of(context).highContrastText
        : EasySubwayPalette.of(context).borderSubtle;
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
        ? (isOutbound
              ? l10n.trainSearchPrevOutboundDate
              : l10n.trainSearchPrevReturnDate)
        : l10n.trainSearchPrevDate;
    final nextLabel = _resultIsRoundTrip
        ? (isOutbound
              ? l10n.trainSearchNextOutboundDate
              : l10n.trainSearchNextReturnDate)
        : l10n.trainSearchNextDate;
    final dateLabel = _resultIsRoundTrip
        ? (isOutbound
              ? l10n.trainSearchOutboundDate
              : l10n.trainSearchReturnDate)
        : l10n.trainSearchDepartureDate;
    final dateButtonLabel = l10n.trainSearchDateChangeSemantics(
      dateLabel,
      _formatDateWithWeekday(legDate),
    );

    var filteredJourneys = _dedupeJourneys(journeys);
    if (isOutbound && _departureMinHour != null) {
      final baseKstDay = _legBaseKstDay(journeys, legDate);
      filteredJourneys = filteredJourneys
          .where(
            (j) =>
                _effectiveDepartureHour(j.departureAt, baseKstDay) >=
                _departureMinHour!,
          )
          .toList();
    } else {
      final nowUtc = (_result?.observedAt ?? widget.now()).toUtc();
      filteredJourneys = filteredJourneys
          .where((j) => !j.departureAt.toUtc().isBefore(nowUtc))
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
            color: EasySubwayPalette.of(context).surfaceDefault,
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
                                        style: TextStyle(
                                          fontSize: EasySubwayTypography.title,
                                          fontWeight:
                                              EasySubwayFontWeight.emphasis,
                                          color: EasySubwayPalette.of(
                                            context,
                                          ).ink,
                                          letterSpacing: -0.3,
                                          fontFeatures: _tabularFigures,
                                        ),
                                      ),
                                      const SizedBox(width: 6),
                                      AppSvgIcon.tabler(
                                        'calendar',
                                        size: 18,
                                        color: highContrast
                                            ? EasySubwayPalette.of(
                                                context,
                                              ).highContrastText
                                            : EasySubwayPalette.of(
                                                context,
                                              ).inkSecondary,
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
                    color: EasySubwayPalette.of(context).surfaceSubtle,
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
                                colors: EasySubwayPalette.of(context),
                              ),
                            ),
                            Text(
                              fromName,
                              style: TextStyle(
                                fontSize: EasySubwayTypography.body,
                                fontWeight: EasySubwayFontWeight.emphasis,
                                color: EasySubwayPalette.of(
                                  context,
                                ).contentPrimary,
                              ),
                            ),
                            AppSvgIcon.tabler(
                              'arrow-right',
                              size: 14,
                              color: EasySubwayPalette.of(context).contentMuted,
                            ),
                            AppSvgIcon.tabler(
                              'map-pin',
                              size: 14,
                              color: _trainActionColor(
                                highContrast: highContrast,
                                colors: EasySubwayPalette.of(context),
                              ),
                            ),
                            Text(
                              toName,
                              style: TextStyle(
                                fontSize: EasySubwayTypography.body,
                                fontWeight: EasySubwayFontWeight.emphasis,
                                color: EasySubwayPalette.of(
                                  context,
                                ).contentPrimary,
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
                                fontSize: EasySubwayTypography.label,
                                fontWeight: EasySubwayFontWeight.emphasis,
                                color: _trainEmphasisColor(
                                  highContrast: highContrast,
                                  colors: EasySubwayPalette.of(context),
                                ),
                              ),
                            ),
                            const SizedBox(width: 6),
                            Text(
                              l10n.trainSearchTrainCount(
                                filteredJourneys.length,
                              ),
                              style: TextStyle(
                                fontSize: EasySubwayTypography.label,
                                fontWeight: EasySubwayFontWeight.regular,
                                color: EasySubwayPalette.of(
                                  context,
                                ).contentSecondary,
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
                      label: l10n.trainSearchAll,
                      semanticsLabel: _resultIsRoundTrip
                          ? l10n.trainSearchSectionAllSemantics(title)
                          : l10n.trainSearchAll,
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
                        label: type.labelOf(l10n),
                        semanticsLabel: _resultIsRoundTrip
                            ? l10n.trainSearchSectionTypeSemantics(
                                title,
                                type.labelOf(l10n),
                              )
                            : type.labelOf(l10n),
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
            child: Text(
              l10n.trainSearchNoTrainsForFilter,
              style: TextStyle(
                fontSize: EasySubwayTypography.bodySmall,
                color: EasySubwayPalette.of(context).contentSecondary,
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

  List<TrainJourney> _dedupeJourneys(List<TrainJourney> journeys) {
    final unique = <String, TrainJourney>{};
    for (final journey in journeys) {
      final key = [
        journey.departureStationId,
        journey.departureAt.toUtc().millisecondsSinceEpoch,
        journey.arrivalStationId,
        journey.arrivalAt.toUtc().millisecondsSinceEpoch,
      ].join('|');
      final existing = unique[key];
      if (existing == null || _preferDuplicate(journey, existing)) {
        unique[key] = journey;
      }
    }
    return unique.values.toList();
  }

  bool _preferDuplicate(TrainJourney candidate, TrainJourney existing) {
    final byLength = candidate.trainNumber.length.compareTo(
      existing.trainNumber.length,
    );
    if (byLength != 0) return byLength < 0;
    final byNumber = candidate.trainNumber.compareTo(existing.trainNumber);
    if (byNumber != 0) return byNumber < 0;
    return candidate.trainType.apiValue.compareTo(existing.trainType.apiValue) <
        0;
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
}
