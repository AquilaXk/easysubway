part of 'network_map_screen.dart';

extension _NetworkMapNearbyLoaders on _NetworkMapScreenState {
  void _clearNearbyRealtimeInFlightState(NearbyPanelRequestKey request) {
    if (mounted) {
      _updateState(() => _clearNearbyRealtimeInFlightIf(request));
    } else {
      _clearNearbyRealtimeInFlightIf(request);
    }
  }

  void _clearNearbyTimetableInFlightState(NearbyPanelRequestKey request) {
    if (mounted) {
      _updateState(() => _clearNearbyTimetableInFlightIf(request));
    } else {
      _clearNearbyTimetableInFlightIf(request);
    }
  }

  Future<void> _showNearestStationFanMenu() async {
    final l10n = context.l10n;
    final requestToken = ++_nearestStationRequestToken;
    _nearbyLookupMessageTimer?.cancel();
    _nearbyLookupMessageTimer = null;
    _updateState(() {
      _nearbyLookupMessage = null;
      _searchPopoverStationId = null;
      _canvasStationPopoverOpen = false;
      _selectionClearRevision++;
      _resetNearbyPanelState();
      _nearbyPanelData =
          const NetworkMapNearbyPanelData<StationSearchResult>.loading();
      // 이 setState로 rebuild되는 동안 자동 초기 위치 조회가 중복 실행되지 않게
      // 한다. GPS 요청이 다른 지역을 로드한 뒤에도 이 값은 유지한다.
      _initialNearbyFocusStarted = true;
    });
    bool isCurrentRequest() =>
        mounted && requestToken == _nearestStationRequestToken;

    final locationProvider = widget.locationProvider;
    final stationRepository = widget.stationSearchRepository;
    if (locationProvider == null || stationRepository == null) {
      if (!isCurrentRequest()) {
        return;
      }
      _showNearbyLookupMessage(l10n.searchLocationCheckFailed);
      return;
    }
    try {
      final location = await locationProvider.currentLocation();
      if (!isCurrentRequest()) {
        return;
      }
      final blockedMessage = location.nearbySearchBlockedMessageOf(l10n);
      if (blockedMessage != null) {
        _showNearbyLookupMessage(blockedMessage);
        return;
      }
      final results = await stationRepository.searchNearbyStations(
        location,
        limit: 1,
      );
      if (!isCurrentRequest()) {
        return;
      }
      if (results.isEmpty) {
        _showNearbyLookupMessage(l10n.searchNearbyEmpty);
        return;
      }

      final pendingResult = results.first;
      var targetMap = await _future;
      var regionChanged = false;
      if (!isCurrentRequest()) {
        return;
      }

      if (routeMapDisplayRegionName(targetMap.data.selectedRegion) !=
          pendingResult.region) {
        // 경로 칸이 하나라도 있으면 지역을 바꾸지 않는다.
        if (!widget.routeDraftController.draft.isEmpty) {
          _showNearbyLookupMessage(l10n.networkMapRegionChangeLocked);
          return;
        }
        final matchingRegions = targetMap.data.regions
            .where((region) => region.displayName == pendingResult.region)
            .toList(growable: false);
        if (matchingRegions.length != 1) {
          _showNearbyLookupMessage(l10n.searchNearbyLoadFailed);
          return;
        }
        targetMap = await _loadMapForRegion(matchingRegions.single.name);
        if (!isCurrentRequest()) {
          return;
        }
        regionChanged = true;
      }

      if (!targetMap.data.stations.any(
        (station) => station.id == pendingResult.id,
      )) {
        _showNearbyLookupMessage(l10n.searchNearbyLoadFailed);
        return;
      }

      if (regionChanged) {
        if (!widget.routeDraftController.draft.isEmpty) {
          _showNearbyLookupMessage(l10n.networkMapRegionChangeLocked);
          return;
        }
        _updateState(() {
          _selectedRegion = targetMap.data.selectedRegion;
          _future = Future.value(targetMap);
          _initialNearbyFocusStarted = true;
        });
        _notifyRegionLabelChanged();
        unawaited(_saveSelectedRegion(targetMap.data.selectedRegion));
      }
      // 역 확정 후 공통 오픈으로 즉시 표시(기본 탭 시간표). 실시간/시간표 await 금지.
      _openNearbyStationPanel(
        pendingResult,
        preferredLine: pendingResult.lines.firstOrNull,
        preserveFocusedStationScale: true,
      );
    } on CurrentLocationException catch (error) {
      if (!isCurrentRequest()) {
        return;
      }
      _showNearbyLookupMessage(error.messageOf(l10n));
    } on StationSearchException catch (error) {
      if (!isCurrentRequest()) {
        return;
      }
      _showNearbyLookupMessage(error.messageOf(l10n));
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '노선도 주변 역 확인 중 예외가 발생했습니다.',
      );
      if (!isCurrentRequest()) {
        return;
      }
      _showNearbyLookupMessage(l10n.searchNearbyLoadFailed);
    }
  }

  Future<void> _focusInitialNearbyStation(
    CurrentLocationProvider locationProvider,
    StationSearchRepository stationRepository,
  ) async {
    final mapFuture = _future;
    try {
      if (await locationProvider.needsLocationPermissionRequest()) {
        return;
      }
      final location = await locationProvider.currentLocation();
      if (location.nearbySearchBlockedMessage() != null) {
        return;
      }
      final results = await stationRepository.searchNearbyStations(
        location,
        limit: 1,
      );
      if (!mounted ||
          results.isEmpty ||
          _nearbyPanelVisible ||
          _future != mapFuture) {
        return;
      }

      final result = results.first;
      var targetMap = await mapFuture;
      var regionChanged = false;
      if (routeMapDisplayRegionName(targetMap.data.selectedRegion) !=
          result.region) {
        if (_restoredSavedRegion ||
            !widget.routeDraftController.draft.isEmpty) {
          return;
        }
        final matchingRegions = targetMap.data.regions
            .where((region) => region.displayName == result.region)
            .toList(growable: false);
        if (matchingRegions.length != 1) {
          return;
        }
        targetMap = await _loadMapForRegion(matchingRegions.single.name);
        regionChanged = true;
      }
      if (!mounted ||
          _nearbyPanelVisible ||
          _future != mapFuture ||
          (regionChanged && !widget.routeDraftController.draft.isEmpty)) {
        return;
      }
      if (!targetMap.data.stations.any((station) => station.id == result.id)) {
        return;
      }
      _updateState(() {
        if (regionChanged) {
          _selectedRegion = targetMap.data.selectedRegion;
          _future = Future.value(targetMap);
        }
        _nearbySelectedStationId = result.id;
        _preserveFocusedStationScale = true;
      });
      if (regionChanged) {
        _notifyRegionLabelChanged();
        unawaited(_saveSelectedRegion(targetMap.data.selectedRegion));
      }
    } on CurrentLocationException {
      return;
    } on StationSearchException {
      return;
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '노선도 초기 주변 역 확인 중 예외가 발생했습니다.',
      );
    }
  }

  Future<void> _loadNearbyRealtime(
    StationSearchResult station,
    StationSearchLine line, {
    required NearbyPanelRequestKey request,
  }) async {
    final repository = widget.realtimeRepository;
    if (repository == null) {
      _clearNearbyRealtimeInFlightState(request);
      if (!_isCurrentNearbyRequest(request)) {
        return;
      }
      unawaited(
        _handleNearbyRealtimeUnavailable(station, line, request: request),
      );
      return;
    }
    try {
      final snapshot = await repository
          .arrivals(
            RealtimeStationQuery(
              stationId: station.id,
              lineId: line.id,
              stationQueryName: station.nameKo,
            ),
          )
          .timeout(
            _NetworkMapScreenState._nearbyRealtimeTimeout,
            onTimeout: () => const RealtimeSnapshot.unavailable(),
          );
      if (!_isCurrentNearbyRequest(request)) {
        _clearNearbyRealtimeInFlightState(request);
        return;
      }
      if (_isCacheableNearbyRealtime(snapshot)) {
        final stationNamesByKo = await _resolveNearbyRealtimeStationNamesByKo(
          station,
          snapshot,
        );
        if (!_isCurrentNearbyRequest(request)) {
          _clearNearbyRealtimeInFlightState(request);
          return;
        }
        _updateState(() {
          _nearbyRealtimeDisplay = NetworkMapNearbyRealtimeDisplay(
            stationId: request.stationId,
            lineId: request.lineId,
            snapshot: snapshot,
          );
          if (stationNamesByKo.isNotEmpty) {
            _nearbyRealtimeStationNamesByKo =
                Map<String, StationNameRecord>.unmodifiable({
                  ..._nearbyRealtimeStationNamesByKo,
                  ...stationNamesByKo,
                });
          }
          _clearNearbyRealtimeInFlightIf(request);
        });
        return;
      }
      // unavailable/empty/loading 등은 성공 캐시를 덮지 않는다.
      _updateState(() => _clearNearbyRealtimeInFlightIf(request));
      unawaited(
        _handleNearbyRealtimeUnavailable(station, line, request: request),
      );
    } on RealtimeException {
      if (!_isCurrentNearbyRequest(request)) {
        _clearNearbyRealtimeInFlightState(request);
        return;
      }
      _updateState(() => _clearNearbyRealtimeInFlightIf(request));
      unawaited(
        _handleNearbyRealtimeUnavailable(station, line, request: request),
      );
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '노선도 최근접 역 실시간 정보 조회 중 예외가 발생했습니다.',
      );
      if (!_isCurrentNearbyRequest(request)) {
        _clearNearbyRealtimeInFlightState(request);
        return;
      }
      _updateState(() => _clearNearbyRealtimeInFlightIf(request));
      unawaited(
        _handleNearbyRealtimeUnavailable(station, line, request: request),
      );
    }
  }

  Future<void> _loadNearbyTimetable(
    StationSearchResult station,
    StationSearchLine line, {
    required NearbyPanelRequestKey request,
  }) async {
    final timetableRepository = widget.timetableRepository;
    if (timetableRepository == null) {
      _clearNearbyTimetableInFlightState(request);
      return;
    }
    try {
      final timetable = await timetableRepository.loadStationTimetableForDate(
        stationId: station.id,
        lineId: line.id,
        date: journeyCurrentServiceDay(clock.now()),
      );
      if (!_isCurrentNearbyRequest(request)) {
        _clearNearbyTimetableInFlightState(request);
        return;
      }
      _updateState(() {
        _nearbyTimetableDisplay = NetworkMapNearbyTimetableDisplay(
          stationId: request.stationId,
          lineId: request.lineId,
          timetable: timetable,
        );
        _clearNearbyTimetableInFlightIf(request);
      });
    } on StationTimetableUnavailable {
      if (!_isCurrentNearbyRequest(request)) {
        _clearNearbyTimetableInFlightState(request);
        return;
      }
      _updateState(() {
        _nearbyTimetableDisplay = null;
        _clearNearbyTimetableInFlightIf(request);
      });
    } on ServerConnectionException {
      if (!_isCurrentNearbyRequest(request)) {
        _clearNearbyTimetableInFlightState(request);
        return;
      }
      _updateState(() {
        _nearbyTimetableDisplay = null;
        _clearNearbyTimetableInFlightIf(request);
      });
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '노선도 최근접 역 시간표 조회 중 예외가 발생했습니다.',
      );
      if (!_isCurrentNearbyRequest(request)) {
        _clearNearbyTimetableInFlightState(request);
        return;
      }
      _updateState(() {
        _nearbyTimetableDisplay = null;
        _clearNearbyTimetableInFlightIf(request);
      });
    }
  }

  /// 확장 패널 이전/다음 역 탭. 패널 역을 바꾸고 확장을 유지한다.
  Future<void> _selectNearbyNeighborStation(
    StationDetailNeighbor neighbor,
  ) async {
    final repository = _effectiveStationSearchRepository;
    if (repository == null) {
      return;
    }
    final token = ++_neighborSelectPanelToken;
    List<StationSearchResult> results;
    try {
      results = await repository.searchStations(neighbor.nameKo);
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '노선도 인접 역 패널 해석 중 예외가 발생했습니다.',
      );
      return;
    }
    // 연타·닫기 후 늦은 응답은 패널을 다시 열거나 잘못된 역으로 덮지 않는다.
    if (!mounted ||
        token != _neighborSelectPanelToken ||
        !_nearbyPanelVisible) {
      return;
    }
    final match = results
        .where((result) => result.id == neighbor.stationId)
        .firstOrNull;
    if (match == null) {
      return;
    }
    final preferredLine = match.lines
        .where((line) => line.id == _nearbySelectedLineId)
        .firstOrNull;
    if (!_nearbyPanelExpanded) {
      _updateState(() => _nearbyPanelExpanded = true);
    }
    _openNearbyStationPanel(match, preferredLine: preferredLine);
  }

  Future<Map<String, StationNameRecord>> _resolveNearbyRealtimeStationNamesByKo(
    StationSearchResult station,
    RealtimeSnapshot snapshot,
  ) async {
    final lookup = _effectiveStationSearchRepository;
    if (lookup is! StationLocalizedNameByKoreanRepository ||
        snapshot.arrivals.isEmpty) {
      return const <String, StationNameRecord>{};
    }
    final rawNames = <String>{};
    for (final arrival in snapshot.arrivals) {
      final destination = arrival.destination.trim();
      if (destination.isNotEmpty) {
        rawNames.add(destination);
      }
      final direction = arrival.direction.trim();
      if (direction.isNotEmpty) {
        rawNames.add(direction);
      }
    }
    if (rawNames.isEmpty) {
      return const <String, StationNameRecord>{};
    }
    try {
      return await (lookup as StationLocalizedNameByKoreanRepository)
          .findStationNameRecordsByKoreanNames(
            rawNames,
            preferredRegion: station.region,
          );
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '노선도 주변 역 실시간 행선지 다국어 조회 중 예외가 발생했습니다.',
      );
      return const <String, StationNameRecord>{};
    }
  }
}
