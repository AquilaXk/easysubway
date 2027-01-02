package com.easysubway.journey.bundle;

import java.time.Duration;
import java.time.Instant;
import java.util.Objects;

/**
 * Serving freshness policy separating general route/timetable packs from strict accessibility and
 * realtime elevator paths.
 */
public final class RouteBundleServingPolicy {

	public static final Duration DEFAULT_GENERAL_GRACE_WINDOW = Duration.ofHours(48);
	public static final Duration ACCESSIBILITY_STRICT_GRACE_WINDOW = Duration.ZERO;
	public static final Duration REALTIME_ELEVATOR_GRACE_WINDOW = Duration.ZERO;

	private static final RouteBundleServingPolicy DEFAULT_POLICY =
		new RouteBundleServingPolicy(DEFAULT_GENERAL_GRACE_WINDOW);
	private static final RouteBundleServingPolicy STRICT_FAIL_CLOSED =
		new RouteBundleServingPolicy(Duration.ZERO);

	private final Duration generalGraceWindow;

	public RouteBundleServingPolicy(Duration generalGraceWindow) {
		this.generalGraceWindow = requireNonNegative(generalGraceWindow, "generalGraceWindow");
	}

	public static RouteBundleServingPolicy defaultPolicy() {
		return DEFAULT_POLICY;
	}

	public static RouteBundleServingPolicy strictFailClosed() {
		return STRICT_FAIL_CLOSED;
	}

	public static RouteBundleServingPolicy ofGeneralGraceWindow(Duration generalGraceWindow) {
		return new RouteBundleServingPolicy(generalGraceWindow);
	}

	public Duration generalGraceWindow() {
		return generalGraceWindow;
	}

	public Duration graceWindowFor(RouteBundleServingTier tier) {
		Objects.requireNonNull(tier, "tier");
		return switch (tier) {
			case GENERAL_PACK -> generalGraceWindow;
			case ACCESSIBILITY_STRICT -> ACCESSIBILITY_STRICT_GRACE_WINDOW;
			case REALTIME_ELEVATOR -> REALTIME_ELEVATOR_GRACE_WINDOW;
		};
	}

	public FreshnessAssessment evaluate(
		RouteBundleIdentity identity,
		Instant evaluatedAt,
		RouteBundleServingTier tier
	) {
		Objects.requireNonNull(identity, "identity");
		Objects.requireNonNull(evaluatedAt, "evaluatedAt");
		Objects.requireNonNull(tier, "tier");
		if (evaluatedAt.isBefore(identity.activeFromInstant())) {
			throw new RouteBundleActivationException(RouteBundleActivationException.Reason.BUNDLE_FUTURE);
		}
		Instant freshUntil = identity.freshUntilInstant();
		Duration graceWindow = graceWindowFor(tier);
		Instant graceUntil = freshUntil.plus(graceWindow);
		if (evaluatedAt.isBefore(freshUntil)) {
			return new FreshnessAssessment(RouteBundleFreshnessState.FRESH, freshUntil, freshUntil, 0L);
		}
		long staleAgeSeconds = Math.max(0L, Duration.between(freshUntil, evaluatedAt).toSeconds());
		if (!graceWindow.isZero() && evaluatedAt.isBefore(graceUntil)) {
			return new FreshnessAssessment(RouteBundleFreshnessState.SOFT_STALE, freshUntil, graceUntil, staleAgeSeconds);
		}
		return new FreshnessAssessment(RouteBundleFreshnessState.HARD_EXPIRED, freshUntil, graceUntil, staleAgeSeconds);
	}

	private static Duration requireNonNegative(Duration value, String field) {
		Objects.requireNonNull(value, field);
		if (value.isNegative()) {
			throw new IllegalArgumentException(field + " must not be negative");
		}
		return value;
	}

	public record FreshnessAssessment(
		RouteBundleFreshnessState state,
		Instant freshUntil,
		Instant graceUntil,
		long staleAgeSeconds
	) {
		public FreshnessAssessment {
			state = Objects.requireNonNull(state, "state");
			freshUntil = Objects.requireNonNull(freshUntil, "freshUntil");
			graceUntil = Objects.requireNonNull(graceUntil, "graceUntil");
			if (graceUntil.isBefore(freshUntil)) {
				throw new IllegalArgumentException("graceUntil must not be before freshUntil");
			}
			if (staleAgeSeconds < 0) {
				throw new IllegalArgumentException("staleAgeSeconds must not be negative");
			}
		}
	}
}
