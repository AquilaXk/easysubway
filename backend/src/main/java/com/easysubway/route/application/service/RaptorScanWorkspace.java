package com.easysubway.route.application.service;

import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.PARETO_LIMIT;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.PROPER_SUBMASK_MASK;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.PROPER_SUPERMASK_MASK;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.UNREACHED;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.WARNING_STATE_COUNT;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

final class RaptorScanWorkspace {

	private static final int LABEL_SLOT_COUNT = PARETO_LIMIT + 1;
	// 임의(휴리스틱) 값: 일반화 비용 c1 모드에서 도착역 후보를 보존하는 최대 상한(메모리·정렬 bounded).
	private static final int MAX_GENERALIZED_TARGET_CANDIDATES = 64;

	record TargetCandidate(
		int arrivalSeconds,
		int boardings,
		int trip,
		int boardStop,
		int alightStop,
		int accessTransition,
		int previousLabelSlot,
		byte warningBits
	) {}

	private int lineStateCount;
	private int[] stationLineOffsets = new int[0];
	private int[] stationLines = new int[0];
	private int[] stationSlotOffsets = new int[0];
	private int totalStationSlots;
	private int epoch = 0;
	int[] arrivalSeconds = new int[0];
	private byte[] reachedMaskByBase = new byte[0];
	private long[] parentTripAndStops = new long[0];
	private long[] parentLink = new long[0];
	byte[] warningBits = new byte[0];
	int[] markedStops = new int[0];
	int[] nextMarkedStops = new int[0];
	private long[] markedWords = new long[0];
	private long[] nextMarkedWords = new long[0];
	private int markedWordCount;
	int markedStopCount;
	int nextMarkedStopCount;
	long[] markedPatternWords = new long[0];
	int patternWordCount;
	int[] firstMarkedPosition = new int[0];
	int expandedRoutes;
	int expandedTrips;
	int expandedTransfers;
	final int[] bestTargetArrivalSeconds = new int[WARNING_STATE_COUNT];
	private int targetStation = -1;
	int[] lowerBounds = null;
	private boolean generalizedCostEnabled;
	private int generalizedCostStartSeconds;
	private int targetPruningSlackSeconds;
	private int[] slotCostC1 = new int[0];
	final List<TargetCandidate> generalizedTargetCandidates = new ArrayList<>();

	final int[] bagTripSlots = filledBagTripSlots();
	int bagActiveMask;
	/** #469: 경고 상태별 가장 빠른 대안 동선을 고를 때 쓰는 칸. */
	final int[] alternativeTransitions = new int[WARNING_STATE_COUNT];
	final int[] alternativeSeconds = new int[WARNING_STATE_COUNT];
	final int[] bagBoardPositions = new int[WARNING_STATE_COUNT];
	final int[] bagEarliestDepartureSeconds = new int[WARNING_STATE_COUNT];
	final int[] bagAccessTransitions = new int[WARNING_STATE_COUNT];
	final int[] bagReadySlots = new int[WARNING_STATE_COUNT];
	final byte[] bagWarningBits = new byte[WARNING_STATE_COUNT];

	int readyActiveMask;
	final int[] readyEarliestDepartureSeconds = new int[WARNING_STATE_COUNT];
	final int[] readyAccessTransitions = new int[WARNING_STATE_COUNT];
	final int[] readySlots = new int[WARNING_STATE_COUNT];
	final byte[] readyWarningBits = new byte[WARNING_STATE_COUNT];

	int rtActiveMask;
	final int[] rtBoardingPositions = new int[WARNING_STATE_COUNT];
	final int[] rtEarliestDepartureSeconds = new int[WARNING_STATE_COUNT];
	final int[] rtAccessTransitions = new int[WARNING_STATE_COUNT];
	final int[] rtReadySlots = new int[WARNING_STATE_COUNT];
	final byte[] rtWarningBits = new byte[WARNING_STATE_COUNT];

	void prepare(RaptorCompiledTimetable timetable) {
		prepareInternal(
			timetable.stationCount(),
			timetable.lineCount(),
			timetable.routePatternCount(),
			timetable.stationLineOffsetsDirect(),
			timetable.stationLinesDirect(),
			timetable.stationSlotOffsetsDirect(),
			timetable.totalStationSlots()
		);
	}

	void prepare(int requiredStationCount, int lineCount, int patternCount) {
		int[] offsets = new int[requiredStationCount + 1];
		int[] slotOffsets = new int[requiredStationCount + 1];
		int[] lines = new int[requiredStationCount * lineCount];
		for (int s = 0; s < requiredStationCount; s += 1) {
			offsets[s] = s * lineCount;
			slotOffsets[s] = s * (lineCount + 1);
			for (int l = 0; l < lineCount; l += 1) {
				lines[s * lineCount + l] = l;
			}
		}
		offsets[requiredStationCount] = requiredStationCount * lineCount;
		slotOffsets[requiredStationCount] = requiredStationCount * (lineCount + 1);
		prepareInternal(
			requiredStationCount,
			lineCount,
			patternCount,
			offsets,
			lines,
			slotOffsets,
			requiredStationCount * (lineCount + 1)
		);
	}

	private int[] touchedSlots = new int[0];
	private int touchedSlotCount;

	void recordTouchedSlot(int slot) {
		if (touchedSlotCount >= touchedSlots.length) {
			touchedSlots = Arrays.copyOf(touchedSlots, Math.max(32, touchedSlots.length * 2));
		}
		touchedSlots[touchedSlotCount++] = slot;
	}

	int touchedSlotCount() {
		return touchedSlotCount;
	}

	private static long packTripAndStops(int trip, int boardStop, int alightStop) {
		return ((long) trip << 32) | ((boardStop & 0xFFFFL) << 16) | (alightStop & 0xFFFFL);
	}

	private static int[] filledBagTripSlots() {
		int[] slots = new int[WARNING_STATE_COUNT];
		Arrays.fill(slots, -1);
		return slots;
	}

	private static long packParentLink(int accessTransition, int previousLabelSlot) {
		return ((long) accessTransition << 32) | (previousLabelSlot & 0xFFFFFFFFL);
	}

	int parentTrip(int slot) {
		return (int) (parentTripAndStops[slot] >>> 32);
	}

	int parentBoardStop(int slot) {
		int pos = (int) ((parentTripAndStops[slot] >>> 16) & 0xFFFFL);
		return pos == 0xFFFF ? -1 : pos;
	}

	int parentAlightStop(int slot) {
		int pos = (int) (parentTripAndStops[slot] & 0xFFFFL);
		return pos == 0xFFFF ? -1 : pos;
	}

	int parentAccessTransition(int slot) {
		return (int) (parentLink[slot] >>> 32);
	}

	int parentLabelSlot(int slot) {
		return (int) parentLink[slot];
	}

	boolean isReadyActive(int warningState) {
		return (readyActiveMask & (1 << warningState)) != 0;
	}

	void setReadyActive(int warningState, boolean active) {
		if (active) {
			readyActiveMask |= (1 << warningState);
		} else {
			readyActiveMask &= ~(1 << warningState);
		}
	}

	boolean isRtActive(int warningState) {
		return (rtActiveMask & (1 << warningState)) != 0;
	}

	void setRtActive(int warningState, boolean active) {
		if (active) {
			rtActiveMask |= (1 << warningState);
		} else {
			rtActiveMask &= ~(1 << warningState);
		}
	}

	boolean isNextMarked(int station) {
		return (nextMarkedWords[station >>> 6] & (1L << station)) != 0L;
	}

	private void prepareInternal(
		int requiredStationCount,
		int lineCount,
		int patternCount,
		int[] offsets,
		int[] lines,
		int[] slotOffsets,
		int totalSlots
	) {
		lineStateCount = Math.addExact(lineCount, 1);
		stationLineOffsets = offsets;
		stationLines = lines;
		stationSlotOffsets = slotOffsets;
		totalStationSlots = totalSlots;
		int labelSlots = Math.addExact(
			Math.multiplyExact(Math.multiplyExact(totalSlots, LABEL_SLOT_COUNT), WARNING_STATE_COUNT),
			WARNING_STATE_COUNT
		);
		int baseCount = labelSlots >>> 3;
		boolean bufferReallocated = false;
		if (arrivalSeconds.length < labelSlots) {
			arrivalSeconds = new int[labelSlots];
			reachedMaskByBase = new byte[baseCount];
			parentTripAndStops = new long[labelSlots];
			parentLink = new long[labelSlots];
			warningBits = new byte[labelSlots];
			bufferReallocated = true;
		}
		int requiredMarkedWords = (requiredStationCount + 63) >>> 6;
		markedWordCount = requiredMarkedWords;
		if (markedStops.length < requiredStationCount) {
			markedStops = new int[requiredStationCount];
			nextMarkedStops = new int[requiredStationCount];
		}
		if (markedWords.length < requiredMarkedWords) {
			markedWords = new long[requiredMarkedWords];
			nextMarkedWords = new long[requiredMarkedWords];
		}
		int requiredPatternWords = (patternCount + 63) >>> 6;
		patternWordCount = requiredPatternWords;
		if (markedPatternWords.length < requiredPatternWords) {
			markedPatternWords = new long[requiredPatternWords];
		}
		if (firstMarkedPosition.length < patternCount) {
			firstMarkedPosition = new int[patternCount];
		}
		epoch += 1;
		targetStation = -1;
		lowerBounds = null;
		generalizedCostEnabled = false;
		generalizedCostStartSeconds = 0;
		targetPruningSlackSeconds = 0;
		generalizedTargetCandidates.clear();
		Arrays.fill(bestTargetArrivalSeconds, 0, WARNING_STATE_COUNT, UNREACHED);

		if (bufferReallocated) {
			Arrays.fill(arrivalSeconds, 0, labelSlots, UNREACHED);
			Arrays.fill(reachedMaskByBase, 0, baseCount, (byte) 0);
			Arrays.fill(parentTripAndStops, 0, labelSlots, -1L);
			Arrays.fill(parentLink, 0, labelSlots, -1L);
			Arrays.fill(warningBits, 0, labelSlots, (byte) 0);
			touchedSlotCount = 0;
		} else if (touchedSlotCount > 0) {
			for (int i = 0; i < touchedSlotCount; i += 1) {
				int s = touchedSlots[i];
				arrivalSeconds[s] = UNREACHED;
				reachedMaskByBase[s >>> 3] = 0;
				parentTripAndStops[s] = -1L;
				parentLink[s] = -1L;
				warningBits[s] = (byte) 0;
			}
			touchedSlotCount = 0;
		}

		Arrays.fill(markedWords, 0, requiredMarkedWords, 0L);
		Arrays.fill(nextMarkedWords, 0, requiredMarkedWords, 0L);
		Arrays.fill(markedPatternWords, 0, requiredPatternWords, 0L);
		Arrays.fill(firstMarkedPosition, 0, patternCount, -1);
		clearBag();
		clearReady();
		clearRealtimeBag();
		markedStopCount = 0;
		nextMarkedStopCount = 0;
		expandedRoutes = 0;
		expandedTrips = 0;
		expandedTransfers = 0;
	}

	void clearBag() {
		bagActiveMask = 0;
	}

	void clearReady() {
		readyActiveMask = 0;
	}

	void clearRealtimeBag() {
		rtActiveMask = 0;
	}

	private void pruneSlot(int slot) {
		arrivalSeconds[slot] = UNREACHED;
		if (generalizedCostEnabled) {
			slotCostC1[slot] = UNREACHED;
		}
		reachedMaskByBase[slot >>> 3] &= (byte) ~(1 << (slot & 7));
		parentTripAndStops[slot] = -1L;
		parentLink[slot] = -1L;
		warningBits[slot] = 0;
	}

	void setArrivalSeconds(int slot, int arrival) {
		if (arrival == UNREACHED) {
			arrivalSeconds[slot] = UNREACHED;
			reachedMaskByBase[slot >>> 3] &= (byte) ~(1 << (slot & 7));
		} else {
			if (arrivalSeconds[slot] == UNREACHED) {
				recordTouchedSlot(slot);
			}
			arrivalSeconds[slot] = arrival;
			reachedMaskByBase[slot >>> 3] |= (byte) (1 << (slot & 7));
		}
	}

	void enforceStationFrontierCapacity(int boardings, int station, int incomingLine, int capacity) {
		int baseSlot = stationSlotBase(boardings, station, incomingLine);
		if (baseSlot >= 0) {
			enforceStationFrontierCapacityAtBase(baseSlot, capacity);
		}
	}

	private void enforceStationFrontierCapacityAtBase(int baseSlot, int capacity) {
		int mask = reachedMaskAtBase(baseSlot);
		int activeCount = Integer.bitCount(mask);
		while (activeCount > capacity) {
			int worstWarning = -1;
			int worstArrival = -1;
			int worstWarningCount = -1;
			for (int rem = mask; rem != 0; rem &= rem - 1) {
				int w = Integer.numberOfTrailingZeros(rem);
				int s = baseSlot + w;
				int arrival = arrivalSeconds[s];
				int wc = RaptorDestinationComposition.warningCount(warningBits[s]);
				if (worstWarning < 0
					|| arrival > worstArrival
					|| (arrival == worstArrival && (wc > worstWarningCount || (wc == worstWarningCount && w > worstWarning)))) {
					worstWarning = w;
					worstArrival = arrival;
					worstWarningCount = wc;
				}
			}
			pruneSlot(baseSlot + worstWarning);
			mask &= ~(1 << worstWarning);
			activeCount -= 1;
		}
	}

	void setTargetStation(int destination) {
		setTargetStation(destination, null);
	}

	void setTargetStation(int destination, int[] bounds) {
		targetStation = destination;
		lowerBounds = bounds;
	}

	void enableGeneralizedCost(int startSeconds) {
		generalizedCostEnabled = true;
		generalizedCostStartSeconds = startSeconds;
		targetPruningSlackSeconds = 0;
		generalizedTargetCandidates.clear();
		if (slotCostC1.length < arrivalSeconds.length) {
			slotCostC1 = new int[arrivalSeconds.length];
		}
		Arrays.fill(slotCostC1, 0, arrivalSeconds.length, UNREACHED);
	}

	int slotCostC1(int slot) {
		return generalizedCostEnabled ? slotCostC1[slot] : arrivalSeconds[slot];
	}

	boolean isDominatedByTarget(int station, int candidateArrivalSeconds, int candidateWarningState) {
		int lb = (lowerBounds != null && station >= 0 && station < lowerBounds.length) ? lowerBounds[station] : 0;
		long estimatedArrival = (long) candidateArrivalSeconds + lb;
		int slack = targetPruningSlackSeconds;
		int warningState = candidateWarningState;
		while (true) {
			int best = bestTargetArrivalSeconds[warningState];
			if (best != UNREACHED && (station == targetStation
				? (long) best + slack < candidateArrivalSeconds
				: (long) best + slack <= estimatedArrival)) {
				return true;
			}
			if (warningState == 0) {
				return false;
			}
			warningState = (warningState - 1) & candidateWarningState;
		}
	}

	boolean isTargetDominatingDeparture(int station, int earliestDepartureSeconds) {
		int lb = (lowerBounds != null && station >= 0 && station < lowerBounds.length) ? lowerBounds[station] : 0;
		long estimatedArrival = (long) earliestDepartureSeconds + lb;
		boolean anyTargetReached = false;
		for (int warningState = 0; warningState < WARNING_STATE_COUNT; warningState += 1) {
			int best = bestTargetArrivalSeconds[warningState];
			if (best != UNREACHED) {
				anyTargetReached = true;
				if (station == targetStation ? earliestDepartureSeconds <= best : estimatedArrival < best) {
					return false;
				}
			}
		}
		return anyTargetReached;
	}

	void markNext(int station) {
		int wordIndex = station >>> 6;
		long bit = 1L << station;
		if ((nextMarkedWords[wordIndex] & bit) == 0L) {
			nextMarkedWords[wordIndex] |= bit;
			nextMarkedStops[nextMarkedStopCount++] = station;
		}
	}

	int epoch() {
		return epoch;
	}

	int totalSlots() {
		return totalStationSlots * LABEL_SLOT_COUNT * WARNING_STATE_COUNT;
	}

	private int dummyUnreachedSlot(int warningState) {
		return totalStationSlots * LABEL_SLOT_COUNT * WARNING_STATE_COUNT + warningState;
	}

	int findStationSlot(int station, int incomingLine) {
		int localIndex;
		if (incomingLine == noIncomingLine()) {
			localIndex = stationLineOffsets[station + 1] - stationLineOffsets[station];
		} else {
			localIndex = -1;
			int start = stationLineOffsets[station];
			int end = stationLineOffsets[station + 1];
			for (int i = start; i < end; i += 1) {
				if (stationLines[i] == incomingLine) {
					localIndex = i - start;
					break;
				}
			}
			if (localIndex < 0) {
				return -1;
			}
		}
		return stationSlotOffsets[station] + localIndex;
	}

	int stationSlotBase(int boardings, int station, int incomingLine) {
		int stationSlot = findStationSlot(station, incomingLine);
		return stationSlot < 0 ? -1 : (stationSlot * LABEL_SLOT_COUNT + boardings) * WARNING_STATE_COUNT;
	}

	int reachedMaskAtBase(int baseSlot) {
		return reachedMaskByBase[baseSlot >>> 3] & 0xFF;
	}

	boolean hasReachedAtBase(int baseSlot) {
		return reachedMaskByBase[baseSlot >>> 3] != 0;
	}

	int slot(int boardings, int station, int incomingLine, int warningState) {
		int stationSlot = findStationSlot(station, incomingLine);
		if (stationSlot < 0) {
			return dummyUnreachedSlot(warningState);
		}
		return (stationSlot * LABEL_SLOT_COUNT + boardings) * WARNING_STATE_COUNT + warningState;
	}

	int baseSlotForLocalIncomingLine(
		RaptorCompiledTimetable timetable,
		int boardings,
		int station,
		int localLineIndex,
		int incomingLine
	) {
		if (stationLines == timetable.stationLinesDirect()) {
			int stationSlot = stationSlotOffsets[station] + localLineIndex;
			return (stationSlot * LABEL_SLOT_COUNT + boardings) * WARNING_STATE_COUNT;
		}
		return slot(boardings, station, incomingLine, 0);
	}

	int noIncomingLine() {
		return lineStateCount - 1;
	}

	private void mark(int station) {
		int wordIndex = station >>> 6;
		long bit = 1L << station;
		if ((markedWords[wordIndex] & bit) == 0L) {
			markedWords[wordIndex] |= bit;
			markedStops[markedStopCount++] = station;
		}
	}

	boolean improveOrigin(int origin, int readyAtSeconds) {
		int slot = slot(0, origin, noIncomingLine(), 0);
		if (arrivalSeconds[slot] <= readyAtSeconds) {
			return false;
		}
		if (arrivalSeconds[slot] == UNREACHED) {
			recordTouchedSlot(slot);
		}
		arrivalSeconds[slot] = readyAtSeconds;
		if (generalizedCostEnabled) {
			slotCostC1[slot] = readyAtSeconds;
		}
		reachedMaskByBase[slot >>> 3] |= (byte) (1 << (slot & 7));
		mark(origin);
		return true;
	}

	void relax(
		int station,
		int boardings,
		int incomingLine,
		int candidateArrivalSeconds,
		int trip,
		int boardStop,
		int alightStop,
		int accessTransition,
		int previousLabelSlot,
		byte accumulatedWarnings
	) {
		relaxAtStationSlot(
			station,
			findStationSlot(station, incomingLine),
			boardings,
			candidateArrivalSeconds,
			trip,
			boardStop,
			alightStop,
			accessTransition,
			previousLabelSlot,
			accumulatedWarnings
		);
	}

	void relaxAtStationSlot(
		int station,
		int stationSlot,
		int boardings,
		int candidateArrivalSeconds,
		int trip,
		int boardStop,
		int alightStop,
		int accessTransition,
		int previousLabelSlot,
		byte accumulatedWarnings
	) {
		int candidateWarningState = Byte.toUnsignedInt(accumulatedWarnings);
		if (isDominatedByTarget(station, candidateArrivalSeconds, candidateWarningState)) {
			return;
		}
		if (station == targetStation) {
			if (candidateArrivalSeconds < bestTargetArrivalSeconds[candidateWarningState]) {
				bestTargetArrivalSeconds[candidateWarningState] = candidateArrivalSeconds;
			}
			for (int rem = PROPER_SUPERMASK_MASK[candidateWarningState]; rem != 0; rem &= rem - 1) {
				int w = Integer.numberOfTrailingZeros(rem);
				if (candidateArrivalSeconds < bestTargetArrivalSeconds[w]) {
					bestTargetArrivalSeconds[w] = candidateArrivalSeconds;
				}
			}
		}
		if (stationSlot < 0) {
			return;
		}
		int candidateBase = (stationSlot * LABEL_SLOT_COUNT + boardings) * WARNING_STATE_COUNT;
		int candidateSlot = candidateBase + candidateWarningState;
		if (candidateSlot >= totalSlots()) {
			return;
		}
		int existingArrivalSeconds = arrivalSeconds[candidateSlot];
		if (existingArrivalSeconds < candidateArrivalSeconds) {
			return;
		}
		if (existingArrivalSeconds == candidateArrivalSeconds) {
			long existingMeta = parentTripAndStops[candidateSlot];
			int existingTrip = (int) (existingMeta >>> 32);
			int existingBoard = ((int) ((existingMeta >>> 16) & 0xFFFFL));
			if (existingBoard == 0xFFFF) {
				existingBoard = -1;
			}
			if (existingTrip < trip || (existingTrip == trip && existingBoard <= boardStop)) {
				return;
			}
		}
		int subMask = PROPER_SUBMASK_MASK[candidateWarningState];
		int candidateReached = reachedMaskAtBase(candidateBase);
		for (int rem = candidateReached & subMask; rem != 0; rem &= rem - 1) {
			int w = Integer.numberOfTrailingZeros(rem);
			if (arrivalSeconds[candidateBase + w] <= candidateArrivalSeconds) {
				return;
			}
		}
		int selfOrSubMask = subMask | (1 << candidateWarningState);
		for (int fewerBoardings = 0; fewerBoardings < boardings; fewerBoardings += 1) {
			int fewerBase = (stationSlot * LABEL_SLOT_COUNT + fewerBoardings) * WARNING_STATE_COUNT;
			for (int rem = reachedMaskAtBase(fewerBase) & selfOrSubMask; rem != 0; rem &= rem - 1) {
				int w = Integer.numberOfTrailingZeros(rem);
				if (arrivalSeconds[fewerBase + w] <= candidateArrivalSeconds) {
					return;
				}
			}
		}
		for (int rem = candidateReached & PROPER_SUPERMASK_MASK[candidateWarningState]; rem != 0; rem &= rem - 1) {
			int warningState = Integer.numberOfTrailingZeros(rem);
			int supSlot = candidateBase + warningState;
			if (candidateArrivalSeconds <= arrivalSeconds[supSlot]) {
				pruneSlot(supSlot);
			}
		}
		if (existingArrivalSeconds == UNREACHED) {
			recordTouchedSlot(candidateSlot);
		}
		arrivalSeconds[candidateSlot] = candidateArrivalSeconds;
		reachedMaskByBase[candidateSlot >>> 3] |= (byte) (1 << (candidateSlot & 7));
		parentTripAndStops[candidateSlot] = packTripAndStops(trip, boardStop, alightStop);
		parentLink[candidateSlot] = packParentLink(accessTransition, previousLabelSlot);
		warningBits[candidateSlot] = accumulatedWarnings;
		enforceStationFrontierCapacityAtBase(candidateBase, PARETO_LIMIT);
		markNext(station);
	}

	void relaxAtStationSlotWithCost(
		int station,
		int stationSlot,
		int boardings,
		int candidateArrivalSeconds,
		int candidateCostC1,
		int trip,
		int boardStop,
		int alightStop,
		int accessTransition,
		int previousLabelSlot,
		byte accumulatedWarnings
	) {
		int candidateWarningState = Byte.toUnsignedInt(accumulatedWarnings);
		if (isDominatedByTarget(station, candidateArrivalSeconds, candidateWarningState)) {
			return;
		}
		if (station == targetStation) {
			if (candidateArrivalSeconds < bestTargetArrivalSeconds[candidateWarningState]) {
				bestTargetArrivalSeconds[candidateWarningState] = candidateArrivalSeconds;
				targetPruningSlackSeconds = RaptorGeneralizedCost.targetPruningSlackSeconds(
					candidateArrivalSeconds, generalizedCostStartSeconds);
			}
			for (int rem = PROPER_SUPERMASK_MASK[candidateWarningState]; rem != 0; rem &= rem - 1) {
				int w = Integer.numberOfTrailingZeros(rem);
				if (candidateArrivalSeconds < bestTargetArrivalSeconds[w]) {
					bestTargetArrivalSeconds[w] = candidateArrivalSeconds;
				}
			}
			if (generalizedTargetCandidates.size() < MAX_GENERALIZED_TARGET_CANDIDATES) {
				generalizedTargetCandidates.add(new TargetCandidate(
					candidateArrivalSeconds, boardings, trip, boardStop, alightStop,
					accessTransition, previousLabelSlot, accumulatedWarnings));
			}
		}
		if (stationSlot < 0) {
			return;
		}
		int candidateBase = (stationSlot * LABEL_SLOT_COUNT + boardings) * WARNING_STATE_COUNT;
		int candidateSlot = candidateBase + candidateWarningState;
		if (candidateSlot >= totalSlots()) {
			return;
		}
		int existingCostC1 = slotCostC1[candidateSlot];
		if (existingCostC1 < candidateCostC1
			|| (existingCostC1 == candidateCostC1 && arrivalSeconds[candidateSlot] <= candidateArrivalSeconds)) {
			return;
		}
		if (arrivalSeconds[candidateSlot] == UNREACHED) {
			recordTouchedSlot(candidateSlot);
		}
		arrivalSeconds[candidateSlot] = candidateArrivalSeconds;
		slotCostC1[candidateSlot] = candidateCostC1;
		reachedMaskByBase[candidateSlot >>> 3] |= (byte) (1 << (candidateSlot & 7));
		parentTripAndStops[candidateSlot] = packTripAndStops(trip, boardStop, alightStop);
		parentLink[candidateSlot] = packParentLink(accessTransition, previousLabelSlot);
		warningBits[candidateSlot] = accumulatedWarnings;
		enforceStationFrontierCapacityAtBase(candidateBase, PARETO_LIMIT);
		markNext(station);
	}

	void finishRound() {
		Arrays.fill(markedWords, 0, markedWordCount, 0L);
		int[] oldMarkedStops = markedStops;
		markedStops = nextMarkedStops;
		nextMarkedStops = oldMarkedStops;
		long[] oldMarkedWords = markedWords;
		markedWords = nextMarkedWords;
		nextMarkedWords = oldMarkedWords;
		markedStopCount = nextMarkedStopCount;
		nextMarkedStopCount = 0;
	}
}
