package com.easysubway.common.web.pagination;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Collections;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("eGovFrame pagination view")
class EgovPaginationViewTest {

	@Test
	@DisplayName("0-based URL page를 1-based page link로 변환한다")
	void convertsZeroBasedPageToOneBasedLinks() {
		EgovPaginationView view = EgovPaginationView.from(0, 10, 42);

		assertThat(view.page()).isZero();
		assertThat(view.hasPrevious()).isFalse();
		assertThat(view.hasNext()).isTrue();
		assertThat(view.pageLinks())
			.extracting(EgovPaginationView.PageLink::page, EgovPaginationView.PageLink::label)
			.containsExactly(
				org.assertj.core.groups.Tuple.tuple(0, "1"),
				org.assertj.core.groups.Tuple.tuple(1, "2"),
				org.assertj.core.groups.Tuple.tuple(2, "3"),
				org.assertj.core.groups.Tuple.tuple(3, "4"),
				org.assertj.core.groups.Tuple.tuple(4, "5")
			);
		assertThat(view.pageLinks().getFirst().current()).isTrue();
	}

	@Test
	@DisplayName("중간 페이지는 eGovFrame page block과 이전 다음 링크를 계산한다")
	void calculatesMiddlePageBlock() {
		EgovPaginationView view = EgovPaginationView.from(6, 10, 120);

		assertThat(view.page()).isEqualTo(6);
		assertThat(view.previousPage()).isEqualTo(5);
		assertThat(view.nextPage()).isEqualTo(7);
		assertThat(view.pageLinks())
			.extracting(EgovPaginationView.PageLink::page)
			.containsExactly(5, 6, 7, 8, 9);
		assertThat(view.pageLinks().get(1).current()).isTrue();
	}

	@Test
	@DisplayName("마지막 페이지는 다음 링크를 만들지 않는다")
	void calculatesLastPage() {
		EgovPaginationView view = EgovPaginationView.from(4, 10, 42);

		assertThat(view.page()).isEqualTo(4);
		assertThat(view.hasPrevious()).isTrue();
		assertThat(view.hasNext()).isFalse();
		assertThat(view.nextPage()).isEqualTo(4);
		assertThat(view.pageLinks().getLast().current()).isTrue();
	}

	@Test
	@DisplayName("빈 결과는 번호 링크를 만들지 않는다")
	void hidesLinksForEmptyResult() {
		EgovPaginationView view = EgovPaginationView.from(0, 10, 0);

		assertThat(view.page()).isZero();
		assertThat(view.hasPages()).isFalse();
		assertThat(view.pageLinks()).isEmpty();
		assertThat(view.hasPrevious()).isFalse();
		assertThat(view.hasNext()).isFalse();
	}

	@Test
	@DisplayName("범위를 벗어난 page는 마지막 page로 보정한다")
	void clampsOutOfRangePage() {
		EgovPaginationView view = EgovPaginationView.from(99, 10, 42);

		assertThat(view.page()).isEqualTo(4);
		assertThat(view.hasNext()).isFalse();
		assertThat(view.pageLinks().getLast().page()).isEqualTo(4);
	}

	@Test
	@DisplayName("pagination link는 filter와 page size를 보존하고 빈 filter를 버린다")
	void buildsLinksWithFilters() {
		EgovPaginationView view = EgovPaginationView.from(1, 10, 42);

		EgovPaginationView.PaginationLinks links = view.links(
			"/admin/reports/page",
			Map.of("status", "SUBMITTED", "empty", "")
		);

		assertThat(links.previousHref()).isEqualTo("/admin/reports/page?status=SUBMITTED&page=0&size=10");
		assertThat(links.nextHref()).isEqualTo("/admin/reports/page?status=SUBMITTED&page=2&size=10");
		assertThat(links.pages().get(1).href()).isEqualTo("/admin/reports/page?status=SUBMITTED&page=1&size=10");
		assertThat(links.pages().get(1).current()).isTrue();
	}

	@Test
	@DisplayName("pagination link는 null filter를 버린다")
	void skipsNullFilters() {
		EgovPaginationView view = EgovPaginationView.from(0, 20, 21);

		EgovPaginationView.PaginationLinks links = view.links(
			"/admin/reports/page",
			Collections.singletonMap("status", null)
		);

		assertThat(links.nextHref()).isEqualTo("/admin/reports/page?page=1&size=20");
	}

	@Test
	@DisplayName("pagination link는 filter 값을 URL encode한다")
	void encodesFilterValues() {
		EgovPaginationView view = EgovPaginationView.from(0, 20, 21);

		EgovPaginationView.PaginationLinks links = view.links(
			"/admin/stations/page",
			Collections.singletonMap("query", "A&B 역")
		);

		assertThat(links.nextHref()).isEqualTo("/admin/stations/page?query=A%26B%20%EC%97%AD&page=1&size=20");
	}

	@Test
	@DisplayName("pagination link는 +, &, =, %, {}를 인코딩하면서 sort=status,asc 콤마를 보존한다")
	void encodesSpecialCharactersWhilePreservingSortComma() {
		EgovPaginationView view = EgovPaginationView.from(0, 20, 41);
		Map<String, Object> filters = new java.util.LinkedHashMap<>();
		filters.put("keyword", "a+b&c=d%20{x} 서울");
		filters.put("sort", "status,asc");

		EgovPaginationView.PaginationLinks links = view.links("/admin/reports/page", filters);

		assertThat(links.nextHref())
			.isEqualTo("/admin/reports/page?keyword=a%2Bb%26c%3Dd%2520%7Bx%7D%20%EC%84%9C%EC%9A%B8&sort=status,asc&page=1&size=20");

		Map<String, Object> mixedParams = new java.util.LinkedHashMap<>();
		mixedParams.put("status", null);
		mixedParams.put("station", "   ");
		mixedParams.put("keyword", "a+b&c=d {x}");
		mixedParams.put("sort", "status,asc");
		assertThat(EgovPaginationView.encodeQueryParams(mixedParams))
			.isEqualTo("keyword=a%2Bb%26c%3Dd%20%7Bx%7D&sort=status,asc");
	}

	@Test
	@DisplayName("slice 조회는 size보다 많이 가져온 경우 다음 링크를 만든다")
	void buildsSliceWithNextPage() {
		EgovPaginationView view = EgovPaginationView.fromSlice(0, 20, 21);

		assertThat(view.hasNext()).isTrue();
		assertThat(view.nextPage()).isEqualTo(1);
	}

	@Test
	@DisplayName("slice 조회는 범위 밖 빈 page도 요청 page를 유지한다")
	void keepsRequestedPageForEmptySlice() {
		EgovPaginationView view = EgovPaginationView.fromSlice(3, 20, 0);

		assertThat(view.page()).isEqualTo(3);
		assertThat(view.hasPrevious()).isTrue();
		assertThat(view.hasNext()).isFalse();
		assertThat(view.previousPage()).isEqualTo(2);
		assertThat(view.pageLinks().getLast().current()).isTrue();
	}

	@Test
	@DisplayName("전체 목록에서 현재 page 항목만 반환한다")
	void returnsCurrentPageItems() {
		EgovPaginationView view = EgovPaginationView.from(1, 2, 5);

		assertThat(view.pageItems(List.of("a", "b", "c", "d", "e")))
			.containsExactly("c", "d");
	}

	@Test
	@DisplayName("관리자 page request는 size 상한과 offset overflow를 막는다")
	void adminPageRequestCapsSizeAndOffset() {
		AdminPageRequest request = AdminPageRequest.of(Integer.MAX_VALUE, 999);

		assertThat(request.size()).isEqualTo(AdminPageRequest.MAX_SIZE);
		assertThat(request.offset()).isGreaterThanOrEqualTo(0);
	}

	@Test
	@DisplayName("EgovOperationalProperties 기반 페이지 요청과 페이지 블록 창(10)을 적용한다")
	void appliesOperationalPropertiesForPageRequestAndWindow() {
		var props = com.easysubway.common.egov.EgovOperationalProperties.defaults();
		AdminPageRequest request = AdminPageRequest.of(null, 80, props);
		assertThat(request.page()).isZero();
		assertThat(request.size()).isEqualTo(80);

		AdminPageRequest capped = AdminPageRequest.of(0, 999, props);
		assertThat(capped.size()).isEqualTo(100);

		EgovPaginationView view = EgovPaginationView.from(0, 10, 250, props);
		assertThat(view.pageLinks()).hasSize(10);
		assertThat(view.pageLinks().getLast().label()).isEqualTo("10");

		EgovPaginationView sliceView = EgovPaginationView.fromSlice(0, 20, 21, props);
		assertThat(sliceView.hasNext()).isTrue();
	}
}
