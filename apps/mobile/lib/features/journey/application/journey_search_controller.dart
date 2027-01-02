import 'dart:async';
import 'dart:math';
import 'package:flutter/foundation.dart';

import '../../../core/format/date_time_labels.dart';
import '../../../generated/journey_v3/journey_v3_contract.dart';
import '../journey_session_provider.dart';
import '../domain/journey_profile_models.dart';
import '../domain/journey_repository.dart';
import '../domain/journey_line_options.dart';

export '../domain/journey_profile_models.dart';
export '../journey_session_provider.dart'
    show JourneySessionProvider, JourneyV3IntegrityAttestor;

typedef JourneyExpiryTimerFactory =
    Timer Function(Duration duration, void Function() callback);

typedef JourneyNonFatalErrorReporter =
    FutureOr<void> Function(Object error, StackTrace stackTrace);

enum JourneySearchStatus { idle, searching, success, failure }

enum JourneySearchFailure {
  sessionUnavailable,
  sessionRejected,
  sessionExpired,
  requestRejected,
  unavailable,
  protocol,
  allJourneysExcluded,
}

class _AllJourneysExcludedFailure implements Exception {
  const _AllJourneysExcludedFailure();
}

@immutable
class JourneySelectedSnapshot {
  JourneySelectedSnapshot.fromResponse(
    JourneySearchSuccess response,
    Journey selected,
  ) : contractVersion = response.contractVersion,
      requestId = response.requestId,
      queryId = response.queryId,
      calculatedAt = response.calculatedAt,
      validUntil = response.validUntil,
      effectiveDepartureTime = response.effectiveDepartureTime,
      serviceDate = JourneyDate.parse(response.serviceDate.toString()),
      serviceTimezone = response.serviceTimezone,
      sourceIdentity = JourneySourceIdentity(
        routeBundleId: response.sourceIdentity.routeBundleId,
        routeBundleSha256: response.sourceIdentity.routeBundleSha256,
        timetableSnapshotId: response.sourceIdentity.timetableSnapshotId,
        accessibilitySnapshotId:
            response.sourceIdentity.accessibilitySnapshotId,
        realtimeSnapshotId: response.sourceIdentity.realtimeSnapshotId,
      ),
      requestPolicy = JourneyRequestPolicy(
        timePolicy: response.requestPolicy.timePolicy,
        walkingPace: response.requestPolicy.walkingPace,
        mobilityProfile: response.requestPolicy.mobilityProfile,
        constraintMode: response.requestPolicy.constraintMode,
        maxTransfers: response.requestPolicy.maxTransfers,
        alternativeCount: response.requestPolicy.alternativeCount,
      ),
      journey = Journey(
        journeyId: selected.journeyId,
        status: selected.status,
        planSource: selected.planSource,
        plannedDepartureTime: selected.plannedDepartureTime,
        plannedArrivalTime: selected.plannedArrivalTime,
        realtimeDepartureTime: selected.realtimeDepartureTime,
        realtimeArrivalTime: selected.realtimeArrivalTime,
        durationSeconds: selected.durationSeconds,
        transferCount: selected.transferCount,
        walkingDistanceMeters: selected.walkingDistanceMeters,
        timeSource: selected.timeSource,
        accessibility: JourneyAccessibility(
          result: selected.accessibility.result,
          stairFree: selected.accessibility.stairFree,
          reasonCodes: List<String>.unmodifiable(
            selected.accessibility.reasonCodes,
          ),
        ),
        legs: List<JourneyLeg>.unmodifiable(selected.legs),
        fare: selected.fare,
      );

  final JourneyContractVersion contractVersion;
  final String requestId;
  final String queryId;
  final DateTime calculatedAt;
  final DateTime validUntil;
  final DateTime effectiveDepartureTime;
  final JourneyDate serviceDate;
  final String serviceTimezone;
  final JourneySourceIdentity sourceIdentity;
  final JourneyRequestPolicy requestPolicy;
  final Journey journey;
}

@immutable
class JourneySearchCommand {
  const JourneySearchCommand({
    required this.originStationId,
    required this.destinationStationId,
    this.viaStationId,
    required this.departure,
    required this.timePolicy,
    required this.walkingPace,
    required this.mobilityProfile,
    required this.constraintMode,
    required this.maxTransfers,
    required this.alternativeCount,
    this.profileTemporalQuery,
    this.excludeLines = const <String>[],
    this.excludeExpress = false,
    this.farePreference = FarePreference.balanced,
  });

  final String originStationId;
  final String destinationStationId;
  final String? viaStationId;
  final JourneyDeparture departure;
  final TimePolicy timePolicy;
  final WalkingPace walkingPace;
  final MobilityProfile mobilityProfile;
  final ConstraintMode constraintMode;
  final int maxTransfers;
  final int alternativeCount;
  final JourneyTemporalQuery? profileTemporalQuery;
  final List<String> excludeLines;
  final bool excludeExpress;
  final FarePreference farePreference;

  @override
  bool operator ==(Object other) =>
      other is JourneySearchCommand &&
      originStationId == other.originStationId &&
      destinationStationId == other.destinationStationId &&
      viaStationId == other.viaStationId &&
      departure.toJson().toString() == other.departure.toJson().toString() &&
      timePolicy == other.timePolicy &&
      walkingPace == other.walkingPace &&
      mobilityProfile == other.mobilityProfile &&
      constraintMode == other.constraintMode &&
      maxTransfers == other.maxTransfers &&
      alternativeCount == other.alternativeCount &&
      profileTemporalQuery?.toJson().toString() ==
          other.profileTemporalQuery?.toJson().toString() &&
      listEquals(excludeLines, other.excludeLines) &&
      excludeExpress == other.excludeExpress &&
      farePreference == other.farePreference;

  @override
  int get hashCode => Object.hash(
    originStationId,
    destinationStationId,
    viaStationId,
    departure.toJson().toString(),
    timePolicy,
    walkingPace,
    mobilityProfile,
    constraintMode,
    maxTransfers,
    alternativeCount,
    profileTemporalQuery?.toJson().toString(),
    Object.hashAll(excludeLines),
    excludeExpress,
    farePreference,
  );
}

/// 일반 경로 검색·도착 시각 검색에서 보조 `LAST_CONNECTION` 조회를 수행할지 판단한다.
///
/// 세션 비용(`lastConnectionCostUnits = 4/10`)을 주간 검색에서 소모하지 않도록
/// KST 심야 창(20:00 ~ 02:59)이면서 첫 경로가 같은 운행일에 속할 때만 조회한다.
bool shouldQuerySupplementaryLastConnection({
  required DateTime effectiveDepartureTime,
  required DateTime firstJourneyDepartureTime,
  required String responseServiceDate,
  required String serviceDayCutoff,
}) {
  final refWall = journeySeoulWallTime(effectiveDepartureTime);
  final depWall = journeySeoulWallTime(firstJourneyDepartureTime);
  final refIsLateNight = refWall.hour >= 20 || refWall.hour < 3;
  final depIsLateNight = depWall.hour >= 20 || depWall.hour < 3;
  if (!refIsLateNight || !depIsLateNight) {
    return false;
  }
  final refServiceDate = seoulServiceDateForCutoff(
    effectiveDepartureTime,
    serviceDayCutoff,
  );
  final depServiceDate = seoulServiceDateForCutoff(
    firstJourneyDepartureTime,
    serviceDayCutoff,
  );
  return refServiceDate == responseServiceDate &&
      depServiceDate == responseServiceDate;
}

@immutable
class JourneySearchState {
  const JourneySearchState._({
    required this.status,
    this.response,
    this.failure,
    this.selectedSnapshot,
    this.rejection,
    this.lastConnection,
    this.lastConnectionStatus = JourneyLastConnectionCheckStatus.notApplicable,
  });

  const JourneySearchState.idle() : this._(status: JourneySearchStatus.idle);

  const JourneySearchState.searching()
    : this._(status: JourneySearchStatus.searching);

  const JourneySearchState.success(
    JourneySearchSuccess response, {
    JourneySelectedSnapshot? selectedSnapshot,
    JourneyLastConnectionInfo? lastConnection,
    JourneyLastConnectionCheckStatus? lastConnectionStatus,
  }) : this._(
         status: JourneySearchStatus.success,
         response: response,
         selectedSnapshot: selectedSnapshot,
         lastConnection: lastConnection,
         lastConnectionStatus:
             lastConnectionStatus ??
             (lastConnection != null
                 ? JourneyLastConnectionCheckStatus.verified
                 : JourneyLastConnectionCheckStatus.notApplicable),
       );

  const JourneySearchState.failure(
    JourneySearchFailure failure, {
    JourneyRejectedFailure? rejection,
  }) : this._(
         status: JourneySearchStatus.failure,
         failure: failure,
         rejection: rejection,
       );

  final JourneySearchStatus status;
  final JourneySearchSuccess? response;
  final JourneySearchFailure? failure;
  final JourneySelectedSnapshot? selectedSnapshot;
  final JourneyRejectedFailure? rejection;
  final JourneyLastConnectionInfo? lastConnection;
  final JourneyLastConnectionCheckStatus lastConnectionStatus;

  String? get selectedJourneyId => selectedSnapshot?.journey.journeyId;
}

class JourneySearchController extends ChangeNotifier {
  JourneySearchController({
    required this.repository,
    required this.attestor,
    DateTime Function()? now,
    String Function()? requestIdGenerator,
    String Function(int entropyBytes)? nonceGenerator,
    JourneySessionProvider? sessionProvider,
    JourneyExpiryTimerFactory? expiryTimerFactory,
    JourneyNonFatalErrorReporter? reportNonFatalError,
    Set<String> excludedLineIds = const <String>{},
  }) : _excludedLineIds = {...excludedLineIds},
       _now = now ?? DateTime.now,
       _requestIdGenerator = requestIdGenerator ?? _secureUlid,
       _expiryTimerFactory = expiryTimerFactory ?? Timer.new,
       _reportNonFatalError = reportNonFatalError ?? _ignoreNonFatalError,
       _sessionProvider =
           sessionProvider ??
           JourneySessionProvider(
             repository: repository,
             attestor: attestor,
             now: now,
             nonceGenerator: nonceGenerator,
           ),
       _ownsSessionProvider = sessionProvider == null;

  final JourneyRepository repository;
  final JourneyV3IntegrityAttestor attestor;
  final DateTime Function() _now;
  final String Function() _requestIdGenerator;
  final JourneyExpiryTimerFactory _expiryTimerFactory;
  final JourneyNonFatalErrorReporter _reportNonFatalError;
  final JourneySessionProvider _sessionProvider;
  final bool _ownsSessionProvider;

  Set<String> _excludedLineIds;
  JourneySearchState _state = const JourneySearchState.idle();
  Future<void>? _inFlight;
  Future<void>? _lastConnectionInFlight;
  JourneySearchCommand? _inFlightCommand;
  JourneySearchCommand? _lastAcceptedCommand;
  int _generation = 0;
  bool _disposed = false;
  Timer? _responseExpiryTimer;

  JourneySearchState get state => _state;

  @visibleForTesting
  Future<void>? get pendingLastConnectionCheck => _lastConnectionInFlight;

  void updateExcludedLineIds(Set<String> excludedLineIds) {
    _excludedLineIds = {...excludedLineIds};
  }

  Future<void> search(JourneySearchCommand command) {
    if (_disposed) return Future<void>.value();
    final current = _inFlight;
    if (current != null && _inFlightCommand == command) {
      return current;
    }
    final generation = ++_generation;
    _cancelResponseExpiry();
    _lastConnectionInFlight = null;
    _inFlightCommand = command;
    _lastAcceptedCommand = command;
    final task = _run(command, generation);
    _inFlight = task;
    _state = const JourneySearchState.searching();
    _safeNotify();
    return task;
  }

  Future<void> retry() {
    final command = _lastAcceptedCommand;
    if (_disposed || _inFlight != null || command == null) {
      return Future<void>.value();
    }
    return search(command);
  }

  bool revalidateFreshness() {
    final response = _state.response;
    if (_disposed ||
        _state.status != JourneySearchStatus.success ||
        response == null) {
      return false;
    }
    return _revalidateResponseFreshness(response, _generation);
  }

  bool selectJourney(String journeyId) {
    if (!revalidateFreshness()) return false;
    final response = _state.response;
    if (_inFlight != null ||
        response == null ||
        response.journeys
                .where((journey) => journey.journeyId == journeyId)
                .length !=
            1) {
      return false;
    }
    if (_state.selectedJourneyId == journeyId) return true;
    _state = JourneySearchState.success(
      response,
      selectedSnapshot: JourneySelectedSnapshot.fromResponse(
        response,
        response.journeys.singleWhere(
          (journey) => journey.journeyId == journeyId,
        ),
      ),
      lastConnection: _state.lastConnection,
      lastConnectionStatus: _state.lastConnectionStatus,
    );
    _safeNotify();
    return true;
  }

  void reset() {
    _generation++;
    _cancelResponseExpiry();
    _inFlight = null;
    _lastConnectionInFlight = null;
    _inFlightCommand = null;
    _lastAcceptedCommand = null;
    _invalidateOwnedSession();
    _state = const JourneySearchState.idle();
    _safeNotify();
  }

  Future<void> _run(JourneySearchCommand command, int generation) async {
    try {
      final session = await _sessionProvider.session();
      if (!_isCurrent(generation)) return;
      final effectiveWireExcludeLines = command.excludeLines.isNotEmpty
          ? command.excludeLines
          : journeyWireExcludeLines(_excludedLineIds);
      final JourneySearchSuccess response;
      JourneyLastConnectionInfo? directLastConnection;
      if (command.profileTemporalQuery case final profileQuery?) {
        final request = JourneyProfileRequest(
          requestId: _requestIdGenerator(),
          originStationId: command.originStationId,
          destinationStationId: command.destinationStationId,
          temporalQuery: profileQuery,
          timePolicy: command.timePolicy,
          walkingPace: command.walkingPace,
          mobilityProfile: command.mobilityProfile,
          constraintMode: command.constraintMode,
          maxTransfers: command.maxTransfers,
          alternativeCount: command.alternativeCount,
          excludeLines: effectiveWireExcludeLines,
          excludeExpress: command.excludeExpress,
          farePreference: command.farePreference,
        );
        final profileSuccess = await repository.profileJourneys(
          request,
          sessionToken: session.token,
        );
        if (profileQuery is JourneyLastConnectionQuery &&
            profileSuccess.lastConnectionSummary != null) {
          final summary = profileSuccess.lastConnectionSummary!;
          directLastConnection = JourneyLastConnectionInfo(
            serviceDate: profileQuery.serviceDate,
            latestFeasibleDeparture: summary.latestFeasibleDeparture,
            lastConnectionJourneyId: summary.lastConnectionJourneyId,
            calculatedAt: profileSuccess.calculatedAt,
            validUntil: profileSuccess.validUntil,
            scheduleBasis: resolveJourneyLastTrainScheduleBasis(
              serviceDate: profileQuery.serviceDate,
            ),
          );
        }
        response = profileSuccess.toSearchSuccess(
          timePolicy: command.timePolicy,
          walkingPace: command.walkingPace,
          mobilityProfile: command.mobilityProfile,
          constraintMode: command.constraintMode,
          maxTransfers: command.maxTransfers,
          alternativeCount: command.alternativeCount,
        );
      } else {
        final request = JourneySearchRequest(
          requestId: _requestIdGenerator(),
          originStationId: command.originStationId,
          destinationStationId: command.destinationStationId,
          viaStationId: command.viaStationId,
          departure: command.departure,
          timePolicy: command.timePolicy,
          walkingPace: command.walkingPace,
          mobilityProfile: command.mobilityProfile,
          constraintMode: command.constraintMode,
          maxTransfers: command.maxTransfers,
          alternativeCount: command.alternativeCount,
          excludeLines: effectiveWireExcludeLines,
          excludeExpress: command.excludeExpress,
          farePreference: command.farePreference,
        );
        response = await repository.searchJourneys(
          request,
          sessionToken: session.token,
        );
      }
      if (_isCurrent(generation)) {
        final observedAt = _now();
        if (!response.validUntil.isAfter(observedAt)) {
          throw const JourneyProtocolFailure(
            JourneyOperation.searchJourneys,
            cause: FormatException('Journey response is expired'),
          );
        }
        final filteredResponse = _filterExcludedLines(response);
        if (filteredResponse == null) {
          throw const _AllJourneysExcludedFailure();
        }
        if (directLastConnection != null &&
            !filteredResponse.journeys.any(
              (journey) =>
                  journey.journeyId ==
                  directLastConnection!.lastConnectionJourneyId,
            )) {
          directLastConnection = null;
        }
        final firstJourney = filteredResponse.journeys.first;
        final firstJourneyDeparture =
            firstJourney.realtimeDepartureTime ??
            firstJourney.plannedDepartureTime;
        final isDirectLastConnectionQuery =
            command.profileTemporalQuery is JourneyLastConnectionQuery;
        final inLateNightWindow =
            !isDirectLastConnectionQuery &&
            shouldQuerySupplementaryLastConnection(
              effectiveDepartureTime: filteredResponse.effectiveDepartureTime,
              firstJourneyDepartureTime: firstJourneyDeparture,
              responseServiceDate: filteredResponse.serviceDate.toString(),
              serviceDayCutoff: filteredResponse.serviceDayCutoff,
            );
        final shouldStartSupplementary =
            directLastConnection == null &&
            command.viaStationId == null &&
            inLateNightWindow;
        final initialLastConnectionStatus = directLastConnection != null
            ? JourneyLastConnectionCheckStatus.verified
            : shouldStartSupplementary
            ? JourneyLastConnectionCheckStatus.pending
            : (isDirectLastConnectionQuery || inLateNightWindow)
            ? JourneyLastConnectionCheckStatus.unavailable
            : JourneyLastConnectionCheckStatus.notApplicable;
        // 기본 선택은 서버 순서의 첫 후보다(#423).
        _state = JourneySearchState.success(
          filteredResponse,
          selectedSnapshot: JourneySelectedSnapshot.fromResponse(
            filteredResponse,
            filteredResponse.journeys.first,
          ),
          lastConnection: directLastConnection,
          lastConnectionStatus: initialLastConnectionStatus,
        );
        _scheduleResponseExpiry(filteredResponse, generation, observedAt);
        _safeNotify();
        if (shouldStartSupplementary) {
          _startSupplementaryLastConnectionCheck(
            command: command,
            response: filteredResponse,
            sessionToken: session.token,
            effectiveWireExcludeLines: effectiveWireExcludeLines,
            generation: generation,
          );
        }
      }
    } catch (error, stackTrace) {
      if (!_isCurrent(generation)) return;
      if (error is _AllJourneysExcludedFailure) {
        _state = const JourneySearchState.failure(
          JourneySearchFailure.allJourneysExcluded,
        );
        _safeNotify();
        return;
      }
      if (_shouldInvalidateSession(error)) {
        _sessionProvider.invalidate();
      }
      _state = JourneySearchState.failure(
        _safeFailure(error),
        rejection: error is JourneyRejectedFailure ? error : null,
      );
      _safeNotify();
      _reportNonFatalErrorFireAndContain(error, stackTrace);
    } finally {
      if (_isCurrent(generation)) {
        _inFlight = null;
        _inFlightCommand = null;
      }
    }
  }

  void _startSupplementaryLastConnectionCheck({
    required JourneySearchCommand command,
    required JourneySearchSuccess response,
    required String sessionToken,
    required List<String> effectiveWireExcludeLines,
    required int generation,
  }) {
    final serviceDate = response.serviceDate.toString();
    void markUnavailable() {
      if (!_isCurrent(generation) || !identical(_state.response, response)) {
        return;
      }
      _state = JourneySearchState.success(
        response,
        selectedSnapshot: _state.selectedSnapshot,
        lastConnection: null,
        lastConnectionStatus: JourneyLastConnectionCheckStatus.unavailable,
      );
      _safeNotify();
    }

    late final Future<void> task;
    task = () async {
      try {
        final request = JourneyProfileRequest(
          requestId: _requestIdGenerator(),
          originStationId: command.originStationId,
          destinationStationId: command.destinationStationId,
          temporalQuery: JourneyLastConnectionQuery(serviceDate: serviceDate),
          timePolicy: command.timePolicy,
          walkingPace: command.walkingPace,
          mobilityProfile: command.mobilityProfile,
          constraintMode: command.constraintMode,
          maxTransfers: command.maxTransfers,
          alternativeCount: command.alternativeCount,
          excludeLines: effectiveWireExcludeLines,
          excludeExpress: command.excludeExpress,
          farePreference: command.farePreference,
        );
        final profileSuccess = await repository.profileJourneys(
          request,
          sessionToken: sessionToken,
        );
        if (!_isCurrent(generation) || !identical(_state.response, response)) {
          return;
        }
        final summary = profileSuccess.lastConnectionSummary;
        final query = profileSuccess.temporalQuery;
        if (summary == null ||
            query is! JourneyLastConnectionQuery ||
            query.serviceDate != serviceDate) {
          markUnavailable();
          return;
        }
        final exclusionSets = _supplementaryExclusionSets(command.excludeLines);
        if (exclusionSets.canonicalKeys.isNotEmpty ||
            exclusionSets.rawLineIds.isNotEmpty) {
          final lastJourney = profileSuccess.journeys
              .where(
                (candidate) =>
                    candidate.journeyId == summary.lastConnectionJourneyId,
              )
              .map((candidate) => candidate.journey)
              .firstOrNull;
          if (lastJourney == null ||
              _isJourneyExcluded(
                lastJourney,
                excludedLineIds: exclusionSets.canonicalKeys,
                rawExcludedLineIds: exclusionSets.rawLineIds,
              )) {
            markUnavailable();
            return;
          }
        }
        _state = JourneySearchState.success(
          response,
          selectedSnapshot: _state.selectedSnapshot,
          lastConnection: JourneyLastConnectionInfo(
            serviceDate: serviceDate,
            latestFeasibleDeparture: summary.latestFeasibleDeparture,
            lastConnectionJourneyId: summary.lastConnectionJourneyId,
            calculatedAt: profileSuccess.calculatedAt,
            validUntil: profileSuccess.validUntil,
            scheduleBasis: resolveJourneyLastTrainScheduleBasis(
              serviceDate: serviceDate,
            ),
          ),
          lastConnectionStatus: JourneyLastConnectionCheckStatus.verified,
        );
        _safeNotify();
      } catch (error) {
        // 보조 막차 조회가 세션 만료(401)나 세션 예산 소진(429, retryable=false)으로 거절되면
        // 다음 검색·막차 탭이 소진된 토큰을 600초 TTL 동안 재사용하지 않도록 즉시 무효화한다.
        // 기존 경로 결과는 유지하되, 정상·위험과 섞지 않도록 미확인 상태로 기록한다.
        if (_isCurrent(generation) &&
            identical(_state.response, response) &&
            _shouldInvalidateSession(error)) {
          _sessionProvider.invalidate();
        }
        markUnavailable();
      } finally {
        if (_isCurrent(generation) &&
            identical(_lastConnectionInFlight, task)) {
          _lastConnectionInFlight = null;
        }
      }
    }();
    _lastConnectionInFlight = task;
    unawaited(task);
  }

  ({Set<String> canonicalKeys, Set<String> rawLineIds})
  _supplementaryExclusionSets(List<String> commandExcludeLines) {
    if (commandExcludeLines.isEmpty) {
      return (canonicalKeys: _excludedLineIds, rawLineIds: const <String>{});
    }
    final canonicalKeys = <String>{..._excludedLineIds};
    final rawLineIds = <String>{};
    for (final raw in commandExcludeLines) {
      final trimmed = raw.trim();
      if (trimmed.isEmpty) continue;
      final canonical = journeyLineCanonicalKey(trimmed);
      if (canonical != null) {
        canonicalKeys.add(canonical);
        continue;
      }
      final normalized = trimmed.toLowerCase();
      String? expressKey;
      for (final option in journeyExpressLineOptions) {
        if (option.key == normalized ||
            option.aliases.any((alias) => alias.toLowerCase() == normalized)) {
          expressKey = option.key;
          break;
        }
      }
      if (expressKey != null) {
        canonicalKeys.add(expressKey);
      } else {
        rawLineIds.add(normalized);
      }
    }
    return (canonicalKeys: canonicalKeys, rawLineIds: rawLineIds);
  }

  bool _isJourneyExcluded(
    Journey journey, {
    Set<String>? excludedLineIds,
    Set<String> rawExcludedLineIds = const <String>{},
    Set<String>? unmappedLineIds,
  }) {
    final activeExcludedLineIds = excludedLineIds ?? _excludedLineIds;
    for (final leg in journey.legs.whereType<JourneyRideLeg>()) {
      final canonicalKey = journeyLineCanonicalKey(leg.lineId);
      if (canonicalKey == null) {
        if (rawExcludedLineIds.contains(leg.lineId.trim().toLowerCase())) {
          return true;
        }
        unmappedLineIds?.add(leg.lineId);
        continue;
      }
      if (journeyLineIsExcluded(
        canonicalKey: canonicalKey,
        isExpress: leg.servicePattern == JourneyServicePattern.express,
        excludedLineIds: activeExcludedLineIds,
      )) {
        return true;
      }
    }
    return false;
  }

  JourneySearchSuccess? _filterExcludedLines(JourneySearchSuccess response) {
    if (_excludedLineIds.isEmpty) {
      return response;
    }
    final unmappedLineIds = <String>{};
    final journeys = [
      for (final journey in response.journeys)
        if (!_isJourneyExcluded(journey, unmappedLineIds: unmappedLineIds))
          journey,
    ];
    for (final lineId in unmappedLineIds) {
      _reportNonFatalErrorFireAndContain(
        UnmappedJourneyLineId(lineId),
        StackTrace.current,
      );
    }
    if (journeys.length == response.journeys.length) {
      return response;
    }
    if (journeys.isEmpty) {
      return null;
    }
    return JourneySearchSuccess(
      contractVersion: response.contractVersion,
      requestId: response.requestId,
      queryId: response.queryId,
      calculatedAt: response.calculatedAt,
      validUntil: response.validUntil,
      effectiveDepartureTime: response.effectiveDepartureTime,
      serviceDate: response.serviceDate,
      serviceTimezone: response.serviceTimezone,
      serviceDayCutoff: response.serviceDayCutoff,
      sourceIdentity: response.sourceIdentity,
      requestPolicy: response.requestPolicy,
      journeys: journeys,
      stairFreeAlternative: response.stairFreeAlternative,
    );
  }

  void _scheduleResponseExpiry(
    JourneySearchSuccess response,
    int generation,
    DateTime observedAt,
  ) {
    _cancelResponseExpiry();
    _responseExpiryTimer = _expiryTimerFactory(
      response.validUntil.difference(observedAt),
      () {
        if (!_isCurrent(generation) || !identical(_state.response, response)) {
          return;
        }
        _responseExpiryTimer = null;
        _revalidateResponseFreshness(response, generation);
      },
    );
  }

  bool _revalidateResponseFreshness(
    JourneySearchSuccess response,
    int generation,
  ) {
    if (!_isCurrent(generation) || !identical(_state.response, response)) {
      return false;
    }
    final observedAt = _now();
    if (response.validUntil.isAfter(observedAt)) {
      _scheduleResponseExpiry(response, generation, observedAt);
      return true;
    }
    _cancelResponseExpiry();
    _state = const JourneySearchState.failure(JourneySearchFailure.protocol);
    _safeNotify();
    return false;
  }

  void _cancelResponseExpiry() {
    _responseExpiryTimer?.cancel();
    _responseExpiryTimer = null;
  }

  bool _isCurrent(int generation) => !_disposed && generation == _generation;

  bool _shouldInvalidateSession(Object error) {
    if (error is! JourneyRejectedFailure) return false;
    if (error.statusCode == 401) return true;
    // 세션 단위 예산(maxCostUnitsPerSession) 소진 429(retryable=false)는 남은 600초 TTL 동안
    // 동일 토큰이 계속 거절되므로 즉시 폐기한다. 에지 IP 제한(retryable=true)은 세션을 유지한다.
    return error.statusCode == 429 &&
        error.error.code == JourneyErrorCode.routeRateLimited &&
        !error.error.retryable;
  }

  void _reportNonFatalErrorFireAndContain(Object error, StackTrace stackTrace) {
    try {
      final reporting = _reportNonFatalError(error, stackTrace);
      if (reporting is Future<void>) {
        unawaited(_swallowReporterFailure(reporting));
      }
    } catch (_) {
      // Reporting must not change the typed Journey failure.
    }
  }

  Future<void> _swallowReporterFailure(Future<void> reporting) async {
    try {
      await reporting;
    } catch (_) {
      // Reporting must not change the typed Journey failure.
    }
  }

  JourneySearchFailure _safeFailure(Object error) {
    if (error is JourneySessionInvalid) {
      return JourneySearchFailure.sessionExpired;
    }
    if (error is JourneyRejectedFailure) {
      return error.operation == JourneyOperation.issueJourneySession
          ? JourneySearchFailure.sessionRejected
          : JourneySearchFailure.requestRejected;
    }
    if (error is JourneyProtocolFailure) return JourneySearchFailure.protocol;
    if (error is JourneyTransportFailure) {
      return error.operation == JourneyOperation.issueJourneySession
          ? JourneySearchFailure.sessionUnavailable
          : JourneySearchFailure.unavailable;
    }
    return JourneySearchFailure.sessionUnavailable;
  }

  static void _ignoreNonFatalError(Object error, StackTrace stackTrace) {}

  static String _secureUlid() {
    const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    final random = Random.secure();
    final timestamp = DateTime.now().millisecondsSinceEpoch;
    final chars = StringBuffer();
    var value = timestamp;
    final time = List<String>.filled(10, '0');
    for (var index = 9; index >= 0; index--) {
      time[index] = alphabet[value & 31];
      value >>= 5;
    }
    chars.writeAll(time);
    for (var index = 0; index < 16; index++) {
      chars.write(alphabet[random.nextInt(32)]);
    }
    return chars.toString();
  }

  void _safeNotify() {
    if (!_disposed) notifyListeners();
  }

  void _invalidateOwnedSession() {
    if (_ownsSessionProvider) {
      _sessionProvider.invalidate();
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _generation++;
    _cancelResponseExpiry();
    _inFlight = null;
    _lastConnectionInFlight = null;
    _inFlightCommand = null;
    _lastAcceptedCommand = null;
    _invalidateOwnedSession();
    super.dispose();
  }
}
