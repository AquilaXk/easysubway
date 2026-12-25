package com.easysubway.route.application.port.in;

import com.easysubway.route.domain.BlockedStationRanking;
import com.easysubway.route.domain.RouteSearchDashboardSummary;
import java.util.List;

public interface RouteSearchDashboardUseCase {

	RouteSearchDashboardSummary summarizeRouteSearches();

	/** 상태·이동 프로필 집계만 필요한 화면(개요·일별 스냅샷)을 위해 최근 5,000건 상세 스캔 없이 카운트만 반환한다. */
	RouteSearchDashboardSummary summarizeRouteSearchCounts();

	/** 차단 검색에 가장 많이 얽힌 상위 {@code limit}개 역을 차단 횟수 내림차순으로 돌려준다. */
	List<BlockedStationRanking> topBlockedStations(int limit);
}
