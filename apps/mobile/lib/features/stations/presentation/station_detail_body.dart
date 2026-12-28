import 'dart:async';

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../accessible_design.dart';
import '../../../adaptive_layout.dart';
import '../../../core/external/kakao_map_launcher.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/l10n/station_name_l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/line_mark.dart';
import '../../../core/ui/name_with_marks.dart';
import '../../../core/ui/word_joiner_text.dart';
import '../../../design_tokens.dart';
import '../../../mobile_error_reporter.dart';
import '../../facility_report/domain/facility_report_target.dart';
import '../../favorites/favorite_facility.dart';
import '../../../core/ui/nearby_station_line_bar.dart';
import '../../realtime/realtime_repository.dart';
import '../../route_draft/domain/route_draft.dart';
import '../application/station_detail_controller.dart';
import '../domain/facility_status.dart';
import '../domain/station_direction_context.dart';
import '../domain/station_line.dart';
import '../domain/station_models.dart';
import '../domain/station_repositories.dart';
import 'station_detail_route_actions.dart';
import 'station_exit_section.dart';
import 'station_layout_summary.dart';
import 'station_line_badges.dart';
import 'station_realtime_summary.dart';

part 'station_detail_chrome_and_layout.dart';
part 'station_detail_contact_and_bottom_bar.dart';
part 'station_detail_facility_info.dart';
part 'station_detail_facility_sheet.dart';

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

const _stationDetailLargePagePadding = EdgeInsets.fromLTRB(24, 16, 24, 32);

String? _trimmedText(String? value) {
  final trimmed = value?.trim();
  return trimmed == null || trimmed.isEmpty ? null : trimmed;
}

/// 이전·다음 역 맥락(노선도 확장·시트 상단 chrome용).
class StationDetailNeighbor {
  const StationDetailNeighbor({
    required this.stationId,
    required this.nameKo,
    this.nameEn = '',
    this.nameJa = '',
    this.nameZhHans = '',
    this.nameZhHant = '',
  });

  final String stationId;
  final String nameKo;
  final String nameEn;
  final String nameJa;
  final String nameZhHans;
  final String nameZhHant;

  String localizedNameOf(AppLocalizations l10n) => localizedStationName(
    l10n,
    nameKo,
    nameEn: nameEn,
    nameJa: nameJa,
    nameZhHans: nameZhHans,
    nameZhHant: nameZhHant,
  );

  String displayNameOf(AppLocalizations l10n) => localizedStationNameWithSuffix(
    l10n,
    nameKo,
    nameEn: nameEn,
    nameJa: nameJa,
    nameZhHans: nameZhHans,
    nameZhHant: nameZhHant,
  );
}

/// 전국 전역에 공통 적용되는 상용 지하철 서비스와 같은 역 상세 화면 본문.
///
/// 특정 역에 하드코딩되지 않고 [StationDetail], [StationFacilityInfo], [StationExitInfo]
/// 도메인 데이터에 기반하여 방향 문맥, 실시간 도착, 액션 줄([출발], [도착],
/// [시간표], 즐겨찾기), 출구정보, 시설 정보(2열 태그·설치 시설 요약),
/// 주소·전화·안내·그 밖의 시설·역 안 이동을 표준 규격으로 렌더링한다.
class StationDetailBody extends StatelessWidget {
  const StationDetailBody({
    required this.state,
    required this.onRetryRealtime,
    required this.onOpenFacilityReport,
    this.favoriteController,
    this.favoriteFacilityRepository,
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
    this.selectedLine,
    super.key,
  });

  final StationDetailState state;
  final StationExitMapPreviewBuilder? mapPreviewBuilder;
  final VoidCallback onRetryRealtime;
  final Future<void> Function(FacilityReportTarget target) onOpenFacilityReport;
  final StationFavoriteToggleController? favoriteController;
  final FavoriteFacilityRepository? favoriteFacilityRepository;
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

  /// 상단 호선 칩 줄에서 고른 호선. 방향 바·실시간·시간표 문맥을 이 호선으로 맞춘다.
  final StationSearchLine? selectedLine;

  @override
  Widget build(BuildContext context) {
    return switch (state.status) {
      StationDetailStatus.loading => Semantics(
        label: context.l10n.stationDetailLoading,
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
        layoutSummaryItems: state.layoutSummaryItemsOf(context.l10n),
        layoutSummarySemanticLabel: state.layoutSummarySemanticLabelOf(
          context.l10n,
        ),
        realtimeSnapshot: state.realtimeSnapshot,
        realtimeLineSnapshots: state.realtimeLineSnapshots,
        realtimeDirectionContexts: state.realtimeDirectionContexts,
        realtimeStationNamesByKo: state.realtimeStationNamesByKo,
        onRetryRealtime: onRetryRealtime,
        onOpenFacilityReport: onOpenFacilityReport,
        favoriteController: favoriteController,
        favoriteFacilityRepository: favoriteFacilityRepository,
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
        selectedLine: selectedLine ?? lineForChrome,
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
          color: EasySubwayPalette.of(context).secondaryText,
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
    required this.realtimeLineSnapshots,
    required this.realtimeDirectionContexts,
    required this.realtimeStationNamesByKo,
    required this.onRetryRealtime,
    required this.onOpenFacilityReport,
    required this.favoriteController,
    required this.favoriteFacilityRepository,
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
    required this.selectedLine,
  });

  final StationDetail detail;
  final List<StationExitInfo> exits;
  final List<StationFacilityInfo> facilities;
  final List<StationLayoutSummaryItem> layoutSummaryItems;
  final String layoutSummarySemanticLabel;
  final RealtimeSnapshot realtimeSnapshot;
  final Map<String, RealtimeSnapshot> realtimeLineSnapshots;
  final Map<String, StationDirectionContext> realtimeDirectionContexts;
  final Map<String, StationNameRecord> realtimeStationNamesByKo;
  final VoidCallback onRetryRealtime;
  final Future<void> Function(FacilityReportTarget target) onOpenFacilityReport;
  final StationFavoriteToggleController? favoriteController;
  final FavoriteFacilityRepository? favoriteFacilityRepository;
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
  final StationSearchLine? selectedLine;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final primaryLine =
        selectedLine ?? lineForChrome ?? _primaryStationLine(detail);
    final lineContext = primaryLine == null
        ? null
        : realtimeDirectionContexts[primaryLine.id];
    // 선택 호선 문맥이 있으면 시트 호출부의 첫 호선 인접 역보다 우선한다.
    final contextPreviousName = lineContext?.previousStation == null
        ? null
        : localizedStationName(
            l10n,
            lineContext!.previousStation!,
            nameEn: lineContext.previousStationEn,
            nameJa: lineContext.previousStationJa,
            nameZhHans: lineContext.previousStationZhHans,
            nameZhHant: lineContext.previousStationZhHant,
          );
    final contextNextName = lineContext?.nextStation == null
        ? null
        : localizedStationName(
            l10n,
            lineContext!.nextStation!,
            nameEn: lineContext.nextStationEn,
            nameJa: lineContext.nextStationJa,
            nameZhHans: lineContext.nextStationZhHans,
            nameZhHant: lineContext.nextStationZhHant,
          );
    final directionPreviousName =
        contextPreviousName ??
        _trimmedText(previousStation?.localizedNameOf(l10n));
    final directionNextName =
        contextNextName ?? _trimmedText(nextStation?.localizedNameOf(l10n));
    StationDetailNeighbor? resolveNeighbor({
      required String? contextName,
      required String? contextId,
      required StationDetailNeighbor? explicit,
      required bool isPrevious,
    }) {
      if (lineContext != null && contextName != null) {
        final id = _trimmedText(contextId);
        return id == null
            ? null
            : StationDetailNeighbor(
                stationId: id,
                nameKo:
                    (isPrevious
                        ? lineContext.previousStation
                        : lineContext.nextStation) ??
                    contextName,
                nameEn: isPrevious
                    ? lineContext.previousStationEn
                    : lineContext.nextStationEn,
                nameJa: isPrevious
                    ? lineContext.previousStationJa
                    : lineContext.nextStationJa,
                nameZhHans: isPrevious
                    ? lineContext.previousStationZhHans
                    : lineContext.nextStationZhHans,
                nameZhHant: isPrevious
                    ? lineContext.previousStationZhHant
                    : lineContext.nextStationZhHant,
              );
      }
      return _trimmedText(explicit?.nameKo) == null ? null : explicit;
    }

    final directionPrevious = resolveNeighbor(
      contextName: contextPreviousName,
      contextId: lineContext?.previousStationId,
      explicit: previousStation,
      isPrevious: true,
    );
    final directionNext = resolveNeighbor(
      contextName: contextNextName,
      contextId: lineContext?.nextStationId,
      explicit: nextStation,
      isPrevious: false,
    );
    final rawDirectionPreviousName = _trimmedText(
      lineContext?.previousStation ?? previousStation?.nameKo,
    );
    final rawDirectionNextName = _trimmedText(
      lineContext?.nextStation ?? nextStation?.nameKo,
    );
    final showDirectionBar = !showContextChrome && showRealtimeSection;
    final timetablePreviousName = directionPreviousName;
    final timetableNextName = directionNextName;
    final selectedSnapshot = primaryLine == null
        ? realtimeSnapshot
        : realtimeLineSnapshots[primaryLine.id] ??
              _filterRealtimeSnapshot(realtimeSnapshot, primaryLine.id);

    // 참조 앱처럼 방향 바 → 실시간 2열 → 액션 줄 → 출구정보 → 시설 → 주소·전화 순으로 둔다.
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
          previousStation: directionPrevious,
          nextStation: directionNext,
          previousName: directionPreviousName,
          nextName: directionNextName,
          onSelectNeighbor: onSelectNeighbor,
        ),
        const SizedBox(height: 8),
      ],
      if (showRealtimeSection) ...[
        StationRealtimeSummary(
          snapshot: selectedSnapshot,
          onRetry: onRetryRealtime,
          previousStation: rawDirectionPreviousName,
          nextStation: rawDirectionNextName,
          previousStationDisplayName: directionPreviousName,
          nextStationDisplayName: directionNextName,
          lineDirectionContexts: realtimeDirectionContexts,
          stationNamesByKo: realtimeStationNamesByKo,
        ),
        const SizedBox(height: 20),
      ],
      StationDetailRouteActions(
        detail: detail,
        routeDraftController: routeDraftController,
        favoriteController: favoriteController,
        timetableRepository: timetableRepository,
        previousStationName: timetablePreviousName,
        nextStationName: timetableNextName,
        previousStationRawName: rawDirectionPreviousName,
        nextStationRawName: rawDirectionNextName,
        selectedLineId: primaryLine?.id,
      ),
    ];

    final hasExits = exits.isNotEmpty;
    final stationInfo = _StationInfoSection.contentOf(
      station: detail,
      facilities: facilities,
      l10n: l10n,
      platformInfo: primaryLine?.platformInfo ?? const StationPlatformInfo(),
    );

    void openFacilityEntry(_FacilityEntry entry) {
      unawaited(
        _showStationFacilityDetailSheet(
          context: context,
          station: detail,
          entry: entry,
          exits: exits,
          favoriteFacilityRepository: favoriteFacilityRepository,
          onOpenFacilityReport: onOpenFacilityReport,
        ),
      );
    }

    final detailSections = <Widget>[
      if (hasExits)
        _StationExitInfoSection(
          station: detail,
          exits: exits,
          facilities: facilities,
          mapLauncher: mapLauncher,
          mapPreviewBuilder: mapPreviewBuilder,
        ),
      if (stationInfo.hasFacilityInfo)
        _StationInfoSection(
          content: stationInfo,
          onSelectEntry: openFacilityEntry,
        ),
      if (stationInfo.hasAccessibility)
        _StationAccessibilitySection(
          entries: stationInfo.accessibility,
          onSelectEntry: openFacilityEntry,
        ),
      if (detail.contacts.isNotEmpty)
        _StationOfficeContactSection(detail: detail),
      if (detail.nameSub.trim().isNotEmpty)
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _StationDetailSectionTitle(
              title: context.l10n.stationDetailInfoTitle,
            ),
            const SizedBox(height: 8),
            Text(
              detail.nameSub.trim(),
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: EasySubwayPalette.of(context).secondaryText,
                height: 1.2,
              ),
            ),
          ],
        ),
      if (layoutSummaryItems.isNotEmpty)
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _StationDetailSectionTitle(
              title: context.l10n.stationDetailInsideMove,
            ),
            const SizedBox(height: 12),
            StationLayoutSummary(
              items: layoutSummaryItems,
              semanticLabel: layoutSummarySemanticLabel,
            ),
          ],
        ),
    ];

    final detailChildren = <Widget>[
      for (var i = 0; i < detailSections.length; i++) ...[
        if (i > 0) const _StationDetailSectionBand(),
        detailSections[i],
      ],
      const SizedBox(height: 24),
      const _StationDetailScrollToTopButton(),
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
        if (isLargeScreen) {
          return ListView(
            key: const Key('stationDetailList'),
            padding: _stationDetailLargePagePadding,
            children: [
              _StationDetailAdaptiveContent(
                primaryChildren: primaryChildren,
                detailChildren: detailChildren,
              ),
            ],
          );
        }
        return ListView(
          key: const Key('stationDetailList'),
          padding: const EdgeInsets.only(top: 12, bottom: 24),
          children: [
            for (final child in primaryChildren)
              _stationDetailContentPad(child),
            if (detailSections.isNotEmpty) ...[
              const _StationDetailSectionBand(),
              for (var i = 0; i < detailSections.length; i++) ...[
                if (i > 0) const _StationDetailSectionBand(),
                _stationDetailContentPad(detailSections[i]),
              ],
            ],
            _stationDetailContentPad(
              const Padding(
                padding: EdgeInsets.only(top: 16),
                child: _StationDetailScrollToTopButton(),
              ),
            ),
            if (bottomAdBuilder case final builder?) ...[
              const SizedBox(height: 16),
              builder(context),
            ],
          ],
        );
      },
    );
  }
}

Widget _stationDetailContentPad(Widget child) {
  return Padding(
    padding: const EdgeInsets.symmetric(horizontal: 16),
    child: child,
  );
}

RealtimeSnapshot _filterRealtimeSnapshot(
  RealtimeSnapshot snapshot,
  String lineId,
) {
  if (lineId.isEmpty ||
      snapshot.arrivals.every((arrival) => arrival.lineId == lineId)) {
    return snapshot;
  }
  return RealtimeSnapshot(
    status: snapshot.status,
    fallbackCode: snapshot.fallbackCode,
    message: snapshot.message,
    receivedAt: snapshot.receivedAt,
    isNetworkFailure: snapshot.isNetworkFailure,
    arrivals: [
      for (final arrival in snapshot.arrivals)
        if (arrival.lineId == lineId || arrival.lineId.isEmpty) arrival,
    ],
  );
}

class _StationDetailSectionBand extends StatelessWidget {
  const _StationDetailSectionBand();

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(top: 28, bottom: 32),
      child: Container(
        height: 8,
        color: EasySubwayPalette.of(context).surfaceSubtle,
      ),
    );
  }
}

class _StationDetailScrollToTopButton extends StatelessWidget {
  const _StationDetailScrollToTopButton();

  @override
  Widget build(BuildContext context) {
    void scrollToTop() {
      final position = Scrollable.maybeOf(context)?.position;
      if (position != null) {
        unawaited(
          position.animateTo(
            0,
            duration: const Duration(milliseconds: 250),
            curve: Curves.easeOut,
          ),
        );
      }
    }

    return Center(
      child: Semantics(
        button: true,
        label: context.l10n.stationDetailScrollToTop,
        excludeSemantics: true,
        onTap: scrollToTop,
        child: InkWell(
          key: const Key('stationDetailScrollToTopButton'),
          customBorder: const CircleBorder(),
          onTap: scrollToTop,
          child: SizedBox(
            width: EasySubwayTouchTarget.iconOnly,
            height: EasySubwayTouchTarget.iconOnly,
            child: Center(
              child: Container(
                width: 28,
                height: 28,
                decoration: ShapeDecoration(
                  shape: CircleBorder(
                    side: BorderSide(color: EasySubwayPalette.of(context).line),
                  ),
                ),
                child: Center(
                  child: AppSvgIcon(
                    'assets/icons/station_arrow_up.svg',
                    size: 16,
                    color: EasySubwayPalette.of(context).secondaryText,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
