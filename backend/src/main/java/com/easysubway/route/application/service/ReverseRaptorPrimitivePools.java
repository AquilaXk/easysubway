package com.easysubway.route.application.service;

import java.util.Arrays;

final class ReverseRaptorPrimitivePools {

	private ReverseRaptorPrimitivePools() {
	}

	static long packReverseStateKey(int transfersUsed, int station, int line, int blockedGroup) {
		if ((transfersUsed & ~0x3F) != 0
			|| blockedGroup < 0 || blockedGroup >= (1 << 12)
			|| station < 0 || station >= (1 << 23)
			|| line < 0 || line >= (1 << 22)) {
			throw new IllegalArgumentException(
				"Reverse state key out of packed range: transfersUsed=" + transfersUsed
					+ ", station=" + station + ", line=" + line + ", blockedGroup=" + blockedGroup);
		}
		return ((long) transfersUsed << 57)
			| ((long) blockedGroup << 45)
			| ((long) station << 22)
			| line;
	}

	/**
	 * {@code (a + optional termA)}와 {@code (b + optional termB)}의 부호 있는 ASCII 사전순 비교와 동치인 무할당 비교기.
	 * {@code termA}/{@code termB}가 음수면 구분자 없음(문자열 끝)으로 보고, {@code 0..0xFFFF}면 뒤따르는 문자로 비교한다.
	 */
	static int compareDecimalAscii(
		int a, int termA, int b, int termB, byte[] digitsA, byte[] digitsB
	) {
		if (a == b) {
			return Integer.compare(termA, termB);
		}
		int lenA = writeDecimalBytes(a, digitsA);
		int lenB = writeDecimalBytes(b, digitsB);
		int minLen = Math.min(lenA, lenB);
		for (int i = 0; i < minLen; i += 1) {
			int diff = (digitsA[i] & 0xFF) - (digitsB[i] & 0xFF);
			if (diff != 0) {
				return diff;
			}
		}
		if (lenA < lenB) {
			return termA < 0 ? -1 : termA - (digitsB[lenA] & 0xFF);
		}
		return termB < 0 ? 1 : (digitsA[lenB] & 0xFF) - termB;
	}

	static int compareIntWithNextChar(
		int a, char nextA, int b, char nextB, byte[] digitsA, byte[] digitsB
	) {
		return compareDecimalAscii(
			a, nextA == '\0' ? -1 : nextA, b, nextB == '\0' ? -1 : nextB, digitsA, digitsB);
	}

	private static int writeDecimalBytes(int value, byte[] buf) {
		int pos = 0;
		long v = value;
		if (v < 0L) {
			buf[pos++] = '-';
			v = -v;
		}
		int start = pos;
		do {
			long q = v / 10L;
			buf[pos++] = (byte) ('0' + (v - q * 10L));
			v = q;
		} while (v != 0L);
		for (int left = start, right = pos - 1; left < right; left += 1, right -= 1) {
			byte tmp = buf[left];
			buf[left] = buf[right];
			buf[right] = tmp;
		}
		return pos;
	}

	static final class ReverseOffer {
		long stateKey;
		java.time.LocalDate serviceDate;
		RaptorTimetableModels.ScheduledTrip scheduledTrip;
		RaptorRealtimeOverlay realtimeOverlay;
		int board;
		int alight;
		int departure;
		int arrivalAtDestination;
		long accessSeconds;
		long accessMeters;
		long stairs;
		long slack;
		long potential;
		int accessTransition;
		String accessFromStationId;
		String accessToStationId;
		int parentLabel;

		void setOriginAndAccess(
			int arrivalAtDestination,
			long accessSeconds,
			long accessMeters,
			long stairs,
			long slack
		) {
			this.arrivalAtDestination = arrivalAtDestination;
			this.accessSeconds = accessSeconds;
			this.accessMeters = accessMeters;
			this.stairs = stairs;
			this.slack = slack;
		}

		void setTransferLink(int accessTransition, String accessFromStationId, String accessToStationId, int parentLabel) {
			this.accessTransition = accessTransition;
			this.accessFromStationId = accessFromStationId;
			this.accessToStationId = accessToStationId;
			this.parentLabel = parentLabel;
		}

		void setCandidateState(
			long stateKey,
			java.time.LocalDate serviceDate,
			RaptorTimetableModels.ScheduledTrip scheduledTrip,
			RaptorRealtimeOverlay realtimeOverlay,
			int board,
			int alight,
			int departure,
			long potential
		) {
			this.stateKey = stateKey;
			this.serviceDate = serviceDate;
			this.scheduledTrip = scheduledTrip;
			this.realtimeOverlay = realtimeOverlay;
			this.board = board;
			this.alight = alight;
			this.departure = departure;
			this.potential = potential;
		}
	}

	static final class ReverseIntList {
		private int[] data;
		private int size;

		ReverseIntList(int cap) {
			data = new int[Math.max(2, cap)];
		}

		int size() { return size; }
		int get(int index) { return data[index]; }
		void set(int index, int value) { data[index] = value; }
		void truncate(int newSize) { size = newSize; }

		void add(int value) {
			if (size == data.length) {
				data = Arrays.copyOf(data, data.length << 1);
			}
			data[size++] = value;
		}
	}

	/** 4-ary 최대 potential · 최소 sequence 우선순위 힙. payload >= 0은 라벨 ID, < 0은 ~seedId다. */
	static final class ReverseQueueHeap {
		private static final long[] EMPTY_LONG = new long[0];
		private static final int[] EMPTY_INT = new int[0];

		private long[] potentials = EMPTY_LONG;
		private int[] sequences = EMPTY_INT;
		private int[] payloads = EMPTY_INT;
		private int size;

		boolean isEmpty() {
			return size == 0;
		}

		long peekPotential() {
			return potentials[0];
		}

		void add(long potential, int sequence, int payload) {
			if (size == potentials.length) {
				int nextCap = size == 0 ? 16 : size << 1;
				potentials = Arrays.copyOf(potentials, nextCap);
				sequences = Arrays.copyOf(sequences, nextCap);
				payloads = Arrays.copyOf(payloads, nextCap);
			}
			int index = size++;
			while (index > 0) {
				int parent = (index - 1) >>> 2;
				if (!higherPriority(potential, sequence, potentials[parent], sequences[parent])) {
					break;
				}
				potentials[index] = potentials[parent];
				sequences[index] = sequences[parent];
				payloads[index] = payloads[parent];
				index = parent;
			}
			potentials[index] = potential;
			sequences[index] = sequence;
			payloads[index] = payload;
		}

		int pollPayload() {
			if (size == 0) throw new IllegalStateException("Empty heap");
			int result = payloads[0];
			int lastIdx = --size;
			if (lastIdx > 0) {
				long lastPot = potentials[lastIdx];
				int lastSeq = sequences[lastIdx];
				int lastPay = payloads[lastIdx];
				int index = 0;
				while (true) {
					int firstChild = (index << 2) + 1;
					if (firstChild >= size) break;
					int bestChild = firstChild;
					long bestPot = potentials[firstChild];
					int bestSeq = sequences[firstChild];
					int lastChild = Math.min(firstChild + 4, size);
					for (int c = firstChild + 1; c < lastChild; c += 1) {
						if (higherPriority(potentials[c], sequences[c], bestPot, bestSeq)) {
							bestChild = c;
							bestPot = potentials[c];
							bestSeq = sequences[c];
						}
					}
					if (!higherPriority(bestPot, bestSeq, lastPot, lastSeq)) {
						break;
					}
					potentials[index] = bestPot;
					sequences[index] = bestSeq;
					payloads[index] = payloads[bestChild];
					index = bestChild;
				}
				potentials[index] = lastPot;
				sequences[index] = lastSeq;
				payloads[index] = lastPay;
			}
			return result;
		}

		private static boolean higherPriority(long potA, int seqA, long potB, int seqB) {
			return potA > potB || (potA == potB && Integer.compareUnsigned(seqA, seqB) < 0);
		}
	}

	static final class ReverseSeedPool {
		private static final int[] EMPTY_INT = new int[0];
		private static final boolean[] EMPTY_BOOL = new boolean[0];

		int[] pattern = EMPTY_INT;
		int[] alight = EMPTY_INT;
		int[] block = EMPTY_INT;
		int[] index = EMPTY_INT;
		boolean[] cursor = EMPTY_BOOL;
		private int size;

		int allocate(int pat, int al, int blk, int idx, boolean cur) {
			if (size == pattern.length) {
				int nextCap = size == 0 ? 8 : size << 1;
				pattern = Arrays.copyOf(pattern, nextCap);
				alight = Arrays.copyOf(alight, nextCap);
				block = Arrays.copyOf(block, nextCap);
				index = Arrays.copyOf(index, nextCap);
				cursor = Arrays.copyOf(cursor, nextCap);
			}
			int id = size++;
			pattern[id] = pat;
			alight[id] = al;
			block[id] = blk;
			index[id] = idx;
			cursor[id] = cur;
			return id;
		}
	}

	static final class ReverseLabelPool {
		private static final long[] EMPTY_LONG = new long[0];
		private static final int[] EMPTY_INT = new int[0];
		private static final ReverseRaptorTripIndex.DatedScheduledTrip[] EMPTY_TRIP =
			new ReverseRaptorTripIndex.DatedScheduledTrip[0];
		private static final String[] EMPTY_STRING = new String[0];

		long[] stateKey = EMPTY_LONG;
		int[] departure = EMPTY_INT;
		int[] arrivalAtDestination = EMPTY_INT;
		long[] accessSeconds = EMPTY_LONG;
		long[] accessMeters = EMPTY_LONG;
		long[] stairs = EMPTY_LONG;
		long[] slack = EMPTY_LONG;
		long[] potential = EMPTY_LONG;
		ReverseRaptorTripIndex.DatedScheduledTrip[] trip = EMPTY_TRIP;
		int[] boardAndAlight = EMPTY_INT;
		int[] accessTransition = EMPTY_INT;
		String[] accessFromStationId = EMPTY_STRING;
		String[] accessToStationId = EMPTY_STRING;
		int[] parentLabel = EMPTY_INT;
		private int size;

		int allocate(ReverseOffer offer) {
			if (((offer.board | offer.alight) & ~0xFFFF) != 0) {
				throw new IllegalArgumentException(
					"Reverse label stop index out of packed range: board=" + offer.board + ", alight=" + offer.alight);
			}
			if (size == stateKey.length) {
				int nextCap = size == 0 ? 16 : size << 1;
				stateKey = Arrays.copyOf(stateKey, nextCap);
				departure = Arrays.copyOf(departure, nextCap);
				arrivalAtDestination = Arrays.copyOf(arrivalAtDestination, nextCap);
				accessSeconds = Arrays.copyOf(accessSeconds, nextCap);
				accessMeters = Arrays.copyOf(accessMeters, nextCap);
				stairs = Arrays.copyOf(stairs, nextCap);
				slack = Arrays.copyOf(slack, nextCap);
				potential = Arrays.copyOf(potential, nextCap);
				trip = Arrays.copyOf(trip, nextCap);
				boardAndAlight = Arrays.copyOf(boardAndAlight, nextCap);
				accessTransition = Arrays.copyOf(accessTransition, nextCap);
				accessFromStationId = Arrays.copyOf(accessFromStationId, nextCap);
				accessToStationId = Arrays.copyOf(accessToStationId, nextCap);
				parentLabel = Arrays.copyOf(parentLabel, nextCap);
			}
			int id = size++;
			stateKey[id] = offer.stateKey;
			departure[id] = offer.departure;
			arrivalAtDestination[id] = offer.arrivalAtDestination;
			accessSeconds[id] = offer.accessSeconds;
			accessMeters[id] = offer.accessMeters;
			stairs[id] = offer.stairs;
			slack[id] = offer.slack;
			potential[id] = offer.potential;
			trip[id] = new ReverseRaptorTripIndex.DatedScheduledTrip(
				offer.serviceDate, offer.scheduledTrip, offer.realtimeOverlay);
			boardAndAlight[id] = (offer.board << 16) | (offer.alight & 0xFFFF);
			accessTransition[id] = offer.accessTransition;
			accessFromStationId[id] = offer.accessFromStationId;
			accessToStationId[id] = offer.accessToStationId;
			parentLabel[id] = offer.parentLabel;
			return id;
		}

		int boardIndex(int id) { return boardAndAlight[id] >>> 16; }
		int alightIndex(int id) { return boardAndAlight[id] & 0xFFFF; }
		int transfersUsed(int id) { return (int) ((stateKey[id] >>> 57) & 0x3FL); }
		int station(int id) { return (int) ((stateKey[id] >>> 22) & 0x7F_FFFFL); }
		int line(int id) { return (int) (stateKey[id] & 0x3F_FFFFL); }
	}
}
