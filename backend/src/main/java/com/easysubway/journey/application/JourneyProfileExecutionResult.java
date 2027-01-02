package com.easysubway.journey.application;

import java.time.Instant;
import java.util.Objects;

public sealed interface JourneyProfileExecutionResult
	permits JourneyProfileExecutionResult.Success, JourneyProfileExecutionResult.Failure {

	record Success(
		Instant calculatedAt,
		Instant validUntil,
		SourceIdentity sourceIdentity,
		JourneyProfileResourcePolicy.Identity resourcePolicyIdentity,
		JourneyProfileRaptorPort.TemporalPlan temporalPlan,
		JourneyRaptorPruningInventoryV1.CountSnapshot countSnapshot,
		DataFreshnessMetadata dataFreshness
	) implements JourneyProfileExecutionResult {
		public Success {
			calculatedAt = Objects.requireNonNull(calculatedAt, "calculatedAt");
			validUntil = Objects.requireNonNull(validUntil, "validUntil");
			if (!validUntil.isAfter(calculatedAt)) {
				throw new IllegalArgumentException("validUntil must be after calculatedAt");
			}
			sourceIdentity = Objects.requireNonNull(sourceIdentity, "sourceIdentity");
			resourcePolicyIdentity = Objects.requireNonNull(resourcePolicyIdentity, "resourcePolicyIdentity");
			temporalPlan = Objects.requireNonNull(temporalPlan, "temporalPlan");
			countSnapshot = Objects.requireNonNull(countSnapshot, "countSnapshot");
			dataFreshness = dataFreshness == null ? DataFreshnessMetadata.fresh(validUntil) : dataFreshness;
		}

		public Success(
			Instant calculatedAt,
			Instant validUntil,
			SourceIdentity sourceIdentity,
			JourneyProfileResourcePolicy.Identity resourcePolicyIdentity,
			JourneyProfileRaptorPort.TemporalPlan temporalPlan,
			JourneyRaptorPruningInventoryV1.CountSnapshot countSnapshot
		) {
			this(calculatedAt, validUntil, sourceIdentity, resourcePolicyIdentity, temporalPlan, countSnapshot,
				DataFreshnessMetadata.fresh(validUntil));
		}
	}

	record Failure(
		Reason reason,
		JourneyRaptorPruningInventoryV1.CountSnapshot countSnapshot
	) implements JourneyProfileExecutionResult {
		public Failure {
			reason = Objects.requireNonNull(reason, "reason");
		}

		public Failure(Reason reason) {
			this(reason, null);
		}
	}

	enum Reason {
		CANCELLED,
		ACTIVE_SNAPSHOT_UNAVAILABLE,
		ACTIVE_SNAPSHOT_STALE,
		REALTIME_UNAVAILABLE,
		REALTIME_NOT_APPLICABLE,
		TEMPORAL_WINDOW_TOO_LARGE,
		TEMPORAL_QUERY_TOO_COMPLEX,
		RAPTOR_FRONTIER_CAPACITY_EXCEEDED,
		NO_SERVICE_IN_DEPARTURE_WINDOW,
		NO_ROUTE_ARRIVING_BY_DEADLINE,
		NO_LAST_CONNECTION,
		FACILITY_STATUS_UNAVAILABLE,
		RAPTOR_FAILED
	}

	record SourceIdentity(
		String routeBundleId,
		String routeBundleSha256,
		String timetableSnapshotId,
		String accessibilitySnapshotId,
		long generation,
		String realtimeSnapshotId
	) {
		public SourceIdentity(
			String routeBundleId,
			String routeBundleSha256,
			String timetableSnapshotId,
			String accessibilitySnapshotId,
			long generation
		) {
			this(routeBundleId, routeBundleSha256, timetableSnapshotId, accessibilitySnapshotId, generation, null);
		}

		public SourceIdentity {
			routeBundleId = requireText(routeBundleId, "routeBundleId");
			routeBundleSha256 = requireText(routeBundleSha256, "routeBundleSha256");
			timetableSnapshotId = requireText(timetableSnapshotId, "timetableSnapshotId");
			accessibilitySnapshotId = requireText(accessibilitySnapshotId, "accessibilitySnapshotId");
			if (generation < 1) throw new IllegalArgumentException("generation must be positive");
			if (realtimeSnapshotId != null && realtimeSnapshotId.isBlank()) {
				throw new IllegalArgumentException("realtimeSnapshotId must not be blank");
			}
		}

		private static String requireText(String value, String name) {
			Objects.requireNonNull(value, name);
			if (value.isBlank()) throw new IllegalArgumentException(name + " must not be blank");
			return value;
		}
	}
}
