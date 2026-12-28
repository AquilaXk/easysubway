import 'dart:async';
import 'dart:math' as math;

import 'package:clock/clock.dart';
import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/format/date_time_labels.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/l10n/station_name_l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/line_mark.dart';
import '../../../core/ui/subway_badge.dart';
import '../../../design_tokens.dart';
import '../../../mobile_error_reporter.dart';
import '../data/server_station_timetable_repository.dart';
import '../domain/station_line.dart';
import '../domain/station_models.dart';
import '../domain/station_repositories.dart';
import 'service_pattern_badge.dart';

part 'station_timetable_controls.dart';
part 'station_timetable_departure_list.dart';
part 'station_timetable_schedule_helpers.dart';

const _allTerminus = '__all__';

class StationTimetableScreen extends StatefulWidget {
  const StationTimetableScreen({
    required this.stationId,
    required this.stationName,
    this.stationNameEn = '',
    this.stationNameJa = '',
    this.stationNameZhHans = '',
    this.stationNameZhHant = '',
    required this.lines,
    this.repository,
    this.previousStation,
    this.nextStation,
    this.previousStationDisplayName,
    this.nextStationDisplayName,
    this.now,
    this.initialFilterFirstLast = false,
    this.initialLineId,
    super.key,
  });

  final String stationId;
  final String stationName;
  final String stationNameEn;
  final String stationNameJa;
  final String stationNameZhHans;
  final String stationNameZhHant;
  final List<StationSearchLine> lines;
  final StationTimetableRepository? repository;

  /// 원천 방면 문자열과 대조할 한국어 인접역명.
  final String? previousStation;
  final String? nextStation;

  /// 화면 표시용 번역 인접역명. 없으면 [previousStation]·[nextStation]을 쓴다.
  final String? previousStationDisplayName;
  final String? nextStationDisplayName;
  final DateTime? now;
  final bool initialFilterFirstLast;

  /// 환승역에서 선택한 호선으로 시간표를 바로 연다.
  final String? initialLineId;

  @override
  State<StationTimetableScreen> createState() => _StationTimetableScreenState();
}

class _StationTimetableScreenState extends State<StationTimetableScreen>
    with WidgetsBindingObserver {
  late String? _lineId;
  late StationTimetableDayType _dayType;

  /// 사용자가 고른(또는 오늘의) 요일 탭. 서버가 판정한 [_dayType]과 다르면
  /// 그 날짜가 어떤 시간표로 운행하는지 알린다.
  late StationTimetableDayType _requestedDayType;
  StationTimetable? _timetable;
  String? _directionName;
  String? _selectedDirectionFilter;
  final Map<String, String> _destinationFilters = {};
  bool _filterFirstLast = false;
  bool _filterExpress = false;
  int _selectedHour = 5;
  final ScrollController _scrollController = ScrollController();
  final Map<int, GlobalKey> _hourKeys = {};
  final Map<int, GlobalKey> _hourPillKeys = {};
  var _didScheduleInitialHourScroll = false;
  var _loading = false;
  var _requestId = 0;
  var _isNetworkError = false;

  /// 서버가 응답했지만 시간표를 보여 줄 수 없는 상태(만료·무결성 오류·역 이름
  /// 확인 불가 등). 로컬 시간표로 덮지 않고 그대로 알린다(#437).
  var _isServerError = false;
  var _didSelectOrLoadLine = false;
  Timer? _tickerTimer;
  Duration _tickerElapsed = Duration.zero;
  DateTime? _initClockNow;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _filterFirstLast = widget.initialFilterFirstLast;
    _lineId = _initialLineId();
    final now = widget.now ?? clock.now();
    _initClockNow = now;
    _dayType = _todayTimetableDayType(now);
    _requestedDayType = _dayType;
    _selectedHour = _initSelectedHour(now);
    if (widget.repository != null && _lineId != null) {
      unawaited(_loadInitialAvailableLine(now));
    }
    _startTicker();
  }

  @override
  void didUpdateWidget(StationTimetableScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.stationId != oldWidget.stationId ||
        widget.repository != oldWidget.repository ||
        widget.now != oldWidget.now) {
      if (widget.stationId != oldWidget.stationId) {
        _didSelectOrLoadLine = false;
      }
      _destinationFilters.clear();
      _selectedDirectionFilter = null;
      _lineId = _initialLineId();
      final now = widget.now ?? clock.now();
      _initClockNow = now;
      _dayType = _todayTimetableDayType(now);
      _requestedDayType = _dayType;
      _selectedHour = _initSelectedHour(now);
      if (widget.repository != null && _lineId != null) {
        unawaited(_loadInitialAvailableLine(now));
      }
    }
  }

  String? _initialLineId() {
    final requested = widget.initialLineId;
    if (requested != null && widget.lines.any((line) => line.id == requested)) {
      return requested;
    }
    return widget.lines.firstOrNull?.id;
  }

  void _startTicker() {
    _tickerTimer?.cancel();
    _tickerTimer = Timer.periodic(const Duration(seconds: 10), (_) {
      if (!mounted) return;
      setState(() {
        _tickerElapsed += const Duration(seconds: 10);
      });
    });
  }

  void _stopTicker() {
    _tickerTimer?.cancel();
    _tickerTimer = null;
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _startTicker();
    } else if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.inactive ||
        state == AppLifecycleState.hidden) {
      _stopTicker();
    }
  }

  @override
  void dispose() {
    _stopTicker();
    _scrollController.dispose();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  DateTime get _effectiveNow {
    final explicitNow = widget.now;
    if (explicitNow != null) {
      return explicitNow.add(_tickerElapsed);
    }
    final currentClock = clock.now();
    if (currentClock == _initClockNow) {
      return currentClock.add(_tickerElapsed);
    }
    return currentClock;
  }

  int _initSelectedHour(DateTime now) {
    final h = journeySeoulWallTime(now).hour;
    if (h >= 5 && h <= 23) return h;
    if (h < 5) return 24;
    return 5;
  }

  Future<void> _loadInitialAvailableLine(DateTime date) async {
    final repository = widget.repository;
    if (repository == null) return;
    final requestId = ++_requestId;
    setState(() {
      _loading = true;
      _isNetworkError = false;
      _isServerError = false;
    });
    final serviceDate = journeyCurrentServiceDay(date);
    StationTimetable? unavailable;
    ServerConnectionException? serverException;
    var serverUnavailable = false;
    Object? otherException;
    StackTrace otherStackTrace = StackTrace.empty;

    for (final line in widget.lines) {
      try {
        final timetable = await repository.loadStationTimetableForDate(
          stationId: widget.stationId,
          lineId: line.id,
          date: serviceDate,
        );
        if (!mounted || requestId != _requestId) return;
        if (timetable.isAvailable) {
          _applyTimetable(timetable);
          return;
        }
        unavailable ??= timetable;
      } on StationTimetableUnavailable catch (error) {
        // 이 노선 시간표가 없으면 다음 노선을 본다. 서버가 보여 줄 수 없다고 답한
        // 경우는 기억해 두고 다른 노선이 없으면 그 상태를 알린다.
        if (!_isNoTimetable(error)) serverUnavailable = true;
      } on ServerConnectionException catch (error) {
        serverException = error;
      } catch (error, stackTrace) {
        otherException = error;
        otherStackTrace = stackTrace;
      }
      if (!mounted || requestId != _requestId) return;
    }

    if (serverException != null || serverUnavailable) {
      if (!mounted || requestId != _requestId) return;
      final unreachable = serverException is ServerUnreachableException;
      setState(() {
        _timetable = null;
        _directionName = null;
        _loading = false;
        _isNetworkError = unreachable;
        _isServerError = !unreachable;
      });
      return;
    }

    if (otherException != null) {
      reportMobileError(
        otherException,
        otherStackTrace,
        context: '역 시간표 조회 중 예외가 발생했습니다.',
      );
      if (!mounted || requestId != _requestId) return;
      setState(() {
        _timetable = null;
        _directionName = null;
        _loading = false;
        _isNetworkError = false;
      });
      return;
    }

    if (!mounted || requestId != _requestId) return;
    setState(() {
      _timetable = unavailable;
      _directionName = null;
      _loading = false;
      _isNetworkError = false;
    });
  }

  Future<void> _load({DateTime? date}) async {
    final repository = widget.repository;
    final lineId = _lineId;
    if (repository == null || lineId == null) {
      return;
    }
    final requestId = ++_requestId;
    setState(() {
      _loading = true;
      _isNetworkError = false;
      _isServerError = false;
    });
    try {
      final timetable = date == null
          ? await repository.loadStationTimetable(
              stationId: widget.stationId,
              lineId: lineId,
              dayType: _dayType,
              referenceDate: _referenceDateForDayType(_dayType, _effectiveNow),
            )
          : await repository.loadStationTimetableForDate(
              stationId: widget.stationId,
              lineId: lineId,
              date: date,
            );
      if (!mounted || requestId != _requestId) {
        return;
      }
      _applyTimetable(timetable);
    } on StationTimetableUnavailable catch (error) {
      if (!mounted || requestId != _requestId) return;
      setState(() {
        _timetable = null;
        _directionName = null;
        _loading = false;
        _isNetworkError = false;
        _isServerError = !_isNoTimetable(error);
      });
    } on ServerConnectionException catch (error) {
      if (!mounted || requestId != _requestId) {
        return;
      }
      final unreachable = error is ServerUnreachableException;
      setState(() {
        _timetable = null;
        _directionName = null;
        _loading = false;
        _isNetworkError = unreachable;
        _isServerError = !unreachable;
      });
    } catch (error, stackTrace) {
      reportMobileError(error, stackTrace, context: '역 시간표 조회 중 예외가 발생했습니다.');
      if (!mounted || requestId != _requestId) {
        return;
      }
      setState(() {
        _timetable = null;
        _directionName = null;
        _loading = false;
        _isNetworkError = false;
      });
    }
  }

  DateTime _referenceDateForDayType(
    StationTimetableDayType dayType,
    DateTime now,
  ) {
    final serviceDay = journeyCurrentServiceDay(now);
    final wall = journeySeoulWallTime(serviceDay);
    final todayIso =
        '${wall.year.toString().padLeft(4, '0')}-'
        '${wall.month.toString().padLeft(2, '0')}-'
        '${wall.day.toString().padLeft(2, '0')}';
    if (dayType == StationTimetableDayType.weekday &&
        _timetable?.dayType == StationTimetableDayType.sundayHoliday &&
        _timetable?.serviceDate == todayIso) {
      return serviceDay.add(const Duration(days: 1));
    }
    return serviceDay;
  }

  void _applyTimetable(StationTimetable timetable) {
    final directionNames = timetable.directions
        .map((direction) => direction.name)
        .toSet();
    setState(() {
      _timetable = timetable;
      _lineId = timetable.lineId;
      _dayType = timetable.dayType;
      _didSelectOrLoadLine = true;
      _isNetworkError = false;
      _isServerError = false;
      _directionName = directionNames.contains(_directionName)
          ? _directionName
          : timetable.directions.firstOrNull?.name;
      if (_selectedDirectionFilter != null &&
          !directionNames.contains(_selectedDirectionFilter)) {
        _selectedDirectionFilter = null;
      }
      _loading = false;
    });
  }

  void _updateState(VoidCallback fn) => setState(fn);

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final l10n = context.l10n;
    final stationLocalizedName = localizedStationName(
      l10n,
      widget.stationName,
      nameEn: widget.stationNameEn,
      nameJa: widget.stationNameJa,
      nameZhHans: widget.stationNameZhHans,
      nameZhHant: widget.stationNameZhHant,
    );
    final stationDisplayName = localizedStationNameWithSuffix(
      l10n,
      widget.stationName,
      nameEn: widget.stationNameEn,
      nameJa: widget.stationNameJa,
      nameZhHans: widget.stationNameZhHans,
      nameZhHant: widget.stationNameZhHant,
    );
    final timetable = _timetable;
    final currentLine =
        widget.lines.where((l) => l.id == _lineId).firstOrNull ??
        widget.lines.firstOrNull;
    final lineColor = lineInkOnSurface(
      _parseLineColor(currentLine?.color),
      colors.surface,
    );
    final lineDisplayName = currentLine != null
        ? _formatLineName(currentLine.displayNameOf(l10n))
        : '';

    final effectiveNow = _effectiveNow;
    final isToday = _dayType == _todayTimetableDayType(effectiveNow);
    final availableHours = _buildAvailableHours(timetable);

    final List<StationTimetableDirection> visibleDirections;
    if (timetable == null || !timetable.isAvailable) {
      visibleDirections = const [];
    } else if (_selectedDirectionFilter != null) {
      final filtered = timetable.directions
          .where((d) => d.name == _selectedDirectionFilter)
          .toList();
      visibleDirections = filtered.isNotEmpty ? filtered : timetable.directions;
    } else {
      visibleDirections = timetable.directions;
    }
    final renderedHours = _getSortedDeparturesHours(visibleDirections);

    // 로딩·오류·빈 상태 프레임에서는 예약하지 않고 실제 시간표 콘텐츠가
    // 렌더링되는 첫 프레임에서만 초기 스크롤을 한 번 예약한다.
    if (!_loading &&
        !_isNetworkError &&
        !_isServerError &&
        timetable != null &&
        timetable.isAvailable &&
        !_didScheduleInitialHourScroll) {
      _didScheduleInitialHourScroll = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        _scrollToInitialHour(renderedHours, effectiveNow);
      });
    }

    return Scaffold(
      backgroundColor: EasySubwayPalette.of(context).surface,
      appBar: AppBar(
        backgroundColor: EasySubwayPalette.of(context).surface,
        elevation: 0,
        scrolledUnderElevation: 0,
        centerTitle: true,
        automaticallyImplyLeading: false,
        title: Semantics(
          header: true,
          label: l10n.stationTimetableTitleSemantics(stationLocalizedName),
          child: ExcludeSemantics(
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Flexible(
                  child: Text(
                    stationDisplayName,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: EasySubwayPalette.of(context).text,
                      fontWeight: EasySubwayFontWeight.emphasis,
                      fontSize: 18,
                    ),
                  ),
                ),
                if (lineDisplayName.isNotEmpty) ...[
                  const SizedBox(width: 5),
                  Flexible(
                    child: Text(
                      lineDisplayName,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        color: lineColor,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        fontSize: 18,
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
        actions: [
          IconButton(
            key: const Key('stationTimetableCloseButton'),
            tooltip: l10n.commonClose,
            icon: AppSvgIcon.tabler(
              'x',
              size: 22,
              color: EasySubwayPalette.of(context).secondaryText,
            ),
            onPressed: () => unawaited(Navigator.maybePop(context)),
          ),
        ],
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1.0),
          child: Divider(
            height: 1,
            thickness: 1,
            color: EasySubwayPalette.of(context).line,
          ),
        ),
      ),
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (widget.lines.length > 1) ...[
              Container(
                color: EasySubwayPalette.of(context).surface,
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 8,
                ),
                child: SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(
                    children: [
                      for (final line in widget.lines)
                        Padding(
                          padding: const EdgeInsets.only(right: 8),
                          child: ChoiceChip(
                            key: Key('stationTimetableLine-${line.id}'),
                            materialTapTargetSize: MaterialTapTargetSize.padded,
                            showCheckmark: false,
                            label: Text(
                              _formatLineName(line.displayNameOf(l10n)),
                              style: TextStyle(
                                fontWeight: _lineId == line.id
                                    ? EasySubwayFontWeight.boldForContrast
                                    : EasySubwayFontWeight.regular,
                                color: _lineId == line.id
                                    ? EasySubwayAccessibleColors
                                          .interactionOnPrimary
                                    : colors.ink,
                              ),
                            ),
                            selected: _lineId == line.id,
                            selectedColor: lineInkOnWhite(
                              _parseLineColor(line.color),
                            ),
                            backgroundColor: EasySubwayPalette.of(
                              context,
                            ).surfaceSubtle,
                            side: _lineId == line.id
                                ? BorderSide.none
                                : BorderSide(
                                    color: EasySubwayPalette.of(
                                      context,
                                    ).borderSubtle,
                                  ),
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(
                                EasySubwayRadius.sheet,
                              ),
                            ),
                            onSelected: (_) {
                              setState(() {
                                _lineId = line.id;
                                _didSelectOrLoadLine = true;
                                _destinationFilters.clear();
                                _selectedDirectionFilter = null;
                              });
                              unawaited(_load());
                            },
                          ),
                        ),
                    ],
                  ),
                ),
              ),
              Divider(
                height: 1,
                thickness: 1,
                color: EasySubwayPalette.of(context).line,
              ),
            ],

            _buildDayAndFilterBar(),
            Divider(
              height: 1,
              thickness: 1,
              color: EasySubwayPalette.of(context).line,
            ),
            ?_buildServiceDayNote(timetable),

            _buildHourSelector(availableHours, renderedHours),
            Divider(
              height: 1,
              thickness: 1,
              color: EasySubwayPalette.of(context).line,
            ),

            if (_loading)
              const Expanded(child: Center(child: CircularProgressIndicator()))
            else if (_isNetworkError)
              Expanded(
                child: Center(
                  child: Padding(
                    padding: const EdgeInsets.all(32),
                    child: _buildNetworkErrorView(),
                  ),
                ),
              )
            else if (_isServerError)
              Expanded(
                child: Center(
                  child: Padding(
                    padding: const EdgeInsets.all(32),
                    child: _buildServerErrorView(),
                  ),
                ),
              )
            else if (timetable == null || !timetable.isAvailable)
              Expanded(
                child: Center(
                  child: Padding(
                    padding: const EdgeInsets.all(32),
                    child: _StationTimetableEmptyMessage(
                      message: l10n.stationTimetableEmpty,
                    ),
                  ),
                ),
              )
            else ...[
              _buildDirectionHeader(directions: visibleDirections),
              Divider(
                height: 1,
                thickness: 1,
                color: EasySubwayPalette.of(context).line,
              ),

              Expanded(
                child: SingleChildScrollView(
                  controller: _scrollController,
                  child: _buildDepartureList(
                    visibleDirections: visibleDirections,
                    availableHours: availableHours,
                    effectiveNow: effectiveNow,
                    isToday: isToday,
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  /// 서버가 시간표 없음(노선·날짜 미포함)이라고 답한 경우. 그 밖의 사용 불가
  /// 사유는 서버 오류 상태로 알린다.
  bool _isNoTimetable(StationTimetableUnavailable error) =>
      error.reason == 'TIMETABLE_NOT_COVERED' ||
      error.reason == 'STATION_LINE_NOT_FOUND';

  Widget _buildServerErrorView() {
    final l10n = context.l10n;
    return Semantics(
      container: true,
      label: l10n.stationTimetableServerErrorSemantics,
      child: Column(
        key: const Key('station-timetable-server-error-view'),
        mainAxisAlignment: MainAxisAlignment.center,
        mainAxisSize: MainAxisSize.min,
        children: [
          ExcludeSemantics(
            child: Text(
              l10n.stationTimetableUnavailableTitle,
              style: TextStyle(
                fontSize: 16,
                fontWeight: EasySubwayFontWeight.emphasis,
                color: EasySubwayPalette.of(context).text,
              ),
              textAlign: TextAlign.center,
            ),
          ),
          const SizedBox(height: 8),
          ExcludeSemantics(
            child: Text(
              l10n.stationTimetableUnavailableBody,
              style: TextStyle(
                fontSize: 14,
                color: EasySubwayPalette.of(context).secondaryText,
                height: 1.4,
              ),
              textAlign: TextAlign.center,
            ),
          ),
          const SizedBox(height: 20),
          OutlinedButton.icon(
            key: const Key('station-timetable-server-retry-button'),
            onPressed: _loading
                ? null
                : () {
                    if (_didSelectOrLoadLine && _lineId != null) {
                      unawaited(_load());
                    } else {
                      unawaited(_loadInitialAvailableLine(_effectiveNow));
                    }
                  },
            icon: AppSvgIcon.tabler(
              'refresh',
              size: 18,
              color: EasySubwayPalette.of(context).primary,
            ),
            label: Text(
              l10n.commonRetry,
              style: const TextStyle(fontWeight: EasySubwayFontWeight.regular),
            ),
            style: OutlinedButton.styleFrom(
              foregroundColor: EasySubwayPalette.of(context).primary,
              side: BorderSide(color: EasySubwayPalette.of(context).primary),
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 10),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(8),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildNetworkErrorView() {
    final l10n = context.l10n;
    return Semantics(
      container: true,
      label: l10n.stationTimetableNetworkSemantics,
      child: Column(
        key: const Key('station-timetable-network-error-view'),
        mainAxisAlignment: MainAxisAlignment.center,
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 56,
            height: 56,
            decoration: BoxDecoration(
              color: EasySubwayPalette.of(context).surfaceSubtle,
              shape: BoxShape.circle,
            ),
            child: Center(
              child: AppSvgIcon.tabler(
                'wifi-off',
                size: 26,
                color: EasySubwayPalette.of(context).secondaryText,
              ),
            ),
          ),
          const SizedBox(height: 16),
          Text(
            l10n.stationTimetableNetworkTitle,
            style: TextStyle(
              fontSize: 16,
              fontWeight: EasySubwayFontWeight.emphasis,
              color: EasySubwayPalette.of(context).text,
            ),
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 8),
          Text(
            l10n.stationTimetableNetworkBody,
            style: TextStyle(
              fontSize: 14,
              color: EasySubwayPalette.of(context).secondaryText,
              height: 1.4,
            ),
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 20),
          OutlinedButton.icon(
            key: const Key('station-timetable-retry-button'),
            onPressed: _loading
                ? null
                : () {
                    if (_didSelectOrLoadLine && _lineId != null) {
                      unawaited(_load());
                    } else {
                      unawaited(_loadInitialAvailableLine(_effectiveNow));
                    }
                  },
            icon: AppSvgIcon.tabler(
              'refresh',
              size: 18,
              color: EasySubwayPalette.of(context).primary,
            ),
            label: Text(
              l10n.commonRetry,
              style: const TextStyle(fontWeight: EasySubwayFontWeight.regular),
            ),
            style: OutlinedButton.styleFrom(
              foregroundColor: EasySubwayPalette.of(context).primary,
              side: BorderSide(color: EasySubwayPalette.of(context).primary),
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 10),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(8),
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// 고른 요일 탭과 서버가 판정한 요일 종류가 다를 때(예: 토요일 시간표가 없는
  /// 노선의 토요일) 그 날짜의 실제 운행 시간표를 알린다.
  Widget? _buildServiceDayNote(StationTimetable? timetable) {
    final serviceDate = timetable?.serviceDate;
    if (timetable == null ||
        serviceDate == null ||
        _loading ||
        timetable.dayType == _requestedDayType) {
      return null;
    }
    final parts = serviceDate.split('-').map(int.parse).toList();
    final date = DateTime.utc(parts[0], parts[1], parts[2]);
    final l10n = context.l10n;
    final dayLabel = _dayTypeLabel(_dayType);
    final weekday = switch (date.weekday) {
      DateTime.monday => l10n.weekdayShortMon,
      DateTime.tuesday => l10n.weekdayShortTue,
      DateTime.wednesday => l10n.weekdayShortWed,
      DateTime.thursday => l10n.weekdayShortThu,
      DateTime.friday => l10n.weekdayShortFri,
      DateTime.saturday => l10n.weekdayShortSat,
      _ => l10n.weekdayShortSun,
    };
    return Container(
      width: double.infinity,
      color: EasySubwayPalette.of(context).surfaceSubtle,
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      child: Text(
        l10n.stationTimetableServiceDayNote(
          date.month,
          date.day,
          weekday,
          dayLabel,
        ),
        key: const Key('station-timetable-service-day-note'),
        style: TextStyle(
          fontSize: 13,
          fontWeight: EasySubwayFontWeight.regular,
          color: EasySubwayPalette.of(context).text,
        ),
      ),
    );
  }
}
