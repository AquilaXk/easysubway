package com.easysubway.journey.bundle;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayEdge;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteAccessData;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("RouteBundleSqliteAccessibilityLoader 공식 실측 환승 소스 투영")
class RouteBundleSqliteAccessibilityLoaderMeasuredTransferTest {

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
			"seoul-metro-transfer-distance-duration"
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
}
