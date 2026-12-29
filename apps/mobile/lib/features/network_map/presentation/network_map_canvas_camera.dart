part of 'network_map_canvas.dart';

extension _NetworkMapCanvasCamera on _NetworkMapCanvasState {
  /// 카메라가 source 경계 밖으로 나갈 수 있는 여유. 제스처 clamp와 핀 reveal이 같은
  /// 값을 써야 reveal이 옮긴 카메라를 다음 제스처가 되돌려 핀을 다시 가리지 않는다.
  double get _cameraViewportMargin => networkMapCameraClampMargin(
    _obscuredTop,
    obscuredBottom: _obscuredBottom,
  );

  MapCameraState _resolveCameraForLayout(
    NetworkMapData data,
    NetworkMapGeometry geometry,
    BoxConstraints constraints,
  ) {
    final fullBounds = Rect.fromLTWH(0, 0, geometry.width, geometry.height);
    // #2068 트랙 QA 후속: 저장 viewport가 없을 때의 초기 카메라는
    // 콘텐츠 중앙을 오너 라벨이 읽히는 배율로 연다. 오너 라벨 sidecar는
    // 비동기 로드라 로드 전후로 가독 배율이 바뀌므로 layoutKey에 포함해
    // 로드 완료 시 초기 카메라가 다시 계산되게 한다.
    final readableScale = _readableInitialMapScaleFor(data);
    final viewport = Size(
      constraints.hasBoundedWidth ? constraints.maxWidth : 0,
      constraints.hasBoundedHeight ? constraints.maxHeight : 0,
    );
    // 초기 화면은 상단 오버레이와 하단 시스템 안전영역에 덮이지 않는 영역에 맞춘다.
    final obscuredTop = networkMapUsableObscuredTop(
      _obscuredTop,
      viewport.height,
    );
    final obscuredBottom = networkMapUsableObscuredBottom(
      _obscuredBottom,
      viewport.height,
      obscuredTop: obscuredTop,
    );
    final visibleConstraints = constraints.copyWith(
      maxHeight: constraints.maxHeight - obscuredTop - obscuredBottom,
    );
    final initialCameraBounds = networkMapInitialCameraBounds(
      fullBounds: fullBounds,
      regionInitialBounds: geometry.initialBounds,
      viewport: Size(
        visibleConstraints.hasBoundedWidth ? visibleConstraints.maxWidth : 0,
        visibleConstraints.hasBoundedHeight ? visibleConstraints.maxHeight : 0,
      ),
      readableScale: readableScale,
    );
    // 축소 하한(#2600)은 초기 화면 배율로 캡해 첫 화면을 절대 확대하지
    // 않게 한다 — sidecar 미로드 프레임처럼 초기 배율이 하한보다 낮은
    // 상태가 있고, 거기서 밀어올리면 #1764 E·#2062 계약이 깨진다.
    final minScale = networkMapMinimumScaleForRegion(
      data.selectedRegion,
      initialFitScale: networkMapContainFitScale(
        initialCameraBounds,
        visibleConstraints,
      ),
    );
    final clampMargin = networkMapCameraClampMargin(
      obscuredTop,
      obscuredBottom: obscuredBottom,
    );
    final savedViewport = widget.initialViewport;
    final restoresSavedViewport =
        savedViewport != null &&
        savedViewport.overlaps(fullBounds.inflate(100)) &&
        savedViewport.width <= fullBounds.width * 2 &&
        savedViewport.height <= fullBounds.height * 2;
    // 저장 viewport는 마지막 카메라가 본 뷰포트 전체(오버레이 밑 포함)라
    // 그대로 복원하면 마지막 화면과 같다. 오버레이 높이를 또 반영하면 한 번
    // 열 때마다 어긋난다.
    final initialCamera = networkMapInitialCameraForRegion(
      regionBounds: restoresSavedViewport ? savedViewport : initialCameraBounds,
      fullBounds: fullBounds,
      viewport: viewport,
      minScale: minScale,
      obscuredTop: restoresSavedViewport ? 0 : obscuredTop,
      obscuredBottom: restoresSavedViewport ? 0 : obscuredBottom,
    );
    final layoutKey =
        '${data.selectedRegion}:${geometry.width}:${geometry.height}:${constraints.maxWidth}:${constraints.maxHeight}:$readableScale';
    if (_layoutKey != layoutKey) {
      final previousCamera = _camera;
      final preserveCamera =
          widget.preserveFocusedStationScale &&
          widget.focusedStationId != null &&
          _layoutRegion == data.selectedRegion &&
          previousCamera != null;
      _layoutKey = layoutKey;
      _layoutRegion = data.selectedRegion;
      _pendingCamera = null;
      _gestureActive = false;
      _cameraFocusedStationKey = null;
      _cameraFocusedLine = null;
      _camera = preserveCamera
          ? previousCamera
                .copyWith(
                  sourceBounds: fullBounds,
                  viewportSize: viewport,
                  minScale: math.min(previousCamera.scale, minScale),
                  initialScale: initialCamera.initialScale,
                  revision: previousCamera.revision + 1,
                )
                .clamped(viewportMargin: clampMargin)
          : initialCamera;
    }
    // 같은 build에서 새 layoutKey의 카메라를 항상 초기화한다.
    final camera = _focusCameraOnStation(
      _camera!,
      data,
      geometry,
      viewport: viewport,
      fullBounds: fullBounds,
      initialCameraBounds: initialCameraBounds,
      minScale: minScale,
      obscuredTop: obscuredTop,
      clampMargin: clampMargin,
    );
    return _focusCameraOnLine(
      camera,
      data,
      geometry,
      constraints,
      initialBounds: initialCameraBounds,
      minScale: minScale,
      obscuredTop: obscuredTop,
    );
  }

  bool _shouldAvoidBottomForLargeText() =>
      MediaQuery.textScalerOf(context).scale(1.0) > 1.0 &&
      MediaQuery.sizeOf(context).height >= 640 &&
      _obscuredBottom > 0;

  MapCameraState _focusCameraOnStation(
    MapCameraState camera,
    NetworkMapData data,
    NetworkMapGeometry geometry, {
    required Size viewport,
    required Rect fullBounds,
    required Rect initialCameraBounds,
    required double minScale,
    required double obscuredTop,
    required double clampMargin,
  }) {
    final focusedStation = widget.focusedStationId == null
        ? null
        : _stationLookup(data.stations).byId(widget.focusedStationId);
    if (focusedStation == null) {
      _cameraFocusedStationKey = null;
      _cameraFocusedAvoidedBottom = false;
      return camera;
    }
    final focusedStationKey = (
      focusedStation.id,
      widget.preserveFocusedStationScale,
    );
    final avoidBottom = _shouldAvoidBottomForLargeText();
    final shouldRefocus =
        _cameraFocusedStationKey != focusedStationKey ||
        (avoidBottom && !_cameraFocusedAvoidedBottom);
    if (_gestureActive || !shouldRefocus) {
      return camera;
    }
    final focusedCamera = _buildFocusedStationCamera(
      camera,
      stationCenter: Offset(
        geometry.x(focusedStation),
        geometry.y(focusedStation),
      ),
      viewport: viewport,
      fullBounds: fullBounds,
      initialCameraBounds: initialCameraBounds,
      minScale: minScale,
      obscuredTop: obscuredTop,
      clampMargin: clampMargin,
      avoidBottom: avoidBottom,
    );
    _cameraFocusedStationKey = focusedStationKey;
    _cameraFocusedAvoidedBottom = avoidBottom;
    _pendingCamera = null;
    _camera = focusedCamera;
    widget.onViewportChanged(focusedCamera.visibleSourceRect);
    return focusedCamera;
  }

  MapCameraState _buildFocusedStationCamera(
    MapCameraState camera, {
    required Offset stationCenter,
    required Size viewport,
    required Rect fullBounds,
    required Rect initialCameraBounds,
    required double minScale,
    required double obscuredTop,
    required double clampMargin,
    required bool avoidBottom,
  }) {
    if (widget.preserveFocusedStationScale) {
      return camera
          .copyWith(
            center: networkMapCameraCenterForVisibleCenter(
              stationCenter,
              scale: camera.scale,
              obscuredTop: obscuredTop,
              obscuredBottom: avoidBottom ? _obscuredBottom : 0,
            ),
            revision: camera.revision + 1,
          )
          .clamped(viewportMargin: clampMargin);
    }
    return networkMapStationFocusCameraForRegion(
      initialBounds: initialCameraBounds,
      stationCenter: stationCenter,
      fullBounds: fullBounds,
      viewport: viewport,
      minScale: minScale,
      currentScale: camera.scale,
      revision: camera.revision + 1,
      initialScaleOverride: camera.initialScale,
      obscuredTop: obscuredTop,
      obscuredBottom: _obscuredBottom,
    );
  }

  // 휴리스틱 상수: 관성 플링 감속 계수·최소 속도·더블탭 확대 배율·간격.
  static const _flingDrag = 0.08;
  static const _minFlingSpeedPxPerSec = 120.0;
  static const _doubleTapZoomFactor = 1.6;
  static const _doubleTapTimeout = Duration(milliseconds: 300);
  static const _doubleTapMaxDistancePx = 36.0;
  static const _zoomAnimationDuration = Duration(milliseconds: 200);

  void _stopCameraAnimation() {
    final listener = _cameraAnimListener;
    if (listener != null) {
      _cameraAnimController.removeListener(listener);
      _cameraAnimListener = null;
    }
    if (_cameraAnimController.isAnimating) {
      _cameraAnimController.stop();
    }
  }

  void _updateCameraForGesture(ScaleUpdateDetails details) {
    final startCamera = _gestureStartCamera;
    final startFocalPoint = _gestureStartFocalPoint;
    if (startCamera == null || startFocalPoint == null) {
      return;
    }
    if ((details.scale - 1.0).abs() > 0.02) {
      _scaleChangedInGesture = true;
    }
    final viewportCenter = startCamera.viewportSize.center(Offset.zero);
    final sourceBefore = startCamera.viewportToSourcePoint(startFocalPoint);
    final nextScale = (startCamera.scale * details.scale)
        .clamp(startCamera.minScale, startCamera.maxScale)
        .toDouble();
    final nextCenter =
        sourceBefore - (details.localFocalPoint - viewportCenter) / nextScale;
    _setCamera(
      startCamera
          .copyWith(
            center: nextCenter,
            scale: nextScale,
            revision: startCamera.revision + 1,
          )
          .clamped(viewportMargin: _cameraViewportMargin),
    );
  }

  void _endScaleGesture([ScaleEndDetails? details]) {
    if (_pendingCamera == null && _camera != null) {
      _pendingCamera = _camera;
    }
    final pendingCamera = _pendingCamera;
    final shouldFling =
        details != null &&
        !_scaleChangedInGesture &&
        pendingCamera != null &&
        mounted &&
        !MediaQuery.disableAnimationsOf(context);
    final velocity = details?.velocity.pixelsPerSecond ?? Offset.zero;
    final speed = velocity.distance;
    if (pendingCamera != null) {
      widget.onViewportChanged(pendingCamera.visibleSourceRect);
    }
    _scheduleCameraCommit();
    _gestureStartCamera = null;
    _gestureStartFocalPoint = null;
    _scaleChangedInGesture = false;
    if (_gestureActive && mounted) {
      _updateCanvasState(() {
        _gestureActive = false;
      });
    }
    if (shouldFling && speed >= _minFlingSpeedPxPerSec) {
      _startFlingInertia(pendingCamera, velocity);
    }
  }

  void _startFlingInertia(MapCameraState startCamera, Offset velocityPxPerSec) {
    _stopCameraAnimation();
    final speed = velocityPxPerSec.distance;
    final direction = velocityPxPerSec / speed;
    final simulation = FrictionSimulation(_flingDrag, 0.0, speed);
    void tick() {
      final offsetPx = direction * _cameraAnimController.value;
      final nextCamera = startCamera
          .copyWith(
            center: startCamera.center - offsetPx / startCamera.scale,
            revision: (_pendingCamera ?? _camera ?? startCamera).revision + 1,
          )
          .clamped(viewportMargin: _cameraViewportMargin);
      _setCamera(nextCamera);
    }

    _cameraAnimListener = tick;
    _cameraAnimController.addListener(tick);
    unawaited(
      _cameraAnimController.animateWith(simulation).whenComplete(() {
        if (_cameraAnimListener != tick) {
          return;
        }
        _stopCameraAnimation();
        final current = _pendingCamera ?? _camera;
        if (current != null) {
          widget.onViewportChanged(current.visibleSourceRect);
        }
      }),
    );
  }

  bool _tryHandleDoubleTapZoom(Offset localPosition) {
    final now = DateTime.now();
    final lastTime = _lastCanvasTapAt;
    final lastPos = _lastCanvasTapPosition;
    if (lastTime != null &&
        lastPos != null &&
        now.difference(lastTime) <= _doubleTapTimeout &&
        (localPosition - lastPos).distance <= _doubleTapMaxDistancePx) {
      _lastCanvasTapAt = null;
      _lastCanvasTapPosition = null;
      _dismissSelection();
      _zoomByFactor(_doubleTapZoomFactor, focalViewportPoint: localPosition);
      return true;
    }
    _lastCanvasTapAt = now;
    _lastCanvasTapPosition = localPosition;
    return false;
  }

  void _zoomByFactor(double factor, {Offset? focalViewportPoint}) {
    final startCamera = _pendingCamera ?? _camera;
    if (startCamera == null) {
      return;
    }
    _stopCameraAnimation();
    final targetScale = (startCamera.scale * factor)
        .clamp(startCamera.minScale, startCamera.maxScale)
        .toDouble();
    if ((targetScale - startCamera.scale).abs() < 0.0001) {
      return;
    }
    final viewportCenter = startCamera.viewportSize.center(Offset.zero);
    final focal = focalViewportPoint ?? viewportCenter;
    final sourceAtFocal = startCamera.viewportToSourcePoint(focal);
    final targetCenter = sourceAtFocal - (focal - viewportCenter) / targetScale;
    final targetCamera = startCamera
        .copyWith(
          center: targetCenter,
          scale: targetScale,
          revision: startCamera.revision + 1,
        )
        .clamped(viewportMargin: _cameraViewportMargin);
    _cameraMovedSinceDesignation = true;
    if (MediaQuery.disableAnimationsOf(context)) {
      _setCamera(targetCamera);
      widget.onViewportChanged(targetCamera.visibleSourceRect);
      return;
    }
    _cameraAnimController.value = 0.0;
    void tick() {
      final t = Curves.easeOutCubic.transform(
        _cameraAnimController.value.clamp(0.0, 1.0),
      );
      final currentScale =
          startCamera.scale + (targetCamera.scale - startCamera.scale) * t;
      final currentCenter = Offset.lerp(
        startCamera.center,
        targetCamera.center,
        t,
      )!;
      _setCamera(
        startCamera
            .copyWith(
              center: currentCenter,
              scale: currentScale,
              revision: (_pendingCamera ?? _camera ?? startCamera).revision + 1,
            )
            .clamped(viewportMargin: _cameraViewportMargin),
      );
    }

    _cameraAnimListener = tick;
    _cameraAnimController.addListener(tick);
    unawaited(
      _cameraAnimController
          .animateTo(1.0, duration: _zoomAnimationDuration)
          .whenComplete(() {
            if (_cameraAnimListener != tick) {
              return;
            }
            _stopCameraAnimation();
            widget.onViewportChanged(targetCamera.visibleSourceRect);
          }),
    );
  }

  void _panByViewportDelta(Offset viewportDelta) {
    final current = _pendingCamera ?? _camera;
    if (current == null) {
      return;
    }
    _stopCameraAnimation();
    _cameraMovedSinceDesignation = true;
    final nextCamera = current
        .copyWith(
          center: current.center + viewportDelta / current.scale,
          revision: current.revision + 1,
        )
        .clamped(viewportMargin: _cameraViewportMargin);
    _setCamera(nextCamera);
    widget.onViewportChanged(nextCamera.visibleSourceRect);
  }

  void _setCamera(MapCameraState camera) {
    final currentCamera = _pendingCamera ?? _camera;
    final nextCamera = currentCamera == null
        ? camera
        : networkMapCameraWithMonotonicRevision(
            current: currentCamera,
            next: camera,
          );
    if (identical(_pendingCamera, nextCamera) ||
        (_pendingCamera == null && identical(_camera, nextCamera))) {
      return;
    }
    _pendingCamera = nextCamera;
    _scheduleCameraCommit();
  }

  void _scheduleCameraCommit() {
    if (_pendingCamera == null) {
      return;
    }
    if (_cameraFrameCallbackScheduled) {
      return;
    }
    _cameraFrameCallbackScheduled = true;
    SchedulerBinding.instance.scheduleFrameCallback((_) {
      _cameraFrameCallbackScheduled = false;
      final pendingCamera = _pendingCamera;
      _pendingCamera = null;
      if (!mounted || pendingCamera == null) {
        return;
      }
      if (identical(_camera, pendingCamera)) {
        return;
      }
      _updateCanvasState(() {
        _camera = pendingCamera;
      });
    });
  }

  void _panCameraToRevealStationPopover(NetworkMapStation station) {
    final camera = _pendingCamera ?? _camera;
    if (camera == null) {
      return;
    }
    final data = _alignedData(widget.data);
    final geometry = _geometryFor(data);
    final alignedStation =
        _stationLookup(data.stations).byId(station.id) ?? station;
    final stationPoint = camera.sourceToViewportPoint(
      _stationPopoverTailAnchorSource(alignedStation, geometry),
    );
    const margin = kStationPopoverViewportMargin;
    // #2109: 배치 bbox는 build와 동일하게 stationPopoverPlacement가 계산한다
    // (규칙 중복 제거 — 한쪽만 바뀌어 패닝 bbox와 렌더 위치가 어긋나는 것 방지).
    // 패닝은 같은 viewport의 클램프 없는 이상적 배치로 최대한 노출을 시도하고,
    // 패닝이 .clamped() 한계로 다 못 드러내는 잔여는 build 경로의 viewport 클램프
    // 폴백이 처리한다.
    // 포커스(GPS/검색)는 상단 오버레이 기준 가시 중앙에 역을 두므로 하단 패널
    // 높이를 이유로 카메라를 위로 밀어 중앙 정렬 계약을 깨지 않는다. 대신
    // build 경로의 clampPosition(bottomInset: _obscuredBottom)이 말풍선을
    // 하단 패널 위쪽으로 클램프해 겹침을 막는다.
    // GPS 포커스(preserveFocusedStationScale)는 상단 오버레이 기준 가시 중앙에 역을 두는
    // 기존 계약을 유지하고, 역 탭·검색 포커스는 하단 패널 위 가시 영역으로 역과 말풍선을
    // 함께 올려 가리지 않게 한다.
    final keepCenteredIgnoringBottom =
        widget.focusedStationId == station.id &&
        widget.preserveFocusedStationScale &&
        !_shouldAvoidBottomForLargeText();
    final effectiveBottomInset = keepCenteredIgnoringBottom
        ? 0.0
        : _stationPopoverBottomInset(
            alignedStation,
            camera,
            viewportHeight: camera.viewportSize.height,
          );
    final placement = stationPopoverPlacement(
      stationPoint: stationPoint,
      viewport: camera.viewportSize,
      clampPosition: false,
      topInset: _obscuredTop,
      bottomInset: effectiveBottomInset,
      textScale: MediaQuery.textScalerOf(context).scale(1.0),
      hasStationName: alignedStation
          .displayNameOf(context.l10n)
          .trim()
          .isNotEmpty,
      hasRealtime: widget.realtimeActionFor?.call(alignedStation) != null,
      hasTimetable: widget.timetableActionFor?.call(alignedStation) != null,
      hasDetail: widget.detailActionFor?.call(alignedStation) != null,
      baseTextStyle: DefaultTextStyle.of(context).style,
    );
    final menuRect = placement.revealBounds;
    final revealOffset = stationPopoverRevealOffset(
      menuRect: menuRect,
      viewport: camera.viewportSize,
      topInset: _obscuredTop,
      bottomInset: effectiveBottomInset,
    );
    if (revealOffset == Offset.zero) {
      return;
    }
    // 뷰포트 픽셀 이동 → source 좌표 center 이동(반대 방향).
    final nextCenter = camera.center - revealOffset / camera.scale;
    // #2192: v3는 flip을 제거하고 항상 노드 위에 배치하므로, 지도 최상단(경계)
    // 역에서도 꼬리 팁이 노드에 닿은 채 메뉴 전체가 드러나려면 카메라가 source
    // 경계를 메뉴 높이만큼 넘겨 패닝할 수 있어야 한다. clamped 헤드룸을 메뉴
    // 높이+여백으로 열어 상·하단 여유를 준다(reveal offset은 필요한 방향으로만 이동하므로
    // 다른 역 배치에는 영향 없음). 잔여는 build 경로의 viewport 클램프가 처리한다.
    final headroom =
        placement.menuHeight +
        margin +
        math.max(_obscuredTop, effectiveBottomInset);
    _setCamera(
      camera
          .copyWith(center: nextCenter, revision: camera.revision + 1)
          .clamped(viewportMargin: headroom),
    );
  }

  /// 이전 위젯 대비 새로 지정된(바뀌어서 비어 있지 않은) 핀의 역 id.
  List<String> _newlyDesignatedPinStationIds(NetworkMapCanvas oldWidget) => [
    for (final (current, previous) in [
      (widget.originStationId, oldWidget.originStationId),
      (widget.waypointStationId, oldWidget.waypointStationId),
      (widget.destinationStationId, oldWidget.destinationStationId),
    ])
      if (current != null && current != previous) current,
  ];

  /// 다음 프레임(레이아웃 확정 후)에 [pinStationIds] 핀과, [menu]가 참이면 열린 팬
  /// 메뉴를 오버레이 아래로 옮긴다. 가려지지 않았으면 카메라를 건드리지 않는다.
  ///
  /// 제스처 중에는 옮기지 않고 제스처가 끝난 뒤에도 다시 시도하지 않는다. 제스처 중에
  /// 바뀐 오버레이 높이는 사용자가 조작한 지도 위치를 우선하고, 가려진 핀은 사용자가
  /// 직접 끌어 내릴 수 있다.
  void _scheduleReveal({
    List<String> pinStationIds = const [],
    bool menu = false,
  }) {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || _gestureActive) {
        return;
      }
      _panCameraToRevealPins(pinStationIds);
      final menuStation = menu
          ? _selectedStationIn(_alignedData(widget.data))
          : null;
      if (menuStation != null) {
        _panCameraToRevealStationPopover(menuStation);
      }
    });
  }

  void _panCameraToRevealPins(List<String> stationIds) {
    final camera = _pendingCamera ?? _camera;
    if (camera == null || stationIds.isEmpty) {
      return;
    }
    final data = _alignedData(widget.data);
    final geometry = _geometryFor(data);
    final currentPinIds = {
      widget.originStationId,
      widget.waypointStationId,
      widget.destinationStationId,
    };
    final lookup = _stationLookup(data.stations);
    final anchors = [
      for (final id in stationIds)
        // 지정 뒤 지워진 핀은 그릴 대상이 아니다.
        if (currentPinIds.contains(id))
          if (lookup.byId(id) case final station?)
            camera.sourceToViewportPoint(
              _stationPopoverAnchorSource(station, geometry),
            ),
    ];
    final revealDy = networkMapRevealOffsetBelowObscuredTop(
      anchorPoints: anchors,
      extentAboveAnchor: NetworkMapDraftPin.extentAboveAnchor,
      viewportHeight: camera.viewportSize.height,
      obscuredTop: _obscuredTop,
    );
    if (revealDy == 0) {
      return;
    }
    // 화면 내용을 아래로 밀면 source center는 위로 움직인다. 지도 최상단 역도
    // 오버레이 아래로 내릴 수 있도록 source 경계를 넘는 여유를 연다.
    _setCamera(
      camera
          .copyWith(
            center: camera.center - Offset(0, revealDy / camera.scale),
            revision: camera.revision + 1,
          )
          .clamped(viewportMargin: _cameraViewportMargin),
    );
  }

  /// [NetworkMapCanvas.focusedLine] 요청이 새로 오면 그 노선 역이 모두 보이게 카메라를
  /// 옮긴다. 제스처 중이면 손을 뗀 뒤 다음 build에서 옮긴다.
  MapCameraState _focusCameraOnLine(
    MapCameraState camera,
    NetworkMapData data,
    NetworkMapGeometry geometry,
    BoxConstraints constraints, {
    required Rect initialBounds,
    required double minScale,
    required double obscuredTop,
  }) {
    final request = widget.focusedLine;
    if (request == null || _gestureActive || request == _cameraFocusedLine) {
      return camera;
    }
    _cameraFocusedLine = request;
    final bounds = networkMapLineFocusBounds(
      stationCenters: [
        for (final station in data.stations)
          if (station.lineId == request.lineId)
            Offset(geometry.x(station), geometry.y(station)),
      ],
      initialBounds: initialBounds,
      sourceWidth: geometry.width,
      sourceHeight: geometry.height,
    );
    if (bounds == null) {
      return camera;
    }
    final focused = networkMapCameraForBounds(
      bounds,
      constraints,
      sourceBounds: Offset.zero & Size(geometry.width, geometry.height),
      contain: true,
      minScale: minScale,
      revision: camera.revision + 1,
      initialScaleOverride: camera.initialScale,
      obscuredTop: obscuredTop,
    );
    _pendingCamera = null;
    _camera = focused;
    widget.onViewportChanged(focused.visibleSourceRect);
    return focused;
  }
}
