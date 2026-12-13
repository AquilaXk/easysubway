part of 'station_popover_menu.dart';

class _ForuiPopoverClipper extends CustomClipper<Path> {
  const _ForuiPopoverClipper({this.arrowCenterX});

  final double? arrowCenterX;

  @override
  Path getClip(Size size) =>
      _buildForuiArrowBubblePath(size, arrowCenterX: arrowCenterX);

  @override
  bool shouldReclip(_ForuiPopoverClipper oldClipper) =>
      oldClipper.arrowCenterX != arrowCenterX;
}

class _ForuiPopoverFillPainter extends CustomPainter {
  _ForuiPopoverFillPainter({required Color fillColor, this.arrowCenterX})
    : _fillPaint = Paint()
        ..color = fillColor
        ..style = PaintingStyle.fill;

  final Paint _fillPaint;
  final double? arrowCenterX;
  Size? _cachedSize;
  double? _cachedArrowCenterX;
  Path? _cachedPath;

  Path _pathFor(Size size) {
    if (_cachedSize == size &&
        _cachedArrowCenterX == arrowCenterX &&
        _cachedPath != null) {
      return _cachedPath!;
    }
    _cachedSize = size;
    _cachedArrowCenterX = arrowCenterX;
    return _cachedPath = _buildForuiArrowBubblePath(
      size,
      arrowCenterX: arrowCenterX,
    );
  }

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) {
      return;
    }
    canvas.drawPath(_pathFor(size), _fillPaint);
  }

  @override
  bool shouldRepaint(_ForuiPopoverFillPainter oldDelegate) =>
      oldDelegate._fillPaint.color != _fillPaint.color ||
      oldDelegate.arrowCenterX != arrowCenterX;
}

class _ForuiPopoverBorderPainter extends CustomPainter {
  _ForuiPopoverBorderPainter({
    required Color borderColor,
    required double borderWidth,
    this.arrowCenterX,
  }) : _strokePaint = Paint()
         ..color = borderColor
         ..style = PaintingStyle.stroke
         ..strokeWidth = borderWidth * 2;

  final Paint _strokePaint;
  final double? arrowCenterX;
  Size? _cachedSize;
  double? _cachedArrowCenterX;
  Path? _cachedPath;

  Path _pathFor(Size size) {
    if (_cachedSize == size &&
        _cachedArrowCenterX == arrowCenterX &&
        _cachedPath != null) {
      return _cachedPath!;
    }
    _cachedSize = size;
    _cachedArrowCenterX = arrowCenterX;
    return _cachedPath = _buildForuiArrowBubblePath(
      size,
      arrowCenterX: arrowCenterX,
    );
  }

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) {
      return;
    }
    final outline = _pathFor(size);
    // Clip to outline and stroke at 2x width for an exact inside-aligned
    // border (Forui FPortalArrowDecoration technique).
    canvas
      ..save()
      ..clipPath(outline)
      ..drawPath(outline, _strokePaint)
      ..restore();
  }

  @override
  bool shouldRepaint(_ForuiPopoverBorderPainter oldDelegate) =>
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
