part of 'journey_search_screen.dart';

extension _JourneySearchDetailSections on _JourneySearchScreenState {
  Widget? _outOfStationTransferBadge(JourneyTransferLeg leg) {
    if (leg.transferType != 'OUT_OF_STATION') return null;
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
          '노외 환승 (기후동행카드 적용)',
          style: TextStyle(
            fontSize: 11,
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
      label = '노외 환승 (여유)';
      key = const Key('out-of-station-badge-green');
    } else if (minutes <= 30) {
      bgColor = EasySubwayPalette.of(context).statusWarningSurface;
      textColor = EasySubwayPalette.of(context).statusWarningContent;
      borderColor = EasySubwayPalette.of(context).statusWarningContent;
      label = '노외 환승 (주의)';
      key = const Key('out-of-station-badge-amber');
    } else {
      bgColor = EasySubwayPalette.of(context).statusDangerSurface;
      textColor = EasySubwayPalette.of(context).statusDangerContent;
      borderColor = EasySubwayPalette.of(context).statusDangerContent;
      label = '노외 환승 (시간 초과)';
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
          fontSize: 11,
          fontWeight: EasySubwayFontWeight.emphasis,
          color: textColor,
        ),
      ),
    );
  }

  /// 재승차(역 밖 환승 제한 시간 초과)는 사실만 알린다. 금액은 여정 총운임(fare)에만 있다.
  Widget? _reboardingFareNotice(JourneyTransferLeg leg) {
    if (!leg.farePenaltyApplies) return null;
    return Semantics(
      label: JourneyTransferNode.reboardingFareLabel,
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
            JourneyTransferNode.reboardingFareLabel,
            style: TextStyle(
              fontSize: 11,
              color: EasySubwayPalette.of(context).contentSecondary,
            ),
          ),
        ),
      ),
    );
  }

  Widget _selectedDetail(JourneySelectedSnapshot snapshot) {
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

  /// 환승 줄 아래의 역 밖 환승 배지, 재승차 안내, 환승 이동 안내 단계.
  Widget _transferExtras(JourneyTransferNode node, TransferGuideKey? guideKey) {
    final guideSteps = guideKey == null ? null : _transferGuideSteps[guideKey];
    final badge = _outOfStationTransferBadge(node.leg);
    final reboarding = _reboardingFareNotice(node.leg);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (badge != null || reboarding != null) ...[
          const SizedBox(height: 4),
          Wrap(spacing: 6, runSpacing: 4, children: [?badge, ?reboarding]),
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

    final platformLabel = isBoarding
        ? context.l10n.journeyBoardingPlatform
        : context.l10n.journeyAlightingPlatform;
    final lines = <Widget>[];

    if (topNarrow.isNotEmpty) {
      final narrowText =
          '틈이 좁은 문 ${topNarrow.map((g) => '${g.carNumber}-${g.doorNumber}').join(' · ')}';
      final narrowSemantics =
          '$platformLabel, 틈이 좁은 문 ${topNarrow.map((g) => '${g.carNumber}호차 ${g.doorNumber}번').join(', ')}';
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
      final wideText = '틈 넓은 곳 $wideCount곳';
      final wideSemantics = '$platformLabel, 틈 넓은 곳 $wideCount곳, 목록 보기';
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
                        fontSize: 12,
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
                        Text(
                          context.l10n.journeyStationPlatformSemantics(
                            stationName,
                            isBoarding
                                ? context.l10n.journeyBoardingWord
                                : context.l10n.journeyAlightingWord,
                          ),
                          style: TextStyle(
                            fontSize: 16,
                            fontWeight: EasySubwayFontWeight.emphasis,
                            color: EasySubwayPalette.of(context).text,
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

                          final gapGradeKo = switch (gap.gapGrade) {
                            PlatformGapGrade.wide => '넓음',
                            PlatformGapGrade.normal => '보통',
                            PlatformGapGrade.narrow => '좁음',
                          };

                          final heightGradeKo = switch (gap.heightDiffGrade) {
                            PlatformHeightDiffGrade.high => '높음',
                            PlatformHeightDiffGrade.normal => '보통',
                            PlatformHeightDiffGrade.low => '낮음',
                          };

                          final curveSuffix = gap.curved ? ' · 곡선 승강장' : '';
                          final rowText =
                              '$position · 틈 $gapGradeKo · 높이차 $heightGradeKo$curveSuffix';

                          final semanticsPosition =
                              (gap.carNumber != null && gap.doorNumber != null)
                              ? '${gap.carNumber}호차 ${gap.doorNumber}번 문'
                              : gap.platformPosition;
                          final semanticsCurveSuffix = gap.curved
                              ? ', 곡선 승강장'
                              : '';
                          final rowSemantics =
                              '$semanticsPosition, 틈 $gapGradeKo, 높이차 $heightGradeKo$semanticsCurveSuffix';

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
                                    fontSize: 14,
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
        ? journeyStairFreeCategoryLabel
        : null;
    final details = [
      summary.durationLabel,
      summary.transferLabel,
      ?summary.fareLabel,
      '${summary.arrivalTime} 도착',
      ?stairStatus,
    ];
    return '${_draft.origin!.displayName} → ${_draft.destination!.displayName}\n'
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
