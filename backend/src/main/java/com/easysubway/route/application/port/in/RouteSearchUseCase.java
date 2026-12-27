package com.easysubway.route.application.port.in;

import com.easysubway.route.domain.InternalRouteResult;
import com.easysubway.route.domain.RouteFeedback;
import com.easysubway.route.domain.RouteRefreshResult;
import com.easysubway.route.domain.RouteSearchResult;
import java.time.Instant;
import java.util.List;
import java.util.Objects;

public interface RouteSearchUseCase {

	RouteSearchResult searchRoute(SearchRouteCommand command);

	List<RouteSearchResult> searchRouteAlternatives(SearchRouteCommand command, int alternativeCount);

	default List<RouteSearchResult> planRouteAlternatives(SearchRouteCommand command, int alternativeCount) {
		return searchRouteAlternatives(command, alternativeCount);
	}

	default void validateRouteSearch(SearchRouteCommand command) {
	}

	default List<RouteSearchResult> applyRealtimeToTimetableCandidates(
		SearchRouteCommand command,
		List<RouteSearchResult> timetableResults
	) {
		return List.copyOf(timetableResults);
	}

	default TimetableRealtimeUpdates resolveTimetableRealtime(
		List<TimetableRealtimeQuery> queries
	) {
		return TimetableRealtimeUpdates.unavailable("REALTIME_OVERLAY_UNSUPPORTED");
	}

	default boolean supportsRealtimeOverlay() {
		return true;
	}

	InternalRouteResult searchInternalRoute(SearchInternalRouteCommand command);

	RouteSearchResult getRouteSearch(String routeSearchId);

	RouteRefreshResult refreshRoute(String routeSearchId);

	RouteFeedback submitRouteFeedback(SubmitRouteFeedbackCommand command);

	record TimetableRealtimeQuery(
		String stationId,
		String lineId,
		Instant readyAt,
		List<TimetableTripDeparture> departures
	) {
		public TimetableRealtimeQuery {
			requireText(stationId, "stationId");
			requireText(lineId, "lineId");
			Objects.requireNonNull(readyAt, "readyAt must not be null");
			departures = List.copyOf(Objects.requireNonNull(departures, "departures must not be null"));
		}
	}

	record TimetableTripDeparture(
		String tripId,
		String trainNo,
		String servicePattern,
		Instant scheduledArrivalAt,
		Instant scheduledDepartureAt
	) {
		public TimetableTripDeparture {
			requireText(tripId, "tripId");
			requireText(trainNo, "trainNo");
			Objects.requireNonNull(scheduledArrivalAt, "scheduledArrivalAt must not be null");
			Objects.requireNonNull(scheduledDepartureAt, "scheduledDepartureAt must not be null");
		}
	}

	record TimetableRealtimeUpdate(
		String tripId,
		int arrivalDeltaSeconds,
		int departureDeltaSeconds,
		boolean cancelled,
		String providerSnapshotId,
		Instant providerObservedAt,
		int observedStopSequence
	) {
		public TimetableRealtimeUpdate {
			requireText(tripId, "tripId");
			requireText(providerSnapshotId, "providerSnapshotId");
			Objects.requireNonNull(providerObservedAt, "providerObservedAt must not be null");
			if (observedStopSequence < 0) {
				throw new IllegalArgumentException("observedStopSequence must not be negative");
			}
		}

		public TimetableRealtimeUpdate(
			String tripId,
			int arrivalDeltaSeconds,
			int departureDeltaSeconds,
			boolean cancelled,
			String providerSnapshotId,
			Instant providerObservedAt
		) {
			this(tripId, arrivalDeltaSeconds, departureDeltaSeconds, cancelled, providerSnapshotId, providerObservedAt, 0);
		}
	}

	record TimetableRealtimeUpdates(
		String version,
		boolean available,
		List<TimetableRealtimeUpdate> updates,
		List<String> blockedPathwayEdgeIds,
		String fallbackCode
	) {
		public TimetableRealtimeUpdates {
			updates = List.copyOf(Objects.requireNonNull(updates, "updates must not be null"));
			blockedPathwayEdgeIds = blockedPathwayEdgeIds == null
				? List.of()
				: List.copyOf(blockedPathwayEdgeIds);
			if (available && ((version == null || version.isBlank()) || (updates.isEmpty() && blockedPathwayEdgeIds.isEmpty()))) {
				throw new IllegalArgumentException("available realtime updates require a version and sparse updates or blocked edges");
			}
			if (!available && (!updates.isEmpty() || !blockedPathwayEdgeIds.isEmpty())) {
				throw new IllegalArgumentException("unavailable realtime updates must be empty");
			}
			if (!available) {
				requireText(fallbackCode, "fallbackCode");
			}
		}

		public TimetableRealtimeUpdates(
			String version,
			boolean available,
			List<TimetableRealtimeUpdate> updates,
			String fallbackCode
		) {
			this(version, available, updates, List.of(), fallbackCode);
		}

		public static TimetableRealtimeUpdates unavailable(String fallbackCode) {
			return new TimetableRealtimeUpdates(null, false, List.of(), List.of(), fallbackCode);
		}
	}

	private static void requireText(String value, String fieldName) {
		if (value == null || value.isBlank()) {
			throw new IllegalArgumentException(fieldName + " must not be blank");
		}
	}
}
