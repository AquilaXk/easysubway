import 'dart:async';

import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../app/app_components.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/subway_tile_group.dart';
import '../../../mobile_error_reporter.dart';
import '../user_data_deletion.dart';

class UserDataDeletionAccessItem extends StatelessWidget {
  const UserDataDeletionAccessItem({
    required this.repository,
    required this.onDeleted,
    super.key,
  });

  final UserDataDeletionRepository repository;
  final Future<void> Function(UserDataDeletionResult result)? onDeleted;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final deletionScope = _userDataDeletionScope(repository);
    final copy = _UserDataDeletionCopy.forScope(deletionScope, l10n);
    void openDeletionScreen() {
      unawaited(
        Navigator.of(context).push(
          MaterialPageRoute<void>(
            builder: (_) => UserDataDeletionScreen(
              repository: repository,
              deletionScope: deletionScope,
              onDeleted: onDeleted,
            ),
          ),
        ),
      );
    }

    return Semantics(
      key: const Key('dataDeletionAccessItem'),
      button: true,
      container: true,
      label: '${copy.title}, ${copy.helperText}',
      onTap: openDeletionScreen,
      child: ExcludeSemantics(
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 60),
          child: SubwayTile(
            leadingIconName: 'trash',
            leadingColor: EasySubwayPalette.of(context).statusDangerContent,
            leadingSurfaceColor: EasySubwayPalette.of(
              context,
            ).statusDangerSurface,
            title: copy.title,
            subtitle: copy.helperText,
            onTap: openDeletionScreen,
          ),
        ),
      ),
    );
  }
}

enum UserDataDeletionScope {
  requestOnly,
  deviceOnly,
  remoteOnly,
  remoteAndDevice,
}

UserDataDeletionScope _userDataDeletionScope(
  UserDataDeletionRepository? repository,
) {
  if (repository == null) {
    return UserDataDeletionScope.requestOnly;
  }
  if (repository is UserDataDeletionCompositeRepository) {
    return UserDataDeletionScope.remoteAndDevice;
  }
  if (repository is UserDataDeletionApiRepository) {
    return UserDataDeletionScope.remoteOnly;
  }
  return UserDataDeletionScope.deviceOnly;
}

class _UserDataDeletionCopy {
  const _UserDataDeletionCopy({
    required this.title,
    required this.helperText,
    required this.deletedSummary,
    required this.confirmText,
    this.exceptionNote,
  });

  factory _UserDataDeletionCopy.forScope(
    UserDataDeletionScope scope,
    AppLocalizations l10n,
  ) {
    return switch (scope) {
      UserDataDeletionScope.requestOnly => _UserDataDeletionCopy(
        title: l10n.userDataDeletionRequestTitle,
        helperText: l10n.userDataDeletionRequestHelper,
        deletedSummary: l10n.userDataDeletionRequestSummary,
        confirmText: l10n.userDataDeletionRequestConfirm,
      ),
      UserDataDeletionScope.deviceOnly => _UserDataDeletionCopy(
        title: l10n.userDataDeletionDeviceTitle,
        helperText: l10n.userDataDeletionDeviceHelper,
        deletedSummary: l10n.userDataDeletionDeviceSummary,
        exceptionNote: l10n.userDataDeletionDeviceExceptionNote,
        confirmText: l10n.userDataDeletionDeviceConfirm,
      ),
      UserDataDeletionScope.remoteOnly => _UserDataDeletionCopy(
        title: l10n.userDataDeletionRemoteTitle,
        helperText: l10n.userDataDeletionRemoteHelper,
        deletedSummary: l10n.userDataDeletionRemoteSummary,
        confirmText: l10n.userDataDeletionRemoteConfirm,
      ),
      UserDataDeletionScope.remoteAndDevice => _UserDataDeletionCopy(
        title: l10n.userDataDeletionBothTitle,
        helperText: l10n.userDataDeletionBothHelper,
        deletedSummary: l10n.userDataDeletionBothSummary,
        confirmText: l10n.userDataDeletionBothConfirm,
      ),
    };
  }

  final String title;
  final String helperText;
  final String deletedSummary;
  final String? exceptionNote;
  final String confirmText;
}

class UserDataDeletionScreen extends StatefulWidget {
  const UserDataDeletionScreen({
    required this.repository,
    required this.deletionScope,
    required this.onDeleted,
    super.key,
  });

  final UserDataDeletionRepository repository;
  final UserDataDeletionScope deletionScope;
  final Future<void> Function(UserDataDeletionResult result)? onDeleted;

  @override
  State<UserDataDeletionScreen> createState() => _UserDataDeletionScreenState();
}

class _UserDataDeletionScreenState extends State<UserDataDeletionScreen> {
  bool _isDeleting = false;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final copy = _UserDataDeletionCopy.forScope(widget.deletionScope, l10n);
    final noticeLines = <Widget>[
      _UserDataNoticeBullet(text: copy.deletedSummary),
      const SizedBox(height: 10),
      _UserDataNoticeBullet(
        text: l10n.userDataDeletionIrreversible,
        emphasis: true,
      ),
      if (copy.exceptionNote != null) ...[
        const SizedBox(height: 10),
        _UserDataNoticeBullet(text: copy.exceptionNote!, muted: true),
      ],
    ];
    return Scaffold(
      key: const Key('userDataDeletionScreen'),
      backgroundColor: EasySubwayPalette.of(context).surface,
      appBar: easySubwayPageAppBar(
        context,
        key: const Key('userDataDeletionAppBar'),
        title: copy.title,
        backButtonKey: const Key('userDataDeletionBackButton'),
        dividerKey: const Key('userDataDeletionHeaderDivider'),
        backEnabled: !_isDeleting,
      ),
      bottomNavigationBar: Padding(
        padding: easySubwayBottomActionInsets(context),
        child: FilledButton.icon(
          key: const Key('dataDeletionStartButton'),
          onPressed: _isDeleting ? null : _confirmAndDelete,
          icon: _isDeleting
              ? const SizedBox(
                  width: 22,
                  height: 22,
                  child: CircularProgressIndicator(strokeWidth: 2.5),
                )
              : AppSvgIcon.tabler(
                  'trash',
                  size: 20,
                  color: EasySubwayPalette.of(context).surface,
                ),
          label: Text(_isDeleting ? l10n.userDataDeletionDeleting : copy.title),
          style: FilledButton.styleFrom(
            backgroundColor: EasySubwayPalette.of(context).red,
            foregroundColor: EasySubwayPalette.of(context).surface,
          ),
        ),
      ),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.only(bottom: 32),
          children: [
            ColoredBox(
              key: const Key('userDataDeletionSectionHeader'),
              color: EasySubwayPalette.of(context).scaffoldSurface,
              child: SizedBox(
                width: double.infinity,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(20, 12, 20, 10),
                  child: Semantics(
                    header: true,
                    child: Text(
                      l10n.userDataDeletionCheckBeforeTitle,
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        color: EasySubwayPalette.of(context).secondaryText,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        height: 1.25,
                      ),
                    ),
                  ),
                ),
              ),
            ),
            ColoredBox(
              color: EasySubwayPalette.of(context).surface,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(20, 16, 20, 18),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: noticeLines,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _confirmAndDelete() async {
    final l10n = context.l10n;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(l10n.userDataDeletionConfirmDialogTitle),
        content: Text(
          _UserDataDeletionCopy.forScope(
            widget.deletionScope,
            l10n,
          ).confirmText,
        ),
        actions: [
          Row(
            children: [
              Expanded(
                child: OutlinedButton(
                  onPressed: () => Navigator.of(context).pop(false),
                  child: Text(l10n.commonCancel),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: FilledButton(
                  key: const Key('dataDeletionConfirmButton'),
                  onPressed: () => Navigator.of(context).pop(true),
                  style: FilledButton.styleFrom(
                    backgroundColor: EasySubwayPalette.of(context).red,
                    foregroundColor: EasySubwayPalette.of(context).surface,
                  ),
                  child: Text(l10n.userDataDeletionDeleteAction),
                ),
              ),
            ],
          ),
        ],
      ),
    );
    if (confirmed == true) {
      await _deleteCurrentUserData();
    }
  }

  Future<void> _deleteCurrentUserData() async {
    setState(() {
      _isDeleting = true;
    });
    try {
      final result = await widget.repository.deleteCurrentUserData();
      await widget.onDeleted?.call(result);
      if (!mounted) {
        return;
      }
      Navigator.of(context).popUntil((route) => route.isFirst);
    } on UserDataDeletionException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.messageOf(context.l10n))));
      }
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '사용자 정보 삭제 처리 중 예외가 발생했습니다.',
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(context.l10n.userDataDeletionFailed)),
        );
      }
    } finally {
      if (mounted) {
        setState(() {
          _isDeleting = false;
        });
      }
    }
  }
}

class UserDataDeletionResultScreen extends StatelessWidget {
  const UserDataDeletionResultScreen({required this.onRestart, super.key});

  final VoidCallback onRestart;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final textTheme = Theme.of(context).textTheme;
    return Scaffold(
      key: const Key('userDataDeletionResultScreen'),
      backgroundColor: EasySubwayPalette.of(context).surface,
      appBar: easySubwayPageAppBar(
        context,
        key: const Key('userDataDeletionResultAppBar'),
        title: l10n.userDataDeletionResultTitle,
        dividerKey: const Key('userDataDeletionResultHeaderDivider'),
        showBackButton: false,
      ),
      bottomNavigationBar: Padding(
        padding: easySubwayBottomActionInsets(context),
        child: FilledButton.icon(
          key: const Key('dataDeletionResultStartButton'),
          onPressed: onRestart,
          icon: AppSvgIcon.tabler(
            'refresh',
            size: 20,
            color: EasySubwayPalette.of(context).onPrimary,
          ),
          label: Text(l10n.userDataDeletionRestart),
        ),
      ),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.only(bottom: 32),
          children: [
            ColoredBox(
              color: EasySubwayPalette.of(context).surface,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(20, 28, 20, 18),
                child: Column(
                  children: [
                    AppSvgIcon.tabler(
                      'circle-check',
                      color: EasySubwayPalette.of(context).mintDark,
                      size: 56,
                    ),
                    const SizedBox(height: 16),
                    Text(
                      l10n.userDataDeletionResultHeading,
                      style: textTheme.titleLarge?.copyWith(
                        color: EasySubwayPalette.of(context).text,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        height: 1.25,
                      ),
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: 8),
                    Text(
                      l10n.userDataDeletionResultBody,
                      style: textTheme.bodyLarge?.copyWith(
                        color: EasySubwayPalette.of(context).mutedText,
                        height: 1.35,
                      ),
                      textAlign: TextAlign.center,
                    ),
                  ],
                ),
              ),
            ),
            ColoredBox(
              color: EasySubwayPalette.of(context).scaffoldSurface,
              child: SizedBox(
                width: double.infinity,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(20, 12, 20, 10),
                  child: Semantics(
                    header: true,
                    child: Text(
                      l10n.userDataDeletionGuideSection,
                      style: textTheme.bodyMedium?.copyWith(
                        color: EasySubwayPalette.of(context).secondaryText,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        height: 1.25,
                      ),
                    ),
                  ),
                ),
              ),
            ),
            ColoredBox(
              color: EasySubwayPalette.of(context).surface,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(20, 16, 20, 18),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    AppSvgIcon.tabler(
                      'map',
                      color: EasySubwayPalette.of(context).primary,
                      size: 24,
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        l10n.userDataDeletionResultGuide,
                        style: textTheme.bodyLarge?.copyWith(
                          color: EasySubwayPalette.of(context).text,
                          height: 1.35,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _UserDataNoticeBullet extends StatelessWidget {
  const _UserDataNoticeBullet({
    required this.text,
    this.emphasis = false,
    this.muted = false,
  });

  final String text;
  final bool emphasis;
  final bool muted;

  @override
  Widget build(BuildContext context) {
    final color = emphasis
        ? EasySubwayPalette.of(context).red
        : muted
        ? EasySubwayPalette.of(context).mutedText
        : EasySubwayPalette.of(context).text;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: 9),
          child: Container(
            width: 5,
            height: 5,
            decoration: ShapeDecoration(
              color: emphasis
                  ? EasySubwayPalette.of(context).red
                  : EasySubwayPalette.of(context).secondaryText,
              shape: const CircleBorder(),
            ),
          ),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Text(
            text,
            style: Theme.of(context).textTheme.bodyLarge?.copyWith(
              color: color,
              fontWeight: emphasis
                  ? EasySubwayFontWeight.emphasis
                  : EasySubwayFontWeight.regular,
              height: 1.4,
            ),
          ),
        ),
      ],
    );
  }
}
