part of '../../accessible_design.dart';

class EasySubwayTouchTarget {
  const EasySubwayTouchTarget._();

  static const iconOnly = 48.0;
  static const general = 56.0;
  static const primary = 60.0;
}

/// 홈 노선도·역 검색 상단바 콘텐츠 높이(SafeArea/상태바 제외).
///
/// 두 화면은 왼쪽 아이콘(메뉴/뒤로)만 다르고 패딩·검색 필드·지역·구분선
/// 계약을 공유한다. 이 상수를 바꾸면 양쪽을 함께 갱신한다.
const easySubwayTopBarContentHeight = 60.0;

/// 네비/상단바 하단 구분선 색. 인디고 상단바(#5C6BC0)와 조화되는 톤온톤 엣지.
const easySubwayHeaderDividerColor = EasySubwayColorPrimitives.brand800;

/// 상단바·시트와 본문을 나누는 1px 구분선.
///
/// 선 톤은 전 화면이 [easySubwayHeaderDividerColor]를 쓴다. 짧은
/// 드롭은 노선도·좌측 메뉴만 [EasySubwayHeaderDivider.mapChrome]으로 켠다.
/// 그림자는 이 공용 위젯에만 두고 화면 파일에 직접 쓰지 않는다(#1933).
class EasySubwayHeaderDivider extends SizedBox {
  const EasySubwayHeaderDivider({super.key})
    : super(
        height: 1,
        width: double.infinity,
        child: const DecoratedBox(
          decoration: BoxDecoration(color: easySubwayHeaderDividerColor),
        ),
      );

  /// 노선도 상단바·좌측 메뉴 헤더용. 동일 선 톤 + 짧은 드롭.
  ///
  /// 그림자 톤은 참조 앱 스크린의 흰 지도 위 페이드
  /// (#CD→#E2→#EE→#F8→투명, ~5px)를 검정 반투명으로 그대로 환산했다.
  /// BoxShadow 근사 대신 짧은 페이드 드롭으로 길이와 색을 맞춘다.
  const EasySubwayHeaderDivider.mapChrome({super.key})
    : super(
        height: 1,
        width: double.infinity,
        child: const _EasySubwayMapChromeHeaderDivider(),
      );
}

/// 단방향 페이드 셰이더. Material 그라데이션 위젯은 design_guard 하드 밴이라
/// [CustomPaint]·[ShaderMask]가 `dart:ui` 셰이더만 이 공용 함수로 만든다.
Shader easySubwayLinearFadeShader({
  required Offset from,
  required Offset to,
  required List<Color> colors,
  List<double>? stops,
}) => ui.Gradient.linear(from, to, colors, stops);

/// [EasySubwayHeaderDivider.mapChrome] 본체. 1px 톤온톤 선 + 아래로 부드럽게 퍼지는 소프트 섀도우.
class _EasySubwayMapChromeHeaderDivider extends StatelessWidget {
  const _EasySubwayMapChromeHeaderDivider();

  @override
  Widget build(BuildContext context) {
    // 참조 앱 기준 실측치: 단정하고 은은한 소프트 마이크로 드롭 섀도우 (logical 3.5dp)
    const dropHeight = 3.5;
    return const Stack(
      clipBehavior: Clip.none,
      children: [
        ColoredBox(
          color: easySubwayHeaderDividerColor,
          child: SizedBox.expand(),
        ),
        Positioned(
          left: 0,
          right: 0,
          top: 1,
          height: dropHeight,
          child: IgnorePointer(
            child: CustomPaint(
              painter: _MapChromeHeaderDropPainter(),
              child: SizedBox(height: dropHeight, width: double.infinity),
            ),
          ),
        ),
      ],
    );
  }
}

class _MapChromeHeaderDropPainter extends CustomPainter {
  const _MapChromeHeaderDropPainter();

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) {
      return;
    }
    final paint = Paint()
      ..shader = easySubwayLinearFadeShader(
        from: Offset.zero,
        to: Offset(0, size.height),
        colors: easySubwayMapChromeHeaderDropColors,
        stops: const <double>[0, 0.25, 0.5, 0.75, 1],
      );
    canvas.drawRect(Offset.zero & size, paint);
  }

  @override
  bool shouldRepaint(covariant _MapChromeHeaderDropPainter oldDelegate) =>
      false;
}

EdgeInsets easySubwayBottomActionInsets(
  BuildContext context, {
  double horizontal = 20,
  double top = 8,
  double bottom = 32,
}) {
  final viewPadding = MediaQuery.viewPaddingOf(context);
  final viewInsets = MediaQuery.viewInsetsOf(context);
  final left = viewPadding.left > horizontal ? viewPadding.left : horizontal;
  final right = viewPadding.right > horizontal ? viewPadding.right : horizontal;
  final bottomInset = viewInsets.bottom > viewPadding.bottom
      ? viewInsets.bottom
      : viewPadding.bottom;
  return EdgeInsets.fromLTRB(left, top, right, bottom + bottomInset);
}

class AccessibleShortcutButton extends StatelessWidget {
  const AccessibleShortcutButton({
    required this.onPressed,
    required this.icon,
    required this.label,
    super.key,
  });

  final VoidCallback onPressed;
  final Widget icon;
  final String label;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return OutlinedButton.icon(
      onPressed: onPressed,
      style: OutlinedButton.styleFrom(
        alignment: Alignment.center,
        backgroundColor: EasySubwayAccessibleColors.surface,
        foregroundColor: EasySubwayAccessibleColors.primary,
        minimumSize: const Size.fromHeight(EasySubwayTouchTarget.general),
        side: BorderSide(color: colorScheme.outlineVariant),
        textStyle: Theme.of(context).textTheme.labelLarge?.copyWith(
          fontSize: EasySubwayTypography.section,
        ),
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
      ),
      icon: IconTheme.merge(data: const IconThemeData(size: 22), child: icon),
      label: Text(label, textAlign: TextAlign.center),
    );
  }
}

class AccessibleStateCard extends StatelessWidget {
  const AccessibleStateCard({
    this.icon,
    this.svgIconName,
    required this.title,
    required this.subtitle,
    this.actions = const [],
    super.key,
  }) : assert(icon != null || svgIconName != null);

  final IconData? icon;
  final String? svgIconName;
  final String title;
  final String subtitle;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final leading = svgIconName != null
        ? AppSvgIcon.tabler(svgIconName!, color: colorScheme.primary, size: 28)
        : Icon(icon, color: colorScheme.primary, size: 28);
    return Semantics(
      container: true,
      liveRegion: true,
      label: '$title, $subtitle',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ExcludeSemantics(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                leading,
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        style: Theme.of(context).textTheme.titleMedium
                            ?.copyWith(
                              fontWeight: EasySubwayFontWeight.emphasis,
                              height: 1.25,
                            ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        subtitle,
                        style: Theme.of(
                          context,
                        ).textTheme.bodyMedium?.copyWith(height: 1.35),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          if (actions.isNotEmpty) ...[const SizedBox(height: 12), ...actions],
        ],
      ),
    );
  }
}
