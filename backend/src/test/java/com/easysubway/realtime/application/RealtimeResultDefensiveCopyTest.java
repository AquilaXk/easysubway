package com.easysubway.realtime.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.easysubway.realtime.domain.RealtimeArrival;
import com.easysubway.realtime.domain.RealtimeStatus;
import com.easysubway.realtime.domain.RealtimeTrainPosition;
import java.util.ArrayList;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("Realtime result immutable list boundary")
class RealtimeResultDefensiveCopyTest {

	@Test
	@DisplayName("arrival result snapshots constructor input and exposes an immutable list")
	void arrivalResultDefensivelyCopiesArrivals() {
		var input = new ArrayList<RealtimeArrival>();
		input.add(new RealtimeArrival(
			"seoul-4",
			"상록수",
			"사당",
			"상행",
			"T1001",
			120,
			"2분 후",
			"전역 출발",
			"2026-08-12T07:00:00Z"
		));
		var result = new RealtimeArrivalResult(
			RealtimeStatus.FRESH,
			null,
			null,
			"2026-08-12T07:00:00Z",
			"seoul-topis",
			input
		);

		input.clear();

		assertThat(result.arrivals()).hasSize(1);
		assertThatThrownBy(() -> result.arrivals().clear())
			.isInstanceOf(UnsupportedOperationException.class);
	}

	@Test
	@DisplayName("unavailable 결과는 내부 코드를 노출하지 않고 원인별 안내 문구를 반환한다")
	void unavailableMessagesDescribeCauseWithoutInternalCodes() {
		RealtimeArrivalResult timeout = RealtimeArrivalResult.unavailable("PROVIDER_TIMEOUT");
		RealtimeArrivalResult quota = RealtimeArrivalResult.unavailable("PROVIDER_QUOTA_EXCEEDED");
		RealtimeArrivalResult error = RealtimeArrivalResult.unavailable("PROVIDER_ERROR");
		RealtimeArrivalResult empty = RealtimeArrivalResult.unavailable("EMPTY_PROVIDER_RESULT");
		RealtimeArrivalResult nullCode = RealtimeArrivalResult.unavailable(null);
		RealtimeTrainPositionResult positionLimit = RealtimeTrainPositionResult.unavailable("PROVIDER_RATE_LIMITED");
		RealtimeTrainPositionResult positionNullCode = RealtimeTrainPositionResult.unavailable(null);

		assertThat(timeout.message()).contains("지연");
		assertThat(quota.message()).contains("제한");
		assertThat(error.message()).contains("불러오지 못했습니다");
		assertThat(nullCode.message()).contains("불러오지 못했습니다");
		assertThat(empty.message())
			.isEqualTo("지금 확인되는 실시간 도착 정보가 없습니다. 시간표를 확인해 주세요.");
		for (String message : new String[] {timeout.message(), quota.message(), error.message()}) {
			assertThat(message)
				.contains("역 정보와 경로 검색은 계속 제공")
				.doesNotContain("PROVIDER_")
				.doesNotContain("MAPPING_")
				.doesNotContain("_EXCEEDED");
		}
		assertThat(positionLimit.message())
			.contains("제한")
			.doesNotContain("PROVIDER_")
			.doesNotContain("_RATE_LIMITED");
		assertThat(positionNullCode.message())
			.contains("불러오지 못했습니다")
			.doesNotContain("PROVIDER_");
	}

	@Test
	@DisplayName("train-position result snapshots constructor input and exposes an immutable list")
	void trainPositionResultDefensivelyCopiesPositions() {
		var input = new ArrayList<RealtimeTrainPosition>();
		input.add(new RealtimeTrainPosition(
			"seoul-4",
			"상록수",
			"T1001",
			"운행 중",
			"상행",
			"사당",
			"2026-08-12T07:00:00Z"
		));
		var result = new RealtimeTrainPositionResult(
			RealtimeStatus.FRESH,
			null,
			null,
			"2026-08-12T07:00:00Z",
			"seoul-topis",
			"열차 위치는 GPS가 아니라 운행 정보 기준 위치입니다.",
			input
		);

		input.clear();

		assertThat(result.trainPositions()).hasSize(1);
		assertThatThrownBy(() -> result.trainPositions().clear())
			.isInstanceOf(UnsupportedOperationException.class);
	}
}
