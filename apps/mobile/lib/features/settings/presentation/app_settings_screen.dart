import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../accessible_design.dart';
import '../../../app/accessibility_theme.dart';
import '../../../app/app_components.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/subway_tile_group.dart';
import '../../../design_tokens.dart';
import '../../../mobile_error_reporter.dart';
import '../../notifications/notification_settings.dart';
import '../../onboarding/onboarding_preferences.dart';
import '../../mobility_profile/mobility_preset_labels.dart';
import '../../mobility_profile/mobility_profile_policy.dart';
import 'journey_excluded_lines_screen.dart';
import 'transfer_walk_time_screen.dart';

part 'app_settings_components.dart';

const _settingsPagePadding = EdgeInsets.only(bottom: 24);

class AppSettingsScreen extends StatefulWidget {
  const AppSettingsScreen({
    required this.currentPreset,
    this.initialWalkingPace,
    required this.viewPreferences,
    required this.notificationRepository,
    required this.notificationPermissionProvider,
    required this.onViewPreferencesChanged,
    required this.onOpenMobilityProfile,
    this.onPresetChanged,
    this.onWalkingPaceChanged,
    required this.onOpenSupportAccess,
    required this.onOpenInquiry,
    required this.onOpenServiceInfo,
    required this.onOpenMyReports,
    this.onShellBack,
    this.bottomNavigationBar,
    super.key,
  });

  final MobilityPreset currentPreset;
  final WalkingPace? initialWalkingPace;
  final OnboardingViewPreferences viewPreferences;
  final NotificationSettingsRepository? notificationRepository;
  final NotificationPermissionProvider? notificationPermissionProvider;
  final Future<void> Function(OnboardingViewPreferences preferences)
  onViewPreferencesChanged;
  final Future<MobilityPreset?> Function() onOpenMobilityProfile;
  final Future<bool> Function(MobilityPreset preset)? onPresetChanged;
  final ValueChanged<WalkingPace>? onWalkingPaceChanged;
  final VoidCallback onOpenSupportAccess;
  final VoidCallback onOpenInquiry;
  final VoidCallback onOpenServiceInfo;
  final VoidCallback onOpenMyReports;

  /// 루트 탭으로 열린 설정에서 Navigator.pop이 안 될 때 이전 탭(없으면 홈)으로 돌아간다.
  final VoidCallback? onShellBack;
  final Widget? bottomNavigationBar;

  @override
  State<AppSettingsScreen> createState() => _AppSettingsScreenState();
}

class _AppSettingsScreenState extends State<AppSettingsScreen> {
  late MobilityPreset _preset;
  late OnboardingViewPreferences _viewPreferences;
  late WalkingPace _walkingPace;
  late FacilityConstraint _facilityConstraint;

  @override
  void initState() {
    super.initState();
    _preset = widget.currentPreset;
    _viewPreferences = widget.viewPreferences;
    _walkingPace =
        widget.initialWalkingPace ??
        walkingPaceFromPreset(widget.currentPreset);
    _facilityConstraint = facilityConstraintFromPreset(widget.currentPreset);
  }

  @override
  void didUpdateWidget(AppSettingsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.currentPreset != widget.currentPreset) {
      _preset = widget.currentPreset;
      _syncDimensionsFromPreset(widget.currentPreset);
    }
    if (oldWidget.initialWalkingPace != widget.initialWalkingPace &&
        widget.initialWalkingPace != null) {
      _walkingPace = widget.initialWalkingPace!;
    }
    if (oldWidget.viewPreferences != widget.viewPreferences) {
      _viewPreferences = widget.viewPreferences;
    }
  }

  void _syncDimensionsFromPreset(MobilityPreset preset) {
    _facilityConstraint = facilityConstraintFromPreset(preset);
    if (preset == MobilityPreset.slow) {
      _walkingPace = WalkingPace.slow;
    } else if (preset == MobilityPreset.standard &&
        _walkingPace == WalkingPace.slow) {
      _walkingPace = WalkingPace.standard;
    }
  }

  Future<void> _handleOpenMobilityProfile() async {
    final selected = await widget.onOpenMobilityProfile();
    if (!mounted || selected == null) {
      return;
    }
    setState(() {
      _preset = selected;
      if (selected == MobilityPreset.slow) {
        _walkingPace = WalkingPace.slow;
      } else if (selected == MobilityPreset.standard &&
          _walkingPace == WalkingPace.slow) {
        _walkingPace = WalkingPace.standard;
      }
      _facilityConstraint = facilityConstraintFromPreset(selected);
    });
  }

  Future<void> _handleWalkingPaceSelected(WalkingPace pace) async {
    if (_walkingPace == pace) {
      return;
    }
    final previousPace = _walkingPace;
    setState(() {
      _walkingPace = pace;
    });
    widget.onWalkingPaceChanged?.call(pace);
    if (_viewPreferences.transferWalkSpeedKmh != null) {
      unawaited(
        _updateViewPreferences(
          _viewPreferences.copyWith(
            transferWalkSpeedKmh: walkingPaceSpeedKmh(pace),
          ),
        ),
      );
    }
    final nextPreset = presetFromDimensions(pace, _facilityConstraint);
    await _applyPresetChange(nextPreset, rollbackPace: previousPace);
  }

  Future<void> _handleFacilityConstraintSelected(
    FacilityConstraint constraint,
  ) async {
    if (_facilityConstraint == constraint) {
      return;
    }
    final previousConstraint = _facilityConstraint;
    setState(() {
      _facilityConstraint = constraint;
    });
    final nextPreset = presetFromDimensions(_walkingPace, constraint);
    await _applyPresetChange(
      nextPreset,
      rollbackConstraint: previousConstraint,
    );
  }

  Future<void> _applyPresetChange(
    MobilityPreset nextPreset, {
    WalkingPace? rollbackPace,
    FacilityConstraint? rollbackConstraint,
  }) async {
    final previousPreset = _preset;
    setState(() {
      _preset = nextPreset;
    });
    if (widget.onPresetChanged != null) {
      final success = await widget.onPresetChanged!(nextPreset);
      if (!success && mounted) {
        setState(() {
          _preset = previousPreset;
          if (rollbackPace != null) {
            _walkingPace = rollbackPace;
          }
          if (rollbackConstraint != null) {
            _facilityConstraint = rollbackConstraint;
          }
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return OnboardingPreferenceScope(
      preferences: _viewPreferences,
      child: Builder(
        builder: (context) => Scaffold(
          key: const Key('settingsScreen'),
          backgroundColor: EasySubwayPalette.of(context).scaffoldSurface,
          appBar: easySubwayPageAppBar(
            context,
            key: const Key('settingsAppBar'),
            title: '설정',
            dividerKey: const Key('settingsHeaderDivider'),
            backButtonKey: const Key('settingsBackButton'),
            onBack: () {
              final navigator = Navigator.of(context);
              if (navigator.canPop()) {
                navigator.pop();
                return;
              }
              widget.onShellBack?.call();
            },
          ),
          body: SafeArea(
            child: ListView(
              padding: _settingsPagePadding,
              children: [
                const _AppSettingsSectionHeader(title: '길찾기 설정'),
                _MobilityHeroBlock(
                  preset: _preset,
                  walkingPace: _walkingPace,
                  facilityConstraint: _facilityConstraint,
                  onWalkingPaceSelected: (pace) {
                    unawaited(_handleWalkingPaceSelected(pace));
                  },
                  onFacilityConstraintSelected: (constraint) {
                    unawaited(_handleFacilityConstraintSelected(constraint));
                  },
                  onOpenMobilityProfile: () {
                    unawaited(_handleOpenMobilityProfile());
                  },
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(
                    EasySubwaySpacing.lg,
                    EasySubwaySpacing.md,
                    EasySubwaySpacing.lg,
                    0,
                  ),
                  child: SubwayTileGroup(
                    key: const Key('settingsSection-journey'),
                    children: [
                      _AppSettingsActionTile(
                        key: const Key('journeyExcludedLinesButton'),
                        svgIconName: 'route',
                        title: '길찾기 제외 노선',
                        onTap: () {
                          unawaited(
                            Navigator.of(context).push(
                              MaterialPageRoute<void>(
                                builder: (_) => JourneyExcludedLinesScreen(
                                  excludedLineIds:
                                      _viewPreferences.excludedLineIds,
                                  onChanged: _applyExcludedLines,
                                ),
                              ),
                            ),
                          );
                        },
                      ),
                      _AppSettingsActionTile(
                        key: const Key('transferWalkTimeButton'),
                        svgIconName: 'walk',
                        title: '환승 도보 시간',
                        onTap: () {
                          unawaited(
                            Navigator.of(context).push(
                              MaterialPageRoute<void>(
                                builder: (_) => TransferWalkTimeScreen(
                                  initialSpeedKmh:
                                      _viewPreferences.transferWalkSpeedKmh ??
                                      4.5,
                                  onChanged: _applyTransferWalkSpeed,
                                ),
                              ),
                            ),
                          );
                        },
                      ),
                    ],
                  ),
                ),
                _AppSettingsSection(
                  key: const Key('settingsSection-reading'),
                  title: '화면 및 접근성',
                  children: [
                    _AppSettingsPreferenceTile(
                      key: const Key('simpleViewSettingsButton'),
                      svgIconName: 'adjustments-horizontal',
                      title: '간편 보기',
                      enabled: _viewPreferences.simpleViewEnabled,
                      onChanged: (value) {
                        unawaited(
                          _updateViewPreferences(
                            _viewPreferences.copyWith(simpleViewEnabled: value),
                          ),
                        );
                      },
                    ),
                    _AppSettingsPreferenceTile(
                      key: const Key('highContrastSettingsButton'),
                      svgIconName: 'circle-dot',
                      title: '고대비',
                      enabled: _viewPreferences.highContrastEnabled,
                      onChanged: (value) {
                        unawaited(
                          _updateViewPreferences(
                            _viewPreferences.copyWith(
                              highContrastEnabled: value,
                            ),
                          ),
                        );
                      },
                    ),
                  ],
                ),
                // 오프라인 안내 섹션·화면은 완전히 제거됐다(#1570): 오프라인 동작은
                // 설명 없이 그냥 되는 것이고, 데이터·지도 출처는 도움말·서비스 정보에 있다.
                if (widget.notificationRepository != null)
                  _AppSettingsSection(
                    key: const Key('settingsSection-notification'),
                    title: '알림',
                    children: [
                      _AppSettingsActionTile(
                        key: const Key('notificationSettingsButton'),
                        svgIconName: 'bell',
                        title: '알림 설정',
                        onTap: () {
                          unawaited(
                            Navigator.of(context).push(
                              MaterialPageRoute<void>(
                                builder: (_) => NotificationSettingsScreen(
                                  repository: widget.notificationRepository!,
                                  notificationPermissionProvider:
                                      widget.notificationPermissionProvider,
                                ),
                              ),
                            ),
                          );
                        },
                      ),
                    ],
                  ),
                _AppSettingsSection(
                  key: const Key('settingsSection-activity'),
                  title: '내 활동',
                  children: [
                    _AppSettingsActionTile(
                      key: const Key('myReportsSettingsButton'),
                      svgIconName: 'flag',
                      title: '내 제보',
                      onTap: widget.onOpenMyReports,
                    ),
                  ],
                ),
                _AppSettingsSection(
                  key: const Key('settingsSection-help-privacy'),
                  title: '서비스 정보 및 도움말',
                  children: [
                    _AppSettingsActionTile(
                      key: const Key('settingsServiceInfoButton'),
                      svgIconName: 'info-circle',
                      title: '서비스 정보',
                      onTap: widget.onOpenServiceInfo,
                    ),
                    _AppSettingsActionTile(
                      key: const Key('settingsSupportPrivacyButton'),
                      svgIconName: 'headset',
                      title: '도움말',
                      onTap: widget.onOpenSupportAccess,
                    ),
                    _AppSettingsActionTile(
                      key: const Key('settingsInquiryButton'),
                      svgIconName: 'edit',
                      title: '문의하기',
                      onTap: widget.onOpenInquiry,
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Future<bool> _applyExcludedLines(List<String> excludedLineIds) async {
    return _applyOptimisticViewPreferences(
      _viewPreferences.copyWith(excludedLineIds: excludedLineIds),
    );
  }

  Future<bool> _applyTransferWalkSpeed(double speedKmh) async {
    final success = await _applyOptimisticViewPreferences(
      _viewPreferences.copyWith(transferWalkSpeedKmh: speedKmh),
    );
    if (success) {
      final pace = walkingPaceFromSpeedKmh(speedKmh);
      if (mounted) {
        setState(() {
          _walkingPace = pace;
        });
      }
      widget.onWalkingPaceChanged?.call(pace);
    }
    return success;
  }

  Future<bool> _applyOptimisticViewPreferences(
    OnboardingViewPreferences preferences,
  ) async {
    final previous = _viewPreferences;
    setState(() {
      _viewPreferences = preferences;
    });
    try {
      await widget.onViewPreferencesChanged(preferences);
      return true;
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '설정 화면 길찾기 옵션 저장 중 예외가 발생했습니다.',
      );
      if (mounted && _isSameViewPreferences(_viewPreferences, preferences)) {
        setState(() {
          _viewPreferences = previous;
        });
      }
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('설정을 저장하지 못했어요. 이전 값으로 되돌렸어요.')),
        );
      }
      return false;
    }
  }

  Future<void> _updateViewPreferences(
    OnboardingViewPreferences preferences,
  ) async {
    final previous = _viewPreferences;
    setState(() {
      _viewPreferences = preferences;
    });
    try {
      await widget.onViewPreferencesChanged(preferences);
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '설정 화면 보기 옵션 저장 중 예외가 발생했습니다.',
      );
      if (!mounted) {
        return;
      }
      if (_isSameViewPreferences(_viewPreferences, preferences)) {
        setState(() {
          _viewPreferences = previous;
        });
      }
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('설정을 저장하지 못했어요. 이전 값으로 되돌렸어요.')),
      );
    }
  }
}

bool _isSameViewPreferences(
  OnboardingViewPreferences left,
  OnboardingViewPreferences right,
) {
  return left.highContrastEnabled == right.highContrastEnabled &&
      left.simpleViewEnabled == right.simpleViewEnabled &&
      _isSameStringList(left.excludedLineIds, right.excludedLineIds) &&
      left.transferWalkSpeedKmh == right.transferWalkSpeedKmh;
}

bool _isSameStringList(List<String> left, List<String> right) {
  if (left.length != right.length) {
    return false;
  }
  for (var index = 0; index < left.length; index++) {
    if (left[index] != right[index]) {
      return false;
    }
  }
  return true;
}
