package com.easysubway.journey.application;

import java.time.Instant;
import java.util.Set;

public record SimpleFacilityAvailabilityView(
	boolean available,
	Instant observedAt,
	Set<String> blockedPathwayEdgeIds,
	Set<String> internalBlockedPathwayEdgeIds,
	Set<String> outOfServiceFacilityIds,
	Set<String> internalOutOfServiceFacilityIds
) implements FacilityAvailabilityView {
	public SimpleFacilityAvailabilityView(
		boolean available,
		Instant observedAt,
		Set<String> blockedPathwayEdgeIds
	) {
		this(available, observedAt, blockedPathwayEdgeIds, Set.of(), Set.of(), Set.of());
	}

	public SimpleFacilityAvailabilityView(
		boolean available,
		Instant observedAt,
		Set<String> blockedPathwayEdgeIds,
		Set<String> internalBlockedPathwayEdgeIds
	) {
		this(available, observedAt, blockedPathwayEdgeIds, internalBlockedPathwayEdgeIds, Set.of(), Set.of());
	}

	public SimpleFacilityAvailabilityView {
		blockedPathwayEdgeIds = blockedPathwayEdgeIds == null ? Set.of() : Set.copyOf(blockedPathwayEdgeIds);
		internalBlockedPathwayEdgeIds = internalBlockedPathwayEdgeIds == null
			? Set.of()
			: Set.copyOf(internalBlockedPathwayEdgeIds);
		outOfServiceFacilityIds = outOfServiceFacilityIds == null
			? Set.of()
			: Set.copyOf(outOfServiceFacilityIds);
		internalOutOfServiceFacilityIds = internalOutOfServiceFacilityIds == null
			? Set.of()
			: Set.copyOf(internalOutOfServiceFacilityIds);
	}
}
