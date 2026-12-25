package com.easysubway.route.application.service;

import com.easysubway.journey.application.JourneyProfileRaptorPort;
import com.easysubway.route.application.service.RaptorProfileTripIndex.ProfileDatedTrip;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.Objects;

final class RaptorProfileLabelPool {
	static final int NO_TRANSFER_SLACK = Integer.MAX_VALUE;

	static int encodeSlack(JourneyProfileRaptorPort.ConnectionSlack s) {
		if (s == null) {
			return NO_TRANSFER_SLACK;
		}
		return switch (s) {
			case JourneyProfileRaptorPort.NoTransfer ignored -> NO_TRANSFER_SLACK;
			case JourneyProfileRaptorPort.MinimumTransferSeconds m -> {
				long sec = m.seconds();
				if (sec >= NO_TRANSFER_SLACK) {
					throw new IllegalStateException("transfer slack exceeds max representation: " + sec);
				}
				yield (int) sec;
			}
		};
	}

	private static final String[] EMPTY_STRINGS = new String[0];
	private int capacity;
	private int size;

	int[] startSeconds;
	int[] arrivalSeconds;
	int[] boardings;
	int[] station;
	int[] incomingLine;
	byte[] warningBits;
	int[] accessSeconds;
	int[] accessDistanceMeters;
	int[] stairBurden;
	int[] slackSeconds;
	int[] parentIndex;
	int[] tripIndex;
	int[] stopIndices;
	int[] transition;
	LocalDate[] serviceDate;
	ProfileDatedTrip[] trip;
	String[] traceKeys = EMPTY_STRINGS;

	RaptorProfileLabelPool(int initialCapacity) {
		this.capacity = Math.max(1, initialCapacity);
		this.size = 0;
		initArrays(this.capacity);
	}

	private void initArrays(int cap) {
		startSeconds = new int[cap];
		arrivalSeconds = new int[cap];
		boardings = new int[cap];
		station = new int[cap];
		incomingLine = new int[cap];
		warningBits = new byte[cap];
		accessSeconds = new int[cap];
		accessDistanceMeters = new int[cap];
		stairBurden = new int[cap];
		slackSeconds = new int[cap];
		parentIndex = new int[cap];
		tripIndex = new int[cap];
		stopIndices = new int[cap];
		transition = new int[cap];
		serviceDate = new LocalDate[cap];
		trip = new ProfileDatedTrip[cap];
	}

	private void ensureCapacity(int minCapacity) {
		if (minCapacity <= capacity) {
			return;
		}
		int newCap = Math.max(minCapacity, capacity * 2);
		startSeconds = Arrays.copyOf(startSeconds, newCap);
		arrivalSeconds = Arrays.copyOf(arrivalSeconds, newCap);
		boardings = Arrays.copyOf(boardings, newCap);
		station = Arrays.copyOf(station, newCap);
		incomingLine = Arrays.copyOf(incomingLine, newCap);
		warningBits = Arrays.copyOf(warningBits, newCap);
		accessSeconds = Arrays.copyOf(accessSeconds, newCap);
		accessDistanceMeters = Arrays.copyOf(accessDistanceMeters, newCap);
		stairBurden = Arrays.copyOf(stairBurden, newCap);
		slackSeconds = Arrays.copyOf(slackSeconds, newCap);
		parentIndex = Arrays.copyOf(parentIndex, newCap);
		tripIndex = Arrays.copyOf(tripIndex, newCap);
		stopIndices = Arrays.copyOf(stopIndices, newCap);
		transition = Arrays.copyOf(transition, newCap);
		serviceDate = Arrays.copyOf(serviceDate, newCap);
		trip = Arrays.copyOf(trip, newCap);
		if (traceKeys.length != 0) {
			traceKeys = Arrays.copyOf(traceKeys, newCap);
		}
		capacity = newCap;
	}

	private static int packStops(int fromStop, int toStop) {
		return ((fromStop & 0xFFFF) << 16) | (toStop & 0xFFFF);
	}

	int fromStopIndex(int idx) {
		return stopIndices[idx] >> 16;
	}

	int toStopIndex(int idx) {
		return (short) stopIndices[idx];
	}

	int allocate(
		int start,
		int arrival,
		int boardingsCount,
		int stationIndex,
		int lineIndex,
		byte warnings,
		int accessSec,
		int accessMeters,
		int stairs,
		int slack,
		int parent,
		int tripIdx,
		int fromStop,
		int toStop,
		int trans,
		LocalDate date,
		ProfileDatedTrip datedTrip,
		JourneyProfileRaptorPort.ConnectionSlack slackObj
	) {
		ensureCapacity(size + 1);
		int idx = size++;
		startSeconds[idx] = start;
		arrivalSeconds[idx] = arrival;
		boardings[idx] = boardingsCount;
		station[idx] = stationIndex;
		incomingLine[idx] = lineIndex;
		warningBits[idx] = warnings;
		accessSeconds[idx] = accessSec;
		accessDistanceMeters[idx] = accessMeters;
		stairBurden[idx] = stairs;
		slackSeconds[idx] = slackObj != null ? encodeSlack(slackObj) : slack;
		parentIndex[idx] = parent;
		tripIndex[idx] = datedTrip != null && datedTrip.scheduledTrip() != null ? datedTrip.scheduledTrip().index() : tripIdx;
		stopIndices[idx] = packStops(fromStop, toStop);
		transition[idx] = trans;
		serviceDate[idx] = datedTrip != null && datedTrip.nativeServiceDate() != null ? datedTrip.nativeServiceDate() : date;
		trip[idx] = datedTrip;
		if (traceKeys.length != 0) {
			traceKeys[idx] = null;
		}
		return idx;
	}

	int allocate(
		int start,
		int arrival,
		int boardingsCount,
		int stationIndex,
		int lineIndex,
		byte warnings,
		int accessSec,
		int accessMeters,
		int stairs,
		int slack,
		int parent,
		int tripIdx,
		int fromStop,
		int toStop,
		int trans,
		LocalDate date,
		ProfileDatedTrip datedTrip
	) {
		return allocate(start, arrival, boardingsCount, stationIndex, lineIndex, warnings,
			accessSec, accessMeters, stairs, slack, parent, tripIdx, fromStop, toStop, trans, date, datedTrip, null);
	}

	private static boolean dominatesVector(
		int lArrival,
		int lBoardings,
		int lAccessSec,
		int lAccessMeters,
		int lStairs,
		int lSlack,
		byte lWarnings,
		int rArrival,
		int rBoardings,
		int rAccessSec,
		int rAccessMeters,
		int rStairs,
		int rSlack,
		byte rWarnings
	) {
		return lArrival <= rArrival
			&& lAccessSec <= rAccessSec
			&& lAccessMeters <= rAccessMeters
			&& lStairs <= rStairs
			&& lSlack >= rSlack
			&& lBoardings <= rBoardings
			&& (lWarnings & rWarnings) == lWarnings
			&& (lArrival < rArrival
				|| lAccessSec < rAccessSec
				|| lAccessMeters < rAccessMeters
				|| lStairs < rStairs
				|| lSlack > rSlack
				|| lBoardings < rBoardings
				|| lWarnings != rWarnings);
	}

	static boolean dominatesCandidate(
		RaptorProfileLabelPool pool,
		int existing,
		int rArrival,
		int rBoardings,
		int rAccessSec,
		int rAccessMeters,
		int rStairs,
		int rSlack,
		byte rWarnings
	) {
		return dominatesVector(
			pool.arrivalSeconds[existing],
			pool.boardings[existing],
			pool.accessSeconds[existing],
			pool.accessDistanceMeters[existing],
			pool.stairBurden[existing],
			pool.slackSeconds[existing],
			pool.warningBits[existing],
			rArrival,
			rBoardings,
			rAccessSec,
			rAccessMeters,
			rStairs,
			rSlack,
			rWarnings);
	}

	static boolean candidateDominates(
		RaptorProfileLabelPool pool,
		int lArrival,
		int lBoardings,
		int lAccessSec,
		int lAccessMeters,
		int lStairs,
		int lSlack,
		byte lWarnings,
		int existing
	) {
		return dominatesVector(
			lArrival,
			lBoardings,
			lAccessSec,
			lAccessMeters,
			lStairs,
			lSlack,
			lWarnings,
			pool.arrivalSeconds[existing],
			pool.boardings[existing],
			pool.accessSeconds[existing],
			pool.accessDistanceMeters[existing],
			pool.stairBurden[existing],
			pool.slackSeconds[existing],
			pool.warningBits[existing]);
	}

	static boolean sameVectorCandidate(
		RaptorProfileLabelPool pool,
		int existing,
		int rArrival,
		int rBoardings,
		int rAccessSec,
		int rAccessMeters,
		int rStairs,
		int rSlack,
		byte rWarnings
	) {
		return pool.arrivalSeconds[existing] == rArrival
			&& pool.boardings[existing] == rBoardings
			&& pool.accessSeconds[existing] == rAccessSec
			&& pool.accessDistanceMeters[existing] == rAccessMeters
			&& pool.stairBurden[existing] == rStairs
			&& pool.slackSeconds[existing] == rSlack
			&& pool.warningBits[existing] == rWarnings;
	}

	/**
	 * 상태 지배. 출발 범위 탐색은 늦은 준비 시각부터 처리하므로 상태에 있는 모든 라벨의 시작은 지금과 이후 모든
	 * 시점의 준비 시각 이상이다. 그래서 시작 시각은 어떤 시점의 결과도 가르지 않으며(#461) 지배 차원에서 뺀다.
	 */
	static boolean dominates(RaptorProfileLabelPool pool, int left, int right) {
		if (left == right) {
			return false;
		}
		return dominatesVector(
			pool.arrivalSeconds[left],
			pool.boardings[left],
			pool.accessSeconds[left],
			pool.accessDistanceMeters[left],
			pool.stairBurden[left],
			pool.slackSeconds[left],
			pool.warningBits[left],
			pool.arrivalSeconds[right],
			pool.boardings[right],
			pool.accessSeconds[right],
			pool.accessDistanceMeters[right],
			pool.stairBurden[right],
			pool.slackSeconds[right],
			pool.warningBits[right]);
	}

	static boolean sameVector(RaptorProfileLabelPool pool, int left, int right) {
		if (left == right) {
			return true;
		}
		return sameVectorCandidate(
			pool,
			left,
			pool.arrivalSeconds[right],
			pool.boardings[right],
			pool.accessSeconds[right],
			pool.accessDistanceMeters[right],
			pool.stairBurden[right],
			pool.slackSeconds[right],
			pool.warningBits[right]);
	}

	static String traceKey(RaptorProfileLabelPool pool, int index) {
		if (index < 0) {
			return "";
		}
		if (pool.traceKeys.length == 0) {
			pool.traceKeys = new String[pool.capacity];
		}
		if (pool.traceKeys[index] != null) {
			return pool.traceKeys[index];
		}
		int curr = index;
		int depth = 0;
		while (curr >= 0) {
			if (pool.traceKeys[curr] != null) {
				break;
			}
			depth++;
			curr = pool.parentIndex[curr];
		}
		String prefix = curr >= 0 ? pool.traceKeys[curr] : "";
		int[] path = new int[depth];
		curr = index;
		for (int d = depth - 1; d >= 0; d--) {
			path[d] = curr;
			curr = pool.parentIndex[curr];
		}
		StringBuilder sb = new StringBuilder(prefix.length() + depth * 32);
		sb.append(prefix);
		for (int i = 0; i < depth; i++) {
			int node = path[i];
			if (hasSegment(pool, node)) {
				sb.append('/').append(pool.serviceDate[node]).append(':')
					.append(pool.tripIndex[node]).append(':')
					.append(pool.fromStopIndex(node)).append(':')
					.append(pool.toStopIndex(node)).append(':')
					.append(pool.transition[node]);
			}
			pool.traceKeys[node] = sb.toString();
		}
		return pool.traceKeys[index];
	}

	private static final int[] EMPTY_INTS = new int[0];
	private static final byte[] EMPTY_BYTES = new byte[0];

	private int[] scratchLeft = EMPTY_INTS;
	private int[] scratchRight = EMPTY_INTS;
	private byte[] scratchDigitsA = EMPTY_BYTES;
	private byte[] scratchDigitsB = EMPTY_BYTES;

	private static boolean hasSegment(RaptorProfileLabelPool pool, int node) {
		return pool.trip[node] != null || pool.tripIndex[node] >= 0;
	}

	private static boolean sameSegment(RaptorProfileLabelPool pool, int l, int r) {
		return pool.tripIndex[l] == pool.tripIndex[r]
			&& pool.stopIndices[l] == pool.stopIndices[r]
			&& pool.transition[l] == pool.transition[r]
			&& Objects.equals(pool.serviceDate[l], pool.serviceDate[r]);
	}

	static int compareIsoDate(LocalDate left, LocalDate right) {
		if (Objects.equals(left, right)) {
			return 0;
		}
		if (left == null || right == null) {
			return String.valueOf(left).compareTo(String.valueOf(right));
		}
		int ly = left.getYear();
		int ry = right.getYear();
		if (ly >= 0 && ly <= 9999 && ry >= 0 && ry <= 9999) {
			return left.compareTo(right);
		}
		return left.toString().compareTo(right.toString());
	}

	/** {@code (a + termA)}와 {@code (b + termB)}의 ASCII 사전순 비교와 동치인 무할당 비교기. */
	static int compareDecimalAscii(int a, int b, int termA, int termB, byte[] bufA, byte[] bufB) {
		return ReverseRaptorPrimitivePools.compareDecimalAscii(a, termA, b, termB, bufA, bufB);
	}

	private static int compareSegmentValues(
		RaptorProfileLabelPool pool,
		LocalDate lDate, int lTrip, int lFrom, int lTo, int lTrans,
		LocalDate rDate, int rTrip, int rFrom, int rTo, int rTrans
	) {
		int dateCmp = compareIsoDate(lDate, rDate);
		if (dateCmp != 0) {
			return dateCmp;
		}
		if (pool.scratchDigitsA.length == 0) {
			pool.scratchDigitsA = new byte[16];
			pool.scratchDigitsB = new byte[16];
		}
		byte[] bufA = pool.scratchDigitsA;
		byte[] bufB = pool.scratchDigitsB;
		int cmp = compareDecimalAscii(lTrip, rTrip, ':', ':', bufA, bufB);
		if (cmp != 0) {
			return cmp;
		}
		cmp = compareDecimalAscii(lFrom, rFrom, ':', ':', bufA, bufB);
		if (cmp != 0) {
			return cmp;
		}
		cmp = compareDecimalAscii(lTo, rTo, ':', ':', bufA, bufB);
		if (cmp != 0) {
			return cmp;
		}
		return compareDecimalAscii(lTrans, rTrans, -1, -1, bufA, bufB);
	}

	private static int compareSegment(RaptorProfileLabelPool pool, int l, int r) {
		return compareSegmentValues(
			pool,
			pool.serviceDate[l], pool.tripIndex[l], pool.fromStopIndex(l), pool.toStopIndex(l), pool.transition[l],
			pool.serviceDate[r], pool.tripIndex[r], pool.fromStopIndex(r), pool.toStopIndex(r), pool.transition[r]);
	}

	private int collectSegmentsInto(int index, boolean leftSide) {
		if (index < 0) return 0;
		int curr = index;
		int count = 0;
		while (curr >= 0) {
			if (hasSegment(this, curr)) count++;
			curr = parentIndex[curr];
		}
		if (count == 0) return 0;
		int[] segs = leftSide ? scratchLeft : scratchRight;
		if (segs.length < count) {
			int nextCap = segs.length == 0 ? Math.max(8, count) : Math.max(count, segs.length << 1);
			segs = new int[nextCap];
			if (leftSide) {
				scratchLeft = segs;
			} else {
				scratchRight = segs;
			}
		}
		curr = index;
		int idx = count - 1;
		while (curr >= 0) {
			if (hasSegment(this, curr)) {
				segs[idx--] = curr;
			}
			curr = parentIndex[curr];
		}
		return count;
	}

	static int compareTrace(RaptorProfileLabelPool pool, int left, int right) {
		if (left == right) {
			return 0;
		}
		if (pool.traceKeys.length != 0 && pool.traceKeys[left] != null && pool.traceKeys[right] != null) {
			return pool.traceKeys[left].compareTo(pool.traceKeys[right]);
		}
		int leftCount = pool.collectSegmentsInto(left, true);
		int rightCount = pool.collectSegmentsInto(right, false);
		int[] segsLeft = pool.scratchLeft;
		int[] segsRight = pool.scratchRight;
		int minLen = Math.min(leftCount, rightCount);
		for (int i = 0; i < minLen; i++) {
			int lNode = segsLeft[i];
			int rNode = segsRight[i];
			if (sameSegment(pool, lNode, rNode)) {
				continue;
			}
			return compareSegment(pool, lNode, rNode);
		}
		return Integer.compare(leftCount, rightCount);
	}

	static int compareTraceToCandidate(
		RaptorProfileLabelPool pool,
		int existing,
		int candParent,
		LocalDate candDate,
		int candTripIdx,
		int candFromStop,
		int candToStop,
		int candTransition
	) {
		int leftCount = pool.collectSegmentsInto(existing, true);
		int parentCount = pool.collectSegmentsInto(candParent, false);
		boolean candHasSegment = candTripIdx >= 0;
		int rightCount = parentCount + (candHasSegment ? 1 : 0);
		int[] segsLeft = pool.scratchLeft;
		int[] segsRight = pool.scratchRight;
		int minParent = Math.min(leftCount, parentCount);
		for (int i = 0; i < minParent; i += 1) {
			int lNode = segsLeft[i];
			int rNode = segsRight[i];
			if (sameSegment(pool, lNode, rNode)) {
				continue;
			}
			return compareSegment(pool, lNode, rNode);
		}
		if (candHasSegment && leftCount > parentCount) {
			int lNode = segsLeft[parentCount];
			int packedCandStops = packStops(candFromStop, candToStop);
			if (pool.tripIndex[lNode] != candTripIdx
				|| pool.stopIndices[lNode] != packedCandStops
				|| pool.transition[lNode] != candTransition
				|| !Objects.equals(pool.serviceDate[lNode], candDate)) {
				return compareSegmentValues(
					pool,
					pool.serviceDate[lNode], pool.tripIndex[lNode], pool.fromStopIndex(lNode),
					pool.toStopIndex(lNode), pool.transition[lNode],
					candDate, candTripIdx, candFromStop, candToStop, candTransition);
			}
		}
		return Integer.compare(leftCount, rightCount);
	}
}
