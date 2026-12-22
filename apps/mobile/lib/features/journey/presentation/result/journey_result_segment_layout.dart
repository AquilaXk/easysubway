part of 'journey_result_widgets.dart';

class _WalkSegmentBar extends StatelessWidget {
  const _WalkSegmentBar({
    required this.barHeight,
    required this.minutesLabel,
    super.key,
  });

  final double barHeight;
  final String? minutesLabel;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    return SizedBox(
      height: barHeight,
      child: minutesLabel == null
          ? const SizedBox(width: JourneySegmentBar._walkMinWidth)
          : _FitOrHideWalkLabel(
              child: Text(
                minutesLabel!,
                maxLines: 1,
                softWrap: false,
                textAlign: TextAlign.center,
                style: JourneySegmentBar._walkMinutesStyle(colors),
              ),
            ),
    );
  }
}

class _FitOrHideWalkLabel extends SingleChildRenderObjectWidget {
  const _FitOrHideWalkLabel({required super.child});

  @override
  RenderObject createRenderObject(BuildContext context) =>
      _RenderFitOrHideWalkLabel();
}

class _RenderFitOrHideWalkLabel extends RenderShiftedBox {
  _RenderFitOrHideWalkLabel() : super(null);

  static const double _minWidth = JourneySegmentBar._walkMinWidth;
  bool _fits = false;

  @override
  double computeMinIntrinsicWidth(double height) => _minWidth;

  @override
  double computeMaxIntrinsicWidth(double height) => _minWidth;

  @override
  double computeMinIntrinsicHeight(double width) =>
      child?.getMinIntrinsicHeight(double.infinity) ?? 0;

  @override
  double computeMaxIntrinsicHeight(double width) =>
      child?.getMaxIntrinsicHeight(double.infinity) ?? 0;

  @override
  void performLayout() {
    size = constraints.constrain(
      Size(_minWidth, constraints.hasBoundedHeight ? constraints.maxHeight : 0),
    );
    final label = child;
    if (label != null) {
      label.layout(
        BoxConstraints(maxHeight: size.height),
        parentUsesSize: true,
      );
      final childData = label.parentData! as BoxParentData;
      childData.offset = Offset(
        (size.width - label.size.width) / 2,
        (size.height - label.size.height) / 2,
      );
      _fits = label.size.width + 6.0 <= size.width;
    }
  }

  @override
  void paint(PaintingContext context, Offset offset) {
    final label = child;
    if (!_fits || label == null) return;
    final childData = label.parentData! as BoxParentData;
    context.paintChild(label, offset + childData.offset);
  }
}

/// 자식을 가로로 놓되 폭은 [weights] 비율로 남는 폭을 나눠 받고, 자식의 최소 고유
/// 폭 아래로 줄이지 않는다. 최소 폭 합이 줄 폭을 넘으면 최소 폭으로 줄을 바꿔 놓는다.
class _ProportionalWrap extends MultiChildRenderObjectWidget {
  const _ProportionalWrap({
    required this.weights,
    required this.isWalkFlags,
    required this.barHeight,
    required this.walkTop,
    required this.trackColor,
    required super.children,
    super.key,
  });

  final List<int> weights;
  final List<bool> isWalkFlags;
  final double barHeight;
  final double walkTop;
  final Color trackColor;

  @override
  RenderObject createRenderObject(BuildContext context) =>
      _RenderProportionalWrap(
        weights,
        isWalkFlags,
        barHeight,
        walkTop,
        trackColor,
      );

  @override
  void updateRenderObject(
    BuildContext context,
    _RenderProportionalWrap renderObject,
  ) {
    renderObject
      ..weights = weights
      ..isWalkFlags = isWalkFlags
      ..barHeight = barHeight
      ..walkTop = walkTop
      ..trackColor = trackColor;
  }
}

class _ProportionalWrapParentData extends ContainerBoxParentData<RenderBox> {}

class _RenderProportionalWrap extends RenderBox
    with
        ContainerRenderObjectMixin<RenderBox, _ProportionalWrapParentData>,
        RenderBoxContainerDefaultsMixin<
          RenderBox,
          _ProportionalWrapParentData
        > {
  _RenderProportionalWrap(
    this._weights,
    this._isWalkFlags,
    this._barHeight,
    this._walkTop,
    this._trackColor,
  );

  static const _gap = JourneySegmentBar._gap;
  static const _runGap = EasySubwaySpacing.sm;

  List<int> _weights;
  List<bool> _isWalkFlags;
  double _barHeight;
  double _walkTop;
  Color _trackColor;

  set weights(List<int> value) {
    if (listEquals(value, _weights)) return;
    _weights = value;
    markNeedsLayout();
  }

  set isWalkFlags(List<bool> value) {
    if (listEquals(value, _isWalkFlags)) return;
    _isWalkFlags = value;
    markNeedsPaint();
  }

  set barHeight(double value) {
    if (_barHeight == value) return;
    _barHeight = value;
    markNeedsPaint();
  }

  set walkTop(double value) {
    if (_walkTop == value) return;
    _walkTop = value;
    markNeedsPaint();
  }

  set trackColor(Color value) {
    if (_trackColor == value) return;
    _trackColor = value;
    markNeedsPaint();
  }

  @override
  void setupParentData(RenderBox child) {
    if (child.parentData is! _ProportionalWrapParentData) {
      child.parentData = _ProportionalWrapParentData();
    }
  }

  List<RenderBox> get _children {
    final children = <RenderBox>[];
    var child = firstChild;
    while (child != null) {
      children.add(child);
      child = childAfter(child);
    }
    return children;
  }

  @override
  void performLayout() {
    final children = _children;
    final maxWidth = constraints.maxWidth;
    final minimums = [
      for (final child in children)
        math.min(maxWidth, child.getMinIntrinsicWidth(double.infinity)),
    ];
    final needed =
        minimums.fold<double>(0, (sum, width) => sum + width) +
        _gap * math.max(0, children.length - 1);
    final fits = needed <= maxWidth;
    final totalWeight = math.max(
      1,
      _weights.fold<int>(0, (sum, weight) => sum + weight),
    );
    final spare = fits ? maxWidth - needed : 0.0;
    var x = 0.0;
    var y = 0.0;
    var runHeight = 0.0;
    var width = 0.0;
    for (var index = 0; index < children.length; index++) {
      final child = children[index];
      final childWidth =
          minimums[index] + spare * _weights[index] / totalWeight;
      if (x > 0 && x + childWidth > maxWidth + precisionErrorTolerance) {
        x = 0;
        y += runHeight + _runGap;
        runHeight = 0;
      }
      child.layout(
        BoxConstraints.tightFor(width: childWidth),
        parentUsesSize: true,
      );
      (child.parentData! as _ProportionalWrapParentData).offset = Offset(x, y);
      x += childWidth + _gap;
      width = math.max(width, x - _gap);
      runHeight = math.max(runHeight, child.size.height);
    }
    size = constraints.constrain(Size(fits ? maxWidth : width, y + runHeight));
  }

  @override
  void paint(PaintingContext context, Offset offset) {
    final children = _children;
    final trackPaint = Paint()..color = _trackColor;
    final radius = Radius.circular(_barHeight / 2);
    for (var index = 0; index < children.length; index++) {
      if (index >= _isWalkFlags.length || !_isWalkFlags[index]) continue;
      final child = children[index];
      final childOffset =
          (child.parentData! as _ProportionalWrapParentData).offset;
      var left = childOffset.dx;
      var right = childOffset.dx + child.size.width;
      var connectsLeft = false;
      var connectsRight = false;
      if (index > 0) {
        final prev = children[index - 1];
        final prevOffset =
            (prev.parentData! as _ProportionalWrapParentData).offset;
        if ((prevOffset.dy - childOffset.dy).abs() < 1.0) {
          connectsLeft = true;
          if (!_isWalkFlags[index - 1]) {
            left -= math.min(_barHeight / 2, prev.size.width / 2);
          }
        }
      }
      if (index + 1 < children.length) {
        final next = children[index + 1];
        final nextOffset =
            (next.parentData! as _ProportionalWrapParentData).offset;
        if ((nextOffset.dy - childOffset.dy).abs() < 1.0) {
          connectsRight = true;
          if (!_isWalkFlags[index + 1]) {
            right += math.min(_barHeight / 2, next.size.width / 2);
          }
        }
      }
      final top = offset.dy + childOffset.dy + _walkTop;
      final rect = Rect.fromLTRB(
        offset.dx + left,
        top,
        offset.dx + right,
        top + _barHeight,
      );
      context.canvas.drawRRect(
        RRect.fromRectAndCorners(
          rect,
          topLeft: connectsLeft ? Radius.zero : radius,
          bottomLeft: connectsLeft ? Radius.zero : radius,
          topRight: connectsRight ? Radius.zero : radius,
          bottomRight: connectsRight ? Radius.zero : radius,
        ),
        trackPaint,
      );
    }
    defaultPaint(context, offset);
  }
}
