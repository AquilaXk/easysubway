part of 'home_screen.dart';

extension _HomeScreenActions on _HomeScreenState {
  void _selectTab(HomeTab tab) {
    if (tab == _selectedTab) {
      return;
    }
    _previousTab = _selectedTab;
    _selectedTab = tab;
  }

  Future<List<FavoriteFacility>>? _loadNotificationFacilities() {
    if (_dependencies.notificationRepository == null) {
      return null;
    }
    return _dependencies.favoriteFacilityRepository?.listFavoriteFacilities();
  }

  Future<bool> _loadHasNotificationItems(
    Future<List<FavoriteFacility>>? facilitiesFuture,
  ) async {
    if (_dependencies.notificationRepository == null) {
      return false;
    }

    if (facilitiesFuture != null) {
      try {
        final facilities = await facilitiesFuture;
        if (facilities.any(isFacilityAlert)) {
          return true;
        }
      } catch (error, stackTrace) {
        reportMobileError(
          error,
          stackTrace,
          context: '홈 알림 시설 상태를 불러오는 중 예외가 발생했습니다.',
        );
      }
    }

    try {
      final reports = await _dependencies.reportRepository.listMyReports();
      return reports.isNotEmpty;
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '홈 알림 제보 상태를 불러오는 중 예외가 발생했습니다.',
      );
    }
    return false;
  }

  Future<MobilityPreset?> _openMobilityProfile() async {
    final currentPreset =
        mobilityPresetFromRepresentativeMobilityType(_mobilityType) ??
        MobilityPreset.standard;
    final selectedPreset = await showMobilityPresetSheet(
      context,
      current: currentPreset,
    );
    if (!mounted || selectedPreset == null) {
      return null;
    }
    // 현재와 동일한 프리셋을 다시 선택하면 저장·토스트 없이 종료한다(불필요한
    // 저장 I/O와 "변경했습니다" 오해 토스트 방지, #1703).
    if (selectedPreset == currentPreset) {
      return null;
    }
    final success = await _applyMobilityPreset(selectedPreset);
    return success ? selectedPreset : null;
  }

  Future<bool> _applyMobilityPreset(MobilityPreset selectedPreset) async {
    final currentPreset =
        mobilityPresetFromRepresentativeMobilityType(_mobilityType) ??
        MobilityPreset.standard;
    if (selectedPreset == currentPreset) {
      return true;
    }
    final previousMobilityType = _mobilityType;
    final previousWalkingPace = _walkingPace;
    _updateHomeState(() {
      _mobilityType = mobilityPresetRepresentativeMobilityType(selectedPreset);
      if (selectedPreset == MobilityPreset.slow) {
        _walkingPace = WalkingPace.slow;
      } else if (selectedPreset == MobilityPreset.standard &&
          _walkingPace == WalkingPace.slow) {
        _walkingPace = WalkingPace.standard;
      }
    });
    try {
      await widget.onMobilityProfileChanged?.call(selectedPreset);
    } catch (error, stackTrace) {
      reportMobileError(error, stackTrace, context: '이동 조건 저장 중 예외가 발생했습니다.');
      if (!mounted) {
        return false;
      }
      _updateHomeState(() {
        _mobilityType = previousMobilityType;
        _walkingPace = previousWalkingPace;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(context.l10n.homeMobilitySaveFailed)),
      );
      return false;
    }
    if (!mounted) {
      return true;
    }
    final l10n = context.l10n;
    final messenger = ScaffoldMessenger.of(context);
    messenger.hideCurrentSnackBar();
    messenger.showSnackBar(
      SnackBar(
        content: Text(
          l10n.homeMobilityChanged(
            localizedMobilityPresetDisplayName(l10n, selectedPreset),
          ),
        ),
      ),
    );
    return true;
  }

  void _handleJourneyDeepLinkChanged() {
    final notifier = widget.journeyDeepLinkNotifier;
    final request = notifier?.value;
    if (!mounted || notifier == null || request == null) {
      return;
    }
    notifier.value = null;
    unawaited(_applyJourneyDeepLink(request));
  }

  Future<void> _applyJourneyDeepLink(JourneyDeepLinkRequest request) async {
    final generation = ++_journeyDeepLinkGeneration;
    final StationDetail origin;
    final StationDetail destination;
    try {
      origin = await _dependencies.repository.getStationDetail(
        request.originStationId,
      );
      destination = await _dependencies.repository.getStationDetail(
        request.destinationStationId,
      );
    } catch (_) {
      return;
    }
    if (!mounted ||
        generation != _journeyDeepLinkGeneration ||
        origin.id != request.originStationId ||
        destination.id != request.destinationStationId) {
      return;
    }
    _autoRouteDebounce?.cancel();
    _routeDraftController.clear();
    _routeDraftController.setOrigin(
      RouteDraftStation(
        id: origin.id,
        nameKo: origin.nameKo,
        nameEn: origin.nameEn,
        nameJa: origin.nameJa,
        nameZhHans: origin.nameZhHans,
        nameZhHant: origin.nameZhHant,
      ),
    );
    _routeDraftController.setDestination(
      RouteDraftStation(
        id: destination.id,
        nameKo: destination.nameKo,
        nameEn: destination.nameEn,
        nameJa: destination.nameJa,
        nameZhHans: destination.nameZhHans,
        nameZhHant: destination.nameZhHant,
      ),
    );
    _autoRouteDebounce?.cancel();
    _autoRoutedDraftSignature = '${origin.id} ${destination.id}';
    Navigator.of(context).popUntil((route) => route.isFirst);
    _updateHomeState(() {
      _routeTabMobilityType = _mobilityType;
      _routeTabTransportScope = RouteTransportScope.subway;
      _selectTab(HomeTab.route);
    });
  }
}
