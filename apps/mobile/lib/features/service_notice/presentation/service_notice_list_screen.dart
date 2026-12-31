import '../../../core/format/date_time_labels.dart';
import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';

import '../../../accessible_design.dart';
import '../../../app/app_components.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../data/notice_repository.dart';
import '../domain/service_notice.dart';
import 'notice_controller.dart';

/// 좌측 메뉴 "공지사항"에서 여는 목록 화면. 활성 공지 전체(info·disruption)를
/// 보여준다. 오프라인 강등으로 저장된 공지를 보여줄 때도 별도 배지를 두지 않는다.
class ServiceNoticeListScreen extends StatelessWidget {
  const ServiceNoticeListScreen({required this.controller, super.key});

  final NoticeController controller;

  Future<void> _refresh(BuildContext context) async {
    await controller.refresh();
    if (!context.mounted ||
        controller.result?.state != NoticeResultState.staleData) {
      return;
    }
    ScaffoldMessenger.maybeOf(context)
      ?..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(context.l10n.noticeRefreshFailed)));
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Scaffold(
      backgroundColor: EasySubwayPalette.of(context).surface,
      appBar: easySubwayPageAppBar(
        context,
        key: const Key('serviceNoticeAppBar'),
        title: l10n.networkMapMenuNotices,
        dividerKey: const Key('serviceNoticeHeaderDivider'),
      ),
      body: ListenableBuilder(
        listenable: controller,
        builder: (context, _) {
          final notices = controller.notices;
          final state = controller.result?.state;
          if (controller.loading && controller.result == null) {
            return const Center(
              key: Key('serviceNoticeLoadingState'),
              child: CircularProgressIndicator(),
            );
          }
          if (state == NoticeResultState.unavailable ||
              state == NoticeResultState.invalidData) {
            return _UnavailableNotices(onRetry: controller.refresh);
          }
          if (notices.isEmpty) {
            return RefreshIndicator(
              onRefresh: () => _refresh(context),
              child: _EmptyNotices(message: l10n.noticeEmpty),
            );
          }
          return RefreshIndicator(
            onRefresh: () => _refresh(context),
            child: ListView.separated(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: EdgeInsets.zero,
              itemCount: notices.length,
              separatorBuilder: (context, index) => Divider(
                height: 1,
                thickness: 1,
                color: EasySubwayPalette.of(context).line,
              ),
              itemBuilder: (context, index) =>
                  _NoticeItem(notice: notices[index]),
            ),
          );
        },
      ),
    );
  }
}

class _UnavailableNotices extends StatelessWidget {
  const _UnavailableNotices({required this.onRetry});

  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Padding(
      key: const Key('serviceNoticeUnavailableState'),
      padding: const EdgeInsets.all(20),
      child: HomeStateCard(
        svgIconName: 'alert-circle',
        title: l10n.noticeLoadFailedTitle,
        subtitle: l10n.noticeLoadFailedSubtitle,
        actionLabel: l10n.commonRetry,
        onAction: onRetry,
      ),
    );
  }
}

class _NoticeItem extends StatefulWidget {
  const _NoticeItem({required this.notice});

  final ServiceNotice notice;

  @override
  State<_NoticeItem> createState() => _NoticeItemState();
}

class _NoticeItemState extends State<_NoticeItem> {
  bool _expanded = false;

  void _toggle() {
    setState(() => _expanded = !_expanded);
  }

  @override
  Widget build(BuildContext context) {
    final notice = widget.notice;
    final publishedLabel = formatNoticeDate(notice.publishedAt);
    final open = _expanded && notice.body.isNotEmpty;
    final semanticLabel = [
      if (notice.isDisruption) context.l10n.noticeSeverityDisruption,
      notice.title,
      publishedLabel,
      if (open) notice.body,
    ].join(', ');

    return Semantics(
      button: true,
      expanded: open,
      label: semanticLabel,
      onTap: _toggle,
      child: ExcludeSemantics(
        child: Material(
          color: EasySubwayPalette.of(context).surfaceDefault,
          child: InkWell(
            onTap: _toggle,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(15, 16, 11, 17),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                if (notice.isDisruption) ...[
                                  Padding(
                                    padding: const EdgeInsets.only(
                                      top: 2,
                                      right: 2,
                                    ),
                                    child: SvgPicture.asset(
                                      'assets/icons/notice_warning.svg',
                                      width: 17,
                                      height: 17,
                                      excludeFromSemantics: true,
                                    ),
                                  ),
                                ],
                                Expanded(
                                  child: Text(
                                    notice.title,
                                    style: TextStyle(
                                      color: EasySubwayPalette.of(context).text,
                                      fontSize: EasySubwayTypography.section,
                                      fontWeight: EasySubwayFontWeight.emphasis,
                                      height: 1.3,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                            Text(
                              publishedLabel,
                              style: TextStyle(
                                color: EasySubwayPalette.of(context).mutedText,
                                fontSize: EasySubwayTypography.caption,
                                fontWeight: EasySubwayFontWeight.regular,
                                height: 1.3,
                              ),
                            ),
                          ],
                        ),
                      ),
                      Padding(
                        padding: const EdgeInsets.only(left: 4),
                        child: AppSvgIcon(
                          open
                              ? 'assets/icons/notice_chevron_up.svg'
                              : 'assets/icons/notice_chevron_down.svg',
                          size: 19,
                          color: open
                              ? EasySubwayPalette.of(context).primary
                              : EasySubwayPalette.of(context).disclosure,
                        ),
                      ),
                    ],
                  ),
                ),
                if (open) ...[
                  Divider(
                    key: Key('serviceNoticeBodyDivider-${notice.id}'),
                    height: 1,
                    thickness: 1,
                    color: EasySubwayPalette.of(context).line,
                  ),
                  ColoredBox(
                    color: EasySubwayPalette.of(context).scaffoldSurface,
                    child: SizedBox(
                      width: double.infinity,
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(16, 15, 16, 16),
                        child: Text(
                          notice.body,
                          style: TextStyle(
                            color: EasySubwayPalette.of(context).text,
                            fontSize: EasySubwayTypography.body,
                            fontWeight: EasySubwayFontWeight.regular,
                            height: 1.5,
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _EmptyNotices extends StatelessWidget {
  const _EmptyNotices({required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    return CustomScrollView(
      physics: const AlwaysScrollableScrollPhysics(),
      slivers: [
        SliverFillRemaining(
          key: const Key('serviceNoticeEmptyFill'),
          hasScrollBody: false,
          child: EasySubwayEmptyState(
            contentKey: const Key('serviceNoticeEmptyContent'),
            iconKey: const Key('serviceNoticeEmptyImage'),
            svgAssetPath: 'assets/icons/notice_empty.svg',
            message: message,
          ),
        ),
      ],
    );
  }
}
