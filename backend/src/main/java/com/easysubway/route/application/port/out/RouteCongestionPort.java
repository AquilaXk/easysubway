/*
 * Copyright (c) 2026 EasySubway. All rights reserved.
 *
 * Outbound port exposing live train crowding observations for McRAPTOR
 * generalized-cost routing without coupling route.application to realtime adapters.
 */
package com.easysubway.route.application.port.out;

import java.util.OptionalInt;

/**
 * 실시간 열차 혼잡도 조회 포트.
 *
 * <p>제공기관 장애·미지원 노선·만료 데이터는 예외를 던지거나 추정값을 만들지 않고
 * {@link OptionalInt#empty()}로 닫아(Fail-Closed) 중립 혼잡 비용(0)으로 처리한다.</p>
 */
@FunctionalInterface
public interface RouteCongestionPort {

	/**
	 * 지정한 노선·열차번호의 최신 실측 평균 혼잡도(백분율, 예: 30=여유, 100=정원, 150=혼잡)를 반환한다.
	 * 실측값이 없거나 만료·미지원 노선이면 {@link OptionalInt#empty()}를 반환한다.
	 */
	OptionalInt averageCongestionPercent(String lineId, String trainNo);

	static RouteCongestionPort unavailable() {
		return (lineId, trainNo) -> OptionalInt.empty();
	}
}
