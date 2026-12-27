/*
 * Copyright (c) 2026 EasySubway. All rights reserved.
 *
 * Timetable compiler producing flat contiguous route-pattern indices,
 * stop-time arrays, and service-calendar bitfields for RAPTOR search.
 */
package com.easysubway.route.application.service;

import com.easysubway.journey.application.ServiceDayResolver;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeUpdate;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeUpdates;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteTimetable;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.ServiceCalendar;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitFrequency;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitRoute;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitStopTime;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitTrip;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.AlightingCarDoor;
import com.easysubway.route.application.service.RaptorTimetableModels.BoardingStop;
import com.easysubway.route.application.service.RaptorTimetableModels.CarDoorStationLineKey;
import com.easysubway.route.application.service.RaptorTimetableModels.CompiledRoutePatterns;
import com.easysubway.route.application.service.RaptorTimetableModels.DepartureEvent;
import com.easysubway.route.application.service.RaptorActiveServiceDay.PrimitiveTripTimes;
import com.easysubway.route.application.service.RaptorTimetableModels.RealtimeEvidence;
import com.easysubway.route.application.service.RaptorTimetableModels.RoutePatternKey;
import com.easysubway.route.application.service.RaptorTimetableModels.ScanInput;
import com.easysubway.route.application.service.RaptorTimetableModels.ScheduledTrip;
import com.easysubway.route.application.service.RaptorTimetableModels.ServiceDay;
import com.easysubway.route.application.service.RaptorTimetableModels.StopPatternTemplate;
import static com.easysubway.route.application.service.RaptorItineraryProjector.serviceInstant;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.NO_PATTERNS;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.SERVICE_ZONE;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.TARGET_FACILITY_TRANSFER;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.BitSet;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

final class RaptorTimetableCompiler {

	private RaptorTimetableCompiler() {}

	static String computeTimetableDigest(RouteTimetable timetable) {
		Objects.requireNonNull(timetable, "timetable must not be null");
		try {
			MessageDigest digest = MessageDigest.getInstance("SHA-256");
			for (TransitRoute route : timetable.transitRoutes()) {
				digest.update(Objects.toString(route.id(), "").getBytes(StandardCharsets.UTF_8));
			}
			for (TransitTrip trip : timetable.transitTrips()) {
				digest.update(Objects.toString(trip.id(), "").getBytes(StandardCharsets.UTF_8));
				digest.update(Objects.toString(trip.routeId(), "").getBytes(StandardCharsets.UTF_8));
			}
			ByteBuffer buffer = ByteBuffer.allocate(8);
			for (TransitStopTime stopTime : timetable.transitStopTimes()) {
				digest.update(Objects.toString(stopTime.tripId(), "").getBytes(StandardCharsets.UTF_8));
				digest.update(Objects.toString(stopTime.stationId(), "").getBytes(StandardCharsets.UTF_8));
				digest.update(Objects.toString(stopTime.lineId(), "").getBytes(StandardCharsets.UTF_8));
				buffer.clear();
				buffer.putInt(stopTime.departureSeconds()).putInt(stopTime.arrivalSeconds());
				digest.update(buffer.array());
			}
			return HexFormat.of().formatHex(digest.digest());
		} catch (NoSuchAlgorithmException e) {
			throw new IllegalStateException("SHA-256 unavailable", e);
		}
	}

	private static final LocalTime SERVICE_DAY_CUTOFF_TIME = LocalTime.parse(ServiceDayResolver.CUTOFF_LOCAL_TIME);
	private static final int SERVICE_DAY_CUTOFF_SECONDS = SERVICE_DAY_CUTOFF_TIME.toSecondOfDay();

	static boolean matchesActiveJourneyRealtimeDeparture(
		RaptorCompiledTimetable timetable,
		JourneyTimetableRealtimeResolver.Departure departure
	) {
		if (timetable == null || departure == null || departure.serviceDate() == null) {
			return false;
		}
		int lookup = timetable.scheduledTripIndexLookup(departure.tripId());
		if (lookup == -1) {
			return false;
		}
		RaptorActiveServiceDay activeServiceDay = timetable.activeServiceDay(departure.serviceDate());
		ServiceDay serviceDay = new ServiceDay(departure.serviceDate(), 0);
		if (lookup >= 0) {
			if (!activeServiceDay.hasTrip(lookup)) {
				return false;
			}
			return countMatchingDepartureStops(timetable.scheduledTrip(lookup), departure, serviceDay) == 1;
		}
		int matches = 0;
		for (ScheduledTrip trip : activeServiceDay.trips()) {
			matches += countMatchingDepartureStops(trip, departure, serviceDay);
			if (matches > 1) {
				return false;
			}
		}
		return matches == 1;
	}

	private static int countMatchingDepartureStops(
		ScheduledTrip trip,
		JourneyTimetableRealtimeResolver.Departure departure,
		ServiceDay serviceDay
	) {
		if (!trip.trip().id().equals(departure.tripId())
			|| !Objects.equals(trip.trip().trainNo(), departure.trainNo())
			|| !Objects.equals(trip.trip().servicePattern(), departure.servicePattern())) {
			return 0;
		}
		int matches = 0;
		int stopCount = trip.stopCount();
		for (int stopIndex = 0; stopIndex < stopCount; stopIndex += 1) {
			if (trip.stopSequence(stopIndex) != departure.stopSequence()
				|| !Objects.equals(trip.stationId(stopIndex), departure.stationId())
				|| !Objects.equals(trip.lineId(stopIndex), departure.lineId())
				|| !serviceInstant(serviceDay, trip.arrivalSeconds(stopIndex)).equals(departure.scheduledArrivalAt())
				|| !serviceInstant(serviceDay, trip.departureSeconds(stopIndex)).equals(departure.scheduledDepartureAt())) {
				continue;
			}
			matches += 1;
		}
		return matches;
	}

	static List<DepartureEvent> departureEvents(
		RaptorActiveServiceDay activeServiceDay,
		String originStationId,
		int earliestDepartureSeconds,
		int latestDepartureSeconds,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		Objects.requireNonNull(activeServiceDay, "activeServiceDay must not be null");
		Objects.requireNonNull(originStationId, "originStationId must not be null");
		Objects.requireNonNull(realtimeOverlay, "realtimeOverlay must not be null");
		if (earliestDepartureSeconds > latestDepartureSeconds) {
			throw new IllegalArgumentException("earliestDepartureSeconds must not exceed latestDepartureSeconds");
		}
		return activeServiceDay.boardingsByStation().getOrDefault(originStationId, List.of()).stream()
			.filter(boarding -> boarding.trip().allowsPickup(boarding.stopIndex()))
			.filter(boarding -> !realtimeOverlay.cancelled(boarding.trip()))
			.map(boarding -> new DepartureEvent(
				boarding.trip(),
				boarding.stopIndex(),
				realtimeOverlay.departureSeconds(boarding.trip(), boarding.stopIndex())))
			.filter(event -> event.effectiveDepartureSeconds() >= earliestDepartureSeconds
				&& event.effectiveDepartureSeconds() <= latestDepartureSeconds)
			.sorted(Comparator.comparingInt(DepartureEvent::effectiveDepartureSeconds).reversed()
				.thenComparingInt(event -> event.scheduledTrip().index())
				.thenComparingInt(DepartureEvent::stopIndex))
			.toList();
	}

	static List<LocalDate> realtimeQueryServiceDates(LocalDate primaryDate, int readyAtSeconds) {
		Instant readyAt = serviceInstant(new ServiceDay(primaryDate, 0), readyAtSeconds);
		LocalTime localTime = readyAt.atZone(SERVICE_ZONE).toLocalTime();
		List<LocalDate> dates = new ArrayList<>(2);
		dates.add(primaryDate);
		if (localTime.isBefore(SERVICE_DAY_CUTOFF_TIME)) {
			// 00:00..02:59 KST: 03:00 이후 당일 첫차·환승 연계까지 포함하도록 다음 운행일을 함께 질의한다.
			dates.add(primaryDate.plusDays(1));
		} else {
			int elapsedAfterCutoff = readyAtSeconds - SERVICE_DAY_CUTOFF_SECONDS;
			if (elapsedAfterCutoff >= 0 && elapsedAfterCutoff < 3600) {
				// 03:00..03:59 KST: 직전 운행일의 27:00 이후 심야 연장 열차를 놓치지 않도록 직전 운행일을 함께 본다.
				dates.add(primaryDate.minusDays(1));
			}
		}
		return List.copyOf(dates);
	}

	static List<JourneyTimetableRealtimeResolver.Query> realtimeQueries(
		ScanInput input,
		RaptorCompiledTimetable timetable
	) {
		List<RaptorCompiledTimetable.StationDepartureOccurrence> occurrences =
			timetable.stationDepartures(input.originStationId());
		Map<String, List<JourneyTimetableRealtimeResolver.Departure>> departuresByLine = new LinkedHashMap<>();
		Instant readyAt = serviceInstant(input.serviceDay(), input.readyAtSeconds());
		if (!occurrences.isEmpty()) {
			LocalDate primaryDate = input.serviceDay().date();
			List<LocalDate> queryDates = realtimeQueryServiceDates(primaryDate, input.readyAtSeconds());
			Instant previousDayFloor = readyAt.minusSeconds(3600);
			for (LocalDate serviceDate : queryDates) {
				RaptorActiveServiceDay activeDay = timetable.activeServiceDay(serviceDate);
				ServiceDay occurrenceDay = new ServiceDay(serviceDate, 0);
				boolean previousBoundaryDay = serviceDate.isBefore(primaryDate);
				for (RaptorCompiledTimetable.StationDepartureOccurrence occ : occurrences) {
					if (!activeDay.hasTrip(occ.tripIndex())) {
						continue;
					}
					ScheduledTrip trip = timetable.scheduledTrip(occ.tripIndex());
					Instant arrivalAt = serviceInstant(occurrenceDay, trip.arrivalSeconds(occ.stopIndex()));
					Instant departureAt = serviceInstant(occurrenceDay, trip.departureSeconds(occ.stopIndex()));
					if (previousBoundaryDay && departureAt.isBefore(previousDayFloor)) {
						continue;
					}
					departuresByLine.computeIfAbsent(occ.lineId(), ignored -> new ArrayList<>())
						.add(new JourneyTimetableRealtimeResolver.Departure(
							input.originStationId(), occ.lineId(), trip.trip().id(), occ.trainNo(), occ.servicePattern(),
							serviceDate, occ.stopSequence(), arrivalAt, departureAt));
				}
			}
		}
		return departuresByLine.entrySet().stream()
			.map(entry -> new JourneyTimetableRealtimeResolver.Query(
				input.originStationId(), entry.getKey(), readyAt, entry.getValue()))
			.toList();
	}

	static List<JourneyTimetableRealtimeResolver.Query> realtimeQueriesForDates(
		String originStationId,
		Instant readyAt,
		List<LocalDate> queryDates,
		RaptorCompiledTimetable timetable
	) {
		return realtimeQueriesForStations(List.of(originStationId), readyAt, queryDates, timetable, null, null);
	}

	/**
	 * 출발역에서 환승 가능한 인접 환승역 집합을 결정론적 순서로 수집한다.
	 * 임의(휴리스틱) 상한 {@code maxExtraStations}로 단일 요청의 업스트림 팬아웃을 제한한다.
	 */
	static List<String> reachableTransferStations(
		String originStationId,
		RaptorCompiledTimetable timetable,
		int maxExtraStations
	) {
		if (originStationId == null || maxExtraStations <= 0) {
			return List.of();
		}
		int originIdx = timetable.stationIndex(originStationId);
		if (originIdx < 0) {
			return List.of();
		}
		Set<String> hubs = new java.util.TreeSet<>();
		for (int packed : timetable.packedFirstPatternPosByStop(originIdx)) {
			int pattern = packed >>> 16;
			int firstOriginPos = packed & 0xFFFF;
			int[] stops = timetable.patternStops(pattern);
			for (int pos = firstOriginPos + 1; pos < stops.length; pos += 1) {
				int station = stops[pos];
				if (station != originIdx
					&& (timetable.stationLineCount(station) >= 2 || timetable.footpathsFromStation(station) != null)) {
					hubs.add(timetable.stationId(station));
				}
			}
		}
		if (hubs.isEmpty()) {
			return List.of();
		}
		List<String> bounded = new ArrayList<>(Math.min(hubs.size(), maxExtraStations));
		for (String hub : hubs) {
			if (bounded.size() >= maxExtraStations) {
				break;
			}
			bounded.add(hub);
		}
		return List.copyOf(bounded);
	}

	static List<JourneyTimetableRealtimeResolver.Query> realtimeQueriesForStations(
		List<String> stationIds,
		Instant readyAt,
		List<LocalDate> queryDates,
		RaptorCompiledTimetable timetable,
		LocalDate primaryDateOrNull,
		Instant previousDayFloorOrNull
	) {
		List<JourneyTimetableRealtimeResolver.Query> queries = new ArrayList<>();
		Set<String> seenStations = new HashSet<>(stationIds.size());
		for (String stationId : stationIds) {
			if (stationId == null || !seenStations.add(stationId)) {
				continue;
			}
			List<RaptorCompiledTimetable.StationDepartureOccurrence> occurrences =
				timetable.stationDepartures(stationId);
			if (occurrences.isEmpty()) {
				continue;
			}
			Map<String, List<JourneyTimetableRealtimeResolver.Departure>> departuresByLine = new LinkedHashMap<>();
			for (LocalDate serviceDate : queryDates) {
				RaptorActiveServiceDay activeDay = timetable.activeServiceDay(serviceDate);
				ServiceDay occurrenceDay = new ServiceDay(serviceDate, 0);
				boolean previousBoundaryDay = primaryDateOrNull != null
					&& previousDayFloorOrNull != null
					&& serviceDate.isBefore(primaryDateOrNull);
				for (RaptorCompiledTimetable.StationDepartureOccurrence occ : occurrences) {
					if (!activeDay.hasTrip(occ.tripIndex())) {
						continue;
					}
					ScheduledTrip trip = timetable.scheduledTrip(occ.tripIndex());
					Instant arrivalAt = serviceInstant(occurrenceDay, trip.arrivalSeconds(occ.stopIndex()));
					Instant departureAt = serviceInstant(occurrenceDay, trip.departureSeconds(occ.stopIndex()));
					if (previousBoundaryDay && departureAt.isBefore(previousDayFloorOrNull)) {
						continue;
					}
					departuresByLine.computeIfAbsent(occ.lineId(), ignored -> new ArrayList<>())
						.add(new JourneyTimetableRealtimeResolver.Departure(
							stationId, occ.lineId(), trip.trip().id(), occ.trainNo(), occ.servicePattern(),
							serviceDate, occ.stopSequence(), arrivalAt, departureAt));
				}
			}
			for (Map.Entry<String, List<JourneyTimetableRealtimeResolver.Departure>> entry : departuresByLine.entrySet()) {
				queries.add(new JourneyTimetableRealtimeResolver.Query(
					stationId, entry.getKey(), readyAt, entry.getValue()));
			}
		}
		return List.copyOf(queries);
	}

	static RaptorRealtimeOverlay compileRealtimeOverlay(
		RaptorCompiledTimetable timetable,
		TimetableRealtimeUpdates realtimeUpdates
	) {
		if (realtimeUpdates == null || !realtimeUpdates.available()) {
			return RaptorRealtimeOverlay.empty();
		}
		BitSet blockedTransitions = new BitSet();
		if (realtimeUpdates.blockedPathwayEdgeIds() != null) {
			for (String edgeId : realtimeUpdates.blockedPathwayEdgeIds()) {
				if (edgeId != null && !edgeId.isBlank()) {
					for (int transition : timetable.transitionIdsForEdge(edgeId)) {
						blockedTransitions.set(transition);
					}
				}
			}
		}
		Map<Integer, List<TimetableRealtimeUpdate>> updatesByTrip = new LinkedHashMap<>();
		List<TimetableRealtimeUpdate> updatesList = realtimeUpdates.updates();
		if (updatesList != null) {
			for (TimetableRealtimeUpdate update : updatesList) {
				int scheduledTripIndex = timetable.uniqueScheduledTripIndex(update.tripId());
				if (scheduledTripIndex < 0) {
					continue;
				}
				updatesByTrip.computeIfAbsent(scheduledTripIndex, ignored -> new ArrayList<>()).add(update);
			}
		}
		List<CompiledTripUpdate> compiled = new ArrayList<>(updatesByTrip.size());
		BitSet affectedPatternBits = new BitSet();
		for (Map.Entry<Integer, List<TimetableRealtimeUpdate>> entry : updatesByTrip.entrySet()) {
			int scheduledTripIndex = entry.getKey();
			ScheduledTrip trip = timetable.scheduledTrip(scheduledTripIndex);
			CompiledTripUpdate compiledTrip = compileTripUpdates(scheduledTripIndex, trip, entry.getValue());
			if (compiledTrip == DUPLICATE_OR_CONFLICT_SENTINEL) {
				return RaptorRealtimeOverlay.empty();
			}
			if (compiledTrip != null) {
				compiled.add(compiledTrip);
				affectedPatternBits.set(timetable.patternOfScheduledTrip(scheduledTripIndex));
			}
		}
		if (compiled.isEmpty() && blockedTransitions.isEmpty()) {
			return RaptorRealtimeOverlay.empty();
		}
		compiled.sort(Comparator.comparingInt(CompiledTripUpdate::scheduledTripIndex));
		int count = compiled.size();
		int[] tripIndexes = new int[count];
		int[] arrivalDeltas = new int[count];
		int[] departureDeltas = new int[count];
		int[][] stopArrivalDeltas = null;
		int[][] stopDepartureDeltas = null;
		boolean[] cancelled = new boolean[count];
		RealtimeEvidence[] evidence = new RealtimeEvidence[count];
		for (int index = 0; index < count; index += 1) {
			CompiledTripUpdate value = compiled.get(index);
			tripIndexes[index] = value.scheduledTripIndex();
			arrivalDeltas[index] = value.arrivalDeltaSeconds();
			departureDeltas[index] = value.departureDeltaSeconds();
			if (value.stopArrivalDeltas() != null) {
				if (stopArrivalDeltas == null) {
					stopArrivalDeltas = new int[count][];
					stopDepartureDeltas = new int[count][];
				}
				stopArrivalDeltas[index] = value.stopArrivalDeltas();
				stopDepartureDeltas[index] = value.stopDepartureDeltas();
			}
			cancelled[index] = value.cancelled();
			evidence[index] = value.evidence();
		}
		int[] affectedPatterns = new int[affectedPatternBits.cardinality()];
		int cursor = 0;
		for (int p = affectedPatternBits.nextSetBit(0); p >= 0; p = affectedPatternBits.nextSetBit(p + 1)) {
			affectedPatterns[cursor++] = p;
		}
		return new RaptorRealtimeOverlay(
			realtimeUpdates.version(), true, tripIndexes, arrivalDeltas, departureDeltas,
			stopArrivalDeltas, stopDepartureDeltas, cancelled, evidence,
			affectedPatterns,
			blockedTransitions);
	}

	private static final CompiledTripUpdate DUPLICATE_OR_CONFLICT_SENTINEL =
		new CompiledTripUpdate(-1, 0, 0, null, null, false, null);

	private static final class CompiledTripUpdate {
		private final int scheduledTripIndex;
		private final int arrivalDeltaSeconds;
		private final int departureDeltaSeconds;
		private final int[] stopArrivalDeltas;
		private final int[] stopDepartureDeltas;
		private final boolean cancelled;
		private final RealtimeEvidence evidence;

		private CompiledTripUpdate(
			int scheduledTripIndex,
			int arrivalDeltaSeconds,
			int departureDeltaSeconds,
			int[] stopArrivalDeltas,
			int[] stopDepartureDeltas,
			boolean cancelled,
			RealtimeEvidence evidence
		) {
			this.scheduledTripIndex = scheduledTripIndex;
			this.arrivalDeltaSeconds = arrivalDeltaSeconds;
			this.departureDeltaSeconds = departureDeltaSeconds;
			this.stopArrivalDeltas = stopArrivalDeltas;
			this.stopDepartureDeltas = stopDepartureDeltas;
			this.cancelled = cancelled;
			this.evidence = evidence;
		}

		int scheduledTripIndex() { return scheduledTripIndex; }
		int arrivalDeltaSeconds() { return arrivalDeltaSeconds; }
		int departureDeltaSeconds() { return departureDeltaSeconds; }
		int[] stopArrivalDeltas() { return stopArrivalDeltas; }
		int[] stopDepartureDeltas() { return stopDepartureDeltas; }
		boolean cancelled() { return cancelled; }
		RealtimeEvidence evidence() { return evidence; }
	}

	private static CompiledTripUpdate compileTripUpdates(
		int scheduledTripIndex,
		ScheduledTrip trip,
		List<TimetableRealtimeUpdate> tripUpdates
	) {
		if (tripUpdates.size() == 1) {
			TimetableRealtimeUpdate single = tripUpdates.getFirst();
			if (single.cancelled()) {
				return new CompiledTripUpdate(
					scheduledTripIndex, 0, 0, null, null, true,
					new RealtimeEvidence(single.providerSnapshotId(), single.providerObservedAt()));
			}
			if (single.observedStopSequence() == 0) {
				if (!validRealtimeUpdate(trip, single)) {
					return null;
				}
				return new CompiledTripUpdate(
					scheduledTripIndex, single.arrivalDeltaSeconds(), single.departureDeltaSeconds(),
					null, null, false,
					new RealtimeEvidence(single.providerSnapshotId(), single.providerObservedAt()));
			}
		}
		boolean anyCancelled = false;
		boolean anyActive = false;
		boolean anyScalar = false;
		boolean anyStopScoped = false;
		Set<Integer> seenStopSequences = new HashSet<>(tripUpdates.size());
		for (TimetableRealtimeUpdate u : tripUpdates) {
			if (!seenStopSequences.add(u.observedStopSequence())) {
				return DUPLICATE_OR_CONFLICT_SENTINEL;
			}
			if (u.cancelled()) {
				anyCancelled = true;
			} else {
				anyActive = true;
			}
			if (u.observedStopSequence() == 0) {
				anyScalar = true;
			} else {
				anyStopScoped = true;
			}
		}
		if ((anyCancelled && anyActive) || (anyScalar && anyStopScoped)) {
			return DUPLICATE_OR_CONFLICT_SENTINEL;
		}
		if (anyCancelled) {
			TimetableRealtimeUpdate latest = latestObservation(tripUpdates);
			return new CompiledTripUpdate(
				scheduledTripIndex, 0, 0, null, null, true,
				new RealtimeEvidence(latest.providerSnapshotId(), latest.providerObservedAt()));
		}
		return propagatePerStopDeltas(scheduledTripIndex, trip, tripUpdates);
	}

	/**
	 * GTFS-RT StopTimeUpdate 방식의 정류장별 지연 전파: 관측된 정류장 이전 구간은 0 지연(미관측 상류 추정 금지),
	 * 각 관측 정류장부터 다음 관측 정류장 직전까지 실측 델타를 하류 정류장으로 전파한다.
	 */
	private static CompiledTripUpdate propagatePerStopDeltas(
		int scheduledTripIndex,
		ScheduledTrip trip,
		List<TimetableRealtimeUpdate> stopUpdates
	) {
		int stopCount = trip.stopCount();
		int[] observedStopIndices = new int[stopUpdates.size()];
		TimetableRealtimeUpdate[] ordered = new TimetableRealtimeUpdate[stopUpdates.size()];
		int validCount = 0;
		for (TimetableRealtimeUpdate u : stopUpdates) {
			int stopIndex = findStopIndexBySequence(trip, u.observedStopSequence());
			if (stopIndex < 0) {
				continue;
			}
			observedStopIndices[validCount] = stopIndex;
			ordered[validCount] = u;
			validCount += 1;
		}
		if (validCount == 0) {
			return null;
		}
		// 삽입 정렬로 stopIndex 오름차순 고정(보통 1~4건이라 할당 없이 O(k^2) < 16 연산).
		for (int i = 1; i < validCount; i += 1) {
			int idx = observedStopIndices[i];
			TimetableRealtimeUpdate val = ordered[i];
			int j = i - 1;
			while (j >= 0 && observedStopIndices[j] > idx) {
				observedStopIndices[j + 1] = observedStopIndices[j];
				ordered[j + 1] = ordered[j];
				j -= 1;
			}
			observedStopIndices[j + 1] = idx;
			ordered[j + 1] = val;
		}
		int[] stopArrDeltas = new int[stopCount];
		int[] stopDepDeltas = new int[stopCount];
		int currentArrDelta = 0;
		int currentDepDelta = 0;
		int obsCursor = 0;
		int previousDeparture = -1;
		try {
			for (int stopIndex = 0; stopIndex < stopCount; stopIndex += 1) {
				if (obsCursor < validCount && observedStopIndices[obsCursor] == stopIndex) {
					currentArrDelta = ordered[obsCursor].arrivalDeltaSeconds();
					currentDepDelta = ordered[obsCursor].departureDeltaSeconds();
					obsCursor += 1;
				}
				stopArrDeltas[stopIndex] = currentArrDelta;
				stopDepDeltas[stopIndex] = currentDepDelta;
				int arrival = Math.addExact(trip.arrivalSeconds(stopIndex), currentArrDelta);
				int departure = Math.addExact(trip.departureSeconds(stopIndex), currentDepDelta);
				if (arrival < 0 || departure < arrival
					|| departure >= LoadRouteTimetablePort.SERVICE_DAY_SECONDS_LIMIT_EXCLUSIVE
					|| previousDeparture > arrival) {
					return null;
				}
				previousDeparture = departure;
			}
		} catch (ArithmeticException exception) {
			return null;
		}
		TimetableRealtimeUpdate latest = latestObservation(Arrays.asList(ordered).subList(0, validCount));
		// 첫 정류장(stopIndex == 0) 단일 관측이면 전 구간 동일 스칼라 델타로 축약해 메모리와 조회 비용을 줄인다.
		if (validCount == 1 && observedStopIndices[0] == 0) {
			return new CompiledTripUpdate(
				scheduledTripIndex, stopArrDeltas[0], stopDepDeltas[0], null, null, false,
				new RealtimeEvidence(latest.providerSnapshotId(), latest.providerObservedAt()));
		}
		return new CompiledTripUpdate(
			scheduledTripIndex, stopArrDeltas[stopCount - 1], stopDepDeltas[stopCount - 1],
			stopArrDeltas, stopDepDeltas, false,
			new RealtimeEvidence(latest.providerSnapshotId(), latest.providerObservedAt()));
	}

	private static int findStopIndexBySequence(ScheduledTrip trip, int stopSequence) {
		int stopCount = trip.stopCount();
		for (int i = 0; i < stopCount; i += 1) {
			if (trip.stopSequence(i) == stopSequence) {
				return i;
			}
		}
		return -1;
	}

	private static TimetableRealtimeUpdate latestObservation(List<TimetableRealtimeUpdate> updates) {
		TimetableRealtimeUpdate latest = updates.getFirst();
		for (int i = 1; i < updates.size(); i += 1) {
			TimetableRealtimeUpdate candidate = updates.get(i);
			if (candidate.providerObservedAt().isAfter(latest.providerObservedAt())) {
				latest = candidate;
			}
		}
		return latest;
	}

	private static boolean validRealtimeUpdate(ScheduledTrip trip, TimetableRealtimeUpdate update) {
		if (update.cancelled()) {
			return true;
		}
		int previousDeparture = -1;
		try {
			for (int stopIndex = 0; stopIndex < trip.stopCount(); stopIndex += 1) {
				int arrival = Math.addExact(trip.arrivalSeconds(stopIndex), update.arrivalDeltaSeconds());
				int departure = Math.addExact(trip.departureSeconds(stopIndex), update.departureDeltaSeconds());
				if (arrival < 0 || departure < arrival
					|| departure >= LoadRouteTimetablePort.SERVICE_DAY_SECONDS_LIMIT_EXCLUSIVE
					|| previousDeparture > arrival) {
					return false;
				}
				previousDeparture = departure;
			}
			return true;
		} catch (ArithmeticException exception) {
			return false;
		}
	}

	static Map<String, TransitRoute> routesById(RouteTimetable timetable) {
		Map<String, TransitRoute> routes = new HashMap<>();
		for (TransitRoute route : timetable.transitRoutes()) {
			routes.put(route.id(), route);
		}
		return routes;
	}

	static Map<String, List<TransitStopTime>> stopTimesByTrip(RouteTimetable timetable) {
		Map<String, List<TransitStopTime>> stopTimes = HashMap.newHashMap(timetable.transitTrips().size());
		for (TransitStopTime stopTime : timetable.transitStopTimes()) {
			stopTimes.computeIfAbsent(stopTime.tripId(), ignored -> new ArrayList<>()).add(stopTime);
		}
		Comparator<TransitStopTime> bySequence = Comparator.comparingInt(TransitStopTime::stopSequence);
		for (Map.Entry<String, List<TransitStopTime>> entry : stopTimes.entrySet()) {
			List<TransitStopTime> list = entry.getValue();
			boolean sorted = true;
			for (int i = 1, size = list.size(); i < size; i += 1) {
				if (list.get(i).stopSequence() < list.get(i - 1).stopSequence()) {
					sorted = false;
					break;
				}
			}
			if (!sorted) {
				list.sort(bySequence);
			}
			entry.setValue(List.copyOf(list));
		}
		return stopTimes;
	}

	static Map<String, List<TransitFrequency>> frequenciesByTrip(RouteTimetable timetable) {
		Map<String, List<TransitFrequency>> frequencies = new HashMap<>();
		for (TransitFrequency frequency : timetable.transitFrequencies()) {
			frequencies.computeIfAbsent(frequency.tripId(), ignored -> new ArrayList<>()).add(frequency);
		}
		return frequencies;
	}

	static List<ScheduledTrip> scheduledTrips(
		TransitTrip trip,
		TransitRoute route,
		List<TransitStopTime> stopTimes,
		List<TransitFrequency> frequencies,
		Map<StopPatternTemplate, StopPatternTemplate> templatePool
	) {
		StopPatternTemplate candidate = StopPatternTemplate.from(stopTimes);
		StopPatternTemplate template = templatePool.computeIfAbsent(candidate, key -> key);
		byte[] pickups = template.pickupTypesDirect();
		byte[] dropOffs = template.dropOffTypesDirect();
		if (frequencies.isEmpty()) {
			return List.of(new ScheduledTrip(
				-1, trip, route, template, new PrimitiveTripTimes(stopTimes, pickups, dropOffs)));
		}
		int firstDepartureSeconds = stopTimes.getFirst().departureSeconds();
		List<ScheduledTrip> scheduledTrips = new ArrayList<>();
		for (TransitFrequency frequency : frequencies) {
			if (frequency.headwaySeconds() <= 0) {
				continue;
			}
			for (int departureSeconds = frequency.startTimeSeconds();
				 departureSeconds < frequency.endTimeSeconds();
				 departureSeconds += frequency.headwaySeconds()) {
				PrimitiveTripTimes shifted = PrimitiveTripTimes.shifted(
					stopTimes, departureSeconds - firstDepartureSeconds, pickups, dropOffs);
				if (shifted != null) {
					scheduledTrips.add(new ScheduledTrip(-1, trip, route, template, shifted));
				}
			}
		}
		return List.copyOf(scheduledTrips);
	}

	static Map<String, List<BoardingStop>> boardingsByStation(List<ScheduledTrip> trips) {
		Map<String, List<BoardingStop>> boardings = new HashMap<>();
		for (ScheduledTrip trip : trips) {
			int stopCount = trip.stopCount();
			for (int stopIndex = 0; stopIndex < stopCount; stopIndex += 1) {
				boardings.computeIfAbsent(trip.stationId(stopIndex), ignored -> new ArrayList<>())
					.add(new BoardingStop(trip, stopIndex));
			}
		}
		for (Map.Entry<String, List<BoardingStop>> entry : boardings.entrySet()) {
			entry.setValue(entry.getValue().stream()
				.sorted(Comparator.comparingInt(
					boarding -> boarding.trip().departureSeconds(boarding.stopIndex())))
				.toList());
		}
		return Map.copyOf(boardings);
	}

	static boolean runsOn(ServiceCalendar calendar, DayOfWeek dayOfWeek) {
		return switch (dayOfWeek) {
			case MONDAY -> calendar.monday();
			case TUESDAY -> calendar.tuesday();
			case WEDNESDAY -> calendar.wednesday();
			case THURSDAY -> calendar.thursday();
			case FRIDAY -> calendar.friday();
			case SATURDAY -> calendar.saturday();
			case SUNDAY -> calendar.sunday();
		};
	}

	static Map<String, Integer> denseIndexFromSet(Set<String> uniqueIds) {
		if (uniqueIds.isEmpty()) {
			return Map.of();
		}
		String[] sorted = uniqueIds.toArray(String[]::new);
		Arrays.sort(sorted);
		Map<String, Integer> index = HashMap.newHashMap(sorted.length);
		for (int i = 0; i < sorted.length; i += 1) {
			index.put(sorted[i], i);
		}
		return Map.copyOf(index);
	}

	static CompiledRoutePatterns compileRoutePatterns(
		List<ScheduledTrip> scheduledTrips,
		Map<String, Integer> stationIndex,
		Map<String, Integer> lineIndex
	) {
		Map<RoutePatternKey, List<ScheduledTrip>> groupedTrips = new LinkedHashMap<>();
		List<int[]> stopsByPattern = new ArrayList<>();
		List<List<ScheduledTrip>> tripsByPattern = new ArrayList<>();
		for (ScheduledTrip trip : scheduledTrips) {
			int stopCount = trip.stopCount();
			int[] stationSequence = new int[stopCount];
			int[] lineSequence = new int[stopCount];
			int[] accessSignature = new int[stopCount];
			for (int i = 0; i < stopCount; i += 1) {
				stationSequence[i] = stationIndex.get(trip.stationId(i));
				lineSequence[i] = lineIndex.getOrDefault(trip.lineId(i), -1);
				accessSignature[i] = (trip.pickupType(i) << 16) | (trip.dropOffType(i) & 0xffff);
			}
			RoutePatternKey key = new RoutePatternKey(
				trip.trip().routeId(), stationSequence, lineSequence, accessSignature);
			groupedTrips.computeIfAbsent(key, ignored -> new ArrayList<>()).add(trip);
		}
		Comparator<ScheduledTrip> tripOrder = Comparator.comparingInt((ScheduledTrip trip) -> trip.departureSeconds(0))
			.thenComparingInt(ScheduledTrip::index);
		for (Map.Entry<RoutePatternKey, List<ScheduledTrip>> entry : groupedTrips.entrySet()) {
			List<List<ScheduledTrip>> nonOvertakingGroups = new ArrayList<>();
			List<ScheduledTrip> orderedTrips = entry.getValue();
			orderedTrips.sort(tripOrder);
			for (ScheduledTrip trip : orderedTrips) {
				List<ScheduledTrip> selectedGroup = null;
				for (List<ScheduledTrip> group : nonOvertakingGroups) {
					if (canShareScanPattern(group.getLast(), trip)) {
						selectedGroup = group;
						break;
					}
				}
				if (selectedGroup == null) {
					selectedGroup = new ArrayList<>();
					nonOvertakingGroups.add(selectedGroup);
				}
				selectedGroup.add(trip);
			}
			int[] patternStops = entry.getKey().stationSequence();
			for (int g = 0; g < nonOvertakingGroups.size(); g += 1) {
				stopsByPattern.add(g == 0 ? patternStops : patternStops.clone());
				tripsByPattern.add(List.copyOf(nonOvertakingGroups.get(g)));
			}
		}
		return new CompiledRoutePatterns(List.copyOf(stopsByPattern), List.copyOf(tripsByPattern));
	}

	private static boolean canShareScanPattern(ScheduledTrip earlier, ScheduledTrip later) {
		int stopCount = earlier.stopCount();
		for (int stop = 0; stop < stopCount; stop += 1) {
			if (earlier.arrivalSeconds(stop) > later.arrivalSeconds(stop)
				|| earlier.departureSeconds(stop) > later.departureSeconds(stop)
				|| (stop > 0
					&& earlier.arrivalSeconds(stop) == later.arrivalSeconds(stop)
					&& later.index() < earlier.index())) {
				return false;
			}
		}
		return true;
	}

	static int[][] invertPatterns(int[][] stopsByPattern, int stationCount) {
		List<List<Integer>> patternLists = new ArrayList<>(stationCount);
		for (int index = 0; index < stationCount; index += 1) {
			patternLists.add(new ArrayList<>());
		}
		for (int pattern = 0; pattern < stopsByPattern.length; pattern += 1) {
			for (int station : stopsByPattern[pattern]) {
				List<Integer> patterns = patternLists.get(station);
				if (!patterns.contains(pattern)) {
					patterns.add(pattern);
				}
			}
		}
		int[][] patternsByStop = new int[stationCount][];
		for (int index = 0; index < patternLists.size(); index += 1) {
			patternsByStop[index] = patternLists.get(index).isEmpty() ? NO_PATTERNS
				: patternLists.get(index).stream().mapToInt(Integer::intValue).sorted().toArray();
		}
		return patternsByStop;
	}

	static RaptorCompiledTimetable.DayCalendarEntry[][] compileCalendarsByDay(
		List<ServiceCalendar> calendars,
		Map<String, Integer> serviceIndex
	) {
		DayOfWeek[] days = DayOfWeek.values();
		RaptorCompiledTimetable.DayCalendarEntry[][] byDay = new RaptorCompiledTimetable.DayCalendarEntry[days.length][];
		for (DayOfWeek day : days) {
			List<RaptorCompiledTimetable.DayCalendarEntry> list = new ArrayList<>();
			for (ServiceCalendar calendar : calendars) {
				if (runsOn(calendar, day)) {
					Integer svcIdx = serviceIndex.get(calendar.serviceId());
					if (svcIdx != null) {
						list.add(new RaptorCompiledTimetable.DayCalendarEntry(svcIdx, calendar.startDate(), calendar.endDate()));
					}
				}
			}
			byDay[day.ordinal()] = list.toArray(RaptorCompiledTimetable.DayCalendarEntry[]::new);
		}
		return byDay;
	}

	static Map<CarDoorStationLineKey, List<LoadRouteTimetablePort.CarDoorHint>> indexCarDoorHintsByStationLine(
		List<LoadRouteTimetablePort.CarDoorHint> hints
	) {
		if (hints.isEmpty()) {
			return Map.of();
		}
		Map<CarDoorStationLineKey, List<LoadRouteTimetablePort.CarDoorHint>> grouped = new HashMap<>();
		for (LoadRouteTimetablePort.CarDoorHint hint : hints) {
			grouped.computeIfAbsent(new CarDoorStationLineKey(hint.stationId(), hint.lineId()), ignored -> new ArrayList<>())
				.add(hint);
		}
		Map<CarDoorStationLineKey, List<LoadRouteTimetablePort.CarDoorHint>> immutable =
			HashMap.newHashMap(grouped.size());
		for (Map.Entry<CarDoorStationLineKey, List<LoadRouteTimetablePort.CarDoorHint>> entry : grouped.entrySet()) {
			immutable.put(entry.getKey(), List.copyOf(entry.getValue()));
		}
		return Map.copyOf(immutable);
	}

	/**
	 * P1-11: 공식 방향(up/down/inner/outer, 대소문자 허용)만 표준 힌트 방향(UP/DOWN/INNER/OUTER)으로 정규화한다.
	 * increasing/decreasing 등 방향 근거가 없는 값은 {@code null}을 반환해 Fail-Closed로 유지한다.
	 */
	static String canonicalHintDirection(String directionId) {
		if (directionId == null) {
			return null;
		}
		return switch (directionId) {
			case "up", "UP" -> "UP";
			case "down", "DOWN" -> "DOWN";
			case "inner", "INNER" -> "INNER";
			case "outer", "OUTER" -> "OUTER";
			default -> null;
		};
	}

	static List<AlightingCarDoor> selectAlightingCarDoors(
		Map<CarDoorStationLineKey, List<LoadRouteTimetablePort.CarDoorHint>> carDoorHintsByStationLine,
		String stationId,
		String lineId,
		String directionId,
		boolean nextIsTransfer,
		boolean stepFree
	) {
		if (stationId == null || lineId == null) {
			return List.of();
		}
		// BOTH는 공식 원천이 방향 구분 없이 제공한 힌트라 모든 트립에 적용한다.
		// UP/DOWN/INNER/OUTER는 공식 방향 트립에만 대응하며 그 외 방향은 추정하지 않는다.
		String targetDirection = canonicalHintDirection(directionId);
		List<LoadRouteTimetablePort.CarDoorHint> stationLineHints =
			carDoorHintsByStationLine.getOrDefault(new CarDoorStationLineKey(stationId, lineId), List.of());
		if (stationLineHints.isEmpty()) {
			return List.of();
		}
		List<LoadRouteTimetablePort.CarDoorHint> candidates =
			stationLineHints.stream()
				.filter(h -> "BOTH".equals(h.direction()) || (targetDirection != null && targetDirection.equals(h.direction())))
				.toList();
		if (candidates.isEmpty()) {
			return List.of();
		}
		String stepFreeFacilityType = null;
		if (stepFree) {
			if (candidates.stream().anyMatch(h -> "ELEVATOR".equals(h.targetFacilityType()))) {
				stepFreeFacilityType = "ELEVATOR";
			} else if (candidates.stream().anyMatch(h -> "WHEELCHAIR_LIFT".equals(h.targetFacilityType()))) {
				stepFreeFacilityType = "WHEELCHAIR_LIFT";
			}
		}
		final String selectedStepFreeFacilityType = stepFreeFacilityType;
		return candidates.stream()
			.filter(h -> {
				if (selectedStepFreeFacilityType != null) {
					return selectedStepFreeFacilityType.equals(h.targetFacilityType());
				} else if (stepFree) {
					return false;
				} else if (nextIsTransfer) {
					return TARGET_FACILITY_TRANSFER.equals(h.targetFacilityType());
				} else {
					return "ELEVATOR".equals(h.targetFacilityType())
						|| "ESCALATOR".equals(h.targetFacilityType())
						|| "STAIR".equals(h.targetFacilityType());
				}
			})
			.map(h -> new AlightingCarDoor(h.carNumber(), h.doorNumber(), h.targetFacilityType()))
			.distinct()
			.sorted(Comparator.comparing(AlightingCarDoor::targetFacilityType)
				.thenComparingInt(AlightingCarDoor::carNumber)
				.thenComparingInt(AlightingCarDoor::doorNumber))
			.toList();
	}
}
