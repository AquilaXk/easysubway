package com.easysubway.journey.application;

import java.time.Instant;
import java.util.Objects;

/** Serving freshness metadata attached to active snapshots and successful serving responses. */
public record DataFreshnessMetadata(
	State state,
	Instant freshUntil,
	Instant graceUntil,
	long staleAgeSeconds
) {

	public enum State {
		FRESH,
		SOFT_STALE
	}

	public DataFreshnessMetadata {
		state = Objects.requireNonNull(state, "state");
		freshUntil = Objects.requireNonNull(freshUntil, "freshUntil");
		graceUntil = Objects.requireNonNull(graceUntil, "graceUntil");
		if (graceUntil.isBefore(freshUntil)) {
			throw new IllegalArgumentException("graceUntil must not be before freshUntil");
		}
		if (state == State.SOFT_STALE && !graceUntil.isAfter(freshUntil)) {
			throw new IllegalArgumentException("SOFT_STALE requires graceUntil after freshUntil");
		}
		if (staleAgeSeconds < 0) {
			throw new IllegalArgumentException("staleAgeSeconds must not be negative");
		}
	}

	public static DataFreshnessMetadata fresh(Instant freshUntil) {
		return new DataFreshnessMetadata(State.FRESH, freshUntil, freshUntil, 0L);
	}

	public static DataFreshnessMetadata softStale(Instant freshUntil, Instant graceUntil, long staleAgeSeconds) {
		return new DataFreshnessMetadata(State.SOFT_STALE, freshUntil, graceUntil, staleAgeSeconds);
	}

	public boolean isFresh() {
		return state == State.FRESH;
	}

	public boolean isSoftStale() {
		return state == State.SOFT_STALE;
	}

	public Instant effectiveValidUntil() {
		return state == State.SOFT_STALE ? graceUntil : freshUntil;
	}
}
