part of 'network_map_chrome_controls.dart';

class NetworkMapBottomAdBanner extends StatelessWidget {
  const NetworkMapBottomAdBanner({required this.slot, super.key});

  final Widget slot;

  @override
  Widget build(BuildContext context) {
    final bannerSlot = slot;
    if (bannerSlot is CollapsibleBannerSlot &&
        (bannerSlot as CollapsibleBannerSlot).collapses) {
      return const SizedBox.shrink();
    }
    return SafeArea(top: false, child: slot);
  }
}

class NetworkMapLookupToast extends StatelessWidget {
  const NetworkMapLookupToast({required this.message, super.key});

  final String message;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      container: true,
      liveRegion: true,
      label: message,
      child: ExcludeSemantics(
        child: Align(
          alignment: Alignment.center,
          child: Material(
            key: const Key('networkMapNearbyLookupMessage'),
            color: const Color(0xE62F3437),
            elevation: 0,
            borderRadius: BorderRadius.circular(8),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
              child: Text(
                message,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                textAlign: TextAlign.center,
                style: const TextStyle(
                  color: EasySubwayAccessibleColors.interactionOnPrimary,
                  fontSize: EasySubwayTypography.body,
                  fontWeight: EasySubwayFontWeight.regular,
                  height: 1.2,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class NetworkMapZoomControls extends StatelessWidget {
  const NetworkMapZoomControls({
    required this.onZoomIn,
    required this.onZoomOut,
    super.key,
  });

  final VoidCallback onZoomIn;
  final VoidCallback onZoomOut;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final palette = EasySubwayPalette.of(context);
    Widget zoomButton({
      required Key buttonKey,
      required String semanticsLabel,
      required VoidCallback onTap,
      required Widget icon,
    }) {
      return Semantics(
        button: true,
        label: semanticsLabel,
        onTap: onTap,
        child: ExcludeSemantics(
          child: Material(
            key: buttonKey,
            color: palette.surfaceDefault,
            elevation: 0,
            shape: CircleBorder(
              side: BorderSide(color: palette.borderSubtle, width: 1),
            ),
            child: InkWell(
              customBorder: const CircleBorder(),
              onTap: onTap,
              child: SizedBox(
                width: EasySubwayTouchTarget.iconOnly,
                height: EasySubwayTouchTarget.iconOnly,
                child: Center(child: icon),
              ),
            ),
          ),
        ),
      );
    }

    return Column(
      key: const Key('networkMapZoomControls'),
      mainAxisSize: MainAxisSize.min,
      children: [
        zoomButton(
          buttonKey: const Key('networkMapZoomInButton'),
          semanticsLabel: l10n.networkMapZoomInSemantics,
          onTap: onZoomIn,
          icon: AppSvgIcon.tabler(
            'plus',
            size: 20,
            color: palette.contentSecondary,
          ),
        ),
        const SizedBox(height: 6),
        zoomButton(
          buttonKey: const Key('networkMapZoomOutButton'),
          semanticsLabel: l10n.networkMapZoomOutSemantics,
          onTap: onZoomOut,
          icon: SizedBox(
            width: 14,
            height: 2,
            child: ColoredBox(color: palette.contentSecondary),
          ),
        ),
      ],
    );
  }
}

class NetworkMapCurrentLocationButton extends StatelessWidget {
  const NetworkMapCurrentLocationButton({required this.onTap, super.key});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: context.l10n.networkMapCurrentLocationSemantics,
      onTap: onTap,
      child: ExcludeSemantics(
        child: Material(
          key: const Key('nearbyStationButton'),
          color: EasySubwayPalette.of(context).surfaceDefault,
          elevation: 0,
          shape: CircleBorder(
            side: BorderSide(
              color: EasySubwayPalette.of(context).borderSubtle,
              width: 1,
            ),
          ),
          child: InkWell(
            customBorder: const CircleBorder(),
            onTap: onTap,
            child: SizedBox(
              width: 56,
              height: 56,
              child: Center(
                child: AppSvgIcon.tabler(
                  'current-location',
                  size: 24,
                  color: EasySubwayPalette.of(context).contentSecondary,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class NetworkMapSearchEntryButton extends StatelessWidget {
  const NetworkMapSearchEntryButton({required this.onTap, super.key});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: context.l10n.searchHint,
      onTap: onTap,
      child: ExcludeSemantics(
        // 입력 필드처럼 보이되 탭 시 어떤 ink 하이라이트/사각형도 뜨지 않게
        // GestureDetector로 처리한다(InkWell의 transparent color로는 상위
        // Material에 사각형이 남을 수 있음). 탭하면 조용히 검색 화면으로 전환. #1933
        child: GestureDetector(
          key: const Key('stationSearchButton'),
          behavior: HitTestBehavior.opaque,
          onTap: onTap,
          child: LayoutBuilder(
            builder: (context, constraints) {
              final compact = constraints.maxWidth < 72;
              // 실기기(Android 16 비선형 배율) 실측: 17sp는 1.0x=17.0px,
              // 1.3x=20.9px, 1.5x=23.5px다. 1.0x는 기존 한 줄을 유지하고
              // 1.3x부터 두 줄로 전체 문구를 보여 준다.
              final isScaledUp =
                  MediaQuery.textScalerOf(context).scale(17) > 18;
              return ConstrainedBox(
                constraints: const BoxConstraints(
                  minHeight: EasySubwayTouchTarget.general,
                ),
                child: Center(
                  heightFactor: 1.0,
                  child: Container(
                    key: const Key('heroStationSearchButton'),
                    height: isScaledUp
                        ? null
                        : easySubwaySearchFieldVisualHeight,
                    constraints: isScaledUp
                        ? const BoxConstraints(
                            minHeight: easySubwaySearchFieldVisualHeight,
                          )
                        : null,
                    decoration: BoxDecoration(
                      color: EasySubwayPalette.of(context).searchFieldSurface,
                      border: Border.all(
                        color: easySubwaySearchFieldBorderColor(
                          EasySubwayPalette.of(context),
                        ),
                        width: easySubwaySearchFieldBorderWidth,
                      ),
                      borderRadius: easySubwaySearchFieldRadius,
                    ),
                    padding: EdgeInsets.symmetric(
                      horizontal: compact
                          ? 0
                          : easySubwaySearchFieldHorizontalPadding,
                      vertical: compact || !isScaledUp ? 0 : 6,
                    ),
                    child: compact
                        ? const SizedBox.shrink()
                        : Row(
                            children: [
                              AppSvgIcon.tabler(
                                'search',
                                size: easySubwaySearchFieldIconSize,
                                color: EasySubwayPalette.of(context).iconMuted,
                              ),
                              const SizedBox(
                                width: easySubwaySearchFieldIconGap,
                              ),
                              Expanded(
                                child: Text(
                                  context.l10n.searchHint,
                                  maxLines: isScaledUp ? 2 : 1,
                                  softWrap: isScaledUp,
                                  overflow: isScaledUp
                                      ? TextOverflow.visible
                                      : TextOverflow.ellipsis,
                                  style: easySubwaySearchFieldHintStyle(
                                    EasySubwayPalette.of(context),
                                  ),
                                ),
                              ),
                            ],
                          ),
                  ),
                ),
              );
            },
          ),
        ),
      ),
    );
  }
}
