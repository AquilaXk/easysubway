import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../accessible_design.dart';
import '../../core/l10n/l10n.dart';
import '../../core/ui/app_svg_icon.dart';
import '../../design_tokens.dart';

/// 표준 배너 규격(아이콘 + 제목/부제 + CTA) 기준 슬롯 높이 (#1931).
const double kAdBannerSlotStandardHeight = 96;

/// 실광고 연동 전까지 사용하는 공용 배너 슬롯.
///
/// 노출 규칙(전 화면 공통):
/// - release 빌드: 로드된 실광고([child])가 없으면 슬롯을 렌더링하지 않는다.
///   빈 박스·"광고" 텍스트 플레이스홀더를 release에 상시 노출하지 않는다.
/// - debug/internal 빌드: 자리 확인용 플레이스홀더만 노출한다. 표준 배너
///   규격(아이콘·제목/부제·CTA)을 그대로 반영해 실제 배치 시 크기를 체감할
///   수 있게 한다.
///
/// 실광고 SDK를 연동하면 로드된 배너를 [child]로 전달한다. 로드 실패·무재고면
/// 상위에서 이 위젯을 렌더링하지 않거나 [child]를 null로 두면 슬롯이 collapse된다.
class AdBannerSlot extends StatelessWidget implements CollapsibleBannerSlot {
  const AdBannerSlot({
    required this.slotKey,
    this.height = kAdBannerSlotStandardHeight,
    this.showTopDivider = true,
    this.child,
    super.key,
  });

  final Key slotKey;
  final double height;
  final bool showTopDivider;
  final Widget? child;

  /// 실광고가 없고 release 빌드라 슬롯 자체가 접히는지. 슬롯을 감싸는
  /// 안전영역 래퍼도 이때는 하단 인셋을 예약하지 않게 판정한다.
  @override
  bool get collapses => child == null && kReleaseMode;

  @override
  Widget build(BuildContext context) {
    final ad = child;
    // 실광고가 없는 상태에서 release면 슬롯 자체를 숨긴다(collapse).
    if (collapses) {
      return const SizedBox.shrink();
    }
    return Semantics(
      label: context.l10n.adLabel,
      child: Container(
        key: slotKey,
        height: height,
        decoration: BoxDecoration(
          color: EasySubwayPalette.of(context).surface,
          border: showTopDivider
              ? Border(
                  top: BorderSide(color: EasySubwayPalette.of(context).line),
                )
              : null,
        ),
        child:
            ad ?? const ExcludeSemantics(child: _AdBannerSlotDevPlaceholder()),
      ),
    );
  }
}

/// 개발 빌드 전용 플레이스홀더 — 표준 배너 레이아웃(아이콘/제목·부제/CTA)만
/// 중립 블록으로 보여준다. 실제 광고 콘텐츠·브랜드 요소는 없다.
class _AdBannerSlotDevPlaceholder extends StatelessWidget {
  const _AdBannerSlotDevPlaceholder();

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(
        horizontal: EasySubwaySpacing.lg,
        vertical: EasySubwaySpacing.sm,
      ),
      child: Row(
        children: [
          // 아이콘 영역 플레이스홀더.
          Container(
            width: 64,
            height: 64,
            decoration: ShapeDecoration(
              color: EasySubwayPalette.of(context).line,
              shape: const RoundedRectangleBorder(
                borderRadius: BorderRadius.all(
                  Radius.circular(EasySubwayRadius.control),
                ),
              ),
            ),
            alignment: Alignment.center,
            child: AppSvgIcon.tabler(
              'photo',
              size: 24,
              color: EasySubwayPalette.of(context).mutedText,
            ),
          ),
          const SizedBox(width: EasySubwaySpacing.md),
          // 제목/부제 플레이스홀더. 시스템 글자 크기가 커도 슬롯 높이를 넘지 않도록
          // 각 줄을 FittedBox로 축소한다(장식용 자리표시 텍스트, 실제 정보 없음).
          Expanded(
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: Text(
                    context.l10n.adDevPreview,
                    style: TextStyle(
                      color: EasySubwayPalette.of(context).mutedText,
                      fontSize: EasySubwayTypography.label,
                      fontWeight: EasySubwayFontWeight.regular,
                    ),
                    maxLines: 1,
                  ),
                ),
                const SizedBox(height: EasySubwaySpacing.xs),
                FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: Text(
                    context.l10n.adDevPlaceholder,
                    style: TextStyle(
                      color: EasySubwayPalette.of(context).mutedText,
                      fontSize: EasySubwayTypography.caption,
                    ),
                    maxLines: 1,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: EasySubwaySpacing.md),
          // CTA 버튼 영역 플레이스홀더.
          Container(
            width: 64,
            height: 32,
            decoration: BoxDecoration(
              color: EasySubwayPalette.of(context).line,
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
            ),
          ),
        ],
      ),
    );
  }
}
