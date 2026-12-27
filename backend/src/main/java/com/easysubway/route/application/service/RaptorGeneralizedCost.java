/*
 * Copyright (c) 2026 EasySubway. All rights reserved.
 *
 * OTP2-inspired McRAPTOR scalar generalized cost c1 with slack relaxation
 * incorporating official fare differences and live train crowding observations.
 */
package com.easysubway.route.application.service;

import com.easysubway.journey.application.JourneyCandidate;
import com.easysubway.journey.application.JourneyRequest;
import com.easysubway.route.application.port.out.RouteCongestionPort;
import com.easysubway.route.application.service.RaptorTimetableModels.Label;
import com.easysubway.route.application.service.RaptorTimetableModels.RideLeg;
import com.easysubway.route.application.service.RaptorTimetableModels.ScanInput;
import com.easysubway.route.application.service.RaptorTimetableModels.ScheduledTrip;
import java.util.Objects;
import java.util.OptionalInt;

/**
 * McRAPTOR 스칼라 일반화 비용({@code c1}) 및 slack 완화 정책.
 *
 * <p>기본 요청({@code farePreference=BALANCED && !avoidCrowded})에서는 활성화되지 않아 기존
 * RAPTOR 탐색 작업량 카운터와 결과를 100% 보존한다. {@code LOWEST_FARE} 또는 {@code avoidCrowded}가
 * 켜지면 목표 가지치기와 지배 판정에 시간 slack을 허용하고, 공식 운임({@link FareCatalog}) 및
 * 실측 열차 혼잡도({@link RouteCongestionPort})를 등가 초(equivalent seconds) 단위의 스칼라
 * {@code c1}에 합산해 더 저렴하거나 덜 혼잡한 준최적 대안이 지배 가지치기에서 살아남게 한다.</p>
 */
final class RaptorGeneralizedCost {

	// 임의(휴리스틱) 값: 환승 1회당 기본 일반화 비용(초).
	static final int TRANSFER_COST_SECONDS = 120;
	// 임의(휴리스틱) 값: LOWEST_FARE 모드에서 운임 100원당 등가 시간 가중치(120초 -> 1,000원 절약 시 최대 20분 우회 허용).
	static final int LOWEST_FARE_SECONDS_PER_100_WON = 120;
	// 임의(휴리스틱) 값: BALANCED 모드에서 avoidCrowded만 켠 경우 운임 차이는 100원당 10초로 약하게 반영.
	static final int BALANCED_FARE_SECONDS_PER_100_WON = 10;
	// 임의(휴리스틱) 값: 서울교통공사 혼잡도 보통 상한(80%) 초과분에만 선형 혼잡 가중치를 부여한다.
	static final int CROWDING_COMFORTABLE_PERCENT = 80;
	// 임의(휴리스틱) 값: 혼잡도 초과 100%p당 탑승 시간 대비 가산 배율(1.5배 -> 180% 혼잡 시 체감 시간 2.5배).
	static final int CROWDING_EXCESS_WEIGHT_NUMERATOR = 3;
	static final int CROWDING_EXCESS_WEIGHT_DENOMINATOR = 2;
	// 임의(휴리스틱) 값: 스캔 중 ITX-청춘 추가 운임 추정 가산(실제 최종 c1은 FareCatalog 공식 운임으로 산정).
	static final int ITX_SCAN_FARE_PENALTY_SECONDS = 2_400;
	// 임의(휴리스틱) 값: OTP2식 목표 가지치기 slack 완화 하한/상한(초) 및 비율(40%, 10~30분 허용).
	static final int SLACK_MIN_SECONDS = 600;
	static final int SLACK_MAX_SECONDS = 1_800;
	static final int SLACK_RATIO_PERCENT = 40;

	private RaptorGeneralizedCost() {}

	/**
	 * 현재 목표 최속 도착 시각 기준 허용 가능한 slack(초)을 계산한다.
	 * 기본 모드({@code !input.usesGeneralizedCost()})에서는 0을 반환해 기존 가지치기를 그대로 유지한다.
	 */
	static int targetPruningSlackSeconds(ScanInput input, int bestTargetArrivalSeconds, int startSeconds) {
		if (!input.usesGeneralizedCost()) {
			return 0;
		}
		return targetPruningSlackSeconds(bestTargetArrivalSeconds, startSeconds);
	}

	static int targetPruningSlackSeconds(int bestTargetArrivalSeconds, int startSeconds) {
		if (bestTargetArrivalSeconds == RouteTimetableRaptorPlanner.UNREACHED) {
			return 0;
		}
		int bestDuration = Math.max(0, bestTargetArrivalSeconds - startSeconds);
		int proportional = (int) Math.min(SLACK_MAX_SECONDS, ((long) bestDuration * SLACK_RATIO_PERCENT) / 100L);
		return Math.max(SLACK_MIN_SECONDS, proportional);
	}

	/**
	 * 단일 승차 구간의 스캔 단계 증분 일반화 비용(초)을 계산한다.
	 * 혼잡도 관측이 없거나 실패하면 0을 더해 Fail-Closed 중립을 유지한다.
	 */
	static int rideCostSeconds(
		ScanInput input,
		ScheduledTrip trip,
		int boardSeconds,
		int alightSeconds,
		RouteCongestionPort congestionPort
	) {
		int rideDuration = Math.max(0, alightSeconds - boardSeconds);
		return Math.addExact(rideDuration, incrementalPenaltySeconds(input, trip, boardSeconds, alightSeconds, congestionPort));
	}

	static int incrementalPenaltySeconds(
		ScanInput input,
		ScheduledTrip trip,
		int boardSeconds,
		int alightSeconds,
		RouteCongestionPort congestionPort
	) {
		int rideDuration = Math.max(0, alightSeconds - boardSeconds);
		int penalty = 0;
		if (input.farePreference() == JourneyRequest.FarePreference.LOWEST_FARE
			&& "ITX_CHEONGCHUN".equals(trip.trip().serviceClass())) {
			penalty = Math.addExact(penalty, ITX_SCAN_FARE_PENALTY_SECONDS);
		}
		if (input.avoidCrowded() && congestionPort != null) {
			String lineId = trip.route() != null ? trip.route().lineId() : trip.lineId(0);
			penalty = Math.addExact(penalty, crowdingPenaltySeconds(rideDuration, lineId, trip.trip().trainNo(), congestionPort));
		}
		return penalty;
	}

	static int crowdingPenaltySeconds(
		int rideDurationSeconds,
		String lineId,
		String trainNo,
		RouteCongestionPort congestionPort
	) {
		if (rideDurationSeconds <= 0 || congestionPort == null || lineId == null || trainNo == null) {
			return 0;
		}
		OptionalInt congestionOpt = congestionPort.averageCongestionPercent(lineId, trainNo);
		if (congestionOpt.isEmpty()) {
			return 0;
		}
		int pct = congestionOpt.getAsInt();
		int excess = pct - CROWDING_COMFORTABLE_PERCENT;
		if (excess <= 0) {
			return 0;
		}
		long penalty = ((long) rideDurationSeconds * excess * CROWDING_EXCESS_WEIGHT_NUMERATOR)
			/ (100L * CROWDING_EXCESS_WEIGHT_DENOMINATOR);
		return (int) Math.min(Integer.MAX_VALUE / 4, penalty);
	}

	/**
	 * 도착역 후보 라벨의 최종 스칼라 일반화 비용 {@code c1}(등가 초)을 계산한다.
	 */
	static int computeLabelCostC1(
		ScanInput input,
		RaptorCompiledTimetable timetable,
		Label label,
		FareCatalog fareCatalog,
		RouteCongestionPort congestionPort
	) {
		Objects.requireNonNull(input, "input");
		Objects.requireNonNull(label, "label");
		int travelSeconds = Math.max(0, label.virtualCostSeconds() - label.startSeconds());
		int transfers = Math.max(0, label.boardings() - 1);
		long c1 = travelSeconds + (long) transfers * TRANSFER_COST_SECONDS;

		if (fareCatalog != null && input.usesGeneralizedCost()) {
			RouteTimetableRaptorPlanner.JourneyItinerary itinerary =
				RaptorItineraryProjector.toJourneyItinerary(input, timetable, label);
			JourneyCandidate.Fare fare = JourneyCandidateMapper.calculateFare(itinerary, fareCatalog);
			if (fare.status() == JourneyCandidate.FareStatus.AVAILABLE && fare.adultCardWon() != null) {
				int weightPer100 = input.farePreference() == JourneyRequest.FarePreference.LOWEST_FARE
					? LOWEST_FARE_SECONDS_PER_100_WON
					: BALANCED_FARE_SECONDS_PER_100_WON;
				c1 += ((long) fare.adultCardWon() * weightPer100) / 100L;
			}
		} else if (input.farePreference() == JourneyRequest.FarePreference.LOWEST_FARE) {
			for (RideLeg leg : label.path()) {
				if ("ITX_CHEONGCHUN".equals(leg.trip().serviceClass())) {
					c1 += ITX_SCAN_FARE_PENALTY_SECONDS;
				}
			}
		}

		if (input.avoidCrowded() && congestionPort != null) {
			for (RideLeg leg : label.path()) {
				int rideDur = Math.max(0, leg.arrivalSeconds() - leg.departureSeconds());
				c1 += crowdingPenaltySeconds(rideDur, leg.lineId(), leg.trip().trainNo(), congestionPort);
			}
		}
		return (int) Math.min(Integer.MAX_VALUE, c1);
	}
}
