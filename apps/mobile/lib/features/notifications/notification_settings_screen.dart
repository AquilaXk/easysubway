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

  bool get _isLocalOnlyRepository =>
      widget.repository is LocalOnlyNotificationSettingsRepository;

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
  void didChangeDependencies() {
    super.didChangeDependencies();
    _controller.l10n = context.l10n;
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
        title: context.l10n.settingsNotificationSettings,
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
            if (_isLocalOnlyRepository) {
              return _NotificationLocalOnlyContent(
                state: state,
                notificationPermissionProvider:
                    widget.notificationPermissionProvider,
                isRequestingNotificationPermission:
                    _isRequestingNotificationPermission,
                notificationPermissionMessage: _notificationPermissionMessage,
                onRequestNotificationPermission: _requestNotificationPermission,
                onServiceDisruptionAlertsChanged:
                    _setLocalServiceDisruptionAlerts,
              );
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
              onServiceDisruptionAlertsChanged:
                  _controller.updateServiceDisruptionAlerts,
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

  Future<bool> _confirmNotificationPermission() async {
    final l10n = context.l10n;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(l10n.notificationPermissionDialogTitle),
        content: Text(l10n.notificationPermissionDialogBody),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: Text(l10n.notificationPermissionLater),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: Text(l10n.notificationPermissionAllow),
          ),
        ],
      ),
    );
    return confirmed == true;
  }

  Future<bool> _performNotificationPermissionRequest() async {
    final provider = widget.notificationPermissionProvider;
    if (provider == null || _isRequestingNotificationPermission) {
      return false;
    }
    final l10n = context.l10n;
    setState(() {
      _isRequestingNotificationPermission = true;
      _notificationPermissionMessage = '';
    });
    var granted = false;
    try {
      final status = await provider.requestNotificationPermission();
      if (!mounted) {
        return false;
      }
      granted = status == NotificationPermissionStatus.granted;
      setState(() {
        _notificationPermissionMessage = granted
            ? l10n.notificationPermissionGranted
            : l10n.notificationPermissionDeniedHint;
      });
    } on NotificationSettingsException catch (error) {
      if (!mounted) {
        return false;
      }
      setState(() {
        _notificationPermissionMessage = error.messageOf(l10n);
      });
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '알림 켜기 화면 처리 중 예외가 발생했습니다.',
      );
      if (!mounted) {
        return false;
      }
      setState(() {
        _notificationPermissionMessage = _notificationPermissionErrorMessage(
          l10n,
        );
      });
    } finally {
      if (mounted) {
        setState(() {
          _isRequestingNotificationPermission = false;
        });
      }
    }
    return granted;
  }

  Future<void> _requestNotificationPermission() async {
    final provider = widget.notificationPermissionProvider;
    if (provider == null || _isRequestingNotificationPermission) {
      return;
    }
    final confirmed = await _confirmNotificationPermission();
    if (!mounted || !confirmed) {
      return;
    }
    await _performNotificationPermissionRequest();
  }

  Future<void> _setLocalServiceDisruptionAlerts(bool next) async {
    if (!next) {
      _controller.updateServiceDisruptionAlerts(false);
      return;
    }
    final provider = widget.notificationPermissionProvider;
    if (provider == null) {
      _controller.updateServiceDisruptionAlerts(true);
      return;
    }
    if (_isRequestingNotificationPermission) {
      return;
    }
    final l10n = context.l10n;
    NotificationPermissionStatus currentStatus;
    try {
      currentStatus = await provider.notificationPermissionStatus();
    } on NotificationSettingsException catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _notificationPermissionMessage = error.messageOf(l10n);
      });
      return;
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '운행 알림 권한 확인 중 예외가 발생했습니다.',
      );
      if (!mounted) {
        return;
      }
      setState(() {
        _notificationPermissionMessage = _notificationPermissionErrorMessage(
          l10n,
        );
      });
      return;
    }
    if (!mounted) {
      return;
    }
    if (currentStatus != NotificationPermissionStatus.granted) {
      final confirmed = await _confirmNotificationPermission();
      if (!mounted || !confirmed) {
        return;
      }
      final granted = await _performNotificationPermissionRequest();
      if (!mounted || !granted) {
        return;
      }
    } else if (_notificationPermissionMessage.isNotEmpty) {
      setState(() {
        _notificationPermissionMessage = '';
      });
    }
    _controller.updateServiceDisruptionAlerts(true);
  }
}

class _NotificationLocalOnlyContent extends StatelessWidget {
  const _NotificationLocalOnlyContent({
    required this.state,
    required this.notificationPermissionProvider,
    required this.isRequestingNotificationPermission,
    required this.notificationPermissionMessage,
    required this.onRequestNotificationPermission,
    required this.onServiceDisruptionAlertsChanged,
  });

  final NotificationSettingsState state;
  final NotificationPermissionProvider? notificationPermissionProvider;
  final bool isRequestingNotificationPermission;
  final String notificationPermissionMessage;
  final VoidCallback onRequestNotificationPermission;
  final ValueChanged<bool> onServiceDisruptionAlertsChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final palette = EasySubwayPalette.of(context);
    final settings = state.settings!;
    final isSaving = state.isSaving;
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
                  key: const Key('notificationSwitch-serviceDisruptionAlerts'),
                  title: l10n.notificationServiceDisruptionTitle,
                  subtitle: keepWordsWhole(
                    l10n.notificationServiceDisruptionSubtitle,
                  ),
                  value: settings.serviceDisruptionAlerts,
                  enabled: !isSaving,
                  onChanged: onServiceDisruptionAlertsChanged,
                ),
              ],
            ),
            const SizedBox(height: EasySubwaySpacing.md),
            Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: EasySubwaySpacing.lg,
              ),
              child: DecoratedBox(
                key: const Key('notificationSettingsLocalOnlyNotice'),
                decoration: ShapeDecoration(
                  color: palette.surface,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(EasySubwayRadius.card),
                    side: BorderSide(color: palette.line),
                  ),
                ),
                child: Padding(
                  padding: const EdgeInsets.all(EasySubwaySpacing.lg),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        l10n.notificationSettingsLocalOnlyNoticeTitle,
                        style: Theme.of(context).textTheme.titleMedium
                            ?.copyWith(
                              fontWeight: EasySubwayFontWeight.emphasis,
                              color: palette.text,
                            ),
                      ),
                      const SizedBox(height: EasySubwaySpacing.xs),
                      Text(
                        keepWordsWhole(
                          l10n.notificationSettingsLocalOnlyNoticeBody,
                        ),
                        style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                          color: palette.secondaryText,
                          height: 1.4,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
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
              label: l10n.notificationSettingsSavingSemantics,
              child: const LinearProgressIndicator(minHeight: 2),
            ),
          ),
      ],
    );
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
    required this.onServiceDisruptionAlertsChanged,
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
  final ValueChanged<bool> onServiceDisruptionAlertsChanged;
  final ValueChanged<bool> onFavoriteStationFacilityAlertsChanged;
  final ValueChanged<bool> onFavoriteRouteFacilityAlertsChanged;
  final ValueChanged<bool> onDataQualityAlertsChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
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
                  title: l10n.notificationMasterPush,
                  value: isMasterPushAlertsEnabled,
                  enabled: !isSaving,
                  onChanged: onMasterPushAlertsChanged,
                ),
              ],
            ),
            SubwaySettingsSectionHeader(title: l10n.notificationSectionUsage),
            _NotificationSwitchGroup(
              tiles: [
                _NotificationSwitchTile(
                  key: const Key('notificationSwitch-serviceDisruptionAlerts'),
                  title: l10n.notificationServiceDisruptionTitle,
                  subtitle: keepWordsWhole(
                    l10n.notificationServiceDisruptionSubtitle,
                  ),
                  value: settings.serviceDisruptionAlerts,
                  enabled: subOptionsEnabled,
                  onChanged: onServiceDisruptionAlertsChanged,
                ),
                _NotificationSwitchTile(
                  key: const Key(
                    'notificationSwitch-favoriteStationFacilityAlerts',
                  ),
                  title: l10n.notificationStationFacilityTitle,
                  subtitle: keepWordsWhole(
                    l10n.notificationStationFacilitySubtitle,
                  ),
                  value: settings.favoriteStationFacilityAlerts,
                  enabled: subOptionsEnabled,
                  onChanged: onFavoriteStationFacilityAlertsChanged,
                ),
                _NotificationSwitchTile(
                  key: const Key(
                    'notificationSwitch-favoriteRouteFacilityAlerts',
                  ),
                  title: l10n.notificationRouteFacilityTitle,
                  subtitle: keepWordsWhole(
                    l10n.notificationRouteFacilitySubtitle,
                  ),
                  value: settings.favoriteRouteFacilityAlerts,
                  enabled: subOptionsEnabled,
                  onChanged: onFavoriteRouteFacilityAlertsChanged,
                ),
              ],
            ),
            SubwaySettingsSectionHeader(title: l10n.notificationSectionNotice),
            _NotificationSwitchGroup(
              tiles: [
                _NotificationSwitchTile(
                  key: const Key('notificationSwitch-dataQualityAlerts'),
                  title: l10n.notificationDataQualityTitle,
                  subtitle: l10n.notificationDataQualitySubtitle,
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
              label: l10n.notificationSettingsSavingSemantics,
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
    final l10n = context.l10n;
    final idleLabel = l10n.notificationPermissionEnable;
    final label = isRequestingNotificationPermission
        ? l10n.notificationPermissionCheckingLabel
        : idleLabel;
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
                          ? l10n.notificationPermissionCheckingShort
                          : idleLabel,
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
    final l10n = context.l10n;
    final shouldShowNextAction =
        _shouldShowNotificationRegistrationFailureNextAction(message, l10n);
    final nextAction = l10n.notificationRegistrationFailureNextAction;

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
            label: l10n.notificationHelpSemantics(nextAction),
            child: Text(
              nextAction,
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

bool _shouldShowNotificationRegistrationFailureNextAction(
  String message,
  AppLocalizations l10n,
) {
  return message == _deviceRegistrationErrorMessage(l10n) ||
      message == _notificationPermissionErrorMessage(l10n);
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
    final l10n = context.l10n;
    return Semantics(
      container: true,
      excludeSemantics: true,
      label: l10n.notificationSwitchSemantics(
        title,
        value ? l10n.settingsOn : l10n.settingsOff,
      ),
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
        label: context.l10n.notificationSettingsLoadingSemantics,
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
          excludeSemantics: true,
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
          label: Text(context.l10n.commonRetry),
        ),
      ],
    );
  }
}
