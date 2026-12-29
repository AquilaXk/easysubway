package com.easysubway.route.application.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.easysubway.journey.application.JourneyRequest.ConstraintMode;
import com.easysubway.journey.application.JourneyRequest.MobilityProfile;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort;
import java.util.List;
import org.junit.jupiter.api.Test;

class JourneyProfileOracleAccessInputsTest {
	@Test
	void ignoresEntryAndExitEvidenceBecauseJourneysStartAndEndAtPlatforms() {
		var data = new LoadRouteTimetablePort.RouteAccessData(
			List.of(node("outside", "station-a", null), node("platform", "station-a", "line-a")),
			List.of(edge("entry-a", "outside", "platform", 100, 30, false), edge("exit-a", "platform", "outside", 120, 40, false)),
			List.of(), List.of(evidence("e-a", "station-a", "line-a", "entry-a", "ENTRY"), evidence("x-a", "station-a", "line-a", "exit-a", "EXIT")));
		assertTrue(normalize(data, MobilityProfile.STANDARD, ConstraintMode.NONE).isEmpty());
	}

	@Test
	void retainsNormalAndStrictTransferAlternativesWithDistinctStrictEligibility() {
		var data = transferData();
		var accesses = normalize(data, MobilityProfile.STEP_FREE, ConstraintMode.REQUIRE_STEP_FREE);
		assertEquals(2, accesses.size());
		assertFalse(accesses.stream().filter(access -> access.id().contains("normal")).findFirst().orElseThrow().allowed());
		assertTrue(accesses.stream().filter(access -> access.id().contains("strict")).findFirst().orElseThrow().allowed());
	}

	@Test
	void missingPathwayWrongDirectionAndDuplicateJoinFailExplicitly() {
		var missing = new LoadRouteTimetablePort.RouteAccessData(List.of(), List.of(),
			List.of(new LoadRouteTimetablePort.TransferRule("rule", "a", "la", "b", "lb", "IN_STATION", 0, "missing", "missing", "VERIFIED")), List.of());
		assertThrows(JourneyProfileOracleAccessInputs.InputUnavailable.class,
			() -> normalize(missing, MobilityProfile.STANDARD, ConstraintMode.NONE));
		var wrongDirection = new LoadRouteTimetablePort.RouteAccessData(
			List.of(node("a", "station", "la"), node("b", "station", "lb")), List.of(edge("one-way", "b", "a", 1, 1, false)),
			List.of(new LoadRouteTimetablePort.TransferRule("rule", "station", "la", "station", "lb", "IN_STATION", 0, "one-way", "one-way", "VERIFIED")),
			List.of(evidence("transfer", "station", "lb", "one-way", "TRANSFER")));
		assertEquals("transfer direction", assertThrows(JourneyProfileOracleAccessInputs.InputUnavailable.class,
			() -> normalize(wrongDirection, MobilityProfile.STANDARD, ConstraintMode.NONE)).getMessage());
		var duplicate = new LoadRouteTimetablePort.RouteAccessData(List.of(node("a", "a", "la")),
			List.of(edge("duplicate", "a", "a", 1, 1, false), edge("duplicate", "a", "a", 1, 1, false)), List.of(), List.of());
		assertThrows(JourneyProfileOracleAccessInputs.InputUnavailable.class,
			() -> normalize(duplicate, MobilityProfile.STANDARD, ConstraintMode.NONE));
	}

	@Test
	void usesAdoptedTransferDurationArithmetic() {
		var transfer = normalize(transferData(), MobilityProfile.STEP_FREE, ConstraintMode.REQUIRE_STEP_FREE).stream()
			.filter(access -> access.id().contains("strict")).findFirst().orElseThrow();
		assertEquals(160, transfer.durationSeconds());
	}

	@Test
	void appliesTheMeasuredTimeFloorToTimeOnlyTransfers() {
		// #454·data#876: 거리 없이 실측 시간 300초. 3,600 m/h는 1.2 m/s보다 느려 300×4,320/3,600=360초.
		var timeOnly = new LoadRouteTimetablePort.RouteAccessData(List.of(node("a", "station", "la"), node("b", "station", "lb")),
			List.of(edge("measured", "a", "b", 300, 0, false)),
			List.of(new LoadRouteTimetablePort.TransferRule("rule", "station", "la", "station", "lb", "IN_STATION", 300, "measured", null, "VERIFIED")),
			List.of(evidence("measured-e", "station", "lb", "measured", "TRANSFER")));
		assertEquals(360, normalize(timeOnly, MobilityProfile.STANDARD, ConstraintMode.NONE).getFirst().durationSeconds());
		assertEquals(420, normalize(timeOnly, MobilityProfile.STEP_FREE, ConstraintMode.NONE).getFirst().durationSeconds());
		assertEquals(300, JourneyProfileOracleAccessInputs.normalize(timeOnly, MobilityProfile.STANDARD, ConstraintMode.NONE, 4_500, 20)
			.getFirst().durationSeconds());
		var unmeasured = new LoadRouteTimetablePort.RouteAccessData(timeOnly.pathwayNodes(),
			List.of(edge("measured", "a", "b", 0, 0, false)), timeOnly.transferRules(), timeOnly.routeEdgeEvidence());
		assertThrows(JourneyProfileOracleAccessInputs.InputUnavailable.class,
			() -> normalize(unmeasured, MobilityProfile.STANDARD, ConstraintMode.NONE));
	}

	@Test
	void honorsMeasuredDurationPrimaryFloorEvenWhenHorizontalDistanceIsPresent() {
		// 서울역 1→공항(실측 956초, 309m): STANDARD 956초, FAST 956초, SLOW(3,500) 1,180초, STEP_FREE 1,016초.
		var seoul = measuredTransferData("seoul-1-arex", 956, 309, true);
		assertEquals(956, JourneyProfileOracleAccessInputs.normalize(seoul, MobilityProfile.STANDARD, ConstraintMode.NONE, 4_500, 20)
			.getFirst().durationSeconds());
		assertEquals(956, JourneyProfileOracleAccessInputs.normalize(seoul, MobilityProfile.STANDARD, ConstraintMode.NONE, 6_000, 20)
			.getFirst().durationSeconds());
		assertEquals(1_180, JourneyProfileOracleAccessInputs.normalize(seoul, MobilityProfile.SLOW, ConstraintMode.NONE, 3_500, 20)
			.getFirst().durationSeconds());
		assertEquals(1_016, JourneyProfileOracleAccessInputs.normalize(seoul, MobilityProfile.STEP_FREE, ConstraintMode.NONE, 4_500, 20)
			.getFirst().durationSeconds());

		// 고속터미널 7↔9(실측 533초, 314m): STANDARD 533초, SLOW 658초.
		var gotermi = measuredTransferData("gotermi-7-9", 533, 314, true);
		assertEquals(533, JourneyProfileOracleAccessInputs.normalize(gotermi, MobilityProfile.STANDARD, ConstraintMode.NONE, 4_500, 20)
			.getFirst().durationSeconds());
		assertEquals(658, JourneyProfileOracleAccessInputs.normalize(gotermi, MobilityProfile.SLOW, ConstraintMode.NONE, 3_500, 20)
			.getFirst().durationSeconds());

		// 강남 2→신분당(실측 305초, 214m): STANDARD 305초, SLOW 377초, STEP_FREE 365초.
		var gangnam = measuredTransferData("gangnam-2-sbd", 305, 214, true);
		assertEquals(305, JourneyProfileOracleAccessInputs.normalize(gangnam, MobilityProfile.STANDARD, ConstraintMode.NONE, 4_500, 20)
			.getFirst().durationSeconds());
		assertEquals(377, JourneyProfileOracleAccessInputs.normalize(gangnam, MobilityProfile.SLOW, ConstraintMode.NONE, 3_500, 20)
			.getFirst().durationSeconds());
		assertEquals(365, JourneyProfileOracleAccessInputs.normalize(gangnam, MobilityProfile.STEP_FREE, ConstraintMode.NONE, 4_500, 20)
			.getFirst().durationSeconds());

		// 교대 2↔3(실측 57초, 75m): 거리 기반(60초/78초)이 더 길면 거리 시간을, FAST에서는 실측 하한(57초)을 쓴다.
		var gyodae = measuredTransferData("gyodae-2-3", 57, 75, true);
		assertEquals(60, JourneyProfileOracleAccessInputs.normalize(gyodae, MobilityProfile.STANDARD, ConstraintMode.NONE, 4_500, 20)
			.getFirst().durationSeconds());
		assertEquals(78, JourneyProfileOracleAccessInputs.normalize(gyodae, MobilityProfile.SLOW, ConstraintMode.NONE, 3_500, 20)
			.getFirst().durationSeconds());
		assertEquals(57, JourneyProfileOracleAccessInputs.normalize(gyodae, MobilityProfile.STANDARD, ConstraintMode.NONE, 6_000, 20)
			.getFirst().durationSeconds());

		// 비실측 거리 원천(measuredDurationPrimary=false)은 기존 거리 ÷ 속도 규칙을 유지한다(309m @ 4,500m/h = 248초).
		var distanceOnly = measuredTransferData("seoul-arex-1", 258, 309, false);
		assertEquals(248, JourneyProfileOracleAccessInputs.normalize(distanceOnly, MobilityProfile.STANDARD, ConstraintMode.NONE, 4_500, 20)
			.getFirst().durationSeconds());
	}

	private static LoadRouteTimetablePort.RouteAccessData measuredTransferData(
		String edgeId, int durationSeconds, int distanceMeters, boolean measuredDurationPrimary
	) {
		return new LoadRouteTimetablePort.RouteAccessData(
			List.of(node("a", "station", "la"), node("b", "station", "lb")),
			List.of(edge(edgeId, "a", "b", durationSeconds, distanceMeters, false)
				.withMeasuredDurationPrimary(measuredDurationPrimary)),
			List.of(new LoadRouteTimetablePort.TransferRule("rule-" + edgeId, "station", "la", "station", "lb",
				"IN_STATION", durationSeconds, edgeId, null, "VERIFIED")),
			List.of(evidence("ev-" + edgeId, "station", "lb", edgeId, "TRANSFER")));
	}

	private static List<JourneyProfileExactOracle.Access> normalize(LoadRouteTimetablePort.RouteAccessData data, MobilityProfile profile, ConstraintMode mode) {
		return JourneyProfileOracleAccessInputs.normalize(data, profile, mode, 3600, 20);
	}
	private static LoadRouteTimetablePort.RouteAccessData transferData() {
		return new LoadRouteTimetablePort.RouteAccessData(List.of(node("a", "station", "la"), node("b", "station", "lb")),
			List.of(edge("normal", "a", "b", 1, 100, false), edge("strict", "a", "b", 1, 100, false)),
			List.of(new LoadRouteTimetablePort.TransferRule("rule", "station", "la", "station", "lb", "IN_STATION", 0, "normal", "strict", "VERIFIED")),
			List.of(evidence("normal-e", "station", "lb", "normal", "TRANSFER"), evidence("strict-e", "station", "lb", "strict", "TRANSFER")));
	}

	@Test
	void rejectsDuplicateEvidenceOrCapacity() {
		var item = evidence("entry-e", "s", "l", "entry", "ENTRY");
		var data = new LoadRouteTimetablePort.RouteAccessData(
			List.of(node("outside", "s", "l"), node("platform", "s", "l")),
			List.of(edge("entry", "outside", "platform", 1, 1, false)), List.of(), List.of(item));
		assertTrue(normalize(data, MobilityProfile.STANDARD, ConstraintMode.NONE).isEmpty());
		var duplicate = new LoadRouteTimetablePort.RouteAccessData(data.pathwayNodes(), data.pathwayEdges(), List.of(),
			List.of(item, evidence("another-id", "s", "l", "entry", "ENTRY")));
		assertThrows(JourneyProfileOracleAccessInputs.InputUnavailable.class,
			() -> normalize(duplicate, MobilityProfile.STANDARD, ConstraintMode.NONE));
		assertThrows(JourneyProfileOracleAccessInputs.InputUnavailable.class,
			() -> JourneyProfileOracleAccessInputs.normalize(transferData(), MobilityProfile.STANDARD, ConstraintMode.NONE, 3600, 1));
	}

	@Test
	void deduplicatesSharedStrictEdgeAndAppliesWaitToMobilityNotConstraint() {
		var source = transferData();
		var shared = new LoadRouteTimetablePort.RouteAccessData(source.pathwayNodes(), List.of(source.pathwayEdges().getFirst()),
			List.of(new LoadRouteTimetablePort.TransferRule("rule", "station", "la", "station", "lb", "IN_STATION", 0,
				"normal", "normal", "VERIFIED")), List.of(source.routeEdgeEvidence().getFirst()));
		var strict = normalize(shared, MobilityProfile.NO_STAIRS, ConstraintMode.REQUIRE_STEP_FREE);
		assertEquals(1, strict.size());
		assertTrue(strict.getFirst().allowed());
		assertEquals(100, strict.getFirst().durationSeconds());
		assertEquals(160, normalize(shared, MobilityProfile.STEP_FREE, ConstraintMode.NONE).getFirst().durationSeconds());
		var normalOnly = new LoadRouteTimetablePort.RouteAccessData(shared.pathwayNodes(), shared.pathwayEdges(),
			List.of(new LoadRouteTimetablePort.TransferRule("rule", "station", "la", "station", "lb", "IN_STATION", 0,
				"normal", null, "VERIFIED")), shared.routeEdgeEvidence());
		assertEquals(1, normalize(normalOnly, MobilityProfile.STANDARD, ConstraintMode.NONE).size());
		assertFalse(normalize(normalOnly, MobilityProfile.NO_STAIRS, ConstraintMode.REQUIRE_STEP_FREE).getFirst().allowed());
	}
	private static LoadRouteTimetablePort.PathwayNode node(String id, String station, String line) { return new LoadRouteTimetablePort.PathwayNode(id, station, line, "PLATFORM"); }
	private static LoadRouteTimetablePort.PathwayEdge edge(String id, String from, String to, int seconds, int distance, boolean bidirectional) {
		return new LoadRouteTimetablePort.PathwayEdge(id, from, to, seconds, distance, bidirectional, false, 90, "AVAILABLE", "OFFICIAL_SOURCE", "VERIFIED").withStairAccessState("STEP_FREE");
	}
	private static LoadRouteTimetablePort.RouteEdgeEvidence evidence(String id, String station, String line, String edge, String type) {
		return new LoadRouteTimetablePort.RouteEdgeEvidence(id, station, line, edge, type, "OFFICIAL_SOURCE", "VERIFIED", true, null);
	}
}
