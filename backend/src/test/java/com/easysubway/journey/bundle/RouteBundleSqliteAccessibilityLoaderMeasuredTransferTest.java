package com.easysubway.journey.bundle;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.journey.application.ActiveJourneySnapshotPort.ActiveJourneySnapshot;
import com.easysubway.journey.application.ActiveJourneySnapshotPort.ActiveServingEvidence;
import com.easysubway.journey.application.ActiveJourneySnapshotPort.SnapshotBoundaryReceipt;
import com.easysubway.journey.application.JourneyCandidate;
import com.easysubway.journey.application.JourneyProfileRaptorPort;
import com.easysubway.journey.application.JourneyProfileResourcePolicy;
import com.easysubway.journey.application.JourneyRaptorQuery;
import com.easysubway.journey.application.JourneyRaptorRuntimeView;
import com.easysubway.journey.application.JourneyRequest;
import com.easysubway.journey.application.JourneyRequestMeasurement;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayEdge;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteAccessData;
import com.easysubway.route.application.service.JourneyProfileRaptorAdapter;
import com.easysubway.route.application.service.JourneyRaptorAdapter;
import com.easysubway.route.application.service.RaptorBinaryIndexCodec;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.github.luben.zstd.Zstd;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.sql.Connection;
import java.sql.DriverManager;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

@DisplayName("RouteBundleSqliteAccessibilityLoader 공식 실측 환승 소스 투영 및 대형 환승역 E2E 검증")
class RouteBundleSqliteAccessibilityLoaderMeasuredTransferTest {

	private static final ObjectMapper JSON = new ObjectMapper();
	private static final String SHA = "a".repeat(64);
	private static final String STATION_SET_SHA = "b".repeat(64);
	private static final String BUNDLE_ID = "major-hub-transfer-verification";
	private static final String DISTANCE_SOURCE_ID = "seoul-metro-transfer-distance-duration";
	// 2026-10-06 08:00:00 KST (= 2026-10-05T23:00:00Z).
	private static final Instant DEPARTURE = Instant.parse("2026-10-05T23:00:00Z");
	private static final int DEPARTURE_SEC = 28_800; // 08:00
	private static final int FIRST_DEP_SEC = 29_400; // 08:10 (요청 시각 08:00 + 승차 여유 충족)
	private static final int FIRST_ARR_SEC = 29_700; // 08:15
	private static final int SECOND_DEP_SEC = 31_800; // 08:50 (최대 1,180초 + 승차 여유 충족)
	private static final int SECOND_ARR_SEC = 32_100; // 08:55

	@TempDir
	Path temp;

	@Test
	@DisplayName("15098252(seoul-metro-transfer-car-door-duration) 간선만 measuredDurationPrimary=true로 투영한다")
	void marksOnlySeoulMeasuredTransferSourceAsMeasuredDurationPrimary() {
		var measuredEdge = new RouteBundleSqliteAccessibilityLoader.TopologyEdge(
			"transfer-seoul-1-arex",
			"station-seoul:line-1",
			"station-seoul:line-arex",
			956,
			309,
			"IN_STATION_TRANSFER",
			"",
			"SUBWAY",
			false,
			"AVAILABLE",
			100,
			"OFFICIAL_SOURCE",
			"VERIFIED",
			"UNKNOWN",
			null,
			RouteBundleSqliteAccessibilityLoader.MEASURED_TRANSFER_DURATION_SOURCE_ID
		);
		var distanceOnlyEdge = new RouteBundleSqliteAccessibilityLoader.TopologyEdge(
			"transfer-seoul-arex-1",
			"station-seoul:line-arex",
			"station-seoul:line-1",
			258,
			309,
			"IN_STATION_TRANSFER",
			"",
			"SUBWAY",
			false,
			"AVAILABLE",
			100,
			"OFFICIAL_SOURCE",
			"VERIFIED",
			"UNKNOWN",
			null,
			DISTANCE_SOURCE_ID
		);
		var zeroDurationMeasuredEdge = new RouteBundleSqliteAccessibilityLoader.TopologyEdge(
			"transfer-zero",
			"station-a:line-1",
			"station-a:line-2",
			0,
			10,
			"IN_STATION_TRANSFER",
			"",
			"SUBWAY",
			false,
			"AVAILABLE",
			100,
			"OFFICIAL_SOURCE",
			"VERIFIED",
			"UNKNOWN",
			null,
			RouteBundleSqliteAccessibilityLoader.MEASURED_TRANSFER_DURATION_SOURCE_ID
		);

		Map<String, RouteBundleSqliteAccessibilityLoader.TopologyEdge> topology = Map.of(
			measuredEdge.id(), measuredEdge,
			distanceOnlyEdge.id(), distanceOnlyEdge,
			zeroDurationMeasuredEdge.id(), zeroDurationMeasuredEdge
		);
		Map<String, RouteBundleSqliteAccessibilityLoader.Evaluation> evaluations = Map.of(
			measuredEdge.id(), new RouteBundleSqliteAccessibilityLoader.Evaluation("PASS", null),
			distanceOnlyEdge.id(), new RouteBundleSqliteAccessibilityLoader.Evaluation("PASS", null),
			zeroDurationMeasuredEdge.id(), new RouteBundleSqliteAccessibilityLoader.Evaluation("PASS", null)
		);

		RouteAccessData access = RouteBundleSqliteAccessibilityLoader.projectAccess(
			topology, evaluations, List.of(), Map.of());

		Map<String, PathwayEdge> byId = access.pathwayEdges().stream()
			.collect(java.util.stream.Collectors.toMap(PathwayEdge::id, edge -> edge));

		assertThat(byId.get("transfer-seoul-1-arex").measuredDurationPrimary()).isTrue();
		assertThat(byId.get("transfer-seoul-1-arex").durationSeconds()).isEqualTo(956);
		assertThat(byId.get("transfer-seoul-1-arex").distanceMeters()).isEqualTo(309);

		assertThat(byId.get("transfer-seoul-arex-1").measuredDurationPrimary()).isFalse();
		assertThat(byId.get("transfer-zero").measuredDurationPrimary()).isFalse();
	}

	@Test
	@DisplayName("대형 환승역(강남·고속터미널·서울역·노원·종로3가·교대) 공식 실측·거리 환승 시간이 SQLite→RAPTOR→바이너리 인덱스 전체 경로에서 정확히 산출된다")
	void verifiesMajorHubTransferWalkDurationsEndToEndFromSqliteThroughRaptorAndBinaryIndex() throws Exception {
		// 출처: tools/datapack/release/current-seoul-measured-transfer-metrics.json (공공데이터포털 15098252)
		//     + tools/datapack/release/current-transfer-topology-metrics.json (공식 거리)
		String measured = RouteBundleSqliteAccessibilityLoader.MEASURED_TRANSFER_DURATION_SOURCE_ID;
		List<HubCase> cases = List.of(
			new HubCase("seoul-1-arex", "station-seoul", "line-1", "line-arex", measured,
				956, 309, 956, 1_180, 956, 1_016, true, true),
			new HubCase("seoul-4-arex", "station-seoul", "line-4", "line-arex", measured,
				921, 224, 921, 1_137, 921, 981, true, true),
			new HubCase("seoul-1-4", "station-seoul", "line-1", "line-4", measured,
				214, 159, 214, 265, 214, 274, false, false),
			new HubCase("seoul-4-1", "station-seoul", "line-4", "line-1", measured,
				220, 159, 220, 272, 220, 280, false, false),
			new HubCase("gotermi-7-9", "station-gotermi", "line-7", "line-9", measured,
				533, 314, 533, 658, 533, 593, true, true),
			new HubCase("gotermi-3-7", "station-gotermi", "line-3", "line-7", measured,
				246, 169, 246, 304, 246, 306, false, false),
			new HubCase("gotermi-3-9", "station-gotermi", "line-3", "line-9", measured,
				201, 155, 201, 249, 201, 261, false, false),
			new HubCase("gangnam-2-sbd", "station-gangnam", "line-2", "line-sbd", measured,
				305, 214, 305, 377, 305, 365, false, true),
			new HubCase("nowon-4-7", "station-nowon", "line-4", "line-7", measured,
				500, 278, 500, 618, 500, 560, true, true),
			new HubCase("jongno3-1-5", "station-jongno3", "line-1", "line-5", measured,
				426, 312, 426, 526, 426, 486, true, true),
			// 교대 2→3: 실측 57초, 거리 75m -> STANDARD(60초)·SLOW(78초)는 거리 기반이 더 길어 거리 유지, FAST는 실측 하한 57초.
			new HubCase("gyodae-2-3", "station-gyodae", "line-2", "line-3", measured,
				57, 75, 60, 78, 57, 120, false, false),
			// 비실측 거리 원천(seoul-metro-transfer-distance-duration): 309m @ 4,500m/h = 248초, SLOW 318초, FAST 186초.
			new HubCase("seoul-arex-1-dist", "station-seoul-dist", "line-arex", "line-1", DISTANCE_SOURCE_ID,
				258, 309, 248, 318, 186, 308, false, false)
		);

		var compiler = new RouteBundleSqliteRuntimeCompiler();
		var pointAdapter = new JourneyRaptorAdapter();
		var profileAdapter = new JourneyProfileRaptorAdapter();

		for (HubCase hub : cases) {
			var payloads = buildSingleTransferBundle(hub);
			var compilerInput = compilerInput(payloads);
			var sqliteRuntime = compiler.compile(compilerInput);
			var encoded = RaptorBinaryIndexCodec.encode(sqliteRuntime);
			var binaryRuntime = compiler.compileWithOptionalBinaryIndex(
				compilerInput, encoded.zstdBytes(), encoded.sha256Hex());

			for (JourneyRaptorRuntimeView runtime : List.of(sqliteRuntime, binaryRuntime)) {
				var snapshot = activeSnapshot(runtime);
				var standard = planTransfer(pointAdapter, snapshot, hub,
					JourneyRequest.WalkingPace.STANDARD, JourneyRequest.MobilityProfile.STANDARD);
				assertThat(standard.durationSeconds())
					.as("%s STANDARD durationSeconds", hub.id())
					.isEqualTo(hub.expectedStandardSec());
				assertThat(standard.isLongTransferWalk())
					.as("%s STANDARD isLongTransferWalk", hub.id())
					.isEqualTo(hub.expectedLongAtStandard());

				var slow = planTransfer(pointAdapter, snapshot, hub,
					JourneyRequest.WalkingPace.SLOW, JourneyRequest.MobilityProfile.SLOW);
				assertThat(slow.durationSeconds())
					.as("%s SLOW durationSeconds", hub.id())
					.isEqualTo(hub.expectedSlowSec());
				assertThat(slow.isLongTransferWalk())
					.as("%s SLOW isLongTransferWalk", hub.id())
					.isEqualTo(hub.expectedLongAtSlow());

				var fast = planTransfer(pointAdapter, snapshot, hub,
					JourneyRequest.WalkingPace.FAST, JourneyRequest.MobilityProfile.STANDARD);
				assertThat(fast.durationSeconds())
					.as("%s FAST durationSeconds", hub.id())
					.isEqualTo(hub.expectedFastSec());

				var stepFree = planTransfer(pointAdapter, snapshot, hub,
					JourneyRequest.WalkingPace.STANDARD, JourneyRequest.MobilityProfile.STEP_FREE);
				assertThat(stepFree.durationSeconds())
					.as("%s STEP_FREE durationSeconds", hub.id())
					.isEqualTo(hub.expectedStepFreeSec());
			}

			// 대표 대형 환승역 3곳은 Arrive-By 역방향 프로필 탐색 일관성도 확인한다.
			if (hub.id().equals("seoul-1-arex") || hub.id().equals("gotermi-7-9") || hub.id().equals("gangnam-2-sbd")) {
				var snapshot = activeSnapshot(binaryRuntime);
				var query = new JourneyRaptorQuery(
					"01HZY3Q4J5K6M7N8P9Q0R1S2T4",
					hub.originStationId(),
					hub.destinationStationId(),
					new JourneyRaptorQuery.ArriveBy(DEPARTURE, DEPARTURE.plusSeconds(SECOND_ARR_SEC - DEPARTURE_SEC)),
					JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
					JourneyRequest.WalkingPace.STANDARD,
					JourneyRequest.MobilityProfile.STANDARD,
					JourneyRequest.ConstraintMode.NONE,
					1,
					1,
					() -> false);
				var profileResult = (JourneyProfileRaptorPort.PlanningResult.Planned) profileAdapter.plan(
					query, snapshot, null, profilePolicy().profilePlanningLimits());
				assertThat(profileResult.temporalPlan()).isInstanceOfSatisfying(
					JourneyProfileRaptorPort.ArriveByPlan.class,
					arriveBy -> assertThat(arriveBy.result()).isInstanceOfSatisfying(
						JourneyProfileRaptorPort.ReversePlan.Found.class,
						found -> assertThat(found.itineraries()).singleElement().satisfies(itinerary -> {
							var transferLeg = itinerary.legs().stream()
								.filter(JourneyProfileRaptorPort.AccessLeg.class::isInstance)
								.map(JourneyProfileRaptorPort.AccessLeg.class::cast)
								.findFirst().orElseThrow();
							assertThat(transferLeg.durationSeconds())
								.as("%s arrive-by durationSeconds", hub.id())
								.isEqualTo(hub.expectedStandardSec());
						})));
			}
		}
	}

	private static JourneyCandidate.Transfer planTransfer(
		JourneyRaptorAdapter adapter,
		ActiveJourneySnapshot snapshot,
		HubCase hub,
		JourneyRequest.WalkingPace pace,
		JourneyRequest.MobilityProfile profile
	) {
		var request = new JourneyRequest(
			"01HZY3Q4J5K6M7N8P9Q0R1S2T3",
			hub.originStationId(),
			hub.destinationStationId(),
			new JourneyRequest.Departure.Scheduled(DEPARTURE),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			pace,
			profile,
			JourneyRequest.ConstraintMode.NONE,
			1,
			1,
			() -> false);
		var result = adapter.plan(request, snapshot, DEPARTURE, null, new JourneyRequestMeasurement(request.requestId()));
		assertThat(result.candidates()).as("%s %s/%s candidate", hub.id(), pace, profile).hasSize(1);
		JourneyCandidate candidate = result.candidates().getFirst();
		assertThat(candidate.walkingDistanceMeters()).isEqualTo(hub.distanceMeters());
		return candidate.legs().stream()
			.filter(JourneyCandidate.Transfer.class::isInstance)
			.map(JourneyCandidate.Transfer.class::cast)
			.findFirst().orElseThrow();
	}

	private static ActiveJourneySnapshot activeSnapshot(JourneyRaptorRuntimeView runtime) {
		return new ActiveJourneySnapshot(
			"active:7", BUNDLE_ID, SHA, "timetable", "accessibility", 7, runtime,
			DEPARTURE.plusSeconds(7200), true,
			ActiveServingEvidence.unobservable(),
			SnapshotBoundaryReceipt.observed(0, 0));
	}

	private static JourneyProfileResourcePolicy profilePolicy() {
		return new JourneyProfileResourcePolicy(
			new JourneyProfileResourcePolicy.Identity("test-profile", "1.0.0", "b".repeat(64)),
			Duration.ofHours(2), 2, 100_000L, 32, 32, 32,
			Duration.ofMinutes(5), Duration.ofSeconds(1), Duration.ofSeconds(1), Duration.ofSeconds(1),
			1, 1, 1, 1, 4);
	}

	private RouteBundleSqliteRuntimeCompiler.Input compilerInput(Map<String, byte[]> payloads) {
		var shas = new LinkedHashMap<String, String>();
		payloads.forEach((path, bytes) -> shas.put(path, sha256(bytes)));
		return new RouteBundleSqliteRuntimeCompiler.Input(SHA, 7, BUNDLE_ID, 11, STATION_SET_SHA, shas, payloads);
	}

	private Map<String, byte[]> buildSingleTransferBundle(HubCase hub) throws Exception {
		List<EdgeRow> edges = List.of(
			new EdgeRow("ride-1", hub.originStationId() + ":" + hub.fromLineId(),
				hub.hubStationId() + ":" + hub.fromLineId(), 300, 1_500, "RIDE", "LOCAL", "official"),
			new EdgeRow("transfer-" + hub.id(), hub.hubStationId() + ":" + hub.fromLineId(),
				hub.hubStationId() + ":" + hub.toLineId(), hub.durationSeconds(), hub.distanceMeters(),
				"IN_STATION_TRANSFER", "", hub.sourceId()),
			new EdgeRow("ride-2", hub.hubStationId() + ":" + hub.toLineId(),
				hub.destinationStationId() + ":" + hub.toLineId(), 300, 1_500, "RIDE", "LOCAL", "official")
		);

		byte[] topology = sqlite("topology-" + hub.id(), connection -> {
			writeCommonTables(connection, hub);
			execute(connection, """
				CREATE TABLE network_edges (
				 id TEXT PRIMARY KEY, from_node_id TEXT NOT NULL, to_node_id TEXT NOT NULL,
				 duration_seconds INTEGER NOT NULL, distance_meters INTEGER NOT NULL,
				 edge_type TEXT NOT NULL, service_pattern TEXT NOT NULL, service_class TEXT NOT NULL,
				 includes_stairs INTEGER NOT NULL, stair_access_state TEXT NOT NULL,
				 accessibility_status TEXT NOT NULL, reliability_score INTEGER NOT NULL,
				 source_id TEXT NOT NULL, source_snapshot_id TEXT NOT NULL,
				 provider_record_hash TEXT NOT NULL, provenance_kind TEXT NOT NULL,
				 verification_status TEXT NOT NULL, facility_id TEXT,
				 last_verified_at INTEGER, evidence_hash TEXT NOT NULL)
				""");
			for (EdgeRow edge : edges) {
				insert(connection, "INSERT INTO network_edges VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
					edge.id(), edge.fromNode(), edge.toNode(), edge.durationSeconds(), edge.distanceMeters(),
					edge.edgeType(), edge.servicePattern(), "SUBWAY", 0, "STEP_FREE",
					"AVAILABLE", 100, edge.sourceId(), edge.sourceId() + "-20261006",
					"d".repeat(64), "OFFICIAL_SOURCE", "VERIFIED", null, 1_791_244_800_000L, "e".repeat(64));
			}
		});

		byte[] timetable = sqlite("timetable-" + hub.id(), connection -> {
			writeCommonTables(connection, hub);
			execute(connection, """
				CREATE TABLE service_calendars (service_id TEXT PRIMARY KEY, monday INTEGER NOT NULL,
				 tuesday INTEGER NOT NULL, wednesday INTEGER NOT NULL, thursday INTEGER NOT NULL,
				 friday INTEGER NOT NULL, saturday INTEGER NOT NULL, sunday INTEGER NOT NULL,
				 start_date TEXT NOT NULL, end_date TEXT NOT NULL, timezone TEXT NOT NULL);
				CREATE TABLE service_calendar_dates (service_id TEXT NOT NULL, date TEXT NOT NULL,
				 exception_type INTEGER NOT NULL, PRIMARY KEY(service_id,date));
				CREATE TABLE transit_routes (id TEXT PRIMARY KEY, line_id TEXT NOT NULL,
				 route_short_name TEXT NOT NULL, route_long_name TEXT NOT NULL,
				 direction_name TEXT NOT NULL, timezone TEXT NOT NULL);
				CREATE TABLE transit_trips (id TEXT PRIMARY KEY, route_id TEXT NOT NULL,
				 service_id TEXT NOT NULL, trip_headsign TEXT NOT NULL, direction_id TEXT NOT NULL,
				 service_pattern TEXT NOT NULL, service_class TEXT NOT NULL, train_no TEXT,
				 service_day_start_seconds INTEGER NOT NULL);
				CREATE TABLE transit_stop_times (trip_id TEXT NOT NULL, stop_sequence INTEGER NOT NULL,
				 station_id TEXT NOT NULL, line_id TEXT NOT NULL, arrival_seconds INTEGER NOT NULL,
				 departure_seconds INTEGER NOT NULL, pickup_type INTEGER NOT NULL,
				 drop_off_type INTEGER NOT NULL, PRIMARY KEY(trip_id,stop_sequence));
				CREATE TABLE transit_frequencies (trip_id TEXT NOT NULL, start_time_seconds INTEGER NOT NULL,
				 end_time_seconds INTEGER NOT NULL, headway_seconds INTEGER NOT NULL,
				 exact_times INTEGER NOT NULL, PRIMARY KEY(trip_id,start_time_seconds));
				CREATE TABLE transit_feed_info (id INTEGER PRIMARY KEY, feed_end_date TEXT NOT NULL)
				""");
			insert(connection, "INSERT INTO service_calendars VALUES(?,?,?,?,?,?,?,?,?,?,?)",
				"weekday", 1, 1, 1, 1, 1, 1, 1, "20261001", "20261231", "Asia/Seoul");
			insert(connection, "INSERT INTO transit_routes VALUES(?,?,?,?,?,?)",
				"route-1", hub.fromLineId(), hub.fromLineId(), hub.fromLineId(), hub.hubStationId(), "Asia/Seoul");
			insert(connection, "INSERT INTO transit_routes VALUES(?,?,?,?,?,?)",
				"route-2", hub.toLineId(), hub.toLineId(), hub.toLineId(), hub.destinationStationId(), "Asia/Seoul");
			insert(connection, "INSERT INTO transit_trips VALUES(?,?,?,?,?,?,?,?,?)",
				"trip-1", "route-1", "weekday", hub.hubStationId(), "0", "LOCAL", "SUBWAY", "T101", 0);
			insert(connection, "INSERT INTO transit_trips VALUES(?,?,?,?,?,?,?,?,?)",
				"trip-2", "route-2", "weekday", hub.destinationStationId(), "0", "LOCAL", "SUBWAY", "T201", 0);
			insert(connection, "INSERT INTO transit_stop_times VALUES(?,?,?,?,?,?,?,?)",
				"trip-1", 1, hub.originStationId(), hub.fromLineId(), FIRST_DEP_SEC, FIRST_DEP_SEC, 0, 0);
			insert(connection, "INSERT INTO transit_stop_times VALUES(?,?,?,?,?,?,?,?)",
				"trip-1", 2, hub.hubStationId(), hub.fromLineId(), FIRST_ARR_SEC, FIRST_ARR_SEC, 0, 0);
			insert(connection, "INSERT INTO transit_stop_times VALUES(?,?,?,?,?,?,?,?)",
				"trip-2", 1, hub.hubStationId(), hub.toLineId(), SECOND_DEP_SEC, SECOND_DEP_SEC, 0, 0);
			insert(connection, "INSERT INTO transit_stop_times VALUES(?,?,?,?,?,?,?,?)",
				"trip-2", 2, hub.destinationStationId(), hub.toLineId(), SECOND_ARR_SEC, SECOND_ARR_SEC, 0, 0);
			insert(connection, "INSERT INTO transit_feed_info VALUES(?,?)", 1, "20261231");
		});

		byte[] accessibility = sqlite("accessibility-" + hub.id(), connection -> {
			writeCommonTables(connection, hub);
			execute(connection, "CREATE TABLE facilities (id TEXT NOT NULL PRIMARY KEY, station_id TEXT NOT NULL, type TEXT NOT NULL, name TEXT NOT NULL)");
			insert(connection, "INSERT INTO facilities VALUES(?,?,?,?)",
				"smrt-elev:0150:1:1-1", hub.hubStationId(), "ELEVATOR", "환승 엘리베이터");
			execute(connection, "CREATE TABLE route_accessibility_edge_evidence (evaluation_digest TEXT NOT NULL PRIMARY KEY, materialization_digest TEXT NOT NULL, canonical_json TEXT NOT NULL)");
			ObjectNode eval = buildEvaluation(edges);
			insert(connection, "INSERT INTO route_accessibility_edge_evidence VALUES(?,?,?)",
				eval.path("evaluationDigest").textValue(), "c".repeat(64), canonical(eval));
		});

		byte[] fare = sqlite("fare-" + hub.id(), connection -> {
			writeCommonTables(connection, hub);
			execute(connection, """
				CREATE TABLE official_od_fare_quotes (origin_station_id TEXT NOT NULL,
				 destination_station_id TEXT NOT NULL, source_id TEXT NOT NULL, snapshot_id TEXT NOT NULL,
				 mapping_ledger_hash TEXT NOT NULL, gnrl_card_fare INTEGER NOT NULL,
				 gnrl_cash_fare INTEGER NOT NULL, yung_card_fare INTEGER NOT NULL,
				 yung_cash_fare INTEGER NOT NULL, child_card_fare INTEGER NOT NULL,
				 child_cash_fare INTEGER NOT NULL, PRIMARY KEY(origin_station_id,destination_station_id))
				""");
			insert(connection, "INSERT INTO official_od_fare_quotes VALUES(?,?,?,?,?,?,?,?,?,?,?)",
				hub.originStationId(), hub.destinationStationId(), "official", "snapshot",
				"f".repeat(64), 1400, 1500, 800, 900, 500, 600);
		});

		var result = new LinkedHashMap<String, byte[]>();
		result.put(RouteBundleSqliteRuntimeCompiler.TOPOLOGY_PATH, Zstd.compress(topology, 10));
		result.put(RouteBundleSqliteRuntimeCompiler.TIMETABLE_PATH, Zstd.compress(timetable, 10));
		result.put(RouteBundleSqliteRuntimeCompiler.ACCESSIBILITY_PATH, Zstd.compress(accessibility, 10));
		result.put(RouteBundleSqliteRuntimeCompiler.FARE_PATH, Zstd.compress(fare, 10));
		return result;
	}

	private static void writeCommonTables(Connection connection, HubCase hub) throws Exception {
		execute(connection, """
			PRAGMA user_version=19;
			CREATE TABLE artifact_component_identity (bundleId TEXT NOT NULL, releaseSequence INTEGER NOT NULL,
			 stationSetSha256 TEXT NOT NULL, serviceTimezone TEXT NOT NULL);
			CREATE TABLE stations (id TEXT PRIMARY KEY);
			CREATE TABLE lines (id TEXT PRIMARY KEY);
			CREATE TABLE station_lines (station_id TEXT NOT NULL, line_id TEXT NOT NULL,
			 line_sequence INTEGER NOT NULL, PRIMARY KEY(station_id,line_id))
			""");
		insert(connection, "INSERT INTO artifact_component_identity VALUES(?,?,?,?)",
			BUNDLE_ID, 11, STATION_SET_SHA, "Asia/Seoul");
		insert(connection, "INSERT INTO stations VALUES(?)", hub.originStationId());
		insert(connection, "INSERT INTO stations VALUES(?)", hub.hubStationId());
		insert(connection, "INSERT INTO stations VALUES(?)", hub.destinationStationId());
		insert(connection, "INSERT INTO lines VALUES(?)", hub.fromLineId());
		insert(connection, "INSERT INTO lines VALUES(?)", hub.toLineId());
		insert(connection, "INSERT INTO station_lines VALUES(?,?,?)", hub.originStationId(), hub.fromLineId(), 1);
		insert(connection, "INSERT INTO station_lines VALUES(?,?,?)", hub.hubStationId(), hub.fromLineId(), 2);
		insert(connection, "INSERT INTO station_lines VALUES(?,?,?)", hub.hubStationId(), hub.toLineId(), 1);
		insert(connection, "INSERT INTO station_lines VALUES(?,?,?)", hub.destinationStationId(), hub.toLineId(), 2);
	}

	private static ObjectNode buildEvaluation(List<EdgeRow> edges) throws Exception {
		var results = JSON.createArrayNode();
		for (EdgeRow edge : edges) {
			ObjectNode raw = JSON.createObjectNode();
			raw.put("edgeId", edge.id());
			raw.put("edgeType", edge.edgeType());
			raw.put("fromNodeId", edge.fromNode());
			raw.put("toNodeId", edge.toNode());
			raw.put("durationSeconds", edge.durationSeconds());
			raw.put("distanceMeters", edge.distanceMeters());
			raw.put("servicePattern", edge.servicePattern());
			raw.put("serviceClass", "SUBWAY");
			String rawSha = sha256(canonical(raw).getBytes(StandardCharsets.UTF_8));

			ObjectNode item = JSON.createObjectNode();
			item.put("edgeId", edge.id());
			item.put("edgeType", edge.edgeType());
			item.put("state", "PASS");
			item.put("reason", "verified fixture");
			item.put("rawEdgeSha256", rawSha);
			item.put("materializationDigest", "c".repeat(64));
			ObjectNode signed = item.deepCopy();
			signed.put("evidenceSha256", sha256(canonical(item).getBytes(StandardCharsets.UTF_8)));
			results.add(signed);
		}
		ObjectNode payload = JSON.createObjectNode();
		payload.set("candidate", JSON.createObjectNode().put("candidateId", BUNDLE_ID));
		payload.set("denominator", JSON.createObjectNode().put("edgeCount", edges.size()));
		payload.set("results", results);
		payload.put("eligible", true);
		ObjectNode signed = payload.deepCopy();
		signed.put("evaluationDigest", sha256(canonical(payload).getBytes(StandardCharsets.UTF_8)));
		return signed;
	}

	private byte[] sqlite(String name, SqliteWriter writer) throws Exception {
		Path file = Files.createTempFile(temp, name + "-", ".sqlite");
		try (var connection = DriverManager.getConnection("jdbc:sqlite:" + file)) {
			writer.write(connection);
		}
		return Files.readAllBytes(file);
	}

	private static void execute(Connection connection, String sql) throws Exception {
		try (var statement = connection.createStatement()) {
			for (String chunk : sql.split(";")) {
				String trimmed = chunk.trim();
				if (!trimmed.isEmpty()) statement.execute(trimmed);
			}
		}
	}

	private static void insert(Connection connection, String sql, Object... args) throws Exception {
		try (var statement = connection.prepareStatement(sql)) {
			for (int i = 0; i < args.length; i++) {
				statement.setObject(i + 1, args[i]);
			}
			statement.executeUpdate();
		}
	}

	private static String canonical(ObjectNode node) throws Exception {
		return RouteBundleSqliteSchemaReader.canonical(node);
	}

	private static String sha256(byte[] bytes) {
		try {
			return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
		} catch (Exception exception) {
			throw new IllegalStateException(exception);
		}
	}

	@FunctionalInterface
	private interface SqliteWriter {
		void write(Connection connection) throws Exception;
	}

	private record EdgeRow(
		String id,
		String fromNode,
		String toNode,
		int durationSeconds,
		int distanceMeters,
		String edgeType,
		String servicePattern,
		String sourceId
	) {
	}

	private record HubCase(
		String id,
		String hubStationId,
		String fromLineId,
		String toLineId,
		String sourceId,
		int durationSeconds,
		int distanceMeters,
		int expectedStandardSec,
		int expectedSlowSec,
		int expectedFastSec,
		int expectedStepFreeSec,
		boolean expectedLongAtStandard,
		boolean expectedLongAtSlow
	) {
		String originStationId() {
			return "origin-" + id;
		}

		String destinationStationId() {
			return "dest-" + id;
		}
	}
}
