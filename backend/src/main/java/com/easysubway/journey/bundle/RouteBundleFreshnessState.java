package com.easysubway.journey.bundle;

/** Three-tier serving freshness state for an active server route bundle. */
public enum RouteBundleFreshnessState {
	FRESH,
	SOFT_STALE,
	HARD_EXPIRED
}
