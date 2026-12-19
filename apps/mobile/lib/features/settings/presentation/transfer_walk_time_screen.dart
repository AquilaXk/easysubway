import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/selectable_option_row.dart';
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
    return Scaffold(
      key: const Key('transferWalkTimeScreen'),
      backgroundColor: EasySubwayAccessibleColors.scaffoldSurface,
      appBar: AppBar(
        key: const Key('transferWalkTimeAppBar'),
        title: const Text(
          '환승 도보 시간',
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
          key: const Key('transferWalkTimeBackButton'),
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
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
          children: [
            for (final pace in const [
              WalkingPace.slow,
              WalkingPace.standard,
              WalkingPace.fast,
            ])
              Builder(
                builder: (context) {
                  final speed = walkingPaceSpeedKmh(pace);
                  return AccessibleSelectableOptionRow(
                    controlKey: Key('transferWalkSpeed-$speed'),
                    svgIconName: walkingPaceSvgIcon(pace),
                    title: walkingPaceSpeedLabel(pace),
                    description: walkingPaceDisplayName(pace),
                    showDescription: true,
                    selected: _speedKmh == speed,
                    onTap: () => _select(speed),
                  );
                },
              ),
          ],
        ),
      ),
    );
  }
}
