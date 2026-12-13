part of 'notification_settings.dart';

class NotificationSettingsController extends ChangeNotifier {
  NotificationSettingsController({required this.repository});

  final NotificationSettingsRepository repository;

  NotificationSettingsState _state = const NotificationSettingsState.loading();
  bool? _masterPushAlertsOverride;
  NotificationSettings? _previousEnabledSettings;
  NotificationSettings? _lastSavedSettings;
  Timer? _debounceTimer;
  bool _isDisposed = false;
  void Function(String message)? onSaveError;

  NotificationSettingsState get state => _state;

  bool isMasterPushAlertsEnabled(NotificationSettings settings) {
    if (_masterPushAlertsOverride != null) {
      return _masterPushAlertsOverride!;
    }
    return _hasAnyActivePushAlerts(settings);
  }

  static bool _hasAnyActivePushAlerts(NotificationSettings settings) {
    return settings.favoriteStationFacilityAlerts ||
        settings.favoriteRouteFacilityAlerts ||
        settings.dataQualityAlerts;
  }

  void updateMasterPushAlerts(bool value) {
    final settings = _state.settings;
    if (settings == null || _state.isSaving) {
      return;
    }
    _masterPushAlertsOverride = value;
    if (!value) {
      if (_hasAnyActivePushAlerts(settings)) {
        _previousEnabledSettings = settings;
      }
      _emitState(
        NotificationSettingsState(
          status: NotificationSettingsStatus.ready,
          settings: settings.copyWith(
            favoriteStationFacilityAlerts: false,
            favoriteRouteFacilityAlerts: false,
            dataQualityAlerts: false,
          ),
        ),
      );
    } else {
      final restored = _previousEnabledSettings;
      final nextSettings =
          (restored != null && _hasAnyActivePushAlerts(restored))
          ? settings.copyWith(
              favoriteStationFacilityAlerts:
                  restored.favoriteStationFacilityAlerts,
              favoriteRouteFacilityAlerts: restored.favoriteRouteFacilityAlerts,
              dataQualityAlerts: restored.dataQualityAlerts,
            )
          : settings.copyWith(
              favoriteStationFacilityAlerts: true,
              favoriteRouteFacilityAlerts: true,
              dataQualityAlerts: true,
            );
      _emitState(
        NotificationSettingsState(
          status: NotificationSettingsStatus.ready,
          settings: nextSettings,
        ),
      );
    }
    _debounceTimer?.cancel();
    _debounceTimer = Timer(const Duration(milliseconds: 300), () {
      unawaited(save());
    });
  }

  Future<void> load() async {
    _masterPushAlertsOverride = null;
    _previousEnabledSettings = null;
    _emitState(const NotificationSettingsState.loading());

    try {
      final settings = await repository.getNotificationSettings();
      _lastSavedSettings = settings;
      _emitState(
        NotificationSettingsState(
          status: NotificationSettingsStatus.ready,
          settings: settings,
        ),
      );
    } on NotificationSettingsException catch (error) {
      _emitFailure(error.message);
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '알림 설정 화면 조회 처리 중 예외가 발생했습니다.',
      );
      _emitFailure(_notificationSettingsLoadErrorMessage);
    }
  }

  void updateFavoriteStationFacilityAlerts(bool value) {
    _masterPushAlertsOverride ??= true;
    _updateSettings(
      (settings) => settings.copyWith(favoriteStationFacilityAlerts: value),
    );
  }

  void updateFavoriteRouteFacilityAlerts(bool value) {
    _masterPushAlertsOverride ??= true;
    _updateSettings(
      (settings) => settings.copyWith(favoriteRouteFacilityAlerts: value),
    );
  }

  void updateReportStatusAlerts(bool value) {
    _masterPushAlertsOverride ??= true;
    _updateSettings((settings) => settings.copyWith(reportStatusAlerts: value));
  }

  void updateDataQualityAlerts(bool value) {
    _masterPushAlertsOverride ??= true;
    _updateSettings((settings) => settings.copyWith(dataQualityAlerts: value));
  }

  Future<void> save() async {
    _debounceTimer?.cancel();
    var settings = _state.settings;
    if (settings == null || _state.isSaving) {
      return;
    }

    if (!isMasterPushAlertsEnabled(settings)) {
      settings = settings.copyWith(
        favoriteStationFacilityAlerts: false,
        favoriteRouteFacilityAlerts: false,
        dataQualityAlerts: false,
      );
    }

    _emitState(
      NotificationSettingsState(
        status: NotificationSettingsStatus.saving,
        settings: settings,
      ),
    );

    try {
      final savedSettings = await repository.saveNotificationSettings(settings);
      _lastSavedSettings = savedSettings;
      _masterPushAlertsOverride = null;
      _emitState(
        NotificationSettingsState(
          status: NotificationSettingsStatus.ready,
          settings: savedSettings,
        ),
      );
    } on NotificationSettingsException catch (error) {
      final rollback = _lastSavedSettings ?? settings;
      _masterPushAlertsOverride = null;
      _emitState(
        NotificationSettingsState(
          status: NotificationSettingsStatus.ready,
          settings: rollback,
          message: error.message,
        ),
      );
      onSaveError?.call(error.message);
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '알림 설정 화면 저장 처리 중 예외가 발생했습니다.',
      );
      final rollback = _lastSavedSettings ?? settings;
      _masterPushAlertsOverride = null;
      _emitState(
        NotificationSettingsState(
          status: NotificationSettingsStatus.ready,
          settings: rollback,
          message: _notificationSettingsSaveErrorMessage,
        ),
      );
      onSaveError?.call(_notificationSettingsSaveErrorMessage);
    }
  }

  void _updateSettings(
    NotificationSettings Function(NotificationSettings settings) update,
  ) {
    final settings = _state.settings;
    if (settings == null || _state.isSaving) {
      return;
    }
    _emitState(
      NotificationSettingsState(
        status: NotificationSettingsStatus.ready,
        settings: update(settings),
      ),
    );
    _debounceTimer?.cancel();
    _debounceTimer = Timer(const Duration(milliseconds: 300), () {
      unawaited(save());
    });
  }

  void _emitFailure(String message) {
    _emitState(
      NotificationSettingsState(
        status: NotificationSettingsStatus.failure,
        message: message,
      ),
    );
  }

  void _emitState(NotificationSettingsState nextState) {
    if (_isDisposed) {
      return;
    }
    _state = nextState;
    notifyListeners();
  }

  @override
  void dispose() {
    _debounceTimer?.cancel();
    _isDisposed = true;
    super.dispose();
  }
}
