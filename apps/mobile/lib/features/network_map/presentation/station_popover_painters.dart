part of 'station_popover_menu.dart';

class _CachedBubblePath {
  Size? _size;
  double? _arrowCenterX;
  Path? _path;

  Path resolve(Size size, double? arrowCenterX) {
    if (_size == size && _arrowCenterX == arrowCenterX && _path != null) {
      return _path!;
    }
    _size = size;
    _arrowCenterX = arrowCenterX;
    return _path = buildStationPopoverBubblePath(
      size,
      arrowCenterX: arrowCenterX,
    );
  }
}

class _StationPopoverBubbleClipper extends CustomClipper<Path> {
  const _StationPopoverBubbleClipper({this.arrowCenterX});

  final double? arrowCenterX;

  @override
  Path getClip(Size size) =>
      buildStationPopoverBubblePath(size, arrowCenterX: arrowCenterX);

  @override
  bool shouldReclip(_StationPopoverBubbleClipper oldClipper) =>
      oldClipper.arrowCenterX != arrowCenterX;
}

class _StationPopoverBubbleFillPainter extends CustomPainter {
  _StationPopoverBubbleFillPainter({
    required Color fillColor,
    this.arrowCenterX,
  }) : _fillPaint = Paint()
         ..color = fillColor
         ..style = PaintingStyle.fill;

  final Paint _fillPaint;
  final double? arrowCenterX;
  final _CachedBubblePath _cache = _CachedBubblePath();

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) {
      return;
    }
    canvas.drawPath(_cache.resolve(size, arrowCenterX), _fillPaint);
  }

  @override
  bool shouldRepaint(_StationPopoverBubbleFillPainter oldDelegate) =>
      oldDelegate._fillPaint.color != _fillPaint.color ||
      oldDelegate.arrowCenterX != arrowCenterX;
}

class _StationPopoverBubbleBorderPainter extends CustomPainter {
  _StationPopoverBubbleBorderPainter({
    required Color borderColor,
    required double borderWidth,
    this.arrowCenterX,
  }) : _strokePaint = Paint()
         ..color = borderColor
         ..style = PaintingStyle.stroke
         ..strokeWidth = borderWidth * 2;

  final Paint _strokePaint;
  final double? arrowCenterX;
  final _CachedBubblePath _cache = _CachedBubblePath();

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) {
      return;
    }
    final outline = _cache.resolve(size, arrowCenterX);
    // 외곽선 안쪽으로만 정확히 1x 두께 테두리를 그리기 위해 경로로 클립한 뒤
    // 2x strokeWidth로 중앙선을 그려 바깥 절반을 잘라낸다.
    canvas
      ..save()
      ..clipPath(outline)
      ..drawPath(outline, _strokePaint)
      ..restore();
  }

  @override
  bool shouldRepaint(_StationPopoverBubbleBorderPainter oldDelegate) =>
      oldDelegate._strokePaint.color != _strokePaint.color ||
      oldDelegate._strokePaint.strokeWidth != _strokePaint.strokeWidth ||
      oldDelegate.arrowCenterX != arrowCenterX;
}

class _RoleTilePalette {
  const _RoleTilePalette({
    required this.fillColor,
    required this.borderColor,
    required this.borderWidth,
    required this.textColor,
    required this.iconColor,
  });

  final Color fillColor;
  final Color borderColor;
  final double borderWidth;
  final Color textColor;
  final Color iconColor;

  factory _RoleTilePalette.resolve(
    _RoleTileSpec spec, {
    required bool selected,
    required bool disabled,
    required bool highContrast,
  }) {
    final borderWidth = highContrast
        ? _highContrastBorderWidth
        : (selected ? 1.2 : 1.0);
    if (disabled) {
      return _RoleTilePalette(
        fillColor: EasySubwayAccessibleColors.surfaceSubtle,
        borderColor: EasySubwayAccessibleColors.borderSubtle,
        borderWidth: borderWidth,
        textColor: EasySubwayAccessibleColors.contentMuted,
        iconColor: EasySubwayAccessibleColors.contentMuted,
      );
    }
    if (selected) {
      return _RoleTilePalette(
        fillColor: spec.selectedFill,
        borderColor: highContrast
            ? EasySubwayAccessibleColors.highContrastText
            : spec.selectedEdge,
        borderWidth: borderWidth,
        textColor: spec.selectedInk,
        iconColor: spec.selectedInk,
      );
    }
    return _RoleTilePalette(
      fillColor: highContrast
          ? EasySubwayAccessibleColors.surfaceDefault
          : EasySubwayAccessibleColors.surfaceSubtle,
      borderColor: highContrast
          ? EasySubwayAccessibleColors.highContrastText
          : EasySubwayAccessibleColors.borderSubtle,
      borderWidth: borderWidth,
      textColor: highContrast
          ? EasySubwayAccessibleColors.highContrastText
          : EasySubwayAccessibleColors.contentPrimary,
      iconColor: highContrast
          ? EasySubwayAccessibleColors.highContrastText
          : spec.idleIconInk,
    );
  }
}
