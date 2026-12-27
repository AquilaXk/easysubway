package com.easysubway.journey.application;

import java.time.Instant;
import java.util.Objects;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.regex.Pattern;

public record JourneyRequest(
	String requestId,
	String originStationId,
	String destinationStationId,
	String viaStationId,
	Departure departure,
	TimePolicy timePolicy,
	WalkingPace walkingPace,
	MobilityProfile mobilityProfile,
	ConstraintMode constraintMode,
	int maxTransfers,
	int alternativeCount,
	BooleanSupplier cancellationSignal,
	Set<String> excludeLines,
	boolean excludeExpress,
	FarePreference farePreference,
	boolean avoidCrowded
) {
	public static final int MAX_EXCLUDE_LINES = 32;
	private static final Pattern ULID = Pattern.compile("^[0-7][0-9A-HJKMNP-TV-Z]{25}$");

	public JourneyRequest(
		String requestId,
		String originStationId,
		String destinationStationId,
		Departure departure,
		TimePolicy timePolicy,
		WalkingPace walkingPace,
		MobilityProfile mobilityProfile,
		ConstraintMode constraintMode,
		int maxTransfers,
		int alternativeCount,
		BooleanSupplier cancellationSignal
	) {
		this(requestId, originStationId, destinationStationId, null, departure, timePolicy, walkingPace,
			mobilityProfile, constraintMode, maxTransfers, alternativeCount, cancellationSignal,
			Set.of(), false, FarePreference.BALANCED, false);
	}

	public JourneyRequest(
		String requestId,
		String originStationId,
		String destinationStationId,
		String viaStationId,
		Departure departure,
		TimePolicy timePolicy,
		WalkingPace walkingPace,
		MobilityProfile mobilityProfile,
		ConstraintMode constraintMode,
		int maxTransfers,
		int alternativeCount,
		BooleanSupplier cancellationSignal
	) {
		this(requestId, originStationId, destinationStationId, viaStationId, departure, timePolicy, walkingPace,
			mobilityProfile, constraintMode, maxTransfers, alternativeCount, cancellationSignal,
			Set.of(), false, FarePreference.BALANCED, false);
	}

	public JourneyRequest {
		requestId = requireUlid(requestId);
		originStationId = requireText(originStationId, "originStationId");
		destinationStationId = requireText(destinationStationId, "destinationStationId");
		if (viaStationId != null) {
			if (viaStationId.isBlank()) throw new IllegalArgumentException("viaStationId must not be blank");
			if (originStationId.equals(viaStationId) || destinationStationId.equals(viaStationId)) {
				throw new IllegalArgumentException("viaStationId cannot be originStationId or destinationStationId");
			}
		}
		departure = Objects.requireNonNull(departure, "departure");
		timePolicy = Objects.requireNonNull(timePolicy, "timePolicy");
		walkingPace = Objects.requireNonNull(walkingPace, "walkingPace");
		mobilityProfile = Objects.requireNonNull(mobilityProfile, "mobilityProfile");
		constraintMode = Objects.requireNonNull(constraintMode, "constraintMode");
		if (maxTransfers < 0 || maxTransfers > 3) throw new IllegalArgumentException("maxTransfers must be between 0 and 3");
		if (alternativeCount < 1 || alternativeCount > 3) throw new IllegalArgumentException("alternativeCount must be between 1 and 3");
		if (mobilityProfile == MobilityProfile.NO_STAIRS && constraintMode == ConstraintMode.NONE) {
			throw new IllegalArgumentException("NO_STAIRS requires REQUIRE_STEP_FREE");
		}
		cancellationSignal = Objects.requireNonNull(cancellationSignal, "cancellationSignal");
		if (excludeLines == null || excludeLines.isEmpty()) {
			excludeLines = Set.of();
		} else {
			validateExcludeLines(excludeLines);
			excludeLines = Set.copyOf(excludeLines);
		}
		farePreference = farePreference == null ? FarePreference.BALANCED : farePreference;
	}

	private static void validateExcludeLines(Set<String> raw) {
		if (raw.size() > MAX_EXCLUDE_LINES) {
			throw new IllegalArgumentException("excludeLines must not exceed " + MAX_EXCLUDE_LINES);
		}
		for (String lineId : raw) {
			requireText(lineId, "excludeLines element");
		}
	}

	public boolean isCancelled() {
		return cancellationSignal.getAsBoolean();
	}

	public enum FarePreference {
		BALANCED,
		LOWEST_FARE
	}

	public sealed interface Departure permits Departure.Now, Departure.Scheduled {
		record Now() implements Departure {
		}

		record Scheduled(Instant requestedAt) implements Departure {
			public Scheduled {
				requestedAt = Objects.requireNonNull(requestedAt, "requestedAt");
			}
		}
	}

	public enum TimePolicy {
		TIMETABLE_REQUIRED,
		REALTIME_REQUIRED
	}

	public enum WalkingPace {
		SLOW(3_500),
		STANDARD(4_500),
		FAST(6_000);

		private final int speedMetersPerHour;

		WalkingPace(int speedMetersPerHour) {
			this.speedMetersPerHour = speedMetersPerHour;
		}

		public int speedMetersPerHour() {
			return speedMetersPerHour;
		}
	}

	public enum MobilityProfile {
		STANDARD,
		SLOW,
		NO_STAIRS,
		STEP_FREE
	}

	public enum ConstraintMode {
		NONE,
		REQUIRE_STEP_FREE
	}

	private static String requireUlid(String value) {
		value = requireText(value, "requestId");
		if (!ULID.matcher(value).matches()) throw new IllegalArgumentException("requestId must be a ULID");
		return value;
	}

	private static String requireText(String value, String name) {
		Objects.requireNonNull(value, name);
		if (value.isBlank()) {
			throw new IllegalArgumentException(name + " must not be blank");
		}
		return value;
	}
}
