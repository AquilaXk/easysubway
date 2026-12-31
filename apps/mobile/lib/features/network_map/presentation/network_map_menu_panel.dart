import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../design_tokens.dart';

class NetworkMapMenuPanel extends StatelessWidget {
  const NetworkMapMenuPanel({
    required this.bottomBanner,
    required this.onOpenStationSearch,
    required this.onOpenSavedItems,
    required this.onOpenTrainSearch,
    required this.onOpenServiceNotices,
    required this.onOpenNotificationInbox,
    required this.onOpenSettings,
    super.key,
  });

  final Widget bottomBanner;
  final VoidCallback onOpenStationSearch;
  final VoidCallback? onOpenSavedItems;
  final VoidCallback? onOpenTrainSearch;
  final VoidCallback? onOpenServiceNotices;
  final VoidCallback? onOpenNotificationInbox;
  final VoidCallback? onOpenSettings;

  void _runAction(BuildContext context, VoidCallback action) {
    Navigator.of(context).pop();
    action();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Align(
      alignment: Alignment.centerRight,
      child: Material(
        key: const Key('networkMapMenuPanel'),
        elevation: 0,
        color: EasySubwayPalette.of(context).surfaceDefault,
        child: SizedBox(
          width: 256,
          height: double.infinity,
          child: Column(
            children: [
              Expanded(
                child: Column(
                  children: [
                    const _NetworkMapMenuHeader(),
                    const EasySubwayHeaderDivider.mapChrome(
                      key: Key('networkMapMenuHeaderDivider'),
                    ),
                    Expanded(
                      child: ListView(
                        padding: const EdgeInsets.symmetric(
                          vertical: EasySubwaySpacing.sm,
                        ),
                        children: [
                          _NetworkMapMenuTile(
                            key: const Key('networkMapMenuStationSearchButton'),
                            svgIconName: 'search',
                            label: l10n.networkMapMenuSearch,
                            onTap: () =>
                                _runAction(context, onOpenStationSearch),
                          ),
                          // #1933 요구 3: 별도 길찾기 폼 페이지를 없앴다. 길찾기 진입은
                          // 노선도 역 탭(팝오버 출발/도착)·상단바 변신으로만 하므로,
                          // 폼으로 보내던 좌측 메뉴 "길찾기" 항목을 제거한다.
                          if (onOpenTrainSearch != null)
                            _NetworkMapMenuTile(
                              key: const Key('networkMapMenuTrainSearchButton'),
                              svgIconName: 'train',
                              label: l10n.networkMapMenuTrainSearch,
                              onTap: () =>
                                  _runAction(context, onOpenTrainSearch!),
                            ),
                          if (onOpenSavedItems != null ||
                              onOpenNotificationInbox != null ||
                              onOpenSettings != null) ...[
                            Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: EasySubwaySpacing.lg,
                                vertical: EasySubwaySpacing.sm,
                              ),
                              child: Divider(
                                height: 1,
                                color: EasySubwayPalette.of(
                                  context,
                                ).borderSubtle,
                              ),
                            ),
                            if (onOpenSavedItems != null)
                              _NetworkMapMenuTile(
                                key: const Key('networkMapMenuSavedButton'),
                                svgIconName: 'star',
                                label: l10n.networkMapMenuFavorites,
                                onTap: () =>
                                    _runAction(context, onOpenSavedItems!),
                              ),
                            // 알림 바는 새 알림이 있을 때만 보이므로, 알림함은 이
                            // 메뉴 항목으로 언제든 연다.
                            if (onOpenNotificationInbox != null)
                              _NetworkMapMenuTile(
                                key: const Key(
                                  'networkMapMenuNotificationsButton',
                                ),
                                svgIconName: 'bell',
                                label: l10n.networkMapNotifications,
                                onTap: () => _runAction(
                                  context,
                                  onOpenNotificationInbox!,
                                ),
                              ),
                            if (onOpenSettings != null)
                              _NetworkMapMenuTile(
                                key: const Key('networkMapMenuSettingsButton'),
                                svgIconName: 'settings',
                                label: l10n.settingsTitle,
                                onTap: () =>
                                    _runAction(context, onOpenSettings!),
                              ),
                          ],
                          if (onOpenServiceNotices != null) ...[
                            Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: EasySubwaySpacing.lg,
                                vertical: EasySubwaySpacing.sm,
                              ),
                              child: Divider(
                                height: 1,
                                color: EasySubwayPalette.of(
                                  context,
                                ).borderSubtle,
                              ),
                            ),
                            _NetworkMapMenuTile(
                              key: const Key(
                                'networkMapMenuServiceNoticesButton',
                              ),
                              svgIconName: 'info-circle',
                              label: l10n.networkMapMenuNotices,
                              onTap: () =>
                                  _runAction(context, onOpenServiceNotices!),
                            ),
                          ],
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              // 패널 최하단 고정 광고 슬롯(항목 스크롤과 분리, release는 collapse).
              SafeArea(top: false, child: bottomBanner),
            ],
          ),
        ),
      ),
    );
  }
}

class _NetworkMapMenuHeader extends StatelessWidget {
  const _NetworkMapMenuHeader();

  @override
  Widget build(BuildContext context) {
    return Container(
      color: EasySubwayPalette.of(context).topBarSurface,
      child: SafeArea(
        bottom: false,
        child: SizedBox(
          key: const Key('networkMapMenuHeader'),
          height: easySubwayTopBarContentHeight,
          child: Padding(
            padding: const EdgeInsets.only(left: 24, right: 20),
            child: Row(
              children: [
                const Image(
                  key: Key('networkMapMenuAppIcon'),
                  image: AssetImage('assets/branding/app_icon/app_icon.png'),
                  width: 44,
                  height: 44,
                  excludeFromSemantics: true,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    context.l10n.appTitle,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: EasySubwayPalette.of(context).topBarForeground,
                      fontSize: EasySubwayTypography.titleLarge,
                      fontWeight: EasySubwayFontWeight.emphasis,
                      letterSpacing: -0.2,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _NetworkMapMenuTile extends StatelessWidget {
  const _NetworkMapMenuTile({
    required this.svgIconName,
    required this.label,
    required this.onTap,
    super.key,
  });

  final String svgIconName;
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: label,
      onTap: onTap,
      child: ExcludeSemantics(
        child: InkWell(
          onTap: onTap,
          splashFactory: NoSplash.splashFactory,
          splashColor: Colors.transparent,
          highlightColor: Colors.transparent,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 54),
            child: Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: EasySubwaySpacing.lg,
                vertical: EasySubwaySpacing.sm,
              ),
              child: Row(
                children: [
                  SizedBox(
                    width: 34,
                    height: 34,
                    child: DecoratedBox(
                      decoration: ShapeDecoration(
                        color: EasySubwayPalette.of(context).surfaceSubtle,
                        shape: const RoundedRectangleBorder(
                          borderRadius: BorderRadius.all(
                            Radius.circular(EasySubwayRadius.control),
                          ),
                        ),
                      ),
                      child: Center(
                        child: AppSvgIcon.tabler(
                          svgIconName,
                          size: 18,
                          color: EasySubwayPalette.of(context).contentSecondary,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Text(
                      label,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        color: EasySubwayPalette.of(context).listRowText,
                        fontSize: EasySubwayTypography.section,
                        fontWeight: EasySubwayFontWeight.emphasis,
                      ),
                    ),
                  ),
                  AppSvgIcon.tabler(
                    'chevron-right',
                    size: 18,
                    color: EasySubwayPalette.of(context).disclosure,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
