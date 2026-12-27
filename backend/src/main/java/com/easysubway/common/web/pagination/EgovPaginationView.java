package com.easysubway.common.web.pagination;

import com.easysubway.common.egov.EgovOperationalProperties;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.egovframe.rte.ptl.mvc.tags.ui.pagination.PaginationInfo;
import org.springframework.web.util.UriUtils;

public record EgovPaginationView(
	int page,
	int size,
	int totalRecordCount,
	boolean hasPrevious,
	boolean hasNext,
	int previousPage,
	int nextPage,
	boolean hasPages,
	List<PageLink> pageLinks
) {

	private static final int PAGE_BLOCK_SIZE = 5;

	public EgovPaginationView {
		pageLinks = List.copyOf(pageLinks);
	}

	public static EgovPaginationView from(int requestedPage, int size, long totalRecordCount) {
		return from(requestedPage, size, totalRecordCount, PAGE_BLOCK_SIZE);
	}

	public static EgovPaginationView from(
		int requestedPage,
		int size,
		long totalRecordCount,
		EgovOperationalProperties operationalProperties
	) {
		int blockSize = operationalProperties != null
			? operationalProperties.adminPageNavigationWindow()
			: PAGE_BLOCK_SIZE;
		return from(requestedPage, size, totalRecordCount, blockSize);
	}

	public static EgovPaginationView from(int requestedPage, int size, long totalRecordCount, int pageBlockSize) {
		int safeSize = Math.max(size, 1);
		int safePageBlockSize = Math.max(pageBlockSize, 1);
		int safeTotalRecordCount = (int) Math.min(Math.max(totalRecordCount, 0), Integer.MAX_VALUE);
		int totalPageCount = safeTotalRecordCount == 0
			? 0
			: (int) Math.ceil((double) safeTotalRecordCount / safeSize);
		int normalizedPage = totalPageCount == 0
			? 0
			: Math.min(Math.max(requestedPage, 0), totalPageCount - 1);

		PaginationInfo paginationInfo = new PaginationInfo();
		paginationInfo.setCurrentPageNo(normalizedPage + 1);
		paginationInfo.setRecordCountPerPage(safeSize);
		paginationInfo.setPageSize(safePageBlockSize);
		paginationInfo.setTotalRecordCount(safeTotalRecordCount);

		List<PageLink> pageLinks = totalPageCount == 0
			? List.of()
			: java.util.stream.IntStream.rangeClosed(
					paginationInfo.getFirstPageNoOnPageList(),
					paginationInfo.getLastPageNoOnPageList()
				)
				.mapToObj(pageNo -> new PageLink(pageNo - 1, Integer.toString(pageNo), pageNo == normalizedPage + 1))
				.toList();

		return new EgovPaginationView(
			normalizedPage,
			safeSize,
			safeTotalRecordCount,
			normalizedPage > 0,
			totalPageCount > 0 && normalizedPage < totalPageCount - 1,
			Math.max(normalizedPage - 1, 0),
			totalPageCount == 0 ? 0 : Math.min(normalizedPage + 1, totalPageCount - 1),
			!pageLinks.isEmpty(),
			pageLinks
		);
	}

	public static EgovPaginationView fromSlice(int page, int size, int fetchedCount) {
		return fromSlice(page, size, fetchedCount, PAGE_BLOCK_SIZE);
	}

	public static EgovPaginationView fromSlice(
		int page,
		int size,
		int fetchedCount,
		EgovOperationalProperties operationalProperties
	) {
		int blockSize = operationalProperties != null
			? operationalProperties.adminPageNavigationWindow()
			: PAGE_BLOCK_SIZE;
		return fromSlice(page, size, fetchedCount, blockSize);
	}

	public static EgovPaginationView fromSlice(int page, int size, int fetchedCount, int pageBlockSize) {
		int safePage = Math.max(page, 0);
		int safeSize = Math.max(size, 1);
		int safeFetchedCount = Math.max(fetchedCount, 0);
		long minimumTotal = (long) safePage * safeSize + safeFetchedCount;
		if (safePage > 0 && safeFetchedCount == 0) {
			minimumTotal++;
		}
		return from(page, size, minimumTotal, pageBlockSize);
	}

	public <T> List<T> visibleItems(List<T> fetchedItems) {
		return fetchedItems.stream().limit(size).toList();
	}

	public <T> List<T> pageItems(List<T> allItems) {
		return allItems.stream()
			.skip((long) page * size)
			.limit(size)
			.toList();
	}

	public record PageLink(int page, String label, boolean current) {
	}

	public PaginationLinks links(String path, Map<String, ?> filters) {
		return new PaginationLinks(
			href(path, filters, previousPage),
			href(path, filters, nextPage),
			pageLinks.stream()
				.map(link -> new PageHref(link.page(), link.label(), link.current(), href(path, filters, link.page())))
				.toList()
		);
	}

	private String href(String path, Map<String, ?> filters, int targetPage) {
		Map<String, Object> query = new LinkedHashMap<>(filters);
		query.put("page", targetPage);
		query.put("size", size);
		return path + "?" + encodeQueryParams(query);
	}

	// UriUtils.encodeQueryParam은 '&', '=', '%', '{', '}'와 공백·비ASCII를 인코딩하며 콤마(',')를 보존한다.
	// Servlet application/x-www-form-urlencoded 쿼리 디코딩에서 '+'가 공백으로 변질되지 않도록 '%2B'로 추가 치환한다.
	// null·공백 값은 생략한다.
	public static String encodeQueryParams(Map<String, ?> params) {
		StringBuilder query = new StringBuilder();
		params.forEach((key, value) -> {
			if (value != null && !value.toString().isBlank()) {
				if (query.length() > 0) {
					query.append('&');
				}
				query.append(encodeQueryToken(key))
					.append('=')
					.append(encodeQueryToken(value.toString()));
			}
		});
		return query.toString();
	}

	private static String encodeQueryToken(String value) {
		return UriUtils.encodeQueryParam(value, StandardCharsets.UTF_8).replace("+", "%2B");
	}

	public record PaginationLinks(String previousHref, String nextHref, List<PageHref> pages) {
		public PaginationLinks {
			pages = List.copyOf(pages);
		}
	}

	public record PageHref(int page, String label, boolean current, String href) {
	}
}
