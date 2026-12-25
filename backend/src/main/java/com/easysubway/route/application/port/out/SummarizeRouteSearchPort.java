package com.easysubway.route.application.port.out;

import com.easysubway.route.domain.EtaSource;
import com.easysubway.route.domain.RouteSearchDashboardSummary;
import com.easysubway.route.domain.RouteSearchStatus;
import com.easysubway.route.domain.RouteWarningCode;
import java.util.List;
import java.util.Optional;

public interface SummarizeRouteSearchPort {

	RouteSearchDashboardSummary summarizeRouteSearches();

	List<RouteSearchStationPair> loadRouteSearchStationPairsForDashboard();

	/** 차단(BLOCKED)된 경로 검색의 출발·도착역 쌍만 돌려준다(차단 상위 역 랭킹 집계용). */
	List<RouteSearchStationPair> loadBlockedRouteSearchStationPairsForDashboard();

	List<RouteSearchBlockedReasons> loadRouteSearchBlockedReasonsForDashboard();

	List<RouteSearchQualitySignals> loadRouteSearchQualitySignalsForDashboard();

	/** 최근 대시보드 창(최대 5,000건)의 출발·도착역과 품질 신호를 단일 패스로 조회한다(미지원 구현은 empty). */
	default Optional<List<RouteSearchDashboardWindowRow>> loadRouteSearchDashboardWindow() {
		return Optional.empty();
	}

	/** DB 측에서 차단 사유 빈도를 직접 집계할 수 있으면 집계 결과를 반환한다(미지원 방언은 empty). */
	default Optional<List<BlockedReasonCountRow>> loadBlockedReasonCountsForDashboard() {
		return Optional.empty();
	}

	/** DB 측에서 차단 상위 역 빈도를 직접 집계할 수 있으면 상위 limit건을 반환한다(미지원 방언은 empty). */
	default Optional<List<BlockedStationCountRow>> loadBlockedStationCountsForDashboard(int limit) {
		return Optional.empty();
	}

	record RouteSearchStationPair(String originStationId, String destinationStationId) {
	}

	record RouteSearchBlockedReasons(List<String> blockedReasons) {

		public RouteSearchBlockedReasons {
			blockedReasons = List.copyOf(blockedReasons);
		}
	}

	record RouteSearchQualitySignals(
		RouteSearchStatus status,
		EtaSource etaSource,
		List<RouteWarningCode> warningCodes
	) {

		public RouteSearchQualitySignals {
			warningCodes = List.copyOf(warningCodes);
		}
	}

	record RouteSearchDashboardWindowRow(
		String originStationId,
		String destinationStationId,
		RouteSearchStatus status,
		EtaSource etaSource,
		List<RouteWarningCode> warningCodes
	) {

		public RouteSearchDashboardWindowRow {
			warningCodes = List.copyOf(warningCodes);
		}
	}

	record BlockedReasonCountRow(String reason, long count) {
	}

	record BlockedStationCountRow(String stationId, long blockedCount) {
	}
}
