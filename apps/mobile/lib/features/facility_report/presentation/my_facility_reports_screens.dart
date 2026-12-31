import 'dart:async';

import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../app/app_components.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../design_tokens.dart';
import '../domain/facility_report_repository.dart';
import '../domain/facility_report_result.dart';
import 'facility_report_result_labels.dart';

class MyFacilityReportListScreen extends StatefulWidget {
  const MyFacilityReportListScreen({
    required this.repository,
    this.now = DateTime.now,
    super.key,
  });

  final FacilityReportRepository repository;
  final DateTime Function() now;

  @override
  State<MyFacilityReportListScreen> createState() =>
      _MyFacilityReportListScreenState();
}

class _MyFacilityReportListScreenState
    extends State<MyFacilityReportListScreen> {
  late Future<List<FacilityReportResult>> _reportsFuture;

  @override
  void initState() {
    super.initState();
    _reportsFuture = widget.repository.listMyReports();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Scaffold(
      key: const Key('myReportsScreen'),
      backgroundColor: EasySubwayPalette.of(context).surface,
      appBar: easySubwayPageAppBar(
        context,
        key: const Key('myReportsAppBar'),
        title: l10n.settingsMyReports,
        backButtonKey: const Key('myReportsBackButton'),
        dividerKey: const Key('myReportsHeaderDivider'),
      ),
      body: SafeArea(
        child: FutureBuilder<List<FacilityReportResult>>(
          future: _reportsFuture,
          builder: (context, snapshot) {
            if (snapshot.connectionState != ConnectionState.done) {
              return const _MyReportLoading();
            }
            if (snapshot.hasError) {
              return _MyReportError(onRetry: _retry);
            }

            final reports = snapshot.data ?? const <FacilityReportResult>[];
            if (reports.isEmpty) {
              return const _MyReportEmpty();
            }

            return ListView(
              padding: const EdgeInsets.only(bottom: 32),
              children: [
                ColoredBox(
                  key: const Key('myReportsSectionHeader'),
                  color: EasySubwayPalette.of(context).scaffoldSurface,
                  child: SizedBox(
                    width: double.infinity,
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(20, 12, 20, 10),
                      child: Semantics(
                        header: true,
                        child: Text(
                          l10n.myReportsSectionHeader,
                          style: Theme.of(context).textTheme.bodyMedium
                              ?.copyWith(
                                color: EasySubwayPalette.of(
                                  context,
                                ).secondaryText,
                                fontWeight: EasySubwayFontWeight.emphasis,
                                height: 1.25,
                              ),
                        ),
                      ),
                    ),
                  ),
                ),
                for (var index = 0; index < reports.length; index++) ...[
                  _MyReportListItem(report: reports[index], now: widget.now),
                  if (index < reports.length - 1)
                    Divider(
                      height: 1,
                      thickness: 1,
                      indent: 20,
                      endIndent: 20,
                      color: EasySubwayPalette.of(context).line,
                    ),
                ],
              ],
            );
          },
        ),
      ),
    );
  }

  void _retry() {
    setState(() {
      _reportsFuture = widget.repository.listMyReports();
    });
  }
}

class _MyReportLoading extends StatelessWidget {
  const _MyReportLoading();

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: context.l10n.myReportsLoading,
      liveRegion: true,
      child: const Center(child: CircularProgressIndicator()),
    );
  }
}

class _MyReportEmpty extends StatelessWidget {
  const _MyReportEmpty();

  // 역 검색 최근 검색 빈 상태와 동일 토큰(아이콘 56·글자 16·disclosure·정렬 -0.55).
  static const _iconSize = 56.0;

  @override
  Widget build(BuildContext context) {
    final emptyTone = EasySubwayPalette.of(context).inkMuted;
    return Align(
      alignment: const Alignment(0, -0.55),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            AppSvgIcon.tabler('receipt', size: _iconSize, color: emptyTone),
            const SizedBox(height: EasySubwaySpacing.md),
            Text(
              context.l10n.myReportsEmpty,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                color: emptyTone,
                height: 1.35,
                fontSize: EasySubwayTypography.bodySmall,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _MyReportError extends StatelessWidget {
  const _MyReportError({required this.onRetry});

  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              context.l10n.facilityReportListFailure,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.titleLarge?.copyWith(
                color: EasySubwayPalette.of(context).text,
                fontWeight: EasySubwayFontWeight.emphasis,
                height: 1.3,
              ),
            ),
            const SizedBox(height: 16),
            OutlinedButton.icon(
              key: const Key('myReportsRetryButton'),
              onPressed: onRetry,
              icon: const AppSvgIcon.tabler('refresh', size: 18),
              label: Text(context.l10n.commonRetry),
            ),
          ],
        ),
      ),
    );
  }
}

class _MyReportListItem extends StatelessWidget {
  const _MyReportListItem({required this.report, required this.now});

  final FacilityReportResult report;
  final DateTime Function() now;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final textTheme = Theme.of(context).textTheme;
    final reportTypeLabel = report.reportTypeLabelOf(l10n);
    final statusLabel = report.statusLabelOf(l10n);
    final description = report.description.isEmpty
        ? reportTypeLabel
        : report.description;
    final createdAtLabel = report.createdAtLabelOf(l10n, now: now());
    final receivedAt = createdAtLabel == null
        ? null
        : l10n.inboxReceivedAt(createdAtLabel);
    final metaStyle = textTheme.bodyMedium?.copyWith(
      color: EasySubwayPalette.of(context).mutedText,
      height: 1.3,
    );
    void openReportDetail() {
      unawaited(
        Navigator.of(context).push(
          MaterialPageRoute<void>(
            builder: (_) =>
                MyFacilityReportDetailScreen(report: report, now: now),
          ),
        ),
      );
    }

    return Semantics(
      label: [
        l10n.settingsMyReports,
        reportTypeLabel,
        l10n.inboxReportNumber(report.displayReceiptCodeOf(l10n)),
        statusLabel,
        description,
        ?receivedAt,
      ].join(', '),
      button: true,
      container: true,
      onTap: openReportDetail,
      child: ExcludeSemantics(
        child: ListTile(
          key: Key('myReport-${report.id}'),
          onTap: openReportDetail,
          minVerticalPadding: 12,
          contentPadding: const EdgeInsets.symmetric(horizontal: 20),
          tileColor: EasySubwayPalette.of(context).surface,
          title: Text(
            reportTypeLabel,
            style: textTheme.bodyLarge?.copyWith(
              color: EasySubwayPalette.of(context).text,
              height: 1.25,
            ),
          ),
          subtitle: Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  description,
                  style: textTheme.bodyMedium?.copyWith(
                    color: EasySubwayPalette.of(context).text,
                    height: 1.3,
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  l10n.inboxReportNumber(report.displayReceiptCodeOf(l10n)),
                  style: metaStyle,
                ),
                if (receivedAt != null) Text(receivedAt, style: metaStyle),
              ],
            ),
          ),
          trailing: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              _MyReportStatusLabel(status: report.status, label: statusLabel),
              const SizedBox(width: 4),
              AppSvgIcon.tabler(
                'chevron-right',
                size: 18,
                color: EasySubwayPalette.of(context).disclosure,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class MyFacilityReportDetailScreen extends StatelessWidget {
  const MyFacilityReportDetailScreen({
    required this.report,
    this.now = DateTime.now,
    super.key,
  });

  final FacilityReportResult report;
  final DateTime Function() now;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final reportTypeLabel = report.reportTypeLabelOf(l10n);
    final statusLabel = report.statusLabelOf(l10n);
    final receiptCode = report.displayReceiptCodeOf(l10n);
    final description = report.description.isEmpty
        ? reportTypeLabel
        : report.description;
    final createdAtLabel = report.createdAtLabelOf(l10n, now: now());
    final textTheme = Theme.of(context).textTheme;

    return Scaffold(
      key: const Key('myReportDetailScreen'),
      backgroundColor: EasySubwayPalette.of(context).surface,
      appBar: easySubwayPageAppBar(
        context,
        key: const Key('myReportDetailAppBar'),
        title: l10n.myReportsDetailTitle,
        backButtonKey: const Key('myReportDetailBackButton'),
        dividerKey: const Key('myReportDetailHeaderDivider'),
      ),
      body: SafeArea(
        child: Semantics(
          label: l10n.myReportsDetailSemantics(
            reportTypeLabel,
            statusLabel,
            receiptCode,
          ),
          child: ListView(
            padding: const EdgeInsets.only(bottom: 32),
            children: [
              ColoredBox(
                color: EasySubwayPalette.of(context).scaffoldSurface,
                child: SizedBox(
                  width: double.infinity,
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(20, 12, 20, 10),
                    child: Semantics(
                      header: true,
                      child: Text(
                        l10n.myReportsStatusSection,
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
                  padding: const EdgeInsets.fromLTRB(20, 16, 20, 16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        reportTypeLabel,
                        style: textTheme.bodyLarge?.copyWith(
                          color: EasySubwayPalette.of(context).text,
                          fontWeight: EasySubwayFontWeight.emphasis,
                          height: 1.25,
                        ),
                      ),
                      const SizedBox(height: 10),
                      _MyReportDetailStatus(
                        status: report.status,
                        label: statusLabel,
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
                        l10n.myReportsInfoSection,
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
              _MyReportDetailRow(
                label: l10n.facilityReportReceiptNumber,
                value: receiptCode,
              ),
              Divider(
                height: 1,
                thickness: 1,
                indent: 20,
                endIndent: 20,
                color: EasySubwayPalette.of(context).line,
              ),
              if (createdAtLabel != null)
                _MyReportDetailRow(
                  label: l10n.myReportsReceivedAt,
                  value: createdAtLabel,
                ),
              Divider(
                height: 1,
                thickness: 1,
                indent: 20,
                endIndent: 20,
                color: EasySubwayPalette.of(context).line,
              ),
              _MyReportDetailRow(
                label: l10n.myReportsDetailsLabel,
                value: description,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _MyReportDetailStatus extends StatelessWidget {
  const _MyReportDetailStatus({required this.status, required this.label});

  final String status;
  final String label;

  @override
  Widget build(BuildContext context) {
    final color = facilityReportStatusColor(
      status,
      EasySubwayPalette.of(context),
    );
    return Align(
      alignment: Alignment.centerLeft,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 10,
            height: 10,
            decoration: BoxDecoration(color: color, shape: BoxShape.circle),
          ),
          const SizedBox(width: 8),
          Text(
            label,
            style: Theme.of(context).textTheme.titleMedium?.copyWith(
              fontWeight: EasySubwayFontWeight.emphasis,
              color: color,
              height: 1.2,
            ),
          ),
        ],
      ),
    );
  }
}

class _MyReportDetailRow extends StatelessWidget {
  const _MyReportDetailRow({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    return ColoredBox(
      color: EasySubwayPalette.of(context).surface,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              label,
              style: textTheme.bodyMedium?.copyWith(
                color: EasySubwayPalette.of(context).mutedText,
                height: 1.25,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              value,
              style: textTheme.bodyLarge?.copyWith(
                color: EasySubwayPalette.of(context).text,
                height: 1.35,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _MyReportStatusLabel extends StatelessWidget {
  const _MyReportStatusLabel({required this.status, required this.label});

  final String status;
  final String label;

  @override
  Widget build(BuildContext context) {
    final color = facilityReportStatusColor(
      status,
      EasySubwayPalette.of(context),
    );
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 8,
          height: 8,
          decoration: BoxDecoration(color: color, shape: BoxShape.circle),
        ),
        const SizedBox(width: 6),
        Text(
          label,
          style: Theme.of(context).textTheme.labelLarge?.copyWith(
            fontWeight: EasySubwayFontWeight.emphasis,
            color: color,
            height: 1.2,
          ),
        ),
      ],
    );
  }
}
