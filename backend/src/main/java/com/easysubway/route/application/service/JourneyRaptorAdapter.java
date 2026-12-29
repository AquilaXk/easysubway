package com.easysubway.route.application.service;

import com.easysubway.journey.application.ActiveJourneySnapshotPort.ActiveJourneySnapshot;
import com.easysubway.journey.application.FacilityAvailabilityPort;
import com.easysubway.journey.application.JourneyAlternatives;
import com.easysubway.journey.application.JourneyCandidate;
import com.easysubway.journey.application.JourneyRaptorPort;
import com.easysubway.journey.application.JourneyRaptorQuery;
import com.easysubway.journey.application.JourneyRealtimePort.RealtimeObservation;
import com.easysubway.journey.application.JourneyRequest;
import com.easysubway.journey.application.JourneyRequestMeasurement;
import com.easysubway.route.application.port.out.RouteCongestionPort;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.ScanWorkspacePool;
import java.time.Clock;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;

public final class JourneyRaptorAdapter implements JourneyRaptorPort {

	private final RouteTimetableRaptorPlanner planner;
	private final JourneyFacilityBlockOverlay facilityBlocks;
	private final RouteCongestionPort congestionPort;

	public JourneyRaptorAdapter() {
		this(ScanWorkspacePool.shared(), FacilityAvailabilityPort.unavailable(), false, Clock.systemUTC(),
			RouteCongestionPort.unavailable());
	}

	public JourneyRaptorAdapter(ScanWorkspacePool workspacePool) {
		this(workspacePool, FacilityAvailabilityPort.unavailable(), false, Clock.systemUTC(),
			RouteCongestionPort.unavailable());
	}

	public JourneyRaptorAdapter(
		ScanWorkspacePool workspacePool,
		FacilityAvailabilityPort facilityAvailabilityPort,
		boolean facilityStatusRequired,
		Clock clock
	) {
		this(workspacePool, facilityAvailabilityPort, facilityStatusRequired, clock, RouteCongestionPort.unavailable());
	}

	public JourneyRaptorAdapter(
		ScanWorkspacePool workspacePool,
		FacilityAvailabilityPort facilityAvailabilityPort,
		boolean facilityStatusRequired,
		Clock clock,
		RouteCongestionPort congestionPort
	) {
		this.planner = new RouteTimetableRaptorPlanner(Objects.requireNonNull(workspacePool, "workspacePool"));
		this.facilityBlocks = new JourneyFacilityBlockOverlay(facilityAvailabilityPort, facilityStatusRequired, clock);
		this.congestionPort = Objects.requireNonNull(congestionPort, "congestionPort");
	}

	public JourneyRaptorAdapter(FacilityAvailabilityPort facilityAvailabilityPort, boolean facilityStatusRequired, Clock clock) {
		this(ScanWorkspacePool.shared(), facilityAvailabilityPort, facilityStatusRequired, clock,
			RouteCongestionPort.unavailable());
	}

	@Override
	public PlanResult plan(
		JourneyRequest request,
		ActiveJourneySnapshot snapshot,
		Instant effectiveInstant,
		RealtimeObservation realtimeOrNull,
		JourneyRequestMeasurement requestMeasurement
	) {
		JourneyRequest requiredRequest = Objects.requireNonNull(request, "request");
		ActiveJourneySnapshot requiredSnapshot = Objects.requireNonNull(snapshot, "snapshot");
		Instant requiredEffectiveInstant = Objects.requireNonNull(effectiveInstant, "effectiveInstant");
		JourneyRequestMeasurement requiredMeasurement = Objects.requireNonNull(requestMeasurement, "requestMeasurement");
		if (requiredRequest.isCancelled()) throw new IllegalStateException("Journey planning was cancelled");

		RaptorRouteBundleRuntimeView routeRuntime = JourneyCandidateMapper.requireRouteRuntime(requiredSnapshot);
		JourneyFacilityBlockOverlay.Capture facilityCapture = facilityBlocks.captureWithStatus(
			requiredRequest.constraintMode(), routeRuntime.compiledTimetable());
		RaptorRealtimeOverlay facilityOverlay = facilityCapture.overlay();

		if (requiredRequest.viaStationId() != null) {
			return JourneyViaChainingPlanner.planChainedVia(
				planner,
				new JourneyViaChainingPlanner.ViaPlanInputs(
					requiredRequest, requiredSnapshot, requiredEffectiveInstant, realtimeOrNull),
				requiredMeasurement,
				routeRuntime,
				facilityCapture
			);
		}

		JourneyRaptorQuery query = JourneyRaptorQuery.from(requiredRequest, requiredEffectiveInstant);

		RaptorRealtimeOverlay realtimeOverlay = JourneyCandidateMapper.requireRealtimeOverlay(
			requiredRequest, requiredSnapshot, routeRuntime, realtimeOrNull, query, facilityOverlay);
		RouteTimetableRaptorPlanner.JourneyPlan planned = planner.journeyItineraries(
			query,
			routeRuntime.compiledTimetable(),
			realtimeOverlay,
			requiredMeasurement,
			requiredRequest.requestId(),
			requiredSnapshot.routeBundleSha256(),
			requiredSnapshot.generation(),
			routeRuntime.fareCatalog(),
			congestionPort
		);
		List<RouteTimetableRaptorPlanner.JourneyItinerary> itineraries = planned.itineraries();
		if (requiredRequest.isCancelled()) throw new IllegalStateException("Journey planning was cancelled");
		if (itineraries.isEmpty()) {
			return new PlanResult(requiredRequest.requestId(), List.of(), planned.scanMetrics(),
				JourneyRaptorPort.RouteBoundaryReceipt.observed(0),
				JourneyCandidateMapper.measurementReceipt(requiredRequest, requiredSnapshot, requiredMeasurement,
					planned.measurementObservation()));
		}

		// #469: 결과 구성은 planner가 정했다. 여정마다 대표 묶음과 출발·환승·도착역 엘리베이터 고장 안내를 붙인다.
		List<JourneyCandidate> candidates = itineraries.stream()
			.map(itinerary -> {
				List<String> stationAdvisories = JourneyFacilityBlockOverlay.stationElevatorAdvisories(
					routeRuntime, requiredRequest.originStationId(), requiredRequest.destinationStationId(),
					itinerary.legs(), facilityCapture);
				return JourneyCandidateMapper.toCandidate(
						requiredRequest, requiredEffectiveInstant, itinerary, routeRuntime.fareCatalog(),
						stationAdvisories)
					.withAlternativeCategories(JourneyCandidateMapper.ordered(itinerary.alternativeCategories()));
			})
			.toList();
		if (new HashSet<>(candidates.stream().map(JourneyCandidate::journeyId).toList()).size()
			!= candidates.size()) {
			throw new IllegalArgumentException("RAPTOR returned duplicate Journey paths");
		}
		return new PlanResult(requiredRequest.requestId(), candidates, planned.scanMetrics(),
			JourneyRaptorPort.RouteBoundaryReceipt.observed(0),
			JourneyCandidateMapper.measurementReceipt(requiredRequest, requiredSnapshot, requiredMeasurement,
				planned.measurementObservation()),
			new JourneyAlternatives.StairFreeAlternative(planned.stairFreeStatus(), facilityCapture.status()));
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
		return JourneyViaChainingPlanner.chainLegs(
			request, timetable, leg1, leg2, lastRide1, firstRide2, realtimeOverlay);
	}

	static int resolveFootpathTransition(
		RouteTimetableRaptorPlanner.OutOfStationFootpath[] footpaths,
		int fromLine,
		int toLine,
		int profileBit,
		RaptorCompiledTimetable timetable
	) {
		return JourneyViaChainingPlanner.resolveFootpathTransition(
			footpaths, fromLine, toLine, profileBit, timetable, null);
	}

	static JourneyCandidate.Fare calculateFare(
		RouteTimetableRaptorPlanner.JourneyItinerary itinerary,
		Map<String, OfficialFareQuote> fareQuotes
	) {
		return JourneyCandidateMapper.calculateFare(itinerary, fareQuotes);
	}

	static JourneyCandidate.Fare calculateFare(
		RouteTimetableRaptorPlanner.JourneyItinerary itinerary,
		FareCatalog fareCatalog
	) {
		return JourneyCandidateMapper.calculateFare(itinerary, fareCatalog);
	}
}
