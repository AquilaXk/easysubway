package com.easysubway.journey.adapter.in.web;

import com.easysubway.journey.application.DataFreshnessMetadata;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;

/** Applies explicit HTTP freshness metadata headers to successful general pack responses. */
final class DataFreshnessResponseHeaders {

	static final String DATA_FRESHNESS = "X-EasySubway-Data-Freshness";
	static final String DATA_FRESH_UNTIL = "X-EasySubway-Data-Fresh-Until";
	static final String DATA_GRACE_UNTIL = "X-EasySubway-Data-Grace-Until";
	static final String DATA_STALE_AGE_SECONDS = "X-EasySubway-Data-Stale-Age-Seconds";
	static final String STALE_WARNING = "110 - \"Response is Stale\"";

	private DataFreshnessResponseHeaders() {
	}

	static ResponseEntity.BodyBuilder apply(
		ResponseEntity.BodyBuilder builder,
		DataFreshnessMetadata freshness
	) {
		if (freshness == null) {
			return builder;
		}
		builder.header(DATA_FRESHNESS, freshness.state().name());
		builder.header(DATA_FRESH_UNTIL, freshness.freshUntil().toString());
		if (freshness.isSoftStale()) {
			builder.header(DATA_GRACE_UNTIL, freshness.graceUntil().toString());
			builder.header(DATA_STALE_AGE_SECONDS, Long.toString(freshness.staleAgeSeconds()));
			builder.header(HttpHeaders.WARNING, STALE_WARNING);
		}
		return builder;
	}
}
