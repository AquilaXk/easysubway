package com.easysubway.route.application.service;

import com.easysubway.route.application.port.out.LoadRouteSearchPort;
import com.easysubway.route.application.port.out.RealtimeArrivalResolver;
import com.easysubway.route.application.port.out.SaveRouteFeedbackPort;
import com.easysubway.route.application.port.out.SaveRouteSearchPort;
import com.easysubway.transit.application.port.out.LoadTransitMasterPort;
import java.time.Clock;

final class RouteSearchTestFactory {

	private RouteSearchTestFactory() {
	}

	static RouteSearchService create(
		LoadRouteSearchPort loadRouteSearchPort,
		SaveRouteSearchPort saveRouteSearchPort,
		LoadTransitMasterPort loadTransitMasterPort
	) {
		return create(
			loadRouteSearchPort,
			saveRouteSearchPort,
			requireFeedbackPort(saveRouteSearchPort),
			loadTransitMasterPort,
			Clock.systemUTC(),
			null
		);
	}

	static RouteSearchService create(
		LoadRouteSearchPort loadRouteSearchPort,
		SaveRouteSearchPort saveRouteSearchPort,
		LoadTransitMasterPort loadTransitMasterPort,
		Clock clock
	) {
		return create(
			loadRouteSearchPort,
			saveRouteSearchPort,
			requireFeedbackPort(saveRouteSearchPort),
			loadTransitMasterPort,
			clock,
			null
		);
	}

	static RouteSearchService create(
		LoadRouteSearchPort loadRouteSearchPort,
		SaveRouteSearchPort saveRouteSearchPort,
		LoadTransitMasterPort loadTransitMasterPort,
		Clock clock,
		RealtimeArrivalResolver realtimeArrivalResolver
	) {
		return create(
			loadRouteSearchPort,
			saveRouteSearchPort,
			requireFeedbackPort(saveRouteSearchPort),
			loadTransitMasterPort,
			clock,
			realtimeArrivalResolver
		);
	}

	static RouteSearchService create(
		LoadRouteSearchPort loadRouteSearchPort,
		SaveRouteSearchPort saveRouteSearchPort,
		SaveRouteFeedbackPort saveRouteFeedbackPort,
		LoadTransitMasterPort loadTransitMasterPort,
		Clock clock
	) {
		return create(
			loadRouteSearchPort,
			saveRouteSearchPort,
			saveRouteFeedbackPort,
			loadTransitMasterPort,
			clock,
			null
		);
	}

	static RouteSearchService create(
		LoadRouteSearchPort loadRouteSearchPort,
		SaveRouteSearchPort saveRouteSearchPort,
		SaveRouteFeedbackPort saveRouteFeedbackPort,
		LoadTransitMasterPort loadTransitMasterPort,
		Clock clock,
		RealtimeArrivalResolver realtimeArrivalResolver
	) {
		return new RouteSearchService(
			loadRouteSearchPort,
			saveRouteSearchPort,
			saveRouteFeedbackPort,
			loadTransitMasterPort,
			clock,
			realtimeArrivalResolver
		);
	}

	private static SaveRouteFeedbackPort requireFeedbackPort(SaveRouteSearchPort saveRouteSearchPort) {
		if (saveRouteSearchPort instanceof SaveRouteFeedbackPort feedbackPort) {
			return feedbackPort;
		}
		throw new IllegalArgumentException("경로 피드백 저장 포트가 필요합니다.");
	}
}
