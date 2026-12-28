package com.easysubway.route.application.service;

import com.easysubway.journey.application.JourneyProfileResourcePolicy;
import com.easysubway.route.application.service.ReverseRaptorItineraryProjector.Candidate;
import com.easysubway.route.application.service.ReverseRaptorTripIndex.ReverseLimitTracker;
import com.easysubway.route.application.service.ReverseRaptorTripIndex.ReverseTrips;
import com.easysubway.route.domain.ProfileWalkTimeCalculator.MobilityPreset;
import java.time.LocalDate;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Function;

/**
 * Reverse, service-day-local primitive for arrive-by and O/D last-connection queries.
 *
 * <p>The primitive deliberately consumes the already selected active service day and realtime snapshot.
 * It never creates an access edge: ENTRY, TRANSFER, and EXIT are looked up in their original forward
 * direction and must be verified before they can participate in a reverse search.</p>
 */
final class ReverseTimetableRaptorPlanner {

	LastConnectionResult lastConnection(
		LastConnectionQuery query,
		RaptorCompiledTimetable timetable,
		RaptorActiveServiceDay activeServiceDay,
		RaptorRealtimeOverlay realtimeOverlay,
		JourneyProfileResourcePolicy.ProfilePlanningLimits limits
	) {
		return lastConnection(query, timetable, activeServiceDay, realtimeOverlay, limits, null);
	}

	LastConnectionResult lastConnection(
		LastConnectionQuery query,
		RaptorCompiledTimetable timetable,
		RaptorActiveServiceDay activeServiceDay,
		RaptorRealtimeRuntimeView realtimeRuntime,
		JourneyProfileResourcePolicy.ProfilePlanningLimits limits,
		JourneyProfilePruningObservationAccumulator observations
	) {
		Objects.requireNonNull(realtimeRuntime, "realtimeRuntime must not be null");
		return lastConnection(query, timetable, activeServiceDay, realtimeRuntime::realtimeOverlay, limits, observations);
	}

	LastConnectionResult lastConnection(
		LastConnectionQuery query,
		RaptorCompiledTimetable timetable,
		RaptorActiveServiceDay activeServiceDay,
		RaptorRealtimeOverlay realtimeOverlay,
		JourneyProfileResourcePolicy.ProfilePlanningLimits limits,
		JourneyProfilePruningObservationAccumulator observations
	) {
		Objects.requireNonNull(realtimeOverlay, "realtimeOverlay must not be null");
		return lastConnection(query, timetable, activeServiceDay, ignored -> realtimeOverlay, limits, observations);
	}

	LastConnectionResult lastConnection(
		LastConnectionQuery query,
		RaptorCompiledTimetable timetable,
		RaptorActiveServiceDay activeServiceDay,
		Function<LocalDate, RaptorRealtimeOverlay> overlays,
		JourneyProfileResourcePolicy.ProfilePlanningLimits limits,
		JourneyProfilePruningObservationAccumulator observations
	) {
		Objects.requireNonNull(query, "query must not be null");
		Objects.requireNonNull(timetable, "timetable must not be null");
		Objects.requireNonNull(activeServiceDay, "activeServiceDay must not be null");
		Objects.requireNonNull(overlays, "overlays must not be null");
		Objects.requireNonNull(limits, "limits must not be null");
		PreparedLastConnection preparation = prepareLastConnection(
			query, timetable, activeServiceDay, overlays, limits, observations);
		if (preparation.outcome() != Outcome.FOUND) {
			return new LastConnectionResult(Result.of(preparation.outcome()), null);
		}
		Integer terminalDeadline = preparation.terminalArrivalAtDestinationSeconds();
		Result result = arriveBy(new Query(
			query.originStationId(), query.destinationStationId(), query.serviceDate(), 0, terminalDeadline,
			query.maxTransfers(), query.accessProfileBit(), query.boardingSlackSeconds(), query.mobilityPreset(),
			query.walkingSpeedMetersPerHour(), query.requiresVerifiedJourneyDistance(), query.cancelled(),
			query.excludeLines(), query.excludeExpress()),
			timetable, preparation.trips(), preparation.limitTracker());
		if (result.outcome() == Outcome.CANCELLED) {
			return LastConnectionResult.cancelled();
		}
		return new LastConnectionResult(result.outcome() == Outcome.DEADLINE_MISS
			? Result.of(Outcome.NO_OD_CONNECTION) : result, terminalDeadline);
	}

	LastConnectionPreparation prepareLastConnection(
		LastConnectionQuery query,
		RaptorCompiledTimetable timetable,
		RaptorActiveServiceDay activeServiceDay,
		RaptorRealtimeOverlay realtimeOverlay,
		JourneyProfileResourcePolicy.ProfilePlanningLimits limits,
		JourneyProfilePruningObservationAccumulator observations
	) {
		Objects.requireNonNull(realtimeOverlay, "realtimeOverlay must not be null");
		PreparedLastConnection preparation = prepareLastConnection(
			query, timetable, activeServiceDay, ignored -> realtimeOverlay, limits, observations);
		return new LastConnectionPreparation(preparation.outcome(), preparation.terminalArrivalAtDestinationSeconds());
	}

	private PreparedLastConnection prepareLastConnection(
		LastConnectionQuery query,
		RaptorCompiledTimetable timetable,
		RaptorActiveServiceDay activeServiceDay,
		Function<LocalDate, RaptorRealtimeOverlay> overlays,
		JourneyProfileResourcePolicy.ProfilePlanningLimits limits,
		JourneyProfilePruningObservationAccumulator observations
	) {
		Objects.requireNonNull(query, "query must not be null");
		Objects.requireNonNull(timetable, "timetable must not be null");
		Objects.requireNonNull(activeServiceDay, "activeServiceDay must not be null");
		Objects.requireNonNull(overlays, "overlays must not be null");
		Objects.requireNonNull(limits, "limits must not be null");
		ReverseLimitTracker limitTracker = new ReverseLimitTracker(limits, observations);
		if (query.cancelled().getAsBoolean()) {
			return PreparedLastConnection.terminal(Outcome.CANCELLED, limitTracker);
		}
		ReverseTrips trips = ReverseTrips.of(query.serviceDate(), query.serviceDate(), query.serviceDate(),
			ignored -> activeServiceDay, overlays, limitTracker, query.cancelled());
		if (trips == null) return PreparedLastConnection.terminal(Outcome.CANCELLED, limitTracker);
		if (trips.noActiveService()) return PreparedLastConnection.terminal(Outcome.NO_ACTIVE_SERVICE, limitTracker);

		Integer terminalDeadline = ReverseRaptorWindowedSearch.terminalDeadline(query, timetable, trips, limitTracker);
		if (query.cancelled().getAsBoolean()) return PreparedLastConnection.terminal(Outcome.CANCELLED, limitTracker);
		if (terminalDeadline != null) {
			return new PreparedLastConnection(Outcome.FOUND, terminalDeadline, trips, limitTracker);
		}
		return PreparedLastConnection.terminal(Outcome.NO_OD_CONNECTION, limitTracker);
	}

	Result arriveBy(
		Query query,
		RaptorCompiledTimetable timetable,
		RaptorActiveServiceDay activeServiceDay,
		RaptorRealtimeOverlay realtimeOverlay,
		JourneyProfileResourcePolicy.ProfilePlanningLimits limits
	) {
		return arriveBy(query, timetable, activeServiceDay, realtimeOverlay, limits, null);
	}

	Result arriveBy(
		Query query,
		RaptorCompiledTimetable timetable,
		RaptorActiveServiceDay activeServiceDay,
		RaptorRealtimeOverlay realtimeOverlay,
		JourneyProfileResourcePolicy.ProfilePlanningLimits limits,
		JourneyProfilePruningObservationAccumulator observations
	) {
		Objects.requireNonNull(query, "query must not be null");
		Objects.requireNonNull(timetable, "timetable must not be null");
		Objects.requireNonNull(activeServiceDay, "activeServiceDay must not be null");
		Objects.requireNonNull(realtimeOverlay, "realtimeOverlay must not be null");
		Objects.requireNonNull(limits, "limits must not be null");
		ReverseLimitTracker limitTracker = new ReverseLimitTracker(limits, observations);
		ReverseTrips trips = ReverseTrips.of(query.serviceDate(), query.serviceDate(), query.serviceDate(),
			ignored -> activeServiceDay, ignored -> realtimeOverlay, limitTracker, query.cancelled());
		if (trips == null) return Result.cancelled();
		return arriveBy(query, timetable, trips, limitTracker);
	}

	Result arriveBy(
		Query query,
		RaptorCompiledTimetable timetable,
		LocalDate firstServiceDate,
		LocalDate lastServiceDate,
		RaptorRealtimeOverlay realtimeOverlay,
		JourneyProfileResourcePolicy.ProfilePlanningLimits limits
	) {
		return arriveBy(query, timetable, firstServiceDate, lastServiceDate, realtimeOverlay, limits, null);
	}

	Result arriveBy(
		Query query,
		RaptorCompiledTimetable timetable,
		LocalDate firstServiceDate,
		LocalDate lastServiceDate,
		RaptorRealtimeOverlay realtimeOverlay,
		JourneyProfileResourcePolicy.ProfilePlanningLimits limits,
		JourneyProfilePruningObservationAccumulator observations
	) {
		Objects.requireNonNull(realtimeOverlay, "realtimeOverlay must not be null");
		return arriveBy(query, timetable, firstServiceDate, lastServiceDate,
			ignored -> realtimeOverlay, limits, observations);
	}

	Result arriveBy(
		Query query,
		RaptorCompiledTimetable timetable,
		LocalDate firstServiceDate,
		LocalDate lastServiceDate,
		Function<LocalDate, RaptorRealtimeOverlay> overlays,
		JourneyProfileResourcePolicy.ProfilePlanningLimits limits,
		JourneyProfilePruningObservationAccumulator observations
	) {
		Objects.requireNonNull(query, "query must not be null");
		Objects.requireNonNull(timetable, "timetable must not be null");
		firstServiceDate = Objects.requireNonNull(firstServiceDate, "firstServiceDate must not be null");
		lastServiceDate = Objects.requireNonNull(lastServiceDate, "lastServiceDate must not be null");
		Objects.requireNonNull(overlays, "overlays must not be null");
		Objects.requireNonNull(limits, "limits must not be null");
		if (lastServiceDate.isBefore(firstServiceDate)) {
			throw new IllegalArgumentException("dated reverse search requires an ordered service-date range");
		}
		if (query.cancelled().getAsBoolean()) return Result.cancelled();
		ReverseLimitTracker limitTracker = new ReverseLimitTracker(limits, observations);
		ReverseTrips trips = ReverseTrips.of(query.serviceDate(), firstServiceDate, lastServiceDate,
			timetable::activeServiceDay, overlays, limitTracker, query.cancelled());
		if (trips == null) return Result.cancelled();
		return arriveBy(query, timetable, trips, limitTracker);
	}

	Result arriveBy(
		Query query,
		RaptorCompiledTimetable timetable,
		LocalDate firstServiceDate,
		LocalDate lastServiceDate,
		RaptorRealtimeRuntimeView realtimeRuntime,
		JourneyProfileResourcePolicy.ProfilePlanningLimits limits,
		JourneyProfilePruningObservationAccumulator observations
	) {
		Objects.requireNonNull(realtimeRuntime, "realtimeRuntime must not be null");
		return arriveBy(query, timetable, firstServiceDate, lastServiceDate,
			realtimeRuntime::realtimeOverlay, limits, observations);
	}

	private Result arriveBy(
		Query query,
		RaptorCompiledTimetable timetable,
		ReverseTrips trips,
		ReverseLimitTracker limitTracker
	) {
		if (query.cancelled().getAsBoolean()) {
			return Result.cancelled();
		}
		if (trips.noActiveService()) {
			return Result.of(Outcome.NO_ACTIVE_SERVICE);
		}
		int origin = timetable.stationIndex(query.originStationId());
		int destination = timetable.stationIndex(query.destinationStationId());
		if (origin < 0 || destination < 0) {
			return Result.of(Outcome.NO_OD_CONNECTION);
		}
		return new ReverseRaptorWindowedSearch(query, timetable, trips, limitTracker, origin, destination).run();
	}

	static long packReverseStateKey(int transfersUsed, int station, int line, int blockedGroup) {
		return ReverseRaptorPrimitivePools.packReverseStateKey(transfersUsed, station, line, blockedGroup);
	}

	static int compareIntWithNextChar(
		int a, char nextA, int b, char nextB, byte[] digitsA, byte[] digitsB
	) {
		return ReverseRaptorPrimitivePools.compareIntWithNextChar(a, nextA, b, nextB, digitsA, digitsB);
	}

	static int selectTransferTransition(
		RaptorCompiledTimetable timetable,
		int[] candidates,
		Query query
	) {
		return ReverseRaptorItineraryProjector.selectTransferTransition(
			timetable, candidates, query, RaptorRealtimeOverlay.empty());
	}

	static TransferEvaluation evaluateTransfer(
		RaptorCompiledTimetable timetable,
		Query query,
		int station,
		String boardStation,
		int downstreamLine,
		int upstreamStation,
		String upstreamStationId,
		int upstreamLine,
		RouteTimetableRaptorPlanner.OutOfStationFootpath[] footpaths
	) {
		return ReverseRaptorItineraryProjector.evaluateTransfer(
			timetable, query, station, boardStation, downstreamLine,
			upstreamStation, upstreamStationId, upstreamLine, footpaths,
			RaptorRealtimeOverlay.empty());
	}

	record TransferMatch(int transition, String fromStationId) {
	}

	record TransferEvaluation(TransferMatch match, TransferMatch alternative, boolean hasOpportunity) {
		static final TransferEvaluation NONE = new TransferEvaluation(null, null, false);
		static final TransferEvaluation INELIGIBLE = new TransferEvaluation(null, null, true);

		static TransferEvaluation of(TransferMatch match) {
			return new TransferEvaluation(match, null, true);
		}

		static TransferEvaluation of(TransferMatch match, TransferMatch alternative) {
			return new TransferEvaluation(match, alternative, true);
		}
	}

	enum Outcome {
		FOUND,
		NO_ACTIVE_SERVICE,
		DEADLINE_MISS,
		NO_OD_CONNECTION,
		CANCELLED
	}

	record Query(
		String originStationId,
		String destinationStationId,
		LocalDate serviceDate,
		int earliestReadyAtSeconds,
		int arrivalDeadlineSeconds,
		int maxTransfers,
		int accessProfileBit,
		int boardingSlackSeconds,
		MobilityPreset mobilityPreset,
		int walkingSpeedMetersPerHour,
		boolean requiresVerifiedJourneyDistance,
		BooleanSupplier cancelled,
		Set<String> excludeLines,
		boolean excludeExpress
	) {
		Query(
			String originStationId,
			String destinationStationId,
			LocalDate serviceDate,
			int earliestReadyAtSeconds,
			int arrivalDeadlineSeconds,
			int maxTransfers,
			int accessProfileBit,
			int boardingSlackSeconds,
			MobilityPreset mobilityPreset,
			int walkingSpeedMetersPerHour,
			boolean requiresVerifiedJourneyDistance,
			BooleanSupplier cancelled
		) {
			this(originStationId, destinationStationId, serviceDate, earliestReadyAtSeconds, arrivalDeadlineSeconds,
				maxTransfers, accessProfileBit, boardingSlackSeconds, mobilityPreset, walkingSpeedMetersPerHour,
				requiresVerifiedJourneyDistance, cancelled, Set.of(), false);
		}

		Query {
			if (originStationId == null || originStationId.isBlank() || destinationStationId == null || destinationStationId.isBlank()
				|| originStationId.equals(destinationStationId)) {
				throw new IllegalArgumentException("origin and destination must be distinct nonblank station ids");
			}
			serviceDate = Objects.requireNonNull(serviceDate, "serviceDate must not be null");
			if (earliestReadyAtSeconds < 0 || arrivalDeadlineSeconds < earliestReadyAtSeconds || maxTransfers < 0
				|| accessProfileBit <= 0 || boardingSlackSeconds < 0 || walkingSpeedMetersPerHour <= 0) {
				throw new IllegalArgumentException("reverse query values must be explicit and valid");
			}
			mobilityPreset = Objects.requireNonNull(mobilityPreset, "mobilityPreset must not be null");
			cancelled = Objects.requireNonNull(cancelled, "cancelled must not be null");
			excludeLines = excludeLines == null || excludeLines.isEmpty() ? Set.of() : Set.copyOf(excludeLines);
		}
	}

	record LastConnectionQuery(
		String originStationId,
		String destinationStationId,
		LocalDate serviceDate,
		int maxTransfers,
		int accessProfileBit,
		int boardingSlackSeconds,
		MobilityPreset mobilityPreset,
		int walkingSpeedMetersPerHour,
		boolean requiresVerifiedJourneyDistance,
		BooleanSupplier cancelled,
		Set<String> excludeLines,
		boolean excludeExpress
	) {
		LastConnectionQuery(
			String originStationId,
			String destinationStationId,
			LocalDate serviceDate,
			int maxTransfers,
			int accessProfileBit,
			int boardingSlackSeconds,
			MobilityPreset mobilityPreset,
			int walkingSpeedMetersPerHour,
			boolean requiresVerifiedJourneyDistance,
			BooleanSupplier cancelled
		) {
			this(originStationId, destinationStationId, serviceDate, maxTransfers, accessProfileBit,
				boardingSlackSeconds, mobilityPreset, walkingSpeedMetersPerHour, requiresVerifiedJourneyDistance,
				cancelled, Set.of(), false);
		}

		LastConnectionQuery {
			if (originStationId == null || originStationId.isBlank() || destinationStationId == null || destinationStationId.isBlank()
				|| originStationId.equals(destinationStationId)) {
				throw new IllegalArgumentException("origin and destination must be distinct nonblank station ids");
			}
			serviceDate = Objects.requireNonNull(serviceDate, "serviceDate must not be null");
			if (maxTransfers < 0 || accessProfileBit <= 0 || boardingSlackSeconds < 0 || walkingSpeedMetersPerHour <= 0) {
				throw new IllegalArgumentException("last-connection query values must be explicit and valid");
			}
			mobilityPreset = Objects.requireNonNull(mobilityPreset, "mobilityPreset must not be null");
			cancelled = Objects.requireNonNull(cancelled, "cancelled must not be null");
			excludeLines = excludeLines == null || excludeLines.isEmpty() ? Set.of() : Set.copyOf(excludeLines);
		}
	}

	record LastConnectionResult(Result result, Integer terminalArrivalAtDestinationSeconds) {
		LastConnectionResult {
			result = Objects.requireNonNull(result, "result");
			if (terminalArrivalAtDestinationSeconds != null && terminalArrivalAtDestinationSeconds < 0) {
				throw new IllegalArgumentException("terminal arrival must not be negative");
			}
			if (result.outcome() == Outcome.FOUND && (terminalArrivalAtDestinationSeconds == null
				|| terminalArrivalAtDestinationSeconds < result.arrivalAtDestinationSeconds())) {
				throw new IllegalArgumentException("found last connection requires its terminal horizon");
			}
			if (result.outcome() == Outcome.CANCELLED && terminalArrivalAtDestinationSeconds != null) {
				throw new IllegalArgumentException("cancelled last connection must not retain a terminal horizon");
			}
		}

		static LastConnectionResult cancelled() {
			return new LastConnectionResult(Result.cancelled(), null);
		}
	}

	record LastConnectionPreparation(Outcome outcome, Integer terminalArrivalAtDestinationSeconds) {
		LastConnectionPreparation {
			outcome = Objects.requireNonNull(outcome, "outcome");
			if (outcome == Outcome.FOUND && terminalArrivalAtDestinationSeconds == null
				|| outcome != Outcome.FOUND && terminalArrivalAtDestinationSeconds != null) {
				throw new IllegalArgumentException("terminal arrival must match preparation outcome");
			}
		}
	}

	private record PreparedLastConnection(
		Outcome outcome,
		Integer terminalArrivalAtDestinationSeconds,
		ReverseTrips trips,
		ReverseLimitTracker limitTracker
	) {
		private PreparedLastConnection {
			outcome = Objects.requireNonNull(outcome, "outcome");
			limitTracker = Objects.requireNonNull(limitTracker, "limitTracker");
			if (outcome == Outcome.FOUND) {
				Objects.requireNonNull(terminalArrivalAtDestinationSeconds, "found preparation needs terminal arrival");
				Objects.requireNonNull(trips, "found preparation needs active trips");
			} else if (terminalArrivalAtDestinationSeconds != null || trips != null) {
				throw new IllegalArgumentException("terminal failure must not retain active trips or terminal arrival");
			}
		}

		static PreparedLastConnection terminal(Outcome outcome, ReverseLimitTracker limitTracker) {
			return new PreparedLastConnection(outcome, null, null, limitTracker);
		}
	}

	record Result(
		Outcome outcome,
		Integer latestReadyAtSeconds,
		Integer arrivalAtDestinationSeconds,
		Integer transfersUsed,
		RouteTimetableRaptorPlanner.JourneyItinerary itinerary,
		List<RouteTimetableRaptorPlanner.JourneyItinerary> itineraries
	) {
		Result {
			Objects.requireNonNull(outcome, "outcome must not be null");
			if (outcome == Outcome.FOUND) {
				Objects.requireNonNull(latestReadyAtSeconds, "found result needs latestReadyAtSeconds");
				Objects.requireNonNull(arrivalAtDestinationSeconds, "found result needs arrivalAtDestinationSeconds");
				Objects.requireNonNull(transfersUsed, "found result needs transfersUsed");
				Objects.requireNonNull(itinerary, "found result needs itinerary");
				itineraries = List.copyOf(Objects.requireNonNull(itineraries, "found result needs itineraries"));
				if (itineraries.isEmpty() || !itineraries.contains(itinerary)) {
					throw new IllegalArgumentException("found result must retain its immutable itinerary frontier");
				}
			} else if (latestReadyAtSeconds != null || arrivalAtDestinationSeconds != null || transfersUsed != null
				|| itinerary != null || itineraries != null && !itineraries.isEmpty()) {
				throw new IllegalArgumentException("non-found result must not contain a journey");
			} else {
				itineraries = List.of();
			}
		}

		static Result of(Outcome outcome) {
			return new Result(outcome, null, null, null, null, List.of());
		}

		static Result cancelled() {
			return of(Outcome.CANCELLED);
		}

		static Result found(
			List<Candidate> candidates,
			Query query,
			RaptorCompiledTimetable timetable
		) {
			List<RouteTimetableRaptorPlanner.JourneyItinerary> itineraries = candidates.stream()
				.map(candidate -> ReverseRaptorItineraryProjector.toItinerary(query, timetable, candidate)).toList();
			Candidate latest = candidates.stream().min(Comparator.comparingInt(Candidate::readyAtSeconds).reversed()
				.thenComparing(ReverseRaptorItineraryProjector::compareTrace)).orElseThrow();
			int itineraryIndex = candidates.indexOf(latest);
			return new Result(Outcome.FOUND, latest.readyAtSeconds(), latest.arrivalAtDestinationSeconds(),
				latest.transfersUsed(), itineraries.get(itineraryIndex), itineraries);
		}
	}

	enum PlanningLimit {
		MAX_ESTIMATED_WORK,
		MAX_LABELS_PER_STATE,
		MAX_DESTINATION_PROFILE_LABELS
	}

	static final class ReversePlanningLimitException extends RuntimeException {
		private final PlanningLimit limit;
		private final long observed;
		private final long max;

		ReversePlanningLimitException(PlanningLimit limit, long observed, long max) {
			super(Objects.requireNonNull(limit, "limit").name());
			this.limit = limit;
			this.observed = observed;
			this.max = max;
		}

		PlanningLimit limit() { return limit; }
		long observed() { return observed; }
		long max() { return max; }
	}
}
