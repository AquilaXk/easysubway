import 'dart:async';

import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../app/app_components.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../stations/domain/facility_status.dart';
import '../../favorites/favorite_facility.dart';
import '../../../mobile_error_reporter.dart';
import '../../../core/format/date_time_labels.dart';
import '../notification_settings.dart';
import '../../facility_report/domain/facility_report_repository.dart';
import '../../facility_report/domain/facility_report_result.dart';
import '../../facility_report/presentation/facility_report_result_labels.dart';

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

  @override
  void initState() {
    super.initState();
    _facilities = _InboxSlot(
      widget.favoriteFacilityRepository == null
          ? const _SectionLoaded([])
          : const _SectionLoading(),
    );
    unawaited(_loadFacilities());
    unawaited(_loadReports());
  }

  @override
  Widget build(BuildContext context) {
    final slots = _activeSlots;
    final states = [for (final slot in slots) slot.state];
    final items = [
      for (final state in states)
        if (state case _SectionLoaded(:final items)) ...items,
    ];
    return Scaffold(
      appBar: easySubwayPageAppBar(
        context,
        key: const Key('notificationInboxAppBar'),
        title: '알림',
        dividerKey: const Key('notificationInboxHeaderDivider'),
        actions: [
          if (widget.notificationRepository != null)
            IconButton(
              tooltip: '알림 설정',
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
            padding: mainListPagePadding,
            children: [
              if (states.any((state) => state is _SectionLoading))
                const LinearProgressIndicator(minHeight: 3),
              if (states.every((state) => state is _SectionFailed))
                HomeStateCard(
                  key: const Key('notificationInboxErrorState'),
                  svgIconName: 'alert-circle',
                  title: '알림을 불러오지 못했어요',
                  subtitle: '잠시 후 다시 시도해 주세요.',
                  actionLabel: '다시 시도',
                  onAction: _retryAll,
                )
              else if (states.every((state) => state is _SectionLoaded) &&
                  items.isEmpty)
                const _NotificationInboxEmptyState()
              else ...[
                if (items.isNotEmpty) _NotificationInboxSummary(items: items),
                ..._sectionRows(
                  _facilities,
                  errorKey: const Key('notificationInboxFacilityErrorRow'),
                  errorTitle: '시설을 불러오지 못했어요',
                  retryLabel: '시설 다시 시도',
                  onRetry: _loadFacilities,
                ),
                ..._sectionRows(
                  _reports,
                  errorKey: const Key('notificationInboxReportErrorRow'),
                  errorTitle: '제보를 불러오지 못했어요',
                  retryLabel: '제보 다시 시도',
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
          subtitle: '잠시 후 다시 시도해 주세요.',
          actionLabel: '다시 시도',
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
    return _loadSection(
      _facilities,
      errorContext: '알림함 즐겨찾기 시설 상태를 불러오는 중 예외가 발생했습니다.',
      fetch: () async => [
        for (final facility
            in (await repository.listFavoriteFacilities()).where(
              isFacilityAlert,
            ))
          _NotificationInboxItem.facility(facility),
      ],
    );
  }

  Future<void> _loadReports() {
    return _loadSection(
      _reports,
      errorContext: '알림함 제보 상태를 불러오는 중 예외가 발생했습니다.',
      fetch: () async => [
        for (final report in await widget.reportRepository.listMyReports())
          _NotificationInboxItem.report(report, now: widget.now()),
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
    return const Padding(
      padding: EdgeInsets.only(top: 80),
      child: Column(
        children: [
          AppSvgIcon(
            'assets/icons/notice_bell.svg',
            size: 44,
            color: EasySubwayAccessibleColors.mutedText,
          ),
          SizedBox(height: 12),
          Text(
            '새 알림이 없습니다',
            textAlign: TextAlign.center,
            style: TextStyle(
              color: EasySubwayAccessibleColors.text,
              fontSize: 16,
              fontWeight: EasySubwayFontWeight.emphasis,
            ),
          ),
          SizedBox(height: 6),
          Text(
            '즐겨찾기 시설과 제보 상태가 바뀌면 알림이 여기에 표시됩니다.',
            textAlign: TextAlign.center,
            style: TextStyle(
              color: EasySubwayAccessibleColors.mutedText,
              fontSize: 13,
              fontWeight: EasySubwayFontWeight.regular,
              height: 1.4,
            ),
          ),
        ],
      ),
    );
  }
}

class _NotificationInboxItem {
  const _NotificationInboxItem({
    required this.svgIconName,
    required this.title,
    required this.subtitle,
    required this.semanticLabel,
    required this.kind,
    this.report,
    this.facility,
    this.severity = FacilityStatusSeverity.normal,
    this.actionLabel = '',
  });

  factory _NotificationInboxItem.facility(FavoriteFacility facility) {
    final name = facility.displayName.trim().isEmpty
        ? facility.typeLabel
        : facility.displayName;
    // 출처 라벨이 비어 있을 수 있어(무표시) 빈 값은 걸러 Semantics에 ", ," 유령
    // 세그먼트를 남기지 않는다(#2078).
    final semanticParts = <String>[
      '${facility.stationLabel} $name',
      '${facility.typeLabel} ${facility.statusLabel}',
      facility.severityLabel,
      facility.updatedLabel,
      facility.dataSourceLabel,
      facility.nextActionLabel,
    ].where((part) => part.trim().isNotEmpty);
    return _NotificationInboxItem(
      svgIconName: _facilitySvgIcon(facility.type),
      title: '${facility.stationLabel} $name',
      subtitle:
          '${facility.severityLabel} · ${facility.typeLabel} ${facility.statusLabel}',
      semanticLabel: semanticParts.join(', '),
      kind: '시설',
      facility: facility,
      severity: facility.statusPresentation.severity,
      actionLabel: facility.nextActionLabel,
    );
  }

  factory _NotificationInboxItem.report(
    FacilityReportResult report, {
    required DateTime now,
  }) {
    final statusLabel = report.statusLabel;
    final receiptCode = report.displayReceiptCode;
    return _NotificationInboxItem(
      svgIconName: _reportSvgIcon(report.status),
      title: statusLabel,
      subtitle: '제보 번호 $receiptCode',
      // 제보 번호가 아직 없는 제보끼리 구분되도록 접수 시각을 스크린리더 라벨에만 더한다.
      semanticLabel: [
        '제보 $statusLabel',
        '제보 번호 $receiptCode',
        ?_reportReceivedLabel(report.createdAt, now),
      ].join(', '),
      kind: '제보',
      report: report,
    );
  }

  final String svgIconName;
  final String title;
  final String subtitle;
  final String semanticLabel;
  final String kind;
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
    final facilityCount = items.where((item) => item.kind == '시설').length;
    final reportCount = items.length - facilityCount;
    final parts = <String>[
      if (facilityCount > 0) '시설 알림 $facilityCount건',
      if (reportCount > 0) '제보 알림 $reportCount건',
    ];
    if (parts.isEmpty) {
      return const SizedBox.shrink();
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 4, top: 4),
      child: Text(
        parts.join(', '),
        key: const Key('notificationInboxSummary'),
        style: const TextStyle(
          color: EasySubwayAccessibleColors.mutedText,
          fontSize: 13,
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
        ? _facilitySeverityAccent(item.severity)
        : _reportStatusAccent(item.report!.status);
    final titleColor = item.report == null
        ? EasySubwayAccessibleColors.text
        : accent.iconColor;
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
                          fontSize: 16,
                          fontWeight: EasySubwayFontWeight.regular,
                          height: 1.3,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      item.kind,
                      style: const TextStyle(
                        color: EasySubwayAccessibleColors.contentSecondary,
                        fontSize: 12,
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
                    fontSize: 13,
                    fontWeight: EasySubwayFontWeight.regular,
                    height: 1.4,
                  ),
                ),
                if (item.actionLabel.isNotEmpty) ...[
                  const SizedBox(height: 6),
                  Text(
                    item.actionLabel,
                    style: const TextStyle(
                      color: EasySubwayAccessibleColors.text,
                      fontSize: 13,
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
            const Padding(
              padding: EdgeInsets.only(top: 1),
              child: AppSvgIcon(
                'assets/icons/notice_chevron_right.svg',
                size: 28,
                color: EasySubwayAccessibleColors.disclosure,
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
String? _reportReceivedLabel(String createdAt, DateTime now) {
  final label = tryFormatServerDateTime(createdAt, now: now);
  return label == null ? null : '$label 접수';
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

_FacilitySeverityAccent _reportStatusAccent(String status) {
  return _FacilitySeverityAccent(
    backgroundColor: EasySubwayAccessibleColors.surfaceDefault,
    borderColor: EasySubwayAccessibleColors.line,
    iconColor: facilityReportStatusColor(status),
  );
}

_FacilitySeverityAccent _facilitySeverityAccent(
  FacilityStatusSeverity severity,
) {
  return switch (severity) {
    FacilityStatusSeverity.blocked => const _FacilitySeverityAccent(
      backgroundColor: EasySubwayAccessibleColors.redSoft,
      borderColor: EasySubwayAccessibleColors.red,
      iconColor: EasySubwayAccessibleColors.red,
    ),
    FacilityStatusSeverity.caution => const _FacilitySeverityAccent(
      backgroundColor: EasySubwayAccessibleColors.amberSoft,
      borderColor: EasySubwayAccessibleColors.amberBorder,
      iconColor: EasySubwayAccessibleColors.amber,
    ),
    FacilityStatusSeverity.needsInfo => const _FacilitySeverityAccent(
      backgroundColor: EasySubwayAccessibleColors.statusInfoSurface,
      borderColor: EasySubwayAccessibleColors.statusInfoContent,
      iconColor: EasySubwayAccessibleColors.statusInfoContent,
    ),
    FacilityStatusSeverity.normal => const _FacilitySeverityAccent(
      backgroundColor: EasySubwayAccessibleColors.surfaceDefault,
      borderColor: EasySubwayAccessibleColors.line,
      iconColor: EasySubwayAccessibleColors.mintDark,
    ),
  };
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
