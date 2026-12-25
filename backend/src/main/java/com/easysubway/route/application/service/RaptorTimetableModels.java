package com.easysubway.route.application.service;

import com.easysubway.journey.application.JourneyAlternatives;
import com.easysubway.journey.application.JourneyRaptorPort.ScanMetrics;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeUpdate;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitRoute;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitStopTime;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitTrip;
import com.easysubway.route.application.service.RaptorActiveServiceDay.PrimitiveTripTimes;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyItinerary;
import com.easysubway.route.domain.ConstraintMode;
import com.easysubway.route.domain.ProfileWalkTimeCalculator.MobilityPreset;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import java.util.function.BooleanSupplier;

final class RaptorTimetableModels {

	private RaptorTimetableModels() {
	}

	record ServiceDay(LocalDate date, int departureSeconds) {
	}

	record ScanInput(
		String originStationId,
		String destinationStationId,
		ServiceDay serviceDay,
		int readyAtSeconds,
		int accessProfileBit,
		MobilityPreset mobilityPreset,
		ConstraintMode constraintMode,
		int walkingSpeedMetersPerHour,
		int boardingSlackSeconds,
		boolean requiresVerifiedJourneyDistance,
		boolean realtimeRequired,
		int maxTransfers,
		int alternativeCount,
		BooleanSupplier cancellationSignal
	) {
		ScanInput {
			Objects.requireNonNull(originStationId, "originStationId");
			Objects.requireNonNull(destinationStationId, "destinationStationId");
			Objects.requireNonNull(serviceDay, "serviceDay");
			Objects.requireNonNull(mobilityPreset, "mobilityPreset");
			Objects.requireNonNull(constraintMode, "constraintMode");
			Objects.requireNonNull(cancellationSignal, "cancellationSignal");
		}

		boolean prefersStepFree() {
			return constraintMode == ConstraintMode.PREFER_STEP_FREE;
		}

		/** #469: 엄격 무단차가 아니면 계단 경고를 결과를 가르는 차원으로 보존한다. */
		boolean preservesStairAlternatives() {
			return constraintMode != ConstraintMode.STRICT_STEP_FREE;
		}
	}

	record ScanResult(
		ServiceDay serviceDay,
		JourneyAlternatives.Selection<Label> selection,
		ScanMetrics scanMetrics
	) {
		List<Label> labels() {
			return selection.items();
		}
	}

	record JourneyDepartureProfilePoint(
		LocalDate serviceDate,
		int readyAtSeconds,
		List<JourneyItinerary> itineraries,
		ScanMetrics scanMetrics
	) {
		JourneyDepartureProfilePoint {
			serviceDate = Objects.requireNonNull(serviceDate, "serviceDate");
			itineraries = List.copyOf(itineraries);
			scanMetrics = Objects.requireNonNull(scanMetrics, "scanMetrics");
		}
	}

	/**
	 * Profile-only bounded work accounting. Point and Route V2 scans intentionally do not share
	 * this state because their scalar workspace has a different correctness contract.
	 */
	static final class ProfilePlanningLimitException extends RuntimeException {
		private final ProfilePlanningLimit limit;
		private final long observed;
		private final long max;

		ProfilePlanningLimitException(ProfilePlanningLimit limit, long observed, long max) {
			super(Objects.requireNonNull(limit, "limit").name());
			this.limit = limit;
			this.observed = observed;
			this.max = max;
		}

		ProfilePlanningLimit limit() {
			return limit;
		}

		long observed() { return observed; }
		long max() { return max; }
	}

	enum ProfilePlanningLimit {
		MAX_ESTIMATED_WORK,
		MAX_LABELS_PER_STATE,
		MAX_DESTINATION_PROFILE_LABELS,
		MAX_PROFILE_BREAKPOINTS
	}

	record ReadyBoarding(
		int readySlot,
		int accessTransition,
		int earliestDepartureSeconds,
		byte warningBits
	) {
	}

	static final class RoutePatternKey {
		private final String routeId;
		private final int[] stationSequence;
		private final int[] lineSequence;
		private final int[] accessSignature;
		private final int hashCode;

		RoutePatternKey(String routeId, int[] stationSequence, int[] lineSequence, int[] accessSignature) {
			this.routeId = routeId;
			this.stationSequence = stationSequence;
			this.lineSequence = lineSequence;
			this.accessSignature = accessSignature;
			int h = Objects.hashCode(routeId);
			h = 31 * h + Arrays.hashCode(stationSequence);
			h = 31 * h + Arrays.hashCode(lineSequence);
			h = 31 * h + Arrays.hashCode(accessSignature);
			this.hashCode = h;
		}

		int[] stationSequence() {
			return stationSequence;
		}

		@Override
		public boolean equals(Object obj) {
			if (this == obj) return true;
			if (!(obj instanceof RoutePatternKey other)) return false;
			return Objects.equals(routeId, other.routeId)
				&& Arrays.equals(stationSequence, other.stationSequence)
				&& Arrays.equals(lineSequence, other.lineSequence)
				&& Arrays.equals(accessSignature, other.accessSignature);
		}

		@Override
		public int hashCode() {
			return hashCode;
		}
	}

	record CompiledRoutePatterns(
		List<int[]> stopsByPattern,
		List<List<ScheduledTrip>> tripsByPattern
	) {
	}

	record Label(
		String stationId,
		int timeSeconds,
		int startSeconds,
		int boardings,
		List<RideLeg> path,
		int[] accessTransitions,
		int exitTransition,
		byte warningBits,
		int penaltySeconds
	) {
		Label {
			accessTransitions = accessTransitions == null ? new int[0] : accessTransitions.clone();
		}

		Label(
			String stationId,
			int timeSeconds,
			int startSeconds,
			int boardings,
			List<RideLeg> path,
			int[] accessTransitions,
			int exitTransition,
			byte warningBits
		) {
			this(stationId, timeSeconds, startSeconds, boardings, path, accessTransitions, exitTransition, warningBits, 0);
		}

		int virtualCostSeconds() {
			return timeSeconds + penaltySeconds;
		}

		@Override
		public int[] accessTransitions() {
			return accessTransitions.clone();
		}

		@Override
		public boolean equals(Object obj) {
			if (this == obj) return true;
			if (!(obj instanceof Label other)) return false;
			return timeSeconds == other.timeSeconds
				&& startSeconds == other.startSeconds
				&& boardings == other.boardings
				&& exitTransition == other.exitTransition
				&& warningBits == other.warningBits
				&& penaltySeconds == other.penaltySeconds
				&& Objects.equals(stationId, other.stationId)
				&& Objects.equals(path, other.path)
				&& Arrays.equals(accessTransitions, other.accessTransitions);
		}

		@Override
		public int hashCode() {
			int result = Objects.hash(
				stationId, timeSeconds, startSeconds, boardings, path, exitTransition, warningBits, penaltySeconds);
			result = 31 * result + Arrays.hashCode(accessTransitions);
			return result;
		}

		@Override
		public String toString() {
			return "Label[stationId=" + stationId
				+ ", timeSeconds=" + timeSeconds
				+ ", startSeconds=" + startSeconds
				+ ", boardings=" + boardings
				+ ", path=" + path
				+ ", accessTransitions=" + Arrays.toString(accessTransitions)
				+ ", exitTransition=" + exitTransition
				+ ", warningBits=" + warningBits
				+ ", penaltySeconds=" + penaltySeconds + "]";
		}
	}

	record ScheduledTrip(
		int index,
		TransitTrip trip,
		TransitRoute route,
		List<TransitStopTime> stopTimes,
		PrimitiveTripTimes times
	) {
		ScheduledTrip withIndex(int denseIndex) {
			return new ScheduledTrip(denseIndex, trip, route, stopTimes, times);
		}

		int arrivalSeconds(int stopIndex) {
			return times.arrivalSeconds(stopIndex);
		}

		int departureSeconds(int stopIndex) {
			return times.departureSeconds(stopIndex);
		}

		boolean allowsPickup(int stopIndex) {
			return times.allowsPickup(stopIndex);
		}

		boolean allowsDropOff(int stopIndex) {
			return times.allowsDropOff(stopIndex);
		}

		String lineId(int stopIndex) {
			return stopTimes.get(stopIndex).lineId();
		}
	}

	record BoardingStop(ScheduledTrip trip, int stopIndex, TransitStopTime stopTime) {
	}

	record DepartureEvent(ScheduledTrip scheduledTrip, int stopIndex, int effectiveDepartureSeconds) {
		DepartureEvent {
			Objects.requireNonNull(scheduledTrip, "scheduledTrip must not be null");
			if (stopIndex < 0 || stopIndex >= scheduledTrip.stopTimes().size()) {
				throw new IllegalArgumentException("stopIndex must address scheduledTrip");
			}
		}
	}

	record RideLeg(
		ScheduledTrip scheduledTrip,
		int fromIndex,
		int toIndex,
		RaptorRealtimeOverlay realtimeOverlay,
		LocalDate nativeServiceDate
	) {
		RideLeg(
			ScheduledTrip scheduledTrip,
			int fromIndex,
			int toIndex,
			RaptorRealtimeOverlay realtimeOverlay
		) {
			this(scheduledTrip, fromIndex, toIndex, realtimeOverlay, null);
		}

		TransitTrip trip() {
			return scheduledTrip.trip();
		}

		TransitStopTime from() {
			return scheduledTrip.stopTimes().get(fromIndex);
		}

		TransitStopTime to() {
			return scheduledTrip.stopTimes().get(toIndex);
		}

		int departureSeconds() {
			return realtimeOverlay.departureSeconds(scheduledTrip, fromIndex);
		}

		int arrivalSeconds() {
			return realtimeOverlay.arrivalSeconds(scheduledTrip, toIndex);
		}

		Instant plannedDepartureTime(ServiceDay readinessAnchor) {
			return RaptorItineraryProjector.serviceInstant(serviceDay(readinessAnchor), scheduledTrip.departureSeconds(fromIndex));
		}

		Instant plannedArrivalTime(ServiceDay readinessAnchor) {
			return RaptorItineraryProjector.serviceInstant(serviceDay(readinessAnchor), scheduledTrip.arrivalSeconds(toIndex));
		}

		Instant realtimeDepartureTime(ServiceDay readinessAnchor) {
			return RaptorItineraryProjector.serviceInstant(serviceDay(readinessAnchor), departureSeconds());
		}

		Instant realtimeArrivalTime(ServiceDay readinessAnchor) {
			return RaptorItineraryProjector.serviceInstant(serviceDay(readinessAnchor), arrivalSeconds());
		}

		ServiceDay serviceDay(ServiceDay readinessAnchor) {
			return nativeServiceDate == null ? readinessAnchor : new ServiceDay(nativeServiceDate, 0);
		}

		String tripId() {
			return trip().id();
		}

		String lineId() {
			return scheduledTrip.route() == null ? from().lineId() : scheduledTrip.route().lineId();
		}
	}

	record IndexedRealtimeUpdate(int scheduledTripIndex, TimetableRealtimeUpdate update) {
	}

	record CarDoorStationLineKey(String stationId, String lineId) {
	}

	record RealtimeEvidence(String providerSnapshotId, Instant providerObservedAt) {
	}
}
