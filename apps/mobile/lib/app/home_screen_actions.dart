part of 'home_screen.dart';

extension _HomeScreenActions on _HomeScreenState {
  void _selectTab(int index) {
    if (index == _selectedTabIndex) {
      return;
    }
    _previousTabIndex = _selectedTabIndex;
    _selectedTabIndex = index;
  }

  Future<List<FavoriteFacility>>? _loadNotificationFacilities() {
    if (widget.notificationRepository == null) {
      return null;
    }
    return widget.favoriteFacilityRepository?.listFavoriteFacilities();
  }

  Future<bool> _loadHasNotificationItems(
    Future<List<FavoriteFacility>>? facilitiesFuture,
  ) async {
    if (widget.notificationRepository == null) {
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
      final reports = await widget.reportRepository.listMyReports();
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
}
