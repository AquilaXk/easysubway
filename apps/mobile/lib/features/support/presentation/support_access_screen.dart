import 'dart:async';

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../accessible_design.dart';
import '../../../app/app_components.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/subway_tile_group.dart';
import '../../../design_tokens.dart';
import '../../../mobile_error_reporter.dart';
import '../support_access.dart';

class UrlLauncherSupportAccessLauncher implements SupportAccessLauncher {
  const UrlLauncherSupportAccessLauncher();

  @override
  Future<bool> open(Uri uri) {
    return launchUrl(uri, mode: LaunchMode.externalApplication);
  }
}

class SupportAccessScreen extends StatelessWidget {
  const SupportAccessScreen({
    required this.accessInfo,
    required this.launcher,
    required this.userDataDeletionAccessItem,
    this.onOpenInquiry,
    this.onOpenServiceInfo,
    super.key,
  });

  final SupportAccessInfo accessInfo;
  final SupportAccessLauncher launcher;
  final Widget? userDataDeletionAccessItem;
  final VoidCallback? onOpenInquiry;
  final VoidCallback? onOpenServiceInfo;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final deletionChildren = <Widget>[
      if (userDataDeletionAccessItem != null)
        userDataDeletionAccessItem!
      else if (buildSupportMailtoUri(
            email: accessInfo.dataDeletionEmail,
            subject: l10n.supportDataDeletionEmailSubject,
          ) !=
          null)
        _SupportAccessItem(
          key: const Key('dataDeletionAccessItem'),
          title: l10n.userDataDeletionRequestTitle,
          value: accessInfo.dataDeletionEmail,
          displayValue: l10n.supportDataDeletionEmailAction,
          uri: buildSupportMailtoUri(
            email: accessInfo.dataDeletionEmail,
            subject: l10n.supportDataDeletionEmailSubject,
          ),
          launcher: launcher,
        ),
    ];

    final linkChildren = <Widget>[
      if (onOpenInquiry != null)
        _SupportRouteTile(
          key: const Key('supportGuideInquiryItem'),
          iconName: 'send',
          title: l10n.settingsInquiry,
          subtitle: l10n.supportInquirySubtitle,
          onTap: onOpenInquiry!,
        ),
      if (onOpenServiceInfo != null)
        _SupportRouteTile(
          key: const Key('supportGuideServiceInfoItem'),
          iconName: 'info-circle',
          title: l10n.settingsServiceInfo,
          subtitle: l10n.supportServiceInfoSubtitle,
          onTap: onOpenServiceInfo!,
        ),
    ];

    return Scaffold(
      key: const Key('supportAccessScreen'),
      backgroundColor: EasySubwayPalette.of(context).scaffoldSurface,
      appBar: easySubwayPageAppBar(
        context,
        key: const Key('supportAccessAppBar'),
        title: l10n.settingsHelp,
        backButtonKey: const Key('supportAccessBackButton'),
        dividerKey: const Key('supportAccessHeaderDivider'),
      ),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.only(bottom: 32),
          children: [
            _SupportSettingsSection(
              key: const Key('supportSection-guide'),
              title: l10n.supportGuideSectionTitle,
              children: [
                _SupportGuideTile(
                  iconName: 'map',
                  title: l10n.supportGuideMapTitle,
                  subtitle: l10n.supportGuideMapSubtitle,
                ),
                _SupportGuideTile(
                  iconName: 'route',
                  title: l10n.supportGuideRouteTitle,
                  subtitle: l10n.supportGuideRouteSubtitle,
                ),
                _SupportGuideTile(
                  iconName: 'alert-circle',
                  title: l10n.supportGuideReportTitle,
                  subtitle: l10n.supportGuideReportSubtitle,
                ),
              ],
            ),
            if (linkChildren.isNotEmpty)
              _SupportSettingsSection(
                key: const Key('supportSection-links'),
                title: l10n.supportSectionLinksTitle,
                children: linkChildren,
              ),
            if (deletionChildren.isNotEmpty)
              _SupportSettingsSection(
                key: const Key('supportSection-privacy'),
                title: l10n.supportSectionPrivacyTitle,
                children: deletionChildren,
              ),
          ],
        ),
      ),
    );
  }
}

class _SupportSettingsSection extends StatelessWidget {
  const _SupportSettingsSection({
    required this.title,
    required this.children,
    super.key,
  });

  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ColoredBox(
          key: Key('supportSectionHeader-$title'),
          color: EasySubwayPalette.of(context).scaffoldSurface,
          child: SizedBox(
            width: double.infinity,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(20, 12, 20, 10),
              child: Semantics(
                header: true,
                child: Text(
                  title,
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
        Padding(
          padding: const EdgeInsets.symmetric(
            horizontal: EasySubwaySpacing.lg,
            vertical: EasySubwaySpacing.sm,
          ),
          child: SubwayTileGroup(children: children),
        ),
      ],
    );
  }
}

class _SupportAccessItem extends StatelessWidget {
  const _SupportAccessItem({
    required this.title,
    required this.value,
    required this.uri,
    required this.launcher,
    this.displayValue,
    super.key,
  });

  final String title;
  final String value;
  final Uri? uri;
  final SupportAccessLauncher launcher;
  final String? displayValue;

  @override
  Widget build(BuildContext context) {
    final targetUri = uri;
    final targetText = value.trim();
    final displayValue = this.displayValue ?? targetText;
    final semanticLabelParts = [title, displayValue];
    if (targetUri != null && displayValue != targetText) {
      semanticLabelParts.add(targetText);
    }
    final onTap = targetUri == null
        ? null
        : () => unawaited(_openTarget(context, targetUri, targetText));
    return Semantics(
      button: true,
      container: true,
      enabled: targetUri != null,
      label: semanticLabelParts.join(', '),
      onTap: onTap,
      child: ExcludeSemantics(
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 60),
          child: SubwayTile(
            leadingIconName: 'send',
            leadingColor: EasySubwayPalette.of(context).contentSecondary,
            title: title,
            subtitle: displayValue,
            onTap: onTap,
            showChevron: targetUri != null,
          ),
        ),
      ),
    );
  }

  Future<void> _openTarget(
    BuildContext context,
    Uri uri,
    String targetText,
  ) async {
    bool opened = false;
    try {
      opened = await launcher.open(uri);
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '도움말 외부 연결 실행 중 예외가 발생했습니다.',
      );
    }

    if (!context.mounted || opened) {
      return;
    }

    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(context.l10n.supportLinkOpenFailed(targetText))),
    );
  }
}

class _SupportGuideTile extends StatelessWidget {
  const _SupportGuideTile({
    required this.iconName,
    required this.title,
    required this.subtitle,
  });

  final String iconName;
  final String title;
  final String subtitle;

  @override
  Widget build(BuildContext context) {
    final highContrast = MediaQuery.highContrastOf(context);
    final leadingColor = highContrast
        ? EasySubwayPalette.of(context).highContrastText
        : EasySubwayPalette.of(context).interactionOnBrand;
    return Semantics(
      container: true,
      label: '$title, $subtitle',
      child: ExcludeSemantics(
        child: SubwayTile(
          leadingIconName: iconName,
          leadingColor: leadingColor,
          leadingSurfaceColor: EasySubwayPalette.of(context).surfaceBrandChrome,
          title: title,
          subtitle: subtitle,
          showChevron: false,
        ),
      ),
    );
  }
}

class _SupportRouteTile extends StatelessWidget {
  const _SupportRouteTile({
    required this.iconName,
    required this.title,
    required this.subtitle,
    required this.onTap,
    super.key,
  });

  final String iconName;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final highContrast = MediaQuery.highContrastOf(context);
    final leadingColor = highContrast
        ? EasySubwayPalette.of(context).highContrastText
        : EasySubwayPalette.of(context).interactionOnBrand;
    return Semantics(
      button: true,
      container: true,
      label: '$title, $subtitle',
      onTap: onTap,
      child: ExcludeSemantics(
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 60),
          child: SubwayTile(
            leadingIconName: iconName,
            leadingColor: leadingColor,
            leadingSurfaceColor: EasySubwayPalette.of(
              context,
            ).surfaceBrandChrome,
            title: title,
            subtitle: subtitle,
            onTap: onTap,
          ),
        ),
      ),
    );
  }
}
