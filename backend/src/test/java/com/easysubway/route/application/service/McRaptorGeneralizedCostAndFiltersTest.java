package com.easysubway.route.application.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.journey.application.JourneyRaptorQuery;
import com.easysubway.journey.application.JourneyRequest;
import com.easysubway.journey.application.JourneyRequestMeasurement;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteAccessData;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteTimetable;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.ServiceCalendar;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitRoute;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitStopTime;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitTrip;
import com.easysubway.route.application.port.out.RouteCongestionPort;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyPlan;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyRideProjection;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZonedDateTime;
import java.util.List;
import java.util.Map;
import java.util.OptionalInt;
import java.util.Set;
import org.junit.jupiter.api.Test;

class McRaptorGeneralizedCostAndFiltersTest {

	private static final String REQUEST_ID = "01K1Y000000000000000000000";
	private static final Instant READY_AT = ZonedDateTime.of(2026, 9, 2, 8, 0, 0, 0,
		RouteTimetableRaptorPlanner.SERVICE_ZONE).toInstant();
	private static final String BUNDLE_SHA = "a".repeat(64);
	private static final String LEDGER_HASH = "b".repeat(64);

	@Test
	void excludeLinesFiltersOutSpecifiedLineAndUsesAlternativeLine() {
		RaptorCompiledTimetable timetable = compileTwoLineFixture();
		RouteTimetableRaptorPlanner planner = new RouteTimetableRaptorPlanner();

		JourneyRaptorQuery defaultQuery = query(Set.of(), false, JourneyRequest.FarePreference.BALANCED, false, 2);
		JourneyPlan defaultPlan = planner.journeyItineraries(defaultQuery, timetable);
		assertThat(firstRide(defaultPlan).lineId()).isEqualTo("line-fast");

		JourneyRaptorQuery excludedFast = query(Set.of("line-fast"), false, JourneyRequest.FarePreference.BALANCED, false, 2);
		JourneyPlan filteredPlan = planner.journeyItineraries(excludedFast, timetable);
		assertThat(filteredPlan.itineraries()).isNotEmpty();
		assertThat(firstRide(filteredPlan).lineId()).isEqualTo("line-local");

		JourneyRaptorQuery excludedAll = query(
			Set.of("line-fast", "line-local"), false, JourneyRequest.FarePreference.BALANCED, false, 2);
		assertThat(planner.journeyItineraries(excludedAll, timetable).itineraries()).isEmpty();
	}

	@Test
	void excludeExpressSkipsExpressTripsAndSelectsLocalTrain() {
		RaptorCompiledTimetable timetable = compileExpressAndLocalFixture();
		RouteTimetableRaptorPlanner planner = new RouteTimetableRaptorPlanner();

		JourneyPlan defaultPlan = planner.journeyItineraries(
			query(Set.of(), false, JourneyRequest.FarePreference.BALANCED, false, 2), timetable);
		assertThat(firstRide(defaultPlan).tripId()).isEqualTo("trip-express");

		JourneyPlan noExpressPlan = planner.journeyItineraries(
			query(Set.of(), true, JourneyRequest.FarePreference.BALANCED, false, 2), timetable);
		assertThat(noExpressPlan.itineraries()).isNotEmpty();
		assertThat(firstRide(noExpressPlan).tripId()).isEqualTo("trip-local");
	}

	@Test
	void lowestFareUsesGeneralizedCostAndSlackRelaxationToPreferCheaperSubwayOverFasterItx() {
		RaptorCompiledTimetable timetable = compileItxVsSubwayFixture();
		RouteTimetableRaptorPlanner planner = new RouteTimetableRaptorPlanner();

		JourneyRaptorQuery balanced = query(Set.of(), false, JourneyRequest.FarePreference.BALANCED, false, 2);
		JourneyPlan balancedPlan = planner.journeyItineraries(balanced, timetable);
		assertThat(firstRide(balancedPlan).tripId()).isEqualTo("trip-itx");

		FareCatalog fareCatalog = new FareCatalog(
			Map.of(
				OfficialFareQuote.fareKey("st-a", "st-b"),
				new OfficialFareQuote("st-a", "st-b", "subway-od", "snap-fare", LEDGER_HASH,
					1_400, 1_500, 800, 1_500, 500, 500)
			),
			Map.of(
				OfficialFareQuote.fareKey("st-a", "st-b"),
				new OfficialFareQuote("st-a", "st-b", OfficialFareQuote.ITX_CHEONGCHUN_SOURCE_ID, "snap-itx",
					LEDGER_HASH, 5_200, 5_200, 5_200, 5_200, 2_600, 2_600)
			),
			SubwayFareTable.empty(),
			SubwayDistanceTable.empty()
		);
		JourneyRaptorQuery lowestFare = query(Set.of(), false, JourneyRequest.FarePreference.LOWEST_FARE, false, 2);
		JourneyPlan lowestFarePlan = planner.journeyItineraries(
			lowestFare, timetable, RaptorRealtimeOverlay.empty(),
			new JourneyRequestMeasurement(REQUEST_ID), REQUEST_ID, BUNDLE_SHA, 1L,
			fareCatalog, RouteCongestionPort.unavailable());

		assertThat(lowestFarePlan.itineraries()).hasSize(2);
		assertThat(firstRide(lowestFarePlan).tripId()).isEqualTo("trip-subway");

		// Without FareCatalog, ITX heuristic fallback in c1 still prefers regular subway
		JourneyPlan lowestFareNoCatalog = planner.journeyItineraries(
			lowestFare, timetable, RaptorRealtimeOverlay.empty(),
			new JourneyRequestMeasurement(REQUEST_ID), REQUEST_ID, BUNDLE_SHA, 1L,
			null, RouteCongestionPort.unavailable());
		assertThat(lowestFareNoCatalog.itineraries()).isNotEmpty();
		assertThat(firstRide(lowestFareNoCatalog).tripId()).isEqualTo("trip-subway");
	}

	@Test
	void avoidCrowdedUsesLiveCongestionAndFailsClosedWhenUnavailable() {
		RaptorCompiledTimetable timetable = compileSameLineTwoTrainsFixture();
		RouteTimetableRaptorPlanner planner = new RouteTimetableRaptorPlanner();

		RouteCongestionPort crowdedEarlier = (lineId, trainNo) -> switch (trainNo) {
			case "2001" -> OptionalInt.of(175);
			case "2003" -> OptionalInt.of(45);
			default -> OptionalInt.empty();
		};

		JourneyRaptorQuery avoidCrowded = query(Set.of(), false, JourneyRequest.FarePreference.BALANCED, true, 2);
		JourneyPlan crowdedAwarePlan = planner.journeyItineraries(
			avoidCrowded, timetable, RaptorRealtimeOverlay.empty(),
			new JourneyRequestMeasurement(REQUEST_ID), REQUEST_ID, BUNDLE_SHA, 1L,
			null, crowdedEarlier);
		assertThat(crowdedAwarePlan.itineraries()).hasSize(2);
		assertThat(firstRide(crowdedAwarePlan).tripId()).isEqualTo("trip-2003");

		// Fail-Closed: when congestion telemetry is unavailable, do not fabricate crowding; earliest train wins
		JourneyPlan unavailableCongestionPlan = planner.journeyItineraries(
			avoidCrowded, timetable, RaptorRealtimeOverlay.empty(),
			new JourneyRequestMeasurement(REQUEST_ID), REQUEST_ID, BUNDLE_SHA, 1L,
			null, RouteCongestionPort.unavailable());
		assertThat(unavailableCongestionPlan.itineraries()).isNotEmpty();
		assertThat(firstRide(unavailableCongestionPlan).tripId()).isEqualTo("trip-2001");
	}

	@Test
	void generalizedCostHelpersEnforceBoundsAndNeutralFallbacks() {
		var defaultInput = RouteTimetableRaptorPlanner.scanInput(
			query(Set.of(), false, JourneyRequest.FarePreference.BALANCED, false, 1));
		var lowFareInput = RouteTimetableRaptorPlanner.scanInput(
			query(Set.of(), false, JourneyRequest.FarePreference.LOWEST_FARE, true, 1));

		assertThat(RaptorGeneralizedCost.targetPruningSlackSeconds(defaultInput, 30_000, 28_800)).isZero();
		assertThat(RaptorGeneralizedCost.targetPruningSlackSeconds(lowFareInput, RouteTimetableRaptorPlanner.UNREACHED, 28_800))
			.isZero();
		assertThat(RaptorGeneralizedCost.targetPruningSlackSeconds(lowFareInput, 29_400, 28_800))
			.isEqualTo(RaptorGeneralizedCost.SLACK_MIN_SECONDS);
		assertThat(RaptorGeneralizedCost.targetPruningSlackSeconds(lowFareInput, 38_800, 28_800))
			.isEqualTo(RaptorGeneralizedCost.SLACK_MAX_SECONDS);

		assertThat(RaptorGeneralizedCost.crowdingPenaltySeconds(0, "line-2", "2001", (l, t) -> OptionalInt.of(180))).isZero();
		assertThat(RaptorGeneralizedCost.crowdingPenaltySeconds(600, "line-2", "2001", null)).isZero();
		assertThat(RaptorGeneralizedCost.crowdingPenaltySeconds(600, "line-2", "2001", (l, t) -> OptionalInt.of(80))).isZero();
		assertThat(RaptorGeneralizedCost.crowdingPenaltySeconds(600, "line-2", "2001", (l, t) -> OptionalInt.of(180)))
			.isEqualTo(900);

		RaptorCompiledTimetable tt = compileItxVsSubwayFixture();
		var itxTrip = tt.scheduledTrip(tt.uniqueScheduledTripIndex("trip-itx"));
		int rideCost = RaptorGeneralizedCost.rideCostSeconds(
			lowFareInput, itxTrip, 28_920, 29_520, (l, t) -> OptionalInt.of(180));
		assertThat(rideCost).isEqualTo(600 + RaptorGeneralizedCost.ITX_SCAN_FARE_PENALTY_SECONDS + 900);
	}

	@Test
	void coversMultiTransferGeneralizedCostDominanceWorkspaceAndFilterEdgeBranches() {
		// 1. Multi-transfer (2-leg) route under LOWEST_FARE & avoidCrowded + 3rd slow train pruned by target slack
		RaptorCompiledTimetable transferTt = compileTransferAndExpressOnlyFixture();
		RouteTimetableRaptorPlanner planner = new RouteTimetableRaptorPlanner();
		RouteCongestionPort congestion = (lineId, trainNo) -> switch (trainNo) {
			case "1001" -> OptionalInt.of(165);
			case "1002" -> OptionalInt.of(40);
			default -> OptionalInt.empty();
		};
		JourneyRaptorQuery transferC1Query = new JourneyRaptorQuery(
			REQUEST_ID, "st-a", "st-c", null,
			new JourneyRaptorQuery.DepartAt(READY_AT),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			2, 3, () -> false,
			Set.of("line-nonexistent"), false, JourneyRequest.FarePreference.LOWEST_FARE, true
		);
		JourneyPlan transferPlan = planner.journeyItineraries(
			transferC1Query, transferTt, RaptorRealtimeOverlay.empty(),
			new JourneyRequestMeasurement(REQUEST_ID), REQUEST_ID, BUNDLE_SHA, 1L,
			null, congestion);
		assertThat(transferPlan.itineraries()).isNotEmpty();

		// 2. Express-only pattern skipped via patternAllExpress, and multi-line pattern with excluded line
		JourneyRaptorQuery noExpressTransfer = new JourneyRaptorQuery(
			REQUEST_ID, "st-a", "st-c", null,
			new JourneyRaptorQuery.DepartAt(READY_AT),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			2, 2, () -> false,
			Set.of(), true, JourneyRequest.FarePreference.BALANCED, false
		);
		assertThat(planner.journeyItineraries(noExpressTransfer, transferTt).itineraries()).isNotEmpty();

		JourneyRaptorQuery excludeMultiLinePart = new JourneyRaptorQuery(
			REQUEST_ID, "st-a", "st-c", null,
			new JourneyRaptorQuery.DepartAt(READY_AT),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			2, 2, () -> false,
			Set.of("line-multi-b"), false, JourneyRequest.FarePreference.BALANCED, false
		);
		assertThat(planner.journeyItineraries(excludeMultiLinePart, transferTt).itineraries()).isNotEmpty();

		// 3. ScanInput null optionals & Label equality with generalizedCostC1
		var nullOptInput = new RaptorTimetableModels.ScanInput(
			"st-a", "st-b", new RaptorTimetableModels.ServiceDay(LocalDate.of(2026, 9, 2), 28_800),
			28_800, 1, com.easysubway.route.domain.ProfileWalkTimeCalculator.MobilityPreset.STANDARD,
			com.easysubway.route.domain.ConstraintMode.ALLOW_WITH_WARNINGS,
			4_500, 60, true, false, 2, 2, () -> false,
			null, false, null, false);
		assertThat(nullOptInput.excludeLines()).isEmpty();
		assertThat(nullOptInput.farePreference()).isEqualTo(JourneyRequest.FarePreference.BALANCED);

		RaptorTimetableModels.Label l1 = new RaptorTimetableModels.Label(
			"st-b", 30_000, 28_800, 1, List.of(), new int[] {0}, 0, (byte) 0, 0, 1_200);
		RaptorTimetableModels.Label l2 = l1.withGeneralizedCostC1(1_500);
		RaptorTimetableModels.Label l3 = new RaptorTimetableModels.Label(
			"st-b", 30_100, 28_800, 2, List.of(), new int[] {0, 0}, 0, (byte) 0, 0, 1_200);
		RaptorTimetableModels.Label l4 = new RaptorTimetableModels.Label(
			"st-b", 30_100, 28_800, 1, List.of(), new int[] {0}, 0, (byte) 0, 0, 1_200);
		assertThat(l1).isNotEqualTo(l2);
		assertThat(RaptorDestinationComposition.dominates(l1, l2, false, true, false)).isTrue();
		assertThat(RaptorDestinationComposition.dominates(l2, l1, false, true, false)).isFalse();
		assertThat(RaptorDestinationComposition.dominates(l1, l1, false, true, true)).isTrue();
		assertThat(RaptorDestinationComposition.dominates(l1, l1, false, true, false)).isFalse();
		assertThat(RaptorDestinationComposition.dominates(l1, l3, false, true, false)).isTrue();
		assertThat(RaptorDestinationComposition.dominates(l1, l4, false, true, false)).isTrue();
		assertThat(RaptorDestinationComposition.dominates(l1, l2, true, true, false)).isTrue();
		assertThat(RaptorDestinationComposition.dominates(l1, l1, true, true, true)).isTrue();
		assertThat(RaptorDestinationComposition.dominates(l1, l1, true, true, false)).isFalse();
		assertThat(RaptorDestinationComposition.dominates(l1, l3, true, true, false)).isTrue();

		// 4. RaptorScanWorkspace.relaxAtStationSlotWithCost edge branches (negative slot, overflow slot, tie-breaks,
		//    duplicate target candidate dedup, candidate cap, pruneSlot under generalizedCostEnabled)
		RaptorScanWorkspace ws = new RaptorScanWorkspace();
		ws.prepare(transferTt);
		ws.enableGeneralizedCost(28_800);
		int destIdx = transferTt.stationIndex("st-c");
		int midIdx = transferTt.stationIndex("st-b");
		ws.setTargetStation(destIdx, null);
		ws.improveOrigin(transferTt.stationIndex("st-a"), 28_800);

		// Invalid stationSlot < 0 and candidateSlot >= totalSlots()
		ws.relaxAtStationSlotWithCost(midIdx, -1, 1, 29_200, 29_200, 0, 0, 1, 0, 0, (byte) 0);
		ws.relaxAtStationSlotWithCost(midIdx, Integer.MAX_VALUE / 100, 1, 29_200, 29_200, 0, 0, 1, 0, 0, (byte) 0);

		int midSlot = ws.findStationSlot(midIdx, transferTt.lineIndex("line-1"));
		// Relax with cost 29_500, then worse cost 29_600 (ignored), equal cost + worse arrival (ignored),
		// equal cost + better arrival (accepted), better cost (accepted)
		ws.relaxAtStationSlotWithCost(midIdx, midSlot, 1, 29_500, 29_500, 0, 0, 1, 0, 0, (byte) 0);
		ws.relaxAtStationSlotWithCost(midIdx, midSlot, 1, 29_400, 29_600, 0, 0, 1, 0, 0, (byte) 0);
		ws.relaxAtStationSlotWithCost(midIdx, midSlot, 1, 29_600, 29_500, 0, 0, 1, 0, 0, (byte) 0);
		ws.relaxAtStationSlotWithCost(midIdx, midSlot, 1, 29_400, 29_500, 0, 0, 1, 0, 0, (byte) 0);
		ws.relaxAtStationSlotWithCost(midIdx, midSlot, 1, 29_300, 29_300, 0, 0, 1, 0, 0, (byte) 0);
		// Trigger pruneSlot under generalizedCostEnabled by filling 5 warning states > PARETO_LIMIT (4)
		for (int w = 1; w <= 5; w += 1) {
			ws.relaxAtStationSlotWithCost(midIdx, midSlot, 1, 29_200 + w * 10, 29_200 + w * 10, 0, 0, 1, 0, 0, (byte) w);
		}
		// Target candidates cap (> 64) + duplicate path dedup + target pruning domination
		int destSlot = ws.findStationSlot(destIdx, transferTt.lineIndex("line-2"));
		for (int i = 0; i < 66; i += 1) {
			ws.relaxAtStationSlotWithCost(destIdx, destSlot, 1, 29_900, 29_900, 0, 0, 1, 0, 0, (byte) 0);
		}
		ws.relaxAtStationSlotWithCost(destIdx, destSlot, 1, 35_000, 35_000, 0, 0, 1, 0, 0, (byte) 0);
		var dupLabels = RaptorDestinationComposition.destinationLabels(
			"st-c", transferTt, ws, destIdx, 28_800,
			RouteTimetableRaptorPlanner.scanInput(transferC1Query), RaptorRealtimeOverlay.empty(), null, null);
		assertThat(dupLabels).hasSize(1);
	}

	private static RaptorCompiledTimetable compileTransferAndExpressOnlyFixture() {
		var nB1 = new com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayNode(
			"st-b:line-1", "st-b", "line-1", "PLATFORM");
		var nB2 = new com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayNode(
			"st-b:line-2", "st-b", "line-2", "PLATFORM");
		var xferEdge = new com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayEdge(
			"edge-b", "st-b:line-1", "st-b:line-2", 60, 40, true, false, 95,
			"AVAILABLE", "OFFICIAL_SOURCE", "VERIFIED", "edge-b", "STEP_FREE");
		var xferRule = new com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransferRule(
			"rule-b", "st-b", "line-1", "st-b", "line-2", "IN_STATION", 60, "edge-b", "edge-b", "VERIFIED");
		var xferEv = new com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteEdgeEvidence(
			"ev-b", "st-b", "line-2", "edge-b", "TRANSFER", "OFFICIAL_SOURCE", "VERIFIED", true, null);
		var rt = new RouteTimetable(
			List.of(weekdayCalendar()),
			List.of(),
			List.of(
				new TransitRoute("r-1", "line-1", "1", "Line 1", "up", "Asia/Seoul"),
				new TransitRoute("r-2", "line-2", "2", "Line 2", "up", "Asia/Seoul"),
				new TransitRoute("r-exp", "line-exp", "EXP", "Express Only", "up", "Asia/Seoul"),
				new TransitRoute("r-multi", "line-multi-a", "MA", "Multi", "up", "Asia/Seoul")
			),
			List.of(
				new TransitTrip("t-1a", "r-1", "svc-wk", "st-b", "up", "SUBWAY", "LOCAL", "1001", 0),
				new TransitTrip("t-1b", "r-1", "svc-wk", "st-b", "up", "SUBWAY", "LOCAL", "1002", 0),
				new TransitTrip("t-1slow", "r-1", "svc-wk", "st-b", "up", "SUBWAY", "LOCAL", "1003", 0),
				new TransitTrip("t-2", "r-2", "svc-wk", "st-c", "up", "SUBWAY", "LOCAL", "2001", 0),
				new TransitTrip("t-2b", "r-2", "svc-wk", "st-c", "up", "SUBWAY", "LOCAL", "2002", 0),
				new TransitTrip("t-exponly", "r-exp", "svc-wk", "st-c", "up", "SUBWAY", "EXPRESS", "9901", 0),
				new TransitTrip("t-multi", "r-multi", "svc-wk", "st-c", "up", "SUBWAY", "LOCAL", "5001", 0)
			),
			List.of(
				new TransitStopTime("t-1a", 1, "st-a", "line-1", 28_920, 28_920, 0, 0),
				new TransitStopTime("t-1a", 2, "st-b", "line-1", 29_220, 29_220, 0, 0),
				new TransitStopTime("t-1b", 1, "st-a", "line-1", 29_040, 29_040, 0, 0),
				new TransitStopTime("t-1b", 2, "st-b", "line-1", 29_340, 29_340, 0, 0),
				new TransitStopTime("t-1slow", 1, "st-a", "line-1", 33_000, 33_000, 0, 0),
				new TransitStopTime("t-1slow", 2, "st-b", "line-1", 34_000, 34_000, 0, 0),
				new TransitStopTime("t-2", 1, "st-b", "line-2", 29_400, 29_400, 0, 0),
				new TransitStopTime("t-2", 2, "st-c", "line-2", 29_800, 29_800, 0, 0),
				new TransitStopTime("t-2b", 1, "st-b", "line-2", 29_520, 29_520, 0, 0),
				new TransitStopTime("t-2b", 2, "st-c", "line-2", 29_920, 29_920, 0, 0),
				new TransitStopTime("t-exponly", 1, "st-a", "line-exp", 28_920, 28_920, 0, 0),
				new TransitStopTime("t-exponly", 2, "st-c", "line-exp", 29_200, 29_200, 0, 0),
				new TransitStopTime("t-multi", 1, "st-a", "line-multi-a", 28_920, 28_920, 0, 0),
				new TransitStopTime("t-multi", 2, "st-c", "line-multi-b", 30_100, 30_100, 0, 0)
			),
			List.of(),
			List.of(),
			null,
			new RouteAccessData(List.of(nB1, nB2), List.of(xferEdge), List.of(xferRule), List.of(xferEv))
		);
		return new RaptorCompiledTimetable(rt, BUNDLE_SHA, 1L);
	}

	@Test
	void gtxAExclusionRemovesGtxFromAllAlternativesAndReturnsSubwayRoute() {
		String gtxLineId = "line-8604048b6430";
		String subwayLineId = "line-41a8c75ec9d8";
		RaptorCompiledTimetable timetable = compileGtxVsSubwayFixture(gtxLineId, subwayLineId);
		RouteTimetableRaptorPlanner planner = new RouteTimetableRaptorPlanner();

		JourneyPlan defaultPlan = planner.journeyItineraries(
			query(Set.of(), false, JourneyRequest.FarePreference.BALANCED, false, 3), timetable);
		assertThat(firstRide(defaultPlan).lineId()).isEqualTo(gtxLineId);

		JourneyPlan gtxExcludedPlan = planner.journeyItineraries(
			query(Set.of(gtxLineId), false, JourneyRequest.FarePreference.BALANCED, false, 3), timetable);
		assertThat(gtxExcludedPlan.itineraries()).isNotEmpty();
		for (var itinerary : gtxExcludedPlan.itineraries()) {
			assertThat(itinerary.legs().stream()
				.filter(JourneyRideProjection.class::isInstance)
				.map(leg -> ((JourneyRideProjection) leg).lineId())
				.toList()).doesNotContain(gtxLineId);
		}
		assertThat(firstRide(gtxExcludedPlan).lineId()).isEqualTo(subwayLineId);
	}

	@Test
	void profileQueriesHonorExcludeLinesAndExcludeExpress() {
		RaptorCompiledTimetable twoLine = compileTwoLineFixture();
		RaptorCompiledTimetable expressAndLocal = compileExpressAndLocalFixture();
		RouteTimetableRaptorPlanner planner = new RouteTimetableRaptorPlanner();
		ReverseTimetableRaptorPlanner reverse = new ReverseTimetableRaptorPlanner();
		var limits = new com.easysubway.journey.application.JourneyProfileResourcePolicy.ProfilePlanningLimits(
			200_000L, 64, 64, 64);

		// 1. DEPART_BETWEEN: exclude line-fast -> returns line-local; exclude express -> returns trip-local
		JourneyRaptorQuery departBetweenExcluded = new JourneyRaptorQuery(
			REQUEST_ID, "st-a", "st-b", null,
			new JourneyRaptorQuery.DepartBetween(READY_AT, READY_AT.plusSeconds(300)),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			2, 3, () -> false,
			Set.of("line-fast"), false, JourneyRequest.FarePreference.BALANCED, false
		);
		var depPoints = planner.departureProfile(departBetweenExcluded, twoLine, RaptorRealtimeOverlay.empty(), limits);
		assertThat(depPoints).isNotEmpty();
		assertThat(depPoints.getFirst().itineraries().getFirst().legs().stream()
			.filter(JourneyRideProjection.class::isInstance)
			.map(leg -> ((JourneyRideProjection) leg).lineId())
			.toList()).containsOnly("line-local");

		JourneyRaptorQuery departBetweenNoExpress = new JourneyRaptorQuery(
			REQUEST_ID, "st-a", "st-b", null,
			new JourneyRaptorQuery.DepartBetween(READY_AT, READY_AT.plusSeconds(300)),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			2, 3, () -> false,
			Set.of(), true, JourneyRequest.FarePreference.BALANCED, false
		);
		var depLocalPoints = planner.departureProfile(
			departBetweenNoExpress, expressAndLocal, RaptorRealtimeOverlay.empty(), limits);
		assertThat(depLocalPoints).isNotEmpty();
		assertThat(depLocalPoints.getFirst().itineraries().getFirst().legs().stream()
			.filter(JourneyRideProjection.class::isInstance)
			.map(leg -> ((JourneyRideProjection) leg).tripId())
			.toList()).containsOnly("trip-local");

		// 2. ARRIVE_BY: exclude line-fast -> returns line-local; exclude express -> returns trip-local
		LocalDate serviceDate = LocalDate.of(2026, 9, 2);
		JourneyRaptorQuery arriveByExcluded = new JourneyRaptorQuery(
			REQUEST_ID, "st-a", "st-b", null,
			new JourneyRaptorQuery.ArriveBy(READY_AT, READY_AT.plusSeconds(1_800)),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			2, 3, () -> false,
			Set.of("line-fast"), false, JourneyRequest.FarePreference.BALANCED, false
		);
		var arriveByResult = reverse.arriveBy(
			planner.reverseArriveByQuery(arriveByExcluded, serviceDate, 28_800, 30_600),
			twoLine, twoLine.activeServiceDay(serviceDate), RaptorRealtimeOverlay.empty(), limits);
		assertThat(arriveByResult.outcome()).isEqualTo(ReverseTimetableRaptorPlanner.Outcome.FOUND);
		assertThat(arriveByResult.itinerary().legs().stream()
			.filter(JourneyRideProjection.class::isInstance)
			.map(leg -> ((JourneyRideProjection) leg).lineId())
			.toList()).containsOnly("line-local");

		// 3. LAST_CONNECTION: exclude express -> returns trip-local; exclude all lines -> NO_OD_CONNECTION
		JourneyRaptorQuery lastConnNoExpress = new JourneyRaptorQuery(
			REQUEST_ID, "st-a", "st-b", null,
			new JourneyRaptorQuery.LastConnection(serviceDate),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			2, 3, () -> false,
			Set.of(), true, JourneyRequest.FarePreference.BALANCED, false
		);
		var lastConnResult = reverse.lastConnection(
			planner.reverseLastConnectionQuery(lastConnNoExpress, serviceDate),
			expressAndLocal, expressAndLocal.activeServiceDay(serviceDate), RaptorRealtimeOverlay.empty(), limits);
		assertThat(lastConnResult.result().outcome()).isEqualTo(ReverseTimetableRaptorPlanner.Outcome.FOUND);
		assertThat(lastConnResult.result().itinerary().legs().stream()
			.filter(JourneyRideProjection.class::isInstance)
			.map(leg -> ((JourneyRideProjection) leg).tripId())
			.toList()).containsOnly("trip-local");

		JourneyRaptorQuery lastConnAllExcluded = new JourneyRaptorQuery(
			REQUEST_ID, "st-a", "st-b", null,
			new JourneyRaptorQuery.LastConnection(serviceDate),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			2, 3, () -> false,
			Set.of("line-fast", "line-local"), false, JourneyRequest.FarePreference.BALANCED, false
		);
		var lastConnEmpty = reverse.lastConnection(
			planner.reverseLastConnectionQuery(lastConnAllExcluded, serviceDate),
			twoLine, twoLine.activeServiceDay(serviceDate), RaptorRealtimeOverlay.empty(), limits);
		assertThat(lastConnEmpty.result().outcome()).isEqualTo(ReverseTimetableRaptorPlanner.Outcome.NO_OD_CONNECTION);
	}

	private static RaptorCompiledTimetable compileGtxVsSubwayFixture(String gtxLineId, String subwayLineId) {
		var rt = new RouteTimetable(
			List.of(weekdayCalendar()),
			List.of(),
			List.of(
				new TransitRoute("r-gtx", gtxLineId, "GTX-A", "수도권 GTX-A", "up", "Asia/Seoul"),
				new TransitRoute("r-sub3", subwayLineId, "3호선", "수도권 3호선", "up", "Asia/Seoul")
			),
			List.of(
				new TransitTrip("trip-gtx", "r-gtx", "svc-wk", "B", "up", "SUBWAY", "EXPRESS", "A001", 0),
				new TransitTrip("trip-sub3", "r-sub3", "svc-wk", "B", "up", "SUBWAY", "LOCAL", "3001", 0)
			),
			List.of(
				new TransitStopTime("trip-gtx", 1, "st-a", gtxLineId, 28_920, 28_920, 0, 0),
				new TransitStopTime("trip-gtx", 2, "st-b", gtxLineId, 29_520, 29_520, 0, 0),
				new TransitStopTime("trip-sub3", 1, "st-a", subwayLineId, 28_920, 28_920, 0, 0),
				new TransitStopTime("trip-sub3", 2, "st-b", subwayLineId, 30_120, 30_120, 0, 0)
			),
			List.of(),
			List.of(),
			null,
			RouteAccessData.empty()
		);
		return new RaptorCompiledTimetable(rt, BUNDLE_SHA, 1L);
	}

	private static JourneyRideProjection firstRide(JourneyPlan plan) {
		return plan.itineraries().getFirst().legs().stream()
			.filter(JourneyRideProjection.class::isInstance)
			.map(JourneyRideProjection.class::cast)
			.findFirst()
			.orElseThrow();
	}

	private static JourneyRaptorQuery query(
		Set<String> excludeLines,
		boolean excludeExpress,
		JourneyRequest.FarePreference farePreference,
		boolean avoidCrowded,
		int alternativeCount
	) {
		return new JourneyRaptorQuery(
			REQUEST_ID, "st-a", "st-b", null,
			new JourneyRaptorQuery.DepartAt(READY_AT),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			2, alternativeCount, () -> false,
			excludeLines, excludeExpress, farePreference, avoidCrowded
		);
	}

	private static ServiceCalendar weekdayCalendar() {
		return new ServiceCalendar("svc-wk", true, true, true, true, true, true, true,
			LocalDate.of(2026, 1, 1), LocalDate.of(2026, 12, 31), "Asia/Seoul");
	}

	private static RaptorCompiledTimetable compileTwoLineFixture() {
		var rt = new RouteTimetable(
			List.of(weekdayCalendar()),
			List.of(),
			List.of(
				new TransitRoute("r-fast", "line-fast", "Fast", "Fast Line", "up", "Asia/Seoul"),
				new TransitRoute("r-local", "line-local", "Local", "Local Line", "up", "Asia/Seoul")
			),
			List.of(
				new TransitTrip("trip-fast", "r-fast", "svc-wk", "B", "up", "SUBWAY", "LOCAL", "1001", 0),
				new TransitTrip("trip-local", "r-local", "svc-wk", "B", "up", "SUBWAY", "LOCAL", "2001", 0)
			),
			List.of(
				new TransitStopTime("trip-fast", 1, "st-a", "line-fast", 28_920, 28_920, 0, 0),
				new TransitStopTime("trip-fast", 2, "st-b", "line-fast", 29_520, 29_520, 0, 0),
				new TransitStopTime("trip-local", 1, "st-a", "line-local", 28_920, 28_920, 0, 0),
				new TransitStopTime("trip-local", 2, "st-b", "line-local", 29_820, 29_820, 0, 0)
			),
			List.of(),
			List.of(),
			null,
			RouteAccessData.empty()
		);
		return new RaptorCompiledTimetable(rt, BUNDLE_SHA, 1L);
	}

	private static RaptorCompiledTimetable compileExpressAndLocalFixture() {
		var rt = new RouteTimetable(
			List.of(weekdayCalendar()),
			List.of(),
			List.of(new TransitRoute("r-9", "line-9", "Line 9", "Line 9", "up", "Asia/Seoul")),
			List.of(
				new TransitTrip("trip-express", "r-9", "svc-wk", "B", "up", "SUBWAY", "EXPRESS", "9001", 0),
				new TransitTrip("trip-local", "r-9", "svc-wk", "B", "up", "SUBWAY", "LOCAL", "9002", 0)
			),
			List.of(
				new TransitStopTime("trip-express", 1, "st-a", "line-9", 28_920, 28_920, 0, 0),
				new TransitStopTime("trip-express", 2, "st-b", "line-9", 29_400, 29_400, 0, 0),
				new TransitStopTime("trip-local", 1, "st-a", "line-9", 28_920, 28_920, 0, 0),
				new TransitStopTime("trip-local", 2, "st-b", "line-9", 29_700, 29_700, 0, 0)
			),
			List.of(),
			List.of(),
			null,
			RouteAccessData.empty()
		);
		return new RaptorCompiledTimetable(rt, BUNDLE_SHA, 1L);
	}

	private static RaptorCompiledTimetable compileItxVsSubwayFixture() {
		var rt = new RouteTimetable(
			List.of(weekdayCalendar()),
			List.of(),
			List.of(
				new TransitRoute("r-itx", "line-itx", "ITX", "ITX-Cheongchun", "up", "Asia/Seoul"),
				new TransitRoute("r-sub", "line-gc", "GC", "Gyeongchun", "up", "Asia/Seoul")
			),
			List.of(
				new TransitTrip("trip-itx", "r-itx", "svc-wk", "B", "up", "ITX_CHEONGCHUN", "EXPRESS", "2011", 0),
				new TransitTrip("trip-subway", "r-sub", "svc-wk", "B", "up", "SUBWAY", "LOCAL", "3011", 0)
			),
			List.of(
				new TransitStopTime("trip-itx", 1, "st-a", "line-itx", 28_920, 28_920, 0, 0),
				new TransitStopTime("trip-itx", 2, "st-b", "line-itx", 29_520, 29_520, 0, 0),
				new TransitStopTime("trip-subway", 1, "st-a", "line-gc", 28_920, 28_920, 0, 0),
				new TransitStopTime("trip-subway", 2, "st-b", "line-gc", 30_000, 30_000, 0, 0)
			),
			List.of(),
			List.of(),
			null,
			RouteAccessData.empty()
		);
		return new RaptorCompiledTimetable(rt, BUNDLE_SHA, 1L);
	}

	private static RaptorCompiledTimetable compileSameLineTwoTrainsFixture() {
		var rt = new RouteTimetable(
			List.of(weekdayCalendar()),
			List.of(),
			List.of(new TransitRoute("r-2", "line-2", "Line 2", "Line 2", "up", "Asia/Seoul")),
			List.of(
				new TransitTrip("trip-2001", "r-2", "svc-wk", "B", "up", "SUBWAY", "LOCAL", "2001", 0),
				new TransitTrip("trip-2003", "r-2", "svc-wk", "B", "up", "SUBWAY", "LOCAL", "2003", 0)
			),
			List.of(
				new TransitStopTime("trip-2001", 1, "st-a", "line-2", 28_920, 28_920, 0, 0),
				new TransitStopTime("trip-2001", 2, "st-b", "line-2", 30_120, 30_120, 0, 0),
				new TransitStopTime("trip-2003", 1, "st-a", "line-2", 29_160, 29_160, 0, 0),
				new TransitStopTime("trip-2003", 2, "st-b", "line-2", 30_360, 30_360, 0, 0)
			),
			List.of(),
			List.of(),
			null,
			RouteAccessData.empty()
		);
		return new RaptorCompiledTimetable(rt, BUNDLE_SHA, 1L);
	}
}
