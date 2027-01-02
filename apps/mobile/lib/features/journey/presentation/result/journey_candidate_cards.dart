import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../../../accessible_design.dart';
import '../../../../core/l10n/l10n.dart';
import '../../../../design_tokens.dart';
import '../../domain/journey_profile_models.dart';
import 'journey_last_train_warning.dart';
import 'journey_result_view_model.dart';
import 'journey_result_widgets.dart';

/// 후보별 운임 차이 계산 결과. 운임이 없거나 후보 간 운임이 모두 같으면 null을 반환한다.
sealed class JourneyCandidateFareDiff {
  const JourneyCandidateFareDiff();
}

final class JourneyCandidateFareLowest extends JourneyCandidateFareDiff {
  const JourneyCandidateFareLowest();
}

final class JourneyCandidateFareExtra extends JourneyCandidateFareDiff {
  const JourneyCandidateFareExtra(this.extraWon);

  final int extraWon;
}

/// 후보 목록에서 각 후보의 최저 운임 대비 차액을 계산한다.
///
/// 공식 운임이 제공된 후보가 2개 이상이고 최저·최고 운임이 실제로 다를 때만 차액을
/// 만든다. 운임이 없거나 모든 후보 운임이 같으면 빈 맵을 반환해 값을 지어내지 않는다.
Map<String, JourneyCandidateFareDiff> computeJourneyCandidateFareDiffs(
  List<Journey> journeys,
) {
  final faresById = <String, int>{};
  for (final journey in journeys) {
    final fare = journey.fare;
    if (fare.status == JourneyFareStatus.available &&
        fare.adultCardWon != null) {
      faresById[journey.journeyId] = fare.adultCardWon!;
    }
  }
  if (faresById.length < 2) {
    return const <String, JourneyCandidateFareDiff>{};
  }
  final minFare = faresById.values.reduce(math.min);
  final maxFare = faresById.values.reduce(math.max);
  if (maxFare <= minFare) {
    return const <String, JourneyCandidateFareDiff>{};
  }
  return Map<String, JourneyCandidateFareDiff>.unmodifiable({
    for (final entry in faresById.entries)
      entry.key: entry.value == minFare
          ? const JourneyCandidateFareLowest()
          : JourneyCandidateFareExtra(entry.value - minFare),
  });
}

String _formatWonDigits(int amount) {
  final digits = amount.toString();
  final buffer = StringBuffer();
  for (var i = 0; i < digits.length; i++) {
    final fromRight = digits.length - i;
    if (i > 0 && fromRight % 3 == 0) {
      buffer.write(',');
    }
    buffer.write(digits[i]);
  }
  return buffer.toString();
}

/// 대안 후보(최대 3개)를 비교·선택하고 후보 간 운임 차이를 표시하는 카드 목록.
class JourneyCandidateCards extends StatelessWidget {
  const JourneyCandidateCards({
    required this.journeys,
    required this.selectedJourneyId,
    required this.showStairStatus,
    required this.onSelect,
    this.lastTrainWarnings = const <String, JourneyLastTrainWarning>{},
    super.key,
  });

  final List<Journey> journeys;
  final String? selectedJourneyId;
  final bool showStairStatus;
  final ValueChanged<Journey>? onSelect;
  final Map<String, JourneyLastTrainWarning> lastTrainWarnings;

  String _candidateTitle(BuildContext context, int index) =>
      context.l10n.journeyCandidateOptionLabel(index + 1);

  List<String> _rideLineIds(Journey journey) {
    final seen = <String>[];
    for (final leg in journey.legs.whereType<JourneyRideLeg>()) {
      if (!seen.contains(leg.lineId)) {
        seen.add(leg.lineId);
      }
    }
    return seen;
  }

  @override
  Widget build(BuildContext context) {
    if (journeys.length < 2) {
      return const SizedBox.shrink();
    }
    final fareDiffs = computeJourneyCandidateFareDiffs(journeys);
    final hasLastTrainBadges = lastTrainWarnings.values.any(
      (warning) => warning.showsInlineBadge,
    );
    if (fareDiffs.isEmpty && !hasLastTrainBadges) {
      return const SizedBox.shrink();
    }
    return Padding(
      key: const Key('journey-candidate-cards'),
      padding: const EdgeInsets.fromLTRB(
        EasySubwaySpacing.lg,
        EasySubwaySpacing.sm,
        EasySubwaySpacing.lg,
        0,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (var index = 0; index < journeys.length; index++) ...[
            if (index > 0) const SizedBox(height: EasySubwaySpacing.xs),
            _card(
              context,
              journey: journeys[index],
              index: index,
              selected: journeys[index].journeyId == selectedJourneyId,
              fareDiff: fareDiffs[journeys[index].journeyId],
              lastTrainWarning: lastTrainWarnings[journeys[index].journeyId],
            ),
          ],
        ],
      ),
    );
  }

  Widget _card(
    BuildContext context, {
    required Journey journey,
    required int index,
    required bool selected,
    required JourneyCandidateFareDiff? fareDiff,
    required JourneyLastTrainWarning? lastTrainWarning,
  }) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final durationMinutes = (journey.durationSeconds + 59) ~/ 60;
    final durationLabel = journeyDurationLabel(durationMinutes, l10n: l10n);
    final transferLabel = journeyTransferLabel(
      journey.transferCount,
      l10n: l10n,
    );
    final fareLabel = journeyFareLabel(journey.fare, l10n: l10n);
    final title = _candidateTitle(context, index);
    final lineIds = _rideLineIds(journey);
    final lineNames = [
      for (final lineId in lineIds) journeyLineName(lineId, l10n: l10n),
    ];
    final diffText = switch (fareDiff) {
      JourneyCandidateFareLowest() => l10n.journeyOptionLowestFare,
      JourneyCandidateFareExtra(:final extraWon) =>
        l10n.journeyCandidateFareDiffPlus(_formatWonDigits(extraWon)),
      null => null,
    };
    final longTransferText = journeyLongTransferWalkBadgeLabel(
      journey,
      l10n: l10n,
    );

    final lastTrainBadgeText =
        lastTrainWarning != null && lastTrainWarning.showsInlineBadge
        ? lastTrainWarning.badgeLabel
        : null;

    final semanticsLabel = [
      title,
      durationLabel,
      transferLabel,
      if (lineNames.isNotEmpty) lineNames.join(', '),
      ?fareLabel,
      if (diffText != null && diffText != title) diffText,
      ?longTransferText,
      ?lastTrainBadgeText,
    ].join(', ');

    return Semantics(
      key: Key('journey-candidate-card-${journey.journeyId}'),
      button: true,
      selected: selected,
      label: semanticsLabel,
      onTap: onSelect == null ? null : () => onSelect!(journey),
      excludeSemantics: true,
      child: Material(
        color: selected ? colors.surfaceBrand : colors.surface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          side: BorderSide(
            color: selected ? colors.primary : colors.line,
            width: selected ? 1.5 : 1,
          ),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onSelect == null ? null : () => onSelect!(journey),
          child: ConstrainedBox(
            constraints: const BoxConstraints(
              minHeight: EasySubwayTouchTarget.general,
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: EasySubwaySpacing.md,
                vertical: EasySubwaySpacing.sm,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Wrap(
                    spacing: EasySubwaySpacing.sm,
                    runSpacing: EasySubwaySpacing.xs,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(
                        title,
                        style: TextStyle(
                          fontSize: EasySubwayTypography.label,
                          fontWeight: EasySubwayFontWeight.emphasis,
                          color: selected
                              ? colors.interactionOnBrand
                              : colors.secondaryText,
                        ),
                      ),
                      Text(
                        durationLabel,
                        style: TextStyle(
                          fontSize: EasySubwayTypography.body,
                          fontWeight: EasySubwayFontWeight.emphasis,
                          color: colors.ink,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                      Text(
                        transferLabel,
                        style: TextStyle(
                          fontSize: EasySubwayTypography.label,
                          color: colors.inkSecondary,
                        ),
                      ),
                      if (fareLabel != null)
                        Text(
                          fareLabel,
                          style: TextStyle(
                            fontSize: EasySubwayTypography.label,
                            fontWeight: EasySubwayFontWeight.emphasis,
                            color: colors.ink,
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                      if (fareDiff != null && diffText != null)
                        _fareDiffBadge(
                          colors: colors,
                          badgeKey: Key(
                            'journey-candidate-fare-diff-${journey.journeyId}',
                          ),
                          isLowest: fareDiff is JourneyCandidateFareLowest,
                          text: diffText,
                        ),
                      if (longTransferText != null)
                        _fareDiffBadge(
                          colors: colors,
                          badgeKey: Key(
                            'journey-candidate-long-transfer-${journey.journeyId}',
                          ),
                          isLowest: false,
                          text: longTransferText,
                        ),
                      if (lastTrainWarning != null &&
                          lastTrainWarning.showsInlineBadge)
                        JourneyLastTrainInlineBadge(
                          key: Key(
                            'journey-candidate-last-train-badge-${journey.journeyId}',
                          ),
                          warning: lastTrainWarning,
                          compact: true,
                        ),
                    ],
                  ),
                  if (lineIds.isNotEmpty) ...[
                    const SizedBox(height: 4),
                    Wrap(
                      spacing: 6,
                      runSpacing: 4,
                      children: [
                        for (var i = 0; i < lineIds.length; i++)
                          _linePill(
                            colors: colors,
                            lineId: lineIds[i],
                            name: lineNames[i],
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
  }

  Widget _fareDiffBadge({
    required EasySubwayPalette colors,
    required Key badgeKey,
    required bool isLowest,
    required String text,
  }) {
    final bg = isLowest
        ? colors.statusSuccessSurface
        : colors.statusWarningSurface;
    final fg = isLowest
        ? colors.statusSuccessContent
        : colors.statusWarningContent;
    return Container(
      key: badgeKey,
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: ShapeDecoration(
        color: bg,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
        ),
      ),
      child: Text(
        text,
        style: TextStyle(
          fontSize: EasySubwayTypography.micro,
          fontWeight: EasySubwayFontWeight.emphasis,
          color: fg,
          fontFeatures: const [FontFeature.tabularFigures()],
        ),
      ),
    );
  }

  Widget _linePill({
    required EasySubwayPalette colors,
    required String lineId,
    required String name,
  }) {
    final lineColor = journeyLineColor(lineId);
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 8,
          height: 8,
          decoration: ShapeDecoration(
            color: lineColor,
            shape: const CircleBorder(),
          ),
        ),
        const SizedBox(width: 4),
        Text(
          name,
          style: TextStyle(
            fontSize: EasySubwayTypography.caption,
            color: colors.inkSecondary,
          ),
        ),
      ],
    );
  }
}
