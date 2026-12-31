package com.easysubway.journey.bundle;

import com.easysubway.route.application.port.out.LoadRouteTimetablePort.CarDoorHint;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.GapGrade;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.HeightDiffGrade;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayEdge;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayNode;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PlatformGap;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PlatformGapKey;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteAccessData;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteEdgeEvidence;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransferRule;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

final class RouteBundleSqliteAccessibilityLoader {

	private static final Logger log = LoggerFactory.getLogger(RouteBundleSqliteAccessibilityLoader.class);
	private static final String OUT_OF_STATION_TRANSFER = "OUT_OF_STATION_TRANSFER";
	/** 공식 실측 환승 소요시간 원천(서울교통공사 15098252). 수평 거리가 함께 실려도 실측 시간을 하한으로 쓴다. */
	static final String MEASURED_TRANSFER_DURATION_SOURCE_ID = "seoul-metro-transfer-car-door-duration";
	private static final List<String> NETWORK_EDGES_COLUMNS = List.of(
		"id", "from_node_id", "to_node_id", "duration_seconds", "distance_meters", "edge_type",
		"service_pattern", "service_class", "includes_stairs", "stair_access_state",
		"accessibility_status", "reliability_score", "source_id", "source_snapshot_id",
		"provider_record_hash", "provenance_kind", "verification_status", "facility_id",
		"last_verified_at", "evidence_hash");
	private static final List<String> ACCESSIBILITY_EVIDENCE_COLUMNS = List.of(
		"evaluation_digest", "materialization_digest", "canonical_json");
	private static final Set<String> VALID_EVALUATION_STATES = Set.of("PASS", "BLOCKED", "NOT_APPLICABLE");
	private static final Set<String> VALID_PLATFORM_GAP_DIRECTIONS = Set.of("UP", "DOWN", "INNER", "OUTER");
	private static final List<String> FACILITIES_REQUIRED_COLUMNS = List.of("id", "station_id", "type", "name");
	private static final List<String> TRANSITION_REQUIREMENT_COLUMNS = List.of(
		"transition_key", "path_id", "direction_next_station_id", "group_kind", "facility_id");
	private static final Set<String> TRANSITION_REQUIREMENT_GROUP_KINDS = Set.of(
		"EXIT_ELEVATORS", "PLATFORM_DIRECTION_ELEVATORS");
	private static final List<String> STATION_EXITS_REQUIRED_COLUMNS = List.of("id", "station_id", "exit_number");
	private static final List<String> CAR_DOOR_HINTS_COLUMNS = List.of(
		"id", "station_id", "line_id", "direction", "target_facility_type", "car_number", "door_number",
		"source_id", "source_snapshot_id", "provider_record_hash", "provenance_kind", "verification_status",
		"last_verified_at", "evidence_hash");
	private static final List<String> PLATFORM_GAPS_COLUMNS = List.of(
		"id", "station_id", "line_id", "direction", "platform_position", "car_number", "door_number",
		"gap_grade", "height_diff_grade", "curved", "source_snapshot_id");
	// 노출 순서: 간격 WIDE→NORMAL→NARROW, 같으면 높이차 HIGH→NORMAL→LOW, 그다음 위치 오름차순
	private static final Comparator<PlatformGap> PLATFORM_GAP_ORDER = Comparator.comparing(PlatformGap::gapGrade)
		.thenComparing(PlatformGap::heightDiffGrade)
		.thenComparing(PlatformGap::platformPosition);
	private static final Comparator<TopologyEdge> TOPOLOGY_EDGE_BY_ID = Comparator.comparing(TopologyEdge::id);
	private static final Set<String> PROJECTED_EDGE_TYPES = Set.of(
		"ENTRY", "EXIT", "IN_STATION_TRANSFER", OUT_OF_STATION_TRANSFER);

	private RouteBundleSqliteAccessibilityLoader() {
	}

	static Map<String, TopologyEdge> loadTopology(Connection connection) throws SQLException {
		RouteBundleSqliteSchemaReader.requireColumns(connection, "network_edges", NETWORK_EDGES_COLUMNS);
		var edges = new LinkedHashMap<String, TopologyEdge>();
		try (var statement = connection.createStatement(); var rows = statement.executeQuery("""
			SELECT id, from_node_id, to_node_id, duration_seconds, distance_meters, edge_type,
			 service_pattern, service_class, includes_stairs, accessibility_status, reliability_score,
			 provenance_kind, verification_status, stair_access_state, facility_id, source_id
			FROM network_edges ORDER BY id COLLATE BINARY
			""")) {
			while (rows.next()) {
				var edge = new TopologyEdge(
					RouteBundleSqliteSchemaReader.requireText(rows.getString(1), "network edge id"),
					RouteBundleSqliteSchemaReader.requireText(rows.getString(2), "network edge from"),
					RouteBundleSqliteSchemaReader.requireText(rows.getString(3), "network edge to"),
					rows.getInt(4), rows.getInt(5),
					RouteBundleSqliteSchemaReader.requireText(rows.getString(6), "network edge type"),
					rows.getString(7),
					RouteBundleSqliteSchemaReader.requireText(rows.getString(8), "network edge service class"),
					rows.getBoolean(9),
					RouteBundleSqliteSchemaReader.requireText(rows.getString(10), "network edge accessibility status"),
					rows.getInt(11),
					RouteBundleSqliteSchemaReader.requireText(rows.getString(12), "network edge provenance"),
					RouteBundleSqliteSchemaReader.requireText(rows.getString(13), "network edge verification"),
					RouteBundleSqliteSchemaReader.requireText(rows.getString(14), "network edge stair access state"),
					normalizeOptionalFacilityId(rows.getString(15)),
					rows.getString(16));
				if (edge.durationSeconds() < 0 || edge.distanceMeters() < 0
					|| edge.reliabilityScore() < 0 || edge.reliabilityScore() > 100
					|| edges.put(edge.id(), edge) != null) {
					throw new IllegalArgumentException("topology network edge is invalid");
				}
			}
		}
		if (edges.isEmpty()) throw new IllegalArgumentException("topology network edges are empty");
		return Map.copyOf(edges);
	}

	static Map<String, Evaluation> validateAccessibility(
		Connection connection, Map<String, TopologyEdge> topology) throws SQLException {
		RouteBundleSqliteSchemaReader.requireColumns(
			connection, "route_accessibility_edge_evidence", ACCESSIBILITY_EVIDENCE_COLUMNS);
		try (var statement = connection.createStatement(); var rows = statement.executeQuery(
			"SELECT evaluation_digest, materialization_digest, canonical_json FROM route_accessibility_edge_evidence")) {
			if (!rows.next()) throw new IllegalArgumentException("accessibility evidence is missing");
			String evaluationDigest = RouteBundleSqliteSchemaReader.requireSha256(rows.getString(1), "evaluation digest");
			String materializationDigest = RouteBundleSqliteSchemaReader.requireSha256(rows.getString(2), "materialization digest");
			String rawJson = RouteBundleSqliteSchemaReader.requireText(rows.getString(3), "accessibility evidence JSON");
			if (rows.next()) throw new IllegalArgumentException("accessibility evidence must contain one row");
			MessageDigest digest = RouteBundleSqliteSchemaReader.newSha256Digest();
			try {
				JsonNode root = com.easysubway.common.json.SharedObjectMappers.readStandardTree(rawJson);
				String candidateId = root.path("candidate").path("candidateId").textValue();
				if (!rawJson.equals(RouteBundleSqliteSchemaReader.canonical(root)) || !root.isObject()
					|| !evaluationDigest.equals(root.path("evaluationDigest").textValue())
					|| candidateId == null || candidateId.isBlank()
					|| !root.path("eligible").isBoolean() || !root.path("eligible").booleanValue()) {
					throw new IllegalArgumentException("accessibility evidence identity is invalid");
				}
				String unsignedJson = RouteBundleSqliteSchemaReader.canonicalWithout(root, "evaluationDigest");
				if (!evaluationDigest.equals(RouteBundleSqliteSchemaReader.sha256(
					digest, unsignedJson.getBytes(StandardCharsets.UTF_8)))) {
					throw new IllegalArgumentException("accessibility evidence digest mismatch");
				}
				JsonNode results = root.path("results");
				if (!results.isArray() || results.size() != topology.size()
					|| root.path("denominator").path("edgeCount").intValue() != topology.size()) {
					throw new IllegalArgumentException("accessibility evidence does not cover topology");
				}
				var evaluations = new HashMap<String, Evaluation>();
				for (JsonNode result : results) {
					String edgeId = RouteBundleSqliteSchemaReader.requireText(result.path("edgeId").textValue(), "evaluated edge id");
					TopologyEdge edge = topology.get(edgeId);
					String state = RouteBundleSqliteSchemaReader.requireText(result.path("state").textValue(), "evaluated edge state");
					if (edge == null || evaluations.containsKey(edgeId)
						|| !edge.type().equals(result.path("edgeType").textValue())
						|| !VALID_EVALUATION_STATES.contains(state)
						|| !materializationDigest.equals(result.path("materializationDigest").textValue())
						|| !edge.rawSha256(digest).equals(result.path("rawEdgeSha256").textValue())) {
						throw new IllegalArgumentException("accessibility evidence result mismatch");
					}
					String resultDigest = result.path("evidenceSha256").textValue();
					if (!RouteBundleSqliteSchemaReader.requireSha256(resultDigest, "edge evidence digest")
						.equals(RouteBundleSqliteSchemaReader.sha256(
							digest, RouteBundleSqliteSchemaReader.canonicalWithout(result, "evidenceSha256")
								.getBytes(StandardCharsets.UTF_8)))) {
						throw new IllegalArgumentException("accessibility edge evidence digest mismatch");
					}
					evaluations.put(edgeId, new Evaluation(state, result.path("reason").textValue()));
				}
				if (!evaluations.keySet().equals(topology.keySet())) {
					throw new IllegalArgumentException("accessibility evidence does not cover topology");
				}
				return Map.copyOf(evaluations);
			} catch (IOException exception) {
				throw new IllegalArgumentException("accessibility evidence JSON is invalid", exception);
			}
		}
	}

	// #419: 관리자 확인 기록이 고를 서울교통공사 엘리베이터 시설 목록. accessibility 구성요소가 소유한 facilities 표(data 계약)에서
	// smrt-elev: 행만 읽는다. 표가 없거나 이름이 비면 번들 계약 위반이라 컴파일을 실패시킨다.
	// facilities 표 전체를 단일 패스로 읽어 일반 카탈로그와 smrt-elev: 부분 목록을 함께 만든다.
	static LoadedFacilities loadFacilities(Connection connection) throws SQLException {
		if (!RouteBundleSqliteSchemaReader.hasTable(connection, "facilities")) {
			throw new SQLException("no such table: facilities");
		}
		Set<String> columns = RouteBundleSqliteSchemaReader.requireRequiredColumns(
			connection, "facilities", FACILITIES_REQUIRED_COLUMNS);
		var bundleFacilities = new ArrayList<RouteBundleFacilityCatalog.BundleFacility>();
		var smrtElevatorFacilities = new ArrayList<RouteBundleFacilityCatalog.Facility>();
		try (var statement = connection.prepareStatement("SELECT * FROM facilities ORDER BY id COLLATE BINARY");
			var rows = statement.executeQuery()) {
			int idIdx = rows.findColumn("id");
			int stationIdIdx = rows.findColumn("station_id");
			int typeIdx = rows.findColumn("type");
			int nameIdx = rows.findColumn("name");
			int exitIdIdx = findOptionalColumn(rows, columns, "exit_id");
			int floorFromIdx = findOptionalColumn(rows, columns, "floor_from");
			int floorToIdx = findOptionalColumn(rows, columns, "floor_to");
			int descriptionIdx = findOptionalColumn(rows, columns, "description");
			int statusIdx = findOptionalColumn(rows, columns, "status");
			int operationalStatusIdx = findOptionalColumn(rows, columns, "operational_status");
			int provenanceKindIdx = findOptionalColumn(rows, columns, "provenance_kind");
			int verifiedAtIdx = findOptionalColumn(rows, columns, "verified_at");
			int confidenceIdx = findOptionalColumn(rows, columns, "confidence");
			while (rows.next()) {
				String id = RouteBundleSqliteSchemaReader.requireText(rows.getString(idIdx), "bundle facility id");
				String stationId = RouteBundleSqliteSchemaReader.requireText(rows.getString(stationIdIdx), "bundle facility station");
				String type = RouteBundleSqliteSchemaReader.requireText(rows.getString(typeIdx), "bundle facility type");
				String name = RouteBundleSqliteSchemaReader.requireText(rows.getString(nameIdx), "bundle facility name");
				var facility = new RouteBundleFacilityCatalog.BundleFacility(
					id,
					stationId,
					exitIdIdx > 0 ? rows.getString(exitIdIdx) : null,
					type,
					name,
					floorFromIdx > 0 ? rows.getString(floorFromIdx) : "",
					floorToIdx > 0 ? rows.getString(floorToIdx) : "",
					descriptionIdx > 0 ? rows.getString(descriptionIdx) : "",
					statusIdx > 0 ? rows.getString(statusIdx) : "UNKNOWN",
					operationalStatusIdx > 0 ? rows.getString(operationalStatusIdx) : "UNKNOWN",
					provenanceKindIdx > 0 ? rows.getString(provenanceKindIdx) : "UNKNOWN",
					verifiedAtIdx > 0 ? rows.getLong(verifiedAtIdx) : 0L,
					confidenceIdx > 0 ? rows.getInt(confidenceIdx) : 0
				);
				bundleFacilities.add(facility);
				if (id.startsWith(RouteBundleFacilityCatalog.SMRT_ELEVATOR_PREFIX)) {
					smrtElevatorFacilities.add(new RouteBundleFacilityCatalog.Facility(id, name));
				}
			}
		}
		return new LoadedFacilities(List.copyOf(bundleFacilities), List.copyOf(smrtElevatorFacilities));
	}

	// #827/#873: 무단차 요구 행은 승강장 노드(transition_key)마다 시설 묶음을 지정한다. 이 표가 있으면
	// 고장 시설 집합으로 전환 통과 여부를 판정해 해당 승강장 노드에 붙은 전환 간선을 차단한다.
	static RouteBundleTransitionFacilityRequirements loadTransitionFacilityRequirements(Connection connection)
		throws SQLException {
		int tableCount = RouteBundleSqliteSchemaReader.querySingleInt(connection,
			"SELECT count(*) FROM sqlite_master WHERE type='table' AND name='transition_facility_requirement'");
		if (tableCount == 0) {
			log.info("Accessibility bundle table transition_facility_requirement does not exist; loaded 0 requirements");
			return RouteBundleTransitionFacilityRequirements.empty();
		}
		RouteBundleSqliteSchemaReader.requireColumns(
			connection, "transition_facility_requirement", TRANSITION_REQUIREMENT_COLUMNS);
		var requirements = new ArrayList<RouteBundleTransitionFacilityRequirements.Requirement>();
		try (var statement = connection.createStatement();
			 var rows = statement.executeQuery("""
				SELECT transition_key, path_id, direction_next_station_id, group_kind, facility_id
				FROM transition_facility_requirement
				ORDER BY transition_key COLLATE BINARY, path_id COLLATE BINARY,
				         direction_next_station_id COLLATE BINARY, group_kind COLLATE BINARY, facility_id COLLATE BINARY
				""")) {
			while (rows.next()) {
				String groupKind = RouteBundleSqliteSchemaReader.requireText(
					rows.getString(4), "transition_facility_requirement group_kind");
				if (!TRANSITION_REQUIREMENT_GROUP_KINDS.contains(groupKind)) {
					throw new IllegalArgumentException(
						"invalid transition facility requirement group kind: " + groupKind);
				}
				requirements.add(new RouteBundleTransitionFacilityRequirements.Requirement(
					RouteBundleSqliteSchemaReader.requireText(rows.getString(1), "transition_facility_requirement transition_key"),
					RouteBundleSqliteSchemaReader.requireText(rows.getString(2), "transition_facility_requirement path_id"),
					RouteBundleSqliteSchemaReader.requireText(rows.getString(3), "transition_facility_requirement direction_next_station_id"),
					groupKind,
					RouteBundleSqliteSchemaReader.requireText(rows.getString(5), "transition_facility_requirement facility_id")
				));
			}
		}
		log.info("Loaded {} transition facility requirements from accessibility bundle", requirements.size());
		return RouteBundleTransitionFacilityRequirements.of(requirements);
	}

	static Map<String, Set<String>> indexTransitionEdgeIds(
		Map<String, TopologyEdge> topology, Set<String> transitionKeys) {
		if (transitionKeys == null || transitionKeys.isEmpty()) {
			return Map.of();
		}
		Map<String, Set<String>> grouped = new LinkedHashMap<>();
		for (TopologyEdge edge : topology.values().stream().sorted(TOPOLOGY_EDGE_BY_ID).toList()) {
			if (transitionKeys.contains(edge.fromNodeId())) {
				grouped.computeIfAbsent(edge.fromNodeId(), ignored -> new LinkedHashSet<>()).add(edge.id());
			}
			if (transitionKeys.contains(edge.toNodeId())) {
				grouped.computeIfAbsent(edge.toNodeId(), ignored -> new LinkedHashSet<>()).add(edge.id());
			}
		}
		if (grouped.isEmpty()) return Map.of();
		Map<String, Set<String>> immutable = new LinkedHashMap<>(grouped.size());
		grouped.forEach((key, edgeIds) -> immutable.put(key, Set.copyOf(edgeIds)));
		return Map.copyOf(immutable);
	}

	static List<RouteBundleFacilityCatalog.BundleStationExit> loadStationExits(Connection connection)
		throws SQLException {
		if (!RouteBundleSqliteSchemaReader.hasTable(connection, "station_exits")) {
			return List.of();
		}
		Set<String> columns = RouteBundleSqliteSchemaReader.requireRequiredColumns(
			connection, "station_exits", STATION_EXITS_REQUIRED_COLUMNS);
		var exits = new ArrayList<RouteBundleFacilityCatalog.BundleStationExit>();
		try (var statement = connection.prepareStatement("SELECT * FROM station_exits ORDER BY id COLLATE BINARY");
			var rows = statement.executeQuery()) {
			int idIdx = rows.findColumn("id");
			int stationIdIdx = rows.findColumn("station_id");
			int exitNumberIdx = rows.findColumn("exit_number");
			int descriptionIdx = findOptionalColumn(rows, columns, "description");
			int latitudeIdx = findOptionalColumn(rows, columns, "latitude");
			int longitudeIdx = findOptionalColumn(rows, columns, "longitude");
			int elevatorConnectionIdx = findOptionalColumn(rows, columns, "has_elevator_connection");
			int dataSourceTypeIdx = findOptionalColumn(rows, columns, "data_source_type");
			while (rows.next()) {
				exits.add(new RouteBundleFacilityCatalog.BundleStationExit(
					RouteBundleSqliteSchemaReader.requireText(rows.getString(idIdx), "bundle station_exit id"),
					RouteBundleSqliteSchemaReader.requireText(rows.getString(stationIdIdx), "bundle station_exit station"),
					RouteBundleSqliteSchemaReader.requireText(rows.getString(exitNumberIdx), "bundle station_exit number"),
					descriptionIdx > 0 ? rows.getString(descriptionIdx) : "",
					latitudeIdx > 0 ? RouteBundleSqliteSchemaReader.optionalFiniteDouble(rows, latitudeIdx, "latitude") : null,
					longitudeIdx > 0 ? RouteBundleSqliteSchemaReader.optionalFiniteDouble(rows, longitudeIdx, "longitude") : null,
					elevatorConnectionIdx > 0 && rows.getInt(elevatorConnectionIdx) != 0,
					dataSourceTypeIdx > 0 ? rows.getString(dataSourceTypeIdx) : "OFFICIAL_FILE"
				));
			}
		}
		return List.copyOf(exits);
	}

	private static int findOptionalColumn(java.sql.ResultSet rows, Set<String> available, String column)
		throws SQLException {
		return available.contains(column) ? rows.findColumn(column) : -1;
	}

	static List<CarDoorHint> loadCarDoorHints(Connection connection) throws SQLException {
		int tableCount = RouteBundleSqliteSchemaReader.querySingleInt(connection,
			"SELECT count(*) FROM sqlite_master WHERE type='table' AND name='station_car_door_hints'");
		if (tableCount == 0) {
			log.info("Accessibility bundle table station_car_door_hints does not exist; loaded 0 hints");
			return List.of();
		}
		RouteBundleSqliteSchemaReader.requireColumns(connection, "station_car_door_hints", CAR_DOOR_HINTS_COLUMNS);
		var hints = new ArrayList<CarDoorHint>();
		try (var statement = connection.createStatement();
			 var rows = statement.executeQuery("""
				SELECT station_id, line_id, direction, target_facility_type, car_number, door_number
				FROM station_car_door_hints
				ORDER BY station_id, line_id, direction, target_facility_type, car_number, door_number
				""")) {
			while (rows.next()) {
				hints.add(new CarDoorHint(
					RouteBundleSqliteSchemaReader.requireText(rows.getString(1), "station_car_door_hints station_id"),
					RouteBundleSqliteSchemaReader.requireText(rows.getString(2), "station_car_door_hints line_id"),
					carDoorHintDirection(rows.getString(3)),
					RouteBundleSqliteSchemaReader.requireText(rows.getString(4), "station_car_door_hints target_facility_type"),
					rows.getInt(5),
					rows.getInt(6)
				));
			}
		}
		log.info("Loaded {} car door hints from accessibility bundle", hints.size());
		return List.copyOf(hints);
	}

	// 데이터 계약은 공식 원천이 방향을 주지 않은 힌트를 빈 문자열로 싣는다(UP/DOWN/INNER/OUTER와 함께 허용되는 값).
	// 런타임에서는 방향 구분 없이 모든 트립에 적용하는 BOTH로 읽는다(RaptorTimetableCompiler.selectAlightingCarDoors).
	private static String carDoorHintDirection(String value) {
		if (value == null) {
			throw new IllegalArgumentException("station_car_door_hints direction must not be null");
		}
		return value.isBlank() ? "BOTH" : value;
	}

	static Map<PlatformGapKey, List<PlatformGap>> loadPlatformGaps(Connection connection)
		throws SQLException {
		int tableCount = RouteBundleSqliteSchemaReader.querySingleInt(connection,
			"SELECT count(*) FROM sqlite_master WHERE type='table' AND name='station_platform_gaps'");
		if (tableCount == 0) {
			log.info("Accessibility bundle table station_platform_gaps does not exist; loaded 0 platform gaps");
			return Map.of();
		}
		RouteBundleSqliteSchemaReader.requireColumns(connection, "station_platform_gaps", PLATFORM_GAPS_COLUMNS);
		var grouped = new LinkedHashMap<PlatformGapKey, List<PlatformGap>>();
		int count = 0;
		try (var statement = connection.createStatement();
			 var rows = statement.executeQuery("""
				SELECT station_id, line_id, direction, platform_position, car_number, door_number,
				       gap_grade, height_diff_grade, curved
				FROM station_platform_gaps
				""")) {
			while (rows.next()) {
				String direction = RouteBundleSqliteSchemaReader.requireText(rows.getString(3), "station_platform_gaps direction");
				if (!VALID_PLATFORM_GAP_DIRECTIONS.contains(direction)) {
					throw new IllegalArgumentException("invalid platform gap direction: " + direction);
				}
				int curved = rows.getInt(9);
				if (curved != 0 && curved != 1) {
					throw new IllegalArgumentException("invalid platform gap curved: " + curved);
				}
				var key = new PlatformGapKey(
					RouteBundleSqliteSchemaReader.requireText(rows.getString(1), "station_platform_gaps station_id"),
					RouteBundleSqliteSchemaReader.requireText(rows.getString(2), "station_platform_gaps line_id"),
					direction);
				grouped.computeIfAbsent(key, ignored -> new ArrayList<>()).add(new PlatformGap(
					RouteBundleSqliteSchemaReader.requireText(rows.getString(4), "station_platform_gaps platform_position"),
					rows.getObject(5) == null ? null : rows.getInt(5),
					rows.getObject(6) == null ? null : rows.getInt(6),
					GapGrade.fromCode(RouteBundleSqliteSchemaReader.requireText(rows.getString(7), "station_platform_gaps gap_grade")),
					HeightDiffGrade.fromCode(RouteBundleSqliteSchemaReader.requireText(rows.getString(8), "station_platform_gaps height_diff_grade")),
					curved == 1));
				count++;
			}
		}
		var sorted = new LinkedHashMap<PlatformGapKey, List<PlatformGap>>();
		grouped.forEach((key, gaps) -> sorted.put(key, gaps.stream().sorted(PLATFORM_GAP_ORDER).toList()));
		log.info("Loaded {} platform gaps from accessibility bundle", count);
		return sorted;
	}

	static RouteAccessData projectAccess(
		Map<String, TopologyEdge> topology, Map<String, Evaluation> evaluations,
		List<CarDoorHint> carDoorHints, Map<PlatformGapKey, List<PlatformGap>> platformGaps) {
		var nodes = new LinkedHashMap<String, PathwayNode>();
		var edges = new ArrayList<PathwayEdge>();
		var rules = new ArrayList<TransferRule>();
		var evidence = new ArrayList<RouteEdgeEvidence>();
		for (var edge : topology.values().stream().sorted(TOPOLOGY_EDGE_BY_ID).toList()) {
			if (!PROJECTED_EDGE_TYPES.contains(edge.type())) continue;
			var evaluation = evaluations.get(edge.id());
			boolean pass = "PASS".equals(evaluation.state());
			Endpoint from = endpoint(edge.fromNodeId());
			Endpoint to = endpoint(edge.toNodeId());
			requireEndpointShape(edge.type(), from, to);
			nodes.putIfAbsent(edge.fromNodeId(), new PathwayNode(edge.fromNodeId(), from.stationId(), from.lineId(), "ROUTE_ENDPOINT"));
			nodes.putIfAbsent(edge.toNodeId(), new PathwayNode(edge.toNodeId(), to.stationId(), to.lineId(), "ROUTE_ENDPOINT"));
			String accessibilityStatus = switch (evaluation.state()) {
				case "PASS" -> "AVAILABLE";
				case "NOT_APPLICABLE" -> "NOT_APPLICABLE";
				default -> "UNAVAILABLE";
			};
			String provenanceKind = edge.provenanceKind();
			String verificationStatus = edge.verificationStatus();
			boolean measuredDurationPrimary =
				MEASURED_TRANSFER_DURATION_SOURCE_ID.equals(edge.sourceId()) && edge.durationSeconds() > 0;
			edges.add(new PathwayEdge(
				edge.id(), edge.fromNodeId(), edge.toNodeId(), edge.durationSeconds(), edge.distanceMeters(), false,
				edge.includesStairs(), edge.reliabilityScore(), accessibilityStatus, provenanceKind,
				verificationStatus, edge.id(), edge.stairAccessState(), measuredDurationPrimary));
			String evidenceType;
			String stationId;
			String lineId;
			if ("ENTRY".equals(edge.type())) {
				evidenceType = "ENTRY";
				stationId = to.stationId();
				lineId = to.lineId();
			} else if ("EXIT".equals(edge.type())) {
				evidenceType = "EXIT";
				stationId = from.stationId();
				lineId = from.lineId();
			} else {
				evidenceType = "TRANSFER";
				stationId = to.stationId();
				lineId = to.lineId();
				// #469 F1(#480): 엄격 무단차 동선은 계단 없음이 확정(STEP_FREE)된 동선만이다. UNKNOWN은 계단 없음이 아니다.
				String strictEdge = (edge.includesStairs() || !"STEP_FREE".equals(edge.stairAccessState()) || !pass)
					? null : edge.id();
				String transferType = OUT_OF_STATION_TRANSFER.equals(edge.type()) ? "OUT_OF_STATION" : "IN_STATION";
				rules.add(new TransferRule(
					edge.id(), from.stationId(), from.lineId(), to.stationId(), to.lineId(), transferType,
					edge.durationSeconds(), edge.id(), strictEdge, verificationStatus));
			}
			evidence.add(new RouteEdgeEvidence(
				edge.id(), stationId, lineId, edge.id(), evidenceType, provenanceKind, verificationStatus, pass,
				pass ? null : evaluation.reason()));
		}
		return new RouteAccessData(List.copyOf(nodes.values()), edges, rules, evidence, carDoorHints, platformGaps);
	}

	static Map<String, Set<String>> indexFacilityEdgeIds(Map<String, TopologyEdge> topology) {
		Map<String, Set<String>> grouped = new LinkedHashMap<>();
		for (TopologyEdge edge : topology.values()) {
			if (edge.facilityId() == null) continue;
			grouped.computeIfAbsent(edge.facilityId(), ignored -> new LinkedHashSet<>()).add(edge.id());
		}
		if (grouped.isEmpty()) return Map.of();
		Map<String, Set<String>> immutable = new LinkedHashMap<>(grouped.size());
		grouped.forEach((facilityId, edgeIds) -> immutable.put(facilityId, Set.copyOf(edgeIds)));
		return Map.copyOf(immutable);
	}

	private static void requireEndpointShape(String type, Endpoint from, Endpoint to) {
		boolean valid = switch (type) {
			case "ENTRY" -> from.lineId() == null && to.lineId() != null && from.stationId().equals(to.stationId());
			case "EXIT" -> from.lineId() != null && to.lineId() == null && from.stationId().equals(to.stationId());
			case "IN_STATION_TRANSFER" -> from.lineId() != null && to.lineId() != null
				&& from.stationId().equals(to.stationId()) && !from.lineId().equals(to.lineId());
			case OUT_OF_STATION_TRANSFER -> from.lineId() != null && to.lineId() != null
				&& (!from.stationId().equals(to.stationId()) || !from.lineId().equals(to.lineId()));
			default -> false;
		};
		if (!valid) throw new IllegalArgumentException("projected topology endpoint is invalid");
	}

	private static Endpoint endpoint(String value) {
		String[] parts = value.split(":", -1);
		if (parts.length < 1 || Arrays.stream(parts).anyMatch(String::isBlank)) {
			throw new IllegalArgumentException("topology endpoint is invalid");
		}
		return new Endpoint(parts[0], parts.length >= 2 ? parts[1] : null);
	}

	private static String normalizeOptionalFacilityId(String value) {
		return value == null || value.isBlank() ? null : value;
	}

	private record Endpoint(String stationId, String lineId) {
	}

	record Evaluation(String state, String reason) {
	}

	record TopologyEdge(
		String id,
		String fromNodeId,
		String toNodeId,
		int durationSeconds,
		int distanceMeters,
		String type,
		String servicePattern,
		String serviceClass,
		boolean includesStairs,
		String accessibilityStatus,
		int reliabilityScore,
		String provenanceKind,
		String verificationStatus,
		String stairAccessState,
		String facilityId,
		String sourceId) {

		String rawSha256(MessageDigest digest) {
			ObjectNode raw = com.easysubway.common.json.SharedObjectMappers.createObjectNode();
			raw.put("edgeId", id);
			raw.put("edgeType", type);
			raw.put("fromNodeId", fromNodeId);
			raw.put("toNodeId", toNodeId);
			raw.put("durationSeconds", durationSeconds);
			raw.put("distanceMeters", distanceMeters);
			raw.put("servicePattern", servicePattern);
			raw.put("serviceClass", serviceClass);
			try {
				return RouteBundleSqliteSchemaReader.sha256(
					digest, RouteBundleSqliteSchemaReader.canonical(raw).getBytes(StandardCharsets.UTF_8));
			} catch (IOException exception) {
				throw new IllegalStateException("network edge canonicalization failed", exception);
			}
		}
	}

	record LoadedFacilities(
		List<RouteBundleFacilityCatalog.BundleFacility> bundleFacilities,
		List<RouteBundleFacilityCatalog.Facility> smrtElevatorFacilities) {
	}
}
