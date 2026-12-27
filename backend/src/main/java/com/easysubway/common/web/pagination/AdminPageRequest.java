package com.easysubway.common.web.pagination;

import com.easysubway.common.egov.EgovOperationalProperties;

public record AdminPageRequest(int page, int size) {

	public static final int DEFAULT_PAGE = 0;
	public static final int DEFAULT_SIZE = 20;
	public static final int MAX_SIZE = 50;
	// Hard safety ceiling when larger operational maxPageSize is configured via EgovPropertyService.
	private static final int HARD_MAX_SIZE = 500;

	public AdminPageRequest {
		size = Math.min(Math.max(size, 1), HARD_MAX_SIZE);
		page = Math.max(page, 0);
		page = Math.min(page, Integer.MAX_VALUE / size);
	}

	public static AdminPageRequest of(Integer page, Integer size) {
		return of(page, size, DEFAULT_SIZE, MAX_SIZE);
	}

	public static AdminPageRequest of(
		Integer page,
		Integer size,
		EgovOperationalProperties operationalProperties
	) {
		EgovOperationalProperties props = operationalProperties != null
			? operationalProperties
			: EgovOperationalProperties.defaults();
		return of(page, size, props.adminDefaultPageSize(), props.adminMaxPageSize());
	}

	public static AdminPageRequest of(Integer page, Integer size, int defaultSize, int maxSize) {
		int boundedMax = Math.min(Math.max(maxSize, 1), HARD_MAX_SIZE);
		int boundedDefault = Math.min(Math.max(defaultSize, 1), boundedMax);
		int resolvedSize = size == null ? boundedDefault : Math.min(Math.max(size, 1), boundedMax);
		return new AdminPageRequest(
			page == null ? DEFAULT_PAGE : page,
			resolvedSize
		);
	}

	public int offset() {
		return page * size;
	}

	public int limitForHasNext() {
		return size + 1;
	}
}
