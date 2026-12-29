import '../../../../generated/journey_v3/journey_v3_contract.dart';
import '../../../stations/domain/station_line.dart';
import '../../../../core/format/date_time_labels.dart';
import '../../../../core/l10n/l10n.dart';
import '../../../../core/l10n/line_name_l10n.dart';
import '../../../../core/l10n/station_name_l10n.dart';
import '../../domain/journey_line_options.dart';

final _koL10n = lookupAppLocalizations(const Locale('ko'));

/// 긴 환승 도보 기준(6분 = 360초).
///
/// 백엔드 `ProfileWalkTimeCalculator.LONG_TRANSFER_WALK_THRESHOLD_SECONDS`와 같은 기준이다.
const int longTransferWalkThresholdSeconds = 360;

/// 환승 도보 시간이 긴 환승 기준(360초 = 6분 이상)에 해당하는지 판정한다.
bool isLongTransferWalkSeconds(int durationSeconds) =>
    durationSeconds >= longTransferWalkThresholdSeconds;

/// 여정에 긴 환승(360초 이상)이 있으면 가장 긴 환승의 도보 시간(초)을 반환한다.
int? longestLongTransferWalkSeconds(Journey journey) {
  int? longest;
  for (final leg in journey.legs.whereType<JourneyTransferLeg>()) {
    if (isLongTransferWalkSeconds(leg.durationSeconds)) {
      if (longest == null || leg.durationSeconds > longest) {
        longest = leg.durationSeconds;
      }
    }
  }
  return longest;
}

/// 경로 카드에 표시할 긴 환승 배지 문구(`긴 환승 · 도보 9분`). 긴 환승이 없으면 null이다.
String? journeyLongTransferWalkBadgeLabel(
  Journey journey, {
  AppLocalizations? l10n,
}) {
  final seconds = longestLongTransferWalkSeconds(journey);
  if (seconds == null) return null;
  final t = l10n ?? _koL10n;
  return t.journeyLongTransferWalkBadge(_minutesLabel(seconds, l10n: t));
}

/// 구버전 Journey V3 응답(`serviceClass == null`)에서 경춘선 EXPRESS 승차를 ITX-청춘으로 폴백 식별한다.
const String itxCheongchunLineId = 'line-54a7b980b7c3';

/// 승차 구간의 ITX-청춘 여부. 서버가 명시한 `serviceClass`를 최우선으로 쓰고,
/// 구버전 응답(`serviceClass == null`)만 경춘선 EXPRESS로 폴백한다.
bool isItxCheongchunRideLeg(JourneyRideLeg leg) => switch (leg.serviceClass) {
  JourneyServiceClass.itxCheongchun => true,
  JourneyServiceClass.subway => false,
  null =>
    leg.lineId == itxCheongchunLineId &&
        leg.servicePattern == JourneyServicePattern.express,
};

/// 역 ID를 화면에 보일 역 이름으로 바꾼다.
typedef JourneyStationNameLookup = String Function(String stationId);

/// 길찾기 결과 화면이 그리는 표시 값. 서버 응답(Journey V3)에 있는 값만 쓴다.
class JourneyResultViewModel {
  const JourneyResultViewModel._({
    required this.summary,
    required this.segments,
    required this.timeline,
    required this.firstBoardingTime,
    required this.basisLabel,
    required this.l10n,
  });

  /// [basis]는 서버가 검색에 쓴 기준 시각(`effectiveDepartureTime`)이다. 막차처럼
  /// 앱이 기준 시각을 받지 못한 검색은 null이고, 그러면 기준 시각 줄과 열차의 남은
  /// 분을 만들지 않는다.
  factory JourneyResultViewModel.fromJourney(
    Journey journey, {
    required JourneyStationNameLookup stationName,
    DateTime? basis,
    AppLocalizations? l10n,
  }) {
    final t = l10n ?? _koL10n;
    final departure =
        journey.realtimeDepartureTime ?? journey.plannedDepartureTime;
    final arrival = journey.realtimeArrivalTime ?? journey.plannedArrivalTime;
    final segments = <JourneyResultSegment>[];
    final timeline = <JourneyTimelineNode>[];
    final legs = journey.legs;
    for (var index = 0; index < legs.length; index++) {
      switch (legs[index]) {
        case JourneyEntryLeg(:final fromStationId, :final durationSeconds):
          segments.add(
            JourneyResultSegment._walk(
              JourneyResultSegmentKind.entry,
              durationSeconds,
            ),
          );
          timeline.add(
            JourneyDepartureNode._(
              legIndex: index,
              stationName: stationName(fromStationId),
              departureTime: kstTime(departure),
              walkLabel: t.journeyWalkToPlatform(
                _minutesLabel(durationSeconds, l10n: t),
              ),
              l10n: t,
            ),
          );
        case final JourneyRideLeg leg:
          final node = JourneyRideNode._fromLeg(
            index,
            leg,
            stationName,
            basis: basis,
            l10n: t,
          );
          segments.add(JourneyResultSegment._ride(node));
          timeline.add(node);
        case final JourneyTransferLeg leg:
          segments.add(
            JourneyResultSegment._walk(
              JourneyResultSegmentKind.transfer,
              leg.durationSeconds,
            ),
          );
          timeline.add(
            JourneyTransferNode._(
              legIndex: index,
              stationName: stationName(leg.fromStationId),
              walkMinutesLabel: _minutesLabel(leg.durationSeconds, l10n: t),
              waitSeconds: _transferWaitSeconds(legs, index),
              leg: leg,
              l10n: t,
            ),
          );
        case JourneyExitLeg(:final fromStationId, :final durationSeconds):
          segments.add(
            JourneyResultSegment._walk(
              JourneyResultSegmentKind.exit,
              durationSeconds,
            ),
          );
          timeline.add(
            JourneyArrivalNode._(
              legIndex: index,
              stationName: stationName(fromStationId),
              arrivalTime: kstTime(arrival),
              walkLabel: t.journeyWalkToExit(
                _minutesLabel(durationSeconds, l10n: t),
              ),
              l10n: t,
            ),
          );
      }
    }
    final firstBoarding = switch (legs
        .whereType<JourneyRideLeg>()
        .firstOrNull) {
      final JourneyRideLeg ride => _effectiveDeparture(ride),
      null => departure,
    };
    return JourneyResultViewModel._(
      summary: JourneyResultSummary._(
        durationMinutes: _minutes(journey.durationSeconds),
        departure: departure,
        arrival: arrival,
        transferLabel: journeyTransferLabel(journey.transferCount, l10n: t),
        fareLabel: journeyFareLabel(journey.fare, l10n: t),
        isStairFree: journey.accessibility.stairFree,
        longTransferLabel: journeyLongTransferWalkBadgeLabel(journey, l10n: t),
        l10n: t,
      ),
      segments: List.unmodifiable(segments),
      timeline: List.unmodifiable(timeline),
      firstBoardingTime: firstBoarding,
      basisLabel: switch (basis) {
        final DateTime value => _basisLabel(value, firstBoarding, l10n: t),
        null => null,
      },
      l10n: t,
    );
  }

  final JourneyResultSummary summary;
  final List<JourneyResultSegment> segments;
  final List<JourneyTimelineNode> timeline;
  final AppLocalizations l10n;

  /// 첫 열차의 출발 시각(실시간 ?? 계획). `다음열차`는 이 시각 1분 뒤로 다시 찾는다.
  final DateTime firstBoardingTime;

  /// `오전 12:36 기준 (출발 대기 4시간 35분)`. 기준 시각이 없으면 null이다.
  final String? basisLabel;

  /// 구간 막대 전체를 읽는 Semantics 라벨.
  String get segmentsSemanticsLabel {
    final parts = segments.map(
      (segment) => switch (segment.kind) {
        JourneyResultSegmentKind.entry || JourneyResultSegmentKind.exit =>
          l10n.journeyWalkSegment(segment.minutesLabelWith(l10n)),
        JourneyResultSegmentKind.ride => l10n.journeyRideSegmentSemantics(
          journeyLineName(segment.lineId!, l10n: l10n),
          segment.boardingStationName!,
          segment.departureTime!,
          segment.minutesLabelWith(l10n),
        ),
        JourneyResultSegmentKind.transfer => l10n.journeyTransferWalkSegment(
          segment.minutesLabelWith(l10n),
        ),
      },
    );
    return l10n.journeySegmentsSemantics(parts.join(', '));
  }
}

String _basisLabel(
  DateTime basis,
  DateTime firstBoarding, {
  AppLocalizations? l10n,
}) {
  final t = l10n ?? _koL10n;
  final waitSeconds = firstBoarding.difference(basis).inSeconds;
  final label = t.journeyBasisLabel(kstClockOf(t, basis));
  if (waitSeconds < Duration.secondsPerMinute) return label;
  return '$label ${t.journeyBasisWait(journeyDurationLabel(_minutes(waitSeconds), l10n: t))}';
}

DateTime _effectiveDeparture(JourneyRideLeg leg) =>
    leg.realtimeDepartureTime ?? leg.plannedDepartureTime;

DateTime _effectiveArrival(JourneyRideLeg leg) =>
    leg.realtimeArrivalTime ?? leg.plannedArrivalTime;

/// 환승 대기: 다음 열차 출발 − 앞 열차 도착 − 환승 도보. 서버 RAPTOR가 환승
/// 여유를 계산하는 식과 같다(backend `RouteTimetableRaptorPlanner`의 connection
/// slack). 앞뒤가 탑승이 아니면 계산하지 않는다.
int? _transferWaitSeconds(List<JourneyLeg> legs, int transferIndex) {
  if (transferIndex == 0 || transferIndex + 1 >= legs.length) return null;
  final (previous, next) = (legs[transferIndex - 1], legs[transferIndex + 1]);
  if (previous is! JourneyRideLeg || next is! JourneyRideLeg) return null;
  final transfer = legs[transferIndex] as JourneyTransferLeg;
  return _effectiveDeparture(
        next,
      ).difference(_effectiveArrival(previous)).inSeconds -
      transfer.durationSeconds;
}

class JourneyResultSummary {
  const JourneyResultSummary._({
    required this.durationMinutes,
    required this.departure,
    required this.arrival,
    required this.transferLabel,
    required this.fareLabel,
    required this.isStairFree,
    required this.longTransferLabel,
    required this.l10n,
  });

  final int durationMinutes;

  /// 실시간 ?? 계획 출발·도착 시각.
  final DateTime departure;
  final DateTime arrival;
  final String transferLabel;
  final String? fareLabel;
  final bool isStairFree;

  /// 긴 환승(360초 이상)이 있으면 `긴 환승 · 도보 N분`, 없으면 null이다.
  final String? longTransferLabel;
  final AppLocalizations l10n;

  /// `2시간 17분`, 1시간 미만이면 `45분`.
  String get durationLabel => journeyDurationLabel(durationMinutes, l10n: l10n);

  /// 숫자와 단위 쌍. 숫자만 크게 그리고 단위는 작게 그린다.
  List<(String, String)> get durationParts =>
      journeyDurationParts(durationMinutes, l10n: l10n);

  /// `HH:mm` 도착 시각(공유 문구용).
  String get arrivalTime => kstTime(arrival);

  /// `오전 5:11 - 오전 7:28`.
  String get timesLabel =>
      '${kstClockOf(l10n, departure)} - ${kstClockOf(l10n, arrival)}';

  String get semanticsLabel => [
    l10n.journeySummaryDuration(durationLabel),
    l10n.journeySummaryDepart(kstSpokenClockOf(l10n, departure)),
    l10n.journeySummaryArrive(kstSpokenClockOf(l10n, arrival)),
    transferLabel,
    ?fareLabel,
    ?longTransferLabel,
  ].join(', ');
}

enum JourneyResultSegmentKind { entry, ride, transfer, exit }

class JourneyResultSegment {
  const JourneyResultSegment._walk(this.kind, this.seconds)
    : lineId = null,
      lineMarkLabel = null,
      departureTime = null,
      boardingStationName = null;

  JourneyResultSegment._ride(JourneyRideNode node)
    : kind = JourneyResultSegmentKind.ride,
      seconds = node.rideSeconds,
      lineId = node.lineId,
      lineMarkLabel = stationLineBadgeText(node.lineName),
      departureTime = node.departureTime,
      boardingStationName = node.boardingStationName;

  final JourneyResultSegmentKind kind;
  final int seconds;
  final String? lineId;

  /// 막대 안 흰 원의 노선 약칭(`1`, `수인분당`). 탑승 구간만 있다.
  final String? lineMarkLabel;

  /// 막대 위 출발 시각(`05:11`). 탑승 구간만 있다.
  final String? departureTime;

  /// 막대 아래 승차역 이름. 탑승 구간만 있다.
  final String? boardingStationName;

  String get minutesLabel => _minutesLabel(seconds);

  String minutesLabelWith(AppLocalizations l10n) =>
      _minutesLabel(seconds, l10n: l10n);
}

sealed class JourneyTimelineNode {
  const JourneyTimelineNode(this.legIndex);

  /// 이 노드가 그리는 `Journey.legs`의 위치.
  final int legIndex;
}

final class JourneyDepartureNode extends JourneyTimelineNode {
  const JourneyDepartureNode._({
    required int legIndex,
    required this.stationName,
    required this.departureTime,
    required this.walkLabel,
    required this.l10n,
  }) : super(legIndex);

  final String stationName;
  final String departureTime;
  final String walkLabel;
  final AppLocalizations l10n;

  String get stationHeading =>
      localizedStationNameWithSuffix(l10n, stationName);

  String get semanticsLabel =>
      l10n.journeyDepartureNodeSemantics(stationName, departureTime, walkLabel);
}

final class JourneyRideNode extends JourneyTimelineNode {
  const JourneyRideNode._({
    required int legIndex,
    required this.lineId,
    required this.lineName,
    required this.directionLabel,
    required this.departureTime,
    required this.arrivalTime,
    required this.isExpress,
    required this.isItxCheongchun,
    required this.carDoorLines,
    required this.carDoorSemanticsLabel,
    required this.stopCount,
    required this.rideMinutes,
    required this.intermediateStops,
    required this.boardingStationId,
    required this.alightingStationId,
    required this.boardingStationName,
    required this.alightingStationName,
    required this.boardingPlatformGaps,
    required this.alightingPlatformGaps,
    required this.rideSeconds,
    required this.remainingMinutes,
    required this.l10n,
  }) : super(legIndex);

  factory JourneyRideNode._fromLeg(
    int legIndex,
    JourneyRideLeg leg,
    JourneyStationNameLookup stationName, {
    required DateTime? basis,
    required AppLocalizations l10n,
  }) {
    final departure = _effectiveDeparture(leg);
    final arrival = _effectiveArrival(leg);
    final rideSeconds = arrival.difference(departure).inSeconds;
    final doors = leg.alightingCarDoors.take(2).toList(growable: false);
    final stops = leg.stops;
    final realtimeDeparture = leg.realtimeDepartureTime;
    return JourneyRideNode._(
      legIndex: legIndex,
      lineId: leg.lineId,
      lineName: journeyLineName(leg.lineId, l10n: l10n),
      directionLabel: leg.directionStationId.isEmpty
          ? null
          : l10n.realtimeDirectionToward(
              localizedStationNameWithSuffix(
                l10n,
                stationName(leg.directionStationId),
              ),
            ),
      departureTime: kstTime(departure),
      arrivalTime: kstTime(arrival),
      isExpress: leg.servicePattern == JourneyServicePattern.express,
      isItxCheongchun: isItxCheongchunRideLeg(leg),
      carDoorLines: List.unmodifiable(
        doors.map(
          (door) =>
              '${_carDoorPrefix(door.targetFacilityType, l10n)}: '
              '${door.carNumber}-${door.doorNumber}',
        ),
      ),
      carDoorSemanticsLabel: doors.isEmpty
          ? null
          : doors
                .map(
                  (door) => l10n.journeyCarDoorSemantic(
                    _carDoorSemanticsPrefix(door.targetFacilityType, l10n),
                    door.carNumber.toString(),
                    door.doorNumber.toString(),
                  ),
                )
                .join(', '),
      stopCount: stops.length - 1,
      rideMinutes: _minutes(rideSeconds),
      intermediateStops: List.unmodifiable(
        stops
            .sublist(1, stops.length - 1)
            .map(
              (stop) => JourneyIntermediateStop._(
                name: stationName(stop.stationId),
                time: switch (stop.realtimeArrivalTime ??
                    stop.plannedArrivalTime ??
                    stop.realtimeDepartureTime ??
                    stop.plannedDepartureTime) {
                  final DateTime time => kstTime(time),
                  null => null,
                },
                l10n: l10n,
              ),
            ),
      ),
      boardingStationId: leg.fromStationId,
      alightingStationId: leg.toStationId,
      boardingStationName: stationName(leg.fromStationId),
      alightingStationName: stationName(leg.toStationId),
      boardingPlatformGaps: leg.boardingPlatformGaps,
      alightingPlatformGaps: leg.alightingPlatformGaps,
      rideSeconds: rideSeconds,
      remainingMinutes: switch ((realtimeDeparture, basis)) {
        (final DateTime realtime, final DateTime from)
            when !realtime.isBefore(from) =>
          _minutes(realtime.difference(from).inSeconds),
        _ => null,
      },
      l10n: l10n,
    );
  }

  final String lineId;
  final String lineName;

  /// `○○역 방면`. 서버가 방면 역을 주지 않으면 null이다.
  final String? directionLabel;
  final String departureTime;

  /// 하차역 도착 시각(`HH:mm`).
  final String arrivalTime;
  final bool isExpress;

  /// 경춘선 EXPRESS 승차를 ITX-청춘으로 표시한다.
  final bool isItxCheongchun;

  /// 칸-문 안내 줄(`빠른 환승: 3-2`, `엘리베이터 가까운 문: 4-1`). 서버 순서 앞 2개.
  final List<String> carDoorLines;

  /// 칸-문 안내의 스크린리더 문구(`빠른 환승 3호차 2번 문`).
  final String? carDoorSemanticsLabel;
  final int stopCount;
  final int rideMinutes;
  final List<JourneyIntermediateStop> intermediateStops;
  final String boardingStationId;
  final String alightingStationId;
  final String boardingStationName;
  final String alightingStationName;
  final List<JourneyPlatformGap> boardingPlatformGaps;
  final List<JourneyPlatformGap> alightingPlatformGaps;

  /// (실시간 도착 ?? 계획 도착) − (실시간 출발 ?? 계획 출발).
  final int rideSeconds;

  /// 서버가 실시간 출발을 준 열차만 기준 시각부터 출발까지 남은 분이 있다.
  final int? remainingMinutes;
  final AppLocalizations l10n;

  String get boardingHeading =>
      localizedStationNameWithSuffix(l10n, boardingStationName);

  String get alightingHeading =>
      localizedStationNameWithSuffix(l10n, alightingStationName);

  /// 열차 카드의 남은 분(`11분`).
  String? get remainingLabel => switch (remainingMinutes) {
    final int minutes => l10n.journeyMinutesLabel(minutes),
    null => null,
  };

  String get trainSemanticsLabel => [
    l10n.journeyTrainDepartureSemantics(departureTime),
    if (remainingLabel case final remaining?)
      l10n.journeyRemainingSuffix(remaining),
  ].join(', ');

  String get stopToggleLabel =>
      l10n.journeyStopCountWithMinutes(stopCount, rideMinutes);

  String get semanticsLabel => [
    [
      lineName,
      if (isItxCheongchun)
        l10n.serviceClassItxCheongchun
      else if (isExpress)
        l10n.journeyExpressBadge,
      ?directionLabel,
      l10n.journeyBoardingWord,
    ].join(' '),
    l10n.journeyDepartureTimeShort(departureTime),
    ?carDoorSemanticsLabel,
    l10n.journeyStopCount(stopCount),
    l10n.journeyRideMinutes(rideMinutes),
  ].join(', ');
}

final class JourneyTransferNode extends JourneyTimelineNode {
  const JourneyTransferNode._({
    required int legIndex,
    required this.stationName,
    required this.walkMinutesLabel,
    required this.waitSeconds,
    required this.leg,
    required this.l10n,
  }) : super(legIndex);

  final String stationName;
  final String walkMinutesLabel;

  /// 다음 열차 출발 − 앞 열차 도착 − 환승 도보(초). 앞뒤가 탑승이 아니면 null이다.
  final int? waitSeconds;

  /// 역 밖 환승 배지·재승차 안내가 읽는 원본 환승 구간.
  final JourneyTransferLeg leg;
  final AppLocalizations l10n;

  String get walkLabel => l10n.journeyWalkLabel(walkMinutesLabel);

  /// 환승 도보가 긴 환승 기준(360초 = 6분 이상)에 해당하는지.
  bool get isLongTransfer => isLongTransferWalkSeconds(leg.durationSeconds);

  /// `환승 대기 3분`. 대기가 1분 미만이거나 앞뒤가 탑승이 아니면 null이다.
  String? get waitLabel => switch (waitSeconds) {
    final int seconds when seconds >= Duration.secondsPerMinute =>
      l10n.journeyTransferWait(
        journeyDurationLabel(_minutes(seconds), l10n: l10n),
      ),
    _ => null,
  };

  String get semanticsLabel => [
    l10n.journeyStationTransferSemantics(stationName),
    walkLabel,
    if (isLongTransfer) l10n.journeyLongTransferBadge,
    ?waitLabel,
  ].join(', ');
}

final class JourneyArrivalNode extends JourneyTimelineNode {
  const JourneyArrivalNode._({
    required int legIndex,
    required this.stationName,
    required this.arrivalTime,
    required this.walkLabel,
    required this.l10n,
  }) : super(legIndex);

  final String stationName;
  final String arrivalTime;
  final String walkLabel;
  final AppLocalizations l10n;

  String get stationHeading =>
      localizedStationNameWithSuffix(l10n, stationName);

  String get semanticsLabel =>
      l10n.journeyArrivalNodeSemantics(stationName, arrivalTime, walkLabel);
}

class JourneyIntermediateStop {
  const JourneyIntermediateStop._({
    required this.name,
    required this.time,
    required this.l10n,
  });

  final String name;

  /// 서버가 시각을 하나도 주지 않은 정차역이면 null이다.
  final String? time;
  final AppLocalizations l10n;

  String get heading => localizedStationNameWithSuffix(l10n, name);
}

/// 결과 탭의 기준. 서버 대표 묶음(`alternativeCategories`)과 같은 순서다.
enum JourneyCriterion { fastest, fewestTransfers, stairFree }

/// 기준 탭 하나. 상용 지하철 서비스의 `최단시간`·`최소환승` 탭처럼 기준마다 한
/// 탭이고, 탭은 그 기준을 대표하는 서버 여정 하나를 가리킨다.
class JourneyCriterionTab {
  const JourneyCriterionTab._(this.criterion, this.journeyId, this._label);

  final JourneyCriterion criterion;
  final String journeyId;
  final String _label;

  String get label => _label;
}

/// 계단 표시(계단 없는 경로 라벨, 계단 상태 안내)가 필요한 검색인지(#441 QA).
/// 계단 없는 경로가 필요한 이동 프로필(NO_STAIRS·STEP_FREE)이거나 계단 없는 경로를
/// 요청한 검색만 해당한다. 상용 지하철 서비스도 계단회피를 사용자가 고르는 길찾기
/// 옵션으로만 보여 주므로, 일반·느린 걸음 사용자에게는 계단 표시를 하지 않는다.
bool journeyShowsStairStatus(JourneyRequestPolicy policy) =>
    policy.constraintMode == ConstraintMode.requireStepFree ||
    policy.mobilityProfile == MobilityProfile.noStairs ||
    policy.mobilityProfile == MobilityProfile.stepFree;

/// 서버 여정에서 기준 탭을 만든다. 모든 여정에 대표 묶음(`alternativeCategories`,
/// backend #471)이 있으면 묶음을 대표하는 여정을 쓴다. 묶음이 없는 응답(프로필
/// 검색 등)은 소요시간이 가장 짧은 여정, 환승이 가장 적은 여정, 계단 없는 첫
/// 여정이라는 사실로 고른다. 최저요금은 서버 묶음이 없어 만들지 않는다.
/// [showStairStatus]가 false면 계단 없는 경로 탭을 만들지 않는다.
List<JourneyCriterionTab> journeyCriterionTabs(
  List<Journey> journeys, {
  required bool showStairStatus,
  AppLocalizations? l10n,
}) {
  if (journeys.isEmpty) return const [];
  final t = l10n ?? _koL10n;
  final criteria = [
    JourneyCriterion.fastest,
    JourneyCriterion.fewestTransfers,
    if (showStairStatus) JourneyCriterion.stairFree,
  ];
  final grouped = journeys.every(
    (journey) => journey.alternativeCategories != null,
  );
  Journey? pick(JourneyCriterion criterion) => grouped
      ? journeys
            .where(
              (journey) => journey.alternativeCategories!.contains(
                _categoryOf(criterion),
              ),
            )
            .firstOrNull
      : _factualPick(journeys, criterion);
  return List.unmodifiable([
    for (final criterion in criteria)
      if (pick(criterion) case final journey?)
        JourneyCriterionTab._(criterion, journey.journeyId, switch (criterion) {
          JourneyCriterion.fastest => t.journeyCriterionFastest,
          JourneyCriterion.fewestTransfers => t.journeyCriterionFewestTransfers,
          JourneyCriterion.stairFree => t.journeyCriterionStairFree,
        }),
  ]);
}

JourneyAlternativeCategory _categoryOf(JourneyCriterion criterion) =>
    switch (criterion) {
      JourneyCriterion.fastest => JourneyAlternativeCategory.fastest,
      JourneyCriterion.fewestTransfers =>
        JourneyAlternativeCategory.fewestTransfers,
      JourneyCriterion.stairFree => JourneyAlternativeCategory.stairFree,
    };

Journey? _factualPick(List<Journey> journeys, JourneyCriterion criterion) =>
    switch (criterion) {
      JourneyCriterion.fastest => journeys.reduce(
        (best, next) =>
            next.durationSeconds < best.durationSeconds ? next : best,
      ),
      JourneyCriterion.fewestTransfers => journeys.reduce(
        (best, next) => next.transferCount < best.transferCount ? next : best,
      ),
      JourneyCriterion.stairFree =>
        journeys
            .where((journey) => journey.accessibility.stairFree)
            .firstOrNull,
    };

enum JourneyStairStatusNoticeKind { stairFreeNotFound }

/// 출발역 실시간 엘리베이터 고장 안내 코드(backend `JourneyCandidate.Accessibility`).
const String journeyReasonOriginElevatorOutOfService =
    'ORIGIN_ELEVATOR_OUT_OF_SERVICE';

/// 도착역 실시간 엘리베이터 고장 안내 코드(backend `JourneyCandidate.Accessibility`).
const String journeyReasonDestinationElevatorOutOfService =
    'DESTINATION_ELEVATOR_OUT_OF_SERVICE';

enum JourneyElevatorOutageScope { origin, destination, both }

/// 경로 출발·도착역 실시간 엘리베이터 점검 안내.
class JourneyElevatorOutageNotice {
  const JourneyElevatorOutageNotice._({
    required this.scope,
    required this.title,
    required this.body,
  });

  final JourneyElevatorOutageScope scope;
  final String title;
  final String body;

  String get semanticsLabel => '$title. $body';
}

/// 서버 `journey.accessibility.reasonCodes`에 담긴 출발·도착역 실시간 엘리베이터
/// 고장 코드를 사용자 안내로 바꾼다. 해당 코드가 없으면 `null`을 반환한다.
JourneyElevatorOutageNotice? journeyElevatorOutageNotice(
  List<String> reasonCodes, {
  AppLocalizations? l10n,
}) {
  final originOut = reasonCodes.contains(
    journeyReasonOriginElevatorOutOfService,
  );
  final destinationOut = reasonCodes.contains(
    journeyReasonDestinationElevatorOutOfService,
  );
  if (!originOut && !destinationOut) {
    return null;
  }
  final t = l10n ?? _koL10n;
  if (originOut && destinationOut) {
    return JourneyElevatorOutageNotice._(
      scope: JourneyElevatorOutageScope.both,
      title: t.journeyElevatorOutageBothTitle,
      body: t.journeyElevatorOutageBody,
    );
  }
  if (originOut) {
    return JourneyElevatorOutageNotice._(
      scope: JourneyElevatorOutageScope.origin,
      title: t.journeyElevatorOutageOriginTitle,
      body: t.journeyElevatorOutageBody,
    );
  }
  return JourneyElevatorOutageNotice._(
    scope: JourneyElevatorOutageScope.destination,
    title: t.journeyElevatorOutageDestinationTitle,
    body: t.journeyElevatorOutageBody,
  );
}

/// 경로 후보 위에 두는 계단 상태 안내 한 줄(#441).
class JourneyStairStatusNotice {
  const JourneyStairStatusNotice._(this.kind, this.title, this.body);

  final JourneyStairStatusNoticeKind kind;
  final String title;
  final String body;

  String get semanticsLabel => '$title. $body';
}

/// 서버의 계단 없는 대안 결과(backend #471 `JourneyStairFreeAlternative`)를
/// 안내로 바꾼다. 계단 없는 경로가 실제로 없다고 확인된 경우(NOT_FOUND)만
/// 알린다. 확인되지 않은 것(계단 정보 없음, 엘리베이터 운행 여부 미관측)은
/// 상용 지하철 서비스처럼 아무 말도 하지 않는다(#443 QA).
List<JourneyStairStatusNotice> journeyStairStatusNotices(
  JourneyStairFreeAlternative? alternative, {
  AppLocalizations? l10n,
}) {
  if (alternative == null) return const [];
  final t = l10n ?? _koL10n;
  return List.unmodifiable([
    if (alternative.status == JourneyStairFreeAlternativeStatus.notFound)
      JourneyStairStatusNotice._(
        JourneyStairStatusNoticeKind.stairFreeNotFound,
        t.journeyStairFreeUnavailableTitle,
        t.journeyStairFreeUnavailableBody,
      ),
  ]);
}

/// 실패 화면 문구. 서버 처분의 `canonicalKoreanCopy`를 쓰되, 모바일이 문구를
/// 갖는 처분(`mobileResourceKey`)은 모바일 문구와 다음 행동을 쓴다.
class JourneyFailureCopy {
  const JourneyFailureCopy._({
    required this.message,
    this.detail,
    this.offersStandardRoutes = false,
  });

  final String message;
  final String? detail;

  /// 계단 여부를 표시한 일반 경로 검색을 행동으로 줄지.
  final bool offersStandardRoutes;
}

/// 계단 없는 경로만 요청했을 때 서버가 주는 422
/// `ACCESSIBILITY_CONSTRAINT_UNSATISFIED`의 모바일 문구 키.
const _accessibilityConstraintUnsatisfiedResourceKey =
    'journeyErrorAccessibilityConstraintUnsatisfied';

final journeyAllJourneysExcludedFailureCopy = JourneyFailureCopy._(
  message: _koL10n.journeyFailureExcludedLines,
);

JourneyFailureCopy journeyExcludedLinesFailureCopy([AppLocalizations? l10n]) {
  return JourneyFailureCopy._(
    message: (l10n ?? _koL10n).journeyFailureExcludedLines,
  );
}

JourneyFailureCopy journeyFailureCopy(
  JourneyErrorDisposition? disposition, {
  AppLocalizations? l10n,
}) {
  final t = l10n ?? _koL10n;
  if (disposition == null) {
    return JourneyFailureCopy._(message: t.journeyFailureDefault);
  }
  if (disposition.mobileResourceKey ==
      _accessibilityConstraintUnsatisfiedResourceKey) {
    return JourneyFailureCopy._(
      message: t.journeyFailureStairFree,
      detail: t.journeyFailureStairFreeDetail,
      offersStandardRoutes: true,
    );
  }
  return JourneyFailureCopy._(
    message: _journeyFailureMessageOf(t, disposition),
  );
}

String _journeyFailureMessageOf(
  AppLocalizations l10n,
  JourneyErrorDisposition disposition,
) {
  final key = disposition.mobileResourceKey;
  if (key == 'journeyErrorInvalidJourneyRequest' &&
      disposition.operation == 'searchStationTimetables') {
    return l10n.journeyErrorInvalidStationTimetableRequest;
  }
  return switch (key) {
    'journeyErrorInvalidJourneyRequest' =>
      l10n.journeyErrorInvalidJourneyRequest,
    'journeyErrorStationNotFound' => l10n.journeyErrorStationNotFound,
    'journeyErrorRouteNotFound' => l10n.journeyErrorRouteNotFound,
    'journeyErrorRoutingBundleUnavailable' =>
      l10n.journeyErrorRoutingBundleUnavailable,
    'journeyErrorRoutingBundleStale' => l10n.journeyErrorRoutingBundleStale,
    'journeyErrorTimetableUnavailable' => l10n.journeyErrorTimetableUnavailable,
    'journeyErrorTimetableStale' => l10n.journeyErrorTimetableStale,
    'journeyErrorRealtimeRequiredUnavailable' =>
      l10n.journeyErrorRealtimeRequiredUnavailable,
    'journeyErrorRoutingIdentityMismatch' =>
      l10n.journeyErrorRoutingIdentityMismatch,
    'journeyErrorFacilityStatusUnavailable' =>
      l10n.journeyErrorFacilityStatusUnavailable,
    'journeyErrorRouteServiceUnavailable' =>
      l10n.journeyErrorRouteServiceUnavailable,
    'journeyErrorJourneySearchTimeout' => l10n.journeyErrorJourneySearchTimeout,
    'journeyErrorRouteSessionRequired' => l10n.journeyErrorRouteSessionRequired,
    'journeyErrorRouteRateLimited' => l10n.journeyErrorRouteRateLimited,
    'journeyErrorStationLineNotFound' => l10n.journeyErrorStationLineNotFound,
    'journeyErrorTimetableNotCovered' => l10n.journeyErrorTimetableNotCovered,
    'journeyErrorTimetableIdentityMismatch' =>
      l10n.journeyErrorTimetableIdentityMismatch,
    'journeyErrorInvalidTemporalQuery' => l10n.journeyErrorInvalidTemporalQuery,
    'journeyErrorTemporalWindowTooLarge' =>
      l10n.journeyErrorTemporalWindowTooLarge,
    'journeyErrorNoServiceInDepartureWindow' =>
      l10n.journeyErrorNoServiceInDepartureWindow,
    'journeyErrorNoRouteArrivingByDeadline' =>
      l10n.journeyErrorNoRouteArrivingByDeadline,
    'journeyErrorNoLastConnection' => l10n.journeyErrorNoLastConnection,
    'journeyErrorRealtimeNotApplicableToTemporalQuery' =>
      l10n.journeyErrorRealtimeNotApplicableToTemporalQuery,
    'journeyErrorTemporalQueryTooComplex' =>
      l10n.journeyErrorTemporalQueryTooComplex,
    'journeyErrorRaptorFrontierCapacityExceeded' =>
      l10n.journeyErrorRaptorFrontierCapacityExceeded,
    'journeyErrorJourneyProfileTimeout' =>
      l10n.journeyErrorJourneyProfileTimeout,
    'journeyErrorInvalidJourneySessionRequest' =>
      l10n.journeyErrorInvalidJourneySessionRequest,
    'journeyErrorRouteSessionAttestationRejected' =>
      l10n.journeyErrorRouteSessionAttestationRejected,
    'journeyErrorRouteSessionAttestationUnavailable' =>
      l10n.journeyErrorRouteSessionAttestationUnavailable,
    _ => disposition.canonicalKoreanCopy,
  };
}

/// 숫자와 단위 쌍(`[('2', '시간'), ('17', '분')]`). 1시간 미만은 분만, 정시는
/// 시간만 쓴다.
List<(String, String)> journeyDurationParts(
  int minutes, {
  AppLocalizations? l10n,
}) {
  final t = l10n ?? _koL10n;
  final hours = minutes ~/ Duration.minutesPerHour;
  final rest = minutes % Duration.minutesPerHour;
  return [
    if (hours > 0) ('$hours', t.durationHoursUnit),
    if (rest > 0 || hours == 0) ('$rest', t.durationMinutesUnit),
  ];
}

/// `2시간 17분`, `45분`, `1시간`.
String journeyDurationLabel(int minutes, {AppLocalizations? l10n}) =>
    journeyDurationParts(
      minutes,
      l10n: l10n,
    ).map((part) => '${part.$1}${part.$2}').join(' ');

String journeyTransferLabel(int transferCount, {AppLocalizations? l10n}) {
  final t = l10n ?? _koL10n;
  return transferCount == 0
      ? t.journeyTransferNone
      : t.journeyTransferCount(transferCount);
}

/// 성인 카드 운임(`2,850원`). 서버가 운임을 제공하지 않으면 null이다.
String? journeyFareLabel(JourneyFare fare, {AppLocalizations? l10n}) {
  final won = fare.adultCardWon;
  if (fare.status != JourneyFareStatus.available || won == null) return null;
  return (l10n ?? _koL10n).journeyFareCard(_groupThousands(won));
}

final _lineIdPrefixPattern = RegExp(r'^line-|^seoul-|^korail-');

/// 노선 ID를 사용자에게 보일 노선명으로 바꾼다. 모르는 ID는 원시 값을 노출하지
/// 않고 `노선`으로 대체한다.
String journeyLineName(String lineId, {AppLocalizations? l10n}) {
  final trimmed = lineId.trim();
  if (trimmed.isEmpty) return '';
  final t = l10n ?? _koL10n;
  if (localizedOfficialLineNameForId(t, trimmed) case final localized?) {
    return localized;
  }
  final clean = trimmed.replaceAll(_lineIdPrefixPattern, '');
  if (int.tryParse(clean) != null) return t.journeyLineNumber(clean);
  final key =
      journeyLineCanonicalKey(trimmed) ?? journeyLineCanonicalKey(clean);
  if (key != null) {
    if (journeyLineLabelForKey(key, l10n: t) case final label?) return label;
  }
  return t.journeyLineUnknown;
}

int _minutes(int seconds) => (seconds + 59) ~/ 60;

String _minutesLabel(int seconds, {AppLocalizations? l10n}) =>
    (l10n ?? _koL10n).journeyMinutesLabel(_minutes(seconds));

String _groupThousands(int value) {
  final digits = value.toString();
  final buffer = StringBuffer();
  for (var index = 0; index < digits.length; index++) {
    if (index > 0 && (digits.length - index) % 3 == 0) buffer.write(',');
    buffer.write(digits[index]);
  }
  return buffer.toString();
}

String _carDoorPrefix(
  AlightingTargetFacilityType type,
  AppLocalizations l10n,
) => switch (type) {
  AlightingTargetFacilityType.transfer => l10n.journeyCarDoorPrefixTransfer,
  AlightingTargetFacilityType.elevator => l10n.journeyCarDoorPrefixElevator,
  AlightingTargetFacilityType.escalator => l10n.journeyCarDoorPrefixEscalator,
  AlightingTargetFacilityType.stair => l10n.journeyCarDoorPrefixStair,
  AlightingTargetFacilityType.wheelchairLift =>
    l10n.journeyCarDoorPrefixWheelchairLift,
};

String _carDoorSemanticsPrefix(
  AlightingTargetFacilityType type,
  AppLocalizations l10n,
) => switch (type) {
  AlightingTargetFacilityType.transfer =>
    l10n.journeyCarDoorSemanticPrefixTransfer,
  AlightingTargetFacilityType.elevator =>
    l10n.journeyCarDoorSemanticPrefixElevator,
  AlightingTargetFacilityType.escalator =>
    l10n.journeyCarDoorSemanticPrefixEscalator,
  AlightingTargetFacilityType.stair => l10n.journeyCarDoorSemanticPrefixStair,
  AlightingTargetFacilityType.wheelchairLift =>
    l10n.journeyCarDoorSemanticPrefixWheelchairLift,
};
