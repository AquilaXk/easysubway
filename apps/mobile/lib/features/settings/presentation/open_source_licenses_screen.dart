import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../app/app_components.dart';
import '../../../core/l10n/l10n.dart';

typedef LicenseEntriesLoader = Future<List<LicenseEntry>> Function();

class OpenSourceLicensesScreen extends StatefulWidget {
  const OpenSourceLicensesScreen({this.licenseEntriesLoader, super.key});

  final LicenseEntriesLoader? licenseEntriesLoader;

  @override
  State<OpenSourceLicensesScreen> createState() =>
      _OpenSourceLicensesScreenState();
}

class _OpenSourceLicensesScreenState extends State<OpenSourceLicensesScreen> {
  late Future<List<_PackageLicenses>> _packages;
  var _packagesLoaded = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_packagesLoaded) {
      return;
    }
    _packagesLoaded = true;
    _packages = _loadPackages(context.l10n);
  }

  Future<List<_PackageLicenses>> _loadPackages(AppLocalizations l10n) async {
    final entries =
        await (widget.licenseEntriesLoader?.call() ??
            LicenseRegistry.licenses.toList());
    final grouped = <String, List<LicenseEntry>>{};
    for (final entry in entries) {
      final packageNames = entry.packages.isEmpty
          ? <String>[l10n.openSourceLicensesOther]
          : entry.packages;
      for (final packageName in packageNames) {
        grouped.putIfAbsent(packageName, () => []).add(entry);
      }
    }
    final packages =
        grouped.entries
            .map((entry) => _PackageLicenses(entry.key, entry.value))
            .toList()
          ..sort(
            (a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase()),
          );
    return packages;
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Scaffold(
      key: const Key('openSourceLicensesScreen'),
      appBar: easySubwayPageAppBar(
        context,
        key: const Key('openSourceLicensesAppBar'),
        title: l10n.serviceInfoOpenSourceLicenses,
        backButtonKey: const Key('openSourceLicensesBackButton'),
      ),
      body: SafeArea(
        child: FutureBuilder<List<_PackageLicenses>>(
          future: _packages,
          builder: (context, snapshot) {
            final packages = snapshot.data;
            return CustomScrollView(
              slivers: [
                const SliverToBoxAdapter(child: _NoticeHeader()),
                if (snapshot.connectionState != ConnectionState.done)
                  const SliverFillRemaining(
                    hasScrollBody: false,
                    child: Center(child: CircularProgressIndicator()),
                  )
                else if (snapshot.hasError)
                  SliverFillRemaining(
                    hasScrollBody: false,
                    child: Center(
                      child: Padding(
                        padding: const EdgeInsets.all(24),
                        child: Text(l10n.openSourceLicensesLoadFailed),
                      ),
                    ),
                  )
                else if (packages == null || packages.isEmpty)
                  SliverFillRemaining(
                    hasScrollBody: false,
                    child: Center(child: Text(l10n.openSourceLicensesEmpty)),
                  )
                else
                  SliverList.builder(
                    itemCount: packages.length,
                    itemBuilder: (context, index) =>
                        _PackageLicenseTile(package: packages[index]),
                  ),
              ],
            );
          },
        ),
      ),
    );
  }
}

class _NoticeHeader extends StatelessWidget {
  const _NoticeHeader();

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          color: colors.accent,
          padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 18),
          child: Text(
            l10n.openSourceLicensesNoticeTitle,
            style: TextStyle(
              color: colors.onPrimary,
              fontSize: EasySubwayTypography.title,
              fontWeight: EasySubwayFontWeight.emphasis,
            ),
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 20, 20, 18),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                l10n.openSourceLicensesCopyright,
                style: TextStyle(
                  color: EasySubwayPalette.of(context).text,
                  fontWeight: EasySubwayFontWeight.regular,
                ),
              ),
              const SizedBox(height: 12),
              Text(
                l10n.openSourceLicensesNoticeBody,
                style: TextStyle(
                  color: EasySubwayPalette.of(context).secondaryText,
                  height: 1.5,
                ),
              ),
            ],
          ),
        ),
        Divider(height: 1, color: EasySubwayPalette.of(context).line),
      ],
    );
  }
}

class _PackageLicenses {
  const _PackageLicenses(this.name, this.entries);

  final String name;
  final List<LicenseEntry> entries;
}

class _PackageLicenseTile extends StatefulWidget {
  const _PackageLicenseTile({required this.package});

  final _PackageLicenses package;

  @override
  State<_PackageLicenseTile> createState() => _PackageLicenseTileState();
}

class _PackageLicenseTileState extends State<_PackageLicenseTile> {
  var _expanded = false;

  @override
  Widget build(BuildContext context) {
    return ExpansionTile(
      key: Key('openSourcePackage-${widget.package.name}'),
      tilePadding: const EdgeInsets.symmetric(horizontal: 20, vertical: 4),
      childrenPadding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
      title: Text(
        widget.package.name,
        style: TextStyle(
          color: EasySubwayPalette.of(context).text,
          fontWeight: EasySubwayFontWeight.regular,
        ),
      ),
      onExpansionChanged: (expanded) => setState(() => _expanded = expanded),
      children: _expanded
          ? [
              for (
                var index = 0;
                index < widget.package.entries.length;
                index += 1
              ) ...[
                if (index > 0) const Divider(height: 32),
                Align(
                  alignment: Alignment.centerLeft,
                  child: Text(
                    widget.package.entries[index].paragraphs
                        .map((paragraph) => paragraph.text)
                        .join('\n\n'),
                    style: TextStyle(
                      color: EasySubwayPalette.of(context).secondaryText,
                      fontSize: EasySubwayTypography.bodySmall,
                      height: 1.5,
                    ),
                  ),
                ),
              ],
            ]
          : const [],
    );
  }
}
