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
