package com.easysubway.route.application.service;

import com.easysubway.journey.application.JourneyProfileRaptorPort;
import com.easysubway.route.application.service.RaptorProfileTripIndex.ProfileDatedTrip;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.Objects;

final class RaptorProfileLabelPool {
	static final int NO_TRANSFER_SLACK = Integer.MAX_VALUE;

	static int encodeSlack(JourneyProfileRaptorPort.ConnectionSlack s) {
		if (s == null || s instanceof JourneyProfileRaptorPort.NoTransfer) {
			return NO_TRANSFER_SLACK;
		}
		if (s instanceof JourneyProfileRaptorPort.MinimumTransferSeconds m) {
			long sec = m.seconds();
			if (sec >= NO_TRANSFER_SLACK) {
				throw new IllegalStateException("transfer slack exceeds max representation: " + sec);
			}
			return (int) sec;
		}
		throw new IllegalArgumentException("Unknown ConnectionSlack: " + s);
	}

	static JourneyProfileRaptorPort.ConnectionSlack decodeSlack(int slack) {
		if (slack == NO_TRANSFER_SLACK) {
			return new JourneyProfileRaptorPort.NoTransfer();
		}
		return new JourneyProfileRaptorPort.MinimumTransferSeconds(slack);
	}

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
	int[] fromStopIndex;
	int[] toStopIndex;
	int[] transition;
	LocalDate[] serviceDate;
	ProfileDatedTrip[] trip;
	String[] traceKeys;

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
		fromStopIndex = new int[cap];
		toStopIndex = new int[cap];
		transition = new int[cap];
		serviceDate = new LocalDate[cap];
		trip = new ProfileDatedTrip[cap];
		traceKeys = new String[cap];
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
		fromStopIndex = Arrays.copyOf(fromStopIndex, newCap);
		toStopIndex = Arrays.copyOf(toStopIndex, newCap);
		transition = Arrays.copyOf(transition, newCap);
		serviceDate = Arrays.copyOf(serviceDate, newCap);
		trip = Arrays.copyOf(trip, newCap);
		traceKeys = Arrays.copyOf(traceKeys, newCap);
		capacity = newCap;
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
		fromStopIndex[idx] = fromStop;
		toStopIndex[idx] = toStop;
		transition[idx] = trans;
		serviceDate[idx] = datedTrip != null && datedTrip.nativeServiceDate() != null ? datedTrip.nativeServiceDate() : date;
		trip[idx] = datedTrip;
		traceKeys[idx] = null;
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

	/** 방금 만든 마지막 라벨이 상태에 들어가지 못했으면 자리를 되돌린다(참조가 없음). */
	void discardLast(int index) {
		if (index != size - 1) throw new IllegalStateException("only the last allocated label can be discarded");
		trip[index] = null;
		serviceDate[index] = null;
		traceKeys[index] = null;
		size -= 1;
	}

	/**
	 * 상태 지배. 출발 범위 탐색은 늦은 준비 시각부터 처리하므로 상태에 있는 모든 라벨의 시작은 지금과 이후 모든
	 * 시점의 준비 시각 이상이다. 그래서 시작 시각은 어떤 시점의 결과도 가르지 않으며(#461) 지배 차원에서 뺀다.
	 */
	static boolean dominates(RaptorProfileLabelPool pool, int left, int right) {
		if (left == right) {
			return false;
		}
		int lArrival = pool.arrivalSeconds[left];
		int rArrival = pool.arrivalSeconds[right];
		int lAccessSec = pool.accessSeconds[left];
		int rAccessSec = pool.accessSeconds[right];
		int lAccessMeters = pool.accessDistanceMeters[left];
		int rAccessMeters = pool.accessDistanceMeters[right];
		int lStairs = pool.stairBurden[left];
		int rStairs = pool.stairBurden[right];
		int lSlack = pool.slackSeconds[left];
		int rSlack = pool.slackSeconds[right];
		byte lWarnings = pool.warningBits[left];
		byte rWarnings = pool.warningBits[right];
		int lBoardings = pool.boardings[left];
		int rBoardings = pool.boardings[right];

		boolean noWorse = lArrival <= rArrival
			&& lAccessSec <= rAccessSec
			&& lAccessMeters <= rAccessMeters
			&& lStairs <= rStairs
			&& lSlack >= rSlack
			&& lBoardings <= rBoardings
			&& (lWarnings & rWarnings) == lWarnings;

		if (!noWorse) {
			return false;
		}

		return lArrival < rArrival
			|| lAccessSec < rAccessSec
			|| lAccessMeters < rAccessMeters
			|| lStairs < rStairs
			|| lSlack > rSlack
			|| lBoardings < rBoardings
			|| lWarnings != rWarnings;
	}

	static boolean sameVector(RaptorProfileLabelPool pool, int left, int right) {
		if (left == right) {
			return true;
		}
		return pool.arrivalSeconds[left] == pool.arrivalSeconds[right]
			&& pool.boardings[left] == pool.boardings[right]
			&& pool.accessSeconds[left] == pool.accessSeconds[right]
			&& pool.accessDistanceMeters[left] == pool.accessDistanceMeters[right]
			&& pool.stairBurden[left] == pool.stairBurden[right]
			&& pool.slackSeconds[left] == pool.slackSeconds[right]
			&& pool.warningBits[left] == pool.warningBits[right];
	}

	static String traceKey(RaptorProfileLabelPool pool, int index) {
		if (index < 0) {
			return "";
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
					.append(pool.fromStopIndex[node]).append(':')
					.append(pool.toStopIndex[node]).append(':')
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
			&& pool.fromStopIndex[l] == pool.fromStopIndex[r]
			&& pool.toStopIndex[l] == pool.toStopIndex[r]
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

	private static int writeDecimalAscii(int value, int terminator, byte[] out) {
		int pos = 0;
		long v = value;
		if (v < 0) {
			out[pos++] = (byte) '-';
			v = -v;
		}
		int start = pos;
		do {
			long q = v / 10;
			out[pos++] = (byte) ('0' + (v - q * 10));
			v = q;
		} while (v != 0);
		for (int i = start, j = pos - 1; i < j; i += 1, j -= 1) {
			byte tmp = out[i];
			out[i] = out[j];
			out[j] = tmp;
		}
		if (terminator >= 0) {
			out[pos++] = (byte) terminator;
		}
		return pos;
	}

	/** {@code (a + termA)}와 {@code (b + termB)}의 ASCII 사전순 비교와 동치인 무할당 비교기. */
	static int compareDecimalAscii(int a, int b, int termA, int termB, byte[] bufA, byte[] bufB) {
		if (a == b && termA == termB) {
			return 0;
		}
		int lenA = writeDecimalAscii(a, termA, bufA);
		int lenB = writeDecimalAscii(b, termB, bufB);
		int minLen = Math.min(lenA, lenB);
		for (int i = 0; i < minLen; i += 1) {
			int diff = (bufA[i] & 0xFF) - (bufB[i] & 0xFF);
			if (diff != 0) {
				return diff;
			}
		}
		return Integer.compare(lenA, lenB);
	}

	private static int compareSegment(RaptorProfileLabelPool pool, int l, int r) {
		int dateCmp = compareIsoDate(pool.serviceDate[l], pool.serviceDate[r]);
		if (dateCmp != 0) {
			return dateCmp;
		}
		if (pool.scratchDigitsA.length == 0) {
			pool.scratchDigitsA = new byte[16];
			pool.scratchDigitsB = new byte[16];
		}
		byte[] bufA = pool.scratchDigitsA;
		byte[] bufB = pool.scratchDigitsB;
		int cmp = compareDecimalAscii(pool.tripIndex[l], pool.tripIndex[r], ':', ':', bufA, bufB);
		if (cmp != 0) {
			return cmp;
		}
		cmp = compareDecimalAscii(pool.fromStopIndex[l], pool.fromStopIndex[r], ':', ':', bufA, bufB);
		if (cmp != 0) {
			return cmp;
		}
		cmp = compareDecimalAscii(pool.toStopIndex[l], pool.toStopIndex[r], ':', ':', bufA, bufB);
		if (cmp != 0) {
			return cmp;
		}
		return compareDecimalAscii(pool.transition[l], pool.transition[r], -1, -1, bufA, bufB);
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
		if (pool.traceKeys[left] != null && pool.traceKeys[right] != null) {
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
}
