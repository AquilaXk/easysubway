package com.easysubway.journey.application;

@FunctionalInterface
public interface FacilityAvailabilityPort {
	FacilityAvailabilityView currentView();

	default FacilityAvailabilityView currentView(JourneyRequest.ConstraintMode constraintMode) {
		return currentView();
	}

	static FacilityAvailabilityPort unavailable() {
		return () -> FacilityAvailabilityView.unavailable();
	}
}
