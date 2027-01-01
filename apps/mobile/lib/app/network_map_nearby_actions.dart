part of 'network_map_screen.dart';

extension _NetworkMapNearbyActions on _NetworkMapScreenState {
  void _markNearbyRealtimeInFlight(NearbyPanelRequestKey request) {
    _nearbyRealtimeRequestInFlight = true;
    _nearbyRealtimeInFlightGeneration = request.generation;
  }

  void _markNearbyTimetableInFlight(NearbyPanelRequestKey request) {
    _nearbyTimetableRequestInFlight = true;
    _nearbyTimetableInFlightGeneration = request.generation;
  }

  void _clearNearbyRealtimeInFlightIf(NearbyPanelRequestKey request) {
    if (_nearbyRealtimeInFlightGeneration != request.generation) {
      return;
    }
    _nearbyRealtimeRequestInFlight = false;
    _nearbyRealtimeInFlightGeneration = null;
  }

  void _clearNearbyTimetableInFlightIf(NearbyPanelRequestKey request) {
    if (_nearbyTimetableInFlightGeneration != request.generation) {
      return;
    }
    _nearbyTimetableRequestInFlight = false;
    _nearbyTimetableInFlightGeneration = null;
  }

  /// 현재 패널에 반영해도 되는 최신 요청인지 검사한다.
  /// `mounted`만으로 setState 하지 않도록 완료 경로에서 반드시 호출한다.
  bool _isCurrentNearbyRequest(NearbyPanelRequestKey request) {
    return mounted &&
        _nearbyPanelVisible &&
        request.matches(
          stationId: _nearbySelectedStationId,
          lineId: _nearbySelectedLineId,
          generation: _nearbyDataRequestToken,
        );
  }

  bool _nearbyRealtimeDisplayMatchesCurrent() {
    final display = _nearbyRealtimeDisplay;
    return display != null &&
        display.stationId == _nearbySelectedStationId &&
        display.lineId == _nearbySelectedLineId;
  }

  bool _nearbyTimetableDisplayMatchesCurrent() {
    final display = _nearbyTimetableDisplay;
    return display != null &&
        display.stationId == _nearbySelectedStationId &&
        display.lineId == _nearbySelectedLineId;
  }

  /// 현재 역·호선 키와 맞는 응답만 넘긴다. 없고 받는 중이면 loading, 받는 중도
  /// 아니면 받은 응답이 없는 것이라 unavailable이다.
  RealtimeSnapshot get _nearbyRealtimeForDisplay {
    final display = _nearbyRealtimeDisplay;
    if (display != null &&
        display.stationId == _nearbySelectedStationId &&
        display.lineId == _nearbySelectedLineId) {
      return display.snapshot;
    }
    return _nearbyRealtimeRequestInFlight
        ? const RealtimeSnapshot.loading()
        : const RealtimeSnapshot.unavailable();
  }

  /// 시간표를 받는 중이라 아직 줄 시간표가 없는 상태.
  bool get _nearbyTimetableLoading =>
      _nearbyTimetableRequestInFlight && _nearbyTimetableForDisplay == null;

  StationTimetable? get _nearbyTimetableForDisplay {
    final display = _nearbyTimetableDisplay;
    if (display != null &&
        display.stationId == _nearbySelectedStationId &&
        display.lineId == _nearbySelectedLineId) {
      return display.timetable;
    }
    return null;
  }

  void _resetNearbyPanelState() {
    // 닫힌 뒤 완료되는 요청이 UI를 건드리지 않도록 generation을 무효화한다.
    _nearbyDataRequestToken++;
    _neighborSelectPanelToken++;
    _nearbyPanelVisible = false;
    _nearbyPanelExpanded = false;
    _nearbySelectedStationId = null;
    _preserveFocusedStationScale = false;
    _nearbySelectedLineId = null;
    _nearbyPanelData =
        const NetworkMapNearbyPanelData<StationSearchResult>.idle();
    _nearbyRealtimeDisplay = null;
    _nearbyRealtimeStationNamesByKo = const <String, StationNameRecord>{};
    _nearbyDataSource = NetworkMapNearbyPanelDataSource.realtime;
    _nearbyTimetableDisplay = null;
    _nearbyRealtimeRequestInFlight = false;
    _nearbyTimetableRequestInFlight = false;
    _nearbyRealtimeInFlightGeneration = null;
    _nearbyTimetableInFlightGeneration = null;
  }

  /// 실시간과 시간표를 같은 요청 키로 병렬 로드한다.
  void _startNearbyPanelDataLoads(
    StationSearchResult station,
    StationSearchLine line,
    NearbyPanelRequestKey request,
  ) {
    unawaited(_loadNearbyRealtime(station, line, request: request));
    unawaited(_loadNearbyTimetable(station, line, request: request));
  }

  /// fresh/stale/unsupported 응답은 상태·기준 시각을 그대로 display cache에 보관한다.
  bool _isCacheableNearbyRealtime(RealtimeSnapshot snapshot) {
    return snapshot.status == RealtimeSnapshotStatus.fresh ||
        snapshot.status == RealtimeSnapshotStatus.stale ||
        snapshot.status == RealtimeSnapshotStatus.unsupported;
  }

  /// 실시간 요청의 unavailable/empty/timeout 시 침묵형 시간표 전환(fallback) 대신
  /// 실시간 패널 상태를 unavailable로 기록하여 사용자 명시적 선택(CTA)을 유도한다.
  Future<void> _handleNearbyRealtimeUnavailable(
    StationSearchResult station,
    StationSearchLine line, {
    required NearbyPanelRequestKey request,
  }) async {
    if (!mounted || !_isCurrentNearbyRequest(request)) {
      return;
    }
    _updateState(() {
      _nearbyRealtimeDisplay = NetworkMapNearbyRealtimeDisplay(
        stationId: request.stationId,
        lineId: request.lineId,
        snapshot: const RealtimeSnapshot.unavailable(),
      );
    });
  }

  void _selectNearbyLine(StationSearchLine line) {
    if (_nearbySelectedLineId == line.id || _nearbyPanelData.results.isEmpty) {
      return;
    }
    final station = _nearbyPanelData.results.first;
    final request = NearbyPanelRequestKey(
      stationId: station.id,
      lineId: line.id,
      generation: ++_nearbyDataRequestToken,
    );
    // 호선 변경 시 모드 유지. 이전 호선 display는 키 불일치로 미표시.
    _updateState(() {
      _nearbySelectedLineId = line.id;
      _markNearbyRealtimeInFlight(request);
      _markNearbyTimetableInFlight(request);
    });
    _startNearbyPanelDataLoads(station, line, request);
  }

  void _toggleNearbyDataSource() {
    if (_nearbyPanelData.results.isEmpty) {
      return;
    }
    final station = _nearbyPanelData.results.first;
    final line = station.lines
        .where((candidate) => candidate.id == _nearbySelectedLineId)
        .firstOrNull;
    if (line == null) {
      return;
    }
    final next = _nearbyDataSource == NetworkMapNearbyPanelDataSource.realtime
        ? NetworkMapNearbyPanelDataSource.timetable
        : NetworkMapNearbyPanelDataSource.realtime;
    _updateState(() {
      _nearbyDataSource = next;
    });
    if (next == NetworkMapNearbyPanelDataSource.realtime) {
      // 현재 키 캐시가 있으면 즉시 표시만 하고 재요청하지 않는다.
      if (_nearbyRealtimeDisplayMatchesCurrent()) {
        return;
      }
      // 오픈 시 prefetch가 진행 중이면 재사용해 세대만 올리지 않는다.
      if (_nearbyRealtimeRequestInFlight) {
        return;
      }
      _requestNearbyRealtime(station, line);
      return;
    }
    if (_nearbyTimetableDisplayMatchesCurrent()) {
      return;
    }
    if (_nearbyTimetableRequestInFlight) {
      return;
    }
    final request = NearbyPanelRequestKey(
      stationId: station.id,
      lineId: line.id,
      generation: ++_nearbyDataRequestToken,
    );
    _updateState(() {
      _markNearbyTimetableInFlight(request);
      _nearbyRealtimeRequestInFlight = false;
      _nearbyRealtimeInFlightGeneration = null;
    });
    unawaited(_loadNearbyTimetable(station, line, request: request));
  }

  /// 실시간 줄의 새로고침. 같은 역·노선을 다시 받는다. 받는 중이면 겹쳐 보내지 않는다.
  void _refreshNearbyRealtime(
    StationSearchResult station,
    StationSearchLine line,
  ) {
    if (_nearbyRealtimeRequestInFlight) {
      return;
    }
    _requestNearbyRealtime(station, line);
  }

  /// 새 generation으로 실시간만 다시 받는다. generation을 올리면 반대 채널의 이전
  /// 요청은 무효라, 고아 in-flight로 재요청이 영구 스킵되지 않게 그 플래그도 정리한다.
  void _requestNearbyRealtime(
    StationSearchResult station,
    StationSearchLine line,
  ) {
    final request = NearbyPanelRequestKey(
      stationId: station.id,
      lineId: line.id,
      generation: ++_nearbyDataRequestToken,
    );
    _updateState(() {
      _markNearbyRealtimeInFlight(request);
      _nearbyTimetableRequestInFlight = false;
      _nearbyTimetableInFlightGeneration = null;
    });
    unawaited(_loadNearbyRealtime(station, line, request: request));
  }

  /// 하단 시트가 지금 [stationId] 역을 보여 주는지. 말풍선의 실시간·전체 시간표는
  /// 시트의 역에서 동작하므로, 말풍선이 가리키는 역과 같을 때만 둔다.
  bool _nearbyPanelShowsStation(String stationId) =>
      _nearbyPanelVisible &&
      _nearbyPanelData.results.firstOrNull?.id == stationId;

  /// 역 말풍선의 실시간 칸.
  VoidCallback? _popoverRealtimeAction(NetworkMapStation popoverStation) =>
      _nearbyPanelShowsStation(popoverStation.id) ? _openNearbyRealtime : null;

  /// 역 말풍선의 전체 시간표 칸.
  VoidCallback? _popoverTimetableAction(
    NetworkMapStation popoverStation,
    NetworkMapData data,
  ) {
    if (!_nearbyPanelShowsStation(popoverStation.id)) {
      return null;
    }
    return () => _openNearbyStationTimetable(
      _nearbyPanelData.results.first,
      _adjacentStationsFor(data),
    );
  }

  /// 역 말풍선의 상세. 하단 패널의 같은 역을 상세로 펼친다.
  VoidCallback? _popoverDetailAction(NetworkMapStation popoverStation) {
    if (_effectiveStationSearchRepository == null) {
      return null;
    }
    return () => unawaited(_openStationDetailFromPopover(popoverStation));
  }

  Future<void> _openStationDetailFromPopover(NetworkMapStation station) async {
    if (_nearbyPanelShowsStation(station.id)) {
      _openNearbyStationDetail();
      return;
    }
    await _handleCanvasStationTapped(station);
    if (!mounted || !_nearbyPanelShowsStation(station.id)) {
      return;
    }
    _openNearbyStationDetail();
  }

  /// 역 말풍선의 실시간. 하단 패널을 실시간으로 바꾸고 역 상세로 펼친다.
  void _openNearbyRealtime() {
    if (_nearbyDataSource != NetworkMapNearbyPanelDataSource.realtime) {
      _toggleNearbyDataSource();
    }
    _nearbyStationDetailAction?.call();
  }

  /// 방면 카드·역 말풍선의 전체 시간표. 역 상세 하단 줄과 같은 역 시간표 화면을 연다.
  void _openNearbyStationTimetable(
    StationSearchResult station,
    NearbyAdjacentStations adjacent,
  ) {
    unawaited(
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => StationTimetableScreen(
            stationId: station.id,
            stationName: station.nameKo,
            stationNameEn: station.nameEn,
            stationNameJa: station.nameJa,
            stationNameZhHans: station.nameZhHans,
            stationNameZhHant: station.nameZhHant,
            lines: station.lines,
            initialLineId: _nearbySelectedLineId,
            repository: widget.timetableRepository,
            previousStation: adjacent.leftName,
            nextStation: adjacent.rightName,
            previousStationDisplayName: adjacent.leftDisplayNameOf(
              context.l10n,
            ),
            nextStationDisplayName: adjacent.rightDisplayNameOf(context.l10n),
          ),
        ),
      ),
    );
  }

  void _hideNearbyPanel() {
    final preserveFocusedStationScale = _preserveFocusedStationScale;
    _updateState(() {
      _resetNearbyPanelState();
      _preserveFocusedStationScale = preserveFocusedStationScale;
    });
  }

  /// 역 상세 저장소가 있을 때만 "상세 보기"를 탭 가능 컨트롤로 노출한다.
  VoidCallback? get _nearbyStationDetailAction =>
      _effectiveStationSearchRepository != null
      ? _openNearbyStationDetail
      : null;

  void _openNearbyStationDetail() {
    final results = _nearbyPanelData.results;
    if (results.isEmpty) {
      return;
    }
    final stationRepository = _effectiveStationSearchRepository;
    if (stationRepository == null) {
      return;
    }
    // 펼친 역 상세가 지도를 덮으므로 그 뒤의 역 말풍선은 닫는다.
    _updateState(() {
      _nearbyPanelExpanded = true;
      _searchPopoverStationId = null;
      _canvasStationPopoverOpen = false;
      _selectionClearRevision++;
    });
  }

  NearbyAdjacentStations _adjacentStationsFor(NetworkMapData data) {
    final selectedStationId = _nearbySelectedStationId;
    if (selectedStationId == null) {
      return const NearbyAdjacentStations();
    }
    final pair = networkMapAdjacentStationPair(
      stations: data.stations,
      edges: data.edges,
      stationId: selectedStationId,
      lineId: _nearbySelectedLineId,
    );
    return NearbyAdjacentStations(
      leftName: pair.leftName,
      leftNameEn: pair.leftNameEn ?? '',
      leftNameJa: pair.leftNameJa ?? '',
      leftNameZhHans: pair.leftNameZhHans ?? '',
      leftNameZhHant: pair.leftNameZhHant ?? '',
      rightName: pair.rightName,
      rightNameEn: pair.rightNameEn ?? '',
      rightNameJa: pair.rightNameJa ?? '',
      rightNameZhHans: pair.rightNameZhHans ?? '',
      rightNameZhHant: pair.rightNameZhHant ?? '',
      leftStationId: pair.leftStationId,
      rightStationId: pair.rightStationId,
    );
  }
}
