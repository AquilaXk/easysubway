part of 'station_popover_menu.dart';

enum StationPopoverLayoutMode {
  /// 1.0배 및 여유 세로 공간에서의 표준 2단(역할 3열 + 하단 역 동작 바) 배치.
  stacked,

  /// 2.0배 큰 글씨 + 하단 패널 등 중간 높이 제약 시 중복 시각 헤더를 접고
  /// 2단(3열 + 하단 액션 바)과 48dp 터치 영역을 유지하는 배치.
  compactStacked,

  /// 극소 세로 공간(110dp 이하)에서 가로 폭을 넓혀 1행으로 48dp 터치 영역을 지키는 배치.
  compactHorizontal,

  /// 극단적 저높이(90dp 미만)에서 시각 헤더를 접고 48dp 터치 영역만 지키는 배치.
  ultraCompact,
}

class StationPopoverLayoutMetrics {
  const StationPopoverLayoutMetrics({
    required this.width,
    required this.height,
    required this.mode,
    required this.effectiveTextScale,
  });

  final double width;
  final double height;
  final StationPopoverLayoutMode mode;
  final double effectiveTextScale;
}

double _measureSingleLineHeight({
  required double fontSize,
  required double lineHeight,
  required double textScale,
  TextStyle? baseTextStyle,
  FontWeight fontWeight = EasySubwayFontWeight.emphasis,
}) {
  final style = (baseTextStyle ?? const TextStyle()).copyWith(
    fontSize: fontSize,
    fontWeight: fontWeight,
    height: lineHeight,
  );
  final painter = TextPainter(
    text: TextSpan(text: '강남역', style: style),
    textDirection: TextDirection.ltr,
    textScaler: TextScaler.linear(textScale),
    maxLines: 1,
  )..layout();
  final h = painter.height;
  painter.dispose();
  return h;
}

double _measureTwoLineHeight({
  required double fontSize,
  required double lineHeight,
  required double textScale,
  TextStyle? baseTextStyle,
}) {
  final style = (baseTextStyle ?? const TextStyle()).copyWith(
    fontSize: fontSize,
    fontWeight: EasySubwayFontWeight.emphasis,
    height: lineHeight,
  );
  final painter = TextPainter(
    text: TextSpan(text: '전체\n시간표', style: style),
    textDirection: TextDirection.ltr,
    textScaler: TextScaler.linear(textScale),
    maxLines: 2,
  )..layout();
  final h = painter.height;
  painter.dispose();
  return h;
}

int _compactHorizontalItemCount({
  required bool hasRealtime,
  required bool hasTimetable,
  required bool hasDetail,
}) =>
    // 출발·경유·도착 역할 타일 3개.
    3 + (hasRealtime ? 1 : 0) + (hasTimetable ? 1 : 0) + (hasDetail ? 1 : 0);

double _compactHorizontalMinWidth(int itemCount) =>
    itemCount * EasySubwayTouchTarget.iconOnly +
    math.max(0, itemCount - 1) * _compactStripItemSpacing +
    _compactStripHorizontalPadding * 2;

/// 팝오버의 가용 폭·높이·글자 배율·표시 구성에 따른 정확한 크기와 레이아웃 모드를 계산한다.
/// 배치 정책([stationPopoverPlacement])과 위젯([StationPopoverMenu])이 같은 계산식을 공유한다.
StationPopoverLayoutMetrics stationPopoverLayoutMetrics({
  required double maxWidth,
  double? maxHeight,
  double textScale = 1.0,
  bool hasStationName = true,
  bool hasRealtime = true,
  bool hasTimetable = true,
  bool hasDetail = false,
  TextStyle? baseTextStyle,
}) {
  final safeMaxWidth = math.max(0.0, maxWidth);
  final clampedInputScale = textScale.isFinite && textScale > 0
      ? textScale
      : 1.0;
  final hasStationActions = hasRealtime || hasTimetable || hasDetail;

  final stackedScale = clampedInputScale.clamp(1.0, _stackedMaxTextScale);
  final stackedTargetWidth = clampedInputScale <= 1.0
      ? kStationPopoverDesignSize.width
      : math.min(
          _stackedMaxExpandedWidth,
          kStationPopoverDesignSize.width * (1.0 + (stackedScale - 1.0) * 0.7),
        );
  final stackedWidth = math.min(safeMaxWidth, stackedTargetWidth);

  final stackedHeaderTextH = hasStationName
      ? _measureSingleLineHeight(
          fontSize: EasySubwayTypography.label,
          lineHeight: 1.2,
          textScale: stackedScale,
          baseTextStyle: baseTextStyle,
        )
      : 0.0;
  final stackedHeaderSectionH = hasStationName
      ? stackedHeaderTextH +
            14.0 +
            1.0 // 7 top + 7 bottom + divider
      : 0.0;

  final stackedRoleTextH = _measureSingleLineHeight(
    fontSize: EasySubwayTypography.caption,
    lineHeight: 1.15,
    textScale: stackedScale,
    baseTextStyle: baseTextStyle,
  );
  final stackedRoleIconSize = 16.0 * (1.0 + (stackedScale - 1.0) * 0.35);
  final stackedRoleTileH = math.max(
    EasySubwayTouchTarget.iconOnly,
    stackedRoleIconSize + 3.0 + stackedRoleTextH + 12.0,
  );
  final stackedRoleSectionH = stackedRoleTileH + 12.0; // outer vertical 6+6

  final stackedActionTextH = hasStationActions
      ? _measureSingleLineHeight(
          fontSize: EasySubwayTypography.label,
          lineHeight: 1.15,
          textScale: stackedScale,
          baseTextStyle: baseTextStyle,
        )
      : 0.0;
  final stackedActionSectionH = hasStationActions
      ? 1.0 +
            math.max(EasySubwayTouchTarget.iconOnly, stackedActionTextH + 12.0)
      : 0.0;

  final stackedHeight =
      stackedHeaderSectionH +
      stackedRoleSectionH +
      stackedActionSectionH +
      _arrowHeight;

  final availableHeight = maxHeight;
  if (availableHeight == null || availableHeight >= stackedHeight - 0.5) {
    return StationPopoverLayoutMetrics(
      width: stackedWidth,
      height: stackedHeight,
      mode: StationPopoverLayoutMode.stacked,
      effectiveTextScale: stackedScale,
    );
  }

  // 중간 세로 제약(예: 2.0x 큰 글씨 + 하단 패널)에서 하단 액션 바가 있을 때는
  // 중복 역명 헤더만 접어 2단 구조와 충분한 버튼 폭을 유지한다.
  if (hasStationActions && hasStationName) {
    final compactStackedScale = clampedInputScale.clamp(
      1.0,
      _compactStackedMaxTextScale,
    );
    final compactStackedTargetWidth = clampedInputScale <= 1.0
        ? kStationPopoverDesignSize.width
        : math.min(
            _compactStackedMaxWidth,
            kStationPopoverDesignSize.width *
                (1.0 + (compactStackedScale - 1.0) * 0.5),
          );
    final compactStackedWidth = math.min(
      safeMaxWidth,
      compactStackedTargetWidth,
    );
    final compactStackedRoleTextH = _measureSingleLineHeight(
      fontSize: EasySubwayTypography.caption,
      lineHeight: 1.15,
      textScale: compactStackedScale,
      baseTextStyle: baseTextStyle,
    );
    final compactStackedRoleTileH = math.max(
      EasySubwayTouchTarget.iconOnly,
      16.0 + 2.0 + compactStackedRoleTextH + 8.0,
    );
    final compactStackedRoleSectionH = compactStackedRoleTileH + 8.0;
    final compactStackedActionTextH = _measureSingleLineHeight(
      fontSize: EasySubwayTypography.label,
      lineHeight: 1.15,
      textScale: compactStackedScale,
      baseTextStyle: baseTextStyle,
    );
    final compactStackedActionSectionH =
        1.0 +
        math.max(
          EasySubwayTouchTarget.iconOnly,
          compactStackedActionTextH + 10.0,
        );
    final compactStackedHeight =
        compactStackedRoleSectionH +
        compactStackedActionSectionH +
        _arrowHeight;
    if (availableHeight >= compactStackedHeight - 0.5) {
      return StationPopoverLayoutMetrics(
        width: compactStackedWidth,
        height: compactStackedHeight,
        mode: StationPopoverLayoutMode.compactStacked,
        effectiveTextScale: compactStackedScale,
      );
    }
  }

  // 극소 세로 공간(예: 분할 화면)에서는 1행 가로 확장 모드로 전환해
  // 모든 버튼의 최소 48dp 터치 영역과 1.0x 이상 글자 가독성을 함께 지킨다.
  final compactScale = clampedInputScale.clamp(
    1.0,
    _compactHorizontalMaxTextScale,
  );
  final compactMinWidth = _compactHorizontalMinWidth(
    _compactHorizontalItemCount(
      hasRealtime: hasRealtime,
      hasTimetable: hasTimetable,
      hasDetail: hasDetail,
    ),
  );
  final compactWidth = hasStationActions
      ? math.min(
          safeMaxWidth,
          math.max(_compactHorizontalMaxWidth, compactMinWidth),
        )
      : stackedWidth;

  final compactHeaderTextH = hasStationName
      ? _measureSingleLineHeight(
          fontSize: EasySubwayTypography.label,
          lineHeight: 1.2,
          textScale: compactScale,
          baseTextStyle: baseTextStyle,
        )
      : 0.0;
  final compactHeaderSectionH = hasStationName
      ? compactHeaderTextH +
            8.0 +
            1.0 // 4 top + 4 bottom + divider
      : 0.0;

  final compactTileTextH = hasStationActions
      ? _measureTwoLineHeight(
          fontSize: EasySubwayTypography.caption,
          lineHeight: 1.15,
          textScale: compactScale,
          baseTextStyle: baseTextStyle,
        )
      : _measureSingleLineHeight(
          fontSize: EasySubwayTypography.caption,
          lineHeight: 1.15,
          textScale: compactScale,
          baseTextStyle: baseTextStyle,
        );
  final compactTileH = math.max(
    EasySubwayTouchTarget.iconOnly,
    15.0 + 2.0 + compactTileTextH + 8.0,
  );
  final compactRowSectionH = compactTileH + 8.0; // outer vertical 4+4
  final compactWithHeaderH =
      compactHeaderSectionH + compactRowSectionH + _arrowHeight;

  if (availableHeight >= compactWithHeaderH - 0.5 || !hasStationName) {
    return StationPopoverLayoutMetrics(
      width: compactWidth,
      height: compactWithHeaderH,
      mode: StationPopoverLayoutMode.compactHorizontal,
      effectiveTextScale: compactScale,
    );
  }

  final ultraHeight = compactRowSectionH + _arrowHeight;
  return StationPopoverLayoutMetrics(
    width: compactWidth,
    height: ultraHeight,
    mode: StationPopoverLayoutMode.ultraCompact,
    effectiveTextScale: compactScale,
  );
}
