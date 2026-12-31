import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../design_tokens.dart';
import '../domain/facility_status.dart';
import '../domain/station_models.dart';

/// 선택한 출구의 정보. 제목 없이 주변 시설 문장과 출구와 가까운 하차문을 쓴다.
/// 원천에 없는 값은 줄을 만들지 않고 자리표시 문구로 채우지 않는다.
///
/// 출구 접근성은 원천이 확인한 계단 정보와, `facilities.exit_id`가 이 출구와
/// 직접 일치하는 승강기·휠체어 리프트만 배지·고장 경고로 표시한다(Fail-Closed:
/// 미확인 출구에는 배지를 생략한다).
class StationExitCard extends StatelessWidget {
  const StationExitCard({
    required this.exit,
    this.verifiedAccessFacilities = const [],
    super.key,
  });

  final StationExitInfo exit;

  /// `facilities.exit_id == exit.id`로 확정된 승강기·휠체어 리프트 목록.
  final List<StationFacilityInfo> verifiedAccessFacilities;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final accessStyle = TextStyle(
      fontSize: EasySubwayTypography.body,
      fontWeight: EasySubwayFontWeight.emphasis,
      color: colors.ink,
      height: 1.4,
    );
    final bodyStyle = TextStyle(
      fontSize: EasySubwayTypography.body,
      fontWeight: EasySubwayFontWeight.regular,
      color: colors.ink,
      height: 1.5,
    );
    final titleStyle = TextStyle(
      fontSize: EasySubwayTypography.body,
      fontWeight: EasySubwayFontWeight.emphasis,
      color: colors.ink,
    );
    final l10n = context.l10n;
    final access = exit.stairPathLabelOf(l10n);
    final description = exit.description.trim();
    final doorHint = exit.hasNearbyDoorHint
        ? exit.nearbyDoorHint!.trim()
        : null;
    final hasElevator = verifiedAccessFacilities.any(
      (facility) => facility.type == 'ELEVATOR',
    );
    final hasWheelchairLift = verifiedAccessFacilities.any(
      (facility) => facility.type == 'WHEELCHAIR_LIFT',
    );
    final alertFacility = verifiedAccessFacilities
        .where((facility) => facility.needsAttention)
        .firstOrNull;
    final badgeSemantics = <String>[
      if (hasElevator) l10n.facilityNameElevator,
      if (hasWheelchairLift) l10n.facilityNameWheelchairLift,
      if (alertFacility != null)
        l10n.stationExitElevatorAlert(alertFacility.statusTitleOf(l10n)),
    ];
    final semanticLabel = badgeSemantics.isEmpty
        ? exit.semanticLabelOf(l10n)
        : '${exit.semanticLabelOf(l10n)}, ${badgeSemantics.join(', ')}';
    final lines = <Widget>[
      if (hasElevator || hasWheelchairLift)
        Wrap(
          key: Key('stationExitVerifiedBadges-${exit.id}'),
          spacing: EasySubwaySpacing.sm,
          runSpacing: EasySubwaySpacing.xs,
          children: [
            if (hasElevator)
              _ExitAccessBadge(
                iconAsset: 'assets/icons/elevator.svg',
                label: l10n.facilityNameElevator,
              ),
            if (hasWheelchairLift)
              _ExitAccessBadge(
                iconAsset: 'assets/icons/wheelchair_lift.svg',
                label: l10n.facilityNameWheelchairLift,
              ),
          ],
        ),
      if (alertFacility != null)
        _ExitOutageAlert(
          key: Key('stationExitOutageAlert-${exit.id}'),
          facility: alertFacility,
        ),
      if (access != null) Text(access, style: accessStyle),
      if (description.isNotEmpty) Text(description, style: bodyStyle),
      if (doorHint != null)
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(l10n.stationExitNearDoorTitle, style: titleStyle),
            const SizedBox(height: EasySubwaySpacing.xs),
            Text(doorHint, style: bodyStyle),
          ],
        ),
    ];
    return Semantics(
      container: true,
      label: semanticLabel,
      child: ExcludeSemantics(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (final (index, line) in lines.indexed) ...[
              if (index > 0) const SizedBox(height: EasySubwaySpacing.md),
              line,
            ],
          ],
        ),
      ),
    );
  }
}

class _ExitAccessBadge extends StatelessWidget {
  const _ExitAccessBadge({required this.iconAsset, required this.label});

  final String iconAsset;
  final String label;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    return DecoratedBox(
      decoration: ShapeDecoration(
        color: colors.surfaceSubtle,
        shape: RoundedRectangleBorder(
          borderRadius: const BorderRadius.all(
            Radius.circular(EasySubwayRadius.control),
          ),
          side: BorderSide(color: colors.line),
        ),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(
          horizontal: EasySubwaySpacing.sm,
          vertical: EasySubwaySpacing.xs,
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            AppSvgIcon(iconAsset, size: 16, color: colors.ink),
            const SizedBox(width: EasySubwaySpacing.xs),
            Text(
              label,
              style: TextStyle(
                fontSize: EasySubwayTypography.label,
                fontWeight: EasySubwayFontWeight.emphasis,
                color: colors.ink,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ExitOutageAlert extends StatelessWidget {
  const _ExitOutageAlert({required this.facility, super.key});

  final StationFacilityInfo facility;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final blocked =
        facility.statusPresentationOf(l10n).severity ==
        FacilityStatusSeverity.blocked;
    final foreground = blocked ? colors.danger : colors.warn;
    final background = blocked
        ? colors.statusDangerSurface
        : colors.statusWarningSurface;
    return DecoratedBox(
      decoration: ShapeDecoration(
        color: background,
        shape: RoundedRectangleBorder(
          borderRadius: const BorderRadius.all(
            Radius.circular(EasySubwayRadius.control),
          ),
          side: BorderSide(color: foreground),
        ),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(
          horizontal: EasySubwaySpacing.md,
          vertical: EasySubwaySpacing.sm,
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            AppSvgIcon.tabler('alert-triangle', size: 18, color: foreground),
            const SizedBox(width: EasySubwaySpacing.sm),
            Expanded(
              child: Text(
                l10n.stationExitElevatorAlert(facility.statusTitleOf(l10n)),
                style: TextStyle(
                  fontSize: EasySubwayTypography.bodySmall,
                  fontWeight: EasySubwayFontWeight.emphasis,
                  color: foreground,
                  height: 1.35,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
