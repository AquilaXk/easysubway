part of 'network_map_screen.dart';

const _keyboardPanStepPx = 80.0;

extension _NetworkMapScreenSession on _NetworkMapScreenState {
  /// 검색 모드 중 draft가 채워지면(출발/도착 설정 등) OD 상단바가 이겨야 하므로
  /// 검색 모드를 자동 종료한다(co-existence). draft 변경은 키 입력이 아니므로
  /// 이 리스너는 이 화면에 남아도 입력 지연에 영향을 주지 않는다.
  void _handleDraftChangedForSearch() {
    if (_searchMode && !widget.routeDraftController.draft.isEmpty) {
      _exitSearchMode();
    }
  }

  StationSearchRepository? get _effectiveStationSearchRepository {
    final explicit = widget.stationSearchRepository;
    if (explicit != null) {
      return explicit;
    }
    final mapRepository = widget.repository;
    return mapRepository is StationSearchRepository
        ? mapRepository as StationSearchRepository
        : null;
  }

  void _exitSearchMode() {
    _searchQueryController.clear();
    if (mounted) {
      _updateState(() => _searchMode = false);
    } else {
      _searchMode = false;
    }
    widget.onStationSearchClosed?.call();
  }

  Future<void> _recordSelectedStationSearch(
    StationSearchResult result,
    StationSearchLine? line,
  ) async {
    final repository = widget.searchHistoryRepository;
    if (repository == null) {
      return;
    }
    final selected = line ?? result.lines.firstOrNull;
    try {
      await repository.recordSearch(
        result.nameKo,
        region: routeMapDisplayRegionName(_selectedRegion ?? result.region),
        stationId: result.id,
        line: selected,
      );
    } catch (error, stackTrace) {
      reportMobileError(error, stackTrace, context: '최근 검색 저장 중 예외가 발생했습니다.');
    }
  }

  /// 검색·GPS·캔버스(신원 해석 후) 공통 오픈. 패널을 즉시 표시하고
  /// 실시간/시간표 조회는 백그라운드에서만 시작한다(표시 전 await 금지).
  void _openNearbyStationPanel(
    StationSearchResult station, {
    StationSearchLine? preferredLine,
    bool preserveFocusedStationScale = false,
  }) {
    // 인접 역 해석 중 다른 경로로 패널이 열리면 늦은 neighbor 응답을 버린다.
    _neighborSelectPanelToken++;
    final selectedLine = preferredLine ?? station.lines.firstOrNull;
    // generation을 먼저 올려 이전 요청을 무효화한 뒤 패널을 연다.
    final generation = ++_nearbyDataRequestToken;
    final request = selectedLine == null
        ? null
        : NearbyPanelRequestKey(
            stationId: station.id,
            lineId: selectedLine.id,
            generation: generation,
          );
    _updateState(() {
      _nearestStationRequestToken++;
      _selectionClearRevision++;
      _nearbyPanelVisible = true;
      _nearbySelectedStationId = station.id;
      _nearbySelectedLineId = selectedLine?.id;
      _nearbyPanelData = NetworkMapNearbyPanelData.success([station]);
      // 모든 오픈 경로 기본 탭은 시간표. 실시간은 백그라운드 prefetch.
      // keyed display는 지우지 않는다 — 키 불일치면 미표시, 일치하면 즉시 재사용.
      _nearbyDataSource = NetworkMapNearbyPanelDataSource.timetable;
      if (request != null) {
        _markNearbyRealtimeInFlight(request);
        _markNearbyTimetableInFlight(request);
      } else {
        _nearbyRealtimeRequestInFlight = false;
        _nearbyTimetableRequestInFlight = false;
        _nearbyRealtimeInFlightGeneration = null;
        _nearbyTimetableInFlightGeneration = null;
      }
      _searchPopoverStationId = station.id;
      _preserveFocusedStationScale = preserveFocusedStationScale;
    });
    if (request != null && selectedLine != null) {
      _startNearbyPanelDataLoads(station, selectedLine, request);
    }
  }

  /// #2200 캔버스에서 역을 탭하면(역 말풍선은 canvas가 이미 띄운다) 그 역을
  /// 검색과 동일한 방식([StationSearchRepository.searchStations])으로
  /// [StationSearchResult]로 해석해 [_openNearbyStationPanel]로 하단 역 정보
  /// 패널을 연다. 해석에 실패하면(저장소 없음·데이터 없음) 패널을 열지 않고
  /// canvas가 띄운 역 말풍선만 유지한다. 신원 해석 await는 허용되며, 해석 후
  /// 데이터 로드는 fire-and-forget이다.
  Future<void> _handleCanvasStationTapped(NetworkMapStation station) async {
    final repository = _effectiveStationSearchRepository;
    if (repository == null) {
      return;
    }
    final token = ++_canvasTapPanelToken;
    List<StationSearchResult> results;
    try {
      results = await repository.searchStations(station.nameKo);
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '노선도 역 탭 패널 해석 중 예외가 발생했습니다.',
      );
      // 해석 실패 → 역 말풍선만 유지(패널 없음).
      return;
    }
    if (!mounted || token != _canvasTapPanelToken) {
      return;
    }
    final match = results
        .where((result) => result.id == station.id)
        .firstOrNull;
    if (match == null) {
      // 데이터 없음 → 역 말풍선만 유지(크래시·빈 패널 금지).
      return;
    }
    final preferredLine = match.lines
        .where((line) => line.id == station.lineId)
        .firstOrNull;
    _openNearbyStationPanel(match, preferredLine: preferredLine);
  }

  /// 검색 모드일 때만 세션을 만든다. 세션이 검색 상태를 소유하므로 모드 진입
  /// 시 mount·모드 이탈 시 unmount되며, 세션의 initState가 최근 검색어 로드와
  /// 디바운스 구독을 처리한다.
  Widget? _buildSearchBody() {
    if (!_searchMode) {
      return null;
    }
    final searchRepository = _effectiveStationSearchRepository;
    if (searchRepository == null) {
      return null;
    }
    return NetworkMapSearchSession(
      key: _searchSessionKey,
      onResultFocus: _focusStationFromSearch,
      searchQueryController: _searchQueryController,
      stationSearchRepository: searchRepository,
      searchHistoryRepository: widget.searchHistoryRepository,
      favoriteRepository: widget.favoriteRepository,
      routeDraftController: widget.routeDraftController,
      regionLabel: routeMapDisplayRegionName(_selectedRegion ?? '수도권'),
    );
  }

  Future<NetworkMapLoadResult> _loadMap(int generation) async {
    var requestedRegion = _selectedRegion;
    var restoringSavedRegion = false;
    final viewportRepository = widget.viewportRepository;
    if (requestedRegion == null && viewportRepository != null) {
      try {
        requestedRegion = await viewportRepository.loadSelectedRegion();
        restoringSavedRegion = requestedRegion != null;
      } catch (error, stackTrace) {
        reportMobileError(
          error,
          stackTrace,
          context: '노선도 최근 지역 불러오기 중 예외가 발생했습니다.',
        );
      }
    }
    var data = await widget.repository.getNetworkMap(region: requestedRegion);
    final requestedDisplayName = requestedRegion == null
        ? null
        : routeMapDisplayRegionName(requestedRegion);
    final isRequestedRegionUnavailable =
        requestedDisplayName != null &&
        requestedDisplayName != '수도권' &&
        (data.stations.isEmpty ||
            !data.regions.any(
              (region) => region.displayName == requestedDisplayName,
            ));
    if (isRequestedRegionUnavailable) {
      data = await widget.repository.getNetworkMap();
    } else if (restoringSavedRegion &&
        !data.regions.any(
          (region) =>
              region.displayName ==
              routeMapDisplayRegionName(data.selectedRegion),
        )) {
      data = await widget.repository.getNetworkMap();
    }
    if (generation != _mapLoadGeneration) {
      return NetworkMapLoadResult(data: data, initialViewport: null);
    }
    if (isRequestedRegionUnavailable && !restoringSavedRegion && mounted) {
      ScaffoldMessenger.of(context).hideCurrentSnackBar();
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(context.l10n.networkMapRegionUnavailable)),
      );
    }
    // #2082/#2083 후속: 저장된(persisted) 지역이 있는 사용자는 세션 중
    // 지역 선택기를 조작하지 않는 한 _selectedRegion이 계속 null이라, 로드된
    // 실제 지역(data.selectedRegion)을 여기서 동기화해둔다. 사용자가 이미
    // _reload(region: ...)로 _selectedRegion을 명시 설정한 경우는 그 값이
    // 그대로 리포지토리 요청에 반영되어 data.selectedRegion과 같아지므로
    // 값이 보존된다(덮어써도 동일).
    _selectedRegion = data.selectedRegion;
    _restoredSavedRegion =
        restoringSavedRegion &&
        !isRequestedRegionUnavailable &&
        requestedDisplayName != null &&
        routeMapDisplayRegionName(data.selectedRegion) == requestedDisplayName;
    _cacheAvailableRegionLabels(data.regions);
    if (mounted) {
      _notifyRegionLabelChanged();
    }
    await _saveSelectedRegion(data.selectedRegion);
    final viewport = await _loadSavedViewport(data.selectedRegion);
    return NetworkMapLoadResult(data: data, initialViewport: viewport);
  }

  Future<NetworkMapLoadResult> _loadMapForRegion(
    String region, {
    bool loadStoredViewport = true,
  }) async {
    final data = await widget.repository.getNetworkMap(region: region);
    _cacheAvailableRegionLabels(data.regions);
    final viewport = loadStoredViewport
        ? await _loadSavedViewport(data.selectedRegion)
        : null;
    return NetworkMapLoadResult(data: data, initialViewport: viewport);
  }

  void _handleEscapeShortcut() {
    if (_searchMode) {
      _exitSearchMode();
      return;
    }
    _cameraController.dismissSelection();
    if (_nearbyPanelVisible) {
      _hideNearbyPanel();
    }
  }

  Map<ShortcutActivator, VoidCallback> _keyboardBindings() {
    final bindings = <ShortcutActivator, VoidCallback>{
      const SingleActivator(LogicalKeyboardKey.escape): _handleEscapeShortcut,
    };
    if (!_searchMode) {
      bindings[const SingleActivator(LogicalKeyboardKey.equal)] =
          _cameraController.zoomIn;
      bindings[const SingleActivator(LogicalKeyboardKey.add)] =
          _cameraController.zoomIn;
      bindings[const SingleActivator(LogicalKeyboardKey.numpadAdd)] =
          _cameraController.zoomIn;
      bindings[const SingleActivator(LogicalKeyboardKey.minus)] =
          _cameraController.zoomOut;
      bindings[const SingleActivator(LogicalKeyboardKey.numpadSubtract)] =
          _cameraController.zoomOut;
      bindings[const SingleActivator(LogicalKeyboardKey.arrowUp)] = () =>
          _cameraController.panBy(const Offset(0, -_keyboardPanStepPx));
      bindings[const SingleActivator(LogicalKeyboardKey.arrowDown)] = () =>
          _cameraController.panBy(const Offset(0, _keyboardPanStepPx));
      bindings[const SingleActivator(LogicalKeyboardKey.arrowLeft)] = () =>
          _cameraController.panBy(const Offset(-_keyboardPanStepPx, 0));
      bindings[const SingleActivator(LogicalKeyboardKey.arrowRight)] = () =>
          _cameraController.panBy(const Offset(_keyboardPanStepPx, 0));
    }
    return bindings;
  }
}
