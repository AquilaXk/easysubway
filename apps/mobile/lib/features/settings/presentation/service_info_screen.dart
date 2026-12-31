import 'dart:async';

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../accessible_design.dart';
import '../../../app/app_components.dart';
import '../../../core/app_info/app_version_info.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/subway_tile_group.dart';
import '../../../design_tokens.dart';
import '../../../mobile_error_reporter.dart';
import '../../support/support_access.dart';
import 'open_source_licenses_screen.dart';

typedef SupportsInAppBrowser = Future<bool> Function();
typedef LaunchInAppBrowser = Future<bool> Function(Uri uri);

class ServiceInfoScreen extends StatelessWidget {
  const ServiceInfoScreen({
    required this.accessInfo,
    required this.onOpenDataSourceAttribution,
    this.bundledDataPackStale = false,
    this.supportsInAppBrowser,
    this.launchInAppBrowser,
    this.licenseEntriesLoader,
    this.appVersionLoader,
    super.key,
  });

  final SupportAccessInfo accessInfo;
  final VoidCallback onOpenDataSourceAttribution;
  final bool bundledDataPackStale;
  final SupportsInAppBrowser? supportsInAppBrowser;
  final LaunchInAppBrowser? launchInAppBrowser;
  final LicenseEntriesLoader? licenseEntriesLoader;
  final AppVersionLoader? appVersionLoader;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final rows = [
      _ServiceInfoActionTile(
        key: const Key('termsOfServiceItem'),
        svgIconName: 'receipt',
        title: l10n.serviceInfoTermsOfService,
        onTap: () => _openDocument(context, accessInfo.termsOfServiceUrl),
      ),
      _ServiceInfoActionTile(
        key: const Key('privacyPolicyItem'),
        svgIconName: 'shield-check',
        title: l10n.serviceInfoPrivacyPolicy,
        onTap: () => _openDocument(context, accessInfo.privacyPolicyUrl),
      ),
      _ServiceInfoActionTile(
        key: const Key('locationTermsItem'),
        svgIconName: 'map-pin',
        title: l10n.serviceInfoLocationTerms,
        onTap: () => _openDocument(context, accessInfo.locationTermsUrl),
      ),
      _ServiceInfoActionTile(
        key: const Key('dataSourceAttributionItem'),
        svgIconName: 'info-circle',
        title: l10n.serviceInfoDataSources,
        onTap: onOpenDataSourceAttribution,
      ),
      _ServiceInfoActionTile(
        key: const Key('openSourceLicensesItem'),
        svgIconName: 'checklist',
        title: l10n.serviceInfoOpenSourceLicenses,
        onTap: () {
          unawaited(
            Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) => OpenSourceLicensesScreen(
                  licenseEntriesLoader: licenseEntriesLoader,
                ),
              ),
            ),
          );
        },
      ),
    ];

    return Scaffold(
      key: const Key('serviceInfoScreen'),
      backgroundColor: EasySubwayPalette.of(context).surfaceScaffold,
      appBar: easySubwayPageAppBar(
        context,
        key: const Key('serviceInfoAppBar'),
        title: l10n.settingsServiceInfo,
        backButtonKey: const Key('serviceInfoBackButton'),
        dividerKey: const Key('serviceInfoHeaderDivider'),
      ),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.only(bottom: 32),
          children: [
            _ServiceInfoSection(
              key: const Key('serviceInfoSection-documents'),
              sectionTitle: l10n.serviceInfoSectionPolicies,
              children: rows,
            ),
            if (bundledDataPackStale)
              Padding(
                key: const Key('serviceInfoFreshnessNotice'),
                padding: const EdgeInsets.fromLTRB(20, 16, 20, 0),
                child: Text(
                  l10n.serviceInfoFreshnessNotice,
                  style: TextStyle(
                    color: EasySubwayPalette.of(context).secondaryText,
                    fontSize: EasySubwayTypography.label,
                    height: 1.35,
                  ),
                ),
              ),
            _AppVersionFooter(loader: appVersionLoader),
          ],
        ),
      ),
    );
  }

  Future<void> _openDocument(BuildContext context, String value) async {
    final uri = Uri.tryParse(value.trim());
    try {
      if (uri == null || uri.scheme != 'https' || uri.host.isEmpty) {
        throw const FormatException('invalid legal document URL');
      }
      final supported =
          await (supportsInAppBrowser?.call() ??
              supportsLaunchMode(LaunchMode.inAppBrowserView));
      if (!supported) {
        throw StateError('in-app browser unsupported');
      }
      final opened =
          await (launchInAppBrowser?.call(uri) ??
              launchUrl(uri, mode: LaunchMode.inAppBrowserView));
      if (!opened) {
        throw StateError('legal document launch failed');
      }
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '서비스 정보 법적 문서 열기 중 예외가 발생했습니다.',
      );
      if (!context.mounted) {
        return;
      }
      final messenger = ScaffoldMessenger.of(context);
      messenger
        ..hideCurrentSnackBar()
        ..showSnackBar(
          SnackBar(
            content: Text(l10nOf(context).serviceInfoDocumentOpenFailed),
          ),
        );
    }
  }
}

class _AppVersionFooter extends StatefulWidget {
  const _AppVersionFooter({this.loader});

  final AppVersionLoader? loader;

  @override
  State<_AppVersionFooter> createState() => _AppVersionFooterState();
}

class _AppVersionFooterState extends State<_AppVersionFooter> {
  late final Future<AppVersionInfo?> _versionFuture;

  @override
  void initState() {
    super.initState();
    _versionFuture = _load();
  }

  Future<AppVersionInfo?> _load() async {
    try {
      return await (widget.loader ?? loadAppVersionInfo)();
    } catch (_) {
      // 버전을 못 읽어도 서비스 정보의 약관·안내는 그대로 사용할 수 있어야 한다.
      return null;
    }
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<AppVersionInfo?>(
      future: _versionFuture,
      builder: (context, snapshot) {
        final label = snapshot.data?.displayLabelOf(context.l10n) ?? '';
        if (label.isEmpty) {
          return const SizedBox.shrink();
        }
        return Padding(
          key: const Key('serviceInfoAppVersion'),
          padding: const EdgeInsets.fromLTRB(20, 20, 20, 8),
          child: Text(
            label,
            style: TextStyle(
              color: EasySubwayPalette.of(context).mutedText,
              fontSize: EasySubwayTypography.label,
              fontWeight: EasySubwayFontWeight.regular,
              height: 1.35,
            ),
          ),
        );
      },
    );
  }
}

class _ServiceInfoSection extends StatelessWidget {
  const _ServiceInfoSection({
    required this.sectionTitle,
    required this.children,
    super.key,
  });

  // action tile의 `title:` 계약 추출과 구분한다(#2442).
  final String sectionTitle;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ColoredBox(
          key: Key('serviceInfoSectionHeader-$sectionTitle'),
          color: EasySubwayPalette.of(context).scaffoldSurface,
          child: SizedBox(
            width: double.infinity,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(20, 14, 20, 8),
              child: Semantics(
                header: true,
                child: Text(
                  sectionTitle,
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
          padding: const EdgeInsets.symmetric(horizontal: EasySubwaySpacing.lg),
          child: SubwayTileGroup(children: children),
        ),
      ],
    );
  }
}

class _ServiceInfoActionTile extends StatelessWidget {
  const _ServiceInfoActionTile({
    required this.svgIconName,
    required this.title,
    required this.onTap,
    super.key,
  });

  final String svgIconName;
  final String title;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      container: true,
      label: title,
      onTap: onTap,
      child: ExcludeSemantics(
        child: SubwayTile(
          leadingIconName: svgIconName,
          leadingColor: EasySubwayPalette.of(context).contentSecondary,
          title: title,
          onTap: onTap,
        ),
      ),
    );
  }
}
