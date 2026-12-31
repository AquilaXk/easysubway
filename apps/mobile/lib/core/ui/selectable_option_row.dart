import 'package:flutter/material.dart';

import '../../accessible_design.dart';
import '../../design_tokens.dart';
import 'app_svg_icon.dart';

/// 기능별 선택지를 같은 접근성·선택 표시로 렌더링하는 중립 행.
class AccessibleSelectableOptionRow extends StatelessWidget {
  const AccessibleSelectableOptionRow({
    required this.controlKey,
    required this.svgIconName,
    required this.title,
    required this.description,
    required this.selected,
    required this.onTap,
    this.showDescription = false,
    this.showBrandRadio = false,
    this.radioKey,
    this.checkKey,
    super.key,
  });

  final Key controlKey;
  final String svgIconName;
  final String title;
  final String description;
  final bool selected;
  final VoidCallback onTap;
  final bool showDescription;
  final bool showBrandRadio;
  final Key? radioKey;
  final Key? checkKey;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    return Semantics(
      label: '$title, $description',
      selected: selected,
      button: true,
      onTap: onTap,
      child: ExcludeSemantics(
        child: GestureDetector(
          key: controlKey,
          behavior: HitTestBehavior.opaque,
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 60),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 14),
              child: Row(
                children: [
                  AppSvgIcon.tabler(
                    svgIconName,
                    size: 24,
                    color: selected
                        ? EasySubwayPalette.of(context).text
                        : EasySubwayPalette.of(context).mutedText,
                  ),
                  const SizedBox(width: EasySubwaySpacing.lg),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Text(
                          title,
                          style: textTheme.bodyLarge?.copyWith(
                            color: EasySubwayPalette.of(context).text,
                            fontWeight: selected
                                ? EasySubwayFontWeight.emphasis
                                : EasySubwayFontWeight.regular,
                            fontSize: EasySubwayTypography.title,
                            height: 1.25,
                          ),
                        ),
                        if (showDescription) ...[
                          const SizedBox(height: 4),
                          Text(
                            description,
                            style: textTheme.bodyMedium?.copyWith(
                              color: EasySubwayPalette.of(context).mutedText,
                              height: 1.3,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  SizedBox(
                    width: showBrandRadio
                        ? EasySubwaySpacing.xs
                        : EasySubwaySpacing.md,
                  ),
                  if (showBrandRadio)
                    Container(
                      key: radioKey,
                      width: 22,
                      height: 22,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: selected
                            ? EasySubwayPalette.of(
                                context,
                              ).brandSignature.withValues(alpha: 0.12)
                            : Colors.transparent,
                        border: Border.all(
                          color: selected
                              ? EasySubwayPalette.of(context).brandSignature
                              : EasySubwayPalette.of(context).mutedText,
                          width: 1.5,
                        ),
                      ),
                      alignment: Alignment.center,
                      child: selected
                          ? CustomPaint(
                              key: checkKey,
                              size: const Size.square(12),
                              painter: _BrandCheckPainter(
                                EasySubwayPalette.of(context).brandSignature,
                              ),
                            )
                          : null,
                    )
                  else if (selected)
                    AppSvgIcon.tabler(
                      'check',
                      size: 22,
                      color: EasySubwayPalette.of(context).primary,
                    )
                  else
                    const SizedBox(width: 22),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _BrandCheckPainter extends CustomPainter {
  const _BrandCheckPainter(this.color);

  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.6
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    final path = Path()
      ..moveTo(size.width * 0.1, size.height * 0.5)
      ..lineTo(size.width * 0.4, size.height * 0.8)
      ..lineTo(size.width * 0.9, size.height * 0.2);
    canvas.drawPath(path, paint);
  }

  @override
  bool shouldRepaint(_BrandCheckPainter oldDelegate) =>
      oldDelegate.color != color;
}
