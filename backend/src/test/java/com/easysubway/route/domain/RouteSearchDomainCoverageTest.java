package com.easysubway.route.domain;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.easysubway.profile.domain.MobilityType;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("경로 검색 도메인 계약")
class RouteSearchDomainCoverageTest {

	private static final LocalDateTime CREATED_AT = LocalDateTime.of(2026, 7, 1, 9, 0);

	@Test
	@DisplayName("RouteSearchResult는 접근성·계단·프로필 근거와 구간별 ETA 원천을 계산한다")
	void routeSearchResultDerivesRecommendationEvidenceAndEtaSource() {
		var mutableSteps = new ArrayList<>(List.of(step("ride", "REALTIME", false, false, 5, 0, "line-4", "4호선", "STEP_FREE")));
		var mutableWarnings = new ArrayList<RouteWarning>();
		var mutableBlocked = new ArrayList<String>();
		var legacy = new RouteSearchResult(
			"route-1", "origin", "출발역", "destination", "도착역",
			MobilityType.WHEELCHAIR, RouteSearchStatus.FOUND, "line-4", "4호선", 37,
			mutableSteps, mutableWarnings, mutableBlocked, CREATED_AT
		);

		mutableSteps.clear();
		mutableWarnings.add(new RouteWarning(RouteWarningCode.LOW_DATA_CONFIDENCE));
		mutableBlocked.add("BLOCKED");
		assertThat(legacy.steps()).hasSize(1);
		assertThat(legacy.warnings()).isEmpty();
		assertThat(legacy.blockedReasons()).isEmpty();
		assertThat(legacy.objectiveTags()).isEmpty();
		assertThat(legacy.officialFare()).isNull();
		assertThat(legacy.burdenCost()).isEqualTo(37);
		assertThat(legacy.etaSource()).isEqualTo(EtaSource.REALTIME);
		assertThat(legacy.estimatedDurationSeconds()).isEqualTo(300);
		assertThat(legacy.evidenceSummary()).containsExactly(
			"ACCESSIBILITY_VERIFIED", "DURATION_ESTIMATED", "DISTANCE_UNKNOWN");

		var fare = new RouteSearchResult.OfficialFare(
			1_500, "KRW", "SUM_OF_OFFICIAL_RIDE_OD_FARES", List.of("source-1"), List.of("snapshot-1"));
		var full = new RouteSearchResult(
			"route-2", "origin", "출발역", "destination", "도착역",
			MobilityType.SENIOR, RouteSearchStatus.FOUND, "line-4", "4호선", 12,
			List.of(
				step("entry", "PLANNED", false, true, 2, 180, "line-4", "4호선", "STEP_FREE"),
				step("exit", "STATIC_BACKEND_ESTIMATE", false, true, 3, 120, "line-4", "4호선", "UNKNOWN")
			),
			List.of(new RouteWarning(RouteWarningCode.STAIR_ONLY_ACCESS)),
			List.of(),
			CREATED_AT,
			null,
			fare
		);
		assertThat(full.objectiveTags()).isEmpty();
		assertThat(full.officialFare()).isEqualTo(fare);
		assertThat(full.recommendationReasons()).hasSize(3);
		assertThat(full.evidenceSummary()).containsExactly(
			"ACCESSIBILITY_CHECK_REQUIRED", "DURATION_ESTIMATED", "DISTANCE_MEASURED");
		assertThat(full.walkingDistanceMeters()).isEqualTo(300);
		assertThat(full.transferCount()).isZero();
		assertThat(full.etaSource()).isEqualTo(EtaSource.STATIC_BACKEND_ESTIMATE);

		var withTags = new RouteSearchResult(
			"route-3", "origin", "출발역", "destination", "도착역",
			MobilityType.LUGGAGE, RouteSearchStatus.BLOCKED, "line-4", "4호선", 0,
			List.of(), List.of(), List.of("BLOCKED"), CREATED_AT, List.of("FASTEST"), null
		);
		assertThat(withTags.objectiveTags()).containsExactly("FASTEST");
		assertThat(withTags.recommendationReasons()).isEmpty();
		assertThat(withTags.evidenceSummary()).isEmpty();
		assertThat(withTags.etaSource()).isEqualTo(EtaSource.PLANNED);
		assertThat(withTags.estimatedDurationSeconds()).isZero();
		assertThat(withTags.walkingDistanceMeters()).isZero();
		assertThat(withTags.transferCount()).isZero();
	}

	@Test
	@DisplayName("RouteSearchResult는 프로필별 추천 사유와 모든 시간 원천 경계를 구분한다")
	void routeSearchResultCoversMobilityReasonsAndEtaBoundaries() {
		assertThat(reasonsFor(MobilityType.WHEELCHAIR)).containsExactly("휠체어 이동 조건을 반영해 계단 부담이 낮은 경로를 우선했습니다.");
		assertThat(reasonsFor(MobilityType.STROLLER)).containsExactly("유모차 이동 조건을 반영해 이동 부담이 낮은 경로를 우선했습니다.");
		assertThat(reasonsFor(MobilityType.SENIOR)).containsExactly("천천히 이동하기 쉬운 조건을 반영해 이동 부담이 낮은 경로를 우선했습니다.");
		assertThat(reasonsFor(MobilityType.PREGNANT)).containsExactly("짧게 걷는 동선을 우선했어요");
		assertThat(reasonsFor(MobilityType.TEMPORARY_INJURY)).containsExactly("계단 부담이 적은 조건을 반영해 이동 부담이 낮은 경로를 우선했습니다.");
		assertThat(reasonsFor(MobilityType.LUGGAGE)).containsExactly("큰 짐을 들고 이동하기 쉬운 조건을 반영해 이동 부담이 낮은 경로를 우선했습니다.");

		var stairAccessibility = result(
			MobilityType.WHEELCHAIR,
			RouteSearchStatus.FOUND,
			List.of(step("entry", "PLANNED", true, true, 1, 10, "line-4", "4호선", "STAIR_ONLY")),
			List.of(new RouteWarning(RouteWarningCode.STAIR_ONLY_ACCESS))
		);
		assertThat(stairAccessibility.recommendationReasons()).containsExactly(
			"계단 포함 구간을 미리 표시했어요",
			"휠체어 이동 조건을 반영해 계단 부담이 낮은 경로를 우선했습니다."
		);

		var limitedReasons = result(
			MobilityType.SENIOR,
			RouteSearchStatus.FOUND,
			List.of(step("entry", "PLANNED", false, true, 1, 10, "line-4", "4호선", "STEP_FREE")),
			List.of(new RouteWarning(RouteWarningCode.STAIR_ONLY_ACCESS))
		);
		assertThat(limitedReasons.recommendationReasons()).containsExactly(
			"선택된 경로에서 접근성 확인이 필요한 구간을 표시합니다.",
			"출구와 시설 상태는 현장 안내를 함께 확인해 주세요.",
			"계단 포함 구간을 미리 표시했어요"
		);

		assertThat(etaSourceOf(List.of())).isEqualTo(EtaSource.PLANNED);
		assertThat(etaSourceOf(List.of(step("ride", "PLANNED", false, false, 1, 0, "line-4", "4호선", "UNKNOWN"))))
			.isEqualTo(EtaSource.PLANNED);
		assertThat(etaSourceOf(List.of(step("ride", "ESTIMATED_CONSTANT", false, false, 1, 0, "line-4", "4호선", "UNKNOWN"))))
			.isEqualTo(EtaSource.STATIC_BACKEND_ESTIMATE);
		assertThat(etaSourceOf(List.of(step("ride", "REALTIME", false, false, 1, 0, "line-4", "4호선", "UNKNOWN"))))
			.isEqualTo(EtaSource.REALTIME);
		assertThat(etaSourceOf(List.of(
			step("ride", "REALTIME", false, false, 1, 0, "line-4", "4호선", "UNKNOWN"),
			step("ride", "PLANNED", false, false, 1, 0, "line-4", "4호선", "UNKNOWN")
		))).isEqualTo(EtaSource.MIXED);
		assertThat(etaSourceOf(List.of(step("ride", "FALLBACK", false, false, 1, 0, "line-4", "4호선", "UNKNOWN"))))
			.isEqualTo(EtaSource.PLANNED_WITHOUT_REALTIME);
		assertThat(etaSourceOf(List.of(step("ride", "PLANNED_WITHOUT_REALTIME", false, false, 1, 0, "line-4", "4호선", "UNKNOWN"))))
			.isEqualTo(EtaSource.PLANNED_WITHOUT_REALTIME);
	}

	@Test
	@DisplayName("RouteSearchResult는 도보 거리·환승 횟수 경계를 단계 유형별로 계산한다")
	void routeSearchResultCountsWalkingDistanceAndTransfers() {
		var walking = resultWithSteps(
			step("entry", "PLANNED", false, false, 1, 10, "line-4", "4호선", "STEP_FREE"),
			step("ride", "PLANNED", false, false, 1, 1000, "line-4", "4호선", "STEP_FREE"),
			step("exit", "PLANNED", false, false, 1, 20, "line-4", "4호선", "STEP_FREE"),
			step("transfer", "PLANNED", false, false, 1, 30, "line-4", "4호선", "STEP_FREE"),
			step("internal", "PLANNED", false, false, 1, 40, "line-4", "4호선", "STEP_FREE"),
			step("custom", "PLANNED", false, true, 1, -5, "line-4", "4호선", "STEP_FREE"),
			step("custom", "PLANNED", false, false, 1, 50, "line-4", "4호선", "STEP_FREE")
		);
		assertThat(walking.walkingDistanceMeters()).isEqualTo(100);
		assertThat(walking.transferCount()).isEqualTo(1);

		var lineChanges = resultWithSteps(
			step("ride", "PLANNED", false, false, 1, 0, "line-a", "A", "STEP_FREE"),
			step("ride", "PLANNED", false, false, 1, 0, "line-a", "A", "STEP_FREE"),
			step("ride", "PLANNED", false, false, 1, 0, "", "line-b", "STEP_FREE"),
			step("ride", "PLANNED", false, false, 1, 0, "", "", "STEP_FREE"),
			step("ride", "PLANNED", false, false, 1, 0, "line-c", "C", "STEP_FREE")
		);
		assertThat(lineChanges.transferCount()).isEqualTo(2);
		assertThat(lineChanges.walkingDistanceMeters()).isZero();

		var negativeMinutes = resultWithSteps(
			step("entry", "PLANNED", false, true, -3, 0, "line-a", "A", "STEP_FREE"),
			step("entry", "PLANNED", false, false, 2, 0, "line-a", "A", "UNKNOWN")
		);
		assertThat(negativeMinutes.estimatedDurationSeconds()).isEqualTo(120);
		assertThat(negativeMinutes.evidenceSummary()).containsExactly(
			"ACCESSIBILITY_CHECK_REQUIRED", "DURATION_UNKNOWN", "DISTANCE_UNKNOWN");
	}

	@Test
	@DisplayName("RouteSearchResult.OfficialFare는 요금·통화·정책 계약을 검증한다")
	void officialFareRejectsInvalidPayload() {
		assertThatThrownBy(() -> new RouteSearchResult.OfficialFare(
			0, "KRW", "SUM_OF_OFFICIAL_RIDE_OD_FARES", List.of(), List.of()))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> new RouteSearchResult.OfficialFare(
			1000, "USD", "SUM_OF_OFFICIAL_RIDE_OD_FARES", List.of(), List.of()))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> new RouteSearchResult.OfficialFare(
			1000, "KRW", "OTHER", List.of(), List.of()))
			.isInstanceOf(IllegalArgumentException.class);
	}

	@Test
	@DisplayName("RouteRefreshResult는 필수 필드와 기본 출처 라벨·사유 코드를 검증한다")
	void routeRefreshResultValidatesRequiredFieldsAndDefaults() {
		var route = resultWithSteps();
		var refreshedAt = CREATED_AT;
		var defaults = new RouteRefreshResult(
			"route-1", RouteRefreshStatus.UNCHANGED, route, refreshedAt,
			EtaSource.PLANNED, EtaConfidence.HIGH, null, null);
		assertThat(defaults.sourceLabel()).isEqualTo("계획 시간 기준");
		assertThat(defaults.reasonCodes()).isEmpty();
		assertThat(new RouteRefreshResult(
			"route-1", RouteRefreshStatus.UPDATED_ETA, route, refreshedAt,
			EtaSource.REALTIME, EtaConfidence.HIGH, "  ", null).sourceLabel())
			.isEqualTo("계획 시간 기준");

		var reasons = new ArrayList<>(List.of("FRESH"));
		var explicit = new RouteRefreshResult(
			"route-1", RouteRefreshStatus.REROUTE_REQUIRED, route, refreshedAt,
			EtaSource.MIXED, EtaConfidence.LOW, "실시간 기준", reasons);
		reasons.add("MUTATED");
		assertThat(explicit.sourceLabel()).isEqualTo("실시간 기준");
		assertThat(explicit.reasonCodes()).containsExactly("FRESH");
		assertThat(RouteRefreshStatus.values()).containsExactly(
			RouteRefreshStatus.UPDATED_ETA,
			RouteRefreshStatus.UNCHANGED,
			RouteRefreshStatus.PLANNED_WITHOUT_REALTIME,
			RouteRefreshStatus.REROUTE_REQUIRED
		);

		assertThatThrownBy(() -> new RouteRefreshResult(
			null, RouteRefreshStatus.UNCHANGED, route, refreshedAt,
			EtaSource.PLANNED, EtaConfidence.HIGH, null, null))
			.hasMessage("routeSearchId is required.");
		assertThatThrownBy(() -> new RouteRefreshResult(
			" ", RouteRefreshStatus.UNCHANGED, route, refreshedAt,
			EtaSource.PLANNED, EtaConfidence.HIGH, null, null))
			.hasMessage("routeSearchId is required.");
		assertThatThrownBy(() -> new RouteRefreshResult(
			"route-1", null, route, refreshedAt,
			EtaSource.PLANNED, EtaConfidence.HIGH, null, null))
			.hasMessage("status is required.");
		assertThatThrownBy(() -> new RouteRefreshResult(
			"route-1", RouteRefreshStatus.UNCHANGED, null, refreshedAt,
			EtaSource.PLANNED, EtaConfidence.HIGH, null, null))
			.hasMessage("routeSearch is required.");
		assertThatThrownBy(() -> new RouteRefreshResult(
			"route-1", RouteRefreshStatus.UNCHANGED, route, null,
			EtaSource.PLANNED, EtaConfidence.HIGH, null, null))
			.hasMessage("refreshedAt is required.");
		assertThatThrownBy(() -> new RouteRefreshResult(
			"route-1", RouteRefreshStatus.UNCHANGED, route, refreshedAt,
			null, EtaConfidence.HIGH, null, null))
			.hasMessage("etaSource is required.");
		assertThatThrownBy(() -> new RouteRefreshResult(
			"route-1", RouteRefreshStatus.UNCHANGED, route, refreshedAt,
			EtaSource.PLANNED, null, null, null))
			.hasMessage("etaConfidence is required.");
	}

	@Test
	@DisplayName("프로필 가중치·제약 모드·경로 예외는 이동 유형별 계약을 유지한다")
	void profileWeightConstraintModeAndExceptionsKeepContracts() {
		for (MobilityType mobilityType : MobilityType.values()) {
			var weight = RouteProfileWeight.from(mobilityType);
			assertThat(weight.profiledMinutes(360)).isPositive();
			assertThat(weight.entryGuidance()).isNotBlank();
			assertThat(weight.exitGuidance()).isNotBlank();
		}
		assertThat(RouteProfileWeight.from(MobilityType.WHEELCHAIR).blocksStairOnlyAccess()).isTrue();
		assertThat(RouteProfileWeight.from(MobilityType.SENIOR).blocksStairOnlyAccess()).isFalse();
		assertThat(RouteProfileWeight.from(MobilityType.WHEELCHAIR, ConstraintMode.STRICT_STEP_FREE)
			.blocksStairOnlyAccess()).isTrue();
		assertThat(RouteProfileWeight.from(MobilityType.WHEELCHAIR, ConstraintMode.ALLOW_WITH_WARNINGS)
			.blocksStairOnlyAccess()).isFalse();
		assertThat(RouteProfileWeight.from(MobilityType.SENIOR, ConstraintMode.PREFER_STEP_FREE)
			.blocksStairOnlyAccess()).isFalse();

		assertThat(ConstraintMode.defaultFor(MobilityType.WHEELCHAIR)).isEqualTo(ConstraintMode.STRICT_STEP_FREE);
		assertThat(ConstraintMode.defaultFor(MobilityType.SENIOR)).isEqualTo(ConstraintMode.PREFER_STEP_FREE);
		assertThat(ConstraintMode.values()).containsExactly(
			ConstraintMode.STRICT_STEP_FREE,
			ConstraintMode.PREFER_STEP_FREE,
			ConstraintMode.ALLOW_WITH_WARNINGS
		);
		assertThat(new InvalidRouteFeedbackException("피드백 오류").getMessage()).isEqualTo("피드백 오류");
		assertThat(new RouteNotFoundException().getMessage()).isEqualTo("연결 가능한 경로를 찾을 수 없습니다.");
	}

	@Test
	@DisplayName("RouteStep은 공백·null 메타데이터와 음수·양수 도보 초를 정규화한다")
	void routeStepNormalizesBlankDefaultsAndWalkSeconds() {
		var blankDefaults = new RouteStep(
			1, "transfer", "환승", "환승 이동", "line-1", "1호선", "origin", "destination",
			3, 120, false, " ", false, " ", " ", " ", null,
			null, null, null, null, -5, null, null, null, null, null, null
		);
		assertThat(blankDefaults.timeSource()).isEqualTo("UNKNOWN");
		assertThat(blankDefaults.distanceSource()).isEqualTo("UNKNOWN");
		assertThat(blankDefaults.confidenceLabel()).isEqualTo("확인 필요");
		assertThat(blankDefaults.reasonCodes()).isEmpty();
		assertThat(blankDefaults.walkSeconds()).isNull();

		var positiveWalk = new RouteStep(
			2, "transfer", "환승", "환승 이동", "line-1", "1호선", "origin", "destination",
			3, 120, false, "STEP_FREE", false, "TIMETABLE", "MEASURED", "높음", List.of("ELEVATOR"),
			null, null, null, null, 90, null, null, null, null, null, null
		);
		assertThat(positiveWalk.walkSeconds()).isEqualTo(90);
	}

	private static List<String> reasonsFor(MobilityType mobilityType) {
		return result(mobilityType, RouteSearchStatus.FOUND, List.of()).recommendationReasons();
	}

	private static EtaSource etaSourceOf(List<RouteStep> steps) {
		return resultWithSteps(steps.toArray(RouteStep[]::new)).etaSource();
	}

	private static RouteSearchResult result(
		MobilityType mobilityType,
		RouteSearchStatus status,
		List<RouteStep> steps
	) {
		return new RouteSearchResult(
			"route-1", "origin", "출발역", "destination", "도착역",
			mobilityType, status, "line-4", "4호선", 10,
			steps, List.of(), List.of(), CREATED_AT
		);
	}

	private static RouteSearchResult resultWithSteps(RouteStep... steps) {
		return result(MobilityType.SENIOR, RouteSearchStatus.FOUND, List.of(steps));
	}

	private static RouteSearchResult result(
		MobilityType mobilityType,
		RouteSearchStatus status,
		List<RouteStep> steps,
		List<RouteWarning> warnings
	) {
		return new RouteSearchResult(
			"route-1", "origin", "출발역", "destination", "도착역",
			mobilityType, status, "line-4", "4호선", 10,
			steps, warnings, List.of(), CREATED_AT
		);
	}

	private static RouteStep step(
		String stepType,
		String timeSource,
		boolean includesStairs,
		boolean requiresAccessibilityCheck,
		int estimatedMinutes,
		int distanceMeters,
		String lineId,
		String lineName,
		String stairAccessState
	) {
		return new RouteStep(
			1, stepType, "제목", "설명", lineId, lineName, "origin", "destination",
			estimatedMinutes, distanceMeters, includesStairs, stairAccessState,
			requiresAccessibilityCheck, timeSource, "SOURCE", "라벨"
		);
	}
}
