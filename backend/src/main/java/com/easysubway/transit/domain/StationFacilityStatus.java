package com.easysubway.transit.domain;

import java.util.Objects;

public record StationFacilityStatus(
	String facilityId,
	AccessibilityFacilityStatus status,
	StationFacilityStatusOrigin statusOrigin
) {

	public StationFacilityStatus {
		Objects.requireNonNull(facilityId, "facilityId must not be null");
		Objects.requireNonNull(status, "status must not be null");
		Objects.requireNonNull(statusOrigin, "statusOrigin must not be null");
	}
}
