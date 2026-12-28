/*
 * Copyright (c) 2026 EasySubway. All rights reserved.
 *
 * Versioned Zstd-compressed binary RAPTOR timetable index codec with SHA-256
 * verification and Fail-Closed bounds checks.
 */
package com.easysubway.route.application.service;

import com.easysubway.common.domain.Sha256Hex;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.CarDoorHint;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.GapGrade;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.HeightDiffGrade;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PlatformGap;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PlatformGapKey;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitRoute;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitTrip;
import com.easysubway.route.application.service.RaptorActiveServiceDay.PrimitiveTripTimes;
import com.easysubway.route.application.service.RaptorCompiledTimetable.BinaryState;
import com.easysubway.route.application.service.RaptorCompiledTimetable.DateExceptionEntry;
import com.easysubway.route.application.service.RaptorCompiledTimetable.DayCalendarEntry;
import com.easysubway.route.application.service.RaptorTimetableModels.CarDoorStationLineKey;
import com.easysubway.route.application.service.RaptorTimetableModels.ScheduledTrip;
import com.easysubway.route.application.service.RaptorTimetableModels.StopPatternTemplate;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.OutOfStationFootpath;
import com.github.luben.zstd.Zstd;
import com.github.luben.zstd.ZstdInputStream;
import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * 사전 컴파일된 바이너리 RAPTOR 인덱스({@code raptor-index.bin.zst} + SHA-256) 직렬화·역직렬화 코덱.
 *
 * <p>SQLite 파싱 및 패턴·환승 그래프 컴파일을 건너뛰고 평면 원시 배열을 곧바로 복원한다.
 * 비신뢰·손상·변조·버전 불일치·크기 상한 초과 입력은 배열 할당 전에 모두 Fail-Closed로 거부한다.</p>
 */
public final class RaptorBinaryIndexCodec {

	public static final String INDEX_FILE_NAME = "raptor-index.bin.zst";
	public static final String SHA256_FILE_NAME = "raptor-index.bin.zst.sha256";

	// 프로토콜·포맷 고정 상수: "ESWR" (EasySubway RAPTOR) 매직 넘버와 버전 1.
	static final int MAGIC = 0x45535752;
	static final int FORMAT_VERSION = 2;
	// 실측·안전 상한: RouteBundleSqliteRuntimeCompiler.MAX_TOTAL_DECOMPRESSED_BYTES(192 MiB)와 동일.
	static final int MAX_DECOMPRESSED_BYTES = 192 * 1024 * 1024;
	// 안전 상한: 악의적·손상 헤더의 과대 할당을 막는 테이블별 항목 상한.
	static final int MAX_STRING_POOL_SIZE = 2_000_000;
	static final int MAX_STRING_UTF8_BYTES = 16_384;
	static final int MAX_TABLE_ENTRIES = 4_000_000;
	// 프로토콜·안전 상한: RaptorCompiledTimetable 16비트 패턴/정차 위치 패킹 한계(65,535).
	static final int MAX_PACKED_16BIT = 65_535;
	// 임의(휴리스틱) 값: zstd 압축 레벨 3(압축 속도와 해제 속도 균형).
	private static final int ZSTD_COMPRESSION_LEVEL = 3;
	private static final int DAY_COUNT = 7;

	private RaptorBinaryIndexCodec() {}

	public static final class EncodedIndex {
		private final byte[] zstdBytes;
		private final String sha256Hex;

		public EncodedIndex(byte[] zstdBytes, String sha256Hex) {
			Objects.requireNonNull(zstdBytes, "zstdBytes");
			if (zstdBytes.length == 0) {
				throw new IllegalArgumentException("zstdBytes must not be empty");
			}
			this.zstdBytes = zstdBytes.clone();
			if (sha256Hex == null || !Sha256Hex.isLowercaseHex64(sha256Hex)) {
				throw new IllegalArgumentException("sha256Hex must be lowercase SHA-256");
			}
			this.sha256Hex = sha256Hex;
		}

		public byte[] zstdBytes() {
			return zstdBytes.clone();
		}

		public String sha256Hex() {
			return sha256Hex;
		}
	}

	public static EncodedIndex encode(RaptorRouteBundleRuntimeView runtimeView) {
		Objects.requireNonNull(runtimeView, "runtimeView");
		return encode(runtimeView.compiledTimetable(), runtimeView.routeBundleSha256(), runtimeView.generation());
	}

	static EncodedIndex encode(RaptorCompiledTimetable timetable) {
		Objects.requireNonNull(timetable, "timetable");
		return encode(timetable, timetable.routeBundleSha256(), timetable.generation());
	}

	static EncodedIndex encode(
		RaptorCompiledTimetable timetable,
		String routeBundleSha256,
		long generation
	) {
		Objects.requireNonNull(timetable, "timetable");
		if (!Sha256Hex.isLowercaseHex64(routeBundleSha256)) {
			throw new IllegalArgumentException("routeBundleSha256 must be lowercase SHA-256");
		}
		if (generation < 1) {
			throw new IllegalArgumentException("generation must be positive");
		}
		BinaryState state = timetable.toBinaryState();
		byte[] rawPayload = serializePayload(state, routeBundleSha256, generation);
		if (rawPayload.length > MAX_DECOMPRESSED_BYTES) {
			throw new IllegalArgumentException("binary RAPTOR index exceeds max decompressed size: " + rawPayload.length);
		}
		byte[] compressed = Zstd.compress(rawPayload, ZSTD_COMPRESSION_LEVEL);
		if (Zstd.isError(compressed.length)) {
			throw new IllegalStateException("zstd compression failed");
		}
		return new EncodedIndex(compressed, sha256Hex(compressed));
	}

	public static EncodedIndex writeToDirectory(Path directory, RaptorRouteBundleRuntimeView runtimeView) throws IOException {
		Objects.requireNonNull(directory, "directory");
		EncodedIndex encoded = encode(runtimeView);
		writeEncodedIndex(directory, encoded);
		return encoded;
	}

	static void writeEncodedIndex(Path directory, EncodedIndex encoded) throws IOException {
		Files.createDirectories(directory);
		Path targetBin = directory.resolve(INDEX_FILE_NAME);
		Path targetSha = directory.resolve(SHA256_FILE_NAME);
		Path tmpBin = Files.createTempFile(directory, ".raptor-index-", ".bin.zst.tmp");
		Path tmpSha = Files.createTempFile(directory, ".raptor-index-", ".sha256.tmp");
		try {
			Files.write(tmpBin, encoded.zstdBytes());
			Files.writeString(tmpSha, encoded.sha256Hex() + "\n", StandardCharsets.UTF_8);
			moveAtomically(tmpBin, targetBin);
			moveAtomically(tmpSha, targetSha);
		} finally {
			Files.deleteIfExists(tmpBin);
			Files.deleteIfExists(tmpSha);
		}
	}

	private static void moveAtomically(Path source, Path target) throws IOException {
		try {
			Files.move(source, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
		} catch (AtomicMoveNotSupportedException ignored) {
			Files.move(source, target, StandardCopyOption.REPLACE_EXISTING);
		}
	}

	static RaptorCompiledTimetable decode(
		byte[] zstdBytes,
		String expectedSha256,
		String expectedRouteBundleSha256,
		long expectedGeneration
	) {
		return decode(zstdBytes, expectedSha256, expectedRouteBundleSha256, expectedGeneration, MAX_DECOMPRESSED_BYTES);
	}

	static RaptorCompiledTimetable decode(
		byte[] zstdBytes,
		String expectedSha256,
		String expectedRouteBundleSha256,
		long expectedGeneration,
		int maxDecompressedBytes
	) {
		if (zstdBytes == null || zstdBytes.length == 0) {
			throw new IllegalArgumentException("binary RAPTOR index bytes must not be empty");
		}
		if (expectedSha256 == null || !Sha256Hex.isLowercaseHex64(expectedSha256)) {
			throw new IllegalArgumentException("expectedSha256 must be lowercase SHA-256");
		}
		if (expectedRouteBundleSha256 == null || !Sha256Hex.isLowercaseHex64(expectedRouteBundleSha256)) {
			throw new IllegalArgumentException("expectedRouteBundleSha256 must be lowercase SHA-256");
		}
		if (expectedGeneration < 1) {
			throw new IllegalArgumentException("expectedGeneration must be positive");
		}
		if (maxDecompressedBytes < 1 || maxDecompressedBytes > MAX_DECOMPRESSED_BYTES) {
			throw new IllegalArgumentException("maxDecompressedBytes is invalid");
		}
		String actualSha256 = sha256Hex(zstdBytes);
		if (!expectedSha256.equals(actualSha256)) {
			throw new IllegalArgumentException("binary RAPTOR index SHA-256 mismatch");
		}
		byte[] decompressed = decompressBounded(zstdBytes, maxDecompressedBytes);
		return deserializePayload(decompressed, expectedRouteBundleSha256, expectedGeneration);
	}

	static RaptorCompiledTimetable readFromDirectoryIfValid(
		Path directory,
		String expectedRouteBundleSha256,
		long expectedGeneration
	) {
		if (directory == null) {
			return null;
		}
		Path binPath = directory.resolve(INDEX_FILE_NAME);
		Path shaPath = directory.resolve(SHA256_FILE_NAME);
		if (!Files.isRegularFile(binPath) || !Files.isRegularFile(shaPath)) {
			return null;
		}
		try {
			String sha = Files.readString(shaPath, StandardCharsets.UTF_8).strip();
			byte[] bytes = Files.readAllBytes(binPath);
			return decode(bytes, sha, expectedRouteBundleSha256, expectedGeneration);
		} catch (IOException | RuntimeException exception) {
			return null;
		}
	}

	private static byte[] decompressBounded(byte[] zstdBytes, int maxBytes) {
		try (var zstdIn = new ZstdInputStream(new ByteArrayInputStream(zstdBytes));
			var out = new ByteArrayOutputStream(Math.min(maxBytes, 65_536))) {
			byte[] buffer = new byte[16_384];
			int total = 0;
			int read;
			while ((read = zstdIn.read(buffer)) != -1) {
				total += read;
				if (total > maxBytes) {
					throw new IllegalArgumentException("binary RAPTOR index exceeds decompression limit: " + maxBytes);
				}
				out.write(buffer, 0, read);
			}
			return out.toByteArray();
		} catch (IOException exception) {
			throw new IllegalArgumentException("binary RAPTOR index decompression failed", exception);
		}
	}

	private static byte[] serializePayload(BinaryState state, String bundleSha256, long generation) {
		StringPoolBuilder pool = new StringPoolBuilder();
		// Pre-intern all strings so the string table is written once at the beginning.
		internStrings(pool, state);

		ByteArrayOutputStream baos = new ByteArrayOutputStream(65_536);
		try (DataOutputStream out = new DataOutputStream(baos)) {
			out.writeInt(MAGIC);
			out.writeInt(FORMAT_VERSION);
			byte[] shaBytes = bundleSha256.getBytes(StandardCharsets.US_ASCII);
			out.write(shaBytes);
			out.writeLong(generation);

			// 1. String pool
			List<String> strings = pool.strings();
			out.writeInt(strings.size());
			for (String s : strings) {
				byte[] utf8 = s.getBytes(StandardCharsets.UTF_8);
				out.writeInt(utf8.length);
				out.write(utf8);
			}

			// 2. Identity tables
			writeStringArray(out, pool, state.stationIds());
			writeStringArray(out, pool, state.lineIds());
			writeStringArray(out, pool, state.routeIds());
			writeStringArray(out, pool, state.routeLineIds().toArray(String[]::new));
			writeStringArray(out, pool, state.tripIds());
			writeStringArray(out, pool, state.tripDirections());

			// 3. Deduplicated routes & stop pattern templates
			List<TransitRoute> routes = new ArrayList<>();
			Map<TransitRoute, Integer> routeIndices = new HashMap<>();
			List<StopPatternTemplate> templates = new ArrayList<>();
			Map<StopPatternTemplate, Integer> templateIndices = new HashMap<>();
			for (ScheduledTrip st : state.scheduledTrips()) {
				if (st.route() != null && !routeIndices.containsKey(st.route())) {
					routeIndices.put(st.route(), routes.size());
					routes.add(st.route());
				}
				if (!templateIndices.containsKey(st.stops())) {
					templateIndices.put(st.stops(), templates.size());
					templates.add(st.stops());
				}
			}
			out.writeInt(routes.size());
			for (TransitRoute r : routes) {
				out.writeInt(pool.id(r.id()));
				out.writeInt(pool.id(r.lineId()));
				out.writeInt(pool.id(r.routeShortName()));
				out.writeInt(pool.id(r.routeLongName()));
				out.writeInt(pool.id(r.directionName()));
				out.writeInt(pool.id(r.timezone()));
			}
			out.writeInt(templates.size());
			for (StopPatternTemplate tpl : templates) {
				String[] stIds = tpl.stationIdsDirect();
				String[] lnIds = tpl.lineIdsDirect();
				int[] seqs = tpl.stopSequencesDirect();
				byte[] pickups = tpl.pickupTypesDirect();
				byte[] dropOffs = tpl.dropOffTypesDirect();
				out.writeInt(stIds.length);
				for (int i = 0; i < stIds.length; i += 1) {
					out.writeInt(pool.id(stIds[i]));
					out.writeInt(pool.id(lnIds[i]));
					out.writeInt(seqs[i]);
					out.writeByte(pickups[i]);
					out.writeByte(dropOffs[i]);
				}
			}

			// 4. Scheduled trips
			out.writeInt(state.scheduledTrips().size());
			for (ScheduledTrip st : state.scheduledTrips()) {
				TransitTrip t = st.trip();
				out.writeInt(st.index());
				out.writeInt(pool.id(t.id()));
				out.writeInt(pool.id(t.routeId()));
				out.writeInt(pool.id(t.serviceId()));
				out.writeInt(pool.id(t.tripHeadsign()));
				out.writeInt(pool.id(t.directionId()));
				out.writeInt(pool.id(t.serviceClass()));
				out.writeInt(pool.id(t.servicePattern()));
				out.writeInt(pool.id(t.trainNo()));
				out.writeInt(t.serviceDayStartSeconds());
				out.writeInt(st.route() == null ? -1 : routeIndices.get(st.route()));
				out.writeInt(templateIndices.get(st.stops()));
				int[] arrivals = st.times().arrivalSecondsDirect();
				int[] departures = st.times().departureSecondsDirect();
				writeIntArray(out, arrivals);
				writeIntArray(out, departures);
			}

			// 5. Compiled pattern & station index arrays
			writeInt2DArray(out, state.stopsByPattern());
			writeInt2DArray(out, state.patternsByStop());
			writeInt2DArray(out, state.tripIndicesByPattern());
			writeIntArray(out, state.patternByScheduledTrip());
			out.writeInt(state.serviceCount());
			writeIntArray(out, state.serviceIndexByScheduledTrip());
			writeInt2DArray(out, state.serviceIndicesByPattern());
			writeInt2DArray(out, state.minPatternRunningTimes());
			writeInt2DArray(out, state.lineByPatternPosition());
			writeBooleanArray(out, state.singleLineByPattern());
			writeBooleanArray(out, state.patternHasItx());
			writeBooleanArray(out, state.patternAllItx());
			writeBooleanArray(out, state.patternHasExpress());
			writeBooleanArray(out, state.patternAllExpress());
			writeInt2DArray(out, state.stopOccurrences());
			writeInt2DArray(out, state.packedFirstPatternPosByStop());
			writeInt2DArray(out, state.slotOfStopInPattern());
			writeIntArray(out, state.stationLineOffsets());
			writeIntArray(out, state.stationLines());
			writeIntArray(out, state.stationSlotOffsets());
			out.writeInt(state.totalStationSlots());

			// 6. Service calendars & date exceptions
			for (int d = 0; d < DAY_COUNT; d += 1) {
				DayCalendarEntry[] entries = state.calendarsByDayIndex()[d];
				out.writeInt(entries.length);
				for (DayCalendarEntry e : entries) {
					out.writeInt(e.serviceIndex());
					out.writeLong(e.startDate().toEpochDay());
					out.writeLong(e.endDate().toEpochDay());
				}
			}
			out.writeInt(state.exceptionsByDateIndex().size());
			for (Map.Entry<LocalDate, DateExceptionEntry[]> entry : state.exceptionsByDateIndex().entrySet()) {
				out.writeLong(entry.getKey().toEpochDay());
				out.writeInt(entry.getValue().length);
				for (DateExceptionEntry e : entry.getValue()) {
					out.writeInt(e.serviceIndex());
					out.writeInt(e.exceptionType());
				}
			}

			// 7. Access transitions
			RaptorAccessTransitions.BinaryState acc = state.accessTransitions().toBinaryState();
			out.writeInt(acc.stationCount());
			out.writeInt(acc.lineCount());
			writeLongArray(out, acc.transferKeys());
			writeLongArray(out, acc.explicitTransferKeys());
			writeInt2DArray(out, acc.transferTransitions());
			writeIntArray(out, acc.durationSeconds());
			writeIntArray(out, acc.distanceMeters());
			writeIntArray(out, acc.blockedProfiles());
			writeIntArray(out, acc.warningProfiles());
			writeIntArray(out, acc.transitionFlags());
			writeStringArray(out, pool, acc.edgeIds());
			writeStringArray(out, pool, acc.verificationStatuses());
			out.writeInt(acc.outOfStationFootpaths().size());
			for (OutOfStationFootpath fp : acc.outOfStationFootpaths()) {
				out.writeInt(fp.fromStation());
				out.writeInt(fp.fromLine());
				out.writeInt(fp.toStation());
				out.writeInt(fp.toLine());
				writeIntArray(out, fp.candidateTransitionsDirect());
			}
			out.writeInt(acc.unsupportedTransferCount());

			// 8. Platform gaps & car door hints
			out.writeInt(state.platformGapsByKey().size());
			for (Map.Entry<PlatformGapKey, List<PlatformGap>> entry : state.platformGapsByKey().entrySet()) {
				PlatformGapKey k = entry.getKey();
				out.writeInt(pool.id(k.stationId()));
				out.writeInt(pool.id(k.lineId()));
				out.writeInt(pool.id(k.direction()));
				out.writeInt(entry.getValue().size());
				for (PlatformGap gap : entry.getValue()) {
					out.writeInt(pool.id(gap.platformPosition()));
					out.writeInt(gap.carNumber() == null ? -1 : gap.carNumber());
					out.writeInt(gap.doorNumber() == null ? -1 : gap.doorNumber());
					out.writeByte(gap.gapGrade().ordinal());
					out.writeByte(gap.heightDiffGrade().ordinal());
					out.writeBoolean(gap.curved());
				}
			}
			out.writeInt(state.carDoorHintsByStationLine().size());
			for (Map.Entry<CarDoorStationLineKey, List<CarDoorHint>> entry : state.carDoorHintsByStationLine().entrySet()) {
				CarDoorStationLineKey k = entry.getKey();
				out.writeInt(pool.id(k.stationId()));
				out.writeInt(pool.id(k.lineId()));
				out.writeInt(entry.getValue().size());
				for (CarDoorHint hint : entry.getValue()) {
					out.writeInt(pool.id(hint.stationId()));
					out.writeInt(pool.id(hint.lineId()));
					out.writeInt(pool.id(hint.direction()));
					out.writeInt(pool.id(hint.targetFacilityType()));
					out.writeInt(hint.carNumber());
					out.writeInt(hint.doorNumber());
				}
			}
			out.flush();
		} catch (IOException exception) {
			throw new IllegalStateException("failed to serialize binary RAPTOR index", exception);
		}
		return baos.toByteArray();
	}

	private static void internStrings(StringPoolBuilder pool, BinaryState state) {
		pool.internAll(state.stationIds());
		pool.internAll(state.lineIds());
		pool.internAll(state.routeIds());
		for (String s : state.routeLineIds()) pool.intern(s);
		pool.internAll(state.tripIds());
		pool.internAll(state.tripDirections());
		for (ScheduledTrip st : state.scheduledTrips()) {
			TransitTrip t = st.trip();
			pool.intern(t.id());
			pool.intern(t.routeId());
			pool.intern(t.serviceId());
			pool.intern(t.tripHeadsign());
			pool.intern(t.directionId());
			pool.intern(t.serviceClass());
			pool.intern(t.servicePattern());
			pool.intern(t.trainNo());
			if (st.route() != null) {
				TransitRoute r = st.route();
				pool.intern(r.id());
				pool.intern(r.lineId());
				pool.intern(r.routeShortName());
				pool.intern(r.routeLongName());
				pool.intern(r.directionName());
				pool.intern(r.timezone());
			}
			pool.internAll(st.stops().stationIdsDirect());
			pool.internAll(st.stops().lineIdsDirect());
		}
		RaptorAccessTransitions.BinaryState acc = state.accessTransitions().toBinaryState();
		pool.internAll(acc.edgeIds());
		pool.internAll(acc.verificationStatuses());
		for (Map.Entry<PlatformGapKey, List<PlatformGap>> entry : state.platformGapsByKey().entrySet()) {
			pool.intern(entry.getKey().stationId());
			pool.intern(entry.getKey().lineId());
			pool.intern(entry.getKey().direction());
			for (PlatformGap gap : entry.getValue()) {
				pool.intern(gap.platformPosition());
			}
		}
		for (Map.Entry<CarDoorStationLineKey, List<CarDoorHint>> entry : state.carDoorHintsByStationLine().entrySet()) {
			pool.intern(entry.getKey().stationId());
			pool.intern(entry.getKey().lineId());
			for (CarDoorHint hint : entry.getValue()) {
				pool.intern(hint.stationId());
				pool.intern(hint.lineId());
				pool.intern(hint.direction());
				pool.intern(hint.targetFacilityType());
			}
		}
	}

	private static RaptorCompiledTimetable deserializePayload(
		byte[] rawBytes,
		String expectedRouteBundleSha256,
		long expectedGeneration
	) {
		try (DataInputStream in = new DataInputStream(new BufferedInputStream(new ByteArrayInputStream(rawBytes)))) {
			int magic = in.readInt();
			if (magic != MAGIC) {
				throw new IllegalArgumentException("invalid binary RAPTOR index magic: 0x" + Integer.toHexString(magic));
			}
			int version = in.readInt();
			if (version != FORMAT_VERSION) {
				throw new IllegalArgumentException("unsupported binary RAPTOR index format version: " + version);
			}
			byte[] shaBytes = in.readNBytes(64);
			if (shaBytes.length != 64) {
				throw new IllegalArgumentException("truncated binary RAPTOR index bundle sha256");
			}
			String routeBundleSha256 = new String(shaBytes, StandardCharsets.US_ASCII);
			if (!expectedRouteBundleSha256.equals(routeBundleSha256)) {
				throw new IllegalArgumentException("binary RAPTOR index routeBundleSha256 mismatch");
			}
			long generation = in.readLong();
			if (generation != expectedGeneration) {
				throw new IllegalArgumentException("binary RAPTOR index generation mismatch");
			}

			// 1. String pool
			int poolSize = requireCount(in.readInt(), MAX_STRING_POOL_SIZE, "stringPool");
			String[] pool = new String[poolSize];
			for (int i = 0; i < poolSize; i += 1) {
				int utf8Len = requireCount(in.readInt(), MAX_STRING_UTF8_BYTES, "stringUtf8Length");
				byte[] buf = in.readNBytes(utf8Len);
				if (buf.length != utf8Len) {
					throw new IllegalArgumentException("truncated string in binary RAPTOR index");
				}
				pool[i] = new String(buf, StandardCharsets.UTF_8);
			}

			// 2. Identity tables
			String[] stationIds = readStringArray(in, pool, MAX_TABLE_ENTRIES, "stationIds", false);
			String[] lineIds = readStringArray(in, pool, MAX_TABLE_ENTRIES, "lineIds", false);
			String[] routeIds = readStringArray(in, pool, MAX_TABLE_ENTRIES, "routeIds", false);
			String[] routeLineIdArr = readStringArray(in, pool, MAX_TABLE_ENTRIES, "routeLineIds", false);
			Set<String> routeLineIds = Set.copyOf(Arrays.asList(routeLineIdArr));
			String[] tripIds = readStringArray(in, pool, MAX_TABLE_ENTRIES, "tripIds", false);
			String[] tripDirections = readStringArray(in, pool, MAX_TABLE_ENTRIES, "tripDirections", true);
			if (tripDirections.length != tripIds.length) {
				throw new IllegalArgumentException("tripDirections length mismatch");
			}

			// 3. Routes & stop pattern templates
			int routeTableSize = requireCount(in.readInt(), MAX_TABLE_ENTRIES, "routes");
			TransitRoute[] routes = new TransitRoute[routeTableSize];
			for (int i = 0; i < routeTableSize; i += 1) {
				routes[i] = new TransitRoute(
					readPooledString(in, pool, false),
					readPooledString(in, pool, false),
					readPooledString(in, pool, true),
					readPooledString(in, pool, true),
					readPooledString(in, pool, true),
					readPooledString(in, pool, true)
				);
			}
			int templateCount = requireCount(in.readInt(), MAX_TABLE_ENTRIES, "templates");
			StopPatternTemplate[] templates = new StopPatternTemplate[templateCount];
			for (int i = 0; i < templateCount; i += 1) {
				int stopLen = requireCount(in.readInt(), MAX_PACKED_16BIT, "templateStops");
				String[] stIds = new String[stopLen];
				String[] lnIds = new String[stopLen];
				int[] seqs = new int[stopLen];
				byte[] pickups = new byte[stopLen];
				byte[] dropOffs = new byte[stopLen];
				for (int s = 0; s < stopLen; s += 1) {
					stIds[s] = readPooledString(in, pool, false);
					lnIds[s] = readPooledString(in, pool, false);
					seqs[s] = in.readInt();
					pickups[s] = in.readByte();
					dropOffs[s] = in.readByte();
				}
				templates[i] = new StopPatternTemplate(stIds, lnIds, seqs, pickups, dropOffs);
			}

			// 4. Scheduled trips
			int tripCount = requireCount(in.readInt(), MAX_TABLE_ENTRIES, "scheduledTrips");
			List<ScheduledTrip> scheduledTrips = new ArrayList<>(tripCount);
			for (int i = 0; i < tripCount; i += 1) {
				int idx = in.readInt();
				if (idx != i) {
					throw new IllegalArgumentException("non-dense scheduledTrip index: " + idx);
				}
				TransitTrip trip = new TransitTrip(
					readPooledString(in, pool, false),
					readPooledString(in, pool, false),
					readPooledString(in, pool, false),
					readPooledString(in, pool, true),
					readPooledString(in, pool, true),
					readPooledString(in, pool, false),
					readPooledString(in, pool, false),
					readPooledString(in, pool, true),
					in.readInt()
				);
				int routeIdx = in.readInt();
				TransitRoute route = routeIdx == -1 ? null : routes[requireIndex(routeIdx, routes.length, "routeIdx")];
				int tplIdx = requireIndex(in.readInt(), templates.length, "templateIdx");
				StopPatternTemplate tpl = templates[tplIdx];
				int[] arrivals = readIntArray(in, MAX_PACKED_16BIT, "arrivals");
				int[] departures = readIntArray(in, MAX_PACKED_16BIT, "departures");
				if (arrivals.length != departures.length || arrivals.length != tpl.pickupTypesDirect().length) {
					throw new IllegalArgumentException("trip times length mismatch");
				}
				PrimitiveTripTimes times = new PrimitiveTripTimes(
					arrivals, departures, tpl.pickupTypesDirect(), tpl.dropOffTypesDirect());
				scheduledTrips.add(new ScheduledTrip(idx, trip, route, tpl, times));
			}

			// 5. Pattern & station arrays
			int[][] stopsByPattern = readInt2DArray(in, MAX_PACKED_16BIT, MAX_PACKED_16BIT, "stopsByPattern");
			int[][] patternsByStop = readInt2DArray(in, MAX_TABLE_ENTRIES, MAX_PACKED_16BIT, "patternsByStop");
			int[][] tripIndicesByPattern = readInt2DArray(in, MAX_PACKED_16BIT, MAX_TABLE_ENTRIES, "tripIndicesByPattern");
			int[] patternByScheduledTrip = readIntArray(in, MAX_TABLE_ENTRIES, "patternByScheduledTrip");
			int serviceCount = requireCount(in.readInt(), MAX_TABLE_ENTRIES, "serviceCount");
			int[] serviceIndexByScheduledTrip = readIntArray(in, MAX_TABLE_ENTRIES, "serviceIndexByScheduledTrip");
			int[][] serviceIndicesByPattern = readInt2DArray(in, MAX_PACKED_16BIT, MAX_TABLE_ENTRIES, "serviceIndicesByPattern");
			int[][] minPatternRunningTimes = readInt2DArray(in, MAX_PACKED_16BIT, MAX_TABLE_ENTRIES, "minPatternRunningTimes");
			int[][] lineByPatternPosition = readInt2DArray(in, MAX_PACKED_16BIT, MAX_PACKED_16BIT, "lineByPatternPosition");
			boolean[] singleLineByPattern = readBooleanArray(in, MAX_PACKED_16BIT, "singleLineByPattern");
			boolean[] patternHasItx = readBooleanArray(in, MAX_PACKED_16BIT, "patternHasItx");
			boolean[] patternAllItx = readBooleanArray(in, MAX_PACKED_16BIT, "patternAllItx");
			boolean[] patternHasExpress = readBooleanArray(in, MAX_PACKED_16BIT, "patternHasExpress");
			boolean[] patternAllExpress = readBooleanArray(in, MAX_PACKED_16BIT, "patternAllExpress");
			int[][] stopOccurrences = readInt2DArray(in, MAX_TABLE_ENTRIES, MAX_TABLE_ENTRIES, "stopOccurrences");
			int[][] packedFirstPatternPosByStop = readInt2DArray(in, MAX_TABLE_ENTRIES, MAX_PACKED_16BIT, "packedFirstPatternPosByStop");
			int[][] slotOfStopInPattern = readInt2DArray(in, MAX_PACKED_16BIT, MAX_PACKED_16BIT, "slotOfStopInPattern");
			int[] stationLineOffsets = readIntArray(in, MAX_TABLE_ENTRIES, "stationLineOffsets");
			int[] stationLines = readIntArray(in, MAX_TABLE_ENTRIES, "stationLines");
			int[] stationSlotOffsets = readIntArray(in, MAX_TABLE_ENTRIES, "stationSlotOffsets");
			int totalStationSlots = requireCount(in.readInt(), MAX_TABLE_ENTRIES, "totalStationSlots");

			// 6. Service calendars & exceptions
			DayCalendarEntry[][] calendarsByDayIndex = new DayCalendarEntry[DAY_COUNT][];
			for (int d = 0; d < DAY_COUNT; d += 1) {
				int len = requireCount(in.readInt(), MAX_TABLE_ENTRIES, "dayCalendars");
				DayCalendarEntry[] entries = new DayCalendarEntry[len];
				for (int i = 0; i < len; i += 1) {
					entries[i] = new DayCalendarEntry(
						requireIndex(in.readInt(), Math.max(1, serviceCount), "calendarServiceIndex"),
						LocalDate.ofEpochDay(in.readLong()),
						LocalDate.ofEpochDay(in.readLong())
					);
				}
				calendarsByDayIndex[d] = entries;
			}
			int excDates = requireCount(in.readInt(), MAX_TABLE_ENTRIES, "exceptionDates");
			Map<LocalDate, DateExceptionEntry[]> exceptionsByDateIndex = HashMap.newHashMap(excDates);
			for (int i = 0; i < excDates; i += 1) {
				LocalDate date = LocalDate.ofEpochDay(in.readLong());
				int len = requireCount(in.readInt(), MAX_TABLE_ENTRIES, "dayExceptions");
				DateExceptionEntry[] entries = new DateExceptionEntry[len];
				for (int j = 0; j < len; j += 1) {
					entries[j] = new DateExceptionEntry(
						requireIndex(in.readInt(), Math.max(1, serviceCount), "exceptionServiceIndex"),
						in.readInt()
					);
				}
				exceptionsByDateIndex.put(date, entries);
			}

			// 7. Access transitions
			int accStationCount = requireCount(in.readInt(), MAX_TABLE_ENTRIES, "accStationCount");
			int accLineCount = requireCount(in.readInt(), MAX_TABLE_ENTRIES, "accLineCount");
			long[] transferKeys = readLongArray(in, MAX_TABLE_ENTRIES, "transferKeys");
			long[] explicitTransferKeys = readLongArray(in, MAX_TABLE_ENTRIES, "explicitTransferKeys");
			int[][] transferTransitions = readInt2DArray(in, MAX_TABLE_ENTRIES, MAX_TABLE_ENTRIES, "transferTransitions");
			int[] durationSeconds = readIntArray(in, MAX_TABLE_ENTRIES, "durationSeconds");
			int[] distanceMeters = readIntArray(in, MAX_TABLE_ENTRIES, "distanceMeters");
			int[] blockedProfiles = readIntArray(in, MAX_TABLE_ENTRIES, "blockedProfiles");
			int[] warningProfiles = readIntArray(in, MAX_TABLE_ENTRIES, "warningProfiles");
			int[] transitionFlags = readIntArray(in, MAX_TABLE_ENTRIES, "transitionFlags");
			String[] edgeIds = readStringArray(in, pool, MAX_TABLE_ENTRIES, "edgeIds", true);
			String[] verificationStatuses = readStringArray(in, pool, MAX_TABLE_ENTRIES, "verificationStatuses", true);
			int fpCount = requireCount(in.readInt(), MAX_TABLE_ENTRIES, "outOfStationFootpaths");
			List<OutOfStationFootpath> footpaths = new ArrayList<>(fpCount);
			for (int i = 0; i < fpCount; i += 1) {
				int fromSt = in.readInt();
				int fromLn = in.readInt();
				int toSt = in.readInt();
				int toLn = in.readInt();
				int[] candidates = readIntArray(in, MAX_TABLE_ENTRIES, "footpathCandidates");
				footpaths.add(new OutOfStationFootpath(fromSt, fromLn, toSt, toLn, candidates));
			}
			int unsupportedTransferCount = requireCount(in.readInt(), MAX_TABLE_ENTRIES, "unsupportedTransferCount");
			RaptorAccessTransitions accessTransitions = RaptorAccessTransitions.fromBinaryState(
				new RaptorAccessTransitions.BinaryState(
					accStationCount, accLineCount, transferKeys, explicitTransferKeys, transferTransitions,
					durationSeconds, distanceMeters, blockedProfiles, warningProfiles, transitionFlags,
					edgeIds, verificationStatuses, footpaths, unsupportedTransferCount
				)
			);

			// 8. Platform gaps & car door hints
			GapGrade[] gapGrades = GapGrade.values();
			HeightDiffGrade[] heightGrades = HeightDiffGrade.values();
			int gapKeyCount = requireCount(in.readInt(), MAX_TABLE_ENTRIES, "platformGaps");
			Map<PlatformGapKey, List<PlatformGap>> platformGapsByKey = new LinkedHashMap<>(gapKeyCount);
			for (int i = 0; i < gapKeyCount; i += 1) {
				PlatformGapKey key = new PlatformGapKey(
					readPooledString(in, pool, false),
					readPooledString(in, pool, false),
					readPooledString(in, pool, false)
				);
				int gapListLen = requireCount(in.readInt(), MAX_TABLE_ENTRIES, "platformGapList");
				List<PlatformGap> list = new ArrayList<>(gapListLen);
				for (int j = 0; j < gapListLen; j += 1) {
					String pos = readPooledString(in, pool, false);
					int carNum = in.readInt();
					int doorNum = in.readInt();
					int gOrd = requireIndex(in.readByte(), gapGrades.length, "gapGrade");
					int hOrd = requireIndex(in.readByte(), heightGrades.length, "heightDiffGrade");
					boolean curved = in.readBoolean();
					list.add(new PlatformGap(pos, carNum < 0 ? null : carNum, doorNum < 0 ? null : doorNum,
						gapGrades[gOrd], heightGrades[hOrd], curved));
				}
				platformGapsByKey.put(key, List.copyOf(list));
			}
			int hintKeyCount = requireCount(in.readInt(), MAX_TABLE_ENTRIES, "carDoorHints");
			Map<CarDoorStationLineKey, List<CarDoorHint>> carDoorHintsByStationLine = new LinkedHashMap<>(hintKeyCount);
			for (int i = 0; i < hintKeyCount; i += 1) {
				CarDoorStationLineKey key = new CarDoorStationLineKey(
					readPooledString(in, pool, false),
					readPooledString(in, pool, false)
				);
				int hintListLen = requireCount(in.readInt(), MAX_TABLE_ENTRIES, "carDoorHintList");
				List<CarDoorHint> list = new ArrayList<>(hintListLen);
				for (int j = 0; j < hintListLen; j += 1) {
					list.add(new CarDoorHint(
						readPooledString(in, pool, false),
						readPooledString(in, pool, false),
						readPooledString(in, pool, false),
						readPooledString(in, pool, false),
						in.readInt(),
						in.readInt()
					));
				}
				carDoorHintsByStationLine.put(key, List.copyOf(list));
			}

			if (in.read() != -1) {
				throw new IllegalArgumentException("unexpected trailing bytes in binary RAPTOR index");
			}

			BinaryState state = new BinaryState(
				routeBundleSha256, generation, stationIds, lineIds, routeIds, routeLineIds, tripIds, tripDirections,
				platformGapsByKey, carDoorHintsByStationLine, scheduledTrips, stopsByPattern, patternsByStop,
				tripIndicesByPattern, patternByScheduledTrip, serviceCount, serviceIndexByScheduledTrip,
				serviceIndicesByPattern, calendarsByDayIndex, exceptionsByDateIndex, accessTransitions,
				minPatternRunningTimes, lineByPatternPosition, singleLineByPattern, patternHasItx, patternAllItx,
				patternHasExpress, patternAllExpress, stopOccurrences, packedFirstPatternPosByStop, slotOfStopInPattern,
				stationLineOffsets, stationLines, stationSlotOffsets, totalStationSlots);
			return RaptorCompiledTimetable.fromBinaryState(state);
		} catch (IOException exception) {
			throw new IllegalArgumentException("truncated or malformed binary RAPTOR index", exception);
		}
	}

	private static int requireCount(int value, int max, String name) {
		if (value < 0 || value > max) {
			throw new IllegalArgumentException("binary RAPTOR index count out of bounds for " + name + ": " + value);
		}
		return value;
	}

	private static int requireIndex(int value, int bound, String name) {
		if (value < 0 || value >= bound) {
			throw new IllegalArgumentException("binary RAPTOR index out of bounds for " + name + ": " + value);
		}
		return value;
	}

	private static void writeStringArray(DataOutputStream out, StringPoolBuilder pool, String[] values) throws IOException {
		out.writeInt(values.length);
		for (String v : values) {
			out.writeInt(pool.id(v));
		}
	}

	private static String[] readStringArray(
		DataInputStream in, String[] pool, int maxLen, String name, boolean allowNull
	) throws IOException {
		int len = requireCount(in.readInt(), maxLen, name);
		String[] arr = new String[len];
		for (int i = 0; i < len; i += 1) {
			arr[i] = readPooledString(in, pool, allowNull);
		}
		return arr;
	}

	private static String readPooledString(DataInputStream in, String[] pool, boolean allowNull) throws IOException {
		int id = in.readInt();
		if (id == -1) {
			if (!allowNull) {
				throw new IllegalArgumentException("unexpected null string in binary RAPTOR index");
			}
			return null;
		}
		return pool[requireIndex(id, pool.length, "stringPoolIndex")];
	}

	private static void writeIntArray(DataOutputStream out, int[] values) throws IOException {
		out.writeInt(values.length);
		for (int v : values) out.writeInt(v);
	}

	private static int[] readIntArray(DataInputStream in, int maxLen, String name) throws IOException {
		int len = requireCount(in.readInt(), maxLen, name);
		int[] arr = new int[len];
		for (int i = 0; i < len; i += 1) arr[i] = in.readInt();
		return arr;
	}

	private static void writeLongArray(DataOutputStream out, long[] values) throws IOException {
		out.writeInt(values.length);
		for (long v : values) out.writeLong(v);
	}

	private static long[] readLongArray(DataInputStream in, int maxLen, String name) throws IOException {
		int len = requireCount(in.readInt(), maxLen, name);
		long[] arr = new long[len];
		for (int i = 0; i < len; i += 1) arr[i] = in.readLong();
		return arr;
	}

	private static void writeInt2DArray(DataOutputStream out, int[][] values) throws IOException {
		out.writeInt(values.length);
		for (int[] row : values) writeIntArray(out, row);
	}

	private static int[][] readInt2DArray(DataInputStream in, int maxOuter, int maxInner, String name) throws IOException {
		int outer = requireCount(in.readInt(), maxOuter, name);
		int[][] arr = new int[outer][];
		for (int i = 0; i < outer; i += 1) arr[i] = readIntArray(in, maxInner, name + "[]");
		return arr;
	}

	private static void writeBooleanArray(DataOutputStream out, boolean[] values) throws IOException {
		out.writeInt(values.length);
		for (boolean v : values) out.writeBoolean(v);
	}

	private static boolean[] readBooleanArray(DataInputStream in, int maxLen, String name) throws IOException {
		int len = requireCount(in.readInt(), maxLen, name);
		boolean[] arr = new boolean[len];
		for (int i = 0; i < len; i += 1) arr[i] = in.readBoolean();
		return arr;
	}

	static String sha256Hex(byte[] bytes) {
		try {
			return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
		} catch (NoSuchAlgorithmException exception) {
			throw new IllegalStateException("SHA-256 is unavailable", exception);
		}
	}

	private static final class StringPoolBuilder {
		private final Map<String, Integer> ids = new HashMap<>();
		private final List<String> list = new ArrayList<>();

		void intern(String value) {
			if (value != null && !ids.containsKey(value)) {
				ids.put(value, list.size());
				list.add(value);
			}
		}

		void internAll(String[] values) {
			for (String v : values) intern(v);
		}

		int id(String value) {
			return value == null ? -1 : ids.get(value);
		}

		List<String> strings() {
			return list;
		}
	}
}
