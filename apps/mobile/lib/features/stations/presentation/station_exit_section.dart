import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/external/kakao_map_launcher.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/line_mark.dart';
import '../../../design_tokens.dart';
import '../domain/station_models.dart';
import 'station_exit_card.dart';
import 'station_exit_map_preview.dart';
import 'station_exit_map_target.dart';

typedef StationExitMapPreviewBuilder =
    Widget Function({
      required StationDetail station,
      required List<StationExitInfo> exits,
      required String selectedExitId,
      required VoidCallback onOpenSelected,
    });

/// 상용 지하철 서비스와 같은 출구정보 섹션.
///
/// 미니 지도(우하단 확대 버튼), 지도 아래 `◀ ① 번 출구 ▾ ▶` 선택기, 선택한
/// 출구의 정보(주변 시설 문장, 가까운 하차문)를 차례로 둔다.
class StationExitSection extends StatefulWidget {
  const StationExitSection({
    required this.station,
    required this.exits,
    this.facilities = const [],
    this.mapLauncher = const UrlLauncherKakaoMapLauncher(),
    this.mapPreviewBuilder,
    super.key,
  }) : assert(exits.length > 0);

  final StationDetail station;
  final List<StationExitInfo> exits;
  final List<StationFacilityInfo> facilities;
  final KakaoMapLauncher mapLauncher;
  final StationExitMapPreviewBuilder? mapPreviewBuilder;

  @override
  State<StationExitSection> createState() => _StationExitSectionState();
}

class _StationExitSectionState extends State<StationExitSection> {
  int _selectedIndex = 0;

  @override
  void didUpdateWidget(covariant StationExitSection oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.station.id != widget.station.id ||
        !listEquals(
          oldWidget.exits.map((exit) => exit.id).toList(),
          widget.exits.map((exit) => exit.id).toList(),
        )) {
      _selectedIndex = 0;
    }
  }

  @override
  Widget build(BuildContext context) {
    final selectedExit = widget.exits[_selectedIndex];
    final previewBuilder = widget.mapPreviewBuilder;
    final showPreview = canShowStationExitMapPreview(
      station: widget.station,
      exits: widget.exits,
    );

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (showPreview) ...[
          Stack(
            children: [
              SizedBox(
                width: double.infinity,
                // 지도 미리보기를 못 여는 안내 패널은 큰 글자에서 내용만큼 자라도록
                // 높이를 고정하지 않고 최소 높이만 둔다.
                child: ConstrainedBox(
                  constraints: const BoxConstraints(
                    minWidth: double.infinity,
                    minHeight: 144,
                  ),
                  child: Builder(
                    builder: (context) {
                      void openSelected() => _openSelectedExit(context);
                      return previewBuilder != null
                          ? previewBuilder(
                              station: widget.station,
                              exits: widget.exits,
                              selectedExitId: selectedExit.id,
                              onOpenSelected: openSelected,
                            )
                          : StationExitMapPreview(
                              station: widget.station,
                              exits: widget.exits,
                              selectedExitId: selectedExit.id,
                              onOpenSelected: openSelected,
                            );
                    },
                  ),
                ),
              ),
              Positioned(
                bottom: 8,
                right: 8,
                child: Semantics(
                  container: true,
                  button: true,
                  label: context.l10n.stationExitMapExpandSemantics(
                    selectedExit.displayNameOf(context.l10n),
                  ),
                  excludeSemantics: true,
                  onTap: () => _openSelectedExit(context),
                  child: SizedBox(
                    width: EasySubwayTouchTarget.iconOnly,
                    height: EasySubwayTouchTarget.iconOnly,
                    child: Material(
                      type: MaterialType.transparency,
                      child: InkWell(
                        key: const Key('stationExitMapExpandButton'),
                        customBorder: const CircleBorder(),
                        splashColor: Colors.transparent,
                        highlightColor: Colors.transparent,
                        splashFactory: NoSplash.splashFactory,
                        onTap: () => _openSelectedExit(context),
                        child: Center(
                          child: Material(
                            color: EasySubwayPalette.of(context).surface,
                            shape: CircleBorder(
                              side: BorderSide(
                                color: EasySubwayPalette.of(context).line,
                              ),
                            ),
                            elevation: 1,
                            // 참조 앱 확대 버튼 실측(115px≈44dp)에 맞춘 보이는 원.
                            child: SizedBox(
                              key: const Key('stationExitMapExpandCircle'),
                              width: 44,
                              height: 44,
                              child: Center(
                                child: AppSvgIcon(
                                  'assets/icons/station_map_view.svg',
                                  size: 24,
                                  color: EasySubwayPalette.of(
                                    context,
                                  ).secondaryText,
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
          const SizedBox(height: 12),
        ],
        _ExitSelector(
          exits: widget.exits,
          selectedIndex: _selectedIndex,
          onSelect: _select,
        ),
        const SizedBox(height: EasySubwaySpacing.md),
        StationExitCard(
          key: ValueKey(selectedExit.id),
          exit: selectedExit,
          verifiedAccessFacilities: [
            for (final facility in widget.facilities)
              if (facility.exitId.trim().isNotEmpty &&
                  facility.exitId.trim() == selectedExit.id &&
                  (facility.type == 'ELEVATOR' ||
                      facility.type == 'WHEELCHAIR_LIFT'))
                facility,
          ],
        ),
      ],
    );
  }

  void _select(int index) {
    if (index < 0 || index >= widget.exits.length || index == _selectedIndex) {
      return;
    }
    setState(() => _selectedIndex = index);
  }

  Future<void> _openSelectedExit(BuildContext context) async {
    final mapTarget = stationExitMapTarget(
      station: widget.station,
      exit: widget.exits[_selectedIndex],
      l10n: context.l10n,
    );
    if (mapTarget == null) {
      return;
    }
    final messenger = ScaffoldMessenger.of(context);
    final result = await widget.mapLauncher.openLook(mapTarget.target);
    if (!context.mounted) {
      return;
    }
    final l10n = context.l10n;
    final message = switch (result) {
      KakaoMapLaunchResult.app ||
      KakaoMapLaunchResult.web => l10n.stationExitMapOpened,
      KakaoMapLaunchResult.copied => l10n.stationExitCoordinatesCopied,
      KakaoMapLaunchResult.failed => l10n.stationExitMapOpenFailed,
    };
    messenger.showSnackBar(SnackBar(content: Text(message)));
  }
}

/// 상용 지하철 서비스의 `◀ ① 번 출구 ▾ ▶` 선택기. 가운데를 누르면 출구 목록을
/// 열고, 양쪽 버튼은 이전·다음 출구로 옮긴다. 처음과 끝에서는 그쪽 버튼이 꺼진다.
class _ExitSelector extends StatelessWidget {
  const _ExitSelector({
    required this.exits,
    required this.selectedIndex,
    required this.onSelect,
  });

  final List<StationExitInfo> exits;
  final int selectedIndex;
  final ValueChanged<int> onSelect;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final shape = RoundedRectangleBorder(
      side: BorderSide(color: colors.line),
      borderRadius: const BorderRadius.all(
        Radius.circular(EasySubwayRadius.control),
      ),
    );
    final labelStyle = TextStyle(
      fontSize: EasySubwayTypography.section,
      fontWeight: EasySubwayFontWeight.emphasis,
      color: colors.ink,
    );
    final l10n = context.l10n;
    final exit = exits[selectedIndex];
    final hasPrevious = selectedIndex > 0;
    final hasNext = selectedIndex < exits.length - 1;
    return Material(
      key: const Key('stationExitSelector'),
      color: colors.scaffold,
      shape: shape,
      clipBehavior: Clip.antiAlias,
      child: IntrinsicHeight(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            IconButton(
              tooltip: context.l10n.stationExitPrevious,
              onPressed: hasPrevious ? () => onSelect(selectedIndex - 1) : null,
              style: IconButton.styleFrom(
                foregroundColor: EasySubwayPalette.of(context).secondaryText,
              ),
              icon: const AppSvgIcon(
                'assets/icons/station_chevron_left.svg',
                size: 24,
              ),
            ),
            VerticalDivider(
              width: 1,
              color: EasySubwayPalette.of(context).borderSubtle,
            ),
            Expanded(
              child: MenuAnchor(
                menuChildren: [
                  for (final (index, item) in exits.indexed)
                    MenuItemButton(
                      onPressed: () => onSelect(index),
                      child: Text(item.displayNameOf(l10n)),
                    ),
                ],
                builder: (context, controller, _) => Semantics(
                  container: true,
                  button: true,
                  label: l10n.stationExitListSemantics(
                    exit.displayNameOf(l10n),
                  ),
                  excludeSemantics: true,
                  onTap: controller.open,
                  child: InkWell(
                    key: const Key('stationExitSelectorCurrent'),
                    onTap: controller.open,
                    child: Container(
                      constraints: const BoxConstraints(
                        minHeight: EasySubwayTouchTarget.iconOnly,
                      ),
                      alignment: Alignment.center,
                      padding: const EdgeInsets.symmetric(
                        vertical: EasySubwaySpacing.sm,
                      ),
                      child: Wrap(
                        alignment: WrapAlignment.center,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        spacing: 2,
                        children: [
                          _ExitNumberBadge(number: exit.exitNumber),
                          Text(
                            context.l10n.stationExitNumberSuffix,
                            style: labelStyle,
                          ),
                          AppSvgIcon(
                            'assets/icons/station_caret_down.svg',
                            size: 10,
                            color: EasySubwayPalette.of(context).secondaryText,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
            VerticalDivider(
              width: 1,
              color: EasySubwayPalette.of(context).borderSubtle,
            ),
            IconButton(
              tooltip: context.l10n.stationExitNext,
              onPressed: hasNext ? () => onSelect(selectedIndex + 1) : null,
              style: IconButton.styleFrom(
                foregroundColor: EasySubwayPalette.of(context).secondaryText,
              ),
              icon: const AppSvgIcon(
                'assets/icons/station_chevron_right.svg',
                size: 24,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// 출구 번호 원. 지도 미리보기의 선택 출구 표시와 같은 색이다. 원 안 숫자는 노선
/// 마크처럼 정해진 배율까지만 키우고, 원 크기도 같은 배율로 맞춰 숫자가 원을
/// 벗어나지 않게 한다. 옆의 `번 출구`는 기기 배율을 그대로 따른다.
class _ExitNumberBadge extends StatelessWidget {
  const _ExitNumberBadge({required this.number});

  final String number;

  static const _diameter = 16.0;

  @override
  Widget build(BuildContext context) {
    final scaler = MediaQuery.textScalerOf(
      context,
    ).clamp(maxScaleFactor: lineMarkFixedChromeMaxTextScale);
    final side = scaler.scale(_diameter);
    return Container(
      width: side,
      height: side,
      decoration: const ShapeDecoration(
        color: EasySubwayExitBadgeColors.fill,
        shape: CircleBorder(
          side: BorderSide(color: EasySubwayExitBadgeColors.border),
        ),
      ),
      alignment: Alignment.center,
      child: FittedBox(
        fit: BoxFit.scaleDown,
        child: Text(
          number,
          maxLines: 1,
          textScaler: scaler,
          style: const TextStyle(
            fontSize: EasySubwayTypography.micro,
            fontWeight: EasySubwayFontWeight.emphasis,
            color: EasySubwayExitBadgeColors.ink,
          ),
        ),
      ),
    );
  }
}
