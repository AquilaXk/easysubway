part of 'network_map_canvas.dart';

extension _NetworkMapCanvasOverlays on _NetworkMapCanvasState {
  Widget _buildBasemapFailureNotice(String message) {
    return IgnorePointer(
      child: Center(
        child: Semantics(
          key: const Key('routeMapBasemapErrorNotice'),
          liveRegion: true,
          label: message,
          child: ExcludeSemantics(
            child: Material(
              color: EasySubwayPalette.of(context).surfaceDefault,
              elevation: 0,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(EasySubwayRadius.control),
                side: BorderSide(
                  color: EasySubwayPalette.of(context).statusDangerContent,
                ),
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 8,
                ),
                child: Text(
                  message,
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    color: EasySubwayPalette.of(context).statusDangerContent,
                    fontSize: EasySubwayTypography.label,
                    fontWeight: EasySubwayFontWeight.emphasis,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildGestureSurface(
    MapCameraState camera,
    NetworkMapStationHitGeometry hitGeometry,
    NetworkMapGeometry geometry,
  ) {
    final l10n = context.l10n;
    return Semantics(
      label: l10n.networkMapCanvasSemantics,
      hint: l10n.networkMapCanvasHint,
      child: Listener(
        onPointerCancel: (_) => _endScaleGesture(),
        child: GestureDetector(
          behavior: HitTestBehavior.translucent,
          onScaleStart: (details) {
            _stopCameraAnimation();
            _lastCanvasTapAt = null;
            _lastCanvasTapPosition = null;
            _cameraMovedSinceDesignation = true;
            _scaleChangedInGesture = false;
            if (!_gestureActive) {
              _updateCanvasState(() {
                _gestureActive = true;
                _clearSelectionAndNotify();
              });
            }
            _gestureStartCamera = _pendingCamera ?? camera;
            _gestureStartFocalPoint = details.localFocalPoint;
          },
          onScaleUpdate: _updateCameraForGesture,
          onScaleEnd: _endScaleGesture,
          onTapUp: (details) {
            if (_tryHandleDoubleTapZoom(details.localPosition)) {
              return;
            }
            if (_trySelectRealtimeTrainAt(
              details.localPosition,
              camera,
              geometry,
            )) {
              return;
            }
            if (_selectedTrainId != null) {
              _updateCanvasState(() {
                _selectedTrainId = null;
                _clearSelectedTrainCongestion();
              });
            }
            _openNearestStation(details.localPosition, hitGeometry, camera);
          },
        ),
      ),
    );
  }

  Widget _buildStationPopoverOverlay(
    NetworkMapStation selectedStation,
    MapCameraState camera,
    NetworkMapGeometry geometry,
    BoxConstraints constraints,
  ) {
    return Builder(
      builder: (context) {
        final stationPoint = camera.sourceToViewportPoint(
          _stationPopoverTailAnchorSource(selectedStation, geometry),
        );
        final realtime = widget.realtimeActionFor?.call(selectedStation);
        final timetable = widget.timetableActionFor?.call(selectedStation);
        final detail = widget.detailActionFor?.call(selectedStation);
        final hasStationName = selectedStation
            .displayNameOf(context.l10n)
            .trim()
            .isNotEmpty;
        final textScale = MediaQuery.textScalerOf(context).scale(1.0);
        final selectedSlots = stationPopoverSelectedSlots(
          stationId: selectedStation.id,
          originStationId: widget.originStationId,
          waypointStationId: widget.waypointStationId,
          destinationStationId: widget.destinationStationId,
        );
        final disabledSlots = stationPopoverDisabledSlots(
          stationId: selectedStation.id,
          originStationId: widget.originStationId,
          waypointStationId: widget.waypointStationId,
          destinationStationId: widget.destinationStationId,
        );
        void handleAction(RouteDraftSlot slot) {
          if (stationPopoverShouldClear(slot, selectedSlots)) {
            // 재탭 → 해당 슬롯 해제.
            switch (slot) {
              case RouteDraftSlot.origin:
                widget.onClearOrigin();
              case RouteDraftSlot.waypoint:
                widget.onClearWaypoint();
              case RouteDraftSlot.destination:
                widget.onClearDestination();
            }
          } else {
            switch (slot) {
              case RouteDraftSlot.origin:
                widget.onSetOrigin(selectedStation);
              case RouteDraftSlot.waypoint:
                widget.onSetWaypoint(selectedStation);
              case RouteDraftSlot.destination:
                widget.onSetDestination(selectedStation);
            }
          }
          _dismissSelection();
        }

        // 큰 글씨(textScale >= 1.75)에서는 글자 배율을 클램프하는 좁은 말풍선 대신
        // 풀폭 접근성 바텀 액션 시트로 전환해 잘림 없이 조작하게 한다.
        if (textScale >= 1.75) {
          final maxHeight = math.max(
            180.0,
            constraints.maxHeight - _obscuredTop - _obscuredBottom - 24.0,
          );
          return Positioned(
            key: const Key('networkMapStationSheet'),
            left: 12,
            right: 12,
            bottom: _obscuredBottom + 12,
            child: StationAccessibleActionSheet(
              stationName: selectedStation.displayNameOf(context.l10n),
              selectedSlots: selectedSlots,
              disabledSlots: disabledSlots,
              maxHeight: maxHeight,
              onAction: handleAction,
              onClose: _dismissSelection,
              onRealtime: _dismissingAfter(realtime),
              onTimetable: _dismissingAfter(timetable),
              onDetail: _dismissingAfter(detail),
            ),
          );
        }
        final baseTextStyle = DefaultTextStyle.of(context).style;
        // #2109: 배치 규칙은 stationPopoverPlacement 단일 함수가 소유한다
        // (카메라 최소 패닝 _panCameraToRevealStationPopover와 동일 규칙 소비).
        final placement = stationPopoverPlacement(
          stationPoint: stationPoint,
          viewport: Size(constraints.maxWidth, constraints.maxHeight),
          clampPosition: true,
          topInset: _obscuredTop,
          bottomInset: _stationPopoverBottomInset(
            selectedStation,
            camera,
            viewportHeight: constraints.maxHeight,
          ),
          textScale: textScale,
          hasStationName: hasStationName,
          hasRealtime: realtime != null,
          hasTimetable: timetable != null,
          hasDetail: detail != null,
          baseTextStyle: baseTextStyle,
        );
        final left = placement.left;
        final menuWidth = placement.menuWidth;
        final top = placement.top;
        final clampedToTop =
            top <= _obscuredTop + kStationPopoverViewportMargin + 0.01 &&
            stationPoint.dy - placement.menuHeight < top;
        return Positioned(
          key: const Key('networkMapStationSheet'),
          left: left,
          top: clampedToTop ? top : null,
          bottom: clampedToTop
              ? null
              : constraints.maxHeight - (top + placement.menuHeight),
          width: menuWidth,
          child: StationPopoverMenu(
            key: ValueKey('stationPopoverMenu-${selectedStation.id}'),
            width: menuWidth,
            maxHeight: placement.availableHeight,
            arrowCenterX: placement.arrowCenterX,
            stationName: selectedStation.displayNameOf(context.l10n),
            selectedSlots: selectedSlots,
            disabledSlots: disabledSlots,
            onAction: handleAction,
            onClose: _dismissSelection,
            onRealtime: _dismissingAfter(realtime),
            onTimetable: _dismissingAfter(timetable),
            onDetail: _dismissingAfter(detail),
          ),
        );
      },
    );
  }

  /// 말풍선 칸을 누르면 동작을 부른 뒤 말풍선을 닫는다(출발·경유·도착과 같다).
  VoidCallback? _dismissingAfter(VoidCallback? action) {
    if (action == null) {
      return null;
    }
    return () {
      action();
      _dismissSelection();
    };
  }

  /// 역 말풍선이 열려 있는 역. 지도에서 직접 고른 역이 부모가 지정한 역보다 우선한다.
  NetworkMapStation? _selectedStationIn(NetworkMapData data) {
    final lookup = _stationLookup(data.stations);
    return lookup.byIdentity(_selectedStation) ??
        lookup.byId(widget.selectedStationId);
  }

  // 하이브리드 바탕층(#2068)을 visual camera로 마운트한다. 바탕은 region에 매핑된
  // 컴파일 .vec를 런타임 디코드해 그리며(RouteMapBasemapView), 인터랙션 좌표계와
  // 1:1 정렬된다.
  Widget _buildStructuredRouteMapCanvas(
    MapCameraState camera,
    Offset sourceOrigin,
    NetworkMapData data,
  ) {
    final attribution = _attributionTextByRegion?[data.selectedRegion];
    _ensureStructuredRouteMap(context.l10n, data);
    final map = _structuredRouteMapCache!;
    final textScale = MediaQuery.textScalerOf(context).scale(1.0);
    final largeText = textScale > 1.01;
    final isNonKoreanLocale = context.l10n.localeName != 'ko';
    final useDynamicStationLabels = largeText || isNonKoreanLocale;
    final basemapAssetId = routeMapBasemapRegionId(data.selectedRegion);
    final stationLabels = basemapAssetId == null
        ? null
        : _ownerLabelsByRegion?[basemapAssetId];
    final hasStationLabels = stationLabels?.isNotEmpty ?? false;
    final logoObstacles = basemapAssetId == null
        ? const <Rect>[]
        : (_ownerLogoObstacleRectsByRegion?[basemapAssetId] ?? const <Rect>[]);
    return Stack(
      fit: StackFit.expand,
      children: [
        RouteMapBasemapView(
          region: data.selectedRegion,
          camera: camera,
          sourceOrigin: sourceOrigin,
          attributionText: attribution,
          highlightedLineId: widget.focusedLine?.lineId,
          assets: widget.basemapAssets,
          onFailureMessageChanged: _handleBasemapFailureMessageChanged,
          stripStationLabels: useDynamicStationLabels,
          stationLabelsByStationName: stationLabels,
          bottomInset: _obscuredBottom,
        ),
        if (useDynamicStationLabels && hasStationLabels)
          RouteMapLargeTextLabelsOverlay(
            labelsByStationName: stationLabels!,
            map: map,
            design: RouteMapDesignSpace(
              designScale: _structuredDesignScaleCache ?? 1.0,
            ),
            camera: camera,
            sourceOrigin: sourceOrigin,
            labelScale: math.max(1.0, textScale),
            logoObstacleRectsSource: logoObstacles,
            localizedLabelByStationName: isNonKoreanLocale
                ? _structuredOwnerLocalizedLabelCache
                : null,
            avoidZoomControls: widget.cameraController != null,
            colors: Theme.of(context).brightness == Brightness.dark
                ? RouteMapRenderColors.dark
                : RouteMapRenderColors.light,
            topInset: _obscuredTop,
            bottomInset: _obscuredBottom,
          ),
      ],
    );
  }

  void _ensureStructuredRouteMap([
    AppLocalizations? l10n,
    NetworkMapData? dataOverride,
  ]) {
    final labels = l10n ?? lookupAppLocalizations(const Locale('ko'));
    final data = dataOverride ?? _alignedData(widget.data);
    // geometry 캐시와 동일하게 identityHashCode를 포함해, 같은 region·같은 개수라도
    // data 인스턴스가 바뀌면(좌표 수정/노선 교체) 재계산되게 한다(overlay와 정합).
    final key =
        '${labels.localeName}:${data.selectedRegion}:${identityHashCode(data.stations)}:${data.stations.length}:${data.lines.length}';
    if (_structuredCacheKey == key && _structuredRouteMapCache != null) {
      return;
    }
    _structuredCacheKey = key;
    final structured = data.toStructuredRouteMap();
    _structuredRouteMapCache = structured;
    _structuredDesignScaleCache = routeMapDesignSpaceFor(
      structured,
    ).designScale;
    _structuredTransferGroupCache = {
      for (final group in structured.transferGroups) group.stationId: group,
    };
    _structuredLineColorsCache = routeMapLineColors({
      for (final line in data.lines) line.id: line.color,
    });
    _structuredOwnerLocalizedLabelCache = {
      for (final station in data.stations)
        station.nameKo: routeMapStationLabel(station.localizedNameOf(labels)),
    };
    _realtimeTrainProjectorCache = RealtimeTrainProjector.fromMapData(
      data: data,
      structuredMap: structured,
      lineColors: _structuredLineColorsCache!,
    );
  }

  void _scheduleRealtimeTrainContextSync(
    MapCameraState camera,
    NetworkMapGeometry geometry,
    NetworkMapData data,
  ) {
    final controller = _realtimeTrainController;
    final projector = _realtimeTrainProjectorCache;
    if (controller == null || projector == null) {
      return;
    }
    final designScale = _structuredDesignScaleCache ?? 1.0;
    final visibleByZoom = shouldShowRealtimeTrains(
      camera: camera,
      designScale: designScale,
    );
    final visibleRawRect = camera.visibleSourceRect
        .shift(geometry.origin)
        .inflate(80 / camera.scale);
    final visibleLines = visibleByZoom && projector.hasCoverage
        ? projector.visibleCoveredLines(visibleRawRect)
        : const <RealtimeCoveredLine>[];
    final priorityLineId = widget.focusedLine?.lineId;
    final syncKey =
        '${identityHashCode(projector)}:$visibleByZoom:$priorityLineId:'
        '${visibleLines.map((line) => line.lineId).join(",")}';
    if (_lastRealtimeSyncKey == syncKey) {
      return;
    }
    _lastRealtimeSyncKey = syncKey;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || _realtimeTrainController != controller) {
        return;
      }
      controller.updateContext(
        projector: projector,
        visibleByZoom: visibleByZoom,
        visibleLines: visibleLines,
        priorityLineId: priorityLineId,
      );
      if (!visibleByZoom && _selectedTrainId != null) {
        _updateCanvasState(() {
          _selectedTrainId = null;
          _clearSelectedTrainCongestion();
        });
      }
    });
  }

  bool _trySelectRealtimeTrainAt(
    Offset viewportPoint,
    MapCameraState camera,
    NetworkMapGeometry geometry,
  ) {
    final controller = _realtimeTrainController;
    final designScale = _structuredDesignScaleCache ?? 1.0;
    if (controller == null ||
        !shouldShowRealtimeTrains(camera: camera, designScale: designScale)) {
      return false;
    }
    final markerSize = realtimeTrainMarkerSize(
      camera: camera,
      designScale: designScale,
    );
    final visible = cullRealtimeTrainsForViewport(
      trains: controller.evaluateAt(1.0),
      camera: camera,
      sourceOrigin: geometry.origin,
      markerSize: markerSize,
      transferBadges: _realtimeTrainProjectorCache?.transferBadges ?? const [],
    );
    final hit = hitTestRealtimeTrainMarker(
      viewportPoint: viewportPoint,
      visibleMarkers: visible,
      markerSize: markerSize,
    );
    if (hit == null) {
      return false;
    }
    _selectRealtimeTrain(hit.train);
    return true;
  }

  void _clearSelectedTrainCongestion() {
    _trainCongestionRequestId++;
    _selectedTrainCongestion = null;
    _selectedTrainCongestionTrainId = null;
  }

  void _selectRealtimeTrain(ProjectedRealtimeTrain train) {
    final requestId = _trainCongestionRequestId + 1;
    _updateCanvasState(() {
      _selectedStation = null;
      _selectedTrainId = train.id;
      _trainCongestionRequestId = requestId;
      _selectedTrainCongestion = null;
      _selectedTrainCongestionTrainId = null;
    });
    widget.onSelectionDismissed();
    final repository = widget.realtimeTrainCongestionRepository;
    if (repository != null &&
        supportsRealtimeTrainCongestion(train.canonicalLineId)) {
      unawaited(_loadTrainCongestion(repository, train, requestId));
    }
  }

  Future<void> _loadTrainCongestion(
    RealtimeTrainCongestionRepository repository,
    ProjectedRealtimeTrain train,
    int requestId,
  ) async {
    try {
      final snapshot = await repository.trainCongestion(
        RealtimeTrainCongestionQuery(
          lineId: train.canonicalLineId,
          trainNo: train.trainNo,
        ),
      );
      if (!mounted ||
          requestId != _trainCongestionRequestId ||
          _selectedTrainId != train.id ||
          !snapshot.hasCars) {
        return;
      }
      _updateCanvasState(() {
        _selectedTrainCongestion = snapshot;
        _selectedTrainCongestionTrainId = train.id;
      });
    } catch (_) {
      // 조회 실패 시 혼잡도 영역만 숨기고 열차 정보 팝오버는 그대로 둔다.
    }
  }

  List<Widget> _buildRealtimeTrainHitTargets(
    MapCameraState camera,
    NetworkMapGeometry geometry,
  ) {
    final controller = _realtimeTrainController;
    final designScale = _structuredDesignScaleCache ?? 1.0;
    if (controller == null ||
        !shouldShowRealtimeTrains(camera: camera, designScale: designScale)) {
      return const [];
    }
    final markerSize = realtimeTrainMarkerSize(
      camera: camera,
      designScale: designScale,
    );
    return [
      Positioned.fill(
        child: ListenableBuilder(
          listenable: controller,
          builder: (context, _) {
            final visible = cullRealtimeTrainsForViewport(
              trains: controller.evaluateAt(1.0),
              camera: camera,
              sourceOrigin: geometry.origin,
              markerSize: markerSize,
              transferBadges:
                  _realtimeTrainProjectorCache?.transferBadges ?? const [],
            );
            if (visible.isEmpty) {
              return const SizedBox.shrink();
            }
            final hitWidth = math.max(
              EasySubwayTouchTarget.iconOnly,
              markerSize.width,
            );
            final hitHeight = math.max(
              EasySubwayTouchTarget.iconOnly,
              markerSize.height,
            );
            return Stack(
              children: [
                for (final marker in visible)
                  Positioned(
                    left: marker.screenCenter.dx - hitWidth * 0.5,
                    top: marker.screenCenter.dy - hitHeight * 0.5,
                    width: hitWidth,
                    height: hitHeight,
                    child: Semantics(
                      button: true,
                      label: [
                        context.l10n.realtimeTrainLabel(
                          marker.train.localizedLineNameOf(context.l10n),
                          marker.train.trainNo,
                        ),
                        marker.train.statusSummaryOf(context.l10n),
                      ].join(' '),
                      child: GestureDetector(
                        key: Key('realtimeTrainHitTarget-${marker.train.id}'),
                        behavior: HitTestBehavior.translucent,
                        onTap: () => _selectRealtimeTrain(marker.train),
                      ),
                    ),
                  ),
              ],
            );
          },
        ),
      ),
    ];
  }

  Widget? _buildRealtimeTrainPopoverOverlay(
    MapCameraState camera,
    NetworkMapGeometry geometry,
    BoxConstraints constraints,
  ) {
    final controller = _realtimeTrainController;
    final selectedId = _selectedTrainId;
    final designScale = _structuredDesignScaleCache ?? 1.0;
    if (controller == null ||
        selectedId == null ||
        !shouldShowRealtimeTrains(camera: camera, designScale: designScale)) {
      return null;
    }
    return Positioned.fill(
      child: ListenableBuilder(
        listenable: controller,
        builder: (context, _) {
          ProjectedRealtimeTrain? train;
          for (final candidate in controller.evaluateAt(1.0)) {
            if (candidate.id == selectedId) {
              train = candidate;
              break;
            }
          }
          if (train == null) {
            return const SizedBox.shrink();
          }
          final congestion = _selectedTrainCongestionTrainId == train.id
              ? _selectedTrainCongestion
              : null;
          final hasCongestion =
              congestion != null && congestion.cars.isNotEmpty;
          final anchor = realtimeTrainRightLaneScreenCenter(
            sourcePosition: train.sourcePosition,
            headingRadians: train.headingRadians,
            camera: camera,
            sourceOrigin: geometry.origin,
            markerSize: realtimeTrainMarkerSize(
              camera: camera,
              designScale: designScale,
            ),
            transferBadges:
                _realtimeTrainProjectorCache?.transferBadges ?? const [],
          );
          final textScale = MediaQuery.textScalerOf(
            context,
          ).scale(1.0).clamp(1.0, 1.6);
          const margin = 12.0;
          final cardWidth = math.min(
            constraints.maxWidth - margin * 2,
            (hasCongestion ? 328.0 : 208.0) * textScale,
          );
          final cardHeight = (hasCongestion ? 228.0 : 124.0) * textScale;
          final maxLeft = math.max(
            margin,
            constraints.maxWidth - cardWidth - margin,
          );
          final left = (anchor.dx - cardWidth * 0.5).clamp(margin, maxLeft);
          final preferredTop = anchor.dy - cardHeight - 16.0;
          final minTop = _obscuredTop + margin;
          final maxTop = math.max(
            minTop,
            constraints.maxHeight - _obscuredBottom - cardHeight - margin,
          );
          final top = preferredTop >= minTop
              ? preferredTop.clamp(minTop, maxTop)
              : (anchor.dy + 18.0).clamp(minTop, maxTop);
          return Stack(
            children: [
              Positioned(
                left: left,
                top: top,
                width: cardWidth,
                child: RealtimeTrainPopover(
                  train: train,
                  congestion: congestion,
                  onClose: () => _updateCanvasState(() {
                    _selectedTrainId = null;
                    _clearSelectedTrainCongestion();
                  }),
                ),
              ),
            ],
          );
        },
      ),
    );
  }

  /// 역 말풍선 꼬리 팁이 닿을 앵커의 source 좌표(#2068 QA). 노드 바닥에서
  /// 노드 높이의 2/3만큼 위, 즉 ([_stationPopoverAnchorSource])에서 높이의 1/6만큼
  /// 위로 올라간 지점이다.
  /// build(렌더)와 [_panCameraToRevealStationPopover](카메라)가 같은 앵커를 소비하도록
  /// 단일 헬퍼로 둔다. **역 말풍선 전용** — 드래프트 핀은 이동 없이
  /// [_stationPopoverAnchorSource](정중앙)를 그대로 쓴다.
  double _stationPopoverNodeHeight(NetworkMapStation station) {
    _ensureStructuredRouteMap();
    final group = _structuredTransferGroupCache?[station.id];
    return stationPopoverAnchorNodeHeight(
      memberPositions: group?.memberPositions ?? const <Offset>[],
      designScale: _structuredDesignScaleCache ?? 1.0,
    );
  }

  double _stationPopoverBottomInset(
    NetworkMapStation station,
    MapCameraState camera, {
    required double viewportHeight,
  }) {
    if (_obscuredBottom <= 0) {
      return 0.0;
    }
    final clearance = stationPopoverNodeBottomClearance(
      nodeHeight: _stationPopoverNodeHeight(station),
      cameraScale: camera.scale,
      bottomInset: _obscuredBottom,
      viewportHeight: viewportHeight,
      topInset: _obscuredTop,
    );
    return _obscuredBottom + clearance;
  }

  Offset _stationPopoverTailAnchorSource(
    NetworkMapStation station,
    NetworkMapGeometry geometry,
  ) {
    final center = _stationPopoverAnchorSource(station, geometry);
    return stationPopoverTailAnchorPoint(
      nodeCenter: center,
      nodeHeight: _stationPopoverNodeHeight(station),
    );
  }

  /// 노드 **정중앙**의 source 좌표(#2192). 환승역은 렌더 캡슐의 시각 중심으로,
  /// 일반역은 노드 좌표 그대로 유도한 뒤 [NetworkMapGeometry] 원점을 빼
  /// [MapCameraState.sourceToViewportPoint] 입력 좌표계로 맞춘다.
  /// 드래프트 핀(출발·경유·도착)이 이 좌표를 그대로 앵커로 쓴다. 역 말풍선은
  /// 여기서 한 번 더 올린 [_stationPopoverTailAnchorSource]를 쓴다(#2068 QA).
  Offset _stationPopoverAnchorSource(
    NetworkMapStation station,
    NetworkMapGeometry geometry,
  ) {
    _ensureStructuredRouteMap();
    final data = _alignedData(widget.data);
    final alignedStation =
        _stationLookup(data.stations).byId(station.id) ?? station;
    final tapped = Offset(
      alignedStation.position.x.toDouble(),
      alignedStation.position.y.toDouble(),
    );
    final group = _structuredTransferGroupCache?[alignedStation.id];
    final center = group == null
        ? tapped
        : stationPopoverTransferAnchor(
            memberPositions: group.memberPositions,
            tappedPosition: tapped,
            designScale: _structuredDesignScaleCache ?? 1.0,
          );
    return Offset(
      center.dx - geometry.origin.dx,
      center.dy - geometry.origin.dy,
    );
  }
}
