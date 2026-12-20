import '../../../core/format/date_time_labels.dart';
import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';

import '../../../accessible_design.dart';
import '../../../app/app_components.dart';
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
      ..showSnackBar(
        const SnackBar(content: Text('최신 공지를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.')),
      );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: EasySubwayAccessibleColors.surface,
      appBar: easySubwayPageAppBar(
        context,
        key: const Key('serviceNoticeAppBar'),
        title: '공지사항',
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
              child: const _EmptyNotices(),
            );
          }
          return RefreshIndicator(
            onRefresh: () => _refresh(context),
            child: ListView.separated(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: EdgeInsets.zero,
              itemCount: notices.length,
              separatorBuilder: (context, index) => const Divider(
                height: 1,
                thickness: 1,
                color: EasySubwayAccessibleColors.line,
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
    return Padding(
      key: const Key('serviceNoticeUnavailableState'),
      padding: const EdgeInsets.all(20),
      child: HomeStateCard(
        svgIconName: 'alert-circle',
        title: '공지사항을 불러오지 못했어요',
        subtitle: '잠시 후 다시 시도해 주세요.',
        actionLabel: '다시 시도',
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
      if (notice.isDisruption) '운행 장애',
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
          color: EasySubwayAccessibleColors.surfaceDefault,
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
                                    style: const TextStyle(
                                      color: EasySubwayAccessibleColors.text,
                                      fontSize: 16,
                                      fontWeight: EasySubwayFontWeight.regular,
                                      height: 1.3,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                            Text(
                              publishedLabel,
                              style: const TextStyle(
                                color: EasySubwayAccessibleColors.mutedText,
                                fontSize: 11,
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
                              ? EasySubwayAccessibleColors.primary
                              : EasySubwayAccessibleColors.disclosure,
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
                    color: EasySubwayAccessibleColors.line,
                  ),
                  ColoredBox(
                    color: EasySubwayAccessibleColors.scaffoldSurface,
                    child: SizedBox(
                      width: double.infinity,
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(16, 15, 16, 16),
                        child: Text(
                          notice.body,
                          style: const TextStyle(
                            color: EasySubwayAccessibleColors.text,
                            fontSize: 15,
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
  const _EmptyNotices();

  @override
  Widget build(BuildContext context) {
    return CustomScrollView(
      physics: const AlwaysScrollableScrollPhysics(),
      slivers: [
        SliverFillRemaining(
          key: const Key('serviceNoticeEmptyFill'),
          hasScrollBody: false,
          child: Align(
            key: const Key('serviceNoticeEmptyContent'),
            alignment: const Alignment(0, -0.28),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Image.asset(
                  'assets/illustrations/empty_notices.png',
                  key: const Key('serviceNoticeEmptyImage'),
                  width: 80,
                  height: 80,
                  color: EasySubwayAccessibleColors.brandSignature,
                  colorBlendMode: BlendMode.srcIn,
                  excludeFromSemantics: true,
                ),
                const SizedBox(height: 16),
                const Text(
                  '지금은 공지사항이 없어요',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    color: EasySubwayAccessibleColors.text,
                    fontSize: 22,
                    fontWeight: EasySubwayFontWeight.emphasis,
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}
