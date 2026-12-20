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
      backgroundColor: EasySubwayAccessibleColors.scaffoldSurface,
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
              onSave: _controller.save,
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
    required this.onSave,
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
  final VoidCallback onSave;

  @override
  Widget build(BuildContext context) {
    final settings = state.settings!;
    final isSaving = state.isSaving;
    final subOptionsEnabled = !isSaving && isMasterPushAlertsEnabled;

    return ListView(
      padding: _notificationSettingsContentPadding,
      children: [
        if (notificationPermissionProvider != null)
          _NotificationPermissionSection(
            isRequestingNotificationPermission:
                isRequestingNotificationPermission,
            notificationPermissionMessage: notificationPermissionMessage,
            onRequestNotificationPermission: onRequestNotificationPermission,
          ),
        if (state.message.isNotEmpty) ...[
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 12, 20, 12),
            child: _NotificationSettingsMessage(message: state.message),
          ),
          const Divider(
            height: 1,
            thickness: 1,
            color: EasySubwayAccessibleColors.line,
          ),
        ],
        _NotificationSwitchGroup(
          tiles: [
            _NotificationSwitchTile(
              key: const Key('notificationSwitch-masterPushAlerts'),
              title: '푸시 알림 받기',
              subtitle: '앱의 주요 상태 및 소식 알림',
              value: isMasterPushAlertsEnabled,
              enabled: !isSaving,
              onChanged: onMasterPushAlertsChanged,
            ),
          ],
        ),
        const _NotificationSectionHeader(title: '이용 및 시설 알림'),
        _NotificationSwitchGroup(
          tiles: [
            _NotificationSwitchTile(
              key: const Key(
                'notificationSwitch-favoriteStationFacilityAlerts',
              ),
              title: '역 시설 알림',
              subtitle: '즐겨찾는 역의 승강기·리프트 고장 및 점검 소식',
              value: settings.favoriteStationFacilityAlerts,
              enabled: subOptionsEnabled,
              onChanged: onFavoriteStationFacilityAlertsChanged,
            ),
            _NotificationSwitchTile(
              key: const Key('notificationSwitch-favoriteRouteFacilityAlerts'),
              title: '경로 시설 알림',
              subtitle: '저장한 이동 경로의 환승 편의시설 운행 상태 안내',
              value: settings.favoriteRouteFacilityAlerts,
              enabled: subOptionsEnabled,
              onChanged: onFavoriteRouteFacilityAlertsChanged,
            ),
          ],
        ),
        const _NotificationSectionHeader(title: '공지 및 서비스 안내'),
        _NotificationSwitchGroup(
          tiles: [
            _NotificationSwitchTile(
              key: const Key('notificationSwitch-dataQualityAlerts'),
              title: '최신 안내 알림',
              subtitle: '서비스 점검 및 중요한 지하철 운행 공지 안내',
              value: settings.dataQualityAlerts,
              enabled: subOptionsEnabled,
              onChanged: onDataQualityAlertsChanged,
            ),
          ],
        ),
        const SizedBox(height: 8),
        _NotificationSaveFooter(isSaving: isSaving, onSave: onSave),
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
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 14, 20, 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Semantics(
                label: isRequestingNotificationPermission ? '알림 확인 중' : '알림 켜기',
                child: OutlinedButton.icon(
                  key: const Key('notificationPermissionButton'),
                  onPressed: isRequestingNotificationPermission
                      ? null
                      : onRequestNotificationPermission,
                  icon: isRequestingNotificationPermission
                      ? const SizedBox(
                          width: 20,
                          height: 20,
                          child: CircularProgressIndicator(strokeWidth: 2.5),
                        )
                      : const AppSvgIcon(
                          'assets/icons/notice_bell.svg',
                          size: 20,
                        ),
                  label: Text(
                    isRequestingNotificationPermission ? '확인 중' : '알림 켜기',
                  ),
                ),
              ),
              if (notificationPermissionMessage.isNotEmpty) ...[
                const SizedBox(height: 10),
                _NotificationSettingsMessage(
                  message: notificationPermissionMessage,
                ),
              ],
            ],
          ),
        ),
        const Divider(
          height: 1,
          thickness: 1,
          color: EasySubwayAccessibleColors.line,
        ),
      ],
    );
  }
}

class _NotificationSaveFooter extends StatelessWidget {
  const _NotificationSaveFooter({required this.isSaving, required this.onSave});

  final bool isSaving;
  final VoidCallback onSave;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: isSaving ? '알림 설정 저장 중' : '알림 설정 저장',
      button: true,
      excludeSemantics: true,
      child: GestureDetector(
        key: const Key('notificationSettingsSaveButton'),
        behavior: HitTestBehavior.opaque,
        onTap: isSaving ? null : onSave,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 8),
            child: Row(
              children: [
                if (isSaving) ...[
                  const SizedBox(
                    width: 14,
                    height: 14,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  ),
                  const SizedBox(width: 8),
                  Text(
                    '저장 중...',
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: EasySubwayAccessibleColors.mutedText,
                    ),
                  ),
                ] else ...[
                  const AppSvgIcon(
                    'assets/icons/notice_check.svg',
                    size: 16,
                    color: EasySubwayAccessibleColors.mutedText,
                  ),
                  const SizedBox(width: 6),
                  Text(
                    '변경 시 자동으로 저장됩니다',
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: EasySubwayAccessibleColors.mutedText,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _NotificationSectionHeader extends StatelessWidget {
  const _NotificationSectionHeader({required this.title});

  final String title;

  @override
  Widget build(BuildContext context) {
    return ColoredBox(
      color: EasySubwayAccessibleColors.scaffoldSurface,
      child: SizedBox(
        width: double.infinity,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 12, 20, 10),
          child: Semantics(
            header: true,
            child: Text(
              title,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: EasySubwayAccessibleColors.secondaryText,
                fontWeight: EasySubwayFontWeight.emphasis,
                height: 1.25,
              ),
            ),
          ),
        ),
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
            style: Theme.of(context).textTheme.bodyLarge?.copyWith(
              color: EasySubwayAccessibleColors.text,
              height: 1.35,
            ),
          ),
        ),
        if (shouldShowNextAction) ...[
          const SizedBox(height: 8),
          Semantics(
            key: const Key('notificationRegistrationFailureNextAction'),
            container: true,
            excludeSemantics: true,
            liveRegion: true,
            label: '도움말, $_notificationRegistrationFailureNextAction',
            child: Text(
              _notificationRegistrationFailureNextAction,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: EasySubwayAccessibleColors.mutedText,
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
      child: SwitchListTile.adaptive(
        contentPadding: const EdgeInsets.symmetric(horizontal: 20, vertical: 4),
        activeThumbColor: EasySubwayAccessibleColors.interactionOnPrimary,
        activeTrackColor: EasySubwayAccessibleColors.brandSignature,
        inactiveThumbColor: EasySubwayAccessibleColors.interactionOnPrimary,
        inactiveTrackColor: EasySubwayAccessibleColors.switchInactiveTrack,
        title: Text(
          title,
          style: Theme.of(context).textTheme.titleMedium?.copyWith(
            fontWeight: EasySubwayFontWeight.regular,
            color: enabled
                ? EasySubwayAccessibleColors.text
                : EasySubwayAccessibleColors.mutedText,
            height: 1.3,
          ),
        ),
        subtitle: subtitle == null
            ? null
            : Padding(
                padding: const EdgeInsets.only(top: 2),
                child: Text(
                  subtitle!,
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: enabled
                        ? EasySubwayAccessibleColors.secondaryText
                        : EasySubwayAccessibleColors.mutedText,
                    height: 1.35,
                  ),
                ),
              ),
        value: value,
        onChanged: enabled ? onChanged : null,
      ),
    );
  }
}

/// 알림 스위치들을 무박스 행 + 1px 구분선으로 나눈다 (#1915).
class _NotificationSwitchGroup extends StatelessWidget {
  const _NotificationSwitchGroup({required this.tiles});

  final List<Widget> tiles;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: EasySubwayAccessibleColors.surfaceDefault,
      child: Column(
        children: [
          const Divider(
            height: 1,
            thickness: 1,
            color: EasySubwayAccessibleColors.line,
          ),
          for (var i = 0; i < tiles.length; i++) ...[
            if (i > 0)
              const Divider(
                height: 1,
                thickness: 1,
                indent: 20,
                endIndent: 20,
                color: EasySubwayAccessibleColors.line,
              ),
            tiles[i],
          ],
          const Divider(
            height: 1,
            thickness: 1,
            color: EasySubwayAccessibleColors.line,
          ),
        ],
      ),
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
              color: EasySubwayAccessibleColors.text,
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
