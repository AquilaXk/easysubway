import 'dart:async';

import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../app/app_components.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../stations/domain/facility_status.dart';
import '../../favorites/favorite_facility.dart';
import '../../../mobile_error_reporter.dart';
import '../../../core/format/date_time_labels.dart';
import '../notification_settings.dart';
import '../../facility_report/domain/facility_report_repository.dart';
import '../../facility_report/domain/facility_report_result.dart';

typedef OpenFacilityReport = void Function(FacilityReportResult report);
typedef OpenNotificationFacility = void Function(FavoriteFacility facility);

class NotificationInboxScreen extends StatefulWidget {
  const NotificationInboxScreen({
    required this.favoriteFacilityRepository,
    required this.reportRepository,
    required this.notificationRepository,
    required this.notificationPermissionProvider,
    required this.onOpenReport,
    this.onOpenFacility,
    this.now = DateTime.now,
    super.key,
  });

  final FavoriteFacilityRepository? favoriteFacilityRepository;
  final FacilityReportRepository reportRepository;
  final NotificationSettingsRepository? notificationRepository;
  final NotificationPermissionProvider? notificationPermissionProvider;
  final OpenFacilityReport onOpenReport;
  final OpenNotificationFacility? onOpenFacility;
  final DateTime Function() now;

  @override
  State<NotificationInboxScreen> createState() =>
      _NotificationInboxScreenState();
}

class _NotificationInboxScreenState extends State<NotificationInboxScreen> {
  late final _InboxSlot _facilities;
  final _InboxSlot _reports = _InboxSlot();

  /// 조회 대상이 있는 구역. 즐겨찾기 시설 저장소가 없으면 시설 구역은 없다.
  List<_InboxSlot> get _activeSlots => [
    if (widget.favoriteFacilityRepository != null) _facilities,
    _reports,
  ];

  var _didStartLoading = false;

  @override
  void initState() {
    super.initState();
    _facilities = _InboxSlot(
      widget.favoriteFacilityRepository == null
          ? const _SectionLoaded([])
          : const _SectionLoading(),
    );
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_didStartLoading) {
      return;
    }
    _didStartLoading = true;
    unawaited(_loadFacilities());
    unawaited(_loadReports());
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final slots = _activeSlots;
    final states = [for (final slot in slots) slot.state];
    final items = [
      for (final state in states)
        if (state case _SectionLoaded(:final items)) ...items,
    ];
    final isEmptyState =
        states.every((state) => state is _SectionLoaded) && items.isEmpty;
    return Scaffold(
      backgroundColor: EasySubwayPalette.of(context).surface,
      appBar: easySubwayPageAppBar(
        context,
        key: const Key('notificationInboxAppBar'),
        title: l10n.inboxTitle,
        dividerKey: const Key('notificationInboxHeaderDivider'),
        actions: [
          if (widget.notificationRepository != null)
            IconButton(
              tooltip: l10n.settingsNotificationSettings,
              onPressed: _openSettings,
              icon: const AppSvgIcon(
                'assets/icons/notice_settings.svg',
                size: 24,
              ),
            ),
        ],
      ),
      body: SafeArea(
        child: RefreshIndicator(
          onRefresh: () => Future.wait([_loadFacilities(), _loadReports()]),
          child: ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: isEmptyState ? EdgeInsets.zero : mainListPagePadding,
            children: [
              if (states.any((state) => state is _SectionLoading))
                const LinearProgressIndicator(minHeight: 3),
              if (states.every((state) => state is _SectionFailed))
                HomeStateCard(
                  key: const Key('notificationInboxErrorState'),
                  svgIconName: 'alert-circle',
                  title: l10n.inboxLoadFailedTitle,
                  subtitle: l10n.inboxLoadFailedSubtitle,
                  actionLabel: l10n.commonRetry,
                  onAction: _retryAll,
                )
              else if (isEmptyState)
                const _NotificationInboxEmptyState()
              else ...[
                if (items.isNotEmpty) _NotificationInboxSummary(items: items),
                ..._sectionRows(
                  _facilities,
                  errorKey: const Key('notificationInboxFacilityErrorRow'),
                  errorTitle: l10n.inboxFacilityLoadFailed,
                  retryLabel: l10n.inboxRetryFacilities,
                  onRetry: _loadFacilities,
                ),
                ..._sectionRows(
                  _reports,
                  errorKey: const Key('notificationInboxReportErrorRow'),
                  errorTitle: l10n.inboxReportLoadFailed,
                  retryLabel: l10n.inboxRetryReports,
                  onRetry: _loadReports,
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  List<Widget> _sectionRows(
    _InboxSlot slot, {
    required Key errorKey,
    required String errorTitle,
    required String retryLabel,
    required Future<void> Function() onRetry,
  }) {
    return switch (slot.state) {
      _SectionLoading() => const [],
      _SectionLoaded(:final items) => [
        for (final item in items)
          _NotificationInboxRow(
            item: item,
            onOpenReport: widget.onOpenReport,
            onOpenFacility: widget.onOpenFacility,
          ),
      ],
      _SectionFailed() => [
        HomeStateCard(
          key: errorKey,
          svgIconName: 'alert-circle',
          title: errorTitle,
          subtitle: context.l10n.inboxLoadFailedSubtitle,
          actionLabel: context.l10n.commonRetry,
          actionSemanticsLabel: retryLabel,
          onAction: () => unawaited(onRetry()),
        ),
      ],
    };
  }

  /// 전체 오류 상태의 다시 시도. 모든 구역이 실패한 상태이므로 모두 다시 조회한다.
  void _retryAll() {
    unawaited(_loadFacilities());
    unawaited(_loadReports());
  }

  Future<void> _loadFacilities() {
    final repository = widget.favoriteFacilityRepository;
    if (repository == null) {
      return Future.value();
    }
    final l10n = context.l10n;
    return _loadSection(
      _facilities,
      errorContext: '알림함 즐겨찾기 시설 상태를 불러오는 중 예외가 발생했습니다.',
      fetch: () async => [
        for (final facility
            in (await repository.listFavoriteFacilities()).where(
              isFacilityAlert,
            ))
          _NotificationInboxItem.facility(facility, l10n),
      ],
    );
  }

  Future<void> _loadReports() {
    final l10n = context.l10n;
    return _loadSection(
      _reports,
      errorContext: '알림함 제보 상태를 불러오는 중 예외가 발생했습니다.',
      fetch: () async => [
        for (final report in await widget.reportRepository.listMyReports())
          _NotificationInboxItem.report(report, now: widget.now(), l10n: l10n),
      ],
    );
  }

  /// 구역 하나를 조회한다. 겹친 조회는 가장 최근 요청의 응답만 상태에 반영하고,
  /// 오래된 응답은 버려 새 실패나 새 성공을 덮어쓰지 않게 한다.
  Future<void> _loadSection(
    _InboxSlot slot, {
    required String errorContext,
    required Future<List<_NotificationInboxItem>> Function() fetch,
  }) async {
    final request = ++slot.latestRequest;
    _setSlot(slot, const _SectionLoading());
    try {
      final items = await fetch();
      if (request == slot.latestRequest) {
        _setSlot(slot, _SectionLoaded(items));
      }
    } catch (error, stackTrace) {
      reportMobileError(error, stackTrace, context: errorContext);
      if (request == slot.latestRequest) {
        _setSlot(slot, const _SectionFailed());
      }
    }
  }

  void _setSlot(_InboxSlot slot, _InboxSectionState state) {
    if (mounted) {
      setState(() => slot.state = state);
    }
  }

  void _openSettings() {
    final repository = widget.notificationRepository;
    if (repository == null) {
      return;
    }
    unawaited(
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => NotificationSettingsScreen(
            repository: repository,
            notificationPermissionProvider:
                widget.notificationPermissionProvider,
          ),
        ),
      ),
    );
  }
}

/// 알림함 조회 구역(시설·제보) 하나의 상태. 구역마다 따로 실패하고 다시 조회한다.
sealed class _InboxSectionState {
  const _InboxSectionState();
}

final class _SectionLoading extends _InboxSectionState {
  const _SectionLoading();
}

final class _SectionLoaded extends _InboxSectionState {
  const _SectionLoaded(this.items);

  final List<_NotificationInboxItem> items;
}

final class _SectionFailed extends _InboxSectionState {
  const _SectionFailed();
}

/// 구역 하나의 현재 상태와 가장 최근 조회 요청 번호.
class _InboxSlot {
  _InboxSlot([this.state = const _SectionLoading()]);

  _InboxSectionState state;
  int latestRequest = 0;
}

class _NotificationInboxEmptyState extends StatelessWidget {
  const _NotificationInboxEmptyState();

  @override
  Widget build(BuildContext context) {
    return EasySubwayEmptyState(
      contentKey: const Key('notificationInboxEmptyContent'),
      iconKey: const Key('notificationInboxEmptyIcon'),
      svgAssetPath: 'assets/icons/notice_bell_empty.svg',
      message: context.l10n.inboxEmpty,
    );
  }
}

class _NotificationInboxItem {
  const _NotificationInboxItem({
    required this.svgIconName,
    required this.title,
    required this.subtitle,
    required this.semanticLabel,
    required this.isFacility,
    this.report,
    this.facility,
    this.severity = FacilityStatusSeverity.normal,
    this.actionLabel = '',
  });

  factory _NotificationInboxItem.facility(
    FavoriteFacility facility,
    AppLocalizations l10n,
  ) {
    final displayName = facility.displayNameOf(l10n);
    final typeLabel = facility.typeLabelOf(l10n);
    final name = displayName.trim().isEmpty ? typeLabel : displayName;
    final stationLabel = facility.stationLabelOf(l10n);
    final statusLabel = facility.statusLabelOf(l10n);
    final severityLabel = facility.severityLabelOf(l10n);
    final updatedLabel = facility.updatedLabelOf(l10n);
    final dataSourceLabel = facility.dataSourceLabelOf(l10n);
    final actionLabel = facility.nextActionLabelOf(l10n);
    // 출처 라벨이 비어 있을 수 있어(무표시) 빈 값은 걸러 Semantics에 ", ," 유령
    // 세그먼트를 남기지 않는다(#2078).
    final semanticParts = <String>[
      '$stationLabel $name',
      '$typeLabel $statusLabel',
      severityLabel,
      updatedLabel,
      dataSourceLabel,
      actionLabel,
    ].where((part) => part.trim().isNotEmpty);
    final subtitle = [
      severityLabel,
      [typeLabel, statusLabel].where((part) => part.isNotEmpty).join(' '),
    ].where((part) => part.isNotEmpty).join(' · ');
    return _NotificationInboxItem(
      svgIconName: _facilitySvgIcon(facility.type),
      title: '$stationLabel $name',
      subtitle: subtitle,
      semanticLabel: semanticParts.join(', '),
      isFacility: true,
      facility: facility,
      severity: facility.statusPresentationOf(l10n).severity,
      actionLabel: actionLabel,
    );
  }

  factory _NotificationInboxItem.report(
    FacilityReportResult report, {
    required DateTime now,
    required AppLocalizations l10n,
  }) {
    final statusLabel = report.statusLabelOf(l10n);
    final receiptCode = report.displayReceiptCodeOf(l10n);
    final reportNumber = l10n.inboxReportNumber(receiptCode);
    return _NotificationInboxItem(
      svgIconName: _reportSvgIcon(report.status),
      title: statusLabel,
      subtitle: reportNumber,
      // 제보 번호가 아직 없는 제보끼리 구분되도록 접수 시각을 스크린리더 라벨에만 더한다.
      semanticLabel: [
        l10n.inboxReportLabel(statusLabel),
        reportNumber,
        ?_reportReceivedLabel(report.createdAt, now, l10n),
      ].join(', '),
      isFacility: false,
      report: report,
    );
  }

  final String svgIconName;
  final String title;
  final String subtitle;
  final String semanticLabel;
  final bool isFacility;
  final FacilityReportResult? report;
  final FavoriteFacility? facility;
  final FacilityStatusSeverity severity;
  final String actionLabel;
}

class _NotificationInboxSummary extends StatelessWidget {
  const _NotificationInboxSummary({required this.items});

  final List<_NotificationInboxItem> items;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final facilityCount = items.where((item) => item.isFacility).length;
    final reportCount = items.length - facilityCount;
    final parts = <String>[
      if (facilityCount > 0) l10n.inboxSummaryFacility(facilityCount),
      if (reportCount > 0) l10n.inboxSummaryReport(reportCount),
    ];
    if (parts.isEmpty) {
      return const SizedBox.shrink();
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 4, top: 4),
      child: Text(
        parts.join(', '),
        key: const Key('notificationInboxSummary'),
        style: TextStyle(
          color: colors.inkMuted,
          fontSize: EasySubwayTypography.label,
          fontWeight: EasySubwayFontWeight.regular,
        ),
      ),
    );
  }
}

class _NotificationInboxRow extends StatelessWidget {
  const _NotificationInboxRow({
    required this.item,
    required this.onOpenReport,
    required this.onOpenFacility,
  });

  final _NotificationInboxItem item;
  final OpenFacilityReport onOpenReport;
  final OpenNotificationFacility? onOpenFacility;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final kindLabel = item.isFacility
        ? context.l10n.inboxKindFacility
        : context.l10n.inboxKindReport;
    final report = item.report;
    final facility = item.facility;
    final VoidCallback? onTap;
    if (report != null) {
      onTap = () => onOpenReport(report);
    } else if (facility != null && onOpenFacility != null) {
      onTap = () => onOpenFacility!(facility);
    } else {
      onTap = null;
    }

    final accent = item.report == null
        ? _facilitySeverityAccent(item.severity, colors)
        : _reportStatusAccent(item.report!.statusTone, colors);
    final titleColor = item.report == null ? colors.ink : accent.iconColor;
    final row = Ink(
      padding: const EdgeInsets.symmetric(vertical: 14),
      decoration: BoxDecoration(
        color: accent.backgroundColor,
        border: Border(bottom: BorderSide(color: accent.borderColor)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.only(top: 1),
            child: AppSvgIcon.tabler(
              item.svgIconName,
              color: accent.iconColor,
              size: 22,
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Text(
                        item.title,
                        style: TextStyle(
                          color: titleColor,
                          fontSize: EasySubwayTypography.section,
                          fontWeight: EasySubwayFontWeight.emphasis,
                          height: 1.3,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      kindLabel,
                      style: TextStyle(
                        color: colors.inkSecondary,
                        fontSize: EasySubwayTypography.caption,
                        fontWeight: EasySubwayFontWeight.regular,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 3),
                Text(
                  item.subtitle,
                  style: TextStyle(
                    color: accent.iconColor,
                    fontSize: EasySubwayTypography.label,
                    fontWeight: EasySubwayFontWeight.regular,
                    height: 1.4,
                  ),
                ),
                if (item.actionLabel.isNotEmpty) ...[
                  const SizedBox(height: 6),
                  Text(
                    item.actionLabel,
                    style: TextStyle(
                      color: colors.ink,
                      fontSize: EasySubwayTypography.label,
                      fontWeight: EasySubwayFontWeight.regular,
                      height: 1.3,
                    ),
                  ),
                ],
              ],
            ),
          ),
          if (onTap != null) ...[
            const SizedBox(width: 4),
            Padding(
              padding: const EdgeInsets.only(top: 1),
              child: AppSvgIcon(
                'assets/icons/notice_chevron_right.svg',
                size: 28,
                color: colors.inkMuted,
              ),
            ),
          ],
        ],
      ),
    );
    if (onTap == null) {
      return Semantics(
        label: item.semanticLabel,
        child: ExcludeSemantics(child: row),
      );
    }
    return Semantics(
      button: true,
      label: item.semanticLabel,
      onTap: onTap,
      child: ExcludeSemantics(
        child: InkWell(onTap: onTap, child: row),
      ),
    );
  }
}

/// 접수 시각을 "10월 1일 09:00 접수"로 읽는다. 시각을 해석할 수 없으면 생략한다.
String? _reportReceivedLabel(
  String createdAt,
  DateTime now,
  AppLocalizations l10n,
) {
  final label = tryFormatServerDateTimeOf(l10n, createdAt, now: now);
  return label == null ? null : l10n.inboxReceivedAt(label);
}

class _FacilitySeverityAccent {
  const _FacilitySeverityAccent({
    required this.backgroundColor,
    required this.borderColor,
    required this.iconColor,
  });

  final Color backgroundColor;
  final Color borderColor;
  final Color iconColor;
}

_FacilitySeverityAccent _reportStatusAccent(
  FacilityReportStatusTone tone,
  EasySubwayPalette colors,
) {
  final iconColor = switch (tone) {
    FacilityReportStatusTone.info => colors.info,
    FacilityReportStatusTone.caution => colors.warn,
    FacilityReportStatusTone.positive => colors.good,
    FacilityReportStatusTone.negative => colors.danger,
    FacilityReportStatusTone.muted => colors.inkMuted,
  };
  return _FacilitySeverityAccent(
    backgroundColor: colors.surface,
    borderColor: colors.line,
    iconColor: iconColor,
  );
}

_FacilitySeverityAccent _facilitySeverityAccent(
  FacilityStatusSeverity severity,
  EasySubwayPalette colors,
) {
  final accents = <FacilityStatusSeverity, _FacilitySeverityAccent>{
    FacilityStatusSeverity.blocked: _FacilitySeverityAccent(
      backgroundColor: colors.statusDangerSurface,
      borderColor: colors.danger,
      iconColor: colors.danger,
    ),
    FacilityStatusSeverity.caution: _FacilitySeverityAccent(
      backgroundColor: colors.statusWarningSurface,
      borderColor: colors.warn,
      iconColor: colors.warn,
    ),
    FacilityStatusSeverity.needsInfo: _FacilitySeverityAccent(
      backgroundColor: colors.statusInfoSurface,
      borderColor: colors.info,
      iconColor: colors.info,
    ),
    FacilityStatusSeverity.normal: _FacilitySeverityAccent(
      backgroundColor: colors.surface,
      borderColor: colors.line,
      iconColor: colors.good,
    ),
  };
  return accents[severity]!;
}

String _facilitySvgIcon(String type) {
  return switch (type) {
    'ELEVATOR' => 'elevator',
    'ESCALATOR' => 'escalator',
    'WHEELCHAIR_LIFT' => 'accessible',
    'RAMP' => 'wheelchair',
    'ACCESSIBLE_TOILET' || 'TOILET' => 'toilet-paper',
    'NURSING_ROOM' => 'baby-carriage',
    'CUSTOMER_CENTER' || 'STATION_OFFICE' => 'headset',
    _ => 'info-circle',
  };
}

String _reportSvgIcon(String status) {
  return switch (status) {
    'SUBMITTED' || 'UNDER_REVIEW' => 'clock',
    'ACCEPTED' || 'RESOLVED' => 'circle-check',
    'REJECTED' || 'DUPLICATE' => 'circle-x',
    _ => 'alert-triangle',
  };
}
