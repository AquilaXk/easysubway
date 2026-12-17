part of 'network_map_screen.dart';

const _defaultMetropolitanRegions = <NetworkMapRegion>[
  NetworkMapRegion(name: '수도권'),
  NetworkMapRegion(name: '광주'),
  NetworkMapRegion(name: '대구'),
  NetworkMapRegion(name: '대전'),
  NetworkMapRegion(name: '부산'),
];

List<NetworkMapRegion> _mergeWithDefaultRegions(
  List<NetworkMapRegion> regions,
) {
  if (regions.isEmpty ||
      (regions.length == 1 && regions.first.displayName == '수도권')) {
    return _defaultMetropolitanRegions;
  }
  return regions;
}

extension _NetworkMapDraftAndRegionActions on _NetworkMapScreenState {
  void _selectRegionFromBridge(String region) {
    if (!mounted) {
      return;
    }
    // 출발·도착·경유 중 하나라도 있으면 경로 지역을 고정한다.
    if (!widget.routeDraftController.draft.isEmpty) {
      return;
    }
    final next = region.trim();
    if (next.isEmpty) {
      return;
    }
    // 이미 같은 표시 지역이면 불필요한 지도 재로드를 피한다.
    if (routeMapDisplayRegionName(next) ==
        routeMapDisplayRegionName(_selectedRegion ?? '')) {
      return;
    }
    _reload(region: next);
  }

  void _enterSearchMode() {
    final repository = _effectiveStationSearchRepository;
    if (repository == null) {
      return;
    }
    if (!widget.routeDraftController.draft.isEmpty) {
      return;
    }
    // 첫 글자 전에 카탈로그 인덱스를 올려 입력 체감 지연을 줄인다.
    unawaited(warmStationSearchCacheIfSupported(repository));
    _updateState(() => _searchMode = true);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _searchMode) {
        FocusScope.of(context).requestFocus(_searchFocusNode);
      }
    });
  }

  /// #2109 일반(비픽) 모드의 인플레이스 검색 결과 탭: 검색을 닫고 해당 역으로
  /// 카메라를 이동한 뒤 역 말풍선과 해당 역 하단 정보 패널을 띄운다.
  void _focusStationFromSearch(
    StationSearchResult result,
    StationSearchLine? line,
  ) {
    // 결과에서 고른 호선만 최근 검색에 남긴다(환승역 전 호선 마크 방지).
    unawaited(_recordSelectedStationSearch(result, line));
    // _exitSearchMode 가 이미 setState 로 검색을 닫으므로, 선택 역 상태는 그 뒤
    // 별도 setState 로 세팅해 검색 종료에 덮이지 않도록 한다.
    _exitSearchMode();
    if (!mounted) {
      return;
    }
    _openNearbyStationPanel(result, preferredLine: line);
  }

  /// #2109 검색 결과 탭으로 연 역 말풍선이 닫히면(액션 선택·닫기·배경 탭·팬) 이
  /// 화면이 들고 있는 대상 역 id도 비운다. 그러지 않으면 canvas의
  /// selectedStationId prop이 계속 역 말풍선을 다시 띄운다.
  void _dismissSearchPopover() {
    if (_searchPopoverStationId == null) {
      return;
    }
    _updateState(() => _searchPopoverStationId = null);
  }

  /// 상단바 편집 필드의 제출(엔터/검색 액션)을 검색 세션으로 위임한다.
  void _submitSearch(String query) {
    _searchSessionKey.currentState?.submitSearch(query);
  }

  Future<NetworkMapLoadResult> _startMapLoad() {
    return _loadMap(++_mapLoadGeneration);
  }

  Future<void> _saveSelectedRegion(String region) async {
    try {
      await widget.viewportRepository?.saveSelectedRegion(region);
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '노선도 최근 지역 저장 중 예외가 발생했습니다.',
      );
    }
  }

  Future<Rect?> _loadSavedViewport(String region) async {
    try {
      return await widget.viewportRepository?.loadViewport(
        routeMapDisplayRegionName(region),
      );
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '노선도 최근 화면 위치 불러오기 중 예외가 발생했습니다.',
      );
      return null;
    }
  }

  void _cacheAvailableRegionLabels(List<NetworkMapRegion> regions) {
    final merged = _mergeWithDefaultRegions(regions);
    _availableRegionLabels = merged
        .map((region) => region.displayName)
        .toList(growable: false);
  }

  void _reload({String? region}) {
    // 출발·도착·경유 중 하나라도 있으면 지역 전환을 막는다.
    if (region != null && !widget.routeDraftController.draft.isEmpty) {
      return;
    }
    _nearestStationRequestToken++;
    _updateState(() {
      _selectedRegion = region ?? _selectedRegion;
      _routeMapLineId = null;
      _resetNearbyPanelState();
      _restoredSavedRegion = false;
      _initialNearbyFocusStarted = region != null || _selectedRegion != null;
      _future = _startMapLoad();
    });
    _notifyRegionLabelChanged();
  }

  /// #2419 Fix: 노선 탭(길찾기 draft 자동검색)이 draft 역의 지역 폴백으로 쓸 수
  /// 있도록, 지역이 로드·전환될 때마다 현재 지역 표시명을 부모(홈)에 알린다.
  void _notifyRegionLabelChanged() {
    widget.onRegionLabelChanged?.call(_currentRegionDisplayName);
  }

  void _showNearbyLookupMessage(String message) {
    _nearbyLookupMessageTimer?.cancel();
    _updateState(() {
      _resetNearbyPanelState();
      _nearbyLookupMessage = message;
    });
    _nearbyLookupMessageTimer = Timer(const Duration(seconds: 4), () {
      if (!mounted) {
        return;
      }
      _updateState(() => _nearbyLookupMessage = null);
    });
  }

  void _startInitialNearbyFocus() {
    if (_initialNearbyFocusStarted ||
        _nearbySelectedStationId != null ||
        _nearbyPanelVisible) {
      return;
    }
    if (widget.viewportRepository == null) {
      return;
    }
    final locationProvider = widget.locationProvider;
    final stationRepository = widget.stationSearchRepository;
    if (locationProvider == null || stationRepository == null) {
      return;
    }
    _initialNearbyFocusStarted = true;
    unawaited(_focusInitialNearbyStation(locationProvider, stationRepository));
  }

  void _setOriginStation(NetworkMapStation station) {
    final result = widget.routeDraftController.setOrigin(
      networkMapRouteDraftStation(station, _latestMapData),
    );
    if (_showDraftSetRejection(result)) {
      return;
    }
    _dismissNearbyPanelForDraft();
  }

  void _setDestinationStation(NetworkMapStation station) {
    final result = widget.routeDraftController.setDestination(
      networkMapRouteDraftStation(station, _latestMapData),
    );
    if (_showDraftSetRejection(result)) {
      return;
    }
    _dismissNearbyPanelForDraft();
  }

  void _setWaypointStation(NetworkMapStation station) {
    final result = widget.routeDraftController.setWaypoint(
      networkMapRouteDraftStation(station, _latestMapData),
    );
    if (_showDraftSetRejection(result)) {
      return;
    }
    _dismissNearbyPanelForDraft();
  }

  bool _showDraftSetRejection(RouteDraftSetResult result) {
    final message = result.userMessage;
    if (message == null) {
      return false;
    }
    _showNearbyLookupMessage(message);
    return true;
  }

  /// #2200 역 말풍선으로 출발/경유/도착 슬롯을 지정하면 OD 경로 편집 모드로 넘어가므로
  /// #2200에서 역 탭과 함께 열린 단일 역 정보 패널을 닫는다(검색 모드가 draft
  /// 변경 시 닫히는 것과 같은 상호배제). 캔버스 역 말풍선 대상 역 id도 함께 비워
  /// 다음 프레임 rebuild가 패널을 되살리지 않게 한다. 패널·역 말풍선이 이미 없으면
  /// 불필요한 setState를 피한다.
  void _dismissNearbyPanelForDraft() {
    if (!_nearbyPanelVisible && _searchPopoverStationId == null) {
      return;
    }
    _updateState(() {
      _canvasTapPanelToken++;
      _searchPopoverStationId = null;
      _resetNearbyPanelState();
    });
  }

  void _clearOriginStation() {
    widget.routeDraftController.clearOrigin();
  }

  void _clearDestinationStation() {
    widget.routeDraftController.clearDestination();
  }

  void _clearWaypointStation() {
    widget.routeDraftController.clearWaypoint();
  }

  /// G4: 상단 오버레이 출발 칸 탭 → 기존 역 검색을 "출발역 채우기" 모드로 연다.
  /// 지도 탭 경로와 같은 [routeDraftController]로 수렴한다.
  void _pickOriginStation() {
    widget.onPickStationForSlot?.call(
      RouteDraftSlot.origin,
      _currentRegionDisplayName,
      _availableRegionLabels,
    );
  }

  /// G4: 상단 오버레이 도착 칸 탭 → 기존 역 검색을 "도착역 채우기" 모드로 연다.
  void _pickDestinationStation() {
    widget.onPickStationForSlot?.call(
      RouteDraftSlot.destination,
      _currentRegionDisplayName,
      _availableRegionLabels,
    );
  }

  /// #1948: 상단 오버레이 경유 행·추가 진입점 탭 → 역 검색을 "경유역 채우기" 모드로 연다.
  void _pickWaypointStation() {
    widget.onPickStationForSlot?.call(
      RouteDraftSlot.waypoint,
      _currentRegionDisplayName,
      _availableRegionLabels,
    );
  }

  void _selectRouteMapLine(String? lineId) {
    _updateState(() {
      _routeMapLineId = lineId;
      if (lineId != null) {
        _routeMapLineFocusRevision++;
      }
    });
  }

  Widget _buildRouteMapLineStrip(
    List<RouteMapLineChoice> choices,
    String? selectedLineId,
  ) {
    return RouteMapLineStrip(
      choices: choices,
      selectedLineId: selectedLineId,
      onSelected: _selectRouteMapLine,
      onOpenSheet: () => showRouteMapLineSheet(
        context,
        choices: choices,
        selectedLineId: selectedLineId,
        onSelected: _selectRouteMapLine,
      ),
    );
  }
}
