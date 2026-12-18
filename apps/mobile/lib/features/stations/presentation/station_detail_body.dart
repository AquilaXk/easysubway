import 'dart:async';

import 'package:clock/clock.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../accessible_design.dart';
import '../../../adaptive_layout.dart';
import '../../../core/external/kakao_map_launcher.dart';
import '../../../core/format/date_time_labels.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/line_mark.dart';
import '../../../core/ui/name_with_marks.dart';
import '../../../design_tokens.dart';
import '../../../mobile_error_reporter.dart';
import '../../facility_report/domain/facility_report_target.dart';
import '../../network_map/presentation/nearby_station_line_bar.dart';
import '../../realtime/realtime_repository.dart';
import '../../route_draft/domain/route_draft.dart';
import '../application/station_detail_controller.dart';
import '../data/server_station_timetable_repository.dart';
import '../domain/facility_status.dart';
import '../domain/station_direction_context.dart';
import '../domain/station_line.dart';
import '../domain/station_models.dart';
import '../domain/station_repositories.dart';
import 'station_detail_route_actions.dart';
import 'station_exit_section.dart';
import 'station_facility_card.dart';
import 'station_facility_detail_screen.dart';
import 'station_layout_summary.dart';
import 'station_line_badges.dart';
import 'station_realtime_summary.dart';
import 'station_timetable_screen.dart';

part 'station_detail_chrome_and_layout.dart';
part 'station_detail_contact_and_bottom_bar.dart';
part 'station_detail_facility_info.dart';

const _stationInfoInsideGateKeywords = [
  '개찰구 안',
  '개찰구 내',
  '운임구역 내',
  '운임구역 안',
  '게이트 안',
];
const _stationInfoOutsideGateKeywords = [
  '개찰구 밖',
  '개찰구 외',
  '운임구역 외',
  '운임구역 밖',
  '게이트 밖',
];

const _stationDetailPagePadding = EdgeInsets.fromLTRB(20, 12, 20, 24);
const _stationDetailLargePagePadding = EdgeInsets.fromLTRB(24, 16, 24, 32);

String? _trimmedText(String? value) {
  final trimmed = value?.trim();
  return trimmed == null || trimmed.isEmpty ? null : trimmed;
}

/// 이전·다음 역 맥락(노선도 확장·시트 상단 chrome용).
class StationDetailNeighbor {
  const StationDetailNeighbor({required this.stationId, required this.nameKo});

  final String stationId;
  final String nameKo;

  String get displayName => nameKo.endsWith('역') ? nameKo : '$nameKo역';
}

/// 전국 전역에 공통 적용되는 상용 지하철 서비스와 같은 역 상세 화면 본문.
///
/// 특정 역에 하드코딩되지 않고 [StationDetail], [StationFacilityInfo], [StationExitInfo]
/// 도메인 데이터에 기반하여 방향 문맥, 상단 액션 줄([출발], [도착], [전체 시간표],
/// [첫차·막차]), 실시간 도착·시간표, 역정보(시설정보·편의시설·교통약자 시설),
/// 출구정보, 역무실 전화·안내·그 밖의 시설·역 안 이동을 표준 규격으로 렌더링한다.
class StationDetailBody extends StatelessWidget {
  const StationDetailBody({
    required this.state,
    required this.onRetryRealtime,
    required this.onOpenFacilityReport,
    this.favoriteController,
    this.bottomAdBuilder,
    this.routeDraftController,
    this.mapLauncher = const UrlLauncherKakaoMapLauncher(),
    this.timetableRepository,
    this.mapPreviewBuilder,
    this.showContextChrome = false,
    this.showRealtimeSection = true,
    this.onClose,
    this.previousStation,
    this.nextStation,
    this.onSelectNeighbor,
    this.lineForChrome,
    super.key,
  });

  final StationDetailState state;
  final StationExitMapPreviewBuilder? mapPreviewBuilder;
  final VoidCallback onRetryRealtime;
  final Future<void> Function(FacilityReportTarget target) onOpenFacilityReport;
  final StationFavoriteToggleController? favoriteController;
  final WidgetBuilder? bottomAdBuilder;
  final RouteDraftPort? routeDraftController;
  final KakaoMapLauncher mapLauncher;
  final StationTimetableRepository? timetableRepository;
  final bool showContextChrome;
  final bool showRealtimeSection;
  final VoidCallback? onClose;
  final StationDetailNeighbor? previousStation;
  final StationDetailNeighbor? nextStation;
  final ValueChanged<StationDetailNeighbor>? onSelectNeighbor;
  final StationSearchLine? lineForChrome;

  @override
  Widget build(BuildContext context) {
    return switch (state.status) {
      StationDetailStatus.loading => Semantics(
        label: '역 안내 불러오는 중',
        liveRegion: true,
        child: const Center(child: CircularProgressIndicator()),
      ),
      StationDetailStatus.failure => Padding(
        padding: const EdgeInsets.all(20),
        child: _StationDetailMessage(message: state.message, liveRegion: true),
      ),
      StationDetailStatus.success => _StationDetailContent(
        detail: state.detail!,
        exits: state.exits,
        facilities: state.prioritizedFacilities,
        layoutSummaryItems: state.layoutSummaryItems,
        layoutSummarySemanticLabel: state.layoutSummarySemanticLabel,
        realtimeSnapshot: state.realtimeSnapshot,
        realtimeDirectionContexts: state.realtimeDirectionContexts,
        onRetryRealtime: onRetryRealtime,
        onOpenFacilityReport: onOpenFacilityReport,
        favoriteController: favoriteController,
        bottomAdBuilder: bottomAdBuilder,
        routeDraftController: routeDraftController,
        mapLauncher: mapLauncher,
        timetableRepository: timetableRepository,
        mapPreviewBuilder: mapPreviewBuilder,
        showContextChrome: showContextChrome,
        showRealtimeSection: showRealtimeSection,
        onClose: onClose,
        previousStation: previousStation,
        nextStation: nextStation,
        onSelectNeighbor: onSelectNeighbor,
        lineForChrome: lineForChrome,
      ),
    };
  }
}

class _StationDetailMessage extends StatelessWidget {
  const _StationDetailMessage({required this.message, this.liveRegion = false});

  final String message;
  final bool liveRegion;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      container: true,
      liveRegion: liveRegion,
      child: Text(
        message,
        style: Theme.of(context).textTheme.bodyLarge?.copyWith(
          color: EasySubwayAccessibleColors.secondaryText,
          height: 1.35,
        ),
      ),
    );
  }
}

class _StationDetailContent extends StatelessWidget {
  const _StationDetailContent({
    required this.detail,
    required this.exits,
    required this.facilities,
    required this.layoutSummaryItems,
    required this.layoutSummarySemanticLabel,
    required this.realtimeSnapshot,
    required this.realtimeDirectionContexts,
    required this.onRetryRealtime,
    required this.onOpenFacilityReport,
    required this.favoriteController,
    required this.bottomAdBuilder,
    required this.routeDraftController,
    required this.mapLauncher,
    required this.timetableRepository,
    this.mapPreviewBuilder,
    required this.showContextChrome,
    required this.showRealtimeSection,
    required this.onClose,
    required this.previousStation,
    required this.nextStation,
    required this.onSelectNeighbor,
    required this.lineForChrome,
  });

  final StationDetail detail;
  final List<StationExitInfo> exits;
  final List<StationFacilityInfo> facilities;
  final List<StationLayoutSummaryItem> layoutSummaryItems;
  final String layoutSummarySemanticLabel;
  final RealtimeSnapshot realtimeSnapshot;
  final Map<String, StationDirectionContext> realtimeDirectionContexts;
  final VoidCallback onRetryRealtime;
  final Future<void> Function(FacilityReportTarget target) onOpenFacilityReport;
  final StationFavoriteToggleController? favoriteController;
  final WidgetBuilder? bottomAdBuilder;
  final RouteDraftPort? routeDraftController;
  final KakaoMapLauncher mapLauncher;
  final StationTimetableRepository? timetableRepository;
  final StationExitMapPreviewBuilder? mapPreviewBuilder;
  final bool showContextChrome;
  final bool showRealtimeSection;
  final VoidCallback? onClose;
  final StationDetailNeighbor? previousStation;
  final StationDetailNeighbor? nextStation;
  final ValueChanged<StationDetailNeighbor>? onSelectNeighbor;
  final StationSearchLine? lineForChrome;

  @override
  Widget build(BuildContext context) {
    final primaryLine = lineForChrome ?? _primaryStationLine(detail);
    final lineContext = primaryLine == null
        ? null
        : realtimeDirectionContexts[primaryLine.id];
    final directionPreviousName =
        _trimmedText(previousStation?.nameKo) ??
        _trimmedText(lineContext?.previousStation);
    final directionNextName =
        _trimmedText(nextStation?.nameKo) ??
        _trimmedText(lineContext?.nextStation);
    final showDirectionBar =
        !showContextChrome &&
        showRealtimeSection &&
        (directionPreviousName != null || directionNextName != null);
    final timetablePreviousName =
        _trimmedText(previousStation?.nameKo) ??
        _trimmedText(lineContext?.previousStation);
    final timetableNextName =
        _trimmedText(nextStation?.nameKo) ??
        _trimmedText(lineContext?.nextStation);

    final primaryChildren = <Widget>[
      if (showContextChrome) ...[
        _StationDetailContextChrome(
          detail: detail,
          line: primaryLine,
          onClose: onClose,
          previousStation: previousStation,
          nextStation: nextStation,
          onSelectNeighbor: onSelectNeighbor,
        ),
        const SizedBox(height: 12),
      ] else if (showDirectionBar) ...[
        _StationDetailDirectionBar(
          detail: detail,
          line: primaryLine,
          previousStation: previousStation,
          nextStation: nextStation,
          previousName: directionPreviousName,
          nextName: directionNextName,
          onSelectNeighbor: onSelectNeighbor,
        ),
        const SizedBox(height: 12),
      ],
      StationDetailRouteActions(
        detail: detail,
        routeDraftController: routeDraftController,
        favoriteController: favoriteController,
        timetableRepository: timetableRepository,
        previousStationName: timetablePreviousName,
        nextStationName: timetableNextName,
      ),
      if (showRealtimeSection) ...[
        const SizedBox(height: 20),
        const _StationDetailSectionTitle(title: '지금 열차'),
        const SizedBox(height: 8),
        StationRealtimeSummary(
          snapshot: realtimeSnapshot,
          onRetry: onRetryRealtime,
          previousStation: previousStation?.nameKo,
          nextStation: nextStation?.nameKo,
          lineDirectionContexts: realtimeDirectionContexts,
        ),
      ],
      if (timetableRepository != null) ...[
        SizedBox(height: showRealtimeSection ? 8 : 16),
        _StationTimetableEntry(
          detail: detail,
          repository: timetableRepository,
          previousStation: timetablePreviousName,
          nextStation: timetableNextName,
        ),
      ],
    ];

    final hasExits = exits.isNotEmpty;
    final stationInfoGroups = _StationInfoSection.groupsOf(
      station: detail,
      facilities: facilities,
      onOpenFacilityReport: onOpenFacilityReport,
    );
    final extraFacilities = _StationInfoSection.extraFacilitiesOf(
      facilities: facilities,
    );

    // 참조 앱처럼 실시간 → 역정보 요약 → 출구정보 → 하위 안내 순으로 둔다.
    final detailChildren = <Widget>[
      if (stationInfoGroups.isNotEmpty) ...[
        _StationInfoSection(groups: stationInfoGroups),
        const SizedBox(height: 20),
      ],
      if (hasExits) ...[
        _StationExitInfoSection(
          station: detail,
          exits: exits,
          mapLauncher: mapLauncher,
          mapPreviewBuilder: mapPreviewBuilder,
        ),
        const SizedBox(height: 20),
      ],
      if (detail.contacts.isNotEmpty) ...[
        _StationOfficeContactSection(detail: detail),
        const SizedBox(height: 20),
      ],
      if (detail.nameSub.trim().isNotEmpty) ...[
        const _StationDetailSectionTitle(title: '안내'),
        const SizedBox(height: 8),
        Text(
          detail.nameSub.trim(),
          style: Theme.of(context).textTheme.bodyMedium?.copyWith(
            color: EasySubwayAccessibleColors.secondaryText,
            height: 1.2,
          ),
        ),
        const SizedBox(height: 20),
      ],
      if (extraFacilities.isNotEmpty) ...[
        const _StationDetailSectionTitle(title: '그 밖의 시설'),
        const SizedBox(height: 8),
        for (final facility in extraFacilities)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: StationFacilityCard(
              facility: facility,
              station: detail,
              onReportTap: () => onOpenFacilityReport(
                FacilityReportTarget.fromStationFacility(
                  station: detail,
                  facility: facility,
                ),
              ),
            ),
          ),
        const SizedBox(height: 12),
      ],
      if (layoutSummaryItems.isNotEmpty) ...[
        const _StationDetailSectionTitle(title: '역 안 이동'),
        const SizedBox(height: 12),
        StationLayoutSummary(
          items: layoutSummaryItems,
          semanticLabel: layoutSummarySemanticLabel,
        ),
      ],
      if (bottomAdBuilder case final builder?) ...[
        const SizedBox(height: 16),
        builder(context),
      ],
    ];

    return LayoutBuilder(
      builder: (context, constraints) {
        final isLargeScreen = EasySubwayAdaptiveLayout.isLargeScreen(
          constraints,
          textScaleFactor: MediaQuery.textScalerOf(context).scale(1),
        );
        return ListView(
          key: const Key('stationDetailList'),
          padding: isLargeScreen
              ? _stationDetailLargePagePadding
              : _stationDetailPagePadding,
          children: isLargeScreen
              ? [
                  _StationDetailAdaptiveContent(
                    primaryChildren: primaryChildren,
                    detailChildren: detailChildren,
                  ),
                ]
              : [
                  ...primaryChildren,
                  const SizedBox(height: 12),
                  Container(
                    height: 8,
                    color: EasySubwayAccessibleColors.surfaceSubtle,
                  ),
                  const SizedBox(height: 12),
                  ...detailChildren,
                ],
        );
      },
    );
  }
}

class _DisabledIconWithSlash extends StatelessWidget {
  const _DisabledIconWithSlash({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return CustomPaint(foregroundPainter: const _SlashPainter(), child: child);
  }
}

class _SlashPainter extends CustomPainter {
  const _SlashPainter();

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = EasySubwayAccessibleColors.mutedText
      ..strokeWidth = 1.5
      ..strokeCap = StrokeCap.round;
    canvas.drawLine(
      Offset(size.width * 0.15, size.height * 0.85),
      Offset(size.width * 0.85, size.height * 0.15),
      paint,
    );
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

class _StationTimetableEntry extends StatefulWidget {
  const _StationTimetableEntry({
    required this.detail,
    this.repository,
    this.previousStation,
    this.nextStation,
  });

  final StationDetail detail;
  final StationTimetableRepository? repository;
  final String? previousStation;
  final String? nextStation;

  @override
  State<_StationTimetableEntry> createState() => _StationTimetableEntryState();
}

class _StationTimetableEntryState extends State<_StationTimetableEntry>
    with AutomaticKeepAliveClientMixin {
  StationTimetable? _timetable;
  bool _unavailable = false;
  int _loadToken = 0;

  @override
  bool get wantKeepAlive => true;

  @override
  void initState() {
    super.initState();
    _scheduleLoad();
  }

  @override
  void didUpdateWidget(covariant _StationTimetableEntry oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.detail.id != widget.detail.id ||
        !_sameLineIds(oldWidget.detail.lines, widget.detail.lines) ||
        oldWidget.repository != widget.repository) {
      _timetable = null;
      _unavailable = false;
      _scheduleLoad();
    }
  }

  static bool _sameLineIds(
    List<StationSearchLine> left,
    List<StationSearchLine> right,
  ) {
    if (identical(left, right)) {
      return true;
    }
    if (left.length != right.length) {
      return false;
    }
    for (var i = 0; i < left.length; i++) {
      if (left[i].id != right[i].id) {
        return false;
      }
    }
    return true;
  }

  void _scheduleLoad() {
    final token = ++_loadToken;
    final repository = widget.repository;
    if (repository != null && widget.detail.lines.isNotEmpty) {
      unawaited(
        _load(repository, widget.detail.id, widget.detail.lines, token),
      );
    }
  }

  Future<void> _load(
    StationTimetableRepository repository,
    String stationId,
    List<StationSearchLine> lines,
    int token,
  ) async {
    try {
      final date = journeyCurrentServiceDay(clock.now());
      StationTimetable? unavailable;
      for (final line in lines) {
        final timetable = await repository.loadStationTimetableForDate(
          stationId: stationId,
          date: date,
          lineId: line.id,
        );
        if (!mounted || token != _loadToken) {
          return;
        }
        if (timetable.isAvailable) {
          setState(() {
            _timetable = timetable;
            _unavailable = false;
          });
          return;
        }
        unavailable ??= timetable;
      }
      if (mounted && token == _loadToken) {
        setState(() {
          _timetable = unavailable;
          _unavailable = true;
        });
      }
    } on StationTimetableUnavailable {
      if (mounted && token == _loadToken) {
        setState(() {
          _timetable = null;
          _unavailable = true;
        });
      }
    } on ServerConnectionException {
      if (mounted && token == _loadToken) {
        setState(() {
          _timetable = null;
          _unavailable = true;
        });
      }
    } catch (error, stackTrace) {
      if (mounted && token == _loadToken) {
        setState(() {
          _timetable = null;
          _unavailable = true;
        });
      }
      reportMobileError(
        error,
        stackTrace,
        context: '역 상세 시간표 요약 조회 중 예외가 발생했습니다.',
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final timetable = _timetable;
    if (timetable == null && !_unavailable) {
      return const SizedBox.shrink();
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (timetable != null && timetable.isAvailable)
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            decoration: BoxDecoration(
              color: EasySubwayAccessibleColors.surfaceDefault,
              borderRadius: BorderRadius.circular(EasySubwayRadius.card),
              border: Border.all(
                color: EasySubwayAccessibleColors.borderSubtle,
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (var i = 0; i < timetable.directions.length; i++) ...[
                  if (i > 0)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 8),
                      child: Divider(
                        height: 1,
                        color: EasySubwayAccessibleColors.line,
                      ),
                    ),
                  Builder(
                    builder: (context) {
                      final direction = timetable.directions[i];
                      // 큰 글자에서 방면 이름과 첫차·막차가 한 줄에 들어가지 않으면 줄을 나눈다.
                      return Wrap(
                        alignment: WrapAlignment.spaceBetween,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        spacing: 8,
                        runSpacing: 4,
                        children: [
                          Text(
                            formatStationDirectionName(
                              direction.name,
                              previousStation: widget.previousStation,
                              nextStation: widget.nextStation,
                              directionIndex: i,
                            ),
                            style: const TextStyle(
                              color: EasySubwayAccessibleColors.text,
                              fontSize: 14,
                              fontWeight: EasySubwayFontWeight.emphasis,
                            ),
                          ),
                          Wrap(
                            spacing: 8,
                            runSpacing: 4,
                            children: [
                              _StationDetailFirstLastBadge(
                                label: '첫차',
                                time: direction.firstDeparture.timeLabel,
                              ),
                              _StationDetailFirstLastBadge(
                                label: '막차',
                                time: direction.lastDeparture.timeLabel,
                              ),
                            ],
                          ),
                        ],
                      );
                    },
                  ),
                ],
              ],
            ),
          ),
        if (_unavailable) const Text('시간표 정보를 불러오지 못했습니다.'),
      ],
    );
  }
}

class _StationDetailFirstLastBadge extends StatelessWidget {
  const _StationDetailFirstLastBadge({required this.label, required this.time});

  final String label;
  final String time;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.baseline,
      textBaseline: TextBaseline.alphabetic,
      children: [
        Text(
          label,
          style: const TextStyle(
            color: EasySubwayAccessibleColors.secondaryText,
            fontSize: 12,
            fontWeight: EasySubwayFontWeight.regular,
          ),
        ),
        const SizedBox(width: 4),
        Text(
          time,
          style: const TextStyle(
            color: EasySubwayAccessibleColors.text,
            fontSize: 13,
            fontWeight: EasySubwayFontWeight.regular,
          ),
        ),
      ],
    );
  }
}
