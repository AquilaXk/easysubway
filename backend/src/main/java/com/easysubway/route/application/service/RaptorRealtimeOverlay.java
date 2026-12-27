package com.easysubway.route.application.service;

import com.easysubway.route.application.service.RaptorTimetableModels.RealtimeEvidence;
import com.easysubway.route.application.service.RaptorTimetableModels.ScheduledTrip;
import java.util.Arrays;
import java.util.BitSet;
import java.util.Objects;

final class RaptorRealtimeOverlay {

	private static final long[] EMPTY_BITS = new long[0];
	private static final RaptorRealtimeOverlay EMPTY = new RaptorRealtimeOverlay(
		null, false, new int[0], new int[0], new int[0], null, null, new boolean[0], new RealtimeEvidence[0],
		new int[0], EMPTY_BITS);
	private final String version;
	private final boolean available;
	final int[] tripIndexes;
	final int[] arrivalDeltas;
	final int[] departureDeltas;
	final int[][] stopArrivalDeltas;
	final int[][] stopDepartureDeltas;
	final boolean[] cancelled;
	private final RealtimeEvidence[] evidence;
	private final int[] affectedPatterns;
	private final long[] affectedPatternBits;
	private final long[] blockedTransitionBits;
	private final boolean hasNegativeDurationDelta;

	RaptorRealtimeOverlay(
		String version,
		boolean available,
		int[] tripIndexes,
		int[] arrivalDeltas,
		int[] departureDeltas,
		boolean[] cancelled,
		RealtimeEvidence[] evidence,
		int[] affectedPatterns,
		BitSet blockedTransitions
	) {
		this(
			version,
			available,
			tripIndexes,
			arrivalDeltas,
			departureDeltas,
			null,
			null,
			cancelled,
			evidence,
			affectedPatterns,
			toBits(Objects.requireNonNull(blockedTransitions, "blockedTransitions"))
		);
	}

	RaptorRealtimeOverlay(
		String version,
		boolean available,
		int[] tripIndexes,
		int[] arrivalDeltas,
		int[] departureDeltas,
		int[][] stopArrivalDeltas,
		int[][] stopDepartureDeltas,
		boolean[] cancelled,
		RealtimeEvidence[] evidence,
		int[] affectedPatterns,
		BitSet blockedTransitions
	) {
		this(
			version,
			available,
			tripIndexes,
			arrivalDeltas,
			departureDeltas,
			stopArrivalDeltas,
			stopDepartureDeltas,
			cancelled,
			evidence,
			affectedPatterns,
			toBits(Objects.requireNonNull(blockedTransitions, "blockedTransitions"))
		);
	}

	private RaptorRealtimeOverlay(
		String version,
		boolean available,
		int[] tripIndexes,
		int[] arrivalDeltas,
		int[] departureDeltas,
		int[][] stopArrivalDeltas,
		int[][] stopDepartureDeltas,
		boolean[] cancelled,
		RealtimeEvidence[] evidence,
		int[] affectedPatterns,
		long[] blockedTransitionBits
	) {
		this.version = version;
		this.available = available;
		this.tripIndexes = tripIndexes;
		this.arrivalDeltas = arrivalDeltas;
		this.departureDeltas = departureDeltas;
		this.stopArrivalDeltas = stopArrivalDeltas;
		this.stopDepartureDeltas = stopDepartureDeltas;
		this.cancelled = cancelled;
		this.evidence = evidence;
		this.affectedPatterns = affectedPatterns;
		this.affectedPatternBits = buildPatternBits(affectedPatterns);
		this.blockedTransitionBits = blockedTransitionBits;
		this.hasNegativeDurationDelta = detectNegativeDurationDelta(
			tripIndexes.length, arrivalDeltas, departureDeltas, stopArrivalDeltas, stopDepartureDeltas, cancelled);
	}

	private static boolean detectNegativeDurationDelta(
		int count,
		int[] arrivalDeltas,
		int[] departureDeltas,
		int[][] stopArrivalDeltas,
		int[][] stopDepartureDeltas,
		boolean[] cancelled
	) {
		for (int i = 0; i < count; i += 1) {
			if (cancelled[i]) {
				continue;
			}
			int[] stopArr = stopArrivalDeltas == null ? null : stopArrivalDeltas[i];
			int[] stopDep = stopDepartureDeltas == null ? null : stopDepartureDeltas[i];
			if (stopArr != null && stopDep != null) {
				for (int s = 0; s < stopArr.length; s += 1) {
					if (stopArr[s] < stopDep[s] || (s + 1 < stopArr.length && stopArr[s + 1] < stopDep[s])) {
						return true;
					}
				}
			} else if (arrivalDeltas[i] < departureDeltas[i]) {
				return true;
			}
		}
		return false;
	}

	private static long[] toBits(BitSet bitSet) {
		return bitSet.isEmpty() ? EMPTY_BITS : bitSet.toLongArray();
	}

	private static long[] buildPatternBits(int[] patterns) {
		if (patterns == null || patterns.length == 0) {
			return EMPTY_BITS;
		}
		int maxPattern = -1;
		for (int pattern : patterns) {
			if (pattern > maxPattern) {
				maxPattern = pattern;
			}
		}
		if (maxPattern < 0) {
			return EMPTY_BITS;
		}
		long[] bits = new long[(maxPattern >>> 6) + 1];
		for (int pattern : patterns) {
			if (pattern >= 0) {
				bits[pattern >>> 6] |= (1L << pattern);
			}
		}
		return bits;
	}

	private static long[] orBits(long[] a, long[] b) {
		if (a.length == 0) {
			return b;
		}
		if (b.length == 0) {
			return a;
		}
		int maxLen = Math.max(a.length, b.length);
		long[] merged = new long[maxLen];
		System.arraycopy(a, 0, merged, 0, a.length);
		for (int i = 0; i < b.length; i += 1) {
			merged[i] |= b[i];
		}
		return merged;
	}

	static RaptorRealtimeOverlay empty() {
		return EMPTY;
	}

	static RaptorRealtimeOverlay emptyAvailable(String version) {
		if (version == null || version.isBlank()) {
			throw new IllegalArgumentException("realtime overlay version must not be blank");
		}
		return new RaptorRealtimeOverlay(
			version, true, new int[0], new int[0], new int[0], null, null, new boolean[0], new RealtimeEvidence[0],
			new int[0], EMPTY_BITS);
	}

	static RaptorRealtimeOverlay blockedOnly(BitSet blockedTransitions) {
		if (blockedTransitions == null || blockedTransitions.isEmpty()) {
			return EMPTY;
		}
		return new RaptorRealtimeOverlay(
			null, false, new int[0], new int[0], new int[0], null, null, new boolean[0], new RealtimeEvidence[0],
			new int[0], toBits(blockedTransitions));
	}

	static RaptorRealtimeOverlay combine(RaptorRealtimeOverlay a, RaptorRealtimeOverlay b) {
		if (a == null || (!a.available && a.isEmpty())) {
			return b != null ? b : EMPTY;
		}
		if (b == null || (!b.available && b.isEmpty())) {
			return a;
		}
		if (a == b) {
			return a;
		}
		if (a.tripIndexes.length > 0 && b.tripIndexes.length > 0) {
			throw new IllegalArgumentException(
				"Cannot combine two RealtimeOverlays that both carry trip updates");
		}
		long[] mergedBlocked = orBits(a.blockedTransitionBits, b.blockedTransitionBits);

		int[] mergedPatterns = a.affectedPatterns.length > 0 ? a.affectedPatterns : b.affectedPatterns;

		String version = a.version != null ? a.version : b.version;
		boolean fromA = a.tripIndexes.length > 0;
		int[] tripIndexes = fromA ? a.tripIndexes : b.tripIndexes;
		int[] arrivalDeltas = fromA ? a.arrivalDeltas : b.arrivalDeltas;
		int[] departureDeltas = fromA ? a.departureDeltas : b.departureDeltas;
		int[][] stopArrivalDeltas = fromA ? a.stopArrivalDeltas : b.stopArrivalDeltas;
		int[][] stopDepartureDeltas = fromA ? a.stopDepartureDeltas : b.stopDepartureDeltas;
		boolean[] cancelled = fromA ? a.cancelled : b.cancelled;
		RealtimeEvidence[] evidence = a.evidence.length > 0 ? a.evidence : b.evidence;

		return new RaptorRealtimeOverlay(
			version,
			a.available || b.available,
			tripIndexes,
			arrivalDeltas,
			departureDeltas,
			stopArrivalDeltas,
			stopDepartureDeltas,
			cancelled,
			evidence,
			mergedPatterns,
			mergedBlocked);
	}

	String version() {
		return version;
	}

	boolean available() {
		return available;
	}

	boolean isEmpty() {
		return tripIndexes.length == 0 && blockedTransitionBits.length == 0;
	}

	boolean hasBlockedTransitions() {
		return blockedTransitionBits.length != 0;
	}

	boolean hasNegativeDurationDelta() {
		return hasNegativeDurationDelta;
	}

	/** 이 overlay가 막는 전환 집합의 복사본. 역방향 탐색이 같은 차단 집합의 라벨끼리만 비교할 때 쓴다. */
	BitSet blockedTransitionsCopy() {
		return blockedTransitionBits.length == 0 ? new BitSet(0) : BitSet.valueOf(blockedTransitionBits);
	}

	boolean isTransitionBlocked(int transition) {
		if (blockedTransitionBits.length == 0 || transition < 0) {
			return false;
		}
		int word = transition >>> 6;
		return word < blockedTransitionBits.length && (blockedTransitionBits[word] & (1L << transition)) != 0L;
	}

	boolean affectsPattern(int pattern) {
		if (affectedPatternBits.length == 0 || pattern < 0) {
			return false;
		}
		int word = pattern >>> 6;
		return word < affectedPatternBits.length && (affectedPatternBits[word] & (1L << pattern)) != 0L;
	}

	int arrivalSeconds(ScheduledTrip trip, int stopIndex) {
		int entry = entry(trip.index());
		if (entry < 0) {
			return trip.arrivalSeconds(stopIndex);
		}
		int[] perStop = stopArrivalDeltas == null ? null : stopArrivalDeltas[entry];
		int delta = perStop != null ? perStop[stopIndex] : arrivalDeltas[entry];
		return Math.addExact(trip.arrivalSeconds(stopIndex), delta);
	}

	int departureSeconds(ScheduledTrip trip, int stopIndex) {
		int entry = entry(trip.index());
		if (entry < 0) {
			return trip.departureSeconds(stopIndex);
		}
		int[] perStop = stopDepartureDeltas == null ? null : stopDepartureDeltas[entry];
		int delta = perStop != null ? perStop[stopIndex] : departureDeltas[entry];
		return Math.addExact(trip.departureSeconds(stopIndex), delta);
	}

	boolean hasPerStopDeltas(ScheduledTrip trip) {
		int entry = entry(trip.index());
		return entry >= 0 && stopArrivalDeltas != null && stopArrivalDeltas[entry] != null;
	}

	boolean cancelled(ScheduledTrip trip) {
		int entry = entry(trip.index());
		return entry >= 0 && cancelled[entry];
	}

	RealtimeEvidence evidence(ScheduledTrip trip) {
		int entry = entry(trip.index());
		return entry < 0 || cancelled[entry] ? null : evidence[entry];
	}

	private int entry(int tripIndex) {
		return Arrays.binarySearch(tripIndexes, tripIndex);
	}
}
