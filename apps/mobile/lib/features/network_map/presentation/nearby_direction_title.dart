import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/ui/app_svg_icon.dart';

/// 방면 카드 제목("○○ 방면"). 상용 지하철 서비스처럼 노선색이 아닌 검정 강조
/// 글자로 쓴다. 노선색 글자는 3·4·9호선 등에서 흰 바탕 대비가 3:1에 못 미쳤다
/// (에픽 7-48). [showChevron]이면 카드가 그 방면을 여는 버튼이라 꺽쇠를 붙인다.
class NearbyDirectionTitle extends StatelessWidget {
  const NearbyDirectionTitle({
    required this.label,
    this.showChevron = false,
    this.maxWidth,
    super.key,
  });

  static TextStyle style(EasySubwayPalette colors) => TextStyle(
    color: colors.ink,
    fontSize: EasySubwayTypography.section,
    fontWeight: EasySubwayFontWeight.emphasis,
    height: 1.3,
  );

  final String label;
  final bool showChevron;

  /// 제목이 놓일 실제 가로 폭. 주어지면 두 줄로 나눴을 때 둘째 줄에 한 글자만
  /// 남는지 재서 그런 경우 한 줄로 줄인다.
  final double? maxWidth;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final style = NearbyDirectionTitle.style(colors);
    final titleMaxWidth = maxWidth;
    final titleText =
        label.runes.length <= 8 ||
            (titleMaxWidth != null &&
                _wrapsWithSingleRuneOrphan(
                  context,
                  label,
                  style,
                  titleMaxWidth,
                ))
        ? FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(label, maxLines: 1, softWrap: false, style: style),
          )
        : Text(
            label,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: style,
          );
    return Row(
      children: [
        Expanded(child: titleText),
        if (showChevron)
          AppSvgIcon.tabler('chevron-right', size: 18, color: colors.ink),
      ],
    );
  }
}

bool _wrapsWithSingleRuneOrphan(
  BuildContext context,
  String label,
  TextStyle style,
  double maxWidth,
) {
  if (!maxWidth.isFinite || maxWidth <= 0) {
    return false;
  }
  final effectiveStyle = DefaultTextStyle.of(context).style.merge(style);
  final painter = TextPainter(
    text: TextSpan(text: label, style: effectiveStyle),
    textDirection: Directionality.of(context),
    textScaler: MediaQuery.textScalerOf(context),
    locale: Localizations.maybeLocaleOf(context),
    maxLines: 2,
  );
  try {
    painter.layout(maxWidth: maxWidth);
    final metrics = painter.computeLineMetrics();
    if (metrics.length < 2) {
      return false;
    }
    final secondLine = metrics[1];
    final secondLineTop = secondLine.baseline - secondLine.ascent;
    final position = painter.getPositionForOffset(
      Offset(0, secondLineTop + secondLine.height / 2),
    );
    final line = painter.getLineBoundary(position);
    final text = label.substring(line.start, line.end).trim();
    return text.runes.length == 1;
  } finally {
    painter.dispose();
  }
}

/// 실시간 도착 한 줄. 상용 지하철 서비스처럼 행선지는 왼쪽 보조 글자, 남은 시간은
/// 오른쪽 빨강 강조 글자다.
class NearbyArrivalRow extends StatelessWidget {
  const NearbyArrivalRow({
    required this.destination,
    required this.eta,
    this.isUrgent = true,
    this.isStale = false,
    super.key,
  });

  static TextStyle destinationStyle(EasySubwayPalette colors) => TextStyle(
    color: colors.inkSecondary,
    fontSize: EasySubwayTypography.bodySmall,
    fontWeight: EasySubwayFontWeight.regular,
    height: 1.4,
  );
  static TextStyle etaStyle(EasySubwayPalette colors) => TextStyle(
    color: colors.danger,
    fontSize: EasySubwayTypography.bodySmall,
    fontWeight: EasySubwayFontWeight.emphasis,
    height: 1.4,
    fontFeatures: const [FontFeature.tabularFigures()],
  );
  static TextStyle staleEtaStyle(EasySubwayPalette colors) => TextStyle(
    color: colors.warn,
    fontSize: EasySubwayTypography.bodySmall,
    fontWeight: EasySubwayFontWeight.emphasis,
    height: 1.4,
    fontFeatures: const [FontFeature.tabularFigures()],
  );
  static TextStyle calmEtaStyle(EasySubwayPalette colors) => TextStyle(
    color: colors.ink,
    fontSize: EasySubwayTypography.bodySmall,
    fontWeight: EasySubwayFontWeight.emphasis,
    height: 1.4,
    fontFeatures: const [FontFeature.tabularFigures()],
  );

  final String destination;
  final String eta;
  final bool isUrgent;
  final bool isStale;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 4),
      child: NearbyDirectionRowLayout(
        leading: Text(
          destination,
          style: NearbyArrivalRow.destinationStyle(colors),
        ),
        trailing: FittedBox(
          fit: BoxFit.scaleDown,
          alignment: Alignment.centerLeft,
          child: Text(
            eta,
            maxLines: 1,
            softWrap: false,
            style: isStale
                ? NearbyArrivalRow.staleEtaStyle(colors)
                : (isUrgent
                      ? NearbyArrivalRow.etaStyle(colors)
                      : NearbyArrivalRow.calmEtaStyle(colors)),
          ),
        ),
      ),
    );
  }
}

/// 방면 카드 한 줄의 배치. 왼쪽 글자와 오른쪽 남은 시간이 한 줄에 들어가면 양 끝에
/// 두고, 남은 시간이 `[3]번째 전역 (고잔)`처럼 길거나 글자가 커서 넘치면 남은 시간을
/// 다음 줄로 내린다. 글자 중간에서 줄이 끊기지 않게 한다.
class NearbyDirectionRowLayout extends StatelessWidget {
  const NearbyDirectionRowLayout({
    required this.leading,
    required this.trailing,
    super.key,
  });

  final Widget leading;
  final Widget trailing;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: double.infinity,
      child: Wrap(
        alignment: WrapAlignment.spaceBetween,
        crossAxisAlignment: WrapCrossAlignment.center,
        spacing: 8,
        children: [leading, trailing],
      ),
    );
  }
}

/// 행선지 대신 들어오는 방향 낱말. 이 낱말은 `행`을 떼지 않는다.
const nearbyDirectionWords = {'상행', '하행'};

/// 방면 카드 행의 행선지. 상용 지하철 서비스처럼 `행` 없이 역 이름만 쓴다(`약수`).
String nearbyDestinationName(String destination) {
  if (nearbyDirectionWords.contains(destination) ||
      !destination.endsWith('행')) {
    return destination;
  }
  return destination.substring(0, destination.length - 1);
}
