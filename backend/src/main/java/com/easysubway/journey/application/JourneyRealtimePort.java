package com.easysubway.journey.application;

import java.time.Instant;
import java.util.Objects;
import com.easysubway.common.domain.Sha256Hex;

@FunctionalInterface
public interface JourneyRealtimePort {
	RealtimeObservation requireFresh(
		JourneyRequest request,
		ActiveJourneySnapshotPort.ActiveJourneySnapshot snapshot,
		Instant effectiveInstant
	);

	/** 시간대 프로필({@code DEPART_BETWEEN}/{@code ARRIVE_BY}/{@code LAST_CONNECTION})용 실시간 관측을 캡처한다. */
	default RealtimeObservation requireFreshProfile(
		JourneyRaptorQuery query,
		ActiveJourneySnapshotPort.ActiveJourneySnapshot snapshot,
		Instant referenceInstant
	) {
		throw new UnsupportedOperationException("profile realtime observation is not supported");
	}

	record RealtimeObservation(
		String identity,
		String routeBundleSha256,
		JourneyRaptorRealtimeView runtimeView,
		Instant validUntil,
		boolean fresh
	) {

		public RealtimeObservation {
			identity = requireText(identity, "identity");
			routeBundleSha256 = requireText(routeBundleSha256, "routeBundleSha256");
			if (!Sha256Hex.isLowercaseHex64(routeBundleSha256)) {
				throw new IllegalArgumentException("routeBundleSha256 must be lowercase SHA-256");
			}
			runtimeView = Objects.requireNonNull(runtimeView, "runtimeView");
			if (!identity.equals(runtimeView.identity())) {
				throw new IllegalArgumentException("realtime runtime view identity does not match observation");
			}
			if (!routeBundleSha256.equals(runtimeView.routeBundleSha256())) {
				throw new IllegalArgumentException("realtime runtime view routeBundleSha256 does not match observation");
			}
			validUntil = Objects.requireNonNull(validUntil, "validUntil");
		}

		private static String requireText(String value, String name) {
			Objects.requireNonNull(value, name);
			if (value.isBlank()) {
				throw new IllegalArgumentException(name + " must not be blank");
			}
			return value;
		}
	}
}
