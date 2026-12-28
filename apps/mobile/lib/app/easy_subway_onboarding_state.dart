part of 'easy_subway_app.dart';

extension _EasySubwayOnboardingState on _EasySubwayHomeState {
  Future<void> _runDeletionCleanup(
    Future<void> Function() action, {
    required String context,
  }) async {
    try {
      await action();
    } catch (error, stackTrace) {
      reportMobileError(error, stackTrace, context: context);
    }
  }

  Future<void> _handleUserDataDeleted(UserDataDeletionResult result) async {
    final alarmController = AppDependenciesScope.of(
      context,
    ).getOffAlarmController;
    await _runDeletionCleanup(
      widget.legacyCredentialCleaner.clear,
      context: '정보 삭제 후 기존 익명 인증 저장값을 정리하는 중 예외가 발생했습니다.',
    );
    final onboardingStore = widget.onboardingStore;
    if (onboardingStore != null) {
      await _runDeletionCleanup(
        onboardingStore.clearResult,
        context: '정보 삭제 후 온보딩 설정을 정리하는 중 예외가 발생했습니다.',
      );
    }
    final draftTargetStore = widget.facilityReportDraftTargetStore;
    if (draftTargetStore != null) {
      await _runDeletionCleanup(
        draftTargetStore.clearTarget,
        context: '정보 삭제 후 시설 제보 대상 저장값을 정리하는 중 예외가 발생했습니다.',
      );
    }
    if (alarmController != null) {
      await _runDeletionCleanup(
        alarmController.disable,
        context: '정보 삭제 후 하차 알림을 해제하는 중 예외가 발생했습니다.',
      );
    }
    await _runDeletionCleanup(
      widget.clearHomeWidgetData ?? clearAllNextTrainWidgetData,
      context: '정보 삭제 후 홈 위젯 저장값을 정리하는 중 예외가 발생했습니다.',
    );
    if (!mounted) {
      return;
    }
    _updateHomeState(() {
      _onboardingState = const OnboardingState.initial();
      _lastPersistedOnboardingResult = null;
      _loadingOnboardingState = false;
      _startScreenDismissed = false;
      _dataDeletionResult = result;
    });
    _syncLiveViewPreferences();
  }

  Future<void> _clearLegacyCredentialsOnStartup() async {
    await _runDeletionCleanup(
      widget.legacyCredentialCleaner.clear,
      context: '기존 익명 인증 저장값을 정리하는 중 예외가 발생했습니다.',
    );
  }

  Future<void> _restoreOnboardingState() async {
    OnboardingResult? storedResult;
    try {
      final preloadedFuture = widget.initialOnboardingResultFuture;
      if (preloadedFuture != null) {
        storedResult = await preloadedFuture;
      } else {
        storedResult = await easySubwayStartupTracker.measureAsync(
          'onboarding_restore',
          () async => widget.onboardingStore?.readResult(),
        );
      }
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '온보딩 설정을 불러오는 중 예외가 발생했습니다.',
      );
    }

    if (!mounted) {
      return;
    }

    _updateHomeState(() {
      _onboardingState = storedResult == null
          ? const OnboardingState.initial()
          : OnboardingState.completed(result: storedResult);
      _lastPersistedOnboardingResult = storedResult;
      _loadingOnboardingState = false;
    });
    _syncLiveViewPreferences();
    _schedulePendingFacilityReportPhotoRecovery();
  }

  Future<void> _persistOnboardingResult(OnboardingResult result) async {
    try {
      await widget.onboardingStore?.saveResult(result);
      _lastPersistedOnboardingResult = result;
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '온보딩 설정을 저장하는 중 예외가 발생했습니다.',
      );
      rethrow;
    }
  }

  Future<void> _completeOnboarding(OnboardingResult result) async {
    final previousOnboardingState = _onboardingState;
    final previousStartScreenDismissed = _startScreenDismissed;
    try {
      await _saveOnboardingResult(result);
    } catch (error, stackTrace) {
      assert(() {
        Object.hash(error, stackTrace);
        return true;
      }());
      if (!mounted) {
        return;
      }
      if (_isSameOnboardingResult(_onboardingState.result, result)) {
        _updateHomeState(() {
          _onboardingState = previousOnboardingState;
          _startScreenDismissed = previousStartScreenDismissed;
        });
        _syncLiveViewPreferences();
      }
      showAnnouncedErrorSnackBar(context, context.l10n.onboardingSaveFailed);
      return;
    }
    if (!mounted) {
      return;
    }
    _updateHomeState(() {
      _onboardingState = OnboardingState.completed(result: result);
    });
    _syncLiveViewPreferences();
    _schedulePendingFacilityReportPhotoRecovery();
  }

  Future<void> _saveOnboardingResult(OnboardingResult result) async {
    final saveCompleter = Completer<void>();
    _pendingOnboardingResult = result;
    _pendingOnboardingSaveCompleters.add(saveCompleter);
    _applyOnboardingResult(result);
    if (_savingOnboardingResult) {
      return saveCompleter.future;
    }
    _savingOnboardingResult = true;
    try {
      while (mounted) {
        final nextResult = _pendingOnboardingResult;
        final nextCompleters = List<Completer<void>>.of(
          _pendingOnboardingSaveCompleters,
        );
        _pendingOnboardingResult = null;
        _pendingOnboardingSaveCompleters.clear();
        if (nextResult == null) {
          break;
        }
        await _persistPendingOnboardingBatch(nextResult, nextCompleters);
      }
    } finally {
      _completePendingSaveCompleters(_pendingOnboardingSaveCompleters);
      _pendingOnboardingResult = null;
      _pendingOnboardingSaveCompleters.clear();
      _savingOnboardingResult = false;
    }
    return saveCompleter.future;
  }

  Future<void> _persistPendingOnboardingBatch(
    OnboardingResult nextResult,
    List<Completer<void>> nextCompleters,
  ) async {
    try {
      await _persistOnboardingResult(nextResult);
      _completePendingSaveCompleters(nextCompleters);
    } catch (error, stackTrace) {
      if (_pendingOnboardingResult != null) {
        _pendingOnboardingSaveCompleters.insertAll(0, nextCompleters);
        return;
      }
      _restoreLastPersistedOnboardingResult();
      _failPendingSaveCompleters(nextCompleters, error, stackTrace);
    }
  }

  void _completePendingSaveCompleters(List<Completer<void>> completers) {
    for (final completer in completers) {
      if (!completer.isCompleted) {
        completer.complete();
      }
    }
  }

  void _failPendingSaveCompleters(
    List<Completer<void>> completers,
    Object error,
    StackTrace stackTrace,
  ) {
    for (final completer in completers.reversed) {
      if (!completer.isCompleted) {
        completer.completeError(error, stackTrace);
      }
    }
  }

  Future<void> _saveUpdatedOnboardingResult(
    OnboardingResult Function(OnboardingResult current) buildNext,
  ) async {
    final currentResult = _onboardingState.result;
    if (currentResult == null) {
      return;
    }
    final nextResult = buildNext(currentResult);
    try {
      await _saveOnboardingResult(nextResult);
    } catch (error, stackTrace) {
      if (_isSameOnboardingResult(_onboardingState.result, nextResult)) {
        _applyOnboardingResult(currentResult);
      }
      Error.throwWithStackTrace(error, stackTrace);
    }
  }

  Future<void> _saveMobilityProfile(MobilityPreset preset) {
    return _saveUpdatedOnboardingResult(
      (current) =>
          OnboardingResult(preset: preset, preferences: current.preferences),
    );
  }

  Future<void> _saveViewPreferences(OnboardingViewPreferences preferences) {
    return _saveUpdatedOnboardingResult(
      (current) =>
          OnboardingResult(preset: current.preset, preferences: preferences),
    );
  }

  void _applyOnboardingResult(OnboardingResult result) {
    if (!mounted) {
      return;
    }
    _updateHomeState(() {
      _onboardingState = OnboardingState.completed(result: result);
    });
    _syncLiveViewPreferences();
  }

  void _syncLiveViewPreferences() {
    widget.viewPreferencesNotifier.value =
        _onboardingState.result?.preferences ??
        const OnboardingViewPreferences.defaults();
  }

  void _restoreLastPersistedOnboardingResult() {
    final persistedResult = _lastPersistedOnboardingResult;
    if (persistedResult == null) {
      return;
    }
    _applyOnboardingResult(persistedResult);
  }

  bool _isSameOnboardingResult(OnboardingResult? left, OnboardingResult right) {
    return left != null &&
        left.preset == right.preset &&
        _isSameViewPreferences(left.preferences, right.preferences);
  }
}

bool _isSameViewPreferences(
  OnboardingViewPreferences left,
  OnboardingViewPreferences right,
) {
  if (left.highContrastEnabled != right.highContrastEnabled ||
      left.transferWalkSpeedKmh != right.transferWalkSpeedKmh ||
      left.themeMode != right.themeMode ||
      left.excludedLineIds.length != right.excludedLineIds.length) {
    return false;
  }
  for (var index = 0; index < left.excludedLineIds.length; index++) {
    if (left.excludedLineIds[index] != right.excludedLineIds[index]) {
      return false;
    }
  }
  return true;
}
