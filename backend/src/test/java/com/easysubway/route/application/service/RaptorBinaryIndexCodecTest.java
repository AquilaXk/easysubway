package com.easysubway.route.application.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.easysubway.journey.application.JourneyRaptorQuery;
import com.easysubway.journey.application.JourneyRequest;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.CarDoorHint;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.GapGrade;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.HeightDiffGrade;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayEdge;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayNode;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PlatformGap;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PlatformGapKey;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteAccessData;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteEdgeEvidence;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteTimetable;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.ServiceCalendar;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.ServiceCalendarDate;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransferRule;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitRoute;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitStopTime;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitTrip;
import com.easysubway.route.application.service.RaptorBinaryIndexCodec.EncodedIndex;
import com.github.luben.zstd.Zstd;
import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZonedDateTime;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

@DisplayName("Binary RAPTOR index codec equivalence, cold-load benchmark, and Fail-Closed security")
class RaptorBinaryIndexCodecTest {

	private static final String BUNDLE_SHA = "a".repeat(64);
	private static final String REQUEST_ID = "01K1Y000000000000000000000";

	@Test
	@DisplayName("bit-for-bit compiled timetable and RAPTOR itinerary equivalence on METRO grid + rich access metadata")
	void roundTripsCompiledTimetableWithBitForBitEquivalence(@TempDir Path tempDir) throws Exception {
		RouteTimetable metroSource = JourneyEngineBenchmarkBundle.build(JourneyEngineBenchmarkBundle.METRO);
		RaptorCompiledTimetable original = new RaptorCompiledTimetable(metroSource, BUNDLE_SHA, 7L);

		EncodedIndex encoded = RaptorBinaryIndexCodec.encode(original);
		RaptorCompiledTimetable decoded = RaptorBinaryIndexCodec.decode(
			encoded.zstdBytes(), encoded.sha256Hex(), BUNDLE_SHA, 7L);

		assertCompiledStateEquivalent(original, decoded);

		// Verify identical RAPTOR search results across multiple OD pairs
		RouteTimetableRaptorPlanner planner = new RouteTimetableRaptorPlanner();
		Instant readyAt = ZonedDateTime.of(
			JourneyEngineSyntheticBundles.WEDNESDAY, java.time.LocalTime.of(8, 15),
			RouteTimetableRaptorPlanner.SERVICE_ZONE).toInstant();
		List<String[]> odPairs = List.of(
			new String[] {JourneyEngineBenchmarkBundle.station(0, 0), JourneyEngineBenchmarkBundle.station(14, 14)},
			new String[] {JourneyEngineBenchmarkBundle.station(2, 10), JourneyEngineBenchmarkBundle.station(12, 4)},
			new String[] {JourneyEngineBenchmarkBundle.station(0, 14), JourneyEngineBenchmarkBundle.station(14, 0)}
		);
		for (String[] od : odPairs) {
			JourneyRaptorQuery q = new JourneyRaptorQuery(
				REQUEST_ID, od[0], od[1], new JourneyRaptorQuery.DepartAt(readyAt),
				JourneyRequest.TimePolicy.TIMETABLE_REQUIRED, JourneyRequest.WalkingPace.STANDARD,
				JourneyRequest.MobilityProfile.STANDARD, JourneyRequest.ConstraintMode.NONE, 3, 3, () -> false);
			var expectedPlan = planner.journeyItineraries(q, original);
			var actualPlan = planner.journeyItineraries(q, decoded);
			assertThat(actualPlan.itineraries()).isEqualTo(expectedPlan.itineraries());
			assertThat(actualPlan.scanMetrics()).isEqualTo(expectedPlan.scanMetrics());
		}

		// Also verify rich fixture with calendar exceptions, out-of-station footpaths, platform gaps, car door hints
		RouteTimetable richSource = richAccessFixture();
		RaptorCompiledTimetable richOriginal = new RaptorCompiledTimetable(richSource, BUNDLE_SHA, 3L);
		EncodedIndex richEncoded = RaptorBinaryIndexCodec.encode(richOriginal);
		RaptorBinaryIndexCodec.writeEncodedIndex(tempDir, richEncoded);
		RaptorCompiledTimetable richFromDir = RaptorBinaryIndexCodec.readFromDirectoryIfValid(tempDir, BUNDLE_SHA, 3L);
		assertThat(richFromDir).isNotNull();
		assertCompiledStateEquivalent(richOriginal, richFromDir);
		assertThat(richFromDir.platformGaps("st-a", "line-1", "up"))
			.isEqualTo(richOriginal.platformGaps("st-a", "line-1", "up"));
		assertThat(richFromDir.selectAlightingCarDoors("st-a", "line-1", "up", true, true))
			.isEqualTo(richOriginal.selectAlightingCarDoors("st-a", "line-1", "up", true, true));
		assertThat(RaptorBinaryIndexCodec.readFromDirectoryIfValid(tempDir, BUNDLE_SHA, 999L)).isNull();

		// Invalid generation in BinaryState fails closed
		var badGenState = richOriginal.toBinaryState();
		var zeroGenState = new RaptorCompiledTimetable.BinaryState(
			badGenState.routeBundleSha256(), 0L, badGenState.stationIds(), badGenState.lineIds(),
			badGenState.routeIds(), badGenState.routeLineIds(), badGenState.tripIds(), badGenState.tripDirections(),
			badGenState.platformGapsByKey(), badGenState.carDoorHintsByStationLine(), badGenState.scheduledTrips(),
			badGenState.stopsByPattern(), badGenState.patternsByStop(), badGenState.tripIndicesByPattern(),
			badGenState.patternByScheduledTrip(), badGenState.serviceCount(), badGenState.serviceIndexByScheduledTrip(),
			badGenState.serviceIndicesByPattern(), badGenState.calendarsByDayIndex(), badGenState.exceptionsByDateIndex(),
			badGenState.accessTransitions(), badGenState.minPatternRunningTimes(), badGenState.lineByPatternPosition(),
			badGenState.singleLineByPattern(), badGenState.patternHasItx(), badGenState.patternAllItx(),
			badGenState.patternHasExpress(), badGenState.patternAllExpress(), badGenState.stopOccurrences(),
			badGenState.packedFirstPatternPosByStop(), badGenState.slotOfStopInPattern(),
			badGenState.stationLineOffsets(), badGenState.stationLines(), badGenState.stationSlotOffsets(),
			badGenState.totalStationSlots());
		assertThatThrownBy(() -> RaptorCompiledTimetable.fromBinaryState(zeroGenState))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("generation");
	}

	@Test
	@DisplayName("binary RAPTOR index cold load is significantly faster than full timetable compilation on METRO grid")
	void binaryColdLoadOutperformsFullCompilationOnMetroGrid() {
		RouteTimetable metroSource = JourneyEngineBenchmarkBundle.build(JourneyEngineBenchmarkBundle.METRO);
		// Warmup JIT
		RaptorCompiledTimetable warmup = new RaptorCompiledTimetable(metroSource, BUNDLE_SHA, 1L);
		EncodedIndex encoded = RaptorBinaryIndexCodec.encode(warmup);
		RaptorBinaryIndexCodec.decode(encoded.zstdBytes(), encoded.sha256Hex(), BUNDLE_SHA, 1L);

		int iterations = 3;
		long compileBestNs = Long.MAX_VALUE;
		long decodeBestNs = Long.MAX_VALUE;
		for (int i = 0; i < iterations; i += 1) {
			long t0 = System.nanoTime();
			RaptorCompiledTimetable compiled = new RaptorCompiledTimetable(metroSource, BUNDLE_SHA, 1L);
			long t1 = System.nanoTime();
			compileBestNs = Math.min(compileBestNs, t1 - t0);
			assertThat(compiled.scheduledTripCount()).isGreaterThan(5_000);

			long d0 = System.nanoTime();
			RaptorCompiledTimetable loaded = RaptorBinaryIndexCodec.decode(
				encoded.zstdBytes(), encoded.sha256Hex(), BUNDLE_SHA, 1L);
			long d1 = System.nanoTime();
			decodeBestNs = Math.min(decodeBestNs, d1 - d0);
			assertThat(loaded.scheduledTripCount()).isEqualTo(compiled.scheduledTripCount());
		}

		double compileMs = compileBestNs / 1_000_000.0;
		double decodeMs = decodeBestNs / 1_000_000.0;
		double speedup = compileMs / Math.max(0.01, decodeMs);
		System.out.printf(
			"BENCHMARK[RaptorBinaryIndex METRO 192-st/16-line]: compile=%.2fms decode=%.2fms speedup=%.2fx zstdBytes=%d%n",
			compileMs, decodeMs, speedup, encoded.zstdBytes().length);

		assertThat(decodeBestNs).isLessThan(compileBestNs);
	}

	@Test
	@DisplayName("Fail-Closed rejects corrupted, truncated, tampered, wrong-version, mismatched-identity, and oversized payloads")
	void failClosedRejectsMalformedOrOversizedPayloads() throws Exception {
		RaptorCompiledTimetable original = new RaptorCompiledTimetable(richAccessFixture(), BUNDLE_SHA, 2L);
		EncodedIndex encoded = RaptorBinaryIndexCodec.encode(original);
		byte[] validBytes = encoded.zstdBytes();
		String validSha = encoded.sha256Hex();

		// 1. Flipped bit -> SHA-256 mismatch
		byte[] tampered = validBytes.clone();
		tampered[tampered.length - 1] ^= 0x01;
		assertThatThrownBy(() -> RaptorBinaryIndexCodec.decode(tampered, validSha, BUNDLE_SHA, 2L))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("SHA-256 mismatch");

		// 2. Truncated zstd bytes with matching sha256 -> decompression failure
		byte[] truncated = Arrays.copyOf(validBytes, Math.max(1, validBytes.length / 2));
		String truncatedSha = RaptorBinaryIndexCodec.sha256Hex(truncated);
		assertThatThrownBy(() -> RaptorBinaryIndexCodec.decode(truncated, truncatedSha, BUNDLE_SHA, 2L))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("decompression failed");

		// 3. Mismatched bundle SHA-256 or generation
		assertThatThrownBy(() -> RaptorBinaryIndexCodec.decode(validBytes, validSha, "b".repeat(64), 2L))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("routeBundleSha256 mismatch");
		assertThatThrownBy(() -> RaptorBinaryIndexCodec.decode(validBytes, validSha, BUNDLE_SHA, 3L))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("generation mismatch");

		// 4. Wrong magic
		byte[] badMagicRaw = rawHeader(0xDEADBEEF, RaptorBinaryIndexCodec.FORMAT_VERSION, BUNDLE_SHA, 2L, 0);
		byte[] badMagicZst = Zstd.compress(badMagicRaw);
		assertThatThrownBy(() -> RaptorBinaryIndexCodec.decode(
			badMagicZst, RaptorBinaryIndexCodec.sha256Hex(badMagicZst), BUNDLE_SHA, 2L))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("magic");

		// 5. Unsupported format version
		byte[] badVerRaw = rawHeader(RaptorBinaryIndexCodec.MAGIC, 99, BUNDLE_SHA, 2L, 0);
		byte[] badVerZst = Zstd.compress(badVerRaw);
		assertThatThrownBy(() -> RaptorBinaryIndexCodec.decode(
			badVerZst, RaptorBinaryIndexCodec.sha256Hex(badVerZst), BUNDLE_SHA, 2L))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("format version");

		// 6. Forged oversized table count rejected BEFORE allocation
		byte[] hugeCountRaw = rawHeader(RaptorBinaryIndexCodec.MAGIC, RaptorBinaryIndexCodec.FORMAT_VERSION,
			BUNDLE_SHA, 2L, Integer.MAX_VALUE);
		byte[] hugeCountZst = Zstd.compress(hugeCountRaw);
		assertThatThrownBy(() -> RaptorBinaryIndexCodec.decode(
			hugeCountZst, RaptorBinaryIndexCodec.sha256Hex(hugeCountZst), BUNDLE_SHA, 2L))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("count out of bounds");

		// 7. Decompression size bomb exceeds maxDecompressedBytes
		assertThatThrownBy(() -> RaptorBinaryIndexCodec.decode(validBytes, validSha, BUNDLE_SHA, 2L, 64))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("decompression limit");
	}

	private static byte[] rawHeader(int magic, int version, String sha, long gen, int poolCount) throws Exception {
		ByteArrayOutputStream baos = new ByteArrayOutputStream();
		try (DataOutputStream out = new DataOutputStream(baos)) {
			out.writeInt(magic);
			out.writeInt(version);
			out.write(sha.getBytes(StandardCharsets.US_ASCII));
			out.writeLong(gen);
			out.writeInt(poolCount);
		}
		return baos.toByteArray();
	}

	private static void assertCompiledStateEquivalent(RaptorCompiledTimetable expected, RaptorCompiledTimetable actual) {
		var a = expected.toBinaryState();
		var b = actual.toBinaryState();
		assertThat(b.routeBundleSha256()).isEqualTo(a.routeBundleSha256());
		assertThat(b.generation()).isEqualTo(a.generation());
		assertThat(b.stationIds()).containsExactly(a.stationIds());
		assertThat(b.lineIds()).containsExactly(a.lineIds());
		assertThat(b.routeIds()).containsExactly(a.routeIds());
		assertThat(b.routeLineIds()).isEqualTo(a.routeLineIds());
		assertThat(b.tripIds()).containsExactly(a.tripIds());
		assertThat(b.tripDirections()).containsExactly(a.tripDirections());
		assertThat(b.stopsByPattern()).isDeepEqualTo(a.stopsByPattern());
		assertThat(b.patternsByStop()).isDeepEqualTo(a.patternsByStop());
		assertThat(b.tripIndicesByPattern()).isDeepEqualTo(a.tripIndicesByPattern());
		assertThat(b.patternByScheduledTrip()).containsExactly(a.patternByScheduledTrip());
		assertThat(b.serviceCount()).isEqualTo(a.serviceCount());
		assertThat(b.serviceIndexByScheduledTrip()).containsExactly(a.serviceIndexByScheduledTrip());
		assertThat(b.serviceIndicesByPattern()).isDeepEqualTo(a.serviceIndicesByPattern());
		assertThat(b.minPatternRunningTimes()).isDeepEqualTo(a.minPatternRunningTimes());
		assertThat(b.lineByPatternPosition()).isDeepEqualTo(a.lineByPatternPosition());
		assertThat(b.singleLineByPattern()).containsExactly(a.singleLineByPattern());
		assertThat(b.patternHasItx()).containsExactly(a.patternHasItx());
		assertThat(b.patternAllItx()).containsExactly(a.patternAllItx());
		assertThat(b.patternHasExpress()).containsExactly(a.patternHasExpress());
		assertThat(b.patternAllExpress()).containsExactly(a.patternAllExpress());
		assertThat(b.stopOccurrences()).isDeepEqualTo(a.stopOccurrences());
		assertThat(b.packedFirstPatternPosByStop()).isDeepEqualTo(a.packedFirstPatternPosByStop());
		assertThat(b.slotOfStopInPattern()).isDeepEqualTo(a.slotOfStopInPattern());
		assertThat(b.stationLineOffsets()).containsExactly(a.stationLineOffsets());
		assertThat(b.stationLines()).containsExactly(a.stationLines());
		assertThat(b.stationSlotOffsets()).containsExactly(a.stationSlotOffsets());
		assertThat(b.totalStationSlots()).isEqualTo(a.totalStationSlots());
		assertThat(b.scheduledTrips()).hasSameSizeAs(a.scheduledTrips());
		for (int i = 0; i < a.scheduledTrips().size(); i += 1) {
			var tExp = a.scheduledTrips().get(i);
			var tAct = b.scheduledTrips().get(i);
			assertThat(tAct.trip()).isEqualTo(tExp.trip());
			assertThat(tAct.route()).isEqualTo(tExp.route());
			assertThat(tAct.stops()).isEqualTo(tExp.stops());
			assertThat(tAct.times().arrivalSecondsDirect()).containsExactly(tExp.times().arrivalSecondsDirect());
			assertThat(tAct.times().departureSecondsDirect()).containsExactly(tExp.times().departureSecondsDirect());
		}
		var accExp = a.accessTransitions().toBinaryState();
		var accAct = b.accessTransitions().toBinaryState();
		assertThat(accAct.transferKeys()).containsExactly(accExp.transferKeys());
		assertThat(accAct.explicitTransferKeys()).containsExactly(accExp.explicitTransferKeys());
		assertThat(accAct.transferTransitions()).isDeepEqualTo(accExp.transferTransitions());
		assertThat(accAct.durationSeconds()).containsExactly(accExp.durationSeconds());
		assertThat(accAct.distanceMeters()).containsExactly(accExp.distanceMeters());
		assertThat(accAct.blockedProfiles()).containsExactly(accExp.blockedProfiles());
		assertThat(accAct.warningProfiles()).containsExactly(accExp.warningProfiles());
		assertThat(accAct.transitionFlags()).containsExactly(accExp.transitionFlags());
		assertThat(accAct.edgeIds()).containsExactly(accExp.edgeIds());
		assertThat(accAct.verificationStatuses()).containsExactly(accExp.verificationStatuses());
		assertThat(accAct.outOfStationFootpaths()).isEqualTo(accExp.outOfStationFootpaths());
		assertThat(accAct.unsupportedTransferCount()).isEqualTo(accExp.unsupportedTransferCount());
	}

	private static RouteTimetable richAccessFixture() {
		ServiceCalendar cal = new ServiceCalendar("wk", true, true, true, true, true, false, false,
			LocalDate.of(2026, 1, 1), LocalDate.of(2026, 12, 31), "Asia/Seoul");
		ServiceCalendarDate exc = new ServiceCalendarDate("wk", LocalDate.of(2026, 9, 5), 1);
		ServiceCalendarDate unusedExc = new ServiceCalendarDate("unused-service", LocalDate.of(2026, 9, 6), 1);
		PathwayNode nA1 = new PathwayNode("st-a:line-1", "st-a", "line-1", "PLATFORM");
		PathwayNode nB2 = new PathwayNode("st-b:line-2", "st-b", "line-2", "PLATFORM");
		PathwayNode nC1 = new PathwayNode("st-c:line-1", "st-c", "line-1", "PLATFORM");
		PathwayEdge fpEdge = new PathwayEdge(
			"edge-fp", "st-a:line-1", "st-b:line-2", 180, 120,
			true, false, 95, "AVAILABLE", "OFFICIAL_SOURCE", "VERIFIED", "edge-fp", "STEP_FREE");
		PathwayEdge fpEdge2 = new PathwayEdge(
			"edge-fp-2", "st-c:line-1", "st-b:line-2", 240, 160,
			true, false, 95, "AVAILABLE", "OFFICIAL_SOURCE", "VERIFIED", "edge-fp-2", "STEP_FREE");
		TransferRule fpRule = new TransferRule(
			"rule-fp", "st-a", "line-1", "st-b", "line-2", "OUT_OF_STATION", 180, "edge-fp", "edge-fp", "VERIFIED");
		TransferRule fpRule2 = new TransferRule(
			"rule-fp-2", "st-c", "line-1", "st-b", "line-2", "OUT_OF_STATION", 240, "edge-fp-2", "edge-fp-2", "VERIFIED");
		RouteEdgeEvidence fpEvidence = new RouteEdgeEvidence(
			"ev-fp", "st-b", "line-2", "edge-fp", "TRANSFER", "OFFICIAL_SOURCE", "VERIFIED", true, null);
		RouteEdgeEvidence fpEvidence2 = new RouteEdgeEvidence(
			"ev-fp-2", "st-b", "line-2", "edge-fp-2", "TRANSFER", "OFFICIAL_SOURCE", "VERIFIED", true, null);
		CarDoorHint hint = new CarDoorHint("st-a", "line-1", "UP", "TRANSFER", 3, 2);
		PlatformGap gap = new PlatformGap("1-1", 1, 1, GapGrade.WIDE, HeightDiffGrade.HIGH, true);
		return new RouteTimetable(
			List.of(cal),
			List.of(exc, unusedExc),
			List.of(
				new TransitRoute("r-1", "line-1", "1", "Line 1", "up", "Asia/Seoul"),
				new TransitRoute("r-2", "line-2", "2", "Line 2", "up", "Asia/Seoul")
			),
			List.of(
				new TransitTrip("t-1", "r-1", "wk", "st-b", "up", "SUBWAY", "LOCAL", "1001", 0),
				new TransitTrip("t-2", "r-2", "wk", "st-c", "up", "SUBWAY", "EXPRESS", "2001", 0)
			),
			List.of(
				new TransitStopTime("t-1", 1, "st-a", "line-1", 28_800, 28_800, 0, 0),
				new TransitStopTime("t-1", 2, "st-b", "line-1", 29_100, 29_100, 0, 0),
				new TransitStopTime("t-1", 3, "st-c", "line-1", 29_400, 29_400, 0, 0),
				new TransitStopTime("t-2", 1, "st-b", "line-2", 29_400, 29_400, 0, 0),
				new TransitStopTime("t-2", 2, "st-c", "line-2", 29_800, 29_800, 0, 0)
			),
			List.of(new com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitFrequency(
				"t-1", 28_800, 30_000, 600, true)),
			List.of(),
			null,
			new RouteAccessData(
				List.of(nA1, nB2, nC1),
				List.of(fpEdge, fpEdge2),
				List.of(fpRule, fpRule2),
				List.of(fpEvidence, fpEvidence2),
				List.of(hint),
				Map.of(new PlatformGapKey("st-a", "line-1", "UP"), List.of(gap))
			)
		);
	}
}
