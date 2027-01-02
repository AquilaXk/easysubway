part of 'journey_search_screen.dart';

extension _JourneySearchDetailSections on _JourneySearchScreenState {
  Widget? _outOfStationTransferBadge(JourneyTransferLeg leg) {
    if (leg.transferType != 'OUT_OF_STATION') return null;
    final l10n = context.l10n;
    final minutes = (leg.durationSeconds + 59) ~/ 60;

    if (widget.hasUnlimitedTransitPass &&
        (minutes > 30 || leg.farePenaltyApplies)) {
      return Container(
        key: const Key('out-of-station-badge-pass-override'),
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
        decoration: ShapeDecoration(
          color: EasySubwayPalette.of(context).statusInfoSurface,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(EasySubwayRadius.control),
            side: BorderSide(
              color: EasySubwayPalette.of(context).statusInfoContent,
            ),
          ),
        ),
        child: Text(
          l10n.journeyOutOfStationPassApplied,
          style: TextStyle(
            fontSize: EasySubwayTypography.micro,
            fontWeight: EasySubwayFontWeight.emphasis,
            color: EasySubwayPalette.of(context).statusInfoContent,
          ),
        ),
      );
    }

    final Color bgColor;
    final Color textColor;
    final Color borderColor;
    final String label;
    final Key key;

    if (minutes <= 18) {
      bgColor = EasySubwayPalette.of(context).statusSuccessSurface;
      textColor = EasySubwayPalette.of(context).statusSuccessContent;
      borderColor = EasySubwayPalette.of(context).statusSuccessContent;
      label = l10n.journeyOutOfStationPlenty;
      key = const Key('out-of-station-badge-green');
    } else if (minutes <= 30) {
      bgColor = EasySubwayPalette.of(context).statusWarningSurface;
      textColor = EasySubwayPalette.of(context).statusWarningContent;
      borderColor = EasySubwayPalette.of(context).statusWarningContent;
      label = l10n.journeyOutOfStationCaution;
      key = const Key('out-of-station-badge-amber');
    } else {
      bgColor = EasySubwayPalette.of(context).statusDangerSurface;
      textColor = EasySubwayPalette.of(context).statusDangerContent;
      borderColor = EasySubwayPalette.of(context).statusDangerContent;
      label = l10n.journeyOutOfStationExpired;
      key = const Key('out-of-station-badge-red');
    }

    return Container(
      key: key,
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: ShapeDecoration(
        color: bgColor,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          side: BorderSide(color: borderColor),
        ),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: EasySubwayTypography.micro,
          fontWeight: EasySubwayFontWeight.emphasis,
          color: textColor,
        ),
      ),
    );
  }

  /// 재승차(역 밖 환승 제한 시간 초과)는 사실만 알린다. 금액은 여정 총운임(fare)에만 있다.
  Widget? _reboardingFareNotice(JourneyTransferLeg leg) {
    if (!leg.farePenaltyApplies) return null;
    final label = context.l10n.journeyReboardingFareNotice;
    return Semantics(
      label: label,
      child: ExcludeSemantics(
        child: Container(
          key: const Key('reboarding-fare-notice'),
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
          decoration: ShapeDecoration(
            color: EasySubwayPalette.of(context).surfaceSubtle,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
            ),
          ),
          child: Text(
            label,
            style: TextStyle(
              fontSize: EasySubwayTypography.micro,
              color: EasySubwayPalette.of(context).contentSecondary,
            ),
          ),
        ),
      ),
    );
  }

  JourneyLastTrainWarning? _evaluateCandidateLastTrainWarning(
    JourneySearchState state,
    JourneySearchSuccess response,
    Journey journey,
    DateTime observedAt,
  ) {
    final journeyDeparture =
        journey.realtimeDepartureTime ?? journey.plannedDepartureTime;
    return evaluateJourneyLastTrainWarning(
      lastConnection: state.lastConnection,
      checkStatus: state.lastConnectionStatus,
      referenceTime: switch (_departure) {
        JourneyLastTrain() => observedAt,
        JourneyArriveBy() => journeyDeparture,
        JourneyDepartNow() ||
        JourneyDepartAt() => response.effectiveDepartureTime,
      },
      observedAt: observedAt,
      selectedJourneyDeparture: journeyDeparture,
      responseServiceDate: response.serviceDate.toString(),
      l10n: context.l10n,
    );
  }

  List<Widget> _successResultSections(JourneySearchState state) {
    final response = state.response!;
    final snapshot = state.selectedSnapshot;
    final observedAt = _now();
    final candidateWarnings = <String, JourneyLastTrainWarning>{
      for (final journey in response.journeys)
        journey.journeyId: ?_evaluateCandidateLastTrainWarning(
          state,
          response,
          journey,
          observedAt,
        ),
    };
    final lastTrainWarning = snapshot == null
        ? null
        : candidateWarnings[snapshot.journey.journeyId] ??
              _evaluateCandidateLastTrainWarning(
                state,
                response,
                snapshot.journey,
                observedAt,
              );
    final elevatorOutageNotice = snapshot == null
        ? null
        : journeyElevatorOutageNotice(
            snapshot.journey.accessibility.reasonCodes,
            l10n: context.l10n,
          );
    final stairNotices = journeyStairStatusNotices(
      response.stairFreeAlternative,
      l10n: context.l10n,
    );
    return [
      if (lastTrainWarning != null && lastTrainWarning.showsDetailBanner)
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
          child: JourneyLastTrainImminentBanner(
            key: const Key('journey-last-train-imminent-banner'),
            warning: lastTrainWarning,
          ),
        ),
      if (elevatorOutageNotice != null)
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
          child: JourneyElevatorOutageBanner(
            key: const Key('journey-elevator-outage-banner'),
            notice: elevatorOutageNotice,
          ),
        ),
      if (stairNotices.isNotEmpty &&
          journeyShowsStairStatus(response.requestPolicy))
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
          child: JourneyStairStatusNotices(
            key: const Key('journey-stair-status-notices'),
            notices: stairNotices,
          ),
        ),
      if (response.journeys.length > 1)
        JourneyCandidateCards(
          journeys: response.journeys,
          selectedJourneyId: state.selectedJourneyId,
          showStairStatus: journeyShowsStairStatus(response.requestPolicy),
          lastTrainWarnings: candidateWarnings,
          onSelect: _isAlarmTransitioning
              ? null
              : (journey) => unawaited(_selectJourney(journey)),
        ),
      if (snapshot != null)
        _selectedDetail(snapshot, lastTrainWarning: lastTrainWarning),
    ];
  }

  Widget _selectedDetail(
    JourneySelectedSnapshot snapshot, {
    JourneyLastTrainWarning? lastTrainWarning,
  }) {
    final journey = snapshot.journey;
    final viewModel = JourneyResultViewModel.fromJourney(
      journey,
      stationName: _stationName,
      // 막차는 프로필 검색이라 서버 기준 시각이 없다(응답 변환이 첫 여정 출발로 채운다).
      basis: _departure is JourneyLastTrain
          ? null
          : snapshot.effectiveDepartureTime,
      l10n: context.l10n,
    );
    final isScaledUp = MediaQuery.textScalerOf(context).scale(16) > 22;
    return Column(
      key: const Key('selected-journey-detail'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(
            EasySubwaySpacing.lg,
            14,
            EasySubwaySpacing.lg,
            14,
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              JourneyResultSummaryView(
                key: Key('selected-journey-${journey.journeyId}'),
                summary: viewModel.summary,
                showStairStatus: journeyShowsStairStatus(
                  snapshot.requestPolicy,
                ),
                lastTrainWarning: lastTrainWarning,
                trailing: widget.favoriteRouteRepository == null
                    ? null
                    : IconButton(
                        key: const Key('journey-save-route-button'),
                        tooltip: _routeSaved
                            ? context.l10n.journeyUnsaveRoute
                            : context.l10n.journeySaveRoute,
                        onPressed: _isSavingRoute ? null : _toggleSaveRoute,
                        style: IconButton.styleFrom(
                          minimumSize: const Size.square(
                            EasySubwayTouchTarget.iconOnly,
                          ),
                          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                          padding: EdgeInsets.zero,
                        ),
                        icon: AppSvgIcon.tabler(
                          _routeSaved ? 'star-filled' : 'star',
                          size: 24,
                          color: _routeSaved
                              ? EasySubwayPalette.of(context).interactionPrimary
                              : EasySubwayPalette.of(context).contentMuted,
                        ),
                      ),
              ),
              const SizedBox(height: EasySubwaySpacing.md),
              JourneySegmentBar(
                segments: viewModel.segments,
                semanticsLabel: viewModel.segmentsSemanticsLabel,
              ),
            ],
          ),
        ),
        if (viewModel.basisLabel case final basis?)
          JourneyBasisRow(label: basis, horizontalPadding: EasySubwaySpacing.lg)
        else
          Divider(
            height: 1,
            thickness: 1,
            color: EasySubwayPalette.of(context).line,
          ),
        Padding(
          padding: const EdgeInsets.symmetric(vertical: EasySubwaySpacing.xs),
          child: JourneyTimeline(
            nodes: viewModel.timeline,
            leftPadding: isScaledUp ? EasySubwaySpacing.md : 14.0,
            rightPadding: isScaledUp
                ? EasySubwaySpacing.md
                : EasySubwaySpacing.lg,
            isRideExpanded: (legIndex) =>
                _expandedRideKeys.contains('${journey.journeyId}:$legIndex'),
            onToggleRide: (legIndex) => _updateState(() {
              final key = '${journey.journeyId}:$legIndex';
              if (!_expandedRideKeys.remove(key)) {
                _expandedRideKeys.add(key);
              }
            }),
            boardingExtras: (node) => _buildPlatformGapGuidance(
              isBoarding: true,
              gaps: node.boardingPlatformGaps,
              stationName: node.boardingStationName,
            ),
            alightingExtras: (node) => _buildPlatformGapGuidance(
              isBoarding: false,
              gaps: node.alightingPlatformGaps,
              stationName: node.alightingStationName,
            ),
            transferExtras: (node) => _transferExtras(
              node,
              transferGuideKeyAt(journey, node.legIndex),
            ),
            onOpenStation: widget.onOpenStation,
            onOpenStationTimetable: widget.onOpenStationTimetable,
          ),
        ),
        Divider(
          height: 1,
          thickness: 1,
          color: EasySubwayPalette.of(context).line,
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(
            EasySubwaySpacing.lg,
            EasySubwaySpacing.sm,
            EasySubwaySpacing.lg,
            EasySubwaySpacing.lg,
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (widget.getOffAlarmController case final alarmController?) ...[
                JourneyGetOffAlarmToggle(
                  snapshot: snapshot,
                  controller: alarmController,
                  stationNameResolver: widget.stationNameResolver!,
                  stationNamesResolver: widget.stationNamesResolver,
                  now: widget.getOffAlarmNow ?? DateTime.now,
                ),
                const SizedBox(height: EasySubwaySpacing.sm),
              ],
              Builder(
                builder: (buttonContext) => OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size.fromHeight(48),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(
                        EasySubwayRadius.control,
                      ),
                    ),
                  ),
                  onPressed: _isSharing
                      ? null
                      : () => _share(buttonContext, snapshot),
                  icon: AppSvgIcon.tabler(
                    'share',
                    size: 18,
                    color: EasySubwayPalette.of(context).interactionPrimary,
                  ),
                  label: Text(context.l10n.journeyShare),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget? _longTransferBadge(JourneyTransferNode node) {
    if (!node.isLongTransfer) return null;
    final colors = EasySubwayPalette.of(context);
    return ExcludeSemantics(
      child: Container(
        key: Key('long-transfer-badge-${node.legIndex}'),
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
        decoration: ShapeDecoration(
          color: colors.statusWarningSurface,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(EasySubwayRadius.control),
            side: BorderSide(color: colors.statusWarningContent),
          ),
        ),
        child: Text(
          context.l10n.journeyLongTransferBadge,
          style: TextStyle(
            fontSize: EasySubwayTypography.micro,
            fontWeight: EasySubwayFontWeight.emphasis,
            color: colors.statusWarningContent,
          ),
        ),
      ),
    );
  }

  /// 환승 줄 아래의 긴 환승 배지, 역 밖 환승 배지, 재승차 안내, 환승 이동 안내 단계.
  Widget _transferExtras(JourneyTransferNode node, TransferGuideKey? guideKey) {
    final guideSteps = guideKey == null ? null : _transferGuideSteps[guideKey];
    final longTransfer = _longTransferBadge(node);
    final badge = _outOfStationTransferBadge(node.leg);
    final reboarding = _reboardingFareNotice(node.leg);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (longTransfer != null || badge != null || reboarding != null) ...[
          const SizedBox(height: 4),
          Wrap(
            spacing: 6,
            runSpacing: 4,
            children: [?longTransfer, ?badge, ?reboarding],
          ),
        ],
        if (guideKey != null && guideSteps != null)
          JourneyTransferGuideSteps(
            legIndex: node.legIndex,
            steps: guideSteps,
            expanded: _expandedTransferGuideKeys.contains(guideKey),
            onToggle: () => _updateState(() {
              if (!_expandedTransferGuideKeys.remove(guideKey)) {
                _expandedTransferGuideKeys.add(guideKey);
              }
            }),
          ),
      ],
    );
  }

  bool get _isStepFree {
    final preset =
        mobilityPresetFromRepresentativeMobilityType(widget.mobilityType) ??
        MobilityPreset.standard;
    return preset == MobilityPreset.stepFree ||
        preset == MobilityPreset.noStairs;
  }

  Widget _buildPlatformGapGuidance({
    required bool isBoarding,
    required List<JourneyPlatformGap> gaps,
    required String stationName,
  }) {
    if (!_isStepFree || gaps.isEmpty) {
      return const SizedBox.shrink();
    }

    // 틈이 좁은 문: gapGrade == NARROW && heightDiffGrade == LOW, carNumber != null && doorNumber != null
    final narrowLowGaps = gaps
        .where(
          (g) =>
              g.gapGrade == PlatformGapGrade.narrow &&
              g.heightDiffGrade == PlatformHeightDiffGrade.low &&
              g.carNumber != null &&
              g.doorNumber != null,
        )
        .toList();

    narrowLowGaps.sort((a, b) {
      final carCmp = a.carNumber!.compareTo(b.carNumber!);
      if (carCmp != 0) return carCmp;
      return a.doorNumber!.compareTo(b.doorNumber!);
    });

    final topNarrow = narrowLowGaps.take(3).toList();
    final wideCount = gaps
        .where((g) => g.gapGrade == PlatformGapGrade.wide)
        .length;

    // 두 줄 모두 없으면 이 영역 자체를 표시하지 않는다.
    if (topNarrow.isEmpty && wideCount == 0) {
      return const SizedBox.shrink();
    }

    final l10n = context.l10n;
    final platformLabel = isBoarding
        ? l10n.journeyBoardingPlatform
        : l10n.journeyAlightingPlatform;
    final lines = <Widget>[];

    if (topNarrow.isNotEmpty) {
      final narrowText = l10n.journeyPlatformGapNarrowDoors(
        topNarrow.map((g) => '${g.carNumber}-${g.doorNumber}').join(' · '),
      );
      final narrowSemantics = l10n.journeyPlatformGapNarrowSemantics(
        platformLabel,
        topNarrow
            .map(
              (g) => l10n.journeyCarDoorShort(
                g.carNumber.toString(),
                g.doorNumber.toString(),
              ),
            )
            .join(', '),
      );
      lines.add(
        _buildPlatformGapLine(
          text: narrowText,
          semanticsLabel: narrowSemantics,
          onTap: () => _showPlatformGapBottomSheet(
            isBoarding: isBoarding,
            gaps: gaps,
            stationName: stationName,
          ),
        ),
      );
    }

    if (wideCount >= 1) {
      final wideText = l10n.journeyPlatformGapWidePlaces(wideCount);
      final wideSemantics = l10n.journeyPlatformGapWideSemantics(
        platformLabel,
        wideCount,
      );
      lines.add(
        _buildPlatformGapLine(
          text: wideText,
          semanticsLabel: wideSemantics,
          onTap: () => _showPlatformGapBottomSheet(
            isBoarding: isBoarding,
            gaps: gaps,
            stationName: stationName,
          ),
        ),
      );
    }

    return Padding(
      padding: EdgeInsets.only(top: 4, bottom: isBoarding ? 8 : 0),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: lines,
      ),
    );
  }

  Widget _buildPlatformGapLine({
    required String text,
    required String semanticsLabel,
    required VoidCallback onTap,
  }) {
    // ExcludeSemantics가 InkWell의 탭 동작까지 지우므로, 스크린리더 두 번 탭은 바깥 노드의
    // onTap으로 받는다(#426).
    return Semantics(
      label: semanticsLabel,
      button: true,
      onTap: onTap,
      child: ExcludeSemantics(
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 48),
            child: Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
              margin: const EdgeInsets.symmetric(vertical: 2),
              decoration: ShapeDecoration(
                color: EasySubwayPalette.of(context).surfaceSubtle,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(EasySubwayRadius.control),
                  side: BorderSide(color: EasySubwayPalette.of(context).line),
                ),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      text,
                      style: TextStyle(
                        fontSize: EasySubwayTypography.caption,
                        fontWeight: EasySubwayFontWeight.regular,
                        color: EasySubwayPalette.of(context).text,
                      ),
                    ),
                  ),
                  const SizedBox(width: 4),
                  AppSvgIcon.tabler(
                    'chevron-right',
                    size: 16,
                    color: EasySubwayPalette.of(context).mutedText,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  void _showPlatformGapBottomSheet({
    required bool isBoarding,
    required List<JourneyPlatformGap> gaps,
    required String stationName,
  }) {
    unawaited(
      showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        backgroundColor: EasySubwayPalette.of(context).surface,
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(
            top: Radius.circular(EasySubwayRadius.sheet),
          ),
        ),
        builder: (sheetContext) {
          return SafeArea(
            child: RepaintBoundary(
              key: const Key('platform-gap-bottomsheet-boundary'),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 12,
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Flexible(
                          child: Semantics(
                            header: true,
                            child: Text(
                              context.l10n.journeyStationPlatformSemantics(
                                stationName,
                                isBoarding
                                    ? context.l10n.journeyBoardingWord
                                    : context.l10n.journeyAlightingWord,
                              ),
                              style: TextStyle(
                                fontSize: EasySubwayTypography.section,
                                fontWeight: EasySubwayFontWeight.emphasis,
                                color: EasySubwayPalette.of(context).text,
                              ),
                            ),
                          ),
                        ),
                        IconButton(
                          icon: AppSvgIcon.tabler(
                            'x',
                            size: 20,
                            color: EasySubwayPalette.of(
                              context,
                            ).contentSecondary,
                          ),
                          tooltip: context.l10n.commonClose,
                          onPressed: () => Navigator.of(sheetContext).pop(),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Flexible(
                      child: ListView.separated(
                        shrinkWrap: true,
                        itemCount: gaps.length,
                        separatorBuilder: (_, _) => Divider(
                          height: 1,
                          color: EasySubwayPalette.of(context).line,
                        ),
                        itemBuilder: (context, i) {
                          final gap = gaps[i];
                          final position =
                              (gap.carNumber != null && gap.doorNumber != null)
                              ? '${gap.carNumber}-${gap.doorNumber}'
                              : gap.platformPosition;

                          final l10n = context.l10n;
                          final gapGradeKo = switch (gap.gapGrade) {
                            PlatformGapGrade.wide =>
                              l10n.journeyPlatformGapGradeWide,
                            PlatformGapGrade.normal =>
                              l10n.journeyPlatformGapGradeNormal,
                            PlatformGapGrade.narrow =>
                              l10n.journeyPlatformGapGradeNarrow,
                          };

                          final heightGradeKo = switch (gap.heightDiffGrade) {
                            PlatformHeightDiffGrade.high =>
                              l10n.journeyPlatformHeightHigh,
                            PlatformHeightDiffGrade.normal =>
                              l10n.journeyPlatformHeightNormal,
                            PlatformHeightDiffGrade.low =>
                              l10n.journeyPlatformHeightLow,
                          };

                          final curveSuffix = gap.curved
                              ? l10n.journeyPlatformCurveSuffix
                              : '';
                          final rowText = l10n.journeyPlatformGapRowText(
                            position,
                            gapGradeKo,
                            heightGradeKo,
                            curveSuffix,
                          );

                          final semanticsPosition =
                              (gap.carNumber != null && gap.doorNumber != null)
                              ? l10n.journeyCarDoorShortSemantics(
                                  gap.carNumber.toString(),
                                  gap.doorNumber.toString(),
                                )
                              : gap.platformPosition;
                          final semanticsCurveSuffix = gap.curved
                              ? l10n.journeyPlatformCurveSemanticSuffix
                              : '';
                          final rowSemantics = l10n
                              .journeyPlatformGapRowSemantics(
                                semanticsPosition,
                                gapGradeKo,
                                heightGradeKo,
                                semanticsCurveSuffix,
                              );

                          return Semantics(
                            label: rowSemantics,
                            child: ExcludeSemantics(
                              child: Container(
                                constraints: const BoxConstraints(
                                  minHeight: 48,
                                ),
                                alignment: Alignment.centerLeft,
                                padding: const EdgeInsets.symmetric(
                                  vertical: 8,
                                ),
                                child: Text(
                                  rowText,
                                  style: TextStyle(
                                    fontSize: EasySubwayTypography.bodySmall,
                                    color: EasySubwayPalette.of(context).text,
                                  ),
                                ),
                              ),
                            ),
                          );
                        },
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }

  String _shareText(JourneySelectedSnapshot snapshot) {
    final journey = snapshot.journey;
    final summary = JourneyResultViewModel.fromJourney(
      journey,
      stationName: _stationName,
      l10n: context.l10n,
    ).summary;
    // 계단 표시는 계단 없는 경로가 필요한 사용자에게만 넣는다(#441 QA).
    final stairStatus =
        journeyShowsStairStatus(snapshot.requestPolicy) &&
            journey.accessibility.stairFree
        ? context.l10n.journeyCriterionStairFree
        : null;
    final details = [
      summary.durationLabel,
      summary.transferLabel,
      ?summary.fareLabel,
      context.l10n.journeyShareArrival(summary.arrivalTime),
      ?stairStatus,
    ];
    return '${_draft.origin!.displayNameOf(context.l10n)} → ${_draft.destination!.displayNameOf(context.l10n)}\n'
        '${details.join(' · ')}';
  }

  Future<void> _share(
    BuildContext buttonContext,
    JourneySelectedSnapshot snapshot,
  ) async {
    if (_isSharing || !_controller.revalidateFreshness()) return;
    _updateState(() => _isSharing = true);
    try {
      final renderBox = buttonContext.findRenderObject()! as RenderBox;
      final origin = renderBox.localToGlobal(Offset.zero) & renderBox.size;
      final text = _shareText(snapshot);
      final invoker = widget.shareInvoker;
      if (invoker != null) {
        await invoker(text, origin);
      } else {
        await SharePlus.instance.share(
          ShareParams(text: text, sharePositionOrigin: origin),
        );
      }
    } on Object {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(context.l10n.journeyShareFailed)),
        );
      }
    } finally {
      if (mounted) _updateState(() => _isSharing = false);
    }
  }
}

class _JourneyDuplicateStationEmptyState extends StatelessWidget {
  const _JourneyDuplicateStationEmptyState({
    required this.title,
    required this.description,
  });

  final String title;
  final String? description;

  @override
  Widget build(BuildContext context) {
    final semanticLabel = description == null ? title : '$title $description';
    return Semantics(
      key: const Key('journeyDuplicateStationEmptyState'),
      container: true,
      liveRegion: true,
      label: semanticLabel,
      child: ExcludeSemantics(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              AppSvgIcon.tabler(
                'alert-circle',
                key: const Key('journeyDuplicateStationEmptyIcon'),
                size: 56,
                color: EasySubwayPalette.of(context).disclosure,
              ),
              const SizedBox(height: EasySubwaySpacing.md),
              Text(
                title,
                textAlign: TextAlign.center,
                style: TextStyle(
                  color: EasySubwayPalette.of(context).contentPrimary,
                  fontSize: EasySubwayTypography.section,
                  fontWeight: EasySubwayFontWeight.emphasis,
                  height: 1.35,
                ),
              ),
              if (description case final description?)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    description,
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      color: EasySubwayPalette.of(context).contentSecondary,
                      fontSize: EasySubwayTypography.bodySmall,
                      fontWeight: EasySubwayFontWeight.regular,
                      height: 1.35,
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
