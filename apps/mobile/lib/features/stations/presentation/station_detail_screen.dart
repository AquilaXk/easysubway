import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/error/error_feedback.dart';
import '../../../core/external/kakao_map_launcher.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../design_tokens.dart';
import '../../facility_report/domain/facility_report_repository.dart';
import '../../facility_report/domain/facility_report_target.dart';
import '../../favorites/favorite_facility.dart';
import '../../network_map/domain/network_map_models.dart';
import '../../realtime/realtime_repository.dart';
import '../../route_draft/domain/route_draft.dart';
import '../application/station_detail_controller.dart';
import '../domain/station_line.dart';
import '../domain/station_models.dart';
import '../domain/station_repositories.dart';
import 'station_detail_body.dart';
import 'station_line_badges.dart';

const _realtimeUnavailableToastDuration = Duration(seconds: 3);

/// 검색·즐겨찾기용 거의 전체 높이 모달 시트. 본문은 [StationDetailScreen]/[StationDetailBody].
Future<T?> showStationDetailSheet<T>({
  required BuildContext context,
  required StationSearchRepository repository,
  required String stationId,
  FacilityReportRepository? reportRepository,
  FavoriteStationRepository? favoriteRepository,
  FavoriteFacilityRepository? favoriteFacilityRepository,
  WidgetBuilder? bottomAdBuilder,
  RealtimeRepository? realtimeRepository,
  NetworkMapRepository? networkMapRepository,
  bool enableRealtimePolling = true,
  StationTimetableRepository? timetableRepository,
  bool? initiallyFavorite,
  FacilityReportDraftTargetStore? facilityReportDraftTargetStore,
  RouteDraftPort? routeDraftController,
  Future<void> Function(FacilityReportTarget target)? onOpenFacilityReport,
  KakaoMapLauncher mapLauncher = const UrlLauncherKakaoMapLauncher(),
  StationDetailNeighbor? previousStation,
  StationDetailNeighbor? nextStation,
  ValueChanged<StationDetailNeighbor>? onSelectNeighbor,
}) {
  // showModalBottomSheet(useSafeArea: false)는 내부 builder 컨텍스트에
  // MediaQuery.removePadding(removeTop: true)를 적용해 padding.top과 viewPadding.top을
  // 모두 0으로 만든다. 또한 AppBar가 있는 Scaffold.body 안의 호출 context도 이미 상단
  // inset이 제거돼 있으므로, 실제 플랫폼 View의 viewPadding.top까지 함께 반영해 복원한다.
  final callerTopPadding = math.max(
    MediaQuery.paddingOf(context).top,
    MediaQuery.viewPaddingOf(context).top,
  );
  return showModalBottomSheet<T>(
    context: context,
    isScrollControlled: true,
    useSafeArea: false,
    backgroundColor: EasySubwayPalette.of(context).surface,
    builder: (sheetContext) {
      final mediaQuery = MediaQuery.of(sheetContext);
      final platformView = View.maybeOf(sheetContext);
      final platformTopPadding = platformView == null
          ? 0.0
          : MediaQueryData.fromView(platformView).viewPadding.top;
      final effectiveTopPadding = math.max(
        callerTopPadding,
        platformTopPadding,
      );
      final restoredTopPadding = math.max(
        mediaQuery.padding.top,
        effectiveTopPadding,
      );
      final restoredTopViewPadding = math.max(
        mediaQuery.viewPadding.top,
        effectiveTopPadding,
      );
      return MediaQuery(
        data: mediaQuery.copyWith(
          padding: mediaQuery.padding.copyWith(top: restoredTopPadding),
          viewPadding: mediaQuery.viewPadding.copyWith(
            top: restoredTopViewPadding,
          ),
        ),
        child: SizedBox(
          key: const Key('stationDetailSheet'),
          height: mediaQuery.size.height,
          child: StationDetailScreen(
            repository: repository,
            reportRepository: reportRepository,
            favoriteRepository: favoriteRepository,
            favoriteFacilityRepository: favoriteFacilityRepository,
            bottomAdBuilder: bottomAdBuilder,
            realtimeRepository: realtimeRepository,
            networkMapRepository: networkMapRepository,
            enableRealtimePolling: enableRealtimePolling,
            timetableRepository: timetableRepository,
            stationId: stationId,
            initiallyFavorite: initiallyFavorite,
            facilityReportDraftTargetStore: facilityReportDraftTargetStore,
            routeDraftController: routeDraftController,
            onOpenFacilityReport: onOpenFacilityReport,
            mapLauncher: mapLauncher,
            previousStation: previousStation,
            nextStation: nextStation,
            onSelectNeighbor: onSelectNeighbor,
          ),
        ),
      );
    },
  );
}

class StationDetailScreen extends StatefulWidget {
  const StationDetailScreen({
    required this.repository,
    required this.stationId,
    this.reportRepository,
    this.favoriteRepository,
    this.favoriteFacilityRepository,
    this.bottomAdBuilder,
    this.realtimeRepository,
    this.networkMapRepository,
    this.enableRealtimePolling = true,
    this.timetableRepository,
    this.initiallyFavorite,
    this.facilityReportDraftTargetStore,
    this.routeDraftController,
    this.onOpenFacilityReport,
    this.mapLauncher = const UrlLauncherKakaoMapLauncher(),
    this.previousStation,
    this.nextStation,
    this.onSelectNeighbor,
    super.key,
  });

  final StationSearchRepository repository;
  final FacilityReportRepository? reportRepository;
  final FavoriteStationRepository? favoriteRepository;
  final FavoriteFacilityRepository? favoriteFacilityRepository;
  final WidgetBuilder? bottomAdBuilder;
  final RealtimeRepository? realtimeRepository;
  final NetworkMapRepository? networkMapRepository;
  final bool enableRealtimePolling;
  final StationTimetableRepository? timetableRepository;
  final String stationId;
  final bool? initiallyFavorite;
  final FacilityReportDraftTargetStore? facilityReportDraftTargetStore;
  final RouteDraftPort? routeDraftController;
  final Future<void> Function(FacilityReportTarget target)?
  onOpenFacilityReport;
  final KakaoMapLauncher mapLauncher;
  final StationDetailNeighbor? previousStation;
  final StationDetailNeighbor? nextStation;
  final ValueChanged<StationDetailNeighbor>? onSelectNeighbor;

  @override
  State<StationDetailScreen> createState() => _StationDetailScreenState();
}

class _StationDetailScreenState extends State<StationDetailScreen>
    with WidgetsBindingObserver {
  late final StationDetailController _controller;
  StationFavoriteToggleController? _favoriteController;
  String? _selectedLineId;
  late String _currentStationId;
  int _lastRealtimeFailureCount = 0;
  bool _realtimeToastScheduled = false;
  AppLocalizations? _currentL10n;

  StationSearchLine? _selectedLine(StationDetailState state) {
    final lines = state.detail?.lines ?? const <StationSearchLine>[];
    if (lines.isEmpty) {
      return null;
    }
    final selectedId = _selectedLineId;
    if (selectedId == null) {
      return lines.first;
    }
    return lines.firstWhere(
      (line) => line.id == selectedId,
      orElse: () => lines.first,
    );
  }

  void _selectLine(String lineId) {
    if (_selectedLineId == lineId) {
      return;
    }
    setState(() => _selectedLineId = lineId);
    unawaited(_controller.selectLine(lineId));
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _currentStationId = widget.stationId;
    _controller = StationDetailController(
      repository: widget.repository,
      networkMapRepository: widget.networkMapRepository,
      realtimeRepository: widget.realtimeRepository,
      enableRealtimePolling: widget.enableRealtimePolling,
    );
    _controller.addListener(_handleControllerUpdate);
    _bindFavorite(widget.stationId, widget.initiallyFavorite);
    unawaited(_controller.load(widget.stationId));
  }

  void _handleControllerUpdate() {
    final failureCount = _controller.realtimeFailureCount;
    if (failureCount <= _lastRealtimeFailureCount) {
      return;
    }
    _lastRealtimeFailureCount = failureCount;
    if (_realtimeToastScheduled) {
      return;
    }
    _realtimeToastScheduled = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _realtimeToastScheduled = false;
      if (!mounted) {
        return;
      }
      showAnnouncedErrorSnackBar(
        context,
        context.l10n.stationDetailRealtimeUnavailable,
        duration: _realtimeUnavailableToastDuration,
        keepWordsWholeMessage: true,
      );
    });
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final l10n = context.l10n;
    _currentL10n = l10n;
    _controller.l10n = l10n;
    _favoriteController?.l10n = l10n;
  }

  @override
  void didUpdateWidget(covariant StationDetailScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.stationId != widget.stationId &&
        widget.stationId != _currentStationId) {
      _currentStationId = widget.stationId;
      _selectedLineId = null;
      _bindFavorite(widget.stationId, widget.initiallyFavorite);
      unawaited(_controller.load(widget.stationId));
    }
  }

  void _bindFavorite(String stationId, bool? initiallyFavorite) {
    final favoriteRepository = widget.favoriteRepository;
    _favoriteController?.dispose();
    _favoriteController = null;
    if (favoriteRepository == null) {
      return;
    }
    _favoriteController = StationFavoriteToggleController(
      repository: favoriteRepository,
      stationId: stationId,
      initiallyFavorite: initiallyFavorite ?? false,
      initiallyChecking: initiallyFavorite == null,
    );
    final l10n = _currentL10n;
    if (l10n != null) {
      _favoriteController!.l10n = l10n;
    }
    if (initiallyFavorite == null) {
      unawaited(_favoriteController!.load());
    }
  }

  void _selectNeighbor(StationDetailNeighbor neighbor) {
    final external = widget.onSelectNeighbor;
    if (external != null) {
      external(neighbor);
      return;
    }
    final nextStationId = neighbor.stationId.trim();
    if (nextStationId.isEmpty || nextStationId == _currentStationId) {
      return;
    }
    _currentStationId = nextStationId;
    _selectedLineId = null;
    _bindFavorite(nextStationId, null);
    unawaited(_controller.load(nextStationId));
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      if (_controller.state.status == StationDetailStatus.success &&
          widget.enableRealtimePolling) {
        _controller.startRealtimePolling();
      }
    } else if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.inactive ||
        state == AppLifecycleState.hidden) {
      _controller.stopRealtimePolling();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _controller.removeListener(_handleControllerUpdate);
    _controller.dispose();
    _favoriteController?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _controller,
      builder: (context, _) {
        final state = _controller.state;
        final selectedLine = _selectedLine(state);
        final topBarSnapshot =
            state.realtimeLineSnapshots[selectedLine?.id] ??
            state.realtimeSnapshot;
        final canRefreshRealtime =
            state.status == StationDetailStatus.success &&
            topBarSnapshot.status != RealtimeSnapshotStatus.loading;
        return Scaffold(
          backgroundColor: EasySubwayPalette.of(context).surface,
          appBar: PreferredSize(
            preferredSize: const Size.fromHeight(57),
            child: AppBar(
              key: const Key('stationDetailAppBar'),
              backgroundColor: EasySubwayPalette.of(context).surface,
              foregroundColor: EasySubwayPalette.of(context).text,
              surfaceTintColor: Colors.transparent,
              elevation: 0,
              scrolledUnderElevation: 0,
              automaticallyImplyLeading: false,
              titleSpacing: 0,
              toolbarHeight: 56,
              title: _StationDetailTopBar(
                detail: state.detail,
                selectedLine: selectedLine,
                snapshot: topBarSnapshot,
                onSelectLine: _selectLine,
                onRefreshRealtime: canRefreshRealtime
                    ? _controller.retryRealtime
                    : null,
                onClose: () => Navigator.of(context).maybePop(),
              ),
              bottom: PreferredSize(
                preferredSize: const Size.fromHeight(1),
                child: Divider(
                  key: const Key('stationDetailHeaderDivider'),
                  height: 1,
                  thickness: 1,
                  color: EasySubwayPalette.of(context).line,
                ),
              ),
            ),
          ),
          body: Semantics(
            container: true,
            child: SafeArea(
              top: false,
              child: StationDetailBody(
                state: state,
                selectedLine: selectedLine,
                onRetryRealtime: _controller.retryRealtime,
                onOpenFacilityReport:
                    widget.onOpenFacilityReport ??
                    (target) => _showFacilityReportUnavailable(context),
                favoriteController: _favoriteController,
                favoriteFacilityRepository: widget.favoriteFacilityRepository,
                bottomAdBuilder: widget.bottomAdBuilder,
                routeDraftController: widget.routeDraftController,
                mapLauncher: widget.mapLauncher,
                timetableRepository: widget.timetableRepository,
                previousStation: widget.previousStation,
                nextStation: widget.nextStation,
                onSelectNeighbor: _selectNeighbor,
                // 상단 호선 칩 줄과 방향 바가 문맥을 담당한다.
                showContextChrome: false,
              ),
            ),
          ),
        );
      },
    );
  }
}

class _StationDetailTopBar extends StatelessWidget {
  const _StationDetailTopBar({
    required this.detail,
    required this.selectedLine,
    required this.snapshot,
    required this.onSelectLine,
    required this.onRefreshRealtime,
    required this.onClose,
  });

  final StationDetail? detail;
  final StationSearchLine? selectedLine;
  final RealtimeSnapshot snapshot;
  final ValueChanged<String> onSelectLine;
  final VoidCallback? onRefreshRealtime;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    final lines = detail?.lines ?? const <StationSearchLine>[];
    final selectedId = selectedLine?.id;
    final l10n = context.l10n;
    final palette = EasySubwayPalette.of(context);
    final (
      badgeLabel,
      badgeColor,
      badgeFill,
      badgeBorder,
    ) = switch (snapshot.status) {
      RealtimeSnapshotStatus.fresh => (
        l10n.stationDetailBadgeRealtime,
        palette.red,
        palette.surface,
        palette.danger,
      ),
      RealtimeSnapshotStatus.stale => (
        l10n.realtimeTitleRecentArrivals,
        palette.warn,
        palette.statusWarningSurface,
        palette.warn,
      ),
      RealtimeSnapshotStatus.unsupported => (
        l10n.stationDetailBadgeTimetable,
        palette.secondaryText,
        palette.surface,
        palette.line,
      ),
      RealtimeSnapshotStatus.loading => (
        l10n.nearbyLoadingLabel,
        palette.secondaryText,
        palette.surface,
        palette.line,
      ),
      RealtimeSnapshotStatus.unavailable => (
        l10n.nearbyUnavailableLive,
        palette.secondaryText,
        palette.surface,
        palette.line,
      ),
    };
    return Row(
      children: [
        Expanded(
          child: SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.only(left: 8),
            child: Row(
              children: [
                for (final line in lines)
                  StationLineBadgeTab(
                    line: line,
                    selected: line.id == selectedId,
                    onTap: () => onSelectLine(line.id),
                  ),
              ],
            ),
          ),
        ),
        if (detail != null) ...[
          Flexible(
            flex: 0,
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 136),
              child: Semantics(
                container: true,
                label: badgeLabel,
                child: ExcludeSemantics(
                  child: Container(
                    key: const Key('stationDetailStatusBadge'),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 6,
                      vertical: 6,
                    ),
                    decoration: ShapeDecoration(
                      color: badgeFill,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(
                          EasySubwayRadius.control,
                        ),
                        side: BorderSide(color: badgeBorder),
                      ),
                    ),
                    child: Text(
                      badgeLabel,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        color: badgeColor,
                        fontSize: EasySubwayTypography.caption,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        height: 1.0,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
          const SizedBox(width: 2),
        ],
        IconButton(
          key: const Key('stationDetailRefreshButton'),
          tooltip: context.l10n.commonRefresh,
          onPressed: onRefreshRealtime,
          style: IconButton.styleFrom(
            minimumSize: const Size.square(EasySubwayTouchTarget.iconOnly),
            tapTargetSize: MaterialTapTargetSize.shrinkWrap,
            padding: EdgeInsets.zero,
          ),
          icon: AppSvgIcon(
            'assets/icons/station_refresh.svg',
            size: 28,
            color: EasySubwayPalette.of(context).secondaryText,
          ),
        ),
        IconButton(
          key: const Key('stationDetailCloseButton'),
          tooltip: context.l10n.commonClose,
          onPressed: onClose,
          style: IconButton.styleFrom(
            minimumSize: const Size.square(EasySubwayTouchTarget.iconOnly),
            tapTargetSize: MaterialTapTargetSize.shrinkWrap,
            padding: EdgeInsets.zero,
          ),
          icon: AppSvgIcon(
            'assets/icons/station_close.svg',
            size: 26,
            color: EasySubwayPalette.of(context).secondaryText,
          ),
        ),
        const SizedBox(width: 4),
      ],
    );
  }
}

/// 노선도 하단 패널 확장용 Host. Family AppBar 없이 [StationDetailBody]만 소유한다.
class StationDetailExpandHost extends StatefulWidget {
  const StationDetailExpandHost({
    required this.repository,
    required this.stationId,
    this.reportRepository,
    this.favoriteRepository,
    this.favoriteFacilityRepository,
    this.bottomAdBuilder,
    this.realtimeRepository,
    this.networkMapRepository,
    this.timetableRepository,
    this.initiallyFavorite,
    this.facilityReportDraftTargetStore,
    this.routeDraftController,
    this.onOpenFacilityReport,
    this.mapLauncher = const UrlLauncherKakaoMapLauncher(),
    this.showContextChrome = true,
    this.showRealtimeSection = true,
    this.onClose,
    this.previousStation,
    this.nextStation,
    this.onSelectNeighbor,
    this.lineForChrome,
    super.key,
  });

  final StationSearchRepository repository;
  final FacilityReportRepository? reportRepository;
  final FavoriteStationRepository? favoriteRepository;
  final FavoriteFacilityRepository? favoriteFacilityRepository;
  final WidgetBuilder? bottomAdBuilder;
  final RealtimeRepository? realtimeRepository;
  final NetworkMapRepository? networkMapRepository;
  final StationTimetableRepository? timetableRepository;
  final String stationId;
  final bool? initiallyFavorite;
  final FacilityReportDraftTargetStore? facilityReportDraftTargetStore;
  final RouteDraftPort? routeDraftController;
  final Future<void> Function(FacilityReportTarget target)?
  onOpenFacilityReport;
  final KakaoMapLauncher mapLauncher;
  final bool showContextChrome;
  final bool showRealtimeSection;
  final VoidCallback? onClose;
  final StationDetailNeighbor? previousStation;
  final StationDetailNeighbor? nextStation;
  final ValueChanged<StationDetailNeighbor>? onSelectNeighbor;
  final StationSearchLine? lineForChrome;

  @override
  State<StationDetailExpandHost> createState() =>
      _StationDetailExpandHostState();
}

class _StationDetailExpandHostState extends State<StationDetailExpandHost> {
  late final StationDetailController _controller;
  StationFavoriteToggleController? _favoriteController;
  AppLocalizations? _currentL10n;

  @override
  void initState() {
    super.initState();
    _controller = StationDetailController(
      repository: widget.repository,
      networkMapRepository: widget.networkMapRepository,
      realtimeRepository: widget.realtimeRepository,
    );
    _bindFavorite(widget.stationId, widget.initiallyFavorite);
    unawaited(
      _controller.load(
        widget.stationId,
        initialLineId: widget.lineForChrome?.id,
      ),
    );
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final l10n = context.l10n;
    _currentL10n = l10n;
    _controller.l10n = l10n;
    _favoriteController?.l10n = l10n;
  }

  @override
  void didUpdateWidget(covariant StationDetailExpandHost oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.stationId != widget.stationId) {
      _bindFavorite(widget.stationId, widget.initiallyFavorite);
      unawaited(
        _controller.load(
          widget.stationId,
          initialLineId: widget.lineForChrome?.id,
        ),
      );
    }
  }

  void _bindFavorite(String stationId, bool? initiallyFavorite) {
    final repository = widget.favoriteRepository;
    _favoriteController?.dispose();
    _favoriteController = null;
    if (repository == null) {
      return;
    }
    _favoriteController = StationFavoriteToggleController(
      repository: repository,
      stationId: stationId,
      initiallyFavorite: initiallyFavorite ?? false,
      initiallyChecking: initiallyFavorite == null,
    );
    final l10n = _currentL10n;
    if (l10n != null) {
      _favoriteController!.l10n = l10n;
    }
    if (initiallyFavorite == null) {
      unawaited(_favoriteController!.load());
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    _favoriteController?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _controller,
      builder: (context, _) {
        return ColoredBox(
          color: EasySubwayPalette.of(context).surface,
          child: StationDetailBody(
            state: _controller.state,
            onRetryRealtime: _controller.retryRealtime,
            onOpenFacilityReport:
                widget.onOpenFacilityReport ??
                (target) => _showFacilityReportUnavailable(context),
            favoriteController: _favoriteController,
            favoriteFacilityRepository: widget.favoriteFacilityRepository,
            bottomAdBuilder: widget.bottomAdBuilder,
            routeDraftController: widget.routeDraftController,
            mapLauncher: widget.mapLauncher,
            timetableRepository: widget.timetableRepository,
            showContextChrome: widget.showContextChrome,
            showRealtimeSection: widget.showRealtimeSection,
            onClose: widget.onClose,
            previousStation: widget.previousStation,
            nextStation: widget.nextStation,
            onSelectNeighbor: widget.onSelectNeighbor,
            lineForChrome: widget.lineForChrome,
          ),
        );
      },
    );
  }
}

Future<void> _showFacilityReportUnavailable(BuildContext context) async {
  if (!context.mounted) {
    return;
  }
  ScaffoldMessenger.of(context).showSnackBar(
    SnackBar(
      content: Text(context.l10n.stationDetailFacilityReportUnavailable),
    ),
  );
}
