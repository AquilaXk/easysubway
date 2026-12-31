import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/l10n/station_name_l10n.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/subway_badge.dart';
import '../../../core/ui/word_joiner_text.dart';
import '../../../design_tokens.dart';
import '../application/facility_report_state.dart';
import '../domain/facility_report_result.dart';
import '../domain/facility_report_target.dart';
import '../domain/facility_report_type.dart';
import 'facility_report_result_labels.dart';
import 'facility_report_type_options.dart';

const facilityReportCardRadius = BorderRadius.all(
  Radius.circular(EasySubwayRadius.control),
);

class FacilityReportStatusPanel extends StatelessWidget {
  const FacilityReportStatusPanel({
    required this.result,
    required this.isLoading,
    required this.onRefresh,
    super.key,
  });

  final FacilityReportResult result;
  final bool isLoading;
  final VoidCallback onRefresh;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final receiptCode = result.displayReceiptCodeOf(l10n);
    final statusLabel = result.statusLabelOf(l10n);
    return DecoratedBox(
      decoration: ShapeDecoration(
        color: EasySubwayPalette.of(context).surface,
        shape: RoundedRectangleBorder(
          borderRadius: facilityReportCardRadius,
          side: BorderSide(color: EasySubwayPalette.of(context).line),
        ),
      ),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Semantics(
              // 제보 번호와 상태를 한 문장으로 묶어 스크린리더가 상태 변화를 읽게 한다.
              label: l10n.facilityReportStatusSemantics(
                receiptCode,
                statusLabel,
              ),
              liveRegion: true,
              child: ExcludeSemantics(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _FacilityReportStatusRow(
                      label: l10n.facilityReportReceiptNumber,
                      value: receiptCode,
                    ),
                    const SizedBox(height: 10),
                    _FacilityReportStatusRow(
                      label: l10n.facilityReportProgressLabel,
                      value: statusLabel,
                      valueColor: facilityReportStatusColor(
                        result.status,
                        EasySubwayPalette.of(context),
                      ),
                      emphasized: true,
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 14),
            OutlinedButton.icon(
              key: const Key('facilityReportRefreshButton'),
              onPressed: isLoading ? null : onRefresh,
              icon: const AppSvgIcon.tabler('refresh', size: 18),
              label: Text(
                isLoading
                    ? l10n.notificationPermissionCheckingShort
                    : l10n.facilityReportRefreshStatus,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _FacilityReportStatusRow extends StatelessWidget {
  const _FacilityReportStatusRow({
    required this.label,
    required this.value,
    this.valueColor,
    this.emphasized = false,
  });

  final String label;
  final String value;
  final Color? valueColor;
  final bool emphasized;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: textTheme.labelLarge?.copyWith(
            fontWeight: EasySubwayFontWeight.regular,
            color: EasySubwayPalette.of(context).mutedText,
          ),
        ),
        const SizedBox(height: 4),
        Text(
          value,
          style: textTheme.titleMedium?.copyWith(
            fontWeight: emphasized
                ? EasySubwayFontWeight.emphasis
                : EasySubwayFontWeight.regular,
            color: valueColor ?? EasySubwayPalette.of(context).text,
            height: 1.25,
          ),
        ),
      ],
    );
  }
}

class FacilityReportHeader extends StatelessWidget {
  const FacilityReportHeader({required this.target, super.key});

  final FacilityReportTarget target;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final textTheme = Theme.of(context).textTheme;
    final stationDisplayName = localizedStationNameWithSuffix(
      l10n,
      target.stationName,
    );

    final statusLabel = target.facilityStatusLabel.trim();
    return Semantics(
      label: statusLabel.isEmpty
          ? l10n.reportTargetSemanticsNoStatus(
              stationDisplayName,
              target.facilityName,
              target.facilityTypeLabel,
            )
          : l10n.reportTargetSemantics(
              stationDisplayName,
              target.facilityName,
              target.facilityTypeLabel,
              statusLabel,
            ),
      child: ExcludeSemantics(
        child: DecoratedBox(
          decoration: ShapeDecoration(
            color: EasySubwayPalette.of(context).surfaceDefault,
            shape: RoundedRectangleBorder(
              borderRadius: const BorderRadius.all(
                Radius.circular(EasySubwayRadius.card),
              ),
              side: BorderSide(
                color: EasySubwayPalette.of(context).borderSubtle,
              ),
            ),
          ),
          child: Padding(
            padding: const EdgeInsets.all(EasySubwaySpacing.lg),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  stationDisplayName,
                  style: textTheme.bodyLarge?.copyWith(
                    color: EasySubwayPalette.of(context).text,
                    fontWeight: EasySubwayFontWeight.emphasis,
                    height: 1.25,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  keepWordsWhole(target.facilityName),
                  style: textTheme.bodyLarge?.copyWith(
                    color: EasySubwayPalette.of(context).text,
                    height: 1.3,
                  ),
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  children: [
                    SubwayBadge(label: target.facilityTypeLabel),
                    if (statusLabel.isNotEmpty)
                      SubwayBadge.primary(label: statusLabel),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class FacilityReportSectionTitle extends StatelessWidget {
  const FacilityReportSectionTitle({required this.title, super.key});

  final String title;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: EasySubwaySpacing.sm),
      child: Semantics(
        header: true,
        child: Text(
          title,
          style: TextStyle(
            fontSize: EasySubwayTypography.label,
            fontWeight: EasySubwayFontWeight.emphasis,
            color: EasySubwayPalette.of(context).contentSecondary,
            height: 1.25,
          ),
        ),
      ),
    );
  }
}

class FacilityReportTypeRow extends StatelessWidget {
  const FacilityReportTypeRow({
    required this.option,
    required this.selected,
    required this.onTap,
    super.key,
  });

  final FacilityReportTypeOption option;
  final bool selected;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final optionLabel = option.labelOf(l10n);
    final textColor = selected
        ? EasySubwayPalette.of(context).primary
        : EasySubwayPalette.of(context).text;
    final enabled = onTap != null;
    final stateLabel = !enabled
        ? l10n.facilityReportTypeStateUnavailable
        : (selected
              ? l10n.facilityReportTypeStateSelected
              : l10n.facilityReportTypeStateSelectable);
    final semanticsLabel = '$optionLabel $stateLabel';
    final isLargeScale = MediaQuery.textScalerOf(context).scale(16) > 22;

    return Semantics(
      label: semanticsLabel,
      button: true,
      enabled: enabled,
      selected: selected,
      onTap: onTap,
      child: ExcludeSemantics(
        child: ListTile(
          key: Key('facilityReportType-${option.reportType}'),
          onTap: onTap,
          enabled: onTap != null,
          minTileHeight: EasySubwayTouchTarget.iconOnly,
          minVerticalPadding: 10,
          horizontalTitleGap: isLargeScale ? 8 : 12,
          contentPadding: EdgeInsets.symmetric(
            horizontal: isLargeScale ? 12 : 16,
          ),
          tileColor: selected
              ? EasySubwayPalette.of(context).surfaceBrandChrome
              : EasySubwayPalette.of(context).surface,
          leading: SizedBox(
            width: 34,
            height: 34,
            child: DecoratedBox(
              decoration: ShapeDecoration(
                color: selected
                    ? EasySubwayPalette.of(context).surfaceDefault
                    : EasySubwayPalette.of(context).surfaceSubtle,
                shape: const RoundedRectangleBorder(
                  borderRadius: BorderRadius.all(
                    Radius.circular(EasySubwayRadius.control),
                  ),
                ),
              ),
              child: Center(
                child: AppSvgIcon.tabler(
                  option.svgIconName,
                  size: 18,
                  color: textColor,
                ),
              ),
            ),
          ),
          title: Text(
            optionLabel,
            style: Theme.of(context).textTheme.bodyLarge?.copyWith(
              color: textColor,
              fontWeight: selected
                  ? EasySubwayFontWeight.emphasis
                  : EasySubwayFontWeight.regular,
              height: 1.25,
            ),
          ),
          trailing: selected
              ? AppSvgIcon.tabler(
                  'circle-check',
                  size: 20,
                  color: EasySubwayPalette.of(context).primary,
                )
              : AppSvgIcon.tabler(
                  'circle',
                  size: 20,
                  color: EasySubwayPalette.of(context).disclosure,
                ),
        ),
      ),
    );
  }
}

class FacilityReportMessage extends StatelessWidget {
  const FacilityReportMessage({required this.state, super.key});

  final FacilityReportState state;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final isFailure = state.status == FacilityReportViewStatus.failure;
    final color = isFailure
        ? EasySubwayPalette.of(context).red
        : EasySubwayPalette.of(context).primary;
    final svgIconName = isFailure ? 'alert-circle' : 'circle-check';
    final shouldShowNextAction = _shouldShowFailureNextAction(state);
    final nextAction = l10n.facilityReportFailureNextAction;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Semantics(
          container: true,
          label: state.message,
          liveRegion: true,
          child: ExcludeSemantics(
            child: Row(
              children: [
                AppSvgIcon.tabler(svgIconName, color: color, size: 24),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    state.message,
                    style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                      color: EasySubwayPalette.of(context).text,
                      height: 1.3,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
        if (shouldShowNextAction) ...[
          const SizedBox(height: 8),
          Semantics(
            key: const Key('facilityReportFailureNextAction'),
            container: true,
            excludeSemantics: true,
            liveRegion: true,
            label: l10n.notificationHelpSemantics(nextAction),
            child: Text(
              nextAction,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: EasySubwayPalette.of(context).mutedText,
                height: 1.35,
              ),
            ),
          ),
        ],
      ],
    );
  }
}

bool _shouldShowFailureNextAction(FacilityReportState state) {
  return state.status == FacilityReportViewStatus.failure &&
      state.result == null;
}

class FacilityReportFormMessage extends StatelessWidget {
  const FacilityReportFormMessage({
    required this.message,
    required this.isFailure,
    super.key,
  });

  final String message;
  final bool isFailure;

  @override
  Widget build(BuildContext context) {
    final color = isFailure
        ? EasySubwayPalette.of(context).red
        : EasySubwayPalette.of(context).primary;
    final svgIconName = isFailure ? 'alert-circle' : 'circle-check';

    return Semantics(
      label: message,
      liveRegion: true,
      child: ExcludeSemantics(
        child: Row(
          children: [
            AppSvgIcon.tabler(svgIconName, color: color, size: 22),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                message,
                style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                  color: EasySubwayPalette.of(context).text,
                  height: 1.3,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
