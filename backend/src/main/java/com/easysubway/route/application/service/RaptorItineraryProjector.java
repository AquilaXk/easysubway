package com.easysubway.route.application.service;

import com.easysubway.journey.application.JourneyAlternatives;
import com.easysubway.journey.application.JourneyProfileRaptorPort;
import com.easysubway.journey.application.JourneyRequestMeasurement;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PlatformGap;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.AlightingCarDoor;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyAccessKind;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyAccessProjection;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyItinerary;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyLegProjection;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyPlan;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyRideProjection;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyStopProjection;
import com.easysubway.route.application.service.RaptorTimetableModels.Label;
import com.easysubway.route.application.service.RaptorTimetableModels.RealtimeEvidence;
import com.easysubway.route.application.service.RaptorTimetableModels.RideLeg;
import com.easysubway.route.application.service.RaptorTimetableModels.ScanInput;
import com.easysubway.route.application.service.RaptorTimetableModels.ScanResult;
import com.easysubway.route.application.service.RaptorTimetableModels.ServiceDay;
import com.easysubway.route.domain.ConstraintMode;
import com.easysubway.route.domain.ProfileWalkTimeCalculator.MobilityPreset;
import com.easysubway.route.domain.TransferConnectionRisk;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.SERVICE_ZONE;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.STAIR_ACCESS_UNCONFIRMED;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.STRICT_PROFILE_MASK;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.TARGET_FACILITY_TRANSFER;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.getTransferLimitSeconds;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.journeyTransferSeconds;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

final class RaptorItineraryProjector {

	private RaptorItineraryProjector() {}

	static JourneyPlan buildJourneyPlan(
		ScanInput input,
		RaptorCompiledTimetable timetable,
		RaptorRealtimeOverlay realtimeOverlay,
		ScanResult scanResult,
		JourneyRequestMeasurement requestMeasurement,
		String requestId,
		String routeBundleSha256,
		long generation
	) {
		List<JourneyItinerary> itineraries = journeyItineraries(input, timetable, realtimeOverlay, scanResult);
		var measurementObservation = requestMeasurement.observeDirectRaptor(
			requestId, routeBundleSha256, generation);
		JourneyAlternatives.StairFreeStatus stairFreeStatus = itineraries.isEmpty() ? null
			: JourneyAlternatives.stairFreeStatus(
				itineraries.stream().anyMatch(JourneyItinerary::stairFree),
				scanResult.selection().stairFreeOmitted(),
				itineraries.stream().anyMatch(JourneyItinerary::unconfirmedStairFreeTransfer));
		return new JourneyPlan(itineraries, scanResult.scanMetrics(), measurementObservation, stairFreeStatus);
	}

	static List<JourneyItinerary> journeyItineraries(
		ScanInput input,
		RaptorCompiledTimetable timetable,
		RaptorRealtimeOverlay realtimeOverlay,
		ScanResult scanResult
	) {
		// #469: 도착역 라벨은 이미 결과 구성 규칙(composeAlternatives)으로 alternativeCount개 이하로 골라 정렬돼 있다.
		JourneyAlternatives.Selection<Label> selection = scanResult.selection();
		List<JourneyItinerary> raw = new ArrayList<>(selection.items().size());
		for (int index = 0; index < selection.items().size(); index += 1) {
			Label label = selection.items().get(index);
			raw.add(toJourneyItinerary(input, timetable, label).withComposition(selection.categories().get(index),
				RaptorDestinationComposition.hasUnconfirmedStairFreeTransfer(
					timetable, label, input.accessProfileBit(), realtimeOverlay)));
		}
		return RaptorDestinationComposition.assignPersonas(raw);
	}

	static JourneyItinerary toJourneyItinerary(
		ScanInput input,
		RaptorCompiledTimetable timetable,
		Label label
	) {
		List<JourneyLegProjection> legs = new ArrayList<>();
		List<RideLeg> path = label.path();
		RideLeg firstRide = path.getFirst();
		for (int index = 0; index < path.size(); index += 1) {
			RideLeg ride = path.get(index);
			if (index > 0) {
				RideLeg previous = path.get(index - 1);
				int transferTransition = label.accessTransitions()[index];
				int verifiedTransferSeconds = journeyTransferSeconds(input,
					timetable.transitionDurationSeconds(transferTransition),
					timetable.transitionDistanceMeters(transferTransition),
					timetable.transitionMeasuredDurationPrimary(transferTransition));
				boolean isOutOfStation = timetable.isOutOfStationTransition(transferTransition);
				String transferType = isOutOfStation ? "OUT_OF_STATION" : null;
				Boolean farePenaltyApplies = null;
				Integer transferLimitMinutes = null;
				if (isOutOfStation) {
					int elapsed = ride.departureSeconds() - previous.arrivalSeconds();
					int limit = getTransferLimitSeconds(previous.arrivalSeconds(), ride.departureSeconds());
					boolean timeout = elapsed > limit;
					farePenaltyApplies = timeout;
					transferLimitMinutes = limit / 60;
				}
				long elapsedSeconds = Duration.between(
					previous.realtimeArrivalTime(input.serviceDay()),
					ride.realtimeDepartureTime(input.serviceDay())
				).getSeconds();
				Integer nextHeadwaySeconds = timetable.nextHeadwaySeconds(
					ride.serviceDay(input.serviceDay()).date(),
					ride.fromStationId(),
					ride.toStationId(),
					ride.lineId(),
					ride.departureSeconds(),
					ride.realtimeOverlay()
				);
				TransferConnectionRisk connectionRisk = TransferConnectionRisk.evaluate(
					elapsedSeconds - verifiedTransferSeconds,
					verifiedTransferSeconds,
					nextHeadwaySeconds
				);
				List<AlightingCarDoor> fastTransferCarDoors = fastTransferCarDoorsOnly(
					((JourneyRideProjection) legs.getLast()).alightingCarDoors()
				);
				legs.add(new JourneyAccessProjection(
					JourneyAccessKind.TRANSFER,
					previous.toStationId(),
					ride.fromStationId(),
					verifiedTransferSeconds,
					timetable.transitionDistanceMeters(transferTransition),
					timetable.transitionIncludesStairs(transferTransition),
					timetable.transitionVerified(transferTransition),
					timetable.transitionVerificationStatus(transferTransition),
					transferType,
					farePenaltyApplies,
					transferLimitMinutes,
					timetable.transitionStairAccess(transferTransition) == STAIR_ACCESS_UNCONFIRMED,
					connectionRisk,
					fastTransferCarDoors
				));
			}
			RealtimeEvidence evidence = ride.realtimeOverlay().evidence(ride.scheduledTrip());
			boolean nextIsTransfer = (index + 1 < path.size());
			boolean stepFree = stepFreeAlightingCarDoors(input.mobilityPreset(), input.constraintMode());
			String boardingStopLineId = ride.scheduledTrip().lineId(ride.fromIndex());
			String alightingStopLineId = ride.scheduledTrip().lineId(ride.toIndex());
			List<AlightingCarDoor> alightingCarDoors = selectAlightingCarDoors(
				timetable,
				ride.toStationId(),
				alightingStopLineId,
				ride.lineId(),
				ride.scheduledTrip().trip().directionId(),
				nextIsTransfer,
				stepFree
			);
			List<JourneyStopProjection> stops = new ArrayList<>();
			for (int i = ride.fromIndex(); i <= ride.toIndex(); i++) {
				if (i == ride.fromIndex() || i == ride.toIndex()
						|| ride.scheduledTrip().allowsPickup(i) || ride.scheduledTrip().allowsDropOff(i)) {
					String stationId = ride.scheduledTrip().stationId(i);
					Instant plannedArr = i == ride.fromIndex() ? null
						: serviceInstant(ride.serviceDay(input.serviceDay()), ride.scheduledTrip().arrivalSeconds(i));
					Instant plannedDep = i == ride.toIndex() ? null
						: serviceInstant(ride.serviceDay(input.serviceDay()), ride.scheduledTrip().departureSeconds(i));
					Instant realtimeArr = evidence == null || i == ride.fromIndex() ? null
						: serviceInstant(ride.serviceDay(input.serviceDay()), ride.realtimeOverlay().arrivalSeconds(ride.scheduledTrip(), i));
					Instant realtimeDep = evidence == null || i == ride.toIndex() ? null
						: serviceInstant(ride.serviceDay(input.serviceDay()), ride.realtimeOverlay().departureSeconds(ride.scheduledTrip(), i));
					stops.add(new JourneyStopProjection(
						stationId, plannedArr, plannedDep, realtimeArr, realtimeDep
					));
				}
			}
			legs.add(new JourneyRideProjection(
				ride.lineId(),
				ride.tripId(),
				ride.scheduledTrip().lastStationId(),
				ride.fromStationId(),
				ride.toStationId(),
				ride.trip().servicePattern(),
				ride.plannedDepartureTime(input.serviceDay()),
				ride.plannedArrivalTime(input.serviceDay()),
				evidence == null ? null : ride.realtimeDepartureTime(input.serviceDay()),
				evidence == null ? null : ride.realtimeArrivalTime(input.serviceDay()),
				List.copyOf(stops),
				alightingCarDoors,
				selectPlatformGaps(
					timetable, ride.fromStationId(), boardingStopLineId, ride.lineId(),
					ride.scheduledTrip().trip().directionId()),
				selectPlatformGaps(
					timetable, ride.toStationId(), alightingStopLineId, ride.lineId(),
					ride.scheduledTrip().trip().directionId()),
				ride.trip().serviceClass()
			));
		}
		RideLeg lastRide = path.getLast();
		return new JourneyItinerary(
			input.serviceDay().date(),
			serviceInstant(input.serviceDay(), label.startSeconds()),
			lastRide.plannedArrivalTime(input.serviceDay()),
			firstRide.realtimeOverlay().available()
				? serviceInstant(input.serviceDay(), label.startSeconds()) : null,
			lastRide.realtimeOverlay().available()
				? lastRide.realtimeArrivalTime(input.serviceDay())
				: null,
			itineraryMetrics(legs, input.boardingSlackSeconds()),
			List.copyOf(legs)
		);
	}

	static JourneyProfileRaptorPort.ItineraryMetrics itineraryMetrics(
		List<JourneyLegProjection> legs,
		int boardingSlackSeconds
	) {
		Objects.requireNonNull(legs, "legs");
		if (boardingSlackSeconds < 0) throw new IllegalArgumentException("boardingSlackSeconds must not be negative");
		long accessMovementSeconds = 0;
		long accessDistanceMeters = 0;
		long accessibilityBurden = 0;
		int rideCount = 0;
		JourneyRideProjection previousRide = null;
		JourneyAccessProjection pendingTransfer = null;
		long minimumTransferSlack = Long.MAX_VALUE;
		for (JourneyLegProjection leg : legs) {
			if (leg instanceof JourneyAccessProjection access) {
				if (access.verified()) {
					accessMovementSeconds = Math.addExact(accessMovementSeconds, access.durationSeconds());
					accessDistanceMeters = Math.addExact(accessDistanceMeters, access.distanceMeters());
					if (access.includesStairs()) accessibilityBurden = Math.addExact(accessibilityBurden, 1);
				}
				pendingTransfer = access;
				continue;
			}
			JourneyRideProjection ride = (JourneyRideProjection) leg;
			if (previousRide != null) {
				if (pendingTransfer == null) {
					throw new IllegalArgumentException("consecutive rides require a verified transfer");
				}
				Instant previousArrival = effectiveArrival(previousRide);
				Instant nextDeparture = effectiveDeparture(ride);
				long slack = Duration.between(previousArrival, nextDeparture).getSeconds()
					- pendingTransfer.durationSeconds() - boardingSlackSeconds;
				if (slack < 0) throw new IllegalArgumentException("selected transfer must remain feasible");
				minimumTransferSlack = Math.min(minimumTransferSlack, slack);
				pendingTransfer = null;
			}
			previousRide = ride;
			rideCount += 1;
		}
		if (rideCount == 0) throw new IllegalArgumentException("profile metrics require at least one ride");
		int transfersUsed = rideCount - 1;
		JourneyProfileRaptorPort.ConnectionSlack connectionSlack = transfersUsed == 0
			? new JourneyProfileRaptorPort.NoTransfer()
			: new JourneyProfileRaptorPort.MinimumTransferSeconds(minimumTransferSlack);
		return new JourneyProfileRaptorPort.ItineraryMetrics(
			transfersUsed, accessMovementSeconds, accessDistanceMeters, accessibilityBurden, connectionSlack);
	}

	static Instant effectiveDeparture(JourneyRideProjection ride) {
		return ride.realtimeDepartureTime() == null ? ride.plannedDepartureTime() : ride.realtimeDepartureTime();
	}

	static Instant effectiveArrival(JourneyRideProjection ride) {
		return ride.realtimeArrivalTime() == null ? ride.plannedArrivalTime() : ride.realtimeArrivalTime();
	}

	static Instant serviceInstant(ServiceDay serviceDay, int seconds) {
		return serviceDay.date().atStartOfDay(SERVICE_ZONE).plusSeconds(seconds).toInstant();
	}

	static boolean stepFreeAlightingCarDoors(com.easysubway.journey.application.JourneyRequest request) {
		return request.constraintMode() == com.easysubway.journey.application.JourneyRequest.ConstraintMode.REQUIRE_STEP_FREE
			|| RouteTimetableRaptorPlanner.mobilityPreset(request.mobilityProfile()) == MobilityPreset.STEP_FREE;
	}

	static boolean stepFreeAlightingCarDoors(MobilityPreset mobilityPreset, ConstraintMode constraintMode) {
		return constraintMode == ConstraintMode.STRICT_STEP_FREE
			|| mobilityPreset == MobilityPreset.STEP_FREE;
	}

	static boolean stepFreeAlightingCarDoors(MobilityPreset mobilityPreset, int accessProfileBit) {
		return (accessProfileBit & STRICT_PROFILE_MASK) != 0
			|| mobilityPreset == MobilityPreset.STEP_FREE;
	}

	static List<AlightingCarDoor> selectAlightingCarDoors(
		RaptorCompiledTimetable timetable,
		String stationId,
		String stopLineId,
		String routeLineId,
		String directionId,
		boolean nextIsTransfer,
		boolean stepFree
	) {
		List<AlightingCarDoor> byStopLine = timetable.selectAlightingCarDoors(
			stationId, stopLineId, directionId, nextIsTransfer, stepFree);
		if (!byStopLine.isEmpty() || Objects.equals(stopLineId, routeLineId)) {
			return byStopLine;
		}
		return timetable.selectAlightingCarDoors(stationId, routeLineId, directionId, nextIsTransfer, stepFree);
	}

	static List<PlatformGap> selectPlatformGaps(
		RaptorCompiledTimetable timetable,
		String stationId,
		String stopLineId,
		String routeLineId,
		String directionId
	) {
		List<PlatformGap> byStopLine = timetable.platformGaps(stationId, stopLineId, directionId);
		if (!byStopLine.isEmpty() || Objects.equals(stopLineId, routeLineId)) {
			return byStopLine;
		}
		return timetable.platformGaps(stationId, routeLineId, directionId);
	}

	static List<AlightingCarDoor> fastTransferCarDoorsOnly(List<AlightingCarDoor> alightingCarDoors) {
		if (alightingCarDoors == null || alightingCarDoors.isEmpty()) {
			return List.of();
		}
		return alightingCarDoors.stream()
			.filter(door -> TARGET_FACILITY_TRANSFER.equals(door.targetFacilityType()))
			.toList();
	}
}
