import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../design_tokens.dart';
import '../domain/journey_line_options.dart';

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
  late Set<String> _excluded;
  final TextEditingController _queryController = TextEditingController();
  String _query = '';
  bool _isSaving = false;

  @override
  void initState() {
    super.initState();
    _excluded = widget.excludedLineIds.toSet();
  }

  @override
  void dispose() {
    _queryController.dispose();
    super.dispose();
  }

  List<String> _orderedSelection(Set<String> selection) {
    return [
      for (final option in journeyLineOptions)
        if (selection.contains(option.key)) option.key,
    ];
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

  @override
  Widget build(BuildContext context) {
    final query = _query.trim();
    final options = [
      for (final option in journeyLineOptions)
        if (query.isEmpty || option.label.contains(query)) option,
    ];
    return Scaffold(
      key: const Key('journeyExcludedLinesScreen'),
      backgroundColor: EasySubwayAccessibleColors.scaffoldSurface,
      appBar: AppBar(
        key: const Key('journeyExcludedLinesAppBar'),
        title: const Text(
          '길찾기 제외 노선',
          style: TextStyle(
            color: EasySubwayAccessibleColors.onPrimary,
            fontSize: 21,
            fontWeight: EasySubwayFontWeight.emphasis,
            letterSpacing: -0.3,
          ),
        ),
        toolbarHeight: 60,
        backgroundColor: EasySubwayAccessibleColors.primary,
        foregroundColor: EasySubwayAccessibleColors.onPrimary,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        automaticallyImplyLeading: false,
        leading: IconButton(
          key: const Key('journeyExcludedLinesBackButton'),
          tooltip: '뒤로',
          onPressed: () => Navigator.of(context).maybePop(),
          style: IconButton.styleFrom(
            minimumSize: const Size.square(EasySubwayTouchTarget.general),
            tapTargetSize: MaterialTapTargetSize.shrinkWrap,
            padding: EdgeInsets.zero,
          ),
          icon: const AppSvgIcon.tabler(
            'arrow-left',
            size: 26,
            color: EasySubwayAccessibleColors.onPrimary,
          ),
        ),
        flexibleSpace: const Align(
          alignment: Alignment.bottomCenter,
          child: EasySubwayHeaderDivider.mapChrome(),
        ),
      ),
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
              child: TextField(
                key: const Key('excludedLinesSearchField'),
                controller: _queryController,
                onChanged: (value) => setState(() => _query = value),
                style: const TextStyle(
                  color: EasySubwayAccessibleColors.text,
                  fontSize: 17,
                ),
                decoration: const InputDecoration(
                  hintText: '노선 검색',
                  hintStyle: TextStyle(
                    color: EasySubwayAccessibleColors.secondaryText,
                    fontSize: 17,
                  ),
                  prefixIcon: AppSvgIcon.tabler(
                    'search',
                    size: 22,
                    color: EasySubwayAccessibleColors.secondaryText,
                  ),
                  filled: true,
                  fillColor: EasySubwayAccessibleColors.surface,
                  contentPadding: EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 12,
                  ),
                  enabledBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.all(
                      Radius.circular(EasySubwayRadius.control),
                    ),
                    borderSide: BorderSide(
                      color: EasySubwayAccessibleColors.line,
                    ),
                  ),
                  focusedBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.all(
                      Radius.circular(EasySubwayRadius.control),
                    ),
                    borderSide: BorderSide(
                      color: EasySubwayAccessibleColors.primary,
                    ),
                  ),
                ),
              ),
            ),
            Expanded(
              child: options.isEmpty
                  ? const Center(
                      child: Text(
                        '검색 결과가 없어요.',
                        style: TextStyle(
                          color: EasySubwayAccessibleColors.secondaryText,
                          fontSize: 16,
                        ),
                      ),
                    )
                  : ListView.separated(
                      padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
                      itemCount: options.length,
                      separatorBuilder: (_, _) => const Divider(
                        height: 1,
                        color: EasySubwayAccessibleColors.line,
                      ),
                      itemBuilder: (context, index) {
                        final option = options[index];
                        final selected = _excluded.contains(option.key);
                        return Semantics(
                          label: '${option.label}, ${selected ? '제외' : '포함'}',
                          checked: selected,
                          button: true,
                          onTap: () => _toggle(option.key),
                          child: ExcludeSemantics(
                            child: InkWell(
                              key: Key('excludedLine-${option.key}'),
                              onTap: () => _toggle(option.key),
                              child: ConstrainedBox(
                                constraints: const BoxConstraints(
                                  minHeight: EasySubwayTouchTarget.general,
                                ),
                                child: Row(
                                  children: [
                                    Expanded(
                                      child: Text(
                                        option.label,
                                        style: TextStyle(
                                          color:
                                              EasySubwayAccessibleColors.text,
                                          fontSize: 17,
                                          fontWeight: selected
                                              ? EasySubwayFontWeight.emphasis
                                              : EasySubwayFontWeight.regular,
                                        ),
                                      ),
                                    ),
                                    Checkbox(
                                      key: Key(
                                        'excludedLineCheckbox-${option.key}',
                                      ),
                                      value: selected,
                                      onChanged: (_) => _toggle(option.key),
                                      activeColor:
                                          EasySubwayAccessibleColors.primary,
                                    ),
                                  ],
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
    );
  }
}
