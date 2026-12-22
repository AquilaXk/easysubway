part of 'notification_settings.dart';

class NotificationSettingsScreen extends StatefulWidget {
  const NotificationSettingsScreen({
    required this.repository,
    this.notificationPermissionProvider,
    super.key,
  });

  final NotificationSettingsRepository repository;
  final NotificationPermissionProvider? notificationPermissionProvider;

  @override
  State<NotificationSettingsScreen> createState() =>
      _NotificationSettingsScreenState();
}

class _NotificationSettingsScreenState
    extends State<NotificationSettingsScreen> {
  late final NotificationSettingsController _controller;
  bool _isRequestingNotificationPermission = false;
  String _notificationPermissionMessage = '';

  @override
  void initState() {
    super.initState();
    _controller = NotificationSettingsController(repository: widget.repository);
    _controller.onSaveError = (message) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(message)));
    };
    unawaited(_controller.load());
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: EasySubwayPalette.of(context).scaffoldSurface,
      appBar: easySubwayPageAppBar(
        context,
        key: const Key('notificationSettingsAppBar'),
        title: '알림 설정',
        dividerKey: const Key('notificationSettingsHeaderDivider'),
      ),
      body: SafeArea(
        child: AnimatedBuilder(
          animation: _controller,
          builder: (context, _) {
            final state = _controller.state;
            final settings = state.settings;
            if (state.status == NotificationSettingsStatus.failure &&
                settings == null) {
              return _NotificationSettingsFailure(
                message: state.message,
                onRetry: _controller.load,
              );
            }
            if (settings == null) {
              return const _NotificationSettingsLoading();
            }
            return _NotificationSettingsContent(
              state: state,
              notificationPermissionProvider:
                  widget.notificationPermissionProvider,
              isRequestingNotificationPermission:
                  _isRequestingNotificationPermission,
              notificationPermissionMessage: _notificationPermissionMessage,
              onRequestNotificationPermission: _requestNotificationPermission,
              onMasterPushAlertsChanged: _controller.updateMasterPushAlerts,
              isMasterPushAlertsEnabled: _controller.isMasterPushAlertsEnabled(
                settings,
              ),
              onFavoriteStationFacilityAlertsChanged:
                  _controller.updateFavoriteStationFacilityAlerts,
              onFavoriteRouteFacilityAlertsChanged:
                  _controller.updateFavoriteRouteFacilityAlerts,
              onDataQualityAlertsChanged: _controller.updateDataQualityAlerts,
            );
          },
        ),
      ),
    );
  }

  Future<void> _requestNotificationPermission() async {
    final provider = widget.notificationPermissionProvider;
    if (provider == null || _isRequestingNotificationPermission) {
      return;
    }

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('알림 받기'),
        content: const Text(
          '즐겨찾는 역과 경로의 시설 변경, 제보 진행 상황, 최신 안내를 알립니다. 알림은 설정에서 변경합니다.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('나중에'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('켜기'),
          ),
        ],
      ),
    );
    if (!mounted || confirmed != true) {
      return;
    }

    setState(() {
      _isRequestingNotificationPermission = true;
      _notificationPermissionMessage = '';
    });

    try {
      final status = await provider.requestNotificationPermission();
      if (!mounted) {
        return;
      }
      setState(() {
        _notificationPermissionMessage =
            status == NotificationPermissionStatus.granted
            ? '알림이 켜졌어요.'
            : '휴대전화 설정에서 알림을 허용해 주세요.';
      });
    } on NotificationSettingsException catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _notificationPermissionMessage = error.message;
      });
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '알림 켜기 화면 처리 중 예외가 발생했습니다.',
      );
      if (!mounted) {
        return;
      }
      setState(() {
        _notificationPermissionMessage = _notificationPermissionErrorMessage;
      });
    } finally {
      if (mounted) {
        setState(() {
          _isRequestingNotificationPermission = false;
        });
      }
    }
  }
}

class _NotificationSettingsContent extends StatelessWidget {
  const _NotificationSettingsContent({
    required this.state,
    required this.notificationPermissionProvider,
    required this.isRequestingNotificationPermission,
    required this.notificationPermissionMessage,
    required this.onRequestNotificationPermission,
    required this.onMasterPushAlertsChanged,
    required this.isMasterPushAlertsEnabled,
    required this.onFavoriteStationFacilityAlertsChanged,
    required this.onFavoriteRouteFacilityAlertsChanged,
    required this.onDataQualityAlertsChanged,
  });

  final NotificationSettingsState state;
  final NotificationPermissionProvider? notificationPermissionProvider;
  final bool isRequestingNotificationPermission;
  final String notificationPermissionMessage;
  final VoidCallback onRequestNotificationPermission;
  final ValueChanged<bool> onMasterPushAlertsChanged;
  final bool isMasterPushAlertsEnabled;
  final ValueChanged<bool> onFavoriteStationFacilityAlertsChanged;
  final ValueChanged<bool> onFavoriteRouteFacilityAlertsChanged;
  final ValueChanged<bool> onDataQualityAlertsChanged;

  @override
  Widget build(BuildContext context) {
    final settings = state.settings!;
    final isSaving = state.isSaving;
    final subOptionsEnabled = !isSaving && isMasterPushAlertsEnabled;

    return Stack(
      children: [
        ListView(
          padding: _notificationSettingsContentPadding,
          children: [
            if (notificationPermissionProvider != null)
              _NotificationPermissionSection(
                isRequestingNotificationPermission:
                    isRequestingNotificationPermission,
                notificationPermissionMessage: notificationPermissionMessage,
                onRequestNotificationPermission:
                    onRequestNotificationPermission,
              ),
            if (state.message.isNotEmpty)
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
                child: _NotificationSettingsMessage(message: state.message),
              ),
            _NotificationSwitchGroup(
              tiles: [
                _NotificationSwitchTile(
                  key: const Key('notificationSwitch-masterPushAlerts'),
                  title: '푸시 알림 받기',
                  value: isMasterPushAlertsEnabled,
                  enabled: !isSaving,
                  onChanged: onMasterPushAlertsChanged,
                ),
              ],
            ),
            const SubwaySettingsSectionHeader(title: '이용 및 시설 알림'),
            _NotificationSwitchGroup(
              tiles: [
                _NotificationSwitchTile(
                  key: const Key(
                    'notificationSwitch-favoriteStationFacilityAlerts',
                  ),
                  title: '역 시설 알림',
                  subtitle: keepWordsWhole('즐겨찾는 역의 승강기·리프트 고장·점검'),
                  value: settings.favoriteStationFacilityAlerts,
                  enabled: subOptionsEnabled,
                  onChanged: onFavoriteStationFacilityAlertsChanged,
                ),
                _NotificationSwitchTile(
                  key: const Key(
                    'notificationSwitch-favoriteRouteFacilityAlerts',
                  ),
                  title: '경로 시설 알림',
                  subtitle: keepWordsWhole('저장한 경로의 환승 편의시설 운행 상태'),
                  value: settings.favoriteRouteFacilityAlerts,
                  enabled: subOptionsEnabled,
                  onChanged: onFavoriteRouteFacilityAlertsChanged,
                ),
              ],
            ),
            const SubwaySettingsSectionHeader(title: '공지 및 서비스 안내'),
            _NotificationSwitchGroup(
              tiles: [
                _NotificationSwitchTile(
                  key: const Key('notificationSwitch-dataQualityAlerts'),
                  title: '최신 안내 알림',
                  subtitle: '서비스 점검 및 지하철 운행 공지',
                  value: settings.dataQualityAlerts,
                  enabled: subOptionsEnabled,
                  onChanged: onDataQualityAlertsChanged,
                ),
              ],
            ),
          ],
        ),
        if (isSaving)
          Positioned(
            top: 0,
            left: 0,
            right: 0,
            child: Semantics(
              key: const Key('notificationSettingsSavingIndicator'),
              liveRegion: true,
              label: '알림 설정 저장 중',
              child: const LinearProgressIndicator(minHeight: 2),
            ),
          ),
      ],
    );
  }
}

class _NotificationPermissionSection extends StatelessWidget {
  const _NotificationPermissionSection({
    required this.isRequestingNotificationPermission,
    required this.notificationPermissionMessage,
    required this.onRequestNotificationPermission,
  });

  final bool isRequestingNotificationPermission;
  final String notificationPermissionMessage;
  final VoidCallback onRequestNotificationPermission;

  @override
  Widget build(BuildContext context) {
    final label = isRequestingNotificationPermission ? '알림 확인 중' : '알림 켜기';
    return Padding(
      padding: const EdgeInsets.only(bottom: EasySubwaySpacing.md),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(
              horizontal: EasySubwaySpacing.lg,
            ),
            child: SubwayTileGroup(
              children: [
                Semantics(
                  button: true,
                  enabled: !isRequestingNotificationPermission,
                  label: label,
                  onTap: isRequestingNotificationPermission
                      ? null
                      : onRequestNotificationPermission,
                  child: ExcludeSemantics(
                    child: SubwayTile(
                      key: const Key('notificationPermissionButton'),
                      leadingIconName: 'bell',
                      leadingColor: EasySubwayPalette.of(
                        context,
                      ).contentSecondary,
                      title: isRequestingNotificationPermission
                          ? '확인 중'
                          : '알림 켜기',
                      enabled: !isRequestingNotificationPermission,
                      onTap: onRequestNotificationPermission,
                      trailing: isRequestingNotificationPermission
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : null,
                    ),
                  ),
                ),
              ],
            ),
          ),
          if (notificationPermissionMessage.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 10, 20, 4),
              child: _NotificationSettingsMessage(
                message: notificationPermissionMessage,
              ),
            ),
        ],
      ),
    );
  }
}

class _NotificationSettingsMessage extends StatelessWidget {
  const _NotificationSettingsMessage({required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    final shouldShowNextAction =
        _shouldShowNotificationRegistrationFailureNextAction(message);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Semantics(
          container: true,
          excludeSemantics: true,
          liveRegion: true,
          label: message,
          child: Text(
            message,
            key: const Key('notificationSettingsMessage'),
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
              color: EasySubwayPalette.of(context).secondaryText,
              height: 1.35,
            ),
          ),
        ),
        if (shouldShowNextAction) ...[
          const SizedBox(height: 6),
          Semantics(
            key: const Key('notificationRegistrationFailureNextAction'),
            container: true,
            excludeSemantics: true,
            liveRegion: true,
            label: '도움말, $_notificationRegistrationFailureNextAction',
            child: Text(
              _notificationRegistrationFailureNextAction,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: EasySubwayPalette.of(context).mutedText,
                height: 1.35,
              ),
            ),
          ),
        ],
      ],
    );
  }
}

bool _shouldShowNotificationRegistrationFailureNextAction(String message) {
  return message == _deviceRegistrationErrorMessage ||
      message == _notificationPermissionErrorMessage;
}

class _NotificationSwitchTile extends StatelessWidget {
  const _NotificationSwitchTile({
    required super.key,
    required this.title,
    this.subtitle,
    required this.value,
    required this.enabled,
    required this.onChanged,
  });

  final String title;
  final String? subtitle;
  final bool value;
  final bool enabled;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      container: true,
      excludeSemantics: true,
      label: '$title ${value ? '켜짐' : '꺼짐'}',
      hint: subtitle,
      toggled: value,
      enabled: enabled,
      onTap: enabled ? () => onChanged(!value) : null,
      child: SubwayTile(
        title: title,
        subtitle: subtitle,
        enabled: enabled,
        showChevron: false,
        onTap: enabled ? () => onChanged(!value) : null,
        trailing: SubwaySwitch(
          value: value,
          onChanged: enabled ? onChanged : null,
        ),
      ),
    );
  }
}

/// 설정 화면과 동일한 둥근 그룹 카드로 알림 스위치를 묶는다.
class _NotificationSwitchGroup extends StatelessWidget {
  const _NotificationSwitchGroup({required this.tiles});

  final List<Widget> tiles;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: EasySubwaySpacing.lg),
      child: SubwayTileGroup(children: tiles),
    );
  }
}

class _NotificationSettingsLoading extends StatelessWidget {
  const _NotificationSettingsLoading();

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Semantics(
        liveRegion: true,
        label: '알림 설정 불러오는 중',
        child: const CircularProgressIndicator(),
      ),
    );
  }
}

class _NotificationSettingsFailure extends StatelessWidget {
  const _NotificationSettingsFailure({
    required this.message,
    required this.onRetry,
  });

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return ListView(
      padding: _notificationSettingsFailurePadding,
      children: [
        Semantics(
          liveRegion: true,
          label: message,
          child: Text(
            message,
            style: Theme.of(context).textTheme.titleMedium?.copyWith(
              fontWeight: EasySubwayFontWeight.emphasis,
              color: EasySubwayPalette.of(context).text,
              height: 1.35,
            ),
          ),
        ),
        const SizedBox(height: 16),
        FilledButton.icon(
          key: const Key('notificationSettingsRetryButton'),
          onPressed: onRetry,
          icon: const AppSvgIcon.tabler('refresh', size: 20),
          label: const Text('다시 시도'),
        ),
      ],
    );
  }
}
