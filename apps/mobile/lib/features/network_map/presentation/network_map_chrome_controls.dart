import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart' show CustomSemanticsAction;
import 'package:flutter/services.dart';

import '../../../accessible_design.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/l10n/region_name_l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../search_field.dart';
import '../../route_draft/domain/route_draft.dart';
import '../domain/network_map_models.dart';
import '../../../core/ui/route_role_dot.dart';
import '../../../core/ui/region_menu.dart';
import 'network_map_overlay_inset.dart';

part 'network_map_chrome_overlays.dart';
part 'network_map_route_draft_field.dart';

String _routeSlotLabel(BuildContext context, RouteDraftSlot slot) {
  final l10n = context.l10n;
  return switch (slot) {
    RouteDraftSlot.origin => l10n.searchSlotOrigin,
    RouteDraftSlot.waypoint => l10n.searchSlotWaypoint,
    RouteDraftSlot.destination => l10n.searchSlotDestination,
  };
}

String _routeSlotShortLabel(BuildContext context, RouteDraftSlot slot) {
  final l10n = context.l10n;
  return switch (slot) {
    RouteDraftSlot.origin => l10n.networkMapRouteSlotOrigin,
    RouteDraftSlot.waypoint => l10n.networkMapRouteSlotWaypoint,
    RouteDraftSlot.destination => l10n.networkMapRouteSlotDestination,
  };
}

/// 테스트 전용: [NetworkMapChrome]가 build될 때마다 증가한다. 검색 중 키
/// 입력이 지도 chrome 전체를 재빌드하지 않는지 검증할 때만 읽는다.
@visibleForTesting
int debugNetworkMapChromeBuildCount = 0;

/// 경로 입력 칸 한 줄의 높이. 시각 박스(40dp)는 이 줄 안에서 가운데에 그려지고,
/// 버튼·입력 영역은 줄 높이만큼 눌려 최소 터치 영역(48dp)을 채운다.
const _draftRowHeight = EasySubwayTouchTarget.iconOnly;

/// 역할 점 좌우 여백.
const _roleDotInset = 12.0;

class NetworkMapChrome extends StatefulWidget {
  const NetworkMapChrome({
    required this.topBar,
    required this.disruptionBanner,
    required this.searchMode,
    required this.searchBody,
    required this.nearbyPanelVisible,
    required this.nearbyPanelExpanded,
    required this.nearbyPanel,
    required this.nearbyLookupMessage,
    this.reserveBottomSafeArea = false,
    this.hideFloatingControls = false,
    required this.onCurrentLocationTap,
    this.onZoomIn,
    this.onZoomOut,
    required this.child,
    this.lineStrip,
    super.key,
  });

  final Widget topBar;

  /// 상단바 바로 아래 노선 줄. 노선도를 아직 불러오지 못했으면 null이다.
  final Widget? lineStrip;
  final Widget? disruptionBanner;
  final bool searchMode;
  final Widget? searchBody;
  final bool nearbyPanelVisible;
  final bool nearbyPanelExpanded;
  final Widget nearbyPanel;
  final String? nearbyLookupMessage;

  /// 하단 광고 슬롯이 접혀(release) `Scaffold.bottomNavigationBar`가 0px일 때도
  /// `viewPadding.bottom` 시스템 안전영역을 유지해 하단 역명·출처·버튼 잘림을 막는다.
  final bool reserveBottomSafeArea;

  /// 역 말풍선/액션 시트가 열려 있으면 우측 확대·현위치 버튼을 숨긴다.
  /// 큰 글자에서 말풍선·시트와 버튼이 겹치거나 액션을 가리지 않게 한다.
  final bool hideFloatingControls;
  final VoidCallback onCurrentLocationTap;
  final VoidCallback? onZoomIn;
  final VoidCallback? onZoomOut;
  final Widget child;

  @override
  State<NetworkMapChrome> createState() => _NetworkMapChromeState();
}

class _NetworkMapChromeState extends State<NetworkMapChrome> {
  /// 지도 위를 덮는 상단바 + 알림 바 묶음의 측정 높이. 측정 전에는 null이다.
  ///
  /// 측정값은 레이아웃이 끝난 뒤 setState로 반영되므로 지도는 한 프레임 늦게 알게
  /// 된다. 같은 프레임에 반영하려면 지도 build가 레이아웃 결과에 의존해야 해서
  /// 지도 전체를 레이아웃 단계로 옮겨야 한다. 핀이 가려지는 프레임은 사용자가 핀을
  /// 지정한 직후(또는 오버레이가 커진 직후)의 한두 프레임뿐이라 이 지연은 받아들인다.
  /// 첫 측정 전에는 지도가 초기 카메라를 정하지 않고 기다린다(측정 전 상태를 그대로 전달).
  double? _overlayHeight;
  double? _bottomPanelHeight;

  void _onOverlayHeight(double height) {
    if (mounted && height != _overlayHeight) {
      setState(() => _overlayHeight = height);
    }
  }

  void _onBottomPanelHeight(double height) {
    if (mounted && height != _bottomPanelHeight) {
      setState(() => _bottomPanelHeight = height);
    }
  }

  /// 노선 줄은 노선도를 불러온 프레임에 지도와 함께 나타난다. 이전 측정값을 그대로 두면
  /// 지도가 노선 줄 높이를 빼고 초기 카메라를 정하므로, 다시 잴 때까지 측정 전으로 둔다.
  @override
  void didUpdateWidget(NetworkMapChrome oldWidget) {
    super.didUpdateWidget(oldWidget);
    if ((oldWidget.lineStrip == null) != (widget.lineStrip == null)) {
      _overlayHeight = null;
    }
    if (!widget.nearbyPanelVisible ||
        widget.nearbyPanelExpanded ||
        widget.searchMode) {
      _bottomPanelHeight = null;
    }
  }

  // design_tokens의 간격(lg 16, sm 8)과 같은 값. 이 파일은 경로 역할색을 품은
  // design_tokens를 직접 가져오지 않는다(network_map_chrome_controls_test).
  static const _floatingControlGap = 16.0;
  static const _toastGap = 8.0;

  Widget _rightControlCluster() {
    final onZoomIn = widget.onZoomIn;
    final onZoomOut = widget.onZoomOut;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        if (onZoomIn != null && onZoomOut != null) ...[
          NetworkMapZoomControls(onZoomIn: onZoomIn, onZoomOut: onZoomOut),
          const SizedBox(height: _toastGap),
        ],
        NetworkMapCurrentLocationButton(onTap: widget.onCurrentLocationTap),
      ],
    );
  }

  /// 접힌 시트 위에 쌓는 안내 토스트와 줌·현재 위치 버튼.
  List<Widget> _floatingControls() {
    final message = widget.nearbyLookupMessage;
    return [
      if (message != null) ...[
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 24),
          child: NetworkMapLookupToast(message: message),
        ),
        const SizedBox(height: _toastGap),
      ],
      Align(
        alignment: Alignment.centerRight,
        child: Padding(
          padding: const EdgeInsets.only(right: 20),
          child: _rightControlCluster(),
        ),
      ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    debugNetworkMapChromeBuildCount++;
    final mediaPadding = MediaQuery.paddingOf(context);
    final viewPadding = MediaQuery.viewPaddingOf(context);
    final topPadding = mediaPadding.top;
    final bottomSafePadding = widget.reserveBottomSafeArea
        ? math.max(mediaPadding.bottom, viewPadding.bottom)
        : mediaPadding.bottom;
    final inSearchMode = widget.searchMode && widget.searchBody != null;
    final searchTopBarHeight = _scaledSearchTopBarHeight(context);
    // 지도를 상단바 아래로 약간 겹쳐 그리면, 구분선·짧은 드롭이 흰 배경이 아니라
    // 노선 색 위에 앉아 닿는 부위가 하얗게 끊기지 않는다.
    const mapUnderTopBarPx = 10.0;
    // 검색 모드는 상단바와 1px 구분선 바로 아래에서 결과 목록이 시작한다.
    final mapTop = inSearchMode
        ? topPadding + searchTopBarHeight + easySubwaySearchBarDividerHeight
        : topPadding + easySubwayTopBarContentHeight - mapUnderTopBarPx;
    // 지도는 mapTop에서 시작하지만 오버레이는 측정 높이만큼 그 위를 덮는다. 그 차이가
    // 지도 본문에서 가려지는 높이다.
    final overlayHeight = _overlayHeight;
    final mapInset = overlayHeight == null
        ? const NetworkMapTopInsetUnmeasured()
        : NetworkMapTopInsetMeasured(math.max(0.0, overlayHeight - mapTop));
    final mapBottom = (!inSearchMode && !widget.nearbyPanelVisible)
        ? bottomSafePadding
        : 0.0;
    final bottomInset = inSearchMode
        ? 0.0
        : (widget.nearbyPanelVisible && !widget.nearbyPanelExpanded)
        ? math.max(_bottomPanelHeight ?? 0.0, bottomSafePadding)
        : 0.0;
    return Stack(
      clipBehavior: Clip.none,
      children: [
        Positioned.fill(
          top: mapTop,
          bottom: mapBottom,
          // ClipRect를 쓰면 가장자리 draft 핀의 soft drop·✕가 잘린다.
          child: inSearchMode
              ? widget.searchBody!
              : NetworkMapObscuredTop(
                  inset: mapInset,
                  child: NetworkMapObscuredBottom(
                    height: bottomInset,
                    child: widget.child,
                  ),
                ),
        ),
        // 상단바는 경로 입력 칸 수에 따라 1~3줄로 높이가 달라진다. 알림 바는 고정
        // 오프셋 대신 같은 열에서 상단바 실제 높이 바로 아래에 놓아 입력 칸을 가리지 않는다.
        Positioned(
          left: 0,
          top: 0,
          right: 0,
          child: NetworkMapMeasuredHeight(
            onHeight: _onOverlayHeight,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                widget.topBar,
                if (widget.lineStrip != null && !inSearchMode)
                  widget.lineStrip!,
                if (widget.disruptionBanner != null && !inSearchMode)
                  widget.disruptionBanner!,
              ],
            ),
          ),
        ),
        if (widget.nearbyPanelVisible && !inSearchMode)
          Positioned(
            // 확장 시 상단 검색바까지 덮어 반쯤 열린 슬롭 시트를 막는다.
            left: 0,
            right: 0,
            top: widget.nearbyPanelExpanded ? 0 : null,
            bottom: 0,
            // 접힌 시트는 높이가 방면 카드·글자 배율에 따라 달라, 현재 위치 버튼과
            // 안내 토스트를 고정 오프셋 대신 같은 열에서 시트 바로 위에 쌓는다.
            child: widget.nearbyPanelExpanded
                ? widget.nearbyPanel
                : Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (!widget.hideFloatingControls) ...[
                        ..._floatingControls(),
                        const SizedBox(height: _floatingControlGap),
                      ],
                      NetworkMapMeasuredHeight(
                        onHeight: _onBottomPanelHeight,
                        child: widget.nearbyPanel,
                      ),
                    ],
                  ),
          ),
        if (!widget.nearbyPanelVisible &&
            widget.nearbyLookupMessage != null &&
            !inSearchMode)
          Positioned(
            left: 24,
            right: 24,
            bottom: 132 + bottomSafePadding,
            child: NetworkMapLookupToast(message: widget.nearbyLookupMessage!),
          ),
        if (!widget.nearbyPanelVisible &&
            !inSearchMode &&
            !widget.hideFloatingControls)
          Positioned(
            right: 20,
            bottom: 32 + bottomSafePadding,
            child: _rightControlCluster(),
          ),
      ],
    );
  }
}

double _scaledSearchTopBarHeight(BuildContext context) {
  final scaledFieldHeight = math.max(
    EasySubwayTouchTarget.general,
    MediaQuery.textScalerOf(context).scale(EasySubwayTouchTarget.general),
  );
  return scaledFieldHeight <= EasySubwayTouchTarget.general
      ? easySubwayTopBarContentHeight
      : math.max(easySubwayTopBarContentHeight, scaledFieldHeight + 12);
}

class NetworkMapTopBar extends StatelessWidget {
  const NetworkMapTopBar({
    required this.regions,
    required this.selectedRegion,
    required this.onMenuTap,
    required this.onSearchTap,
    this.searchMode = false,
    this.onSearchBack,
    this.searchQueryController,
    this.searchFocusNode,
    this.onSearchSubmitted,
    this.onSearchClear,
    required this.onRegionSelected,
    required this.routeDraftListenable,
    required this.routeDraft,
    required this.isWaypointRowVisible,
    this.onSwapOriginDestination,
    required this.onOpenWaypointSlot,
    required this.onClearOrigin,
    required this.onClearDestination,
    required this.onClearWaypoint,
    required this.onReorderDraft,
    required this.roleColorForSlot,
    this.onPickOrigin,
    this.onPickDestination,
    this.onPickWaypoint,
    super.key,
  });

  final List<NetworkMapRegion> regions;
  final String selectedRegion;
  final VoidCallback onMenuTap;
  final VoidCallback onSearchTap;
  final bool searchMode;
  final VoidCallback? onSearchBack;
  final TextEditingController? searchQueryController;
  final FocusNode? searchFocusNode;
  final ValueChanged<String>? onSearchSubmitted;
  final VoidCallback? onSearchClear;
  final ValueChanged<String> onRegionSelected;
  final Listenable routeDraftListenable;
  final RouteDraft Function() routeDraft;
  final bool Function() isWaypointRowVisible;
  final VoidCallback? onSwapOriginDestination;
  final VoidCallback onOpenWaypointSlot;
  final VoidCallback onClearOrigin;
  final VoidCallback onClearDestination;
  final VoidCallback onClearWaypoint;
  final void Function(RouteDraftSlot from, RouteDraftSlot to) onReorderDraft;
  final Color Function(RouteDraftSlot slot) roleColorForSlot;
  final VoidCallback? onPickOrigin;
  final VoidCallback? onPickDestination;
  final VoidCallback? onPickWaypoint;

  @override
  Widget build(BuildContext context) {
    if (searchMode) {
      return AnnotatedRegion<SystemUiOverlayStyle>(
        value: SystemUiOverlayStyle.light,
        child: Material(
          key: const Key('networkMapTopBar'),
          color: EasySubwayPalette.of(context).topBarSurface,
          elevation: 0,
          child: EasySubwaySearchBar(
            field: EasySubwaySearchField(
              controller: searchQueryController,
              focusNode: searchFocusNode,
              hintText: context.l10n.searchHint,
              autofocus: true,
              onSubmitted: onSearchSubmitted,
              onClear: onSearchClear,
              pageStyle: true,
            ),
            contentHeight: _scaledSearchTopBarHeight(context),
            separatorKey: const Key('networkMapTopBarDivider'),
            onBack: onSearchBack,
            backButtonKey: const Key('networkMapSearchBackButton'),
          ),
        ),
      );
    }
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.light,
      child: Material(
        key: const Key('networkMapTopBar'),
        color: EasySubwayPalette.of(context).topBarSurface,
        elevation: 0,
        // mapChrome 짧은 드롭이 지도 위로 그려지도록 클립하지 않는다.
        clipBehavior: Clip.none,
        child: Stack(
          clipBehavior: Clip.none,
          children: [
            SafeArea(
              bottom: false,
              // #1933 요구 2: draft가 비면 검색바, 하나라도 차면 출발/도착 2줄 입력으로
              // 상단바 자체가 변신한다. 별도 카드를 아래에 띄우지 않는다.
              child: ListenableBuilder(
                listenable: routeDraftListenable,
                builder: (context, _) {
                  final draft = routeDraft();
                  if (draft.isEmpty) {
                    return _buildSearchRow(context);
                  }
                  return NetworkMapTopBarRouteDraft(
                    key: const Key('networkMapRouteDraftOverlay'),
                    draft: draft,
                    showWaypointRow: isWaypointRowVisible(),
                    onSwapOriginDestination: onSwapOriginDestination,
                    onOpenWaypointSlot: onOpenWaypointSlot,
                    onClearOrigin: onClearOrigin,
                    onClearDestination: onClearDestination,
                    onClearWaypoint: onClearWaypoint,
                    onReorderDraft: onReorderDraft,
                    onPickOrigin: onPickOrigin,
                    onPickDestination: onPickDestination,
                    onPickWaypoint: onPickWaypoint,
                    roleColorForSlot: roleColorForSlot,
                  );
                },
              ),
            ),
            const Positioned(
              left: 0,
              right: 0,
              bottom: 0,
              child: EasySubwayHeaderDivider.mapChrome(
                key: Key('networkMapTopBarDivider'),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildSearchRow(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final currentRegion = localizedRegionName(context.l10n, selectedRegion);
    final availableRegions = regions.isEmpty
        ? const [NetworkMapRegion(name: '수도권')]
        : regions;
    final scaledTopBarHeight = _scaledSearchTopBarHeight(context);
    // 실기기(Android 16 비선형 배율) 실측: 16sp는 1.0x=16.0px,
    // 1.3x=20.2px, 1.5x=23.0px다. 1.3x부터 검색 버튼을 전폭 둘째 줄로 내려
    // 힌트 두 줄이 상단바 높이에 눌리지 않게 한다.
    final isScaledUp = MediaQuery.textScalerOf(context).scale(16) > 18;

    Widget buildRegionDropdown({double maxWidth = 148}) => Builder(
      builder: (regionContext) {
        // 검색 행은 draft가 비었을 때만 렌더되지만, 경로 칸이 생기면
        // 지역 변경을 막고 ▾도 숨긴다(표시명만 유지).
        final canChangeRegion = routeDraft().isEmpty;
        final onRegionTap = canChangeRegion
            ? () => _showRegionMenu(regionContext, availableRegions)
            : null;
        return Semantics(
          key: const Key('mapRegionTabs'),
          container: true,
          button: canChangeRegion,
          label: canChangeRegion
              ? context.l10n.networkMapSearchRegionSemantics(currentRegion)
              : context.l10n.networkMapSearchRegionOnly(currentRegion),
          onTap: onRegionTap,
          child: ConstrainedBox(
            constraints: BoxConstraints(
              minWidth: 48,
              minHeight: 48,
              maxWidth: maxWidth,
            ),
            child: ExcludeSemantics(
              child: InkWell(
                key: const Key('networkMapRegionDropdown'),
                onTap: onRegionTap,
                borderRadius: BorderRadius.circular(8),
                child: Center(
                  widthFactor: 1.0,
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 6,
                      vertical: 8,
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Flexible(
                          child: Text(
                            currentRegion,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              color: colors.topBarForeground,
                              fontSize: EasySubwayTypography.section,
                              fontWeight: EasySubwayFontWeight.emphasis,
                              letterSpacing: -0.2,
                            ),
                          ),
                        ),
                        if (canChangeRegion) ...[
                          const SizedBox(width: 2),
                          AppSvgIcon.tabler(
                            'chevron-down',
                            color: colors.topBarForeground,
                            size: 20,
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );

    final menuButton = IconButton(
      key: const Key('networkMapMenuButton'),
      tooltip: context.l10n.networkMapMenuTooltip,
      onPressed: onMenuTap,
      style: IconButton.styleFrom(
        minimumSize: const Size.square(EasySubwayTouchTarget.general),
        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        padding: EdgeInsets.zero,
      ),
      icon: AppSvgIcon.tabler(
        'menu-2',
        size: 26,
        color: colors.topBarForeground,
      ),
    );

    return LayoutBuilder(
      builder: (context, constraints) {
        final useTwoRows = isScaledUp;
        if (useTwoRows) {
          // 큰 글자(2.0x)에서는 지역/메뉴 1행 + 전폭 검색 버튼 2행으로 나눠
          // '지하철역 검색'이 세로 쪼개지지 않게 한다.
          return Padding(
            padding: const EdgeInsets.fromLTRB(10, 6, 10, 8),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    buildRegionDropdown(maxWidth: 220),
                    const Spacer(),
                    menuButton,
                  ],
                ),
                const SizedBox(height: 6),
                NetworkMapSearchEntryButton(onTap: onSearchTap),
              ],
            ),
          );
        }

        final rowContent = Padding(
          padding: const EdgeInsets.fromLTRB(10, 6, 10, 6),
          child: Row(
            children: [
              buildRegionDropdown(),
              const SizedBox(width: 8),
              Expanded(child: NetworkMapSearchEntryButton(onTap: onSearchTap)),
              const SizedBox(width: 4),
              menuButton,
            ],
          ),
        );
        if (scaledTopBarHeight <= easySubwayTopBarContentHeight) {
          return SizedBox(
            height: easySubwayTopBarContentHeight,
            child: rowContent,
          );
        }
        return ConstrainedBox(
          constraints: BoxConstraints(minHeight: scaledTopBarHeight),
          child: rowContent,
        );
      },
    );
  }

  Future<void> _showRegionMenu(
    BuildContext triggerContext,
    List<NetworkMapRegion> availableRegions,
  ) {
    final l10n = triggerContext.l10n;
    return showEasySubwayRegionMenu(
      triggerContext: triggerContext,
      regions: [
        for (final region in availableRegions)
          EasySubwayRegionMenuItem(
            id: region.name,
            label: localizedRegionName(l10n, region.name),
          ),
      ],
      selectedRegion: selectedRegion,
      onRegionSelected: onRegionSelected,
    );
  }
}

class NetworkMapTopBarRouteDraft extends StatelessWidget {
  const NetworkMapTopBarRouteDraft({
    required this.draft,
    required this.showWaypointRow,
    this.onSwapOriginDestination,
    required this.onOpenWaypointSlot,
    required this.onClearOrigin,
    required this.onClearDestination,
    required this.onClearWaypoint,
    required this.onReorderDraft,
    required this.roleColorForSlot,
    this.onPickOrigin,
    this.onPickDestination,
    this.onPickWaypoint,
    super.key,
  });

  static const _leadingWidth = EasySubwayTouchTarget.general;

  static const _chromeVerticalInset =
      (easySubwayTopBarContentHeight - _draftRowHeight) / 2;

  final RouteDraft draft;
  final bool showWaypointRow;
  final VoidCallback? onSwapOriginDestination;
  final VoidCallback onOpenWaypointSlot;
  final VoidCallback onClearOrigin;
  final VoidCallback onClearDestination;
  final VoidCallback onClearWaypoint;
  final void Function(RouteDraftSlot from, RouteDraftSlot to) onReorderDraft;
  final Color Function(RouteDraftSlot slot) roleColorForSlot;
  final VoidCallback? onPickOrigin;
  final VoidCallback? onPickDestination;
  final VoidCallback? onPickWaypoint;

  @override
  Widget build(BuildContext context) {
    final visibleSlots = <RouteDraftSlot>[
      RouteDraftSlot.origin,
      if (showWaypointRow) RouteDraftSlot.waypoint,
      RouteDraftSlot.destination,
    ];
    List<RouteDraftSlot> targetsFor(RouteDraftSlot slot) =>
        visibleSlots.where((candidate) => candidate != slot).toList();

    final hasOrigin = draft.origin != null;
    final hasDestination = draft.destination != null;
    final canAddWaypoint = !showWaypointRow && (hasOrigin != hasDestination);

    final originField = _NetworkMapRouteDraftField(
      kind: _RouteDraftFieldKind.origin,
      slot: RouteDraftSlot.origin,
      station: draft.origin,
      onClear: onClearOrigin,
      onPick: onPickOrigin,
      reorderTargets: targetsFor(RouteDraftSlot.origin),
      onReorder: onReorderDraft,
      roleColorForSlot: roleColorForSlot,
    );
    final destinationField = _NetworkMapRouteDraftField(
      kind: _RouteDraftFieldKind.destination,
      slot: RouteDraftSlot.destination,
      station: draft.destination,
      onClear: onClearDestination,
      onPick: onPickDestination,
      reorderTargets: targetsFor(RouteDraftSlot.destination),
      onReorder: onReorderDraft,
      roleColorForSlot: roleColorForSlot,
    );

    final fieldRows = <Widget>[
      _draftChromeRow(
        leading: _draftIconButton(
          color: EasySubwayPalette.of(context).topBarForeground,
          key: const Key('networkMapRouteDraftSwapButton'),
          tooltip: context.l10n.networkMapRouteSwapTooltip,
          svgIconName: 'arrows-up-down',
          onPressed: onSwapOriginDestination,
        ),
        field: originField,
      ),
      if (showWaypointRow)
        _draftChromeRow(
          leading: const SizedBox(width: _leadingWidth),
          field: _NetworkMapRouteDraftField(
            kind: _RouteDraftFieldKind.waypoint,
            slot: RouteDraftSlot.waypoint,
            station: draft.waypoint,
            onClear: onClearWaypoint,
            onPick: onPickWaypoint,
            reorderTargets: targetsFor(RouteDraftSlot.waypoint),
            onReorder: onReorderDraft,
            roleColorForSlot: roleColorForSlot,
            showClearWhenEmpty: true,
          ),
        ),
      _draftChromeRow(
        leading: canAddWaypoint
            ? _draftIconButton(
                color: EasySubwayPalette.of(context).topBarForeground,
                key: const Key('networkMapRouteDraftAddWaypoint'),
                tooltip: context.l10n.networkMapRouteAddWaypointTooltip,
                svgIconName: 'plus',
                onPressed: onOpenWaypointSlot,
              )
            : const SizedBox(width: _leadingWidth),
        field: destinationField,
      ),
    ];

    return Padding(
      padding: const EdgeInsets.fromLTRB(
        4,
        _chromeVerticalInset,
        8,
        _chromeVerticalInset,
      ),
      child: Column(mainAxisSize: MainAxisSize.min, children: fieldRows),
    );
  }

  static Widget _draftIconButton({
    required Color color,
    required Key key,
    required String tooltip,
    required String svgIconName,
    required VoidCallback? onPressed,
  }) {
    return SizedBox(
      width: _leadingWidth,
      height: _draftRowHeight,
      child: IconButton(
        key: key,
        tooltip: tooltip,
        onPressed: onPressed,
        style: IconButton.styleFrom(
          minimumSize: const Size(_leadingWidth, _draftRowHeight),
          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
          padding: EdgeInsets.zero,
        ),
        icon: AppSvgIcon.tabler(svgIconName, size: 24, color: color),
      ),
    );
  }

  static Widget _draftChromeRow({
    required Widget leading,
    required Widget field,
  }) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        leading,
        const SizedBox(width: 4),
        Expanded(child: field),
      ],
    );
  }
}
