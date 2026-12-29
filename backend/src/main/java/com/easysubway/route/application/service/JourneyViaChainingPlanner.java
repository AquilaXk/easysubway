package com.easysubway.route.application.service;

import com.easysubway.journey.application.ActiveJourneySnapshotPort.ActiveJourneySnapshot;
import com.easysubway.journey.application.JourneyAlternatives;
import com.easysubway.journey.application.JourneyCandidate;
import com.easysubway.journey.application.JourneyProfileRaptorPort;
import com.easysubway.journey.application.JourneyRaptorPort;
import com.easysubway.journey.application.JourneyRaptorPort.PlanResult;
import com.easysubway.journey.application.JourneyRaptorQuery;
import com.easysubway.journey.application.JourneyRealtimePort.RealtimeObservation;
import com.easysubway.journey.application.JourneyRequest;
import com.easysubway.journey.application.JourneyRequestMeasurement;
import com.easysubway.journey.application.ServiceDayResolver;
import com.easysubway.route.domain.TransferConnectionRisk;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class JourneyViaChainingPlanner {

	private JourneyViaChainingPlanner() {
	}

	record ViaPlanInputs(
		JourneyRequest request,
		ActiveJourneySnapshot snapshot,
		Instant effectiveInstant,
		RealtimeObservation realtimeOrNull
	) {
	}

	static PlanResult planChainedVia(
		RouteTimetableRaptorPlanner planner,
		ViaPlanInputs inputs,
		JourneyRequestMeasurement requiredMeasurement,
		RaptorRouteBundleRuntimeView routeRuntime,
		JourneyFacilityBlockOverlay.Capture facilityCapture
	) {
		JourneyRequest requiredRequest = inputs.request();
		ActiveJourneySnapshot requiredSnapshot = inputs.snapshot();
		Instant requiredEffectiveInstant = inputs.effectiveInstant();
		RealtimeObservation realtimeOrNull = inputs.realtimeOrNull();
		RaptorRealtimeOverlay facilityOverlay = facilityCapture.overlay();
		String viaStationId = requiredRequest.viaStationId();
		var timetable = routeRuntime.compiledTimetable();

		JourneyRequest leg1Request = new JourneyRequest(
			requiredRequest.requestId(),
			requiredRequest.originStationId(),
			viaStationId,
			null,
			requiredRequest.departure(),
			requiredRequest.timePolicy(),
			requiredRequest.walkingPace(),
			requiredRequest.mobilityProfile(),
			requiredRequest.constraintMode(),
			requiredRequest.maxTransfers(),
			3,
			requiredRequest.cancellationSignal(),
			requiredRequest.excludeLines(),
			requiredRequest.excludeExpress(),
			requiredRequest.farePreference(),
			requiredRequest.avoidCrowded()
		);
		JourneyRaptorQuery leg1Query = JourneyRaptorQuery.from(leg1Request, requiredEffectiveInstant);
		RaptorRealtimeOverlay realtimeOverlay1 = JourneyCandidateMapper.requireRealtimeOverlay(
			leg1Request, requiredSnapshot, routeRuntime, realtimeOrNull, leg1Query, facilityOverlay);

		RouteTimetableRaptorPlanner.JourneyPlan planned1 = planner.journeyItineraries(
			leg1Query,
			timetable,
			realtimeOverlay1,
			requiredMeasurement,
			requiredRequest.requestId(),
			requiredSnapshot.routeBundleSha256(),
			requiredSnapshot.generation(),
			routeRuntime.fareCatalog(),
			null
		);

		List<RouteTimetableRaptorPlanner.JourneyItinerary> itineraries1 = planned1.itineraries();
		if (itineraries1.isEmpty()) {
			return new PlanResult(requiredRequest.requestId(), List.of(), planned1.scanMetrics(),
				JourneyRaptorPort.RouteBoundaryReceipt.observed(0),
				JourneyCandidateMapper.measurementReceipt(requiredRequest, requiredSnapshot, requiredMeasurement,
					planned1.measurementObservation()));
		}

		int totalRoutes = planned1.scanMetrics().expandedRoutes();
		int totalTrips = planned1.scanMetrics().expandedTrips();
		int totalTransfers = planned1.scanMetrics().expandedTransfers();

		List<RouteTimetableRaptorPlanner.JourneyItinerary> chainedItineraries = new ArrayList<>();
		Map<Leg2ScanKey, Leg2ScanResult> leg2Cache = new LinkedHashMap<>();

		int viaStation = timetable.stationIndex(viaStationId);

		for (RouteTimetableRaptorPlanner.JourneyItinerary leg1 : itineraries1) {
			RouteTimetableRaptorPlanner.JourneyRideProjection lastRide1 = findLastRide(leg1);
			int leg1RideCount = countRides(leg1);
			int fromLine = timetable.lineIndex(lastRide1.lineId());
			Instant leg1Arrival = RaptorItineraryProjector.effectiveArrival(lastRide1);
			int maxTransfers2PassThrough = requiredRequest.maxTransfers() - (leg1RideCount - 1);
			if (maxTransfers2PassThrough >= 0) {
				JourneyRequest passThroughRequest = new JourneyRequest(
					requiredRequest.requestId(),
					viaStationId,
					requiredRequest.destinationStationId(),
					null,
					new JourneyRequest.Departure.Scheduled(leg1Arrival),
					requiredRequest.timePolicy(),
					requiredRequest.walkingPace(),
					requiredRequest.mobilityProfile(),
					requiredRequest.constraintMode(),
					maxTransfers2PassThrough,
					3,
					requiredRequest.cancellationSignal(),
					requiredRequest.excludeLines(),
					requiredRequest.excludeExpress(),
					requiredRequest.farePreference(),
					requiredRequest.avoidCrowded()
				);
				JourneyRaptorQuery passThroughQuery = JourneyRaptorQuery.from(passThroughRequest, leg1Arrival);
				RaptorRealtimeOverlay realtimeOverlayPassThrough =
					JourneyCandidateMapper.requireRealtimeOverlay(
						passThroughRequest, requiredSnapshot, routeRuntime, realtimeOrNull, leg1.serviceDate(),
						facilityOverlay);
				RouteTimetableRaptorPlanner.JourneyPlan passThroughPlan = planner.sameTripPassThroughItineraries(
					passThroughQuery,
					timetable,
					leg1.serviceDate(),
					lastRide1.tripId(),
					lastRide1.lineId(),
					leg1Arrival,
					realtimeOverlayPassThrough,
					requiredMeasurement,
					requiredRequest.requestId(),
					requiredSnapshot.routeBundleSha256(),
					requiredSnapshot.generation()
				);
				totalRoutes += passThroughPlan.scanMetrics().expandedRoutes();
				totalTrips += passThroughPlan.scanMetrics().expandedTrips();
				totalTransfers += passThroughPlan.scanMetrics().expandedTransfers();
				for (RouteTimetableRaptorPlanner.JourneyItinerary leg2 : passThroughPlan.itineraries()) {
					RouteTimetableRaptorPlanner.JourneyRideProjection firstRide2 = findFirstRide(leg2);
					RouteTimetableRaptorPlanner.JourneyItinerary chained = chainLegs(
						requiredRequest,
						timetable,
						leg1,
						leg2,
						lastRide1,
						firstRide2,
						realtimeOverlayPassThrough
					);
					if (chained != null) {
						chainedItineraries.add(chained);
					}
				}
			}

			int maxTransfers2 = requiredRequest.maxTransfers() - leg1RideCount;
			if (maxTransfers2 < 0) {
				continue;
			}
			for (int readySlackSeconds : leg2ReadySlacks(
				requiredRequest, timetable, viaStation, fromLine, facilityOverlay
			)) {
				Instant leg2ReadyAt = leg1Arrival.plusSeconds(readySlackSeconds);
				Leg2ScanKey scanKey = new Leg2ScanKey(leg2ReadyAt, maxTransfers2);
				Leg2ScanResult cached = leg2Cache.get(scanKey);
				if (cached == null) {
					JourneyRequest leg2Request = new JourneyRequest(
						requiredRequest.requestId(),
						viaStationId,
						requiredRequest.destinationStationId(),
						null,
						new JourneyRequest.Departure.Scheduled(leg2ReadyAt),
						requiredRequest.timePolicy(),
						requiredRequest.walkingPace(),
						requiredRequest.mobilityProfile(),
						requiredRequest.constraintMode(),
						maxTransfers2,
						3,
						requiredRequest.cancellationSignal(),
						requiredRequest.excludeLines(),
						requiredRequest.excludeExpress(),
						requiredRequest.farePreference(),
						requiredRequest.avoidCrowded()
					);
					JourneyRaptorQuery leg2Query = JourneyRaptorQuery.from(leg2Request, leg2ReadyAt);
					RaptorRealtimeOverlay realtimeOverlay2 =
						JourneyCandidateMapper.requireRealtimeOverlay(
							leg2Request, requiredSnapshot, routeRuntime, realtimeOrNull, leg2Query, facilityOverlay);
					// leg2는 경유역 이후 후속 승차 구간(rideCount > 1)이므로 실시간 피드가 없는 ITX-청춘 환승을 허용한다.
					JourneyRaptorQuery leg2ScanQuery = leg2Request.timePolicy() == JourneyRequest.TimePolicy.REALTIME_REQUIRED
						? new JourneyRaptorQuery(
							leg2Query.requestId(), leg2Query.originStationId(), leg2Query.destinationStationId(),
							null, leg2Query.temporalQuery(), JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
							leg2Query.walkingPace(), leg2Query.mobilityProfile(), leg2Query.constraintMode(),
							leg2Query.maxTransfers(), leg2Query.alternativeCount(), leg2Query.cancellationSignal(),
							leg2Query.excludeLines(), leg2Query.excludeExpress(), leg2Query.farePreference(),
							leg2Query.avoidCrowded())
						: leg2Query;

					RouteTimetableRaptorPlanner.JourneyPlan planned2 = planner.journeyItineraries(
						leg2ScanQuery,
						timetable,
						realtimeOverlay2,
						requiredMeasurement,
						requiredRequest.requestId(),
						requiredSnapshot.routeBundleSha256(),
						requiredSnapshot.generation(),
						routeRuntime.fareCatalog(),
						null
					);
					totalRoutes += planned2.scanMetrics().expandedRoutes();
					totalTrips += planned2.scanMetrics().expandedTrips();
					totalTransfers += planned2.scanMetrics().expandedTransfers();
					cached = new Leg2ScanResult(planned2.itineraries(), realtimeOverlay2);
					leg2Cache.put(scanKey, cached);
				}

				for (RouteTimetableRaptorPlanner.JourneyItinerary leg2 : cached.itineraries()) {
					RouteTimetableRaptorPlanner.JourneyRideProjection firstRide2 = findFirstRide(leg2);
					RouteTimetableRaptorPlanner.JourneyItinerary chained = chainLegs(
						requiredRequest,
						timetable,
						leg1,
						leg2,
						lastRide1,
						firstRide2,
						cached.realtimeOverlay()
					);
					if (chained != null) {
						chainedItineraries.add(chained);
					}
				}
			}
		}

		JourneyRaptorPort.ScanMetrics combinedScanMetrics = new JourneyRaptorPort.ScanMetrics(
			totalRoutes, totalTrips, totalTransfers);

		if (chainedItineraries.isEmpty()) {
			return new PlanResult(requiredRequest.requestId(), List.of(), combinedScanMetrics,
				JourneyRaptorPort.RouteBoundaryReceipt.observed(0),
				JourneyCandidateMapper.measurementReceipt(requiredRequest, requiredSnapshot, requiredMeasurement,
					planned1.measurementObservation()));
		}

		Comparator<ChainedCandidate> arrivalOrder = Comparator
			.comparing((ChainedCandidate chained) -> chained.candidate().realtimeArrivalTime() != null
				? chained.candidate().realtimeArrivalTime()
				: chained.candidate().plannedArrivalTime())
			.thenComparingInt(chained -> chained.candidate().transferCount())
			.thenComparingLong(chained -> chained.candidate().durationSeconds());
		List<ChainedCandidate> candidates = new ArrayList<>();
		for (RouteTimetableRaptorPlanner.JourneyItinerary itinerary : chainedItineraries) {
			List<String> stationAdvisories = JourneyFacilityBlockOverlay.stationElevatorAdvisories(
				routeRuntime, requiredRequest.originStationId(), requiredRequest.destinationStationId(),
				itinerary.legs(), facilityCapture);
			candidates.add(new ChainedCandidate(
				JourneyCandidateMapper.toCandidate(
					requiredRequest, requiredEffectiveInstant, itinerary, routeRuntime.fareCatalog(), stationAdvisories),
				itinerary.unconfirmedStairFreeTransfer()));
		}
		candidates.sort(arrivalOrder);

		Map<String, ChainedCandidate> unique = new LinkedHashMap<>();
		for (ChainedCandidate c : candidates) {
			unique.putIfAbsent(c.candidate().journeyId(), c);
		}
		// #469: 직행 검색과 같은 결과 구성 규칙으로 경유 여정을 고른다.
		JourneyAlternatives.Selection<ChainedCandidate> selection = JourneyAlternatives.compose(
			List.copyOf(unique.values()), requiredRequest.alternativeCount(),
			requiredRequest.mobilityProfile() == JourneyRequest.MobilityProfile.STEP_FREE
				&& requiredRequest.constraintMode() == JourneyRequest.ConstraintMode.NONE,
			arrivalOrder, chained -> chained.candidate().transferCount() + 1,
			chained -> chained.candidate().accessibility().stairFree());
		List<JourneyCandidate> finalCandidates = new ArrayList<>(selection.items().size());
		for (int index = 0; index < selection.items().size(); index += 1) {
			finalCandidates.add(selection.items().get(index).candidate()
				.withAlternativeCategories(JourneyCandidateMapper.ordered(selection.categories().get(index))));
		}
		JourneyAlternatives.StairFreeStatus stairFreeStatus = JourneyAlternatives.stairFreeStatus(
			finalCandidates.stream().anyMatch(candidate -> candidate.accessibility().stairFree()),
			selection.stairFreeOmitted(),
			selection.items().stream().anyMatch(ChainedCandidate::unconfirmedStairFreeTransfer));

		return new PlanResult(requiredRequest.requestId(), finalCandidates, combinedScanMetrics,
			JourneyRaptorPort.RouteBoundaryReceipt.observed(0),
			JourneyCandidateMapper.measurementReceipt(requiredRequest, requiredSnapshot, requiredMeasurement,
				planned1.measurementObservation()),
			new JourneyAlternatives.StairFreeAlternative(stairFreeStatus, facilityCapture.status()));
	}

	static RouteTimetableRaptorPlanner.JourneyItinerary chainLegs(
		JourneyRequest request,
		RaptorCompiledTimetable timetable,
		RouteTimetableRaptorPlanner.JourneyItinerary leg1,
		RouteTimetableRaptorPlanner.JourneyItinerary leg2,
		RouteTimetableRaptorPlanner.JourneyRideProjection lastRide1,
		RouteTimetableRaptorPlanner.JourneyRideProjection firstRide2,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		String via = request.viaStationId();
		int station = timetable.stationIndex(via);
		Instant leg1Arrival = RaptorItineraryProjector.effectiveArrival(lastRide1);
		Instant leg2Departure = RaptorItineraryProjector.effectiveDeparture(firstRide2);
		long availableSlack = Duration.between(leg1Arrival, leg2Departure).getSeconds();

		if (leg1.serviceDate().equals(leg2.serviceDate())
			&& lastRide1.tripId().equals(firstRide2.tripId())
			&& lastRide1.lineId().equals(firstRide2.lineId())
			&& availableSlack >= 0
			&& !firstRide2.plannedDepartureTime().isBefore(lastRide1.plannedArrivalTime())) {
			return chainSameTripPassThrough(request, via, leg1, leg2, lastRide1, firstRide2);
		}

		int duration = 0;
		int distance = 0;
		boolean includesStairs = false;
		boolean verified = true;
		String status = "VERIFIED";
		String transferType = null;
		Boolean farePenaltyApplies = null;
		Integer transferLimitMinutes = null;
		boolean junctionUnconfirmedStairFree = false;
		boolean junctionStairAccessUnconfirmed = false;

		int fromLine = timetable.lineIndex(lastRide1.lineId());
		int toLine = timetable.lineIndex(firstRide2.lineId());
		if (requiresJunctionTransition(timetable, station, fromLine, toLine)) {
			int profileBit = accessProfileBit(request.mobilityProfile(), request.constraintMode());
			// #453: 같은 환승 쌍에 비검증 후보가 앞서도 검증 후보를 먼저 고른다. 검증 후보가 없으면 역 밖 보행을 보고, 그래도 없으면 버린다.
			int transition = resolveJunctionTransition(timetable, station, fromLine, toLine, profileBit, realtimeOverlay);

			if (transition < 0) {
				return null;
			}

			distance = timetable.transitionDistanceMeters(transition);
			duration = RouteTimetableRaptorPlanner.verifiedTransferSeconds(
				request,
				timetable.transitionDurationSeconds(transition),
				distance,
				timetable.transitionMeasuredDurationPrimary(transition)
			);
			includesStairs = timetable.transitionIncludesStairs(transition);
			verified = timetable.transitionVerified(transition);
			status = timetable.transitionVerificationStatus(transition);
			junctionStairAccessUnconfirmed = timetable.transitionStairAccess(transition)
				== RouteTimetableRaptorPlanner.STAIR_ACCESS_UNCONFIRMED;
			if (includesStairs) {
				// #469 F1: 경유역 접속 환승의 계단 상태가 미확정이거나 근거 없는 계단 없는 동선이 있으면 확정할 수 없다.
				junctionUnconfirmedStairFree = RaptorDestinationComposition.unconfirmedStairFreeTransfer(
					timetable, transition, profileBit, realtimeOverlay);
			}

			if (timetable.isOutOfStationTransition(transition)) {
				transferType = "OUT_OF_STATION";
				int alightSeconds = ServiceDayResolver.resolve(leg1Arrival).secondsFromServiceDayStart();
				int boardSeconds = ServiceDayResolver.resolve(leg2Departure).secondsFromServiceDayStart();
				int elapsed = (int) availableSlack;
				int limit = RouteTimetableRaptorPlanner.getTransferLimitSeconds(alightSeconds, boardSeconds);
				boolean timeout = elapsed > limit;
				farePenaltyApplies = timeout;
				transferLimitMinutes = limit / 60;
			}
		}

		int boardingSlack = RouteTimetableRaptorPlanner.boardingSlackSeconds(request);
		if (availableSlack < (long) duration + boardingSlack) {
			return null;
		}

		List<RouteTimetableRaptorPlanner.JourneyLegProjection> combinedLegs = new ArrayList<>();
		// #454: 각 구간 여정은 승차로 시작해 승차로 끝난다. 앞 구간의 마지막 승차는 환승 안내를 붙여 다시 만든다.
		List<RouteTimetableRaptorPlanner.JourneyLegProjection> legs1 = leg1.legs();
		for (int i = 0; i < legs1.size() - 1; i++) {
			combinedLegs.add(legs1.get(i));
		}
		boolean stepFree = RaptorItineraryProjector.stepFreeAlightingCarDoors(request);
		List<RouteTimetableRaptorPlanner.AlightingCarDoor> transferHints = timetable.selectAlightingCarDoors(
			lastRide1.toStationId(),
			lastRide1.lineId(),
			timetable.tripDirection(lastRide1.tripId()),
			true,
			stepFree
		);
		var resolvedRide2 = ServiceDayResolver.resolve(leg2Departure);
		Integer nextHeadwaySeconds = timetable.nextHeadwaySeconds(
			resolvedRide2.serviceDate(),
			firstRide2.fromStationId(),
			firstRide2.toStationId(),
			firstRide2.lineId(),
			resolvedRide2.secondsFromServiceDayStart(),
			realtimeOverlay
		);
		TransferConnectionRisk connectionRisk = TransferConnectionRisk.evaluate(
			availableSlack - duration,
			duration,
			nextHeadwaySeconds
		);
		RouteTimetableRaptorPlanner.JourneyAccessProjection junctionTransfer =
			new RouteTimetableRaptorPlanner.JourneyAccessProjection(
				RouteTimetableRaptorPlanner.JourneyAccessKind.TRANSFER,
				via,
				via,
				duration,
				distance,
				includesStairs,
				verified,
				status,
				transferType,
				farePenaltyApplies,
				transferLimitMinutes,
				junctionStairAccessUnconfirmed,
				connectionRisk,
				RaptorItineraryProjector.fastTransferCarDoorsOnly(transferHints)
			);
		combinedLegs.add(new RouteTimetableRaptorPlanner.JourneyRideProjection(
			lastRide1.lineId(),
			lastRide1.tripId(),
			lastRide1.directionStationId(),
			lastRide1.fromStationId(),
			lastRide1.toStationId(),
			lastRide1.servicePattern(),
			lastRide1.plannedDepartureTime(),
			lastRide1.plannedArrivalTime(),
			lastRide1.realtimeDepartureTime(),
			lastRide1.realtimeArrivalTime(),
			lastRide1.stops(),
			transferHints,
			lastRide1.boardingPlatformGaps(),
			lastRide1.alightingPlatformGaps(),
			lastRide1.serviceClass()
		));
		combinedLegs.add(junctionTransfer);
		combinedLegs.addAll(leg2.legs());

		JourneyProfileRaptorPort.ItineraryMetrics metrics =
			RaptorItineraryProjector.itineraryMetrics(combinedLegs, boardingSlack);

		boolean realtime = request.timePolicy() == JourneyRequest.TimePolicy.REALTIME_REQUIRED;
		return new RouteTimetableRaptorPlanner.JourneyItinerary(
			leg1.serviceDate(),
			leg1.plannedDepartureTime(),
			leg2.plannedArrivalTime(),
			realtime ? leg1.realtimeDepartureTime() : null,
			realtime ? leg2.realtimeArrivalTime() : null,
			metrics,
			combinedLegs,
			null,
			null,
			leg1.unconfirmedStairFreeTransfer() || leg2.unconfirmedStairFreeTransfer() || junctionUnconfirmedStairFree
		);
	}

	private static RouteTimetableRaptorPlanner.JourneyItinerary chainSameTripPassThrough(
		JourneyRequest request,
		String viaStationId,
		RouteTimetableRaptorPlanner.JourneyItinerary leg1,
		RouteTimetableRaptorPlanner.JourneyItinerary leg2,
		RouteTimetableRaptorPlanner.JourneyRideProjection lastRide1,
		RouteTimetableRaptorPlanner.JourneyRideProjection firstRide2
	) {
		List<RouteTimetableRaptorPlanner.JourneyLegProjection> legs1 = leg1.legs();
		List<RouteTimetableRaptorPlanner.JourneyLegProjection> legs2 = leg2.legs();
		List<RouteTimetableRaptorPlanner.JourneyLegProjection> combinedLegs =
			new ArrayList<>(legs1.size() + legs2.size() - 1);
		for (int i = 0; i < legs1.size() - 1; i += 1) {
			combinedLegs.add(legs1.get(i));
		}

		List<RouteTimetableRaptorPlanner.JourneyStopProjection> stops1 = lastRide1.stops();
		List<RouteTimetableRaptorPlanner.JourneyStopProjection> stops2 = firstRide2.stops();
		List<RouteTimetableRaptorPlanner.JourneyStopProjection> mergedStops =
			new ArrayList<>(stops1.size() + stops2.size() - 1);
		for (int i = 0; i < stops1.size() - 1; i += 1) {
			mergedStops.add(stops1.get(i));
		}
		RouteTimetableRaptorPlanner.JourneyStopProjection viaEnd = stops1.getLast();
		RouteTimetableRaptorPlanner.JourneyStopProjection viaStart = stops2.getFirst();
		mergedStops.add(new RouteTimetableRaptorPlanner.JourneyStopProjection(
			viaStationId,
			viaEnd.plannedArrivalTime(),
			viaStart.plannedDepartureTime(),
			viaEnd.realtimeArrivalTime(),
			viaStart.realtimeDepartureTime()
		));
		for (int i = 1; i < stops2.size(); i += 1) {
			mergedStops.add(stops2.get(i));
		}

		combinedLegs.add(new RouteTimetableRaptorPlanner.JourneyRideProjection(
			firstRide2.lineId(),
			firstRide2.tripId(),
			firstRide2.directionStationId(),
			lastRide1.fromStationId(),
			firstRide2.toStationId(),
			lastRide1.servicePattern(),
			lastRide1.plannedDepartureTime(),
			firstRide2.plannedArrivalTime(),
			lastRide1.realtimeDepartureTime(),
			firstRide2.realtimeArrivalTime(),
			List.copyOf(mergedStops),
			firstRide2.alightingCarDoors(),
			lastRide1.boardingPlatformGaps(),
			firstRide2.alightingPlatformGaps(),
			firstRide2.serviceClass()
		));
		for (int i = 1; i < legs2.size(); i += 1) {
			combinedLegs.add(legs2.get(i));
		}

		JourneyProfileRaptorPort.ItineraryMetrics metrics =
			RaptorItineraryProjector.itineraryMetrics(
				combinedLegs, RouteTimetableRaptorPlanner.boardingSlackSeconds(request));
		boolean realtime = request.timePolicy() == JourneyRequest.TimePolicy.REALTIME_REQUIRED;
		return new RouteTimetableRaptorPlanner.JourneyItinerary(
			leg1.serviceDate(),
			leg1.plannedDepartureTime(),
			leg2.plannedArrivalTime(),
			realtime ? leg1.realtimeDepartureTime() : null,
			realtime ? leg2.realtimeArrivalTime() : null,
			metrics,
			combinedLegs,
			null,
			null,
			leg1.unconfirmedStairFreeTransfer() || leg2.unconfirmedStairFreeTransfer()
		);
	}

	/** #469: 경유 여정 후보와, 그 여정의 계단 환승에 근거 없는 계단 없는 동선이 있는지. */
	private record ChainedCandidate(JourneyCandidate candidate, boolean unconfirmedStairFreeTransfer) {
	}

	private record Leg2ScanKey(Instant readyAt, int maxTransfers) {
	}

	private record Leg2ScanResult(
		List<RouteTimetableRaptorPlanner.JourneyItinerary> itineraries,
		RaptorRealtimeOverlay realtimeOverlay
	) {
	}

	private static Set<Integer> leg2ReadySlacks(
		JourneyRequest request,
		RaptorCompiledTimetable timetable,
		int station,
		int fromLine,
		RaptorRealtimeOverlay facilityOverlay
	) {
		Set<Integer> slacks = new LinkedHashSet<>();
		int profileBit = accessProfileBit(request.mobilityProfile(), request.constraintMode());
		int lineCount = timetable.lineCount();
		for (int toLine = 0; toLine < lineCount; toLine++) {
			if (toLine == fromLine && !requiresJunctionTransition(timetable, station, fromLine, toLine)) {
				slacks.add(0);
				continue;
			}
			int transition = resolveJunctionTransition(timetable, station, fromLine, toLine, profileBit, facilityOverlay);
			if (transition >= 0) {
				int duration = RouteTimetableRaptorPlanner.verifiedTransferSeconds(
					request,
					timetable.transitionDurationSeconds(transition),
					timetable.transitionDistanceMeters(transition),
					timetable.transitionMeasuredDurationPrimary(transition)
				);
				slacks.add(duration);
			}
		}
		return slacks;
	}

	private static boolean requiresJunctionTransition(
		RaptorCompiledTimetable timetable,
		int station,
		int fromLine,
		int toLine
	) {
		if (fromLine != toLine || timetable.hasExplicitTransferRule(station, fromLine, toLine)) {
			return true;
		}
		RouteTimetableRaptorPlanner.OutOfStationFootpath[] footpaths = timetable.footpathsFromStation(station);
		if (footpaths != null) {
			for (RouteTimetableRaptorPlanner.OutOfStationFootpath footpath : footpaths) {
				if (footpath.fromLine() == fromLine && footpath.toLine() == toLine) {
					return true;
				}
			}
		}
		return false;
	}

	private static int resolveJunctionTransition(
		RaptorCompiledTimetable timetable,
		int station,
		int fromLine,
		int toLine,
		int profileBit,
		RaptorRealtimeOverlay facilityOverlay
	) {
		int transition = timetable.transferTransition(station, fromLine, toLine, profileBit, false, true, facilityOverlay);
		if (transition < 0) {
			transition = resolveFootpathTransition(
				timetable.footpathsFromStation(station), fromLine, toLine, profileBit, timetable, facilityOverlay);
		}
		return transition;
	}

	static int resolveFootpathTransition(
		RouteTimetableRaptorPlanner.OutOfStationFootpath[] footpaths,
		int fromLine,
		int toLine,
		int profileBit,
		RaptorCompiledTimetable timetable,
		RaptorRealtimeOverlay facilityOverlay
	) {
		if (footpaths == null) {
			return -1;
		}
		for (RouteTimetableRaptorPlanner.OutOfStationFootpath fp : footpaths) {
			if (fp.fromLine() == fromLine && fp.toLine() == toLine) {
				int t = timetable.selectTransition(fp.candidateTransitionsDirect(), profileBit, false, true, facilityOverlay);
				if (t >= 0) {
					return t;
				}
			}
		}
		return -1;
	}

	private static RouteTimetableRaptorPlanner.JourneyRideProjection findLastRide(
		RouteTimetableRaptorPlanner.JourneyItinerary itinerary
	) {
		return itinerary.legs().reversed().stream()
			.filter(RouteTimetableRaptorPlanner.JourneyRideProjection.class::isInstance)
			.map(RouteTimetableRaptorPlanner.JourneyRideProjection.class::cast)
			.findFirst()
			.orElseThrow();
	}

	private static RouteTimetableRaptorPlanner.JourneyRideProjection findFirstRide(
		RouteTimetableRaptorPlanner.JourneyItinerary itinerary
	) {
		return itinerary.legs().stream()
			.filter(RouteTimetableRaptorPlanner.JourneyRideProjection.class::isInstance)
			.map(RouteTimetableRaptorPlanner.JourneyRideProjection.class::cast)
			.findFirst()
			.orElseThrow();
	}

	private static int countRides(RouteTimetableRaptorPlanner.JourneyItinerary itinerary) {
		int count = 0;
		for (RouteTimetableRaptorPlanner.JourneyLegProjection leg : itinerary.legs()) {
			if (leg instanceof RouteTimetableRaptorPlanner.JourneyRideProjection) {
				count++;
			}
		}
		return count;
	}

	private static int accessProfileBit(
		JourneyRequest.MobilityProfile mobilityProfile,
		JourneyRequest.ConstraintMode constraintMode
	) {
		int index = switch (mobilityProfile) {
			case STANDARD, NO_STAIRS -> 5;
			case SLOW -> 0;
			case STEP_FREE -> 2;
		};
		int constraint = constraintMode == JourneyRequest.ConstraintMode.REQUIRE_STEP_FREE
			? 0
			: (mobilityProfile == JourneyRequest.MobilityProfile.STEP_FREE ? 1 : 2);
		return 1 << (index * 3 + constraint);
	}
}
