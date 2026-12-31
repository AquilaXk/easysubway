package com.easysubway.journey.bundle;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

class RouteBundleTransitionFacilityRequirementsTest {

	private static final String EXIT = "EXIT_ELEVATORS";
	private static final String DIRECTION = "PLATFORM_DIRECTION_ELEVATORS";

	@Test
	void evaluatesDirectionsPathsAndGroupsLikeTheDataContract() {
		var requirements = RouteBundleTransitionFacilityRequirements.of(List.of(
			// direction up: path-1 needs exit E1 and direction U1; path-2 needs exit E2 and direction U1
			requirement("station-a:line-4", "path-1", "up", EXIT, "e1"),
			requirement("station-a:line-4", "path-1", "up", DIRECTION, "u1"),
			requirement("station-a:line-4", "path-2", "up", EXIT, "e2"),
			requirement("station-a:line-4", "path-2", "up", DIRECTION, "u1"),
			// direction down: one path needs exit E2 and direction D1 or D2
			requirement("station-a:line-4", "path-3", "down", EXIT, "e2"),
			requirement("station-a:line-4", "path-3", "down", DIRECTION, "d1"),
			requirement("station-a:line-4", "path-3", "down", DIRECTION, "d2")));

		assertThat(requirements.isEmpty()).isFalse();
		assertThat(requirements.transitionKeys()).containsExactly("station-a:line-4");
		assertThat(requirements.affectsAny(Set.of("e1"))).isTrue();
		assertThat(requirements.affectsAny(Set.of("unknown"))).isFalse();
		assertThat(requirements.affectsAny(Set.of())).isFalse();
		assertThat(requirements.affectsAny(null)).isFalse();

		// up 방향은 다른 경로가 남으면 통과하고, down의 묶음은 하나만 가동해도 통과한다.
		assertThat(requirements.isPassable("station-a:line-4", Set.of())).isTrue();
		assertThat(requirements.isPassable("station-a:line-4", Set.of("e1"))).isTrue();
		assertThat(requirements.isPassable("station-a:line-4", Set.of("e2"))).isFalse();
		assertThat(requirements.isPassable("station-a:line-4", Set.of("u1"))).isFalse();
		assertThat(requirements.isPassable("station-a:line-4", Set.of("e1", "e2"))).isFalse();
		assertThat(requirements.isPassable("station-a:line-4", Set.of("d1"))).isTrue();
		assertThat(requirements.isPassable("station-a:line-4", Set.of("d1", "d2"))).isFalse();
		assertThat(requirements.isPassable("station-a:line-4", Set.of("e1", "d1", "d2"))).isFalse();
		// 요구 행이 없는 전환은 통과다.
		assertThat(requirements.isPassable("station-b:line-4", Set.of("e1", "u1", "d1"))).isTrue();
		assertThat(requirements.isPassable("station-a:line-4", null)).isTrue();
	}

	@Test
	void emptyRequirementsPassEveryTransition() {
		var empty = RouteBundleTransitionFacilityRequirements.empty();
		assertThat(empty.isEmpty()).isTrue();
		assertThat(empty.transitionKeys()).isEmpty();
		assertThat(empty.affectsAny(Set.of("e1"))).isFalse();
		assertThat(empty.isPassable("station-a:line-4", Set.of("e1"))).isTrue();
		assertThat(RouteBundleTransitionFacilityRequirements.of(List.of()).isEmpty()).isTrue();
		assertThat(RouteBundleTransitionFacilityRequirements.of(null).isEmpty()).isTrue();
	}

	@Test
	void loadsRowsFromAccessibilityComponentAndRejectsInvalidGroupKind() throws Exception {
		try (Connection connection = DriverManager.getConnection("jdbc:sqlite::memory:")) {
			assertThat(RouteBundleSqliteAccessibilityLoader.loadTransitionFacilityRequirements(connection).isEmpty()).isTrue();

			createRequirementsTable(connection);
			insertRequirement(connection, "station-a:line-4", "path-1", "up", EXIT, "e1");
			var loaded = RouteBundleSqliteAccessibilityLoader.loadTransitionFacilityRequirements(connection);
			assertThat(loaded.transitionKeys()).containsExactly("station-a:line-4");
			assertThat(loaded.isPassable("station-a:line-4", Set.of("e1"))).isFalse();

			insertRequirement(connection, "station-a:line-4", "path-1", "up", "INVALID_GROUP", "e2");
			assertThatThrownBy(() -> RouteBundleSqliteAccessibilityLoader.loadTransitionFacilityRequirements(connection))
				.isInstanceOf(IllegalArgumentException.class)
				.hasMessageStartingWith("invalid transition facility requirement group kind");
		}
	}

	@Test
	void indexesTopologyEdgesIncidentToTransitionKeysDeterministically() {
		var topology = new java.util.LinkedHashMap<String, RouteBundleSqliteAccessibilityLoader.TopologyEdge>();
		topology.put("transfer-a", topologyEdge("transfer-a", "station-a:line-1", "station-a:line-2", "IN_STATION_TRANSFER"));
		topology.put("transfer-b", topologyEdge("transfer-b", "station-b:line-1", "station-b:line-2", "IN_STATION_TRANSFER"));
		topology.put("ride-a", topologyEdge("ride-a", "station-a:line-1", "station-b:line-1", "RIDE"));

		var indexed = RouteBundleSqliteAccessibilityLoader.indexTransitionEdgeIds(
			topology, Set.of("station-a:line-1", "station-a:line-2", "station-a:ghost"));

		assertThat(indexed).containsOnlyKeys("station-a:line-1", "station-a:line-2");
		assertThat(indexed.get("station-a:line-1")).containsExactlyInAnyOrder("transfer-a", "ride-a");
		assertThat(indexed.get("station-a:line-2")).containsExactly("transfer-a");
		assertThat(RouteBundleSqliteAccessibilityLoader.indexTransitionEdgeIds(topology, Set.of())).isEmpty();
		assertThat(RouteBundleSqliteAccessibilityLoader.indexTransitionEdgeIds(topology, null)).isEmpty();
		assertThat(RouteBundleSqliteAccessibilityLoader.indexTransitionEdgeIds(topology, Set.of("station-a:ghost"))).isEmpty();
	}

	private static RouteBundleTransitionFacilityRequirements.Requirement requirement(
		String transitionKey, String pathId, String direction, String groupKind, String facilityId) {
		return new RouteBundleTransitionFacilityRequirements.Requirement(
			transitionKey, pathId, direction, groupKind, facilityId);
	}

	private static RouteBundleSqliteAccessibilityLoader.TopologyEdge topologyEdge(
		String id, String from, String to, String type) {
		return new RouteBundleSqliteAccessibilityLoader.TopologyEdge(
			id, from, to, 60, 60, type, "", "SUBWAY", false, "AVAILABLE", 100,
			"OFFICIAL_SOURCE", "VERIFIED", "UNKNOWN", null, "source");
	}

	private static void createRequirementsTable(Connection connection) throws SQLException {
		try (var statement = connection.createStatement()) {
			statement.executeUpdate("""
				CREATE TABLE transition_facility_requirement (
				 transition_key TEXT NOT NULL, path_id TEXT NOT NULL,
				 direction_next_station_id TEXT NOT NULL, group_kind TEXT NOT NULL,
				 facility_id TEXT NOT NULL,
				 PRIMARY KEY (transition_key, path_id, group_kind, facility_id))
				""");
		}
	}

	private static void insertRequirement(
		Connection connection, String transitionKey, String pathId, String direction,
		String groupKind, String facilityId) throws SQLException {
		try (var statement = connection.prepareStatement(
			"INSERT INTO transition_facility_requirement VALUES(?,?,?,?,?)")) {
			statement.setString(1, transitionKey);
			statement.setString(2, pathId);
			statement.setString(3, direction);
			statement.setString(4, groupKind);
			statement.setString(5, facilityId);
			statement.executeUpdate();
		}
	}
}
