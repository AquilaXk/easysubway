import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../design_tokens.dart';
import '../../../generated/journey_v3/journey_v3_contract.dart';
import '../domain/journey_line_options.dart';

/// 경로 결과·검색 화면에서 최저요금·급행 제외·제외 노선을 바로 전환하는 조건 바.
class JourneyRouteOptionsBar extends StatelessWidget {
  const JourneyRouteOptionsBar({
    required this.enabled,
    required this.farePreference,
    required this.excludeExpress,
    required this.excludedLineIds,
    required this.onToggleLowestFare,
    required this.onToggleExcludeExpress,
    required this.onOpenExcludeLines,
    super.key,
  });

  final bool enabled;
  final FarePreference farePreference;
  final bool excludeExpress;
  final Set<String> excludedLineIds;
  final VoidCallback onToggleLowestFare;
  final VoidCallback onToggleExcludeExpress;
  final VoidCallback onOpenExcludeLines;

  String _excludeLinesLabel(AppLocalizations l10n) {
    if (excludedLineIds.isEmpty) {
      return l10n.journeyOptionExcludeLines;
    }
    final ordered = orderedExcludedLineKeys(excludedLineIds);
    final firstLabel = journeyLineLabelForKey(ordered.first) ?? ordered.first;
    if (ordered.length == 1) {
      return l10n.journeyOptionExcludeLinesSingle(firstLabel);
    }
    return l10n.journeyOptionExcludeLinesCount(firstLabel, ordered.length - 1);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final lowestFareSelected = farePreference == FarePreference.lowestFare;
    final hasExcludedLines = excludedLineIds.isNotEmpty;

    return Semantics(
      container: true,
      label: l10n.journeyRouteOptionsSemantics,
      child: Wrap(
        key: const Key('journey-route-options-bar'),
        spacing: 6,
        runSpacing: EasySubwaySpacing.xs,
        children: [
          _optionChip(
            colors: colors,
            chipKey: const Key('journey-option-fare-lowest'),
            iconName: 'receipt',
            label: l10n.journeyOptionLowestFare,
            selected: lowestFareSelected,
            onTap: enabled ? onToggleLowestFare : null,
          ),
          _optionChip(
            colors: colors,
            chipKey: const Key('journey-option-exclude-express'),
            iconName: 'ban',
            label: l10n.journeyOptionExcludeExpress,
            selected: excludeExpress,
            onTap: enabled ? onToggleExcludeExpress : null,
          ),
          _optionChip(
            colors: colors,
            chipKey: const Key('journey-option-exclude-lines'),
            iconName: 'adjustments-horizontal',
            label: _excludeLinesLabel(l10n),
            trailingIconName: 'chevron-down',
            selected: hasExcludedLines,
            onTap: enabled ? onOpenExcludeLines : null,
          ),
        ],
      ),
    );
  }

  Widget _optionChip({
    required EasySubwayPalette colors,
    required Key chipKey,
    required String iconName,
    required String label,
    required bool selected,
    required VoidCallback? onTap,
    String? trailingIconName,
  }) {
    final fgColor = selected ? colors.interactionOnBrand : colors.secondaryText;
    return ChoiceChip(
      key: chipKey,
      showCheckmark: false,
      selected: selected,
      onSelected: onTap == null ? null : (_) => onTap(),
      backgroundColor: colors.surface,
      selectedColor: colors.surfaceBrand,
      materialTapTargetSize: MaterialTapTargetSize.padded,
      padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 0),
      labelPadding: const EdgeInsets.symmetric(horizontal: 2),
      shape: RoundedRectangleBorder(
        borderRadius: const BorderRadius.all(
          Radius.circular(EasySubwayRadius.control),
        ),
        side: BorderSide(
          color: selected ? colors.primary : colors.line,
          width: selected ? 1.5 : 1,
        ),
      ),
      avatar: AppSvgIcon.tabler(iconName, size: 16, color: fgColor),
      label: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Flexible(
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 13,
                fontWeight: selected
                    ? EasySubwayFontWeight.emphasis
                    : EasySubwayFontWeight.regular,
                color: fgColor,
              ),
            ),
          ),
          if (trailingIconName != null) ...[
            const SizedBox(width: 2),
            AppSvgIcon.tabler(trailingIconName, size: 14, color: fgColor),
          ],
        ],
      ),
    );
  }
}

/// 제외 노선 표시·저장용 표준 정렬 순서를 만든다.
List<String> orderedExcludedLineKeys(Set<String> selection) {
  final ordered = <String>[];
  void addIfSelected(String key) {
    if (selection.contains(key) && !ordered.contains(key)) {
      ordered.add(key);
    }
  }

  for (final option in journeyExpressLineOptions) {
    addIfSelected(option.key);
  }
  for (final key in journeyExcludedLocalLineKeys) {
    addIfSelected(key);
  }
  for (final option in journeyLineOptions) {
    addIfSelected(option.key);
  }
  final extras = selection.where((key) => !ordered.contains(key)).toList()
    ..sort();
  return [...ordered, ...extras];
}

/// 경로 결과 화면에서 바로 제외 노선을 켜고 끌 수 있는 바텀시트.
Future<void> showJourneyRouteExcludeLinesSheet(
  BuildContext context, {
  required Set<String> initialExcludedLineIds,
  required ValueChanged<Set<String>> onChanged,
}) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    backgroundColor: EasySubwayPalette.of(context).surface,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(
        top: Radius.circular(EasySubwayRadius.sheet),
      ),
    ),
    builder: (sheetContext) => _JourneyRouteExcludeLinesSheet(
      initialExcludedLineIds: initialExcludedLineIds,
      onChanged: onChanged,
    ),
  );
}

class _JourneyRouteExcludeLinesSheet extends StatefulWidget {
  const _JourneyRouteExcludeLinesSheet({
    required this.initialExcludedLineIds,
    required this.onChanged,
  });

  final Set<String> initialExcludedLineIds;
  final ValueChanged<Set<String>> onChanged;

  @override
  State<_JourneyRouteExcludeLinesSheet> createState() =>
      _JourneyRouteExcludeLinesSheetState();
}

class _JourneyRouteExcludeLinesSheetState
    extends State<_JourneyRouteExcludeLinesSheet> {
  late Set<String> _excluded;

  @override
  void initState() {
    super.initState();
    _excluded = Set<String>.of(widget.initialExcludedLineIds);
  }

  void _toggle(String key) {
    final next = Set<String>.of(_excluded);
    if (!next.add(key)) {
      next.remove(key);
    }
    setState(() => _excluded = next);
    widget.onChanged(next);
  }

  void _reset() {
    if (_excluded.isEmpty) return;
    setState(() => _excluded = <String>{});
    widget.onChanged(const <String>{});
  }

  List<JourneyLineOption> get _localOptions => [
    for (final key in journeyExcludedLocalLineKeys)
      ?journeyLineOptionForKey(key),
  ];

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    return SafeArea(
      child: RepaintBoundary(
        key: const Key('journey-exclude-lines-sheet'),
        child: ConstrainedBox(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.sizeOf(context).height * 0.72,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 8, 8),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        l10n.journeyOptionExcludeLines,
                        style: TextStyle(
                          fontSize: 17,
                          fontWeight: EasySubwayFontWeight.emphasis,
                          color: colors.text,
                        ),
                      ),
                    ),
                    if (_excluded.isNotEmpty)
                      TextButton(
                        key: const Key('journey-exclude-lines-reset'),
                        style: TextButton.styleFrom(
                          minimumSize: const Size(
                            48,
                            EasySubwayTouchTarget.iconOnly,
                          ),
                        ),
                        onPressed: _reset,
                        child: Text(l10n.journeyOptionReset),
                      ),
                    IconButton(
                      key: const Key('journey-exclude-lines-close'),
                      tooltip: l10n.commonClose,
                      onPressed: () => Navigator.of(context).pop(),
                      icon: AppSvgIcon.tabler(
                        'x',
                        size: 20,
                        color: colors.contentSecondary,
                      ),
                    ),
                  ],
                ),
              ),
              Divider(height: 1, thickness: 1, color: colors.line),
              Flexible(
                child: ListView(
                  shrinkWrap: true,
                  padding: const EdgeInsets.only(bottom: 12),
                  children: [
                    _sectionHeader(colors, l10n.journeyExcludedLinesLocal),
                    ..._sectionRows(context, _localOptions),
                    _sectionHeader(colors, l10n.journeyExcludedLinesExpress),
                    ..._sectionRows(context, journeyExpressLineOptions),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _sectionHeader(EasySubwayPalette colors, String label) {
    return Container(
      constraints: const BoxConstraints(minHeight: 38),
      alignment: Alignment.centerLeft,
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
      color: colors.scaffoldSurface,
      child: Text(
        label,
        style: TextStyle(
          color: colors.mutedText,
          fontSize: 13,
          fontWeight: EasySubwayFontWeight.emphasis,
        ),
      ),
    );
  }

  List<Widget> _sectionRows(
    BuildContext context,
    List<JourneyLineOption> options,
  ) {
    final colors = EasySubwayPalette.of(context);
    return [
      for (var index = 0; index < options.length; index++) ...[
        if (index > 0) Divider(height: 1, thickness: 1, color: colors.line),
        _optionRow(context, options[index]),
      ],
    ];
  }

  Widget _optionRow(BuildContext context, JourneyLineOption option) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final selected = _excluded.contains(option.key);
    final actionLabel = selected
        ? l10n.journeyExcludedLinesUnexclude
        : l10n.journeyExcludedLinesExclude;
    return ColoredBox(
      color: colors.surface,
      child: ConstrainedBox(
        constraints: const BoxConstraints(
          minHeight: EasySubwayTouchTarget.general,
        ),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  option.label,
                  style: TextStyle(
                    color: colors.text,
                    fontSize: 16,
                    fontWeight: selected
                        ? EasySubwayFontWeight.emphasis
                        : EasySubwayFontWeight.regular,
                  ),
                ),
              ),
              Semantics(
                key: Key('journey-sheet-exclude-line-${option.key}'),
                container: true,
                button: true,
                selected: selected,
                label: '${option.label}, $actionLabel',
                onTap: () => _toggle(option.key),
                child: ExcludeSemantics(
                  child: SizedBox(
                    height: 48,
                    child: Center(
                      child: Material(
                        color: selected ? colors.primary : colors.surface,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(
                            EasySubwayRadius.control,
                          ),
                          side: BorderSide(
                            color: selected ? colors.primary : colors.line,
                          ),
                        ),
                        clipBehavior: Clip.antiAlias,
                        child: InkWell(
                          onTap: () => _toggle(option.key),
                          child: ConstrainedBox(
                            constraints: const BoxConstraints(
                              minHeight: 34,
                              minWidth: 68,
                            ),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 12,
                              ),
                              child: Center(
                                widthFactor: 1,
                                child: Text(
                                  actionLabel,
                                  style: TextStyle(
                                    color: selected
                                        ? colors.onPrimary
                                        : colors.mutedText,
                                    fontSize: 13,
                                    fontWeight: EasySubwayFontWeight.regular,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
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
