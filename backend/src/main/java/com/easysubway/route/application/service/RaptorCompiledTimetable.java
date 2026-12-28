package com.easysubway.route.application.service;

import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.NO_PATTERNS;

import com.easysubway.common.domain.Sha256Hex;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PlatformGap;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PlatformGapKey;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteTimetable;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.ServiceCalendar;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.ServiceCalendarDate;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitFrequency;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitRoute;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitStopTime;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitTrip;
import com.easysubway.route.application.service.RaptorTimetableModels.CarDoorStationLineKey;
import com.easysubway.route.application.service.RaptorTimetableModels.CompiledRoutePatterns;
import com.easysubway.route.application.service.RaptorTimetableModels.ScheduledTrip;
import com.easysubway.route.application.service.RaptorTimetableModels.StopPatternTemplate;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.AlightingCarDoor;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.OutOfStationFootpath;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReferenceArray;

final class RaptorCompiledTimetable {

	private static final int ACTIVE_SERVICE_DAY_CACHE_SIZE = 8;
	private static final int MAX_RIDES_BEFORE_CACHE_SIZE = 16_384;

	private final String routeBundleSha256;
	private final long generation;
	private final Map<String, Integer> stationIndex;
	private final String[] stationIds;
	private final Map<String, Integer> routeIndex;
	private final Map<String, Integer> tripIndex;
	private final String[] tripDirections;
	private final Map<String, Integer> lineIndex;
	private final Set<String> routeLineIds;
	private final Map<PlatformGapKey, List<PlatformGap>> platformGapsByKey;
	private final int[][] stopsByPattern;
	private final int[][] patternsByStop;
	private final List<List<ScheduledTrip>> tripsByPattern;
	private final int[] patternByScheduledTrip;
	private final int serviceCount;
	private final int[] serviceIndexByScheduledTrip;
	private final int[][] serviceIndicesByPattern;
	private final DayCalendarEntry[][] calendarsByDayIndex;
	private final Map<LocalDate, DateExceptionEntry[]> exceptionsByDateIndex;
	private final List<ScheduledTrip> scheduledTrips;
	private final RaptorAccessTransitions accessTransitions;
	private final OutOfStationFootpath[][] footpathsByFromStation;
	private final OutOfStationFootpath[][] footpathsByToStationLine;
	private final OutOfStationFootpath[][] footpathsByToStation;
	private final int[][] minPatternRunningTimes;
	private final int[][] lineByPatternPosition;
	private final boolean[] singleLineByPattern;
	private final boolean[] patternHasItx;
	private final boolean[] patternAllItx;
	private final boolean[] patternHasExpress;
	private final boolean[] patternAllExpress;
	private final int[][] stopOccurrences;
	private final int[][] packedFirstPatternPosByStop;
	private final int[][] slotOfStopInPattern;
	private final Map<String, Integer> tripIndexById;
	private final Object departuresByStationLock = new Object();
	private volatile Map<String, List<StationDepartureOccurrence>> departuresByStation; // NOSONAR java:S3077 -- publishes immutable Map.copyOf snapshot
	private final ConcurrentHashMap<LocalDate, ActiveDayEntry> activeServiceDays = new ConcurrentHashMap<>(16);
	private final AtomicLong activeDayAccessClock = new AtomicLong();
	private final int[] stationLineOffsets;
	private final int[] stationLines;
	private final int[] stationSlotOffsets;
	private final int totalStationSlots;
	/**
	 * #492: 도착역별 목표 가지치기 하한(역 → 도착역 최소 시간) 캐시. 하한은 이 시간표와 도착역만의 함수라(날짜·실시간·프로필에
	 * 무관) 런타임 세대 수명 동안 유효하다. 행은 처음 물을 때 한 번 계산해 게시하고 이후 읽기만 하며 바꾸지 않는다.
	 * 세대 교체로 이 시간표를 놓으면 행도 함께 회수된다.
	 */
	private final AtomicReferenceArray<int[]> destinationLowerBounds;
	private final AtomicReferenceArray<int[]> staticProfileLowerBoundsToward;
	private final AtomicReferenceArray<int[]> staticProfileLowerBoundsFrom;
	private final ConcurrentHashMap<RidesBeforeKey, int[]> ridesBeforeCache = new ConcurrentHashMap<>();
	private final ConcurrentHashMap<RidesBeforeKey, int[]> forwardRemainingBoardingsCache = new ConcurrentHashMap<>();
	private final Map<CarDoorStationLineKey, List<LoadRouteTimetablePort.CarDoorHint>> carDoorHintsByStationLine;

	RaptorCompiledTimetable(RouteTimetable source) {
		this(source, RouteTimetableRaptorPlanner.computeTimetableDigest(source), 1L);
	}

	static final class BinaryState {
		private final String routeBundleSha256;
		private final long generation;
		private final String[] stationIds;
		private final String[] lineIds;
		private final String[] routeIds;
		private final Set<String> routeLineIds;
		private final String[] tripIds;
		private final String[] tripDirections;
		private final Map<PlatformGapKey, List<PlatformGap>> platformGapsByKey;
		private final Map<CarDoorStationLineKey, List<LoadRouteTimetablePort.CarDoorHint>> carDoorHintsByStationLine;
		private final List<ScheduledTrip> scheduledTrips;
		private final int[][] stopsByPattern;
		private final int[][] patternsByStop;
		private final int[][] tripIndicesByPattern;
		private final int[] patternByScheduledTrip;
		private final int serviceCount;
		private final int[] serviceIndexByScheduledTrip;
		private final int[][] serviceIndicesByPattern;
		private final DayCalendarEntry[][] calendarsByDayIndex;
		private final Map<LocalDate, DateExceptionEntry[]> exceptionsByDateIndex;
		private final RaptorAccessTransitions accessTransitions;
		private final int[][] minPatternRunningTimes;
		private final int[][] lineByPatternPosition;
		private final boolean[] singleLineByPattern;
		private final boolean[] patternHasItx;
		private final boolean[] patternAllItx;
		private final boolean[] patternHasExpress;
		private final boolean[] patternAllExpress;
		private final int[][] stopOccurrences;
		private final int[][] packedFirstPatternPosByStop;
		private final int[][] slotOfStopInPattern;
		private final int[] stationLineOffsets;
		private final int[] stationLines;
		private final int[] stationSlotOffsets;
		private final int totalStationSlots;

		BinaryState(
			String routeBundleSha256,
			long generation,
			String[] stationIds,
			String[] lineIds,
			String[] routeIds,
			Set<String> routeLineIds,
			String[] tripIds,
			String[] tripDirections,
			Map<PlatformGapKey, List<PlatformGap>> platformGapsByKey,
			Map<CarDoorStationLineKey, List<LoadRouteTimetablePort.CarDoorHint>> carDoorHintsByStationLine,
			List<ScheduledTrip> scheduledTrips,
			int[][] stopsByPattern,
			int[][] patternsByStop,
			int[][] tripIndicesByPattern,
			int[] patternByScheduledTrip,
			int serviceCount,
			int[] serviceIndexByScheduledTrip,
			int[][] serviceIndicesByPattern,
			DayCalendarEntry[][] calendarsByDayIndex,
			Map<LocalDate, DateExceptionEntry[]> exceptionsByDateIndex,
			RaptorAccessTransitions accessTransitions,
			int[][] minPatternRunningTimes,
			int[][] lineByPatternPosition,
			boolean[] singleLineByPattern,
			boolean[] patternHasItx,
			boolean[] patternAllItx,
			boolean[] patternHasExpress,
			boolean[] patternAllExpress,
			int[][] stopOccurrences,
			int[][] packedFirstPatternPosByStop,
			int[][] slotOfStopInPattern,
			int[] stationLineOffsets,
			int[] stationLines,
			int[] stationSlotOffsets,
			int totalStationSlots
		) {
			this.routeBundleSha256 = routeBundleSha256;
			this.generation = generation;
			this.stationIds = stationIds;
			this.lineIds = lineIds;
			this.routeIds = routeIds;
			this.routeLineIds = routeLineIds;
			this.tripIds = tripIds;
			this.tripDirections = tripDirections;
			this.platformGapsByKey = platformGapsByKey;
			this.carDoorHintsByStationLine = carDoorHintsByStationLine;
			this.scheduledTrips = scheduledTrips;
			this.stopsByPattern = stopsByPattern;
			this.patternsByStop = patternsByStop;
			this.tripIndicesByPattern = tripIndicesByPattern;
			this.patternByScheduledTrip = patternByScheduledTrip;
			this.serviceCount = serviceCount;
			this.serviceIndexByScheduledTrip = serviceIndexByScheduledTrip;
			this.serviceIndicesByPattern = serviceIndicesByPattern;
			this.calendarsByDayIndex = calendarsByDayIndex;
			this.exceptionsByDateIndex = exceptionsByDateIndex;
			this.accessTransitions = accessTransitions;
			this.minPatternRunningTimes = minPatternRunningTimes;
			this.lineByPatternPosition = lineByPatternPosition;
			this.singleLineByPattern = singleLineByPattern;
			this.patternHasItx = patternHasItx;
			this.patternAllItx = patternAllItx;
			this.patternHasExpress = patternHasExpress;
			this.patternAllExpress = patternAllExpress;
			this.stopOccurrences = stopOccurrences;
			this.packedFirstPatternPosByStop = packedFirstPatternPosByStop;
			this.slotOfStopInPattern = slotOfStopInPattern;
			this.stationLineOffsets = stationLineOffsets;
			this.stationLines = stationLines;
			this.stationSlotOffsets = stationSlotOffsets;
			this.totalStationSlots = totalStationSlots;
		}

		String routeBundleSha256() { return routeBundleSha256; }
		long generation() { return generation; }
		String[] stationIds() { return stationIds; }
		String[] lineIds() { return lineIds; }
		String[] routeIds() { return routeIds; }
		Set<String> routeLineIds() { return routeLineIds; }
		String[] tripIds() { return tripIds; }
		String[] tripDirections() { return tripDirections; }
		Map<PlatformGapKey, List<PlatformGap>> platformGapsByKey() { return platformGapsByKey; }
		Map<CarDoorStationLineKey, List<LoadRouteTimetablePort.CarDoorHint>> carDoorHintsByStationLine() { return carDoorHintsByStationLine; }
		List<ScheduledTrip> scheduledTrips() { return scheduledTrips; }
		int[][] stopsByPattern() { return stopsByPattern; }
		int[][] patternsByStop() { return patternsByStop; }
		int[][] tripIndicesByPattern() { return tripIndicesByPattern; }
		int[] patternByScheduledTrip() { return patternByScheduledTrip; }
		int serviceCount() { return serviceCount; }
		int[] serviceIndexByScheduledTrip() { return serviceIndexByScheduledTrip; }
		int[][] serviceIndicesByPattern() { return serviceIndicesByPattern; }
		DayCalendarEntry[][] calendarsByDayIndex() { return calendarsByDayIndex; }
		Map<LocalDate, DateExceptionEntry[]> exceptionsByDateIndex() { return exceptionsByDateIndex; }
		RaptorAccessTransitions accessTransitions() { return accessTransitions; }
		int[][] minPatternRunningTimes() { return minPatternRunningTimes; }
		int[][] lineByPatternPosition() { return lineByPatternPosition; }
		boolean[] singleLineByPattern() { return singleLineByPattern; }
		boolean[] patternHasItx() { return patternHasItx; }
		boolean[] patternAllItx() { return patternAllItx; }
		boolean[] patternHasExpress() { return patternHasExpress; }
		boolean[] patternAllExpress() { return patternAllExpress; }
		int[][] stopOccurrences() { return stopOccurrences; }
		int[][] packedFirstPatternPosByStop() { return packedFirstPatternPosByStop; }
		int[][] slotOfStopInPattern() { return slotOfStopInPattern; }
		int[] stationLineOffsets() { return stationLineOffsets; }
		int[] stationLines() { return stationLines; }
		int[] stationSlotOffsets() { return stationSlotOffsets; }
		int totalStationSlots() { return totalStationSlots; }
	}

	BinaryState toBinaryState() {
		String[] lineIds = invertDenseIndex(lineIndex);
		String[] routeIds = invertDenseIndex(routeIndex);
		String[] tripIds = invertDenseIndex(tripIndex);
		int[][] tripIndicesByPattern = new int[tripsByPattern.size()][];
		for (int p = 0; p < tripsByPattern.size(); p += 1) {
			List<ScheduledTrip> pTrips = tripsByPattern.get(p);
			int[] indices = new int[pTrips.size()];
			for (int i = 0; i < pTrips.size(); i += 1) {
				indices[i] = pTrips.get(i).index();
			}
			tripIndicesByPattern[p] = indices;
		}
		return new BinaryState(
			routeBundleSha256, generation, stationIds, lineIds, routeIds, routeLineIds, tripIds, tripDirections,
			platformGapsByKey, carDoorHintsByStationLine, scheduledTrips, stopsByPattern, patternsByStop,
			tripIndicesByPattern, patternByScheduledTrip, serviceCount, serviceIndexByScheduledTrip,
			serviceIndicesByPattern, calendarsByDayIndex, exceptionsByDateIndex, accessTransitions,
			minPatternRunningTimes, lineByPatternPosition, singleLineByPattern, patternHasItx, patternAllItx,
			patternHasExpress, patternAllExpress, stopOccurrences, packedFirstPatternPosByStop, slotOfStopInPattern,
			stationLineOffsets, stationLines, stationSlotOffsets, totalStationSlots);
	}

	static RaptorCompiledTimetable fromBinaryState(BinaryState state) {
		return new RaptorCompiledTimetable(state);
	}

	private static String[] invertDenseIndex(Map<String, Integer> map) {
		String[] inverted = new String[map.size()];
		for (Map.Entry<String, Integer> entry : map.entrySet()) {
			inverted[entry.getValue()] = entry.getKey();
		}
		return inverted;
	}

	private static Map<String, Integer> denseIndexFromArray(String[] values) {
		Map<String, Integer> index = HashMap.newHashMap(values.length);
		for (int i = 0; i < values.length; i += 1) {
			index.put(values[i], i);
		}
		return Map.copyOf(index);
	}

	private RaptorCompiledTimetable(BinaryState state) {
		this.routeBundleSha256 = requireSha256(state.routeBundleSha256());
		if (state.generation() < 1) {
			throw new IllegalArgumentException("generation must be positive");
		}
		this.generation = state.generation();
		this.stationIds = state.stationIds();
		this.stationIndex = denseIndexFromArray(state.stationIds());
		this.lineIndex = denseIndexFromArray(state.lineIds());
		this.routeIndex = denseIndexFromArray(state.routeIds());
		this.routeLineIds = Set.copyOf(state.routeLineIds());
		this.tripIndex = denseIndexFromArray(state.tripIds());
		this.tripDirections = state.tripDirections();
		this.platformGapsByKey = state.platformGapsByKey().isEmpty() ? Map.of() : Map.copyOf(state.platformGapsByKey());
		this.carDoorHintsByStationLine = state.carDoorHintsByStationLine().isEmpty()
			? Map.of() : Map.copyOf(state.carDoorHintsByStationLine());
		this.scheduledTrips = List.copyOf(state.scheduledTrips());
		this.stopsByPattern = state.stopsByPattern();
		this.patternsByStop = state.patternsByStop();
		int[][] tripIndicesByPattern = state.tripIndicesByPattern();
		List<List<ScheduledTrip>> rebuiltTripsByPattern = new ArrayList<>(tripIndicesByPattern.length);
		for (int[] tripIndices : tripIndicesByPattern) {
			List<ScheduledTrip> patternTrips = new ArrayList<>(tripIndices.length);
			for (int idx : tripIndices) {
				patternTrips.add(this.scheduledTrips.get(idx));
			}
			rebuiltTripsByPattern.add(List.copyOf(patternTrips));
		}
		this.tripsByPattern = List.copyOf(rebuiltTripsByPattern);
		this.patternByScheduledTrip = state.patternByScheduledTrip();
		this.serviceCount = state.serviceCount();
		this.serviceIndexByScheduledTrip = state.serviceIndexByScheduledTrip();
		this.serviceIndicesByPattern = state.serviceIndicesByPattern();
		this.calendarsByDayIndex = state.calendarsByDayIndex();
		this.exceptionsByDateIndex = state.exceptionsByDateIndex().isEmpty()
			? Map.of() : Map.copyOf(state.exceptionsByDateIndex());
		this.accessTransitions = state.accessTransitions();
		int numStations = this.stationIds.length;
		int numLines = this.lineIndex.size();
		List<List<OutOfStationFootpath>> fromList = new ArrayList<>(numStations);
		List<List<OutOfStationFootpath>> toStationList = new ArrayList<>(numStations);
		for (int i = 0; i < numStations; i += 1) {
			fromList.add(new ArrayList<>());
			toStationList.add(new ArrayList<>());
		}
		List<List<OutOfStationFootpath>> toList = new ArrayList<>(numStations * numLines);
		for (int i = 0; i < numStations * numLines; i += 1) {
			toList.add(new ArrayList<>());
		}
		for (OutOfStationFootpath footpath : this.accessTransitions.outOfStationFootpaths()) {
			fromList.get(footpath.fromStation()).add(footpath);
			toList.get(footpath.toStation() * numLines + footpath.toLine()).add(footpath);
			toStationList.get(footpath.toStation()).add(footpath);
		}
		this.footpathsByFromStation = new OutOfStationFootpath[numStations][];
		this.footpathsByToStation = new OutOfStationFootpath[numStations][];
		for (int i = 0; i < numStations; i += 1) {
			List<OutOfStationFootpath> from = fromList.get(i);
			this.footpathsByFromStation[i] = from.isEmpty() ? null : from.toArray(OutOfStationFootpath[]::new);
			List<OutOfStationFootpath> toSt = toStationList.get(i);
			this.footpathsByToStation[i] = toSt.isEmpty() ? null : toSt.toArray(OutOfStationFootpath[]::new);
		}
		this.footpathsByToStationLine = new OutOfStationFootpath[numStations * numLines][];
		for (int i = 0; i < numStations * numLines; i += 1) {
			List<OutOfStationFootpath> list = toList.get(i);
			if (!list.isEmpty()) {
				list.sort(Comparator.comparingInt((OutOfStationFootpath fp) ->
					this.accessTransitions.durationSeconds(fp.candidateTransitionsDirect()[0]))
					.thenComparingInt(OutOfStationFootpath::fromStation)
					.thenComparingInt(OutOfStationFootpath::fromLine));
			}
			this.footpathsByToStationLine[i] = list.isEmpty() ? null : list.toArray(OutOfStationFootpath[]::new);
		}
		this.minPatternRunningTimes = state.minPatternRunningTimes();
		this.lineByPatternPosition = state.lineByPatternPosition();
		this.singleLineByPattern = state.singleLineByPattern();
		this.patternHasItx = state.patternHasItx();
		this.patternAllItx = state.patternAllItx();
		this.patternHasExpress = state.patternHasExpress();
		this.patternAllExpress = state.patternAllExpress();
		this.stopOccurrences = state.stopOccurrences();
		this.packedFirstPatternPosByStop = state.packedFirstPatternPosByStop();
		this.slotOfStopInPattern = state.slotOfStopInPattern();
		this.stationLineOffsets = state.stationLineOffsets();
		this.stationLines = state.stationLines();
		this.stationSlotOffsets = state.stationSlotOffsets();
		this.totalStationSlots = state.totalStationSlots();
		this.destinationLowerBounds = new AtomicReferenceArray<>(numStations);
		this.staticProfileLowerBoundsToward = new AtomicReferenceArray<>(numStations);
		this.staticProfileLowerBoundsFrom = new AtomicReferenceArray<>(numStations);
		Map<String, Integer> tripMap = HashMap.newHashMap(this.scheduledTrips.size());
		for (ScheduledTrip trip : this.scheduledTrips) {
			String id = trip.trip().id();
			if (tripMap.putIfAbsent(id, trip.index()) != null) {
				tripMap.put(id, -2);
			}
		}
		this.tripIndexById = Map.copyOf(tripMap);
	}

	RaptorCompiledTimetable(RouteTimetable source, String routeBundleSha256, long generation) {
		Objects.requireNonNull(source, "timetable must not be null");
		this.routeBundleSha256 = requireSha256(routeBundleSha256);
		if (generation < 1) {
			throw new IllegalArgumentException("generation must be positive");
		}
		this.generation = generation;
		List<TransitStopTime> allStopTimes = source.transitStopTimes();
		Set<String> uniqueStationIds = new HashSet<>();
		Set<String> uniqueLineIds = new HashSet<>();
		for (TransitStopTime stopTime : allStopTimes) {
			uniqueStationIds.add(stopTime.stationId());
			uniqueLineIds.add(stopTime.lineId());
		}
		stationIndex = RaptorTimetableCompiler.denseIndexFromSet(uniqueStationIds);
		stationIds = new String[stationIndex.size()];
		for (Map.Entry<String, Integer> entry : stationIndex.entrySet()) {
			stationIds[entry.getValue()] = entry.getKey();
		}
		lineIndex = RaptorTimetableCompiler.denseIndexFromSet(uniqueLineIds);
		Set<String> uniqueRouteIds = HashSet.newHashSet(source.transitRoutes().size());
		Set<String> uniqueRouteLineIds = HashSet.newHashSet(source.transitRoutes().size());
		for (TransitRoute route : source.transitRoutes()) {
			uniqueRouteIds.add(route.id());
			uniqueRouteLineIds.add(route.lineId());
		}
		routeIndex = RaptorTimetableCompiler.denseIndexFromSet(uniqueRouteIds);
		routeLineIds = Set.copyOf(uniqueRouteLineIds);
		Set<String> uniqueTripIds = HashSet.newHashSet(source.transitTrips().size());
		for (TransitTrip trip : source.transitTrips()) {
			uniqueTripIds.add(trip.id());
		}
		tripIndex = RaptorTimetableCompiler.denseIndexFromSet(uniqueTripIds);
		tripDirections = new String[tripIndex.size()];
		for (TransitTrip trip : source.transitTrips()) {
			tripDirections[tripIndex.get(trip.id())] = trip.directionId();
		}
		Map<PlatformGapKey, List<PlatformGap>> rawGaps = source.routeAccessData().platformGaps();
		platformGapsByKey = rawGaps.isEmpty() ? Map.of() : Map.copyOf(rawGaps);

		Map<String, TransitRoute> routesById = RaptorTimetableCompiler.routesById(source);
		Map<String, List<TransitStopTime>> stopTimesByTrip = RaptorTimetableCompiler.stopTimesByTrip(source);
		Map<String, List<TransitFrequency>> frequenciesByTrip = RaptorTimetableCompiler.frequenciesByTrip(source);
		Map<StopPatternTemplate, StopPatternTemplate> templatePool = new HashMap<>();
		List<ScheduledTrip> compiledTrips = new ArrayList<>();
		for (TransitTrip trip : source.transitTrips()) {
			List<TransitStopTime> stopTimes = stopTimesByTrip.getOrDefault(trip.id(), List.of());
			if (stopTimes.size() < 2) {
				continue;
			}
			compiledTrips.addAll(RaptorTimetableCompiler.scheduledTrips(
				trip,
				routesById.get(trip.routeId()),
				stopTimes,
				frequenciesByTrip.getOrDefault(trip.id(), List.of()),
				templatePool
			));
		}
		compiledTrips.sort(Comparator.comparing((ScheduledTrip scheduledTrip) -> scheduledTrip.trip().id())
			.thenComparingInt(scheduledTrip -> scheduledTrip.departureSeconds(0)));
		for (int index = 0; index < compiledTrips.size(); index += 1) {
			compiledTrips.set(index, compiledTrips.get(index).withIndex(index));
		}
		scheduledTrips = List.copyOf(compiledTrips);
		CompiledRoutePatterns routePatterns = RaptorTimetableCompiler.compileRoutePatterns(
			scheduledTrips, stationIndex, lineIndex);
		stopsByPattern = routePatterns.stopsByPattern().toArray(int[][]::new);
		patternsByStop = RaptorTimetableCompiler.invertPatterns(stopsByPattern, stationIndex.size());
		tripsByPattern = routePatterns.tripsByPattern();
		// 패턴 키에 노선 순서가 들어 있어 같은 패턴의 열차는 위치마다 노선이 같다. 탐색 내부 루프가 노선 ID 문자열로
		// 색인을 찾지 않도록 (패턴, 위치)별 노선 색인을 미리 둔다(#462).
		lineByPatternPosition = new int[stopsByPattern.length][];
		singleLineByPattern = new boolean[stopsByPattern.length];
		patternHasItx = new boolean[stopsByPattern.length];
		patternAllItx = new boolean[stopsByPattern.length];
		patternHasExpress = new boolean[stopsByPattern.length];
		patternAllExpress = new boolean[stopsByPattern.length];
		for (int pattern = 0; pattern < stopsByPattern.length; pattern += 1) {
			List<ScheduledTrip> patternTrips = tripsByPattern.get(pattern);
			ScheduledTrip representative = patternTrips.getFirst();
			int[] lines = new int[stopsByPattern[pattern].length];
			for (int position = 0; position < lines.length; position += 1) {
				lines[position] = lineIndex.getOrDefault(representative.lineId(position), -1);
			}
			lineByPatternPosition[pattern] = lines;
			boolean single = true;
			for (int position = 1; position < lines.length; position += 1) {
				if (lines[position] != lines[0]) {
					single = false;
					break;
				}
			}
			singleLineByPattern[pattern] = single;
			boolean anyItx = false;
			boolean allItx = true;
			boolean anyExpress = false;
			boolean allExpress = true;
			for (ScheduledTrip patternTrip : patternTrips) {
				if ("ITX_CHEONGCHUN".equals(patternTrip.trip().serviceClass())) {
					anyItx = true;
				} else {
					allItx = false;
				}
				if ("EXPRESS".equals(patternTrip.trip().servicePattern())) {
					anyExpress = true;
				} else {
					allExpress = false;
				}
			}
			patternHasItx[pattern] = anyItx;
			patternAllItx[pattern] = allItx;
			patternHasExpress[pattern] = anyExpress;
			patternAllExpress[pattern] = allExpress;
		}
		// 역마다 (패턴, 위치) 쌍을 패턴 번호·위치 순으로 2패스 단일 할당으로 미리 둔다(16비트 패킹).
		if (stopsByPattern.length > 65_535) {
			throw new IllegalArgumentException(
				"pattern count exceeds 16-bit packing limit: " + stopsByPattern.length);
		}
		for (int pattern = 0; pattern < stopsByPattern.length; pattern += 1) {
			if (stopsByPattern[pattern].length > 65_535) {
				throw new IllegalArgumentException(
					"pattern stop count exceeds 16-bit packing limit: " + stopsByPattern[pattern].length);
			}
		}
		stopOccurrences = new int[stationIndex.size()][];
		packedFirstPatternPosByStop = new int[stationIndex.size()][];
		for (int station = 0; station < stopOccurrences.length; station += 1) {
			int[] stationPatterns = patternsByStop[station];
			int[] packedFirst = new int[stationPatterns.length];
			int occurrenceCount = 0;
			for (int pIdx = 0; pIdx < stationPatterns.length; pIdx += 1) {
				int pattern = stationPatterns[pIdx];
				int[] stops = stopsByPattern[pattern];
				int firstPos = -1;
				for (int position = 0; position < stops.length; position += 1) {
					if (stops[position] == station) {
						if (firstPos < 0) {
							firstPos = position;
						}
						occurrenceCount += 1;
					}
				}
				packedFirst[pIdx] = (pattern << 16) | (firstPos & 0xFFFF);
			}
			packedFirstPatternPosByStop[station] = packedFirst;
			int[] occurrences = new int[occurrenceCount];
			int writeIdx = 0;
			for (int pattern : stationPatterns) {
				int[] stops = stopsByPattern[pattern];
				for (int position = 0; position < stops.length; position += 1) {
					if (stops[position] == station) {
						occurrences[writeIdx++] = (pattern << 16) | (position & 0xFFFF);
					}
				}
			}
			stopOccurrences[station] = occurrences;
		}
		patternByScheduledTrip = new int[scheduledTrips.size()];
		Arrays.fill(patternByScheduledTrip, -1);
		for (int pattern = 0; pattern < tripsByPattern.size(); pattern += 1) {
			for (ScheduledTrip trip : tripsByPattern.get(pattern)) {
				patternByScheduledTrip[trip.index()] = pattern;
			}
		}
		Map<String, Integer> serviceIndex = new HashMap<>();
		for (ScheduledTrip trip : scheduledTrips) {
			serviceIndex.putIfAbsent(trip.trip().serviceId(), serviceIndex.size());
		}
		for (ServiceCalendar calendar : source.serviceCalendars()) {
			serviceIndex.putIfAbsent(calendar.serviceId(), serviceIndex.size());
		}
		for (ServiceCalendarDate exception : source.serviceCalendarDates()) {
			serviceIndex.putIfAbsent(exception.serviceId(), serviceIndex.size());
		}
		serviceCount = serviceIndex.size();
		serviceIndexByScheduledTrip = new int[scheduledTrips.size()];
		for (int i = 0; i < scheduledTrips.size(); i += 1) {
			serviceIndexByScheduledTrip[i] = serviceIndex.get(scheduledTrips.get(i).trip().serviceId());
		}
		serviceIndicesByPattern = new int[tripsByPattern.size()][];
		for (int pattern = 0; pattern < tripsByPattern.size(); pattern += 1) {
			List<ScheduledTrip> pTrips = tripsByPattern.get(pattern);
			int[] pServices = new int[pTrips.size()];
			for (int i = 0; i < pTrips.size(); i += 1) {
				pServices[i] = serviceIndexByScheduledTrip[pTrips.get(i).index()];
			}
			serviceIndicesByPattern[pattern] = pServices;
		}
		calendarsByDayIndex = RaptorTimetableCompiler.compileCalendarsByDay(source.serviceCalendars(), serviceIndex);
		Map<LocalDate, List<DateExceptionEntry>> excTemp = new HashMap<>();
		for (ServiceCalendarDate exception : source.serviceCalendarDates()) {
			Integer svcIdx = serviceIndex.get(exception.serviceId());
			if (svcIdx != null) {
				excTemp.computeIfAbsent(exception.date(), ignored -> new ArrayList<>())
					.add(new DateExceptionEntry(svcIdx, exception.exceptionType()));
			}
		}
		Map<LocalDate, DateExceptionEntry[]> excBuilt = HashMap.newHashMap(excTemp.size());
		for (Map.Entry<LocalDate, List<DateExceptionEntry>> entry : excTemp.entrySet()) {
			excBuilt.put(entry.getKey(), entry.getValue().toArray(DateExceptionEntry[]::new));
		}
		exceptionsByDateIndex = Map.copyOf(excBuilt);
		accessTransitions = RaptorAccessTransitions.compile(source, stationIndex, lineIndex);
		int numStations = stationIndex.size();
		int numLines = lineIndex.size();
		List<List<OutOfStationFootpath>> fromList = new ArrayList<>(numStations);
		for (int i = 0; i < numStations; i += 1) {
			fromList.add(new ArrayList<>());
		}
		List<List<OutOfStationFootpath>> toList = new ArrayList<>(numStations * numLines);
		for (int i = 0; i < numStations * numLines; i += 1) {
			toList.add(new ArrayList<>());
		}
		List<List<OutOfStationFootpath>> toStationList = new ArrayList<>(numStations);
		for (int i = 0; i < numStations; i += 1) {
			toStationList.add(new ArrayList<>());
		}
		for (OutOfStationFootpath footpath : accessTransitions.outOfStationFootpaths()) {
			fromList.get(footpath.fromStation()).add(footpath);
			toList.get(footpath.toStation() * numLines + footpath.toLine()).add(footpath);
			toStationList.get(footpath.toStation()).add(footpath);
		}
		footpathsByFromStation = new OutOfStationFootpath[numStations][];
		for (int i = 0; i < numStations; i += 1) {
			List<OutOfStationFootpath> list = fromList.get(i);
			footpathsByFromStation[i] = list.isEmpty() ? null : list.toArray(OutOfStationFootpath[]::new);
		}
		footpathsByToStation = new OutOfStationFootpath[numStations][];
		for (int i = 0; i < numStations; i += 1) {
			List<OutOfStationFootpath> list = toStationList.get(i);
			footpathsByToStation[i] = list.isEmpty() ? null : list.toArray(OutOfStationFootpath[]::new);
		}
		footpathsByToStationLine = new OutOfStationFootpath[numStations * numLines][];
		for (int i = 0; i < numStations * numLines; i += 1) {
			List<OutOfStationFootpath> list = toList.get(i);
			if (!list.isEmpty()) {
				list.sort(Comparator.comparingInt((OutOfStationFootpath fp) ->
					accessTransitions.durationSeconds(fp.candidateTransitionsDirect()[0]))
					.thenComparingInt(OutOfStationFootpath::fromStation)
					.thenComparingInt(OutOfStationFootpath::fromLine));
			}
			footpathsByToStationLine[i] = list.isEmpty() ? null : list.toArray(OutOfStationFootpath[]::new);
		}

		minPatternRunningTimes = new int[stopsByPattern.length][];
		for (int pattern = 0; pattern < stopsByPattern.length; pattern += 1) {
			int numStops = stopsByPattern[pattern].length;
			int[] minHops = new int[numStops * numStops];
			Arrays.fill(minHops, Integer.MAX_VALUE / 2);
			List<ScheduledTrip> pTrips = tripsByPattern.get(pattern);
			for (int t = 0, tripCount = pTrips.size(); t < tripCount; t += 1) {
				RaptorActiveServiceDay.PrimitiveTripTimes times = pTrips.get(t).times();
				int[] arrivals = times.arrivalSecondsDirect();
				int[] departures = times.departureSecondsDirect();
				for (int i = 0; i < numStops; i += 1) {
					int depI = departures[i];
					int rowOffset = i * numStops;
					for (int j = i + 1; j < numStops; j += 1) {
						int dur = arrivals[j] - depI;
						int idx = rowOffset + j;
						if (dur < minHops[idx]) {
							minHops[idx] = dur;
						}
					}
				}
			}
			minPatternRunningTimes[pattern] = minHops;
		}

		List<Set<Integer>> linesByStation = new ArrayList<>(numStations);
		for (int i = 0; i < numStations; i += 1) {
			linesByStation.add(new TreeSet<>());
		}
		for (TransitStopTime st : source.transitStopTimes()) {
			Integer station = stationIndex.get(st.stationId());
			Integer line = lineIndex.get(st.lineId());
			if (station != null && line != null) {
				linesByStation.get(station).add(line);
			}
		}
		for (OutOfStationFootpath fp : accessTransitions.outOfStationFootpaths()) {
			linesByStation.get(fp.fromStation()).add(fp.fromLine());
			linesByStation.get(fp.toStation()).add(fp.toLine());
		}
		stationLineOffsets = new int[numStations + 1];
		stationSlotOffsets = new int[numStations + 1];
		int totalLines = 0;
		for (int i = 0; i < numStations; i += 1) {
			stationLineOffsets[i] = totalLines;
			totalLines += linesByStation.get(i).size();
		}
		stationLineOffsets[numStations] = totalLines;
		stationLines = new int[totalLines];
		int writePos = 0;
		int totalSlots = 0;
		for (int i = 0; i < numStations; i += 1) {
			stationSlotOffsets[i] = totalSlots;
			Set<Integer> lines = linesByStation.get(i);
			for (int line : lines) {
				stationLines[writePos++] = line;
			}
			totalSlots += lines.size() + 1;
		}
		stationSlotOffsets[numStations] = totalSlots;
		totalStationSlots = totalSlots;
		slotOfStopInPattern = new int[stopsByPattern.length][];
		for (int pattern = 0; pattern < stopsByPattern.length; pattern += 1) {
			int[] stops = stopsByPattern[pattern];
			int[] patternLines = lineByPatternPosition[pattern];
			int[] patternSlots = new int[stops.length];
			for (int position = 0; position < stops.length; position += 1) {
				int line = patternLines[position];
				if (line < 0) {
					patternSlots[position] = -1;
				} else {
					int localIndex = stationLineLocalIndex(stops[position], line);
					patternSlots[position] = localIndex >= 0
						? stationSlotOffsets[stops[position]] + localIndex
						: -1;
				}
			}
			slotOfStopInPattern[pattern] = patternSlots;
		}
		destinationLowerBounds = new AtomicReferenceArray<>(numStations);
		staticProfileLowerBoundsToward = new AtomicReferenceArray<>(numStations);
		staticProfileLowerBoundsFrom = new AtomicReferenceArray<>(numStations);
		carDoorHintsByStationLine = RaptorTimetableCompiler.indexCarDoorHintsByStationLine(
			source.routeAccessData().carDoorHints());

		Map<String, Integer> tripMap = HashMap.newHashMap(scheduledTrips.size());
		for (ScheduledTrip trip : scheduledTrips) {
			String id = trip.trip().id();
			if (tripMap.putIfAbsent(id, trip.index()) != null) {
				tripMap.put(id, -2);
			}
		}
		this.tripIndexById = Map.copyOf(tripMap);
	}

	private Map<String, List<StationDepartureOccurrence>> departuresByStation() {
		Map<String, List<StationDepartureOccurrence>> snapshot = departuresByStation;
		return snapshot != null ? snapshot : initDeparturesByStation();
	}

	private Map<String, List<StationDepartureOccurrence>> initDeparturesByStation() {
		synchronized (departuresByStationLock) {
			if (departuresByStation == null) {
				Map<String, List<StationDepartureOccurrence>> depTemp = new HashMap<>();
				for (ScheduledTrip trip : scheduledTrips) {
					String trainNo = trip.trip().trainNo();
					if (trainNo == null) continue;
					int stopCount = trip.stopCount();
					for (int stopIndex = 0; stopIndex < stopCount; stopIndex++) {
						if (!trip.allowsPickup(stopIndex)) continue;
						depTemp.computeIfAbsent(trip.stationId(stopIndex), ignored -> new ArrayList<>())
							.add(new StationDepartureOccurrence(
								trip.index(), stopIndex, trip.lineId(stopIndex), trainNo,
								trip.trip().servicePattern(), trip.stopSequence(stopIndex)));
					}
				}
				Map<String, List<StationDepartureOccurrence>> depBuilt = HashMap.newHashMap(depTemp.size());
				for (var entry : depTemp.entrySet()) {
					depBuilt.put(entry.getKey(), List.copyOf(entry.getValue()));
				}
				departuresByStation = Map.copyOf(depBuilt);
			}
			return departuresByStation;
		}
	}

	record StationDepartureOccurrence(
		int tripIndex,
		int stopIndex,
		String lineId,
		String trainNo,
		String servicePattern,
		int stopSequence
	) {}

	/**
	 * #492: 도착역 {@code destination}의 하한 배열(각 역에서 도착역까지 노선 최소 주행 시간 합, 도달 불가는
	 * {@code Integer.MAX_VALUE / 2}). {@code computeStationLowerBounds}를 처음 물을 때 한 번만 계산하고 같은 배열을
	 * 돌려준다. 읽기 전용이라 호출자는 배열을 바꾸면 안 된다. 잠금 없이 게시하며, 같은 도착역을 동시에 처음 묻는
	 * 스레드끼리는 각자 계산하되(결과가 같다) 먼저 게시된 행 하나만 남기고 모두 그 행을 받는다. 범위를 벗어난 도착역은
	 * {@link IndexOutOfBoundsException}이다.
	 */
	int[] destinationLowerBounds(int destination) {
		int[] row = destinationLowerBounds.get(destination);
		if (row == null) {
			// 먼저 게시된 행이 있으면 내 계산 결과는 버리고(값이 같다) 게시된 행을 읽는다.
			destinationLowerBounds.compareAndSet(destination, null,
				RaptorLowerBoundCalculator.computeStationLowerBounds(this, destination));
			row = destinationLowerBounds.get(destination);
		}
		return row;
	}

	/**
	 * 실시간 단축이 없는 정적 프로필 하한 배열 캐시. {@code towardAnchor == true}면 각 역 → 기준역,
	 * {@code false}면 기준역 → 각 역(역외 환승 보행 시간 0)이다.
	 */
	int[] staticProfileLowerBounds(int anchorStation, boolean towardAnchor) {
		AtomicReferenceArray<int[]> cache = towardAnchor ? staticProfileLowerBoundsToward : staticProfileLowerBoundsFrom;
		int[] row = cache.get(anchorStation);
		if (row == null) {
			cache.compareAndSet(anchorStation, null,
				RaptorLowerBoundCalculator.computeStaticProfileLowerBounds(this, anchorStation, towardAnchor));
			row = cache.get(anchorStation);
		}
		return row;
	}

	/**
	 * 출발역에서 (역, 승차 노선)으로 타기 전 필요한 최소 승차 수 캐시. 실시간·날짜·시각·보행 속도에 무관하고
	 * {@code (origin, accessProfileBit, requiresVerifiedJourneyDistance, maxRides)}만으로 정해진다.
	 */
	int[] ridesBeforeBoarding(ReverseTimetableRaptorPlanner.Query query, int origin, int maxRides) {
		if (origin < 0 || origin >= stationCount()) {
			return ReverseRaptorWindowedSearch.computeRidesBeforeBoarding(this, query, origin, maxRides);
		}
		RidesBeforeKey key = new RidesBeforeKey(
			origin, query.accessProfileBit(), query.requiresVerifiedJourneyDistance(), maxRides);
		return getOrCacheBounded(ridesBeforeCache, key,
			() -> ReverseRaptorWindowedSearch.computeRidesBeforeBoarding(this, query, origin, maxRides));
	}

	/**
	 * (역, 들어온 노선)에서 도착역까지 필요한 최소 승차 수 캐시. 실시간 차단이 없을 때는
	 * {@code (destination, accessProfileBit, requiresVerifiedJourneyDistance, maxBoardings)}만으로 정해진다.
	 */
	int[] forwardRemainingBoardings(
		RaptorTimetableModels.ScanInput input,
		RaptorRealtimeOverlay accessOverlay,
		int destination,
		int maxBoardings
	) {
		if (destination < 0 || destination >= stationCount()
			|| (accessOverlay != null && accessOverlay.hasBlockedTransitions())) {
			return RaptorLowerBoundCalculator.forwardRemainingBoardings(
				this, input, accessOverlay, destination, maxBoardings);
		}
		RidesBeforeKey key = new RidesBeforeKey(
			destination, input.accessProfileBit(), input.requiresVerifiedJourneyDistance(), maxBoardings);
		return getOrCacheBounded(forwardRemainingBoardingsCache, key,
			() -> RaptorLowerBoundCalculator.forwardRemainingBoardings(
				this, input, accessOverlay, destination, maxBoardings));
	}

	private static int[] getOrCacheBounded(
		ConcurrentHashMap<RidesBeforeKey, int[]> cache,
		RidesBeforeKey key,
		java.util.function.Supplier<int[]> supplier
	) {
		int[] cached = cache.get(key);
		if (cached != null) {
			return cached;
		}
		int[] computed = supplier.get();
		if (cache.size() < MAX_RIDES_BEFORE_CACHE_SIZE) {
			int[] existing = cache.putIfAbsent(key, computed);
			if (existing != null) {
				return existing;
			}
		}
		return computed;
	}

	int[] stationLineOffsetsDirect() {
		return stationLineOffsets;
	}

	int[] stationLinesDirect() {
		return stationLines;
	}

	int[] stationSlotOffsetsDirect() {
		return stationSlotOffsets;
	}

	int[] stationLineOffsets() {
		return stationLineOffsets.clone();
	}

	int[] stationLines() {
		return stationLines.clone();
	}

	int[] stationSlotOffsets() {
		return stationSlotOffsets.clone();
	}

	/** 패턴의 대표 열차. 같은 패턴은 정차역·노선·승하차 허용이 같다(패턴 키). */
	ScheduledTrip patternRepresentative(int pattern) {
		return tripsByPattern.get(pattern).getFirst();
	}

	int stationLineCount(int station) {
		return stationLineOffsets[station + 1] - stationLineOffsets[station];
	}

	int stationLine(int station, int localIndex) {
		return stationLines[stationLineOffsets[station] + localIndex];
	}

	int stationLine(int globalOffset) {
		return stationLines[globalOffset];
	}

	int stationLineOffset(int station) {
		return stationLineOffsets[station];
	}

	int stationLineLocalIndex(int station, int line) {
		int start = stationLineOffsets[station];
		int end = stationLineOffsets[station + 1];
		for (int i = start; i < end; i += 1) {
			if (stationLines[i] == line) {
				return i - start;
			}
		}
		return -1;
	}

	int totalStationSlots() {
		return totalStationSlots;
	}

	int minPatternRunningTime(int pattern, int fromPos, int toPos) {
		// 없는 패턴(음수 포함)은 도달 불가 값이다. 부호 없는 비교로 음수도 범위 밖으로 본다.
		if (Integer.compareUnsigned(pattern, minPatternRunningTimes.length) >= 0) {
			return Integer.MAX_VALUE / 2;
		}
		return minPatternRunningTimes[pattern][fromPos * stopsByPattern[pattern].length + toPos];
	}

	OutOfStationFootpath[] footpathsToStation(int station) {
		return (station >= 0 && station < footpathsByToStation.length) ? footpathsByToStation[station] : null;
	}

	Set<String> knownRouteLineIds() {
		return routeLineIds;
	}

	String routeBundleSha256() {
		return routeBundleSha256;
	}

	long generation() {
		return generation;
	}

	private static String requireSha256(String value) {
		Objects.requireNonNull(value, "routeBundleSha256 must not be null");
		if (!Sha256Hex.isLowercaseHex64(value)) {
			throw new IllegalArgumentException("routeBundleSha256 must be lowercase SHA-256");
		}
		return value;
	}

	int stationCount() {
		return stationIndex.size();
	}

	int lineCount() {
		return lineIndex.size();
	}

	int stationIndex(String stationId) {
		return stationIndex.getOrDefault(stationId, -1);
	}

	String stationId(int station) {
		return station >= 0 && station < stationIds.length ? stationIds[station] : null;
	}

	int lineIndex(String lineId) {
		return lineIndex.getOrDefault(lineId, -1);
	}

	boolean hasExplicitTransferRule(int station, int fromLine, int toLine) {
		return accessTransitions.hasExplicitTransferRule(station, fromLine, toLine);
	}

	int[] transitionIdsForEdge(String edgeId) {
		return accessTransitions.transitionIdsForEdge(edgeId);
	}

	int transferTransition(
		int station, int fromLine, int toLine, int profileBit, boolean ignoreBlocked, boolean requireVerifiedDistance,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		return accessTransitions.transfer(
			station, fromLine, toLine, profileBit, ignoreBlocked, requireVerifiedDistance, realtimeOverlay);
	}

	int transferTransition(
		int station, int fromLine, int toLine, int profileBit, boolean ignoreBlocked, boolean requireVerifiedDistance
	) {
		return transferTransition(station, fromLine, toLine, profileBit, ignoreBlocked, requireVerifiedDistance, null);
	}

	int transferTransition(int station, int fromLine, int toLine, int profileBit, boolean ignoreBlocked) {
		return transferTransition(station, fromLine, toLine, profileBit, ignoreBlocked, false, null);
	}

	int transitionDurationSeconds(int transition) {
		return accessTransitions.durationSeconds(transition);
	}

	int transitionDistanceMeters(int transition) {
		return accessTransitions.distanceMeters(transition);
	}

	boolean transitionMeasuredDurationPrimary(int transition) {
		return accessTransitions.measuredDurationPrimary(transition);
	}

	String transitionVerificationStatus(int transition) {
		return accessTransitions.verificationStatus(transition);
	}

	byte transitionWarningCodes(int transition, int profileBit, boolean ignoreBlocked) {
		return accessTransitions.warningCodes(transition, profileBit, ignoreBlocked);
	}

	/** #469 F1: 전환의 계단 접근 상태({@code STAIR_ACCESS_*}). */
	byte transitionStairAccess(int transition) {
		return accessTransitions.stairAccess(transition);
	}

	/** 계단 없음이 확정되지 않았으면(계단 확정 또는 미확정) true다(#469 F1). */
	boolean transitionIncludesStairs(int transition) {
		return accessTransitions.includesStairs(transition);
	}

	boolean transitionVerified(int transition) {
		return accessTransitions.verified(transition);
	}

	OutOfStationFootpath[] footpathsFromStation(int station) {
		return footpathsByFromStation[station];
	}

	OutOfStationFootpath[] footpathsToStationLine(int station, int line) {
		return footpathsByToStationLine[station * lineCount() + line];
	}

	boolean isOutOfStationTransition(int transition) {
		return accessTransitions.isOutOfStation(transition);
	}

	int selectTransition(
		int[] candidates,
		int profileBit,
		boolean ignoreBlocked,
		boolean requireVerifiedDistance
	) {
		return accessTransitions.select(candidates, profileBit, ignoreBlocked, requireVerifiedDistance);
	}

	int selectTransition(
		int[] candidates,
		int profileBit,
		boolean ignoreBlocked,
		boolean requireVerifiedDistance,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		return accessTransitions.select(
			candidates, profileBit, ignoreBlocked, requireVerifiedDistance, requireVerifiedDistance, realtimeOverlay);
	}

	int secondaryParetoTransition(
		int[] candidates,
		int primary,
		int profileBit,
		boolean requireVerifiedDistance,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		return accessTransitions.secondaryPareto(
			candidates, primary, profileBit, requireVerifiedDistance, realtimeOverlay);
	}

	boolean isParetoAlternativeTransition(int primary, int candidate, boolean requireVerifiedDistance) {
		return accessTransitions.isParetoAlternative(primary, candidate, requireVerifiedDistance);
	}

	int secondaryTransferTransition(
		int station,
		int fromLine,
		int toLine,
		int primary,
		int profileBit,
		boolean requireVerifiedDistance,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		return secondaryParetoTransition(
			transferTransitions(station, fromLine, toLine), primary, profileBit, requireVerifiedDistance, realtimeOverlay);
	}

	int[] transferTransitions(int station, int fromLine, int toLine) {
		return accessTransitions.transferCandidates(station, fromLine, toLine);
	}

	/** #469: 이 전환과 같은 환승(또는 같은 역 밖 보행)의 동선 후보 묶음(자신 포함). */
	int[] transitionGroup(int transition) {
		return accessTransitions.transitionGroup(transition);
	}

	int allocatedTransferSlotCount() {
		return accessTransitions.allocatedTransferSlotCount();
	}

	boolean isTransitionEligible(
		int transition,
		int profileBit,
		boolean ignoreBlocked,
		boolean requireVerifiedDistance,
		boolean requirePositiveDistance
	) {
		return accessTransitions.isEligible(
			transition, profileBit, ignoreBlocked, requireVerifiedDistance, requirePositiveDistance);
	}

	int unsupportedTransferCount() {
		return accessTransitions.unsupportedTransferCount();
	}

	boolean patternHasItx(int pattern) {
		return patternHasItx[pattern];
	}

	boolean patternAllItx(int pattern) {
		return patternAllItx[pattern];
	}

	boolean patternHasExpress(int pattern) {
		return patternHasExpress[pattern];
	}

	boolean patternAllExpress(int pattern) {
		return patternAllExpress[pattern];
	}

	List<AlightingCarDoor> selectAlightingCarDoors(
		String stationId, String lineId, String directionId, boolean nextIsTransfer, boolean stepFree
	) {
		return RaptorTimetableCompiler.selectAlightingCarDoors(
			carDoorHintsByStationLine, stationId, lineId, directionId, nextIsTransfer, stepFree);
	}

	// 공식 상·하행(up/down) 및 순환(inner/outer) trip만 대응한다. increasing/decreasing 등은 방향 근거가 없어 싣지 않는다.
	List<PlatformGap> platformGaps(
		String stationId, String lineId, String directionId
	) {
		String direction = RaptorTimetableCompiler.canonicalHintDirection(directionId);
		if (stationId == null || lineId == null || direction == null) {
			return List.of();
		}
		return platformGapsByKey.getOrDefault(
			new PlatformGapKey(stationId, lineId, direction),
			List.of());
	}

	String tripDirection(String tripId) {
		Integer idx = tripIndex.get(tripId);
		if (idx == null) return null;
		return tripDirections[idx];
	}

	/**
	 * #457: {@code serviceDate} 운행일에 {@code fromStationId -> toStationId} 구간을 같은 노선({@code lineId})으로
	 * 운행하는 후속 열차까지의 공식 배차 간격(초)을 반환한다. 후속 열차가 없으면 {@code null}(막차 연결)이다.
	 */
	Integer nextHeadwaySeconds(
		LocalDate serviceDate,
		String fromStationId,
		String toStationId,
		String lineId,
		int boardedDepartureSeconds,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		int fromStation = stationIndex(fromStationId);
		int toStation = stationIndex(toStationId);
		int lineIdx = lineIndex(lineId);
		if (fromStation < 0 || toStation < 0 || lineIdx < 0) {
			return null;
		}
		RaptorActiveServiceDay activeDay = activeServiceDay(serviceDate);
		int minHeadway = Integer.MAX_VALUE;
		for (int packed : stopOccurrences(fromStation)) {
			int pattern = packed >>> 16;
			int fromPos = packed & 0xFFFF;
			if (patternLine(pattern, fromPos) != lineIdx) {
				continue;
			}
			ScheduledTrip representative = patternRepresentative(pattern);
			if (!representative.allowsPickup(fromPos)) {
				continue;
			}
			int[] stops = stopsByPattern[pattern];
			boolean reachesToAfter = false;
			for (int pos = fromPos + 1; pos < stops.length; pos += 1) {
				if (stops[pos] == toStation && representative.allowsDropOff(pos)) {
					reachesToAfter = true;
					break;
				}
			}
			if (!reachesToAfter) {
				continue;
			}
			if (!realtimeOverlay.affectsPattern(pattern)) {
				RaptorActiveServiceDay.PatternTripTable table = activeDay.patternTripTable(pattern, stops.length);
				if (!table.isEmpty() && boardedDepartureSeconds < Integer.MAX_VALUE) {
					int nextSlot = table.earliestBoardableTripSlot(fromPos, boardedDepartureSeconds + 1);
					if (nextSlot >= 0) {
						minHeadway = Math.min(minHeadway, table.departureSeconds(fromPos, nextSlot) - boardedDepartureSeconds);
					}
				}
			} else {
				for (ScheduledTrip candidate : activeDay.tripsByPattern(pattern)) {
					int dep = realtimeOverlay.departureSeconds(candidate, fromPos);
					if (!realtimeOverlay.cancelled(candidate) && dep > boardedDepartureSeconds) {
						minHeadway = Math.min(minHeadway, dep - boardedDepartureSeconds);
					}
				}
			}
		}
		return minHeadway == Integer.MAX_VALUE ? null : minHeadway;
	}

	Set<String> coveredStationIds() {
		return stationIndex.keySet();
	}

	int routeCount() {
		return routeIndex.size();
	}

	int tripCount() {
		return tripIndex.size();
	}

	int routePatternCount() {
		return stopsByPattern.length;
	}

	/** 없는 패턴(음수 포함)은 {@code null}이다(#462 배열 전환 전 계약). */
	int[] stopsByPattern(int pattern) {
		return Integer.compareUnsigned(pattern, stopsByPattern.length) < 0 ? stopsByPattern[pattern] : null;
	}

	/** 유효한 패턴 번호({@code 0 <= pattern < routePatternCount()})의 정차역 배열을 반환한다. */
	int[] patternStops(int pattern) {
		return stopsByPattern[pattern];
	}

	int patternStopCount(int pattern) {
		return stopsByPattern[pattern].length;
	}

	/**
	 * 역이 나오는 (패턴, 위치) 쌍을 {@code (pattern << 16) | position}으로 패킹한 배열.
	 * 패턴 번호·위치 순이며 하한 Dijkstra 내부 루프용이다.
	 */
	int[] stopOccurrences(int station) {
		return stopOccurrences[station];
	}

	/**
	 * 역이 처음 등장하는 패턴·위치를 {@code (pattern << 16) | firstPosition}으로 패킹한 배열.
	 * {@link #patternsByStop(int)}와 1:1 순서를 가진다.
	 */
	int[] packedFirstPatternPosByStop(int station) {
		return Integer.compareUnsigned(station, packedFirstPatternPosByStop.length) < 0
			? packedFirstPatternPosByStop[station]
			: NO_PATTERNS;
	}

	int slotOfStopInPattern(int pattern, int position) {
		return slotOfStopInPattern[pattern][position];
	}

	/**
	 * 패턴의 위치 쌍별 최소 주행 시간({@code from * 정차 수 + to}). 내부 루프용이라 범위를 검사하지 않는다. 패턴
	 * 번호는 {@code [0, routePatternCount())} 안이어야 한다(없는 패턴의 도달 불가 값은 {@link #minPatternRunningTime}).
	 */
	int[] minPatternRunningTimes(int pattern) {
		return minPatternRunningTimes[pattern];
	}

	/**
	 * 패턴의 그 위치에서 타는 노선 색인. 같은 패턴의 모든 열차가 같은 값을 갖는다. 탐색 내부 루프용이라 범위를
	 * 검사하지 않는다. 패턴과 위치는 유효한 패턴의 정차 위치여야 한다.
	 */
	int patternLine(int pattern, int position) {
		return lineByPatternPosition[pattern][position];
	}

	/** 패턴의 모든 정차 위치가 동일한 유효 노선(색인 {@code >= 0})인지 반환한다. */
	boolean isSingleLinePattern(int pattern) {
		return singleLineByPattern[pattern];
	}

	/** 없는 역(음수 포함)은 빈 배열이다(#462 배열 전환 전 계약). */
	int[] patternsByStop(int station) {
		return Integer.compareUnsigned(station, patternsByStop.length) < 0 ? patternsByStop[station] : NO_PATTERNS;
	}

	ScheduledTrip scheduledTrip(int index) {
		return scheduledTrips.get(index);
	}

	ScheduledTrip scheduledTripAtPattern(RaptorActiveServiceDay serviceDay, int pattern, int tripOffset) {
		return Objects.requireNonNull(serviceDay, "serviceDay").tripsByPattern(pattern).get(tripOffset);
	}

	int uniqueScheduledTripIndex(String tripId) {
		int idx = scheduledTripIndexLookup(tripId);
		return idx >= 0 ? idx : -1;
	}

	/** {@code >=0}은 유일 열차 인덱스, {@code -1}은 없음, {@code -2}는 중복 tripId. */
	int scheduledTripIndexLookup(String tripId) {
		if (tripId == null) return -1;
		Integer idx = tripIndexById.get(tripId);
		return idx != null ? idx : -1;
	}

	List<StationDepartureOccurrence> stationDepartures(String stationId) {
		return departuresByStation().getOrDefault(stationId, List.of());
	}

	int patternOfScheduledTrip(int scheduledTripIndex) {
		return patternByScheduledTrip[scheduledTripIndex];
	}

	int routePatternTripLinkCount() {
		return tripsByPattern.stream().mapToInt(List::size).sum();
	}

	int scheduledTripCount() {
		return scheduledTrips.size();
	}

	int primitiveTimeArrayCount() {
		return Math.toIntExact(scheduledTrips.stream().filter(trip -> trip.times() != null).count());
	}

	RaptorActiveServiceDay activeServiceDay(LocalDate serviceDate) {
		ActiveDayEntry entry = activeServiceDays.get(serviceDate);
		if (entry != null) {
			entry.touch(activeDayAccessClock.incrementAndGet());
			return entry.day();
		}
		ActiveDayEntry created = activeServiceDays.computeIfAbsent(
			serviceDate,
			date -> new ActiveDayEntry(compileActiveServiceDay(date), activeDayAccessClock.incrementAndGet()));
		created.touch(activeDayAccessClock.incrementAndGet());
		evictOldestActiveServiceDaysIfNeeded();
		return created.day();
	}

	private void evictOldestActiveServiceDaysIfNeeded() {
		while (activeServiceDays.size() > ACTIVE_SERVICE_DAY_CACHE_SIZE) {
			activeServiceDays.entrySet().stream()
				.min(Comparator.comparingLong(entry -> entry.getValue().lastAccess()))
				.ifPresent(oldest -> activeServiceDays.remove(oldest.getKey()));
		}
	}

	private RaptorActiveServiceDay compileActiveServiceDay(LocalDate serviceDate) {
		int wordCount = (serviceCount + 63) >>> 6;
		long[] activeWords = new long[wordCount];
		DayCalendarEntry[] dayCalendars = calendarsByDayIndex[serviceDate.getDayOfWeek().ordinal()];
		for (DayCalendarEntry calendar : dayCalendars) {
			if (!serviceDate.isBefore(calendar.startDate()) && !serviceDate.isAfter(calendar.endDate())) {
				int s = calendar.serviceIndex();
				activeWords[s >>> 6] |= (1L << (s & 63));
			}
		}
		DateExceptionEntry[] dayExceptions = exceptionsByDateIndex.get(serviceDate);
		if (dayExceptions != null) {
			for (DateExceptionEntry exception : dayExceptions) {
				int s = exception.serviceIndex();
				long bit = 1L << (s & 63);
				if (exception.exceptionType() == 1) {
					activeWords[s >>> 6] |= bit;
				} else {
					activeWords[s >>> 6] &= ~bit;
				}
			}
		}
		List<ScheduledTrip> activeTrips = new ArrayList<>();
		for (int i = 0; i < scheduledTrips.size(); i += 1) {
			int s = serviceIndexByScheduledTrip[i];
			if ((activeWords[s >>> 6] & (1L << (s & 63))) != 0L) {
				activeTrips.add(scheduledTrips.get(i));
			}
		}
		List<List<ScheduledTrip>> activeTripsByPattern = new ArrayList<>(tripsByPattern.size());
		for (int pattern = 0; pattern < tripsByPattern.size(); pattern += 1) {
			List<ScheduledTrip> pTrips = tripsByPattern.get(pattern);
			int[] pServices = serviceIndicesByPattern[pattern];
			List<ScheduledTrip> matched = new ArrayList<>(pTrips.size());
			for (int i = 0; i < pTrips.size(); i += 1) {
				int s = pServices[i];
				if ((activeWords[s >>> 6] & (1L << (s & 63))) != 0L) {
					matched.add(pTrips.get(i));
				}
			}
			activeTripsByPattern.add(List.copyOf(matched));
		}
		return new RaptorActiveServiceDay(List.copyOf(activeTrips), List.copyOf(activeTripsByPattern));
	}

	int activeServiceDayCacheSize() {
		return activeServiceDays.size();
	}

	boolean isServiceDayCached(LocalDate serviceDate) {
		return activeServiceDays.containsKey(serviceDate);
	}

	int activeTripCount(LocalDate serviceDate) {
		return activeServiceDay(serviceDate).trips().size();
	}

	private record RidesBeforeKey(
		int origin,
		int accessProfileBit,
		boolean requiresVerifiedJourneyDistance,
		int maxTransfers
	) {
	}

	private static final class ActiveDayEntry {
		private final RaptorActiveServiceDay day;
		private final AtomicLong lastAccess;

		private ActiveDayEntry(RaptorActiveServiceDay day, long tick) {
			this.day = day;
			this.lastAccess = new AtomicLong(tick);
		}

		private RaptorActiveServiceDay day() {
			return day;
		}

		private long lastAccess() {
			return lastAccess.get();
		}

		private void touch(long tick) {
			lastAccess.lazySet(tick);
		}
	}

	record DayCalendarEntry(int serviceIndex, LocalDate startDate, LocalDate endDate) {
	}

	record DateExceptionEntry(int serviceIndex, int exceptionType) {
	}
}
