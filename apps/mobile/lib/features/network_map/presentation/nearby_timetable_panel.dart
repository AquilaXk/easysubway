import 'dart:async';

import 'package:clock/clock.dart';
import 'package:flutter/material.dart';

import '../../../accessible_design.dart';

import '../../../core/format/date_time_labels.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/l10n/station_name_l10n.dart';
import 'nearby_direction_columns.dart';
import 'nearby_direction_title.dart';

class NearbyTimetablePanelData {
  const NearbyTimetablePanelData({required this.directions});

  final List<NearbyTimetableDirectionData> directions;
}

class NearbyTimetableDirectionData {
  const NearbyTimetableDirectionData({
    required this.name,
    required this.departures,
    this.nameEn = '',
    this.nameJa = '',
    this.nameZhHans = '',
    this.nameZhHant = '',
  });

  final String name;
  final List<NearbyTimetableDepartureData> departures;
  final String nameEn;
  final String nameJa;
  final String nameZhHans;
  final String nameZhHant;
}

class NearbyTimetableDepartureData {
  const NearbyTimetableDepartureData({
    required this.directionName,
    this.directionNameEn = '',
    this.directionNameJa = '',
    this.directionNameZhHans = '',
    this.directionNameZhHant = '',
    required this.seconds,
    required this.timeLabel,
    required this.semanticLabel,
    required this.isExpress,
    this.destination = '',
    this.destinationEn = '',
    this.destinationJa = '',
    this.destinationZhHans = '',
    this.destinationZhHant = '',
    this.isFirstTrain = false,
  });

  final String directionName;
  final String directionNameEn;
  final String directionNameJa;
  final String directionNameZhHans;
  final String directionNameZhHant;
  final int seconds;
  final String timeLabel;
  final String semanticLabel;
  final bool isExpress;
  final String destination;
  final String destinationEn;
  final String destinationJa;
  final String destinationZhHans;
  final String destinationZhHant;
  final bool isFirstTrain;

  /// 열차 종착역 행선지 라벨 (예: '사당행', '진접행').
  String get destinationLabel =>
      destinationLabelOf(lookupAppLocalizations(const Locale('ko')));

  /// 좁은 주변역 카드 1줄 표시에 쓰는 순수 종착역 이름 (예: '사당', 'Sadang', 'サダン', '舍堂').
  String destinationNameOf(AppLocalizations l10n) {
    final trimmed = destination.trim();
    if (trimmed.isEmpty) {
      return '';
    }
    if (trimmed.contains('순환')) {
      return trimmed;
    }
    final base = trimmed.endsWith('행')
        ? trimmed.substring(0, trimmed.length - 1)
        : trimmed;
    return localizedStationName(
      l10n,
      base,
      nameEn: destinationEn,
      nameJa: destinationJa,
      nameZhHans: destinationZhHans,
      nameZhHant: destinationZhHant,
    );
  }

  String destinationLabelOf(AppLocalizations l10n) {
    final localizedBase = destinationNameOf(l10n);
    if (localizedBase.isEmpty) {
      return '';
    }
    if (localizedBase.contains('순환')) {
      return localizedBase;
    }
    return l10n.realtimeDirectionBound(localizedBase);
  }

  String localizedDirectionNameOf(AppLocalizations l10n) =>
      localizedStationTimetableDirectionName(
        directionName,
        l10n,
        nameEn: directionNameEn,
        nameJa: directionNameJa,
        nameZhHans: directionNameZhHans,
        nameZhHant: directionNameZhHant,
      );
}

class NearbyTimetablePanel extends StatefulWidget {
  const NearbyTimetablePanel({
    required this.data,
    required this.leftName,
    required this.rightName,
    this.leftRawName,
    this.rightRawName,
    required this.expressBadgeBuilder,
    this.loading = false,
    this.onOpenDirection,
    this.now,
    this.enableTicker,
    this.tickerInterval = const Duration(seconds: 5),
    super.key,
  });

  final NearbyTimetablePanelData? data;

  /// 시간표 응답을 기다리는 중. 이때 [data]가 없는 것은 정보 없음이 아니다.
  final bool loading;
  final String? leftName;
  final String? rightName;

  /// 원천 방면 문자열과 대조할 한국어 역명. 없으면 표시 이름으로 대조한다.
  final String? leftRawName;
  final String? rightRawName;
  final Widget Function() expressBadgeBuilder;
  final VoidCallback? onOpenDirection;
  final DateTime? now;
  final bool? enableTicker;
  final Duration tickerInterval;

  @override
  State<NearbyTimetablePanel> createState() => _NearbyTimetablePanelState();
}

class _NearbyTimetablePanelState extends State<NearbyTimetablePanel>
    with WidgetsBindingObserver {
  Timer? _tickerTimer;
  Duration _tickerElapsed = Duration.zero;

  bool get _isTickerEnabled => widget.enableTicker ?? (widget.now == null);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    if (_isTickerEnabled) {
      _startTicker();
    }
  }

  @override
  void didUpdateWidget(NearbyTimetablePanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.now != oldWidget.now) {
      _tickerElapsed = Duration.zero;
    }
    if (_isTickerEnabled && _tickerTimer == null) {
      _startTicker();
    } else if (!_isTickerEnabled && _tickerTimer != null) {
      _stopTicker();
    }
  }

  void _startTicker() {
    _tickerTimer?.cancel();
    _tickerTimer = Timer.periodic(widget.tickerInterval, (_) {
      if (!mounted) return;
      setState(() {
        if (widget.now != null) {
          _tickerElapsed += widget.tickerInterval;
        }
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
      if (_isTickerEnabled) {
        _startTicker();
      }
    } else if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.inactive ||
        state == AppLifecycleState.hidden) {
      _stopTicker();
    }
  }

  @override
  void dispose() {
    _stopTicker();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  DateTime get _effectiveNow {
    final baseNow = widget.now;
    if (baseNow != null) {
      return baseNow.add(_tickerElapsed);
    }
    return clock.now();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final unavailableMessage = [l10n.nearbyTimetableUnavailable];
    // 로컬 조회 중이어도 스피너 대신 인접역 방면 카드를 즉시 그린다(#2453).
    final departures = _nextTimetableDepartures(
      widget.data,
      _effectiveNow,
      l10n,
      leftName: widget.leftName,
      rightName: widget.rightName,
      leftRawName: widget.leftRawName,
      rightRawName: widget.rightRawName,
    );
    final dataGroups = <List<_NextTimetableDeparture>>[];
    for (final departure in departures) {
      if (dataGroups.isEmpty ||
          dataGroups.last.first.directionLabel != departure.directionLabel) {
        dataGroups.add([departure]);
      } else {
        dataGroups.last.add(departure);
      }
    }
    final slots = resolveNearbyColumnSlots(
      dataTitles: [for (final group in dataGroups) group.first.directionLabel],
      leftName: widget.leftName,
      rightName: widget.rightName,
      l10n: l10n,
    );
    if (slots.isEmpty) {
      return NearbyDataUnavailable(
        lines: unavailableMessage,
        loading: widget.loading,
      );
    }

    final columns = [
      for (final slot in slots)
        switch (slot.dataIndex) {
          null => NearbyPanelColumn(
            title: slot.title,
            emptyMessage: unavailableMessage,
            loading: widget.loading,
            loadingLabel: l10n.nearbyLoadingLabel,
          ),
          final index => _timetableColumn(slot.title, dataGroups[index], l10n),
        },
    ];
    return KeyedSubtree(
      key: departures.isEmpty
          ? const Key('networkMapNearbyTimetableSkeleton')
          : null,
      child: NearbyPanelColumns(
        columns: columns,
        onOpenDirection: widget.onOpenDirection,
      ),
    );
  }

  NearbyPanelColumn _timetableColumn(
    String title,
    List<_NextTimetableDeparture> group,
    AppLocalizations l10n,
  ) {
    if (group.first.isServiceEnded) {
      return NearbyPanelColumn(
        title: title,
        emptyMessage: [l10n.nearbyServiceEnded],
      );
    }
    final now = _effectiveNow;
    return NearbyPanelColumn(
      title: title,
      rows: [
        for (final departure in group)
          _NearbyTimetableDepartureView(
            data: departure,
            expressBadgeBuilder: widget.expressBadgeBuilder,
            now: now,
          ),
      ],
      rowsLabel: [
        for (final item in group)
          item.isFirstTrain
              ? l10n.nearbyFirstTrainSemantics(
                  item.departure!.localizedDirectionNameOf(l10n),
                  item.departure!.timeLabel,
                )
              : item.departure!.semanticLabel,
      ].join(', '),
    );
  }
}

class _NextTimetableDeparture {
  const _NextTimetableDeparture({
    required this.directionLabel,
    this.departure,
    this.isFirstTrain = false,
    this.isServiceEnded = false,
  });

  final String directionLabel;
  final NearbyTimetableDepartureData? departure;
  final bool isFirstTrain;
  final bool isServiceEnded;
}

String _localizedTimetableDirectionLabel(
  String rawDirection,
  AppLocalizations l10n, {
  String nameEn = '',
  String nameJa = '',
  String nameZhHans = '',
  String nameZhHant = '',
  String? leftName,
  String? rightName,
  String? leftRawName,
  String? rightRawName,
}) {
  final rawLeft = (leftRawName ?? leftName)?.trim() ?? '';
  final rawRight = (rightRawName ?? rightName)?.trim() ?? '';
  final displayLeft = (leftName ?? leftRawName)?.trim() ?? '';
  final displayRight = (rightName ?? rightRawName)?.trim() ?? '';
  if (rawLeft.isNotEmpty && rawDirection.contains(rawLeft)) {
    return l10n.realtimeDirectionToward(
      displayLeft.isNotEmpty ? displayLeft : rawLeft,
    );
  }
  if (rawRight.isNotEmpty && rawDirection.contains(rawRight)) {
    return l10n.realtimeDirectionToward(
      displayRight.isNotEmpty ? displayRight : rawRight,
    );
  }
  final cleanDirection = rawDirection.replaceAll('방면', '').trim();
  final localizedDirection = localizedStationName(
    l10n,
    cleanDirection,
    nameEn: nameEn,
    nameJa: nameJa,
    nameZhHans: nameZhHans,
    nameZhHant: nameZhHant,
  );
  return l10n.realtimeDirectionToward(localizedDirection);
}

List<_NextTimetableDeparture> _nextTimetableDepartures(
  NearbyTimetablePanelData? data,
  DateTime now,
  AppLocalizations l10n, {
  String? leftName,
  String? rightName,
  String? leftRawName,
  String? rightRawName,
}) {
  if (data == null) {
    return const [];
  }
  final wall = journeySeoulWallTime(now);
  final currentSeconds =
      wall.hour * Duration.secondsPerHour +
      wall.minute * Duration.secondsPerMinute +
      wall.second;
  final isLateNight = wall.hour < 4;
  final lateNightServiceSeconds = Duration.secondsPerDay + currentSeconds;

  final result = <_NextTimetableDeparture>[];
  var visibleDirectionCount = 0;
  for (final direction in data.directions) {
    if (direction.departures.isEmpty) {
      continue;
    }
    final firstDeparture = direction.departures.first;
    final hasDirectionName = direction.name.trim().isNotEmpty;
    final rawDirection = hasDirectionName
        ? direction.name.trim()
        : firstDeparture.directionName.trim();
    final label = _localizedTimetableDirectionLabel(
      rawDirection,
      l10n,
      nameEn: hasDirectionName
          ? direction.nameEn
          : firstDeparture.directionNameEn,
      nameJa: hasDirectionName
          ? direction.nameJa
          : firstDeparture.directionNameJa,
      nameZhHans: hasDirectionName
          ? direction.nameZhHans
          : firstDeparture.directionNameZhHans,
      nameZhHant: hasDirectionName
          ? direction.nameZhHant
          : firstDeparture.directionNameZhHant,
      leftName: leftName,
      rightName: rightName,
      leftRawName: leftRawName,
      rightRawName: rightRawName,
    );

    List<_NextTimetableDeparture> departures = [];

    if (isLateNight) {
      // 심야 새벽 시간대 (00:00~03:59):
      // 당일 심야 운행 열차 중 현재 시각 이후 남은 열차 확인
      final remainingLateNight = direction.departures
          .where(
            (candidate) => _isLateNightCandidate(
              candidate.seconds,
              currentSeconds,
              lateNightServiceSeconds,
            ),
          )
          .take(2)
          .toList(growable: false);

      if (remainingLateNight.isNotEmpty) {
        // 심야 열차가 아직 남아있으면 해당 심야 열차만 표시 (첫차와 섞이지 않음)
        departures = [
          for (final dep in remainingLateNight)
            _NextTimetableDeparture(
              directionLabel: label,
              departure: dep,
              isFirstTrain: dep.isFirstTrain,
            ),
        ];
      } else {
        // 당일 심야 운행까지 완전히 종료된 경우:
        // 새벽 4시 전에는 첫차를 띄우지 않고 '운행 종료' 안내
        departures = [
          _NextTimetableDeparture(directionLabel: label, isServiceEnded: true),
        ];
      }
    } else {
      // 주간 및 저녁 시간대 (04:00~23:59):
      final upcoming = direction.departures
          .where((candidate) => candidate.seconds >= currentSeconds)
          .take(2)
          .toList(growable: false);

      if (upcoming.isNotEmpty) {
        final isBeforeFirstTrain =
            wall.hour < 6 &&
            upcoming.first == direction.departures.first &&
            (upcoming.first.seconds - currentSeconds >=
                15 * Duration.secondsPerMinute);
        departures = [
          for (var i = 0; i < upcoming.length; i++)
            _NextTimetableDeparture(
              directionLabel: label,
              departure: upcoming[i],
              isFirstTrain:
                  upcoming[i].isFirstTrain || (i == 0 && isBeforeFirstTrain),
            ),
        ];
      } else {
        // 당일 모든 열차 종료 -> 첫차는 새벽 04:00 이후에만 노출하므로 운행 종료 안내
        departures = [
          _NextTimetableDeparture(directionLabel: label, isServiceEnded: true),
        ];
      }
    }

    if (departures.isEmpty) {
      continue;
    }
    result.addAll(departures);
    visibleDirectionCount++;
    if (visibleDirectionCount == 2) {
      break;
    }
  }
  return result;
}

bool _isLateNightCandidate(
  int seconds,
  int currentSeconds,
  int lateNightServiceSeconds,
) {
  if (seconds >= Duration.secondsPerDay) {
    return seconds >= lateNightServiceSeconds;
  }
  // 자정 이후 당일 심야 열차(현재 시각 이후 2시간 이내이거나 03시 이전)
  return seconds >= currentSeconds &&
      (seconds - currentSeconds <= 2 * Duration.secondsPerHour ||
          seconds < 3 * Duration.secondsPerHour);
}

class _NearbyTimetableDepartureView extends StatelessWidget {
  const _NearbyTimetableDepartureView({
    required this.data,
    required this.expressBadgeBuilder,
    required this.now,
  });

  final _NextTimetableDeparture data;
  final Widget Function() expressBadgeBuilder;
  final DateTime now;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final departure = data.departure!;
    final destinationName = departure.destinationNameOf(l10n);
    final leading = data.isFirstTrain
        ? l10n.nearbyTimetableFirstTrain(departure.timeLabel)
        : (destinationName.isNotEmpty
              ? nearbyDestinationName(destinationName)
              : departure.timeLabel);
    final diffSeconds = _departureCountdownSeconds(departure, now);
    final isUrgent = diffSeconds <= 180;
    return NearbyDirectionRowLayout(
      leading: Wrap(
        spacing: 6,
        runSpacing: 2,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          Text(
            leading,
            style: NearbyArrivalRow.destinationStyle(
              EasySubwayPalette.of(context),
            ),
          ),
          if (departure.isExpress) expressBadgeBuilder(),
        ],
      ),
      trailing: FittedBox(
        fit: BoxFit.scaleDown,
        alignment: Alignment.centerLeft,
        child: Text(
          _formatCountdownFromSeconds(diffSeconds, l10n),
          maxLines: 1,
          softWrap: false,
          style: isUrgent
              ? NearbyArrivalRow.etaStyle(EasySubwayPalette.of(context))
              : NearbyArrivalRow.calmEtaStyle(EasySubwayPalette.of(context)),
        ),
      ),
    );
  }
}

int _departureCountdownSeconds(
  NearbyTimetableDepartureData departure,
  DateTime now,
) {
  final wall = journeySeoulWallTime(now);
  final currentSeconds =
      wall.hour * Duration.secondsPerHour +
      wall.minute * Duration.secondsPerMinute +
      wall.second;
  final isLateNight = wall.hour < 4;
  final lateNightServiceSeconds = Duration.secondsPerDay + currentSeconds;

  if (isLateNight && departure.seconds >= Duration.secondsPerDay) {
    return departure.seconds - lateNightServiceSeconds;
  }
  return departure.seconds - currentSeconds;
}

String _formatCountdownFromSeconds(int diffSeconds, AppLocalizations l10n) {
  if (diffSeconds < 60) {
    return l10n.realtimeArrivingSoon;
  }
  final minutes = (diffSeconds / 60).round();
  if (minutes <= 0) {
    return l10n.realtimeArrivingSoon;
  }
  if (minutes < 60) {
    return l10n.journeyMinutesLabel(minutes);
  }
  final hours = minutes ~/ 60;
  final remMin = minutes % 60;
  return remMin == 0
      ? l10n.realtimeDurationHours(hours)
      : l10n.realtimeDurationHoursMinutes(hours, remMin);
}
