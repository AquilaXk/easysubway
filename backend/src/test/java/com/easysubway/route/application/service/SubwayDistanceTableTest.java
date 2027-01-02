package com.easysubway.route.application.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("SubwayDistanceTable: direct adjacent edges, express multi-hop paths, and Fail-Closed guards")
class SubwayDistanceTableTest {

	private static final String LINE_9 = "line-f0e747248a31";
	private static final String LINE_2 = "seoul-2";

	@Test
	@DisplayName("직접 인접한 역 간 거리는 양방향으로 정확히 조회된다")
	void directAdjacentEdgesResolveBothDirections() {
		SubwayDistanceTable table = SubwayDistanceTable.builder()
			.add(LINE_9, "s1", "s2", 800)
			.add(LINE_9, "s2", "s3", 900)
			.build();

		assertThat(table.distanceMeters(LINE_9, "s1", "s2")).isEqualTo(800);
		assertThat(table.distanceMeters(LINE_9, "s2", "s1")).isEqualTo(800);
		assertThat(table.distanceMeters(LINE_9, List.of("s1", "s2", "s3"))).isEqualTo(1700);
	}

	@Test
	@DisplayName("급행 열차가 무정차 통과하는 구간은 같은 노선의 공식 인접 간선 최단 거리로 합산한다")
	void expressSkippedLocalStopsResolveAlongSameLineOfficialEdges() {
		SubwayDistanceTable table = line9SinnonhyeonToYeouido();

		// 신논현 -> (사평 통과) -> 고속터미널: 800 + 900 = 1700m
		assertThat(table.distanceMeters(LINE_9, "신논현", "고속터미널")).isEqualTo(1700);
		// 급행 정차 목록: 신논현 -> 고속터미널 -> 동작 -> 노량진 -> 여의도 = 총 10,100m
		assertThat(table.distanceMeters(LINE_9, List.of("신논현", "고속터미널", "동작", "노량진", "여의도")))
			.isEqualTo(10_100);
		// 역방향 급행도 동일 거리 산출
		assertThat(table.distanceMeters(LINE_9, List.of("여의도", "노량진", "동작", "고속터미널", "신논현")))
			.isEqualTo(10_100);
	}

	@Test
	@DisplayName("급행 경로 검증 시 무정차 통과 중간 역 중 하나라도 허용 조건을 만족하지 않으면 -1을 반환한다")
	void expressPathRejectsDisallowedIntermediateStationFailClosed() {
		SubwayDistanceTable table = line9SinnonhyeonToYeouido();
		Set<String> allowedExceptSapyeong = Set.of(
			"신논현", "고속터미널", "신반포", "구반포", "동작", "흑석", "노들", "노량진", "샛강", "여의도");

		// 사평이 운임 구역에서 빠져 있으면 신논현->고속터미널 급행 통과도 Fail-Closed(-1)
		assertThat(table.distanceMeters(
			LINE_9,
			List.of("신논현", "고속터미널", "동작", "노량진", "여의도"),
			allowedExceptSapyeong::contains))
			.isEqualTo(-1);

		Set<String> allAllowed = Set.of(
			"신논현", "사평", "고속터미널", "신반포", "구반포", "동작", "흑석", "노들", "노량진", "샛강", "여의도");
		assertThat(table.distanceMeters(
			LINE_9,
			List.of("신논현", "고속터미널", "동작", "노량진", "여의도"),
			allAllowed::contains))
			.isEqualTo(10_100);
	}

	@Test
	@DisplayName("중간 간선이 누락(0m)되었거나 다른 노선 간선만 있으면 임의 추정하지 않고 -1을 반환한다")
	void missingEdgeOrDifferentLineStaysFailClosed() {
		SubwayDistanceTable table = SubwayDistanceTable.builder()
			.add(LINE_9, "신논현", "사평", 800)
			// 사평 -> 고속터미널 0m (원천 누락)
			.add(LINE_9, "사평", "고속터미널", 0)
			.add(LINE_9, "고속터미널", "신반포", 1100)
			// 다른 노선(2호선)으로 연결되어 있어도 9호선 거리 탐색에는 쓰지 않는다.
			.add(LINE_2, "신논현", "고속터미널", 1700)
			.build();

		assertThat(table.distanceMeters(LINE_9, "신논현", "고속터미널")).isEqualTo(-1);
		assertThat(table.distanceMeters(LINE_9, List.of("신논현", "고속터미널", "신반포"))).isEqualTo(-1);
		assertThat(table.distanceMeters(LINE_9, "신논현", "신논현")).isEqualTo(-1);
		assertThat(table.distanceMeters(null, "신논현", "사평")).isEqualTo(-1);
	}

	@Test
	@DisplayName("순환 노선 그래프에서는 무한 루프 없이 최단 경로 거리를 계산하고 오버플로는 -1로 거부한다")
	void cyclicLineAndOverflowAreHandledSafely() {
		SubwayDistanceTable cycle = SubwayDistanceTable.builder()
			.add(LINE_2, "a", "b", 1000)
			.add(LINE_2, "b", "c", 1000)
			.add(LINE_2, "c", "d", 1000)
			.add(LINE_2, "d", "a", 5000)
			.build();

		assertThat(cycle.distanceMeters(LINE_2, "a", "c")).isEqualTo(2000);
		assertThat(cycle.distanceMeters(LINE_2, "a", "d")).isEqualTo(5000);

		SubwayDistanceTable overflow = SubwayDistanceTable.builder()
			.add(LINE_9, "x", "y", Integer.MAX_VALUE - 10)
			.add(LINE_9, "y", "z", 100)
			.build();
		assertThat(overflow.distanceMeters(LINE_9, "x", "z")).isEqualTo(-1);
	}

	@Test
	@DisplayName("같은 방향 간선에 상충하는 거리가 들어오면 예외로 거부한다")
	void conflictingEdgeDistanceThrows() {
		var builder = SubwayDistanceTable.builder().add(LINE_9, "s1", "s2", 800);
		assertThatThrownBy(() -> builder.add(LINE_9, "s1", "s2", 900))
			.isInstanceOf(IllegalArgumentException.class);
	}

	@Test
	@DisplayName("빈 테이블 크기·null/미등록 역·길이 2 미만 역 목록은 Fail-Closed(-1)로 거부한다")
	void rejectsNullEndpointsUnknownStationsAndShortListsAndReportsSize() {
		assertThat(SubwayDistanceTable.empty().size()).isZero();
		assertThat(SubwayDistanceTable.builder().build().size()).isZero();

		SubwayDistanceTable table = SubwayDistanceTable.builder()
			.add(LINE_9, "s1", "s2", 800)
			.add(LINE_9, "s2", "s3", 900)
			.build();

		assertThat(table.size()).isEqualTo(2);
		assertThat(table.distanceMeters("unknown-line", "s1", "s2")).isEqualTo(-1);
		assertThat(table.distanceMeters(LINE_9, null, "s2")).isEqualTo(-1);
		assertThat(table.distanceMeters(LINE_9, "s1", null)).isEqualTo(-1);
		assertThat(table.distanceMeters(LINE_9, "unknown-start", "s2")).isEqualTo(-1);
		assertThat(table.distanceMeters(LINE_9, "s1", "unknown-end")).isEqualTo(-1);
		assertThat(table.distanceMeters(null, List.of("s1", "s2"))).isEqualTo(-1);
		assertThat(table.distanceMeters(LINE_9, (List<String>) null)).isEqualTo(-1);
		assertThat(table.distanceMeters(LINE_9, List.of())).isEqualTo(-1);
		assertThat(table.distanceMeters(LINE_9, List.of("s1"))).isEqualTo(-1);
	}

	@Test
	@DisplayName("중복 동일 간선·자기 루프·더 긴 우회 경로와 다구간 합계 오버플로를 안전하게 처리한다")
	void handlesIdempotentEdgesSelfLoopNonImprovingPathAndMultiSegmentOverflow() {
		SubwayDistanceTable table = SubwayDistanceTable.builder()
			.add(LINE_9, "a", "b", 100)
			.add(LINE_9, "a", "b", 100)
			.add(LINE_9, "a", "a", 50)
			.add(LINE_9, "a", "c", 200)
			.add(LINE_9, "b", "c", 500)
			.add(LINE_9, "c", "d", 100)
			.build();

		// a -> c(200) -> d(100) = 300; a -> b(100) -> c(500) = 600은 기존 dist[c]=200보다 길어 완화되지 않는다.
		assertThat(table.distanceMeters(LINE_9, "a", "d")).isEqualTo(300);
		assertThat(table.distanceMeters(LINE_9, "a", "a")).isEqualTo(-1);
		assertThat(table.size()).isEqualTo(5);

		SubwayDistanceTable overflow = SubwayDistanceTable.builder()
			.add(LINE_9, "x", "y", Integer.MAX_VALUE - 10)
			.add(LINE_9, "y", "z", 100)
			.build();
		assertThat(overflow.distanceMeters(LINE_9, List.of("x", "y", "z"))).isEqualTo(-1);
	}

	private static SubwayDistanceTable line9SinnonhyeonToYeouido() {
		return SubwayDistanceTable.builder()
			.add(LINE_9, "신논현", "사평", 800)
			.add(LINE_9, "사평", "고속터미널", 900)
			.add(LINE_9, "고속터미널", "신반포", 1100)
			.add(LINE_9, "신반포", "구반포", 800)
			.add(LINE_9, "구반포", "동작", 700)
			.add(LINE_9, "동작", "흑석", 1000)
			.add(LINE_9, "흑석", "노들", 1400)
			.add(LINE_9, "노들", "노량진", 1100)
			.add(LINE_9, "노량진", "샛강", 1100)
			.add(LINE_9, "샛강", "여의도", 1200)
			.build();
	}
}
