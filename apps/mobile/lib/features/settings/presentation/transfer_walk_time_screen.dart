import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../app/app_components.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../mobility_profile/mobility_preset_labels.dart';

class TransferWalkTimeScreen extends StatefulWidget {
  const TransferWalkTimeScreen({
    required this.initialSpeedKmh,
    required this.onChanged,
    super.key,
  });

  final double initialSpeedKmh;
  final Future<bool> Function(double speedKmh) onChanged;

  @override
  State<TransferWalkTimeScreen> createState() => _TransferWalkTimeScreenState();
}

class _TransferWalkTimeScreenState extends State<TransferWalkTimeScreen> {
  static const _paces = <WalkingPace>[
    WalkingPace.fast,
    WalkingPace.standard,
    WalkingPace.slow,
  ];

  late double _speedKmh;
  bool _isSaving = false;

  @override
  void initState() {
    super.initState();
    _speedKmh = widget.initialSpeedKmh;
  }

  Future<void> _select(double speedKmh) async {
    if (_isSaving || _speedKmh == speedKmh) {
      return;
    }
    final previous = _speedKmh;
    setState(() {
      _speedKmh = speedKmh;
      _isSaving = true;
    });
    final success = await widget.onChanged(speedKmh);
    if (!mounted) {
      return;
    }
    setState(() {
      if (!success) {
        _speedKmh = previous;
      }
      _isSaving = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Scaffold(
      key: const Key('transferWalkTimeScreen'),
      backgroundColor: EasySubwayPalette.of(context).scaffoldSurface,
      appBar: easySubwayPageAppBar(
        context,
        key: const Key('transferWalkTimeAppBar'),
        title: l10n.settingsTransferWalkTime,
        backButtonKey: const Key('transferWalkTimeBackButton'),
      ),
      body: SafeArea(
        child: ListView(
          padding: EdgeInsets.zero,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
              child: Text(
                l10n.transferWalkTimeIntro,
                style: TextStyle(
                  color: EasySubwayPalette.of(context).secondaryText,
                  fontSize: EasySubwayTypography.bodySmall,
                  height: 1.5,
                ),
              ),
            ),
            for (var index = 0; index < _paces.length; index++) ...[
              if (index > 0)
                Divider(
                  height: 1,
                  thickness: 1,
                  color: EasySubwayPalette.of(context).line,
                ),
              _buildPaceRow(context, l10n, _paces[index]),
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildPaceRow(
    BuildContext context,
    AppLocalizations l10n,
    WalkingPace pace,
  ) {
    final speed = walkingPaceSpeedKmh(pace);
    final speedLabel = walkingPaceSpeedLabel(pace);
    final displayName = localizedWalkingPaceDisplayName(l10n, pace);
    final selected = _speedKmh == speed;
    return Semantics(
      key: Key('transferWalkSpeed-$speed'),
      button: true,
      selected: selected,
      label: '$displayName, $speedLabel',
      onTap: () => _select(speed),
      child: ExcludeSemantics(
        child: Material(
          color: EasySubwayPalette.of(context).surface,
          child: InkWell(
            onTap: () => _select(speed),
            child: ConstrainedBox(
              constraints: const BoxConstraints(
                minHeight: EasySubwayTouchTarget.general,
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 12,
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Wrap(
                        crossAxisAlignment: WrapCrossAlignment.center,
                        spacing: 8,
                        runSpacing: 2,
                        children: [
                          Text(
                            displayName,
                            style: TextStyle(
                              color: selected
                                  ? EasySubwayPalette.of(context).primary
                                  : EasySubwayPalette.of(context).text,
                              fontSize: EasySubwayTypography.title,
                              fontWeight: selected
                                  ? EasySubwayFontWeight.emphasis
                                  : EasySubwayFontWeight.regular,
                            ),
                          ),
                          Text(
                            speedLabel,
                            style: TextStyle(
                              color: EasySubwayPalette.of(context).mutedText,
                              fontSize: EasySubwayTypography.body,
                              fontWeight: EasySubwayFontWeight.regular,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    if (selected)
                      AppSvgIcon.tabler(
                        'check',
                        size: 22,
                        color: EasySubwayPalette.of(context).primary,
                      )
                    else
                      const SizedBox(width: 22),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
