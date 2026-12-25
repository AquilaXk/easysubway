part of 'journey_search_screen.dart';

extension _JourneySearchControls on _JourneySearchScreenState {
  JourneySearchCommand? _searchCommand() {
    final origin = _draft.origin;
    final destination = _draft.destination;
    final waypoint = _draft.waypoint;
    if (origin == null ||
        destination == null ||
        origin.id == destination.id ||
        (waypoint != null &&
            (waypoint.id == origin.id || waypoint.id == destination.id))) {
      return null;
    }
    final preset = _activePreset;
    final (profile, constraint) = switch (preset) {
      MobilityPreset.standard => (
        MobilityProfile.standard,
        ConstraintMode.none,
      ),
      MobilityPreset.slow => (MobilityProfile.slow, ConstraintMode.none),
      MobilityPreset.noStairs => (
        MobilityProfile.noStairs,
        ConstraintMode.requireStepFree,
      ),
      MobilityPreset.stepFree => (
        MobilityProfile.stepFree,
        ConstraintMode.requireStepFree,
      ),
    };
    // 프로토콜 제약: JourneyProfileResourcePolicy.maxTemporalWindowSeconds(3600s)
    // 이내로 ARRIVE_BY 탐색 창을 맞춘다.
    const arriveByMaxWindow = Duration(hours: 1);
    final (
      JourneyDeparture departure,
      JourneyTemporalQuery? temporalQuery,
    ) = switch (_departure) {
      JourneyDepartNow() => (const JourneyDepartureNow(), null),
      JourneyDepartAt(:final requestedAt) => (
        JourneyDepartureScheduled(requestedAt),
        null,
      ),
      JourneyArriveBy(:final arrivalDeadline) => () {
        final deadlineUtc = arrivalDeadline.toUtc();
        final windowStart = deadlineUtc.subtract(arriveByMaxWindow);
        final nowUtc = _now().toUtc();
        final earliestReadyAt =
            nowUtc.isAfter(windowStart) && nowUtc.isBefore(deadlineUtc)
            ? nowUtc
            : windowStart;
        return (
          JourneyDepartureScheduled(deadlineUtc),
          JourneyArriveByQuery(
            earliestReadyAt: earliestReadyAt,
            arrivalDeadline: deadlineUtc,
          ),
        );
      }(),
      final JourneyLastTrain lastTrain => (
        JourneyDepartureScheduled(lastTrain.serviceDay),
        JourneyLastConnectionQuery(serviceDate: lastTrain.serviceDate),
      ),
    };
    return JourneySearchCommand(
      originStationId: origin.id,
      destinationStationId: destination.id,
      viaStationId: waypoint?.id,
      departure: departure,
      timePolicy: TimePolicy.timetableRequired,
      walkingPace: _walkingPace,
      mobilityProfile: profile,
      constraintMode: constraint,
      maxTransfers: 3,
      alternativeCount: 3,
      profileTemporalQuery: temporalQuery,
      excludeLines: journeyWireExcludeLines(_excludedLineIds),
      excludeExpress: _excludeExpress,
      farePreference: _farePreference,
    );
  }

  Future<void> _selectJourney(Journey journey) async {
    if (_isAlarmTransitioning || !_controller.revalidateFreshness()) return;
    final alarmController = widget.getOffAlarmController;
    final response = _controller.state.response;
    if (alarmController != null && response != null) {
      final target = JourneySelectedSnapshot.fromResponse(response, journey);
      final active = alarmController.state.activeJourneyIdentity;
      if (alarmController.state.enabled &&
          active != journeyAlarmIdentityForSnapshot(target)) {
        if (!await _disableAlarmBeforeTransition(alarmController)) return;
      }
    }
    _controller.selectJourney(journey.journeyId);
    if (mounted && _alarmTransitionError != null) {
      _updateState(() => _alarmTransitionError = null);
    }
  }

  Future<void> _search() async {
    await _runSearch(_searchCommand());
  }

  /// 계단 없는 경로만 요청했다가 그런 경로가 없을 때(422
  /// ACCESSIBILITY_CONSTRAINT_UNSATISFIED) 사용자가 고르는 다음 행동이다.
  /// 같은 조건으로 계단 제약만 풀어(NONE) 계단 여부를 표시한 일반 경로를 받는다.
  /// 계약상 NO_STAIRS는 NONE과 함께 보낼 수 없으므로, 두 프로필 모두 계단 없는
  /// 경로를 우선 고르는 STEP_FREE로 보낸다(backend #471 결과 구성 규칙).
  Future<void> _showStandardRoutes() async {
    final command = _searchCommand();
    await _runSearch(
      command == null
          ? null
          : JourneySearchCommand(
              originStationId: command.originStationId,
              destinationStationId: command.destinationStationId,
              viaStationId: command.viaStationId,
              departure: command.departure,
              timePolicy: command.timePolicy,
              walkingPace: command.walkingPace,
              mobilityProfile: MobilityProfile.stepFree,
              constraintMode: ConstraintMode.none,
              maxTransfers: command.maxTransfers,
              alternativeCount: command.alternativeCount,
              profileTemporalQuery: command.profileTemporalQuery,
              excludeLines: command.excludeLines,
              excludeExpress: command.excludeExpress,
              farePreference: command.farePreference,
            ),
    );
  }

  Future<bool> _runSearch(JourneySearchCommand? command) async {
    if (command == null || _isAlarmTransitioning) return false;
    final alarmController = widget.getOffAlarmController;
    if (alarmController != null &&
        alarmController.state.enabled &&
        !await _disableAlarmBeforeTransition(alarmController)) {
      return false;
    }
    await _controller.search(command);
    return true;
  }

  Future<bool> _prepareForTemporalChange() async {
    final alarmController = widget.getOffAlarmController;
    return alarmController == null ||
        !alarmController.state.enabled ||
        await _disableAlarmBeforeTransition(alarmController);
  }

  DateTime _now() => (widget.journeyNow ?? DateTime.now)();

  /// 출발 기준을 바꾼다. 결과가 떠 있으면 상용 지하철 서비스처럼 바로 다시
  /// 찾고, 아니면 이전 결과를 지운다.
  Future<void> _applyDeparture(
    JourneyDepartureChoice choice, {
    bool search = false,
  }) async {
    if (_isAlarmTransitioning) return;
    if (!await _prepareForTemporalChange() || !mounted) return;
    final wasSuccess = _controller.state.status == JourneySearchStatus.success;
    _updateState(() => _departure = choice);
    if (search || wasSuccess) {
      await _search();
    } else {
      _controller.reset();
    }
  }

  Future<void> _openDepartureSheet() async {
    final choice = await showJourneyDepartureSheet(
      context,
      initial: _departure,
      now: _now(),
    );
    if (choice == null || !mounted) return;
    await _applyDeparture(choice);
  }

  /// `다음열차`: 고른 경로 첫 열차 출발 1분 뒤로 다시 찾는다.
  Future<void> _nextTrain(JourneySelectedSnapshot snapshot) {
    final firstBoarding = JourneyResultViewModel.fromJourney(
      snapshot.journey,
      stationName: _stationName,
      l10n: context.l10n,
    ).firstBoardingTime;
    return _applyDeparture(
      JourneyDepartAt(firstBoarding.add(const Duration(minutes: 1))),
      search: true,
    );
  }

  /// 탭 줄의 `막차`: 지금 운행일의 막차를 찾는다.
  Future<void> _lastTrainNow() => _applyDeparture(
    JourneyLastTrain(journeyCurrentServiceDay(_now())),
    search: true,
  );

  /// `오늘 00:36 출발 ▾ | 다음열차` 줄.
  Widget _departureBar({
    required bool enabled,
    required JourneySelectedSnapshot? snapshot,
    bool compact = false,
  }) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final canNext =
        enabled &&
        _departure is! JourneyLastTrain &&
        _departure is! JourneyArriveBy;
    final label = journeyDepartureBarLabel(_departure, _now(), l10n: l10n);
    final buttonStyle = compact
        ? _compactBarButtonStyle(colors)
        : _barButtonStyle(colors);
    final labelFontSize = compact ? 14.0 : 16.0;
    final isScaledUp =
        MediaQuery.textScalerOf(context).scale(labelFontSize) > 22;
    final departureWord = l10n.journeyDepartureWord;
    final arrivalWord = l10n.journeyArrivalWord;
    final String suffixText;
    if (label.endsWith(departureWord)) {
      suffixText = departureWord;
    } else if (label.endsWith(arrivalWord)) {
      suffixText = arrivalWord;
    } else {
      suffixText = '';
    }
    final accentText = suffixText.isNotEmpty
        ? label.substring(0, label.length - suffixText.length)
        : label;
    final timeButton = Semantics(
      button: true,
      label: l10n.journeyDepartureTimeSemantics(label),
      excludeSemantics: true,
      onTap: enabled ? _openDepartureSheet : null,
      child: TextButton(
        key: const Key('journey-departure-bar-time'),
        onPressed: enabled ? _openDepartureSheet : null,
        style: buttonStyle,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Flexible(
              child: Text.rich(
                TextSpan(
                  children: [
                    TextSpan(
                      text: accentText,
                      style: TextStyle(
                        fontSize: labelFontSize,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        color: EasySubwayPalette.of(context).primary,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                    if (suffixText.isNotEmpty)
                      TextSpan(
                        text: suffixText,
                        style: TextStyle(
                          fontSize: labelFontSize,
                          fontWeight: EasySubwayFontWeight.emphasis,
                          color: EasySubwayPalette.of(context).text,
                        ),
                      ),
                  ],
                ),
                textAlign: TextAlign.center,
              ),
            ),
            const SizedBox(width: 2),
            AppSvgIcon.tabler(
              'chevron-down',
              size: 14,
              color: EasySubwayPalette.of(context).text,
            ),
          ],
        ),
      ),
    );
    final nextButton = TextButton(
      key: const Key('journey-departure-bar-next'),
      onPressed: switch (snapshot) {
        final selected? when canNext => () => unawaited(_nextTrain(selected)),
        _ => null,
      },
      style: buttonStyle,
      child: Text(
        l10n.journeyNextTrain,
        textAlign: TextAlign.center,
        style: TextStyle(fontSize: labelFontSize),
      ),
    );
    return DecoratedBox(
      decoration: ShapeDecoration(
        color: EasySubwayPalette.of(context).surface,
        shape: RoundedRectangleBorder(
          side: BorderSide(color: EasySubwayPalette.of(context).line),
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
        ),
      ),
      child: isScaledUp
          ? Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                timeButton,
                Divider(
                  height: 1,
                  thickness: 1,
                  color: EasySubwayPalette.of(context).line,
                ),
                nextButton,
              ],
            )
          : IntrinsicHeight(
              child: Row(
                children: [
                  Expanded(flex: 3, child: timeButton),
                  VerticalDivider(
                    width: 1,
                    color: EasySubwayPalette.of(context).line,
                  ),
                  Expanded(flex: 2, child: nextButton),
                ],
              ),
            ),
    );
  }

  Future<void> _selectMobilityPreset(MobilityPreset preset) async {
    if (_activePreset == preset || _isAlarmTransitioning) return;
    if (!await _prepareForTemporalChange() || !mounted) return;
    final wasSuccess = _controller.state.status == JourneySearchStatus.success;
    _updateState(() {
      _activePreset = preset;
      if (preset == MobilityPreset.slow) {
        _walkingPace = WalkingPace.slow;
      } else if (_walkingPace == WalkingPace.slow) {
        _walkingPace = WalkingPace.standard;
      }
    });
    widget.onMobilityPresetChanged?.call(preset);
    if (wasSuccess) {
      await _search();
    } else {
      _controller.reset();
    }
  }

  /// 설정으로 나가지 않고 현재 경로 화면에서 이동 유형·계단 회피를 1탭으로 전환한다.
  Widget _mobilityPresetBar({required bool enabled}) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final highContrast = MediaQuery.highContrastOf(context);
    final selectedBg = highContrast
        ? colors.primary
        : colors.surfaceBrandChrome;
    final selectedFg = highContrast
        ? colors.onPrimary
        : colors.interactionOnBrand;
    final unselectedFg = highContrast ? colors.ink : colors.secondaryText;
    return Semantics(
      container: true,
      label: l10n.journeyMobilityPresetBarSemantics,
      child: Wrap(
        key: const Key('journey-mobility-preset-bar'),
        spacing: EasySubwaySpacing.sm,
        runSpacing: EasySubwaySpacing.xs,
        children: [
          for (final preset in mobilityPresetDisplayOrder)
            ChoiceChip(
              key: Key('journey-mobility-preset-${preset.name}'),
              showCheckmark: false,
              selected: _activePreset == preset,
              onSelected: enabled
                  ? (_) => unawaited(_selectMobilityPreset(preset))
                  : null,
              backgroundColor: colors.surface,
              selectedColor: selectedBg,
              materialTapTargetSize: MaterialTapTargetSize.padded,
              shape: RoundedRectangleBorder(
                borderRadius: const BorderRadius.all(
                  Radius.circular(EasySubwayRadius.control),
                ),
                side: BorderSide(
                  color: _activePreset == preset ? colors.primary : colors.line,
                  width: _activePreset == preset
                      ? (highContrast ? 2 : 1.5)
                      : 1,
                ),
              ),
              avatar: AppSvgIcon.tabler(
                mobilityPresetSvgIcon(preset),
                size: 16,
                color: _activePreset == preset ? selectedFg : unselectedFg,
              ),
              label: Text(
                localizedMobilityPresetDisplayName(l10n, preset),
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: _activePreset == preset
                      ? EasySubwayFontWeight.emphasis
                      : EasySubwayFontWeight.regular,
                  color: _activePreset == preset ? selectedFg : unselectedFg,
                ),
              ),
            ),
        ],
      ),
    );
  }

  static ButtonStyle _barButtonStyle(EasySubwayPalette colors) =>
      TextButton.styleFrom(
        minimumSize: const Size.fromHeight(EasySubwayTouchTarget.general),
        foregroundColor: colors.ink,
        disabledForegroundColor: colors.inkMuted,
        shape: const RoundedRectangleBorder(),
      );

  static ButtonStyle _compactBarButtonStyle(EasySubwayPalette colors) =>
      TextButton.styleFrom(
        minimumSize: const Size.fromHeight(EasySubwayTouchTarget.iconOnly),
        padding: const EdgeInsets.symmetric(horizontal: 8),
        foregroundColor: colors.ink,
        disabledForegroundColor: colors.inkMuted,
        shape: const RoundedRectangleBorder(),
      );

  Future<void> _retry() async {
    if (_isAlarmTransitioning) return;
    final alarmController = widget.getOffAlarmController;
    if (alarmController != null &&
        alarmController.state.enabled &&
        !await _disableAlarmBeforeTransition(alarmController)) {
      return;
    }
    await _controller.retry();
  }

  Future<bool> _disableAlarmBeforeTransition(GetOffAlarmPort controller) async {
    _updateState(() {
      _isAlarmTransitioning = true;
      _alarmTransitionError = null;
    });
    try {
      await controller.disable();
      if (!mounted) return false;
      _updateState(() => _isAlarmTransitioning = false);
      return true;
    } on Object {
      if (!mounted) return false;
      _updateState(() {
        _isAlarmTransitioning = false;
        _alarmTransitionError = context.l10n.journeyAlarmTransitionFailed;
      });
      return false;
    }
  }

  Future<void> _swapOriginAndDestination() async {
    final origin = _draft.origin;
    final destination = _draft.destination;
    if (origin == null || destination == null || _isAlarmTransitioning) return;
    if (!await _prepareForTemporalChange() || !mounted) return;
    final wasSuccess = _controller.state.status == JourneySearchStatus.success;
    _updateState(() {
      _draft = RouteDraft(
        origin: destination,
        waypoint: _draft.waypoint,
        destination: origin,
        lastModifiedAt: (widget.journeyNow ?? DateTime.now)(),
      );
    });
    final nextSignature = _autoSearchSignature();
    final shouldSearch =
        wasSuccess || (widget.autoSearchOnReady && nextSignature != null);
    _lastAutoSearchedSignature = shouldSearch ? nextSignature : null;
    unawaited(_syncSavedRouteState());
    widget.onSwapOriginDestination?.call();
    if (shouldSearch) {
      final started = await _runSearch(_searchCommand());
      if (!started && _lastAutoSearchedSignature == nextSignature) {
        _lastAutoSearchedSignature = null;
      }
    } else {
      _controller.reset();
    }
  }

  Future<void> _clearWaypoint() async {
    if (_draft.waypoint == null || _isAlarmTransitioning) return;
    if (!await _prepareForTemporalChange() || !mounted) return;
    final wasSuccess = _controller.state.status == JourneySearchStatus.success;
    _updateState(() {
      _draft = RouteDraft(
        origin: _draft.origin,
        destination: _draft.destination,
        lastModifiedAt: (widget.journeyNow ?? DateTime.now)(),
      );
    });
    final nextSignature = _autoSearchSignature();
    final shouldSearch =
        wasSuccess || (widget.autoSearchOnReady && nextSignature != null);
    _lastAutoSearchedSignature = shouldSearch ? nextSignature : null;
    unawaited(_syncSavedRouteState());
    widget.onClearWaypoint?.call();
    if (shouldSearch) {
      final started = await _runSearch(_searchCommand());
      if (!started && _lastAutoSearchedSignature == nextSignature) {
        _lastAutoSearchedSignature = null;
      }
    } else {
      _controller.reset();
    }
  }

  Widget _resultRouteHeader() {
    final l10n = context.l10n;
    final originName = _draft.origin == null
        ? l10n.searchSlotOrigin
        : _draft.origin!.displayNameOf(l10n);
    final waypointName = _draft.waypoint?.displayNameOf(l10n);
    final destinationName = _draft.destination == null
        ? l10n.searchSlotDestination
        : _draft.destination!.displayNameOf(l10n);
    return Container(
      key: const Key('journey-result-route-header'),
      padding: const EdgeInsets.fromLTRB(12, 0, 4, 0),
      decoration: ShapeDecoration(
        color: EasySubwayPalette.of(context).surface,
        shape: RoundedRectangleBorder(
          borderRadius: const BorderRadius.all(
            Radius.circular(EasySubwayRadius.control),
          ),
          side: BorderSide(color: EasySubwayPalette.of(context).line),
        ),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Row(
                  children: [
                    const RouteRoleDot(color: EasySubwayRouteDotColors.origin),
                    const SizedBox(width: 8),
                    Flexible(
                      flex: originName.length.clamp(1, 24),
                      child: Text(
                        originName,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 15,
                          fontWeight: EasySubwayFontWeight.emphasis,
                          color: EasySubwayPalette.of(context).text,
                        ),
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                      child: AppSvgIcon.tabler(
                        'arrow-right',
                        size: 15,
                        color: EasySubwayPalette.of(context).contentSecondary,
                      ),
                    ),
                    const RouteRoleDot(
                      color: EasySubwayRouteDotColors.destination,
                    ),
                    const SizedBox(width: 8),
                    Flexible(
                      flex: destinationName.length.clamp(1, 24),
                      child: Text(
                        destinationName,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 15,
                          fontWeight: EasySubwayFontWeight.emphasis,
                          color: EasySubwayPalette.of(context).text,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              TextButton.icon(
                key: const Key('journey-result-edit-route-button'),
                style: TextButton.styleFrom(
                  minimumSize: const Size(48, EasySubwayTouchTarget.iconOnly),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  textStyle: const TextStyle(
                    fontSize: 14,
                    fontWeight: EasySubwayFontWeight.emphasis,
                  ),
                ),
                onPressed: () =>
                    _updateState(() => _showRouteInputAfterResult = true),
                icon: AppSvgIcon.tabler(
                  'edit',
                  size: 15,
                  color: EasySubwayPalette.of(context).interactionPrimary,
                ),
                label: Text(l10n.journeyChange),
              ),
            ],
          ),
          if (waypointName != null) ...[
            Padding(
              padding: const EdgeInsets.only(right: 8),
              child: Divider(
                height: 1,
                thickness: 0.5,
                color: EasySubwayPalette.of(context).line,
              ),
            ),
            Padding(
              key: const Key('journey-result-route-waypoint'),
              padding: const EdgeInsets.fromLTRB(0, 6, 8, 4),
              child: Row(
                children: [
                  const RouteRoleDot(color: EasySubwayRouteDotColors.waypoint),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      l10n.journeyViaLabel(waypointName),
                      semanticsLabel: _draft.waypointLabelOf(l10n),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: EasySubwayFontWeight.regular,
                        color: EasySubwayPalette.of(context).secondaryText,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _routeInputCard(
    BuildContext context,
    bool valid,
    RouteDraftStation? waypoint, {
    required bool controlsEnabled,
    bool compact = false,
  }) {
    final l10n = context.l10n;
    final originName = _draft.origin == null
        ? l10n.searchSlotOrigin
        : _draft.origin!.displayNameOf(l10n);
    final destinationName = _draft.destination == null
        ? l10n.searchSlotDestination
        : _draft.destination!.displayNameOf(l10n);
    final waypointName = waypoint == null
        ? l10n.searchSlotWaypoint
        : waypoint.displayNameOf(l10n);
    final canSwap =
        controlsEnabled && _draft.origin != null && _draft.destination != null;
    final stationFontSize = compact ? 16.0 : 18.0;
    final dividerPad = compact ? 2.0 : 6.0;

    return Container(
      key: const Key('journey-route-input-card'),
      decoration: ShapeDecoration(
        color: EasySubwayPalette.of(context).surface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(EasySubwayRadius.card),
          side: BorderSide(color: EasySubwayPalette.of(context).line),
        ),
      ),
      padding: EdgeInsets.symmetric(
        horizontal: compact ? 12 : 14,
        vertical: compact ? 3 : 6,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              IconButton(
                key: const Key('journeyRouteSwapButton'),
                tooltip: l10n.journeySwapStationsTooltip,
                constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
                style: IconButton.styleFrom(
                  minimumSize: const Size(48, 48),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  padding: EdgeInsets.zero,
                ),
                padding: EdgeInsets.zero,
                onPressed: canSwap
                    ? () => unawaited(_swapOriginAndDestination())
                    : null,
                icon: DecoratedBox(
                  decoration: ShapeDecoration(
                    color: EasySubwayPalette.of(context).surfaceSubtle,
                    shape: RoundedRectangleBorder(
                      borderRadius: const BorderRadius.all(
                        Radius.circular(EasySubwayRadius.control),
                      ),
                      side: BorderSide(
                        color: EasySubwayPalette.of(context).borderSubtle,
                      ),
                    ),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.all(6),
                    child: AppSvgIcon.tabler(
                      'arrows-up-down',
                      size: 18,
                      color: canSwap
                          ? EasySubwayPalette.of(context).interactionPrimary
                          : EasySubwayPalette.of(context).contentMuted,
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 4),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        const RouteRoleDot(
                          key: Key('journey-route-dot-origin'),
                          color: EasySubwayRouteDotColors.origin,
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Text(
                            originName,
                            semanticsLabel: _draft.originLabelOf(l10n),
                            style: TextStyle(
                              fontSize: stationFontSize,
                              fontWeight: EasySubwayFontWeight.regular,
                              color: EasySubwayPalette.of(context).text,
                              letterSpacing: -0.3,
                            ),
                          ),
                        ),
                      ],
                    ),
                    if (waypoint != null) ...[
                      Padding(
                        padding: EdgeInsets.symmetric(vertical: dividerPad),
                        child: const Divider(height: 1, thickness: 0.5),
                      ),
                      Row(
                        children: [
                          const RouteRoleDot(
                            key: Key('journey-route-dot-waypoint'),
                            color: EasySubwayRouteDotColors.waypoint,
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Text(
                              waypointName,
                              semanticsLabel: _draft.waypointLabelOf(l10n),
                              style: TextStyle(
                                fontSize: stationFontSize,
                                fontWeight: EasySubwayFontWeight.regular,
                                color: EasySubwayPalette.of(context).text,
                                letterSpacing: -0.3,
                              ),
                            ),
                          ),
                          IconButton(
                            key: const Key('journeyWaypointClearButton'),
                            tooltip: l10n.journeyClearWaypointTooltip,
                            constraints: const BoxConstraints(
                              minWidth: 48,
                              minHeight: 48,
                            ),
                            style: IconButton.styleFrom(
                              minimumSize: const Size(48, 48),
                              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                              padding: EdgeInsets.zero,
                            ),
                            padding: EdgeInsets.zero,
                            onPressed: controlsEnabled
                                ? () => unawaited(_clearWaypoint())
                                : null,
                            icon: AppSvgIcon.tabler(
                              'x',
                              size: 18,
                              color: EasySubwayPalette.of(
                                context,
                              ).secondaryText,
                            ),
                          ),
                        ],
                      ),
                    ],
                    Padding(
                      padding: EdgeInsets.symmetric(vertical: dividerPad),
                      child: const Divider(height: 1, thickness: 0.5),
                    ),
                    Row(
                      children: [
                        const RouteRoleDot(
                          key: Key('journey-route-dot-destination'),
                          color: EasySubwayRouteDotColors.destination,
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Text(
                            destinationName,
                            semanticsLabel: _draft.destinationLabelOf(l10n),
                            style: TextStyle(
                              fontSize: stationFontSize,
                              fontWeight: EasySubwayFontWeight.regular,
                              color: EasySubwayPalette.of(context).text,
                              letterSpacing: -0.3,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
          if (!valid) ...[
            const SizedBox(height: 8),
            Text(
              l10n.journeyCheckStations,
              style: TextStyle(
                fontSize: 12,
                fontWeight: EasySubwayFontWeight.regular,
                color: Theme.of(context).colorScheme.error,
              ),
            ),
          ],
        ],
      ),
    );
  }
}
