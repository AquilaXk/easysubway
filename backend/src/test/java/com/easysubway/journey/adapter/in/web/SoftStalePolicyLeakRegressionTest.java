package com.easysubway.journey.adapter.in.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasItem;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.easysubway.journey.analytics.JourneySearchLatencyMetrics;
import com.easysubway.journey.analytics.JourneySearchRecordStore;
import com.easysubway.journey.analytics.JourneySearchRecorder;
import com.easysubway.journey.application.FacilityAvailabilityView;
import com.easysubway.journey.application.JourneyApplicationDeadlineExecutor;
import com.easysubway.journey.application.JourneyApplicationService;
import com.easysubway.journey.application.JourneyProfileApplicationService;
import com.easysubway.journey.application.JourneyProfileDeadlineExecutor;
import com.easysubway.journey.application.JourneyProfileResourcePolicy;
import com.easysubway.journey.application.JourneyRealtimePort;
import com.easysubway.journey.application.JourneyRequest;
import com.easysubway.journey.application.JourneySessionService;
import com.easysubway.journey.application.StationTimetableSearchService;
import com.easysubway.journey.application.StationTimetableSnapshotPort.StationLine;
import com.easysubway.journey.bundle.LoadScenarioBundles;
import com.easysubway.journey.bundle.RouteBundleActivationRegistry;
import com.easysubway.journey.bundle.RouteBundleActiveJourneySnapshotAdapter;
import com.easysubway.journey.bundle.RouteBundleFacilityCatalog;
import com.easysubway.journey.bundle.RouteBundleServingPolicy;
import com.easysubway.journey.bundle.RouteBundleStationTimetableAdapter;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayEdge;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayNode;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteAccessData;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteEdgeEvidence;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteTimetable;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.ServiceCalendar;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransferRule;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitRoute;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitStopTime;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitTrip;
import com.easysubway.route.application.service.JourneyProfileRaptorAdapter;
import com.easysubway.route.application.service.JourneyRaptorAdapter;
import com.easysubway.route.application.service.RaptorRouteBundleRuntimeView;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.ScanWorkspacePool;
import com.easysubway.transit.adapter.out.bundle.ActiveRouteBundleFacilityAvailabilityAdapter;
import com.easysubway.transit.application.port.out.FacilityOperationalStatusStore;
import com.easysubway.transit.domain.FacilityOperationalState;
import com.easysubway.transit.domain.FacilityOperationalStatus;
import com.easysubway.transit.domain.FacilityStatusSource;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/**
 * 일반 팩 Soft-Stale 정책이 교통약자 STRICT·실시간 엘리베이터 경로로 누수되지 않고,
 * 일반 팩 Soft-Stale 서빙 중에도 실시간 엘리베이터 고장 정보가 조용히 생략되지 않음을 검증한다.
 */
class SoftStalePolicyLeakRegressionTest {

	private static final String REQUEST_ID = "01K1Y000000000000000000000";
	private static final String MANIFEST_SHA = "a".repeat(64);
	private static final String FAST_ELEVATOR_ID = "smrt-elev:0201:1:1번";
	private static final String ALT_ELEVATOR_ID = "smrt-elev:0201:2:2번";

	// 2026-08-12 00:00Z = 09:00 KST, 00:55Z = 09:55 KST (10:00 열차 전)
	private static final Instant ACTIVE_FROM = Instant.parse("2026-08-11T00:00:00Z");
	private static final Instant FRESH_UNTIL = Instant.parse("2026-08-12T00:50:00Z");
	// Soft-Stale 시각: freshUntil + 5분 (00:55Z = 09:55 KST, 10:00 출발 열차 조회 가능)
	private static final Instant SOFT_STALE_NOW = Instant.parse("2026-08-12T00:55:00Z");
	// Fresh 시각: freshUntil - 10분 (00:40Z = 09:40 KST)
	private static final Instant FRESH_NOW = Instant.parse("2026-08-12T00:40:00Z");
	// Hard-Expired 시각: freshUntil + 48시간
	private static final Instant HARD_EXPIRED_NOW = FRESH_UNTIL.plus(Duration.ofHours(48));

	@Test
	void duringGeneralSoftStaleStrictAccessibilityReturns503WhileGeneralPackServesWithFreshnessHeadersAndPreservesElevatorOutages()
		throws Exception {
		var harness = createHarness(RouteBundleServingPolicy.defaultPolicy(), FRESH_NOW);
		try {
			// 시계를 Soft-Stale 구간(freshUntil + 5분)으로 이동; 실시간 엘리베이터 피드는 신선함(10초 전 관측, 빠른 엘리베이터 고장)
			harness.clock.set(SOFT_STALE_NOW);
			Instant freshHeartbeat = SOFT_STALE_NOW.minusSeconds(10);
			when(harness.statusStore.lastSuccessfulCollectionAt(FacilityOperationalStatusStore.SEOUL_METRO_ELEVATOR_FEED))
				.thenReturn(Optional.of(freshHeartbeat));
			when(harness.statusStore.loadStatuses()).thenReturn(List.of(
				new FacilityOperationalStatus(FAST_ELEVATOR_ID, FacilityOperationalState.OUT_OF_SERVICE,
					FacilityStatusSource.SEOUL_METRO_FEED, "S", freshHeartbeat, freshHeartbeat),
				new FacilityOperationalStatus(ALT_ELEVATOR_ID, FacilityOperationalState.OPERATING,
					FacilityStatusSource.SEOUL_METRO_FEED, "M", freshHeartbeat, freshHeartbeat)));
			harness.facilityAdapter.invalidateCache();

			// 1) 일반 노선 검색(ConstraintMode.NONE): 200 OK + Soft-Stale 메타데이터 헤더 + 엘리베이터 고장 정보 조용히 생략 금지!
			harness.mockMvc.perform(post("/api/v3/journeys/search")
					.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
					.contentType(MediaType.APPLICATION_JSON)
					.content(searchRequest("STEP_FREE", "NONE")))
				.andExpect(status().isOk())
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_FRESHNESS, "SOFT_STALE"))
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_FRESH_UNTIL, FRESH_UNTIL.toString()))
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_GRACE_UNTIL, FRESH_UNTIL.plus(Duration.ofHours(48)).toString()))
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_STALE_AGE_SECONDS, "300"))
				.andExpect(header().string(HttpHeaders.WARNING, containsString("110")))
				.andExpect(jsonPath("$.stairFreeAlternative.facilityStatus").value("APPLIED"))
				.andExpect(jsonPath("$.journeys[0].plannedArrivalTime").value("2026-08-12T01:30:00Z"))
				.andExpect(jsonPath("$.journeys[0].accessibility.reasonCodes",
					hasItem("TRANSFER_ELEVATOR_OUT_OF_SERVICE")));

			// 2) 일반 시간대 프로필 검색(ConstraintMode.NONE): 200 OK + Soft-Stale 헤더 + 엘리베이터 고장 우회/안내 보존
			harness.mockMvc.perform(post("/api/v3/journeys/profile")
					.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
					.contentType(MediaType.APPLICATION_JSON)
					.content(profileRequest("STEP_FREE", "NONE", SOFT_STALE_NOW, SOFT_STALE_NOW.plusSeconds(60))))
				.andExpect(status().isOk())
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_FRESHNESS, "SOFT_STALE"))
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_FRESH_UNTIL, FRESH_UNTIL.toString()))
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_GRACE_UNTIL, FRESH_UNTIL.plus(Duration.ofHours(48)).toString()))
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_STALE_AGE_SECONDS, "300"))
				.andExpect(header().string(HttpHeaders.WARNING, containsString("110")))
				.andExpect(jsonPath("$.journeys[0].arrivalAtDestination").value("2026-08-12T01:30:00Z"))
				.andExpect(jsonPath("$.journeys[0].journey.accessibility.reasonCodes",
					hasItem("TRANSFER_ELEVATOR_OUT_OF_SERVICE")));

			// 3) 역 시간표 검색: 200 OK + Soft-Stale 메타데이터 헤더 노출
			harness.mockMvc.perform(post(StationTimetableSearchController.PATH)
					.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
					.contentType(MediaType.APPLICATION_JSON)
					.content(timetableRequest("2026-08-12")))
				.andExpect(status().isOk())
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_FRESHNESS, "SOFT_STALE"))
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_FRESH_UNTIL, FRESH_UNTIL.toString()))
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_GRACE_UNTIL, FRESH_UNTIL.plus(Duration.ofHours(48)).toString()))
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_STALE_AGE_SECONDS, "300"))
				.andExpect(header().string(HttpHeaders.WARNING, containsString("110")));

			// 4) 교통약자 STRICT 노선 검색(REQUIRE_STEP_FREE / NO_STAIRS): 일반 팩 Soft-Stale 중에도 무조건 503!
			for (String mobilityProfile : List.of("STEP_FREE", "NO_STAIRS")) {
				harness.mockMvc.perform(post("/api/v3/journeys/search")
						.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
						.contentType(MediaType.APPLICATION_JSON)
						.content(searchRequest(mobilityProfile, "REQUIRE_STEP_FREE")))
					.andExpect(status().isServiceUnavailable())
					.andExpect(jsonPath("$.code").value("ROUTING_BUNDLE_STALE"));
			}

			// 5) 교통약자 STRICT 프로필 검색(REQUIRE_STEP_FREE / NO_STAIRS): 일반 팩 Soft-Stale 중에도 무조건 503!
			for (String mobilityProfile : List.of("STEP_FREE", "NO_STAIRS")) {
				harness.mockMvc.perform(post("/api/v3/journeys/profile")
						.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
						.contentType(MediaType.APPLICATION_JSON)
						.content(profileRequest(mobilityProfile, "REQUIRE_STEP_FREE", SOFT_STALE_NOW, SOFT_STALE_NOW.plusSeconds(60))))
					.andExpect(status().isServiceUnavailable())
					.andExpect(jsonPath("$.code").value("ROUTING_BUNDLE_STALE"));
			}

			// 6) 실시간 엘리베이터 어댑터의 STRICT/직접 조회도 Soft-Stale 중 Fail-Closed unavailable() 유지
			assertThat(harness.facilityAdapter.currentView()).isEqualTo(FacilityAvailabilityView.unavailable());
			assertThat(harness.facilityAdapter.currentView(JourneyRequest.ConstraintMode.REQUIRE_STEP_FREE))
				.isEqualTo(FacilityAvailabilityView.unavailable());
			assertThat(harness.facilityAdapter.currentView(JourneyRequest.ConstraintMode.NONE).available()).isTrue();
		} finally {
			harness.close();
		}
	}

	@Test
	void staleRealtimeElevatorFeedReturns503ForStrictAccessibilityEvenWhenBundleIsFreshAndGeneralGraceIs48Hours()
		throws Exception {
		var harness = createHarness(RouteBundleServingPolicy.defaultPolicy(), FRESH_NOW);
		try {
			// 번들은 FRESH이지만 실시간 엘리베이터 피드가 5분 1초 경과 (grace=0 고정)
			Instant staleHeartbeat = FRESH_NOW.minusSeconds(301);
			when(harness.statusStore.lastSuccessfulCollectionAt(FacilityOperationalStatusStore.SEOUL_METRO_ELEVATOR_FEED))
				.thenReturn(Optional.of(staleHeartbeat));
			when(harness.statusStore.loadStatuses()).thenReturn(List.of());
			harness.facilityAdapter.invalidateCache();

			harness.mockMvc.perform(post("/api/v3/journeys/search")
					.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
					.contentType(MediaType.APPLICATION_JSON)
					.content(searchRequest("STEP_FREE", "REQUIRE_STEP_FREE")))
				.andExpect(status().isServiceUnavailable())
				.andExpect(jsonPath("$.code").value("FACILITY_STATUS_UNAVAILABLE"));

			harness.mockMvc.perform(post("/api/v3/journeys/profile")
					.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
					.contentType(MediaType.APPLICATION_JSON)
					.content(profileRequest("STEP_FREE", "REQUIRE_STEP_FREE", FRESH_NOW, FRESH_NOW.plusSeconds(60))))
				.andExpect(status().isServiceUnavailable())
				.andExpect(jsonPath("$.code").value("FACILITY_STATUS_UNAVAILABLE"));
		} finally {
			harness.close();
		}
	}

	@Test
	void hardExpiredBundleReturns503AcrossAllEndpoints() throws Exception {
		var harness = createHarness(RouteBundleServingPolicy.defaultPolicy(), FRESH_NOW);
		try {
			harness.clock.set(HARD_EXPIRED_NOW);

			harness.mockMvc.perform(post("/api/v3/journeys/search")
					.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
					.contentType(MediaType.APPLICATION_JSON)
					.content(searchRequest("STANDARD", "NONE")))
				.andExpect(status().isServiceUnavailable())
				.andExpect(jsonPath("$.code").value("ROUTING_BUNDLE_STALE"));

			harness.mockMvc.perform(post("/api/v3/journeys/profile")
					.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
					.contentType(MediaType.APPLICATION_JSON)
					.content(profileRequest("STANDARD", "NONE", HARD_EXPIRED_NOW, HARD_EXPIRED_NOW.plusSeconds(60))))
				.andExpect(status().isServiceUnavailable())
				.andExpect(jsonPath("$.code").value("ROUTING_BUNDLE_STALE"));

			harness.mockMvc.perform(post(StationTimetableSearchController.PATH)
					.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
					.contentType(MediaType.APPLICATION_JSON)
					.content(timetableRequest("2026-08-12")))
				.andExpect(status().isServiceUnavailable())
				.andExpect(jsonPath("$.code").value("TIMETABLE_STALE"));
		} finally {
			harness.close();
		}
	}

	@Test
	void killSwitchGraceWindowZeroFailsClosedImmediatelyAtFreshUntilAcrossAllEndpoints() throws Exception {
		var harness = createHarness(RouteBundleServingPolicy.strictFailClosed(), FRESH_NOW);
		try {
			harness.clock.set(SOFT_STALE_NOW);

			harness.mockMvc.perform(post("/api/v3/journeys/search")
					.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
					.contentType(MediaType.APPLICATION_JSON)
					.content(searchRequest("STANDARD", "NONE")))
				.andExpect(status().isServiceUnavailable())
				.andExpect(jsonPath("$.code").value("ROUTING_BUNDLE_STALE"));

			harness.mockMvc.perform(post("/api/v3/journeys/profile")
					.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
					.contentType(MediaType.APPLICATION_JSON)
					.content(profileRequest("STANDARD", "NONE", SOFT_STALE_NOW, SOFT_STALE_NOW.plusSeconds(60))))
				.andExpect(status().isServiceUnavailable())
				.andExpect(jsonPath("$.code").value("ROUTING_BUNDLE_STALE"));

			harness.mockMvc.perform(post(StationTimetableSearchController.PATH)
					.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
					.contentType(MediaType.APPLICATION_JSON)
					.content(timetableRequest("2026-08-12")))
				.andExpect(status().isServiceUnavailable())
				.andExpect(jsonPath("$.code").value("TIMETABLE_STALE"));
		} finally {
			harness.close();
		}
	}

	@Test
	void freshBundleServesFreshHeadersWithoutStaleWarningForBothGeneralAndStrictAccessibility() throws Exception {
		var harness = createHarness(RouteBundleServingPolicy.defaultPolicy(), FRESH_NOW);
		try {
			Instant freshHeartbeat = FRESH_NOW.minusSeconds(10);
			when(harness.statusStore.lastSuccessfulCollectionAt(FacilityOperationalStatusStore.SEOUL_METRO_ELEVATOR_FEED))
				.thenReturn(Optional.of(freshHeartbeat));
			when(harness.statusStore.loadStatuses()).thenReturn(List.of());
			harness.facilityAdapter.invalidateCache();

			harness.mockMvc.perform(post("/api/v3/journeys/search")
					.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
					.contentType(MediaType.APPLICATION_JSON)
					.content(searchRequest("STEP_FREE", "REQUIRE_STEP_FREE")))
				.andExpect(status().isOk())
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_FRESHNESS, "FRESH"))
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_FRESH_UNTIL, FRESH_UNTIL.toString()))
				.andExpect(header().doesNotExist(DataFreshnessResponseHeaders.DATA_GRACE_UNTIL))
				.andExpect(header().doesNotExist(DataFreshnessResponseHeaders.DATA_STALE_AGE_SECONDS))
				.andExpect(header().doesNotExist(HttpHeaders.WARNING));

			harness.mockMvc.perform(post(StationTimetableSearchController.PATH)
					.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
					.contentType(MediaType.APPLICATION_JSON)
					.content(timetableRequest("2026-08-12")))
				.andExpect(status().isOk())
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_FRESHNESS, "FRESH"))
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_FRESH_UNTIL, FRESH_UNTIL.toString()))
				.andExpect(header().doesNotExist(HttpHeaders.WARNING));
		} finally {
			harness.close();
		}
	}

	@Test
	void lastConnectionOnFinalFreshServiceDayUsesGeneralGraceWindowWhileKeepingStrictAndKillSwitchFailClosed()
		throws Exception {
		// FRESH_UNTIL(2026-08-12T00:50:00Z = 09:50 KST) 전인 FRESH_NOW(09:40 KST)에서
		// 2026-08-12 막차를 조회하면 freshnessReference(2026-08-13 03:00 KST)가 freshUntil을 넘지만
		// 일반 팩 48시간 grace 범위 안이므로 SOFT_STALE로 서빙되어야 한다.
		var harness = createHarness(RouteBundleServingPolicy.defaultPolicy(), FRESH_NOW);
		try {
			Instant freshHeartbeat = FRESH_NOW.minusSeconds(10);
			when(harness.statusStore.lastSuccessfulCollectionAt(FacilityOperationalStatusStore.SEOUL_METRO_ELEVATOR_FEED))
				.thenReturn(Optional.of(freshHeartbeat));
			when(harness.statusStore.loadStatuses()).thenReturn(List.of());
			harness.facilityAdapter.invalidateCache();

			harness.mockMvc.perform(post("/api/v3/journeys/profile")
					.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
					.contentType(MediaType.APPLICATION_JSON)
					.content(lastConnectionRequest("STANDARD", "NONE", "2026-08-12")))
				.andExpect(status().isOk())
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_FRESHNESS, "SOFT_STALE"))
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_FRESH_UNTIL, FRESH_UNTIL.toString()))
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_GRACE_UNTIL, FRESH_UNTIL.plus(Duration.ofHours(48)).toString()))
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_STALE_AGE_SECONDS, "0"))
				.andExpect(header().string(HttpHeaders.WARNING, containsString("110")))
				.andExpect(jsonPath("$.summary.kind").value("LAST_CONNECTION"));

			// 교통약자 STRICT는 일반 팩 grace 누수 없이 503 ROUTING_BUNDLE_STALE로 닫힌다.
			for (String mobilityProfile : List.of("STEP_FREE", "NO_STAIRS")) {
				harness.mockMvc.perform(post("/api/v3/journeys/profile")
						.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
						.contentType(MediaType.APPLICATION_JSON)
						.content(lastConnectionRequest(mobilityProfile, "REQUIRE_STEP_FREE", "2026-08-12")))
					.andExpect(status().isServiceUnavailable())
					.andExpect(jsonPath("$.code").value("ROUTING_BUNDLE_STALE"));
			}
		} finally {
			harness.close();
		}

		// 킬스위치(grace=0)에서는 일반 팩도 즉시 503 ROUTING_BUNDLE_STALE로 닫힌다.
		var killSwitchHarness = createHarness(RouteBundleServingPolicy.strictFailClosed(), FRESH_NOW);
		try {
			killSwitchHarness.mockMvc.perform(post("/api/v3/journeys/profile")
					.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
					.contentType(MediaType.APPLICATION_JSON)
					.content(lastConnectionRequest("STANDARD", "NONE", "2026-08-12")))
				.andExpect(status().isServiceUnavailable())
				.andExpect(jsonPath("$.code").value("ROUTING_BUNDLE_STALE"));
		} finally {
			killSwitchHarness.close();
		}
	}

	private static String lastConnectionRequest(String mobilityProfile, String constraintMode, String serviceDate) {
		return """
			{
			  "requestId": "%s",
			  "originStationId": "station-a",
			  "destinationStationId": "station-c",
			  "temporalQuery": {
			    "kind": "LAST_CONNECTION",
			    "serviceDate": "%s"
			  },
			  "timePolicy": "TIMETABLE_REQUIRED",
			  "walkingPace": "STANDARD",
			  "mobilityProfile": "%s",
			  "constraintMode": "%s",
			  "maxTransfers": 2,
			  "alternativeCount": 1
			}
			""".formatted(REQUEST_ID, serviceDate, mobilityProfile, constraintMode);
	}

	@Test
	void dataFreshnessResponseHeadersLeavesHeadersUntouchedWhenMetadataIsNull() {
		var response = DataFreshnessResponseHeaders.apply(
			org.springframework.http.ResponseEntity.ok(), null).body("ok");
		assertThat(response.getHeaders().getFirst(DataFreshnessResponseHeaders.DATA_FRESHNESS)).isNull();
		assertThat(response.getHeaders().getFirst(DataFreshnessResponseHeaders.DATA_FRESH_UNTIL)).isNull();
		assertThat(response.getHeaders().getFirst(HttpHeaders.WARNING)).isNull();
	}

	@Test
	void lastConnectionOnFinalFreshServiceDayUsesGeneralGraceWindowWhileKeepingStrictAndKillSwitchFailClosed()
		throws Exception {
		// FRESH_UNTIL(2026-08-12T00:50:00Z = 09:50 KST) 전인 FRESH_NOW(09:40 KST)에서
		// 2026-08-12 막차를 조회하면 freshnessReference(2026-08-13 03:00 KST)가 freshUntil을 넘지만
		// 일반 팩 48시간 grace 범위 안이므로 SOFT_STALE로 서빙되어야 한다.
		var harness = createHarness(RouteBundleServingPolicy.defaultPolicy(), FRESH_NOW);
		try {
			Instant freshHeartbeat = FRESH_NOW.minusSeconds(10);
			when(harness.statusStore.lastSuccessfulCollectionAt(FacilityOperationalStatusStore.SEOUL_METRO_ELEVATOR_FEED))
				.thenReturn(Optional.of(freshHeartbeat));
			when(harness.statusStore.loadStatuses()).thenReturn(List.of());
			harness.facilityAdapter.invalidateCache();

			harness.mockMvc.perform(post("/api/v3/journeys/profile")
					.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
					.contentType(MediaType.APPLICATION_JSON)
					.content(lastConnectionRequest("STANDARD", "NONE", "2026-08-12")))
				.andExpect(status().isOk())
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_FRESHNESS, "SOFT_STALE"))
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_FRESH_UNTIL, FRESH_UNTIL.toString()))
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_GRACE_UNTIL, FRESH_UNTIL.plus(Duration.ofHours(48)).toString()))
				.andExpect(header().string(DataFreshnessResponseHeaders.DATA_STALE_AGE_SECONDS, "0"))
				.andExpect(header().string(HttpHeaders.WARNING, containsString("110")))
				.andExpect(jsonPath("$.summary.kind").value("LAST_CONNECTION"));

			// 교통약자 STRICT는 일반 팩 grace 누수 없이 503 ROUTING_BUNDLE_STALE로 닫힌다.
			for (String mobilityProfile : List.of("STEP_FREE", "NO_STAIRS")) {
				harness.mockMvc.perform(post("/api/v3/journeys/profile")
						.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
						.contentType(MediaType.APPLICATION_JSON)
						.content(lastConnectionRequest(mobilityProfile, "REQUIRE_STEP_FREE", "2026-08-12")))
					.andExpect(status().isServiceUnavailable())
					.andExpect(jsonPath("$.code").value("ROUTING_BUNDLE_STALE"));
			}
		} finally {
			harness.close();
		}

		// 킬스위치(grace=0)에서는 일반 팩도 즉시 503 ROUTING_BUNDLE_STALE로 닫힌다.
		var killSwitchHarness = createHarness(RouteBundleServingPolicy.strictFailClosed(), FRESH_NOW);
		try {
			killSwitchHarness.mockMvc.perform(post("/api/v3/journeys/profile")
					.header(HttpHeaders.AUTHORIZATION, "Bearer session-token")
					.contentType(MediaType.APPLICATION_JSON)
					.content(lastConnectionRequest("STANDARD", "NONE", "2026-08-12")))
				.andExpect(status().isServiceUnavailable())
				.andExpect(jsonPath("$.code").value("ROUTING_BUNDLE_STALE"));
		} finally {
			killSwitchHarness.close();
		}
	}

	private static String lastConnectionRequest(String mobilityProfile, String constraintMode, String serviceDate) {
		return """
			{
			  "requestId": "%s",
			  "originStationId": "station-a",
			  "destinationStationId": "station-c",
			  "temporalQuery": {
			    "kind": "LAST_CONNECTION",
			    "serviceDate": "%s"
			  },
			  "timePolicy": "TIMETABLE_REQUIRED",
			  "walkingPace": "STANDARD",
			  "mobilityProfile": "%s",
			  "constraintMode": "%s",
			  "maxTransfers": 2,
			  "alternativeCount": 1
			}
			""".formatted(REQUEST_ID, serviceDate, mobilityProfile, constraintMode);
	}

	private static String searchRequest(String mobilityProfile, String constraintMode) {
		return """
			{
			  "requestId": "%s",
			  "originStationId": "station-a",
			  "destinationStationId": "station-c",
			  "departure": {"mode": "NOW"},
			  "timePolicy": "TIMETABLE_REQUIRED",
			  "walkingPace": "STANDARD",
			  "mobilityProfile": "%s",
			  "constraintMode": "%s",
			  "maxTransfers": 2,
			  "alternativeCount": 1
			}
			""".formatted(REQUEST_ID, mobilityProfile, constraintMode);
	}

	private static String profileRequest(String mobilityProfile, String constraintMode, Instant earliest, Instant latest) {
		return """
			{
			  "requestId": "%s",
			  "originStationId": "station-a",
			  "destinationStationId": "station-c",
			  "temporalQuery": {
			    "kind": "DEPART_BETWEEN",
			    "earliestReadyAt": "%s",
			    "latestReadyAt": "%s"
			  },
			  "timePolicy": "TIMETABLE_REQUIRED",
			  "walkingPace": "STANDARD",
			  "mobilityProfile": "%s",
			  "constraintMode": "%s",
			  "maxTransfers": 2,
			  "alternativeCount": 1
			}
			""".formatted(REQUEST_ID, earliest, latest, mobilityProfile, constraintMode);
	}

	private static String timetableRequest(String serviceDate) {
		return """
			{
			  "stationId": "station-a",
			  "lineId": "line-1",
			  "selector": {"kind": "SERVICE_DATE", "serviceDate": "%s"}
			}
			""".formatted(serviceDate);
	}

	private static Harness createHarness(RouteBundleServingPolicy servingPolicy, Instant initialNow) {
		var clock = new MutableClock(initialNow);
		var runtime = compileTransferBundle();
		var registry = new RouteBundleActivationRegistry(clock, servingPolicy);
		registry.stage(
			LoadScenarioBundles.candidate("a", runtime, ACTIVE_FROM, FRESH_UNTIL, initialNow.minusSeconds(1)), 0);
		registry.activate(MANIFEST_SHA, 0);

		var statusStore = mock(FacilityOperationalStatusStore.class);
		var facilityAdapter = new ActiveRouteBundleFacilityAvailabilityAdapter(registry, statusStore);
		var snapshotAdapter = new RouteBundleActiveJourneySnapshotAdapter(registry);
		JourneyRealtimePort unusedRealtime = mock(JourneyRealtimePort.class);

		var raptorAdapter = new JourneyRaptorAdapter(ScanWorkspacePool.shared(), facilityAdapter, true, clock);
		var profileRaptorAdapter = new JourneyProfileRaptorAdapter(ScanWorkspacePool.shared(), facilityAdapter, true, clock);

		var journeyService = new JourneyApplicationService(snapshotAdapter, unusedRealtime, raptorAdapter, clock);
		var profileService = new JourneyProfileApplicationService(snapshotAdapter, unusedRealtime, profileRaptorAdapter, clock);
		var timetableService = new StationTimetableSearchService(new RouteBundleStationTimetableAdapter(registry), clock);

		var executor = Executors.newSingleThreadExecutor();
		var measurementExecutor = Executors.newSingleThreadExecutor();
		var resourcePolicy = new JourneyProfileResourcePolicy(
			new JourneyProfileResourcePolicy.Identity("test-policy", "1.0.0", "b".repeat(64)),
			Duration.ofHours(2), 2, 100_000L, 32, 32, 32,
			Duration.ofMinutes(5), Duration.ofSeconds(5), Duration.ofSeconds(5), Duration.ofSeconds(5),
			1, 1, 1, 1, 100);

		var sessionService = mock(JourneySessionService.class);
		when(sessionService.authorize(anyString()))
			.thenReturn(new JourneySessionService.AuthorizedSession("journey:v3", initialNow.plusSeconds(600)));
		when(sessionService.authorize(anyString(), anyInt()))
			.thenReturn(new JourneySessionService.AuthorizedSession("journey:v3", initialNow.plusSeconds(600)));

		var meters = new SimpleMeterRegistry();
		var latency = new JourneySearchLatencyMetrics(meters);
		var recorder = new JourneySearchRecorder(
			mock(JourneySearchRecordStore.class), Runnable::run, clock, new SimpleMeterRegistry());

		var searchController = new JourneySearchController(
			sessionService,
			new JourneyApplicationDeadlineExecutor(journeyService, executor, measurementExecutor, Duration.ofSeconds(5)),
			resourcePolicy, recorder, latency);
		var profileController = new JourneyProfileController(
			sessionService,
			new JourneyProfileDeadlineExecutor(profileService, executor),
			resourcePolicy, JourneyProfileController.DEFAULT_MAX_REQUEST_BYTES, recorder, latency);
		var timetableController = new StationTimetableSearchController(sessionService, timetableService);

		var mockMvc = MockMvcBuilders.standaloneSetup(searchController, profileController, timetableController)
			.setControllerAdvice(new JourneySearchExceptionHandler(clock, new SecureRandom(new byte[] {1, 2, 3, 4})))
			.build();
		return new Harness(clock, registry, statusStore, facilityAdapter, mockMvc, executor, measurementExecutor);
	}

	private static RaptorRouteBundleRuntimeView compileTransferBundle() {
		var calendar = new ServiceCalendar(
			"daily", true, true, true, true, true, true, true,
			LocalDate.of(2026, 1, 1), LocalDate.of(2026, 12, 31), "Asia/Seoul");
		var routes = List.of(
			new TransitRoute("route-1", "line-1", "1", "Line 1", "station-b", "Asia/Seoul"),
			new TransitRoute("route-2", "line-2", "2", "Line 2", "station-c", "Asia/Seoul"));
		var trips = List.of(
			// 10:00 (36000s) station-a -> 10:10 (36600s) station-b
			new TransitTrip("trip-1", "route-1", "daily", "station-b", "0", "SUBWAY", "LOCAL", "1001", 0),
			// 10:15 (36900s) station-b -> 10:25 (37500s) station-c (빠른 엘리베이터 60s + 180s slack = 10:14 환승 가능)
			new TransitTrip("trip-2-fast", "route-2", "daily", "station-c", "0", "SUBWAY", "LOCAL", "2001", 0),
			// 10:20 (37200s) station-b -> 10:30 (37800s) station-c (대체 엘리베이터 240s + 180s slack = 10:17 환승 가능)
			new TransitTrip("trip-2-alt", "route-2", "daily", "station-c", "0", "SUBWAY", "LOCAL", "2002", 0));
		var stopTimes = List.of(
			new TransitStopTime("trip-1", 1, "station-a", "line-1", 36_000, 36_000, 0, 0),
			new TransitStopTime("trip-1", 2, "station-b", "line-1", 36_600, 36_600, 0, 0),
			new TransitStopTime("trip-2-fast", 1, "station-b", "line-2", 36_900, 36_900, 0, 0),
			new TransitStopTime("trip-2-fast", 2, "station-c", "line-2", 37_500, 37_500, 0, 0),
			new TransitStopTime("trip-2-alt", 1, "station-b", "line-2", 37_200, 37_200, 0, 0),
			new TransitStopTime("trip-2-alt", 2, "station-c", "line-2", 37_800, 37_800, 0, 0));
		var nodes = List.of(
			new PathwayNode("node-a-ent", "station-a", null, "ENTRANCE"),
			new PathwayNode("node-a-l1", "station-a", "line-1", "PLATFORM"),
			new PathwayNode("node-b-l1", "station-b", "line-1", "PLATFORM"),
			new PathwayNode("node-b-l2", "station-b", "line-2", "PLATFORM"),
			new PathwayNode("node-c-l2", "station-c", "line-2", "PLATFORM"),
			new PathwayNode("node-c-ext", "station-c", null, "EXIT"));
		var edges = List.of(
			new PathwayEdge("entry-a", "node-a-ent", "node-a-l1", 60, 50, false, false, 100,
				"AVAILABLE", "OFFICIAL_SOURCE", "VERIFIED").withStairAccessState("STEP_FREE"),
			new PathwayEdge("transfer-fast-elev", "node-b-l1", "node-b-l2", 60, 50, false, false, 100,
				"AVAILABLE", "OFFICIAL_SOURCE", "VERIFIED").withStairAccessState("STEP_FREE"),
			new PathwayEdge("transfer-alt-elev", "node-b-l1", "node-b-l2", 240, 200, false, false, 90,
				"AVAILABLE", "OFFICIAL_SOURCE", "VERIFIED").withStairAccessState("STEP_FREE"),
			new PathwayEdge("exit-c", "node-c-l2", "node-c-ext", 60, 50, false, false, 100,
				"AVAILABLE", "OFFICIAL_SOURCE", "VERIFIED").withStairAccessState("STEP_FREE"));
		var evidence = List.of(
			new RouteEdgeEvidence("ev-entry-a", "station-a", "line-1", "entry-a", "ENTRY",
				"OFFICIAL_SOURCE", "VERIFIED", true, null),
			new RouteEdgeEvidence("ev-transfer-fast", "station-b", "line-2", "transfer-fast-elev", "TRANSFER",
				"OFFICIAL_SOURCE", "VERIFIED", true, null),
			new RouteEdgeEvidence("ev-transfer-alt", "station-b", "line-2", "transfer-alt-elev", "TRANSFER",
				"OFFICIAL_SOURCE", "VERIFIED", true, null),
			new RouteEdgeEvidence("ev-exit-c", "station-c", "line-2", "exit-c", "EXIT",
				"OFFICIAL_SOURCE", "VERIFIED", true, null));
		var rules = List.of(
			new TransferRule("rule-fast", "station-b", "line-1", "station-b", "line-2",
				"IN_STATION", 60, "transfer-fast-elev", "transfer-fast-elev", "VERIFIED"),
			new TransferRule("rule-alt", "station-b", "line-1", "station-b", "line-2",
				"IN_STATION", 240, "transfer-alt-elev", "transfer-alt-elev", "VERIFIED"));
		var timetable = new RouteTimetable(
			List.of(calendar), List.of(), routes, trips, stopTimes, List.of(), List.of(),
			LocalDate.of(2026, 12, 31), new RouteAccessData(nodes, edges, rules, evidence));

		List<RouteBundleFacilityCatalog.Facility> smrtElevators = List.of(
			new RouteBundleFacilityCatalog.Facility(FAST_ELEVATOR_ID, "환승 1번 엘리베이터"),
			new RouteBundleFacilityCatalog.Facility(ALT_ELEVATOR_ID, "환승 2번 엘리베이터"));
		List<RouteBundleFacilityCatalog.BundleFacility> bundleFacilities = List.of(
			new RouteBundleFacilityCatalog.BundleFacility(
				FAST_ELEVATOR_ID, "station-b", null, "ELEVATOR", "1번 엘리베이터", "B2", "B1",
				"", "AVAILABLE", "OPERATING", "OFFICIAL_SOURCE", 0L, 3),
			new RouteBundleFacilityCatalog.BundleFacility(
				ALT_ELEVATOR_ID, "station-b", null, "ELEVATOR", "2번 엘리베이터", "B2", "B1",
				"", "AVAILABLE", "OPERATING", "OFFICIAL_SOURCE", 0L, 3));
		return RaptorRouteBundleRuntimeView.compile(
			MANIFEST_SHA, 1, timetable, smrtElevators, Map.of(),
			Set.of(
				new StationLine("station-a", "line-1"),
				new StationLine("station-b", "line-1"),
				new StationLine("station-b", "line-2"),
				new StationLine("station-c", "line-2")),
			Map.of(
				FAST_ELEVATOR_ID, Set.of("transfer-fast-elev"),
				ALT_ELEVATOR_ID, Set.of("transfer-alt-elev")),
			Set.of("station-a", "station-b", "station-c"),
			bundleFacilities,
			List.of());
	}

	private record Harness(
		MutableClock clock,
		RouteBundleActivationRegistry registry,
		FacilityOperationalStatusStore statusStore,
		ActiveRouteBundleFacilityAvailabilityAdapter facilityAdapter,
		MockMvc mockMvc,
		java.util.concurrent.ExecutorService executor,
		java.util.concurrent.ExecutorService measurementExecutor
	) {
		void close() {
			executor.shutdownNow();
			measurementExecutor.shutdownNow();
		}
	}

	private static final class MutableClock extends Clock {
		private Instant instant;

		private MutableClock(Instant instant) {
			this.instant = instant;
		}

		void set(Instant instant) {
			this.instant = instant;
		}

		@Override
		public ZoneId getZone() {
			return ZoneOffset.UTC;
		}

		@Override
		public Clock withZone(ZoneId zone) {
			return this;
		}

		@Override
		public Instant instant() {
			return instant;
		}
	}
}
