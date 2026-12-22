import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../app/app_components.dart';
import '../../../design_tokens.dart';
import '../../journey/domain/journey_line_options.dart';

class JourneyExcludedLinesScreen extends StatefulWidget {
  const JourneyExcludedLinesScreen({
    required this.excludedLineIds,
    required this.onChanged,
    super.key,
  });

  final List<String> excludedLineIds;
  final Future<bool> Function(List<String> excludedLineIds) onChanged;

  @override
  State<JourneyExcludedLinesScreen> createState() =>
      _JourneyExcludedLinesScreenState();
}

class _JourneyExcludedLinesScreenState
    extends State<JourneyExcludedLinesScreen> {
  static const _introText =
      '길찾기 제외할 노선을 선택하세요. 선택된 노선은 길찾기 시 제외됩니다. '
      '(단, 수도권에 한해 제공됩니다.)';

  late Set<String> _excluded;
  bool _isSaving = false;

  @override
  void initState() {
    super.initState();
    _excluded = widget.excludedLineIds.toSet();
  }

  List<String> _orderedSelection(Set<String> selection) {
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

  Future<void> _toggle(String key) async {
    if (_isSaving) {
      return;
    }
    final previous = Set<String>.of(_excluded);
    final next = Set<String>.of(_excluded);
    if (!next.add(key)) {
      next.remove(key);
    }
    setState(() {
      _excluded = next;
      _isSaving = true;
    });
    final success = await widget.onChanged(_orderedSelection(next));
    if (!mounted) {
      return;
    }
    setState(() {
      if (!success) {
        _excluded = previous;
      }
      _isSaving = false;
    });
  }

  List<JourneyLineOption> get _localOptions => [
    for (final key in journeyExcludedLocalLineKeys)
      ?journeyLineOptionForKey(key),
  ];

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      key: const Key('journeyExcludedLinesScreen'),
      backgroundColor: EasySubwayPalette.of(context).scaffoldSurface,
      appBar: easySubwayPageAppBar(
        context,
        key: const Key('journeyExcludedLinesAppBar'),
        title: '길찾기 제외 노선',
        backButtonKey: const Key('journeyExcludedLinesBackButton'),
      ),
      body: SafeArea(
        child: ListView(
          padding: EdgeInsets.zero,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
              child: Text(
                _introText,
                style: TextStyle(
                  color: EasySubwayPalette.of(context).secondaryText,
                  fontSize: 14,
                  height: 1.5,
                ),
              ),
            ),
            const _ExcludedLineSectionHeader(label: '급행열차'),
            ..._buildSectionRows(journeyExpressLineOptions),
            const _ExcludedLineSectionHeader(label: '일반열차'),
            ..._buildSectionRows(_localOptions),
          ],
        ),
      ),
    );
  }

  List<Widget> _buildSectionRows(List<JourneyLineOption> options) {
    return [
      for (var index = 0; index < options.length; index++) ...[
        if (index > 0)
          Divider(
            height: 1,
            thickness: 1,
            color: EasySubwayPalette.of(context).line,
          ),
        _buildOptionRow(options[index]),
      ],
    ];
  }

  Widget _buildOptionRow(JourneyLineOption option) {
    final selected = _excluded.contains(option.key);
    return ColoredBox(
      key: Key('excludedLine-${option.key}'),
      color: EasySubwayPalette.of(context).surface,
      child: ConstrainedBox(
        constraints: const BoxConstraints(
          minHeight: EasySubwayTouchTarget.general,
        ),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: Row(
            children: [
              Expanded(
                child: Semantics(
                  container: true,
                  child: Text(
                    option.label,
                    style: TextStyle(
                      color: EasySubwayPalette.of(context).text,
                      fontSize: 17,
                      fontWeight: selected
                          ? EasySubwayFontWeight.emphasis
                          : EasySubwayFontWeight.regular,
                    ),
                  ),
                ),
              ),
              _ExcludeLineButton(
                controlKey: Key('excludedLineToggle-${option.key}'),
                label: option.label,
                selected: selected,
                onTap: () => _toggle(option.key),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ExcludedLineSectionHeader extends StatelessWidget {
  const _ExcludedLineSectionHeader({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    return Container(
      constraints: const BoxConstraints(minHeight: 44),
      alignment: Alignment.centerLeft,
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      color: EasySubwayPalette.of(context).scaffoldSurface,
      child: Text(
        label,
        style: TextStyle(
          color: EasySubwayPalette.of(context).mutedText,
          fontSize: 13,
          fontWeight: EasySubwayFontWeight.emphasis,
        ),
      ),
    );
  }
}

class _ExcludeLineButton extends StatelessWidget {
  const _ExcludeLineButton({
    required this.controlKey,
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final Key controlKey;
  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final actionLabel = selected ? '제외 해제' : '제외하기';
    return Semantics(
      key: controlKey,
      container: true,
      button: true,
      selected: selected,
      label: '$label, $actionLabel',
      onTap: onTap,
      child: ExcludeSemantics(
        child: SizedBox(
          height: 48,
          child: Center(
            child: Material(
              color: selected
                  ? EasySubwayPalette.of(context).primary
                  : EasySubwayPalette.of(context).surface,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(EasySubwayRadius.control),
                side: BorderSide(
                  color: selected
                      ? EasySubwayPalette.of(context).primary
                      : EasySubwayPalette.of(context).line,
                ),
              ),
              clipBehavior: Clip.antiAlias,
              child: InkWell(
                onTap: onTap,
                child: ConstrainedBox(
                  constraints: const BoxConstraints(
                    minHeight: 34,
                    minWidth: 64,
                  ),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 14),
                    child: Center(
                      widthFactor: 1,
                      child: Text(
                        actionLabel,
                        style: TextStyle(
                          color: selected
                              ? EasySubwayPalette.of(context).onPrimary
                              : EasySubwayPalette.of(context).mutedText,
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
    );
  }
}
