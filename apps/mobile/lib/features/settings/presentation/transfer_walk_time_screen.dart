import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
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
  static const _introText =
      '내 걸음 속도에 맞는 환승 도보 시간을 선택해 주세요. '
      '선택된 걸음을 반영하여 환승 도보 시간을 안내합니다.';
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
    return Scaffold(
      key: const Key('transferWalkTimeScreen'),
      backgroundColor: EasySubwayAccessibleColors.scaffoldSurface,
      appBar: AppBar(
        key: const Key('transferWalkTimeAppBar'),
        centerTitle: true,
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
          padding: EdgeInsets.zero,
          children: [
            const Padding(
              padding: EdgeInsets.fromLTRB(16, 14, 16, 14),
              child: Text(
                _introText,
                style: TextStyle(
                  color: EasySubwayAccessibleColors.secondaryText,
                  fontSize: 14,
                  height: 1.5,
                ),
              ),
            ),
            for (var index = 0; index < _paces.length; index++) ...[
              if (index > 0)
                const Divider(
                  height: 1,
                  thickness: 1,
                  color: EasySubwayAccessibleColors.line,
                ),
              _buildPaceRow(_paces[index]),
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildPaceRow(WalkingPace pace) {
    final speed = walkingPaceSpeedKmh(pace);
    final speedLabel = walkingPaceSpeedLabel(pace);
    final displayName = walkingPaceDisplayName(pace);
    final selected = _speedKmh == speed;
    return Semantics(
      key: Key('transferWalkSpeed-$speed'),
      button: true,
      selected: selected,
      label: '$displayName, $speedLabel',
      onTap: () => _select(speed),
      child: ExcludeSemantics(
        child: Material(
          color: EasySubwayAccessibleColors.surface,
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
                                  ? EasySubwayAccessibleColors.primary
                                  : EasySubwayAccessibleColors.text,
                              fontSize: 17,
                              fontWeight: selected
                                  ? EasySubwayFontWeight.emphasis
                                  : EasySubwayFontWeight.regular,
                            ),
                          ),
                          Text(
                            speedLabel,
                            style: const TextStyle(
                              color: EasySubwayAccessibleColors.mutedText,
                              fontSize: 15,
                              fontWeight: EasySubwayFontWeight.regular,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    if (selected)
                      const AppSvgIcon.tabler(
                        'check',
                        size: 22,
                        color: EasySubwayAccessibleColors.primary,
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
