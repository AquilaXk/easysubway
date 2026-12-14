package com.easysubway.route.application.service;

import com.easysubway.journey.application.JourneyProfileResourcePolicy;
import com.easysubway.journey.application.JourneyRaptorPruningInventoryV1;
import com.easysubway.journey.application.JourneyRaptorQuery;
import com.easysubway.journey.application.ServiceDayResolver;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort;
import com.easysubway.route.application.service.RaptorProfileForwardScan.ProfileMultiLabelForwardScan;
import com.easysubway.route.application.service.RaptorProfileTripIndex.ProfileDatedTripOccurrences;
import com.easysubway.route.application.service.RaptorProfileTripIndex.ProfileDatedTripView;
import com.easysubway.route.application.service.RaptorProfileTripIndex.ProfileDepartureEvent;
import com.easysubway.route.application.service.RaptorProfileTripIndex.ProfileLimitTracker;
import com.easysubway.route.application.service.RaptorProfileTripIndex.ProfileServiceDateBlock;
import com.easysubway.route.application.service.RaptorTimetableModels.JourneyDepartureProfilePoint;
import com.easysubway.route.application.service.RaptorTimetableModels.ScanInput;
import com.easysubway.route.application.service.RaptorTimetableModels.ServiceDay;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyItinerary;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import java.util.function.Function;

final class RaptorDepartureProfilePlanner {

	private RaptorDepartureProfilePlanner() {
	}

	// accessOverlay는 진입·환승·출구 전환 선택에 적용하는 차단 집합이다(운행일과 무관).
	static List<JourneyDepartureProfilePoint> departureProfile(
		JourneyRaptorQuery query,
		RaptorCompiledTimetable timetable,
		Function<LocalDate, RaptorRealtimeOverlay> overlays,
		RaptorRealtimeOverlay accessOverlay,
		JourneyProfileResourcePolicy.ProfilePlanningLimits planningLimits,
		JourneyProfilePruningObservationAccumulator observations
	) {
		JourneyRaptorQuery requiredQuery = Objects.requireNonNull(query, "query must not be null");
		Objects.requireNonNull(timetable, "timetable must not be null");
		Objects.requireNonNull(overlays, "overlays must not be null");
		JourneyProfileResourcePolicy.ProfilePlanningLimits requiredLimits = Objects.requireNonNull(
			planningLimits, "planningLimits");
		if (!(requiredQuery.temporalQuery() instanceof JourneyRaptorQuery.DepartBetween range)) {
			throw new IllegalArgumentException("Journey departure profile requires DEPART_BETWEEN");
		}
		var earliest = ServiceDayResolver.resolve(range.earliestReadyAt());
		var latest = ServiceDayResolver.resolve(range.latestReadyAt());
		ProfileLimitTracker limits = new ProfileLimitTracker(requiredLimits, observations);
		ProfileDatedTripOccurrences datedTrips = profileDatedTripOccurrences(
			requiredQuery, timetable, overlays, range.earliestReadyAt(), range.latestReadyAt(), limits);
		List<JourneyDepartureProfilePoint> profile = new ArrayList<>();
		for (LocalDate serviceDate = latest.serviceDate();; serviceDate = serviceDate.minusDays(1)) {
			int earliestReadyAtSeconds = serviceDate.equals(earliest.serviceDate())
				? earliest.secondsFromServiceDayStart() : serviceDayCutoffSeconds(serviceDate);
			int latestReadyAtSeconds = serviceDate.equals(latest.serviceDate())
				? latest.secondsFromServiceDayStart() : nextServiceDayCutoffSeconds(serviceDate) - 1;
			RouteTimetableRaptorPlanner.throwIfCancelled(
				RouteTimetableRaptorPlanner.scanInput(requiredQuery, new ServiceDay(serviceDate, latestReadyAtSeconds)));
			limits.consumeWork();
			profile.addAll(departureProfileSlice(
				requiredQuery,
				timetable,
				datedTrips,
				new ProfileSliceWindow(serviceDate, earliestReadyAtSeconds, latestReadyAtSeconds),
				Objects.requireNonNull(accessOverlay, "accessOverlay must not be null"),
				limits));
			if (serviceDate.equals(earliest.serviceDate())) break;
		}
		return List.copyOf(profile);
	}

	private record ProfileSliceWindow(
		LocalDate serviceDate,
		int earliestReadyAtSeconds,
		int latestReadyAtSeconds
	) {
	}

	private static ProfileDatedTripOccurrences profileDatedTripOccurrences(
		JourneyRaptorQuery query,
		RaptorCompiledTimetable timetable,
		Function<LocalDate, RaptorRealtimeOverlay> overlays,
		Instant earliestReadyAt,
		Instant latestReadyAt,
		ProfileLimitTracker limits
	) {
		// 지원되는 원본 운행시각 범위가 요청과 겹치는 날짜만 선택한다.
		LocalDate firstNativeServiceDate = earliestReadyAt
			.minusSeconds(LoadRouteTimetablePort.SERVICE_DAY_SECONDS_LIMIT_EXCLUSIVE)
			.atZone(RouteTimetableRaptorPlanner.SERVICE_ZONE).toLocalDate().plusDays(1);
		LocalDate lastNativeServiceDate = latestReadyAt.atZone(RouteTimetableRaptorPlanner.SERVICE_ZONE).toLocalDate();
		// #461: 날짜별 운행 집합만 고르고 패턴별 열차는 탐색이 그 패턴을 처음 볼 때 만든다(전 열차 사전 복사 없음).
		List<ProfileServiceDateBlock> blocks = new ArrayList<>();
		for (LocalDate nativeServiceDate = firstNativeServiceDate;; nativeServiceDate = nativeServiceDate.plusDays(1)) {
			ScanInput cancellationInput = RouteTimetableRaptorPlanner.scanInput(query, new ServiceDay(nativeServiceDate, 0));
			RouteTimetableRaptorPlanner.throwIfCancelled(cancellationInput);
			limits.consumeWork();
			RaptorActiveServiceDay activeServiceDay = timetable.activeServiceDay(nativeServiceDate);
			if (!activeServiceDay.trips().isEmpty()) {
				blocks.add(new ProfileServiceDateBlock(nativeServiceDate, activeServiceDay,
					Objects.requireNonNull(overlays.apply(nativeServiceDate), "realtime overlay must not be null")));
			}
			if (nativeServiceDate.equals(lastNativeServiceDate)) break;
		}
		return new ProfileDatedTripOccurrences(List.copyOf(blocks));
	}

	private static List<JourneyDepartureProfilePoint> departureProfileSlice(
		JourneyRaptorQuery query,
		RaptorCompiledTimetable timetable,
		ProfileDatedTripOccurrences datedTrips,
		ProfileSliceWindow window,
		RaptorRealtimeOverlay accessOverlay,
		ProfileLimitTracker limits
	) {
		int earliestReadyAtSeconds = window.earliestReadyAtSeconds();
		int latestReadyAtSeconds = window.latestReadyAtSeconds();
		if (earliestReadyAtSeconds > latestReadyAtSeconds) {
			return List.of();
		}
		ServiceDay serviceDay = new ServiceDay(window.serviceDate(), latestReadyAtSeconds);
		ScanInput profileInput = RouteTimetableRaptorPlanner.scanInput(query, serviceDay);
		RouteTimetableRaptorPlanner.throwIfCancelled(profileInput);
		ProfileDatedTripView trips = datedTrips.forReadinessAnchor(serviceDay.date(), limits, timetable.routePatternCount());
		if (trips.isEmpty()) return List.of();
		int origin = timetable.stationIndex(profileInput.originStationId());
		int destination = timetable.stationIndex(profileInput.destinationStationId());
		if (origin < 0 || destination < 0) {
			return List.of();
		}

		int slackSeconds = profileInput.boardingSlackSeconds();
		int accessProfileBit = profileInput.accessProfileBit();
		// 시간대 이후 첫 열차를 기다릴 수 있으므로 마지막 준비시각에서도 탐색을 시작한다.
		List<ProfileDepartureEvent> departureEvents = trips.departureEvents(timetable, profileInput.originStationId());
		int[] rawBreakpoints = new int[departureEvents.size() + 1];
		int rawCount = 0;
		rawBreakpoints[rawCount++] = latestReadyAtSeconds;
		for (int i = 0; i < departureEvents.size(); i += 1) {
			int readyAt = readyAtBreakpointOrAbsent(timetable, slackSeconds, departureEvents.get(i));
			if (readyAt >= earliestReadyAtSeconds && readyAt <= latestReadyAtSeconds) {
				rawBreakpoints[rawCount++] = readyAt;
			}
		}
		Arrays.sort(rawBreakpoints, 0, rawCount);
		int uniqueCount = 0;
		for (int i = 0; i < rawCount; i += 1) {
			int value = rawBreakpoints[i];
			if (uniqueCount == 0 || rawBreakpoints[uniqueCount - 1] != value) {
				rawBreakpoints[uniqueCount++] = value;
			}
		}

		limits.reserveBreakpoints(uniqueCount);
		ProfileMultiLabelForwardScan scan = new ProfileMultiLabelForwardScan(
			profileInput, timetable, trips, accessOverlay, limits, destination,
			JourneyRaptorPruningInventoryV1.PROFILE_ALTERNATIVE_WINDOW_SECONDS);
		List<JourneyDepartureProfilePoint> profile = new ArrayList<>(uniqueCount);
		for (int i = uniqueCount - 1; i >= 0; i -= 1) {
			int readyAtSeconds = rawBreakpoints[i];
			ScanInput input = RouteTimetableRaptorPlanner.scanInput(query, new ServiceDay(serviceDay.date(), readyAtSeconds));
			if (!scan.improveOrigin(origin, readyAtSeconds)) continue;
			scan.propagate();
			List<JourneyItinerary> itineraries = scan.destinationItineraries(
				input, destination, accessProfileBit);
			if (itineraries.isEmpty()) continue;
			profile.add(new JourneyDepartureProfilePoint(
				serviceDay.date(),
				readyAtSeconds,
				RaptorDestinationComposition.assignPersonas(itineraries),
				scan.scanMetrics()));
		}
		return List.copyOf(profile);
	}

	private static int serviceDayCutoffSeconds(LocalDate serviceDate) {
		return Math.toIntExact(Duration.between(
			serviceDate.atStartOfDay(RouteTimetableRaptorPlanner.SERVICE_ZONE),
			serviceDate.atTime(LocalTime.parse(ServiceDayResolver.CUTOFF_LOCAL_TIME))
				.atZone(RouteTimetableRaptorPlanner.SERVICE_ZONE)
		).toSeconds());
	}

	private static int nextServiceDayCutoffSeconds(LocalDate serviceDate) {
		return Math.toIntExact(Duration.between(
			serviceDate.atStartOfDay(RouteTimetableRaptorPlanner.SERVICE_ZONE),
			serviceDate.plusDays(1).atTime(LocalTime.parse(ServiceDayResolver.CUTOFF_LOCAL_TIME))
				.atZone(RouteTimetableRaptorPlanner.SERVICE_ZONE)
		).toSeconds());
	}

	private static int readyAtBreakpointOrAbsent(
		RaptorCompiledTimetable timetable,
		int slackSeconds,
		ProfileDepartureEvent event
	) {
		int boardingLine = timetable.lineIndex(event.trip().scheduledTrip().lineId(event.stopIndex()));
		if (boardingLine < 0) {
			return Integer.MIN_VALUE;
		}
		// #454: 출발역 승강장에서 바로 타므로 준비 시각은 출발 - 승차 여유다(진입 시간 없음).
		return event.effectiveDepartureSeconds() - slackSeconds;
	}
}
