package com.easysubway.journey.bundle;

import java.time.LocalDate;

/** Marker for a compiled route-bundle runtime view. */
public interface RouteBundleRuntimeView {

	/** Pre-warms service-day runtime caches (such as today and tomorrow) during bundle staging. */
	default void prewarmServiceDays(LocalDate... serviceDates) {
	}
}
