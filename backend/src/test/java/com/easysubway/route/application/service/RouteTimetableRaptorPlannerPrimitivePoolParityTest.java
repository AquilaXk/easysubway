package com.easysubway.route.application.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.journey.application.JourneyProfileRaptorPort;
import com.easysubway.journey.application.JourneyProfileRaptorPort.ConnectionSlack;
import com.easysubway.journey.application.JourneyProfileRaptorPort.MinimumTransferSeconds;
import com.easysubway.journey.application.JourneyProfileRaptorPort.NoTransfer;
import java.util.Random;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("PrimitiveProfileLabelPool dominance parity differential test")
class RouteTimetableRaptorPlannerPrimitivePoolParityTest {

	private static final NoTransfer NO_TRANSFER = new NoTransfer();

	@Test
	@DisplayName("명시 사례: 다른 값이 모두 같고 left=NoTransfer, right=MinimumTransferSeconds(0) -> true")
	void explicitNoTransferDominatesZeroSlackWhenOtherValuesEqual() {
		var pool = new RaptorProfileLabelPool(16);

		int left = pool.allocate(
			1000, 2000, 1, 0, 0, (byte) 0,
			100, 200, 0, 0, -1, -1, -1, -1, -1, null, null, NO_TRANSFER);
		int right = pool.allocate(
			1000, 2000, 1, 0, 0, (byte) 0,
			100, 200, 0, 0, -1, -1, -1, -1, -1, null, null, new MinimumTransferSeconds(0));

		boolean refResult = refDominates(
			1000, 1000,
			2000, 2000,
			1, 1,
			(byte) 0, (byte) 0,
			100, 100,
			200, 200,
			0, 0,
			NO_TRANSFER, new MinimumTransferSeconds(0));
		assertThat(refResult).isTrue();

		boolean poolResult = RaptorProfileLabelPool.dominates(pool, left, right);
		assertThat(poolResult).isTrue();
	}

	@Test
	@DisplayName("10만 개 무작위 쌍에 대해 풀 지배 판정과 참조 지배 판정이 완전히 일치한다")
	void random100kPairsParity() {
		Random rng = new Random(20260929L);
		var pool = new RaptorProfileLabelPool(256);

		for (int i = 0; i < 100_000; i++) {
			int lStart = rng.nextInt(5000);
			int rStart = rng.nextInt(5000);
			int lArr = lStart + rng.nextInt(5000);
			int rArr = rStart + rng.nextInt(5000);
			int lBoard = rng.nextInt(4);
			int rBoard = rng.nextInt(4);
			byte lWarn = (byte) rng.nextInt(8);
			byte rWarn = (byte) rng.nextInt(8);
			int lSec = rng.nextInt(1000);
			int rSec = rng.nextInt(1000);
			int lDist = rng.nextInt(2000);
			int rDist = rng.nextInt(2000);
			int lStairs = rng.nextInt(5);
			int rStairs = rng.nextInt(5);

			ConnectionSlack lSlack = randomSlack(rng);
			ConnectionSlack rSlack = randomSlack(rng);

			int lSlackInt = lSlack instanceof MinimumTransferSeconds m ? (int) m.seconds() : 0;
			int rSlackInt = rSlack instanceof MinimumTransferSeconds m ? (int) m.seconds() : 0;

			int left = pool.allocate(
				lStart, lArr, lBoard, 0, 0, lWarn,
				lSec, lDist, lStairs, lSlackInt, -1, -1, -1, -1, -1, null, null, lSlack);
			int right = pool.allocate(
				rStart, rArr, rBoard, 0, 0, rWarn,
				rSec, rDist, rStairs, rSlackInt, -1, -1, -1, -1, -1, null, null, rSlack);

			boolean expected = refDominates(
				lStart, rStart,
				lArr, rArr,
				lBoard, rBoard,
				lWarn, rWarn,
				lSec, rSec,
				lDist, rDist,
				lStairs, rStairs,
				lSlack, rSlack);

			boolean actual = RaptorProfileLabelPool.dominates(pool, left, right);
			assertThat(actual)
				.as("Pair %d dominance mismatch", i)
				.isEqualTo(expected);
		}
	}

	@Test
	@DisplayName("2만 개 무작위 쌍에 대해 풀 동일 벡터 판정과 참조 판정이 완전히 일치한다")
	void randomSameVectorParity() {
		Random rng = new Random(20260930L);
		var pool = new RaptorProfileLabelPool(256);

		for (int i = 0; i < 20_000; i++) {
			int lStart = rng.nextInt(100);
			int rStart = rng.nextBoolean() ? lStart : rng.nextInt(100);
			int lArr = rng.nextInt(100);
			int rArr = rng.nextBoolean() ? lArr : rng.nextInt(100);
			int lBoard = rng.nextInt(3);
			int rBoard = rng.nextBoolean() ? lBoard : rng.nextInt(3);
			byte lWarn = (byte) rng.nextInt(4);
			byte rWarn = rng.nextBoolean() ? lWarn : (byte) rng.nextInt(4);
			int lSec = rng.nextInt(50);
			int rSec = rng.nextBoolean() ? lSec : rng.nextInt(50);
			int lDist = rng.nextInt(100);
			int rDist = rng.nextBoolean() ? lDist : rng.nextInt(100);
			int lStairs = rng.nextInt(3);
			int rStairs = rng.nextBoolean() ? lStairs : rng.nextInt(3);
			ConnectionSlack lSlack = randomSlack(rng);
			ConnectionSlack rSlack = rng.nextBoolean() ? lSlack : randomSlack(rng);

			int left = pool.allocate(
				lStart, lArr, lBoard, 0, 0, lWarn,
				lSec, lDist, lStairs, 0, -1, -1, -1, -1, -1, null, null, lSlack);
			int right = pool.allocate(
				rStart, rArr, rBoard, 0, 0, rWarn,
				rSec, rDist, rStairs, 0, -1, -1, -1, -1, -1, null, null, rSlack);

			// #461: 시작 시각은 상태 비교 차원이 아니다(출발 범위 탐색의 모든 라벨이 남은 모든 시점에 쓰인다).
			boolean expected = lArr == rArr
				&& lBoard == rBoard
				&& lSec == rSec
				&& lDist == rDist
				&& lStairs == rStairs
				&& lWarn == rWarn
				&& ConnectionSlack.compareSafety(lSlack, rSlack) == 0;

			boolean actual = RaptorProfileLabelPool.sameVector(pool, left, right);
			assertThat(actual)
				.as("Pair %d sameVector mismatch", i)
				.isEqualTo(expected);
		}
	}

	@Test
	@DisplayName("1만 개 무작위 체인에 대해 풀 traceKey 및 compareTrace가 참조 문자열 비교와 완전히 일치한다")
	void randomCompareTraceParity() {
		Random rng = new Random(20261001L);
		java.time.LocalDate baseDate = java.time.LocalDate.of(2026, 9, 29);

		for (int i = 0; i < 10_000; i++) {
			var pool = new RaptorProfileLabelPool(16);
			int depthA = rng.nextInt(6);
			int depthB = rng.nextInt(6);

			int currA = pool.allocate(0, 0, 0, 0, 0, (byte) 0, 0, 0, 0, 0, -1, -1, -1, -1, -1, null, null, NO_TRANSFER);
			String refKeyA = "";
			for (int d = 0; d < depthA; d++) {
				java.time.LocalDate date = baseDate.plusDays(rng.nextInt(2));
				int tripIdx = rng.nextInt(100);
				int fromStop = rng.nextInt(20);
				int toStop = rng.nextInt(20);
				int trans = rng.nextInt(10);
				currA = pool.allocate(0, 0, d + 1, 0, 0, (byte) 0, 0, 0, 0, 0, currA, tripIdx, fromStop, toStop, trans, date, null, NO_TRANSFER);
				refKeyA = refKeyA + "/" + date + ":" + tripIdx + ":" + fromStop + ":" + toStop + ":" + trans;
			}

			int currB = pool.allocate(0, 0, 0, 0, 0, (byte) 0, 0, 0, 0, 0, -1, -1, -1, -1, -1, null, null, NO_TRANSFER);
			String refKeyB = "";
			for (int d = 0; d < depthB; d++) {
				java.time.LocalDate date = baseDate.plusDays(rng.nextInt(2));
				int tripIdx = rng.nextInt(100);
				int fromStop = rng.nextInt(20);
				int toStop = rng.nextInt(20);
				int trans = rng.nextInt(10);
				currB = pool.allocate(0, 0, d + 1, 0, 0, (byte) 0, 0, 0, 0, 0, currB, tripIdx, fromStop, toStop, trans, date, null, NO_TRANSFER);
				refKeyB = refKeyB + "/" + date + ":" + tripIdx + ":" + fromStop + ":" + toStop + ":" + trans;
			}

			String poolKeyA = RaptorProfileLabelPool.traceKey(pool, currA);
			String poolKeyB = RaptorProfileLabelPool.traceKey(pool, currB);
			assertThat(poolKeyA).isEqualTo(refKeyA);
			assertThat(poolKeyB).isEqualTo(refKeyB);

			int poolComp = RaptorProfileLabelPool.compareTrace(pool, currA, currB);
			int refComp = refKeyA.compareTo(refKeyB);
			assertThat(Integer.signum(poolComp))
				.as("Chain %d compareTrace signum mismatch", i)
				.isEqualTo(Integer.signum(refComp));
		}
	}

	@Test
	@DisplayName("미캐시 compareTrace는 세그먼트 필드별 분기·8초과 스크래치 확장·단측 캐시 경로에서 traceKey와 일치한다")
	void uncachedCompareTraceCoversSegmentFieldsScratchGrowthAndHalfCachedPath() {
		java.time.LocalDate d1 = java.time.LocalDate.of(2026, 9, 29);
		java.time.LocalDate d2 = d1.plusDays(1);
		var pool = new RaptorProfileLabelPool(32);
		int root = pool.allocate(0, 0, 0, 0, 0, (byte) 0, 0, 0, 0, 0, -1, -1, -1, -1, -1, null, null, NO_TRANSFER);

		// 1) 같은 date/tripIndex에서 fromStopIndex 차이, toStopIndex 차이, transition 차이, date만 다른 경우
		int base = pool.allocate(0, 0, 1, 1, 0, (byte) 0, 0, 0, 0, 0, root, 10, 2, 5, 1, d1, null, NO_TRANSFER);
		int diffFrom = pool.allocate(0, 0, 1, 1, 0, (byte) 0, 0, 0, 0, 0, root, 10, 9, 5, 1, d1, null, NO_TRANSFER);
		int diffTo = pool.allocate(0, 0, 1, 1, 0, (byte) 0, 0, 0, 0, 0, root, 10, 2, 8, 1, d1, null, NO_TRANSFER);
		int diffTrans = pool.allocate(0, 0, 1, 1, 0, (byte) 0, 0, 0, 0, 0, root, 10, 2, 5, 4, d1, null, NO_TRANSFER);
		int diffDate = pool.allocate(0, 0, 1, 1, 0, (byte) 0, 0, 0, 0, 0, root, 10, 2, 5, 1, d2, null, NO_TRANSFER);

		assertThat(Integer.signum(RaptorProfileLabelPool.compareTrace(pool, base, diffFrom))).isEqualTo(-1);
		assertThat(Integer.signum(RaptorProfileLabelPool.compareTrace(pool, diffFrom, base))).isEqualTo(1);
		assertThat(Integer.signum(RaptorProfileLabelPool.compareTrace(pool, base, diffTo))).isEqualTo(-1);
		assertThat(Integer.signum(RaptorProfileLabelPool.compareTrace(pool, base, diffTrans))).isEqualTo(-1);
		assertThat(Integer.signum(RaptorProfileLabelPool.compareTrace(pool, base, diffDate))).isEqualTo(-1);

		// 2) 초기 스크래치(8) 할당 후 깊이 10 체인을 비교해 scratchLeft/scratchRight 재할당 경로를 검증한다.
		int longA = root;
		int longB = root;
		for (int step = 0; step < 10; step += 1) {
			int fromA = step == 9 ? 1 : 0;
			int fromB = step == 9 ? 2 : 0;
			longA = pool.allocate(0, 0, step + 1, 1, 0, (byte) 0, 0, 0, 0, 0, longA, 7, fromA, 3, 0, d1, null, NO_TRANSFER);
			longB = pool.allocate(0, 0, step + 1, 1, 0, (byte) 0, 0, 0, 0, 0, longB, 7, fromB, 3, 0, d1, null, NO_TRANSFER);
		}
		int longCmp = RaptorProfileLabelPool.compareTrace(pool, longA, longB);

		// 3) 한쪽만 traceKey가 캐시된 상태에서도 compareTrace가 traceKey 문자열 순서와 일치한다.
		String keyA = RaptorProfileLabelPool.traceKey(pool, longA);
		int halfCachedCmp = RaptorProfileLabelPool.compareTrace(pool, longA, longB);
		String keyB = RaptorProfileLabelPool.traceKey(pool, longB);
		int expectedSign = Integer.signum(keyA.compareTo(keyB));
		assertThat(Integer.signum(longCmp)).isEqualTo(expectedSign);
		assertThat(Integer.signum(halfCachedCmp)).isEqualTo(expectedSign);
	}

	@Test
	@DisplayName("공유 십진 ASCII 비교기가 byte[12]/byte[16] 버퍼와 경계값(MIN_VALUE·0·구분자)에서 String.compareTo와 완전히 일치한다")
	void sharedDecimalAsciiComparatorParityAcrossBuffersAndSentinels() {
		int[] samples = {
			Integer.MIN_VALUE, -214_748_364, -100, -10, -2, -1,
			0, 1, 2, 9, 10, 11, 19, 20, 99, 100, 999, 1000,
			214_748_364, Integer.MAX_VALUE
		};
		int[] terminators = {-1, '\0', '/', ':'};
		char[] charSentinels = {'\0', '/', ':'};
		for (int bufSize : new int[] {12, 16}) {
			byte[] bufA = new byte[bufSize];
			byte[] bufB = new byte[bufSize];
			for (int a : samples) {
				for (int termA : terminators) {
					String sA = termA < 0 ? Integer.toString(a) : Integer.toString(a) + (char) termA;
					for (int b : samples) {
						for (int termB : terminators) {
							String sB = termB < 0 ? Integer.toString(b) : Integer.toString(b) + (char) termB;
							int expected = Integer.signum(sA.compareTo(sB));
							int shared = ReverseRaptorPrimitivePools.compareDecimalAscii(
								a, termA, b, termB, bufA, bufB);
							int profile = RaptorProfileLabelPool.compareDecimalAscii(
								a, b, termA, termB, bufA, bufB);
							assertThat(Integer.signum(shared))
								.as("shared(%s, %s, buf=%d)", sA, sB, bufSize)
								.isEqualTo(expected);
							assertThat(Integer.signum(profile))
								.as("profile(%s, %s, buf=%d)", sA, sB, bufSize)
								.isEqualTo(expected);
						}
					}
				}
				for (char nextA : charSentinels) {
					String sA = nextA == '\0' ? Integer.toString(a) : Integer.toString(a) + nextA;
					for (int b : samples) {
						for (char nextB : charSentinels) {
							String sB = nextB == '\0' ? Integer.toString(b) : Integer.toString(b) + nextB;
							int expected = Integer.signum(sA.compareTo(sB));
							int direct = ReverseRaptorPrimitivePools.compareIntWithNextChar(
								a, nextA, b, nextB, bufA, bufB);
							int delegated = ReverseTimetableRaptorPlanner.compareIntWithNextChar(
								a, nextA, b, nextB, bufA, bufB);
							assertThat(Integer.signum(direct))
								.as("compareIntWithNextChar(%s, %s, buf=%d)", sA, sB, bufSize)
								.isEqualTo(expected);
							assertThat(Integer.signum(delegated))
								.as("delegated(%s, %s, buf=%d)", sA, sB, bufSize)
								.isEqualTo(expected);
						}
					}
				}
			}
		}
	}

	static ConnectionSlack randomSlack(Random rng) {
		if (rng.nextInt(5) == 0) {
			return NO_TRANSFER;
		}
		return new MinimumTransferSeconds(rng.nextInt(601));
	}

	static boolean refDominates(
		int lStart, int rStart,
		int lArrival, int rArrival,
		int lBoardings, int rBoardings,
		byte lWarnings, byte rWarnings,
		int lAccessSec, int rAccessSec,
		int lAccessMeters, int rAccessMeters,
		int lStairs, int rStairs,
		ConnectionSlack lSlack,
		ConnectionSlack rSlack
	) {
		// #461: 시작 시각은 상태 지배 차원이 아니다. 인자는 무작위 입력의 기록용으로만 남긴다.
		boolean noWorse = lArrival <= rArrival
			&& lAccessSec <= rAccessSec
			&& lAccessMeters <= rAccessMeters
			&& lStairs <= rStairs
			&& ConnectionSlack.compareSafety(lSlack, rSlack) >= 0
			&& lBoardings <= rBoardings
			&& (lWarnings & rWarnings) == lWarnings;

		if (!noWorse) {
			return false;
		}

		return lArrival < rArrival
			|| lAccessSec < rAccessSec
			|| lAccessMeters < rAccessMeters
			|| lStairs < rStairs
			|| ConnectionSlack.compareSafety(lSlack, rSlack) > 0
			|| lBoardings < rBoardings
			|| lWarnings != rWarnings;
	}
}
