package com.easysubway.route.application.service;

import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitStopTime;
import com.easysubway.route.application.service.RaptorTimetableModels.BoardingStop;
import com.easysubway.route.application.service.RaptorTimetableModels.ScheduledTrip;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReferenceArray;

final class RaptorActiveServiceDay {

	private final List<ScheduledTrip> trips;
	private final List<List<ScheduledTrip>> tripsByPattern;
	private final AtomicReferenceArray<PatternTripTable> patternTripTables;
	private final long[] activeTripWords;
	private volatile Map<String, List<BoardingStop>> boardingsByStation; // NOSONAR java:S3077 -- DCL publishes unmodifiable Map.copyOf snapshot

	RaptorActiveServiceDay(List<ScheduledTrip> trips, List<List<ScheduledTrip>> tripsByPattern) {
		this.trips = List.copyOf(trips);
		this.tripsByPattern = tripsByPattern;
		this.patternTripTables = new AtomicReferenceArray<>(tripsByPattern.size());
		int maxTripIdx = 0;
		for (ScheduledTrip trip : trips) {
			if (trip.index() > maxTripIdx) maxTripIdx = trip.index();
		}
		long[] words = new long[(maxTripIdx + 64) >>> 6];
		for (ScheduledTrip trip : trips) {
			int idx = trip.index();
			words[idx >>> 6] |= (1L << (idx & 63));
		}
		this.activeTripWords = words;
	}

	boolean hasTrip(int tripIndex) {
		int wordIdx = tripIndex >>> 6;
		return wordIdx < activeTripWords.length && (activeTripWords[wordIdx] & (1L << (tripIndex & 63))) != 0L;
	}

	List<ScheduledTrip> trips() {
		return trips;
	}

	/** 없는 패턴(음수 포함)은 빈 목록이다(#462 배열 전환 전 계약). */
	List<ScheduledTrip> tripsByPattern(int pattern) {
		return Integer.compareUnsigned(pattern, tripsByPattern.size()) < 0 ? tripsByPattern.get(pattern) : List.of();
	}

	PatternTripTable patternTripTable(int pattern, int stopCount) {
		if (Integer.compareUnsigned(pattern, tripsByPattern.size()) >= 0) {
			return PatternTripTable.EMPTY;
		}
		PatternTripTable table = patternTripTables.get(pattern);
		if (table == null) {
			List<ScheduledTrip> patternTrips = tripsByPattern.get(pattern);
			PatternTripTable created = patternTrips.isEmpty()
				? PatternTripTable.EMPTY
				: PatternTripTable.from(patternTrips, stopCount);
			table = patternTripTables.compareAndSet(pattern, null, created)
				? created
				: patternTripTables.get(pattern);
		}
		return table;
	}

	/** 컴파일 시간표의 패턴 수. 비운행 패턴도 빈 목록으로 칸을 갖는다. */
	int patternCount() {
		return tripsByPattern.size();
	}

	int routePatternTripLinkCount() {
		return tripsByPattern.stream()
			.mapToInt(List::size)
			.sum();
	}

	boolean boardingIndexInitialized() {
		return boardingsByStation != null;
	}

	Map<String, List<BoardingStop>> boardingsByStation() {
		Map<String, List<BoardingStop>> snapshot = boardingsByStation;
		if (snapshot != null) {
			return snapshot;
		}
		synchronized (this) {
			snapshot = boardingsByStation;
			if (snapshot == null) {
				snapshot = RaptorTimetableCompiler.boardingsByStation(trips);
				boardingsByStation = snapshot;
			}
			return snapshot;
		}
	}

	static final class PatternTripTable {
		static final PatternTripTable EMPTY = new PatternTripTable(
			0, 0, new int[0], new int[0], new int[0], new long[0], new long[0]);

		private final int tripCount;
		private final int stopCount;
		private final int[] tripIndices;
		private final int[] departureSeconds;
		private final int[] arrivalSeconds;
		private final long[] pickupAllowedWords;
		private final long[] dropOffAllowedWords;

		private PatternTripTable(
			int tripCount,
			int stopCount,
			int[] tripIndices,
			int[] departureSeconds,
			int[] arrivalSeconds,
			long[] pickupAllowedWords,
			long[] dropOffAllowedWords
		) {
			this.tripCount = tripCount;
			this.stopCount = stopCount;
			this.tripIndices = tripIndices;
			this.departureSeconds = departureSeconds;
			this.arrivalSeconds = arrivalSeconds;
			this.pickupAllowedWords = pickupAllowedWords;
			this.dropOffAllowedWords = dropOffAllowedWords;
		}

		static PatternTripTable from(List<ScheduledTrip> trips, int stopCount) {
			int tripCount = trips.size();
			if (tripCount == 0 || stopCount <= 0) {
				return EMPTY;
			}
			int totalCells = Math.multiplyExact(stopCount, tripCount);
			int[] tripIndices = new int[tripCount];
			int[] departures = new int[totalCells];
			int[] arrivals = new int[totalCells];
			int wordCount = (totalCells + 63) >>> 6;
			long[] pickupWords = new long[wordCount];
			long[] dropOffWords = new long[wordCount];
			for (int t = 0; t < tripCount; t += 1) {
				ScheduledTrip trip = trips.get(t);
				tripIndices[t] = trip.index();
				for (int s = 0; s < stopCount; s += 1) {
					int cell = s * tripCount + t;
					departures[cell] = trip.departureSeconds(s);
					arrivals[cell] = trip.arrivalSeconds(s);
					if (trip.allowsPickup(s)) {
						pickupWords[cell >>> 6] |= (1L << cell);
					}
					if (trip.allowsDropOff(s)) {
						dropOffWords[cell >>> 6] |= (1L << cell);
					}
				}
			}
			return new PatternTripTable(
				tripCount, stopCount, tripIndices, departures, arrivals, pickupWords, dropOffWords);
		}

		boolean isEmpty() {
			return tripCount == 0;
		}

		int tripIndex(int tripSlot) {
			return tripIndices[tripSlot];
		}

		int departureSeconds(int stopPosition, int tripSlot) {
			return departureSeconds[stopPosition * tripCount + tripSlot];
		}

		int arrivalSeconds(int stopPosition, int tripSlot) {
			return arrivalSeconds[stopPosition * tripCount + tripSlot];
		}

		boolean allowsPickup(int stopPosition, int tripSlot) {
			int cell = stopPosition * tripCount + tripSlot;
			return (pickupAllowedWords[cell >>> 6] & (1L << cell)) != 0L;
		}

		boolean allowsDropOff(int stopPosition, int tripSlot) {
			int cell = stopPosition * tripCount + tripSlot;
			return (dropOffAllowedWords[cell >>> 6] & (1L << cell)) != 0L;
		}

		int earliestBoardableTripSlot(int stopPosition, int earliestDepartureSeconds) {
			return earliestBoardableTripSlot(stopPosition, earliestDepartureSeconds, tripCount);
		}

		int earliestBoardableTripSlot(int stopPosition, int earliestDepartureSeconds, int highBound) {
			int base = stopPosition * tripCount;
			int low = 0;
			int high = highBound;
			int[] deps = departureSeconds;
			while (low < high) {
				int middle = (low + high) >>> 1;
				if (deps[base + middle] < earliestDepartureSeconds) {
					low = middle + 1;
				} else {
					high = middle;
				}
			}
			long[] pickup = pickupAllowedWords;
			while (low < tripCount) {
				int cell = base + low;
				if ((pickup[cell >>> 6] & (1L << cell)) != 0L) {
					return low;
				}
				low += 1;
			}
			return -1;
		}
	}

	static final class PrimitiveTripTimes {

		private final int[] arrivalSeconds;
		private final int[] departureSeconds;
		private final byte[] pickupTypes;
		private final byte[] dropOffTypes;

		PrimitiveTripTimes(List<TransitStopTime> stopTimes, byte[] pickupTypes, byte[] dropOffTypes) {
			int size = stopTimes.size();
			arrivalSeconds = new int[size];
			departureSeconds = new int[size];
			for (int index = 0; index < size; index += 1) {
				TransitStopTime stopTime = stopTimes.get(index);
				arrivalSeconds[index] = stopTime.arrivalSeconds();
				departureSeconds[index] = stopTime.departureSeconds();
			}
			this.pickupTypes = pickupTypes;
			this.dropOffTypes = dropOffTypes;
		}

		private PrimitiveTripTimes(
			int[] arrivalSeconds,
			int[] departureSeconds,
			byte[] pickupTypes,
			byte[] dropOffTypes
		) {
			this.arrivalSeconds = arrivalSeconds;
			this.departureSeconds = departureSeconds;
			this.pickupTypes = pickupTypes;
			this.dropOffTypes = dropOffTypes;
		}

		static PrimitiveTripTimes shifted(
			List<TransitStopTime> stopTimes,
			int offsetSeconds,
			byte[] pickupTypes,
			byte[] dropOffTypes
		) {
			int size = stopTimes.size();
			int[] arrivals = new int[size];
			int[] departures = new int[size];
			int limit = com.easysubway.route.application.port.out.LoadRouteTimetablePort.SERVICE_DAY_SECONDS_LIMIT_EXCLUSIVE;
			for (int index = 0; index < size; index += 1) {
				TransitStopTime stopTime = stopTimes.get(index);
				int arr = stopTime.arrivalSeconds() + offsetSeconds;
				int dep = stopTime.departureSeconds() + offsetSeconds;
				if (arr < 0 || dep < 0 || arr >= limit || dep >= limit) {
					return null;
				}
				arrivals[index] = arr;
				departures[index] = dep;
			}
			return new PrimitiveTripTimes(arrivals, departures, pickupTypes, dropOffTypes);
		}

		int stopCount() {
			return arrivalSeconds.length;
		}

		int arrivalSeconds(int stopIndex) {
			return arrivalSeconds[stopIndex];
		}

		int departureSeconds(int stopIndex) {
			return departureSeconds[stopIndex];
		}

		int[] arrivalSecondsDirect() {
			return arrivalSeconds;
		}

		int[] departureSecondsDirect() {
			return departureSeconds;
		}

		int pickupType(int stopIndex) {
			return pickupTypes[stopIndex];
		}

		int dropOffType(int stopIndex) {
			return dropOffTypes[stopIndex];
		}

		boolean allowsPickup(int stopIndex) {
			return pickupTypes[stopIndex] != 1;
		}

		boolean allowsDropOff(int stopIndex) {
			return dropOffTypes[stopIndex] != 1;
		}
	}
}
