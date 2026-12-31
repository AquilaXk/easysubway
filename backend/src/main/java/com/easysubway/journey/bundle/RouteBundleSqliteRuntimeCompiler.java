package com.easysubway.journey.bundle;

import com.easysubway.journey.application.StationTimetableSnapshotPort.StationLine;
import com.easysubway.journey.bundle.RouteBundleSqliteAccessibilityLoader.Evaluation;
import com.easysubway.journey.bundle.RouteBundleSqliteAccessibilityLoader.TopologyEdge;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.CarDoorHint;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PlatformGap;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PlatformGapKey;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteTimetable;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.ServiceCalendar;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.ServiceCalendarDate;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitFrequency;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitRoute;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitStopTime;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitTrip;
import com.easysubway.route.application.service.BitPackedOdFareStore;
import com.easysubway.route.application.service.OfficialFareQuote;
import com.easysubway.route.application.service.RaptorBinaryIndexCodec;
import com.easysubway.route.application.service.RaptorRouteBundleRuntimeView;
import com.easysubway.route.application.service.SubwayDistanceTable;
import com.easysubway.route.application.service.SubwayFareTable;
import com.fasterxml.jackson.databind.JsonNode;
import com.github.luben.zstd.Zstd;
import com.github.luben.zstd.ZstdInputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** Compiles already-admitted Data component bytes into one Journey RAPTOR runtime. */
public final class RouteBundleSqliteRuntimeCompiler {

	private static final Logger log = LoggerFactory.getLogger(RouteBundleSqliteRuntimeCompiler.class);

	static final String TOPOLOGY_PATH = "payload/topology.sqlite.zst";
	static final String TIMETABLE_PATH = "payload/timetable.sqlite.zst";
	static final String ACCESSIBILITY_PATH = "payload/accessibility.sqlite.zst";
	static final String FARE_PATH = "payload/fare.sqlite.zst";
	private static final List<String> ORDERED_PAYLOAD_PATHS = List.of(
		TOPOLOGY_PATH, TIMETABLE_PATH, ACCESSIBILITY_PATH, FARE_PATH);
	private static final Set<String> PAYLOAD_PATHS = Set.of(
		TOPOLOGY_PATH, TIMETABLE_PATH, ACCESSIBILITY_PATH, FARE_PATH);
	private static final List<String> ARTIFACT_COMPONENT_IDENTITY_COLUMNS = List.of(
		"bundleId", "releaseSequence", "stationSetSha256", "serviceTimezone");
	private static final List<String> ID_ONLY_COLUMNS = List.of("id");
	private static final List<String> STATION_LINES_COLUMNS = List.of("station_id", "line_id", "line_sequence");
	private static final List<String> OFFICIAL_OD_FARE_QUOTES_COLUMNS = List.of(
		"origin_station_id", "destination_station_id", "source_id", "snapshot_id", "mapping_ledger_hash",
		"gnrl_card_fare", "gnrl_cash_fare", "yung_card_fare", "yung_cash_fare",
		"child_card_fare", "child_cash_fare");
	private static final List<String> SERVICE_CALENDARS_COLUMNS = List.of(
		"service_id", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
		"start_date", "end_date", "timezone");
	private static final List<String> SERVICE_CALENDAR_DATES_COLUMNS = List.of(
		"service_id", "date", "exception_type");
	private static final List<String> TRANSIT_ROUTES_COLUMNS = List.of(
		"id", "line_id", "route_short_name", "route_long_name", "direction_name", "timezone");
	private static final List<String> TRANSIT_TRIPS_COLUMNS_LEGACY = List.of(
		"id", "route_id", "service_id", "trip_headsign", "direction_id",
		"service_pattern", "service_class", "service_day_start_seconds");
	private static final List<String> TRANSIT_TRIPS_COLUMNS_WITH_TRAIN_NO = List.of(
		"id", "route_id", "service_id", "trip_headsign", "direction_id",
		"service_pattern", "service_class", "train_no", "service_day_start_seconds");
	private static final List<String> TRANSIT_STOP_TIMES_COLUMNS = List.of(
		"trip_id", "stop_sequence", "station_id", "line_id", "arrival_seconds", "departure_seconds",
		"pickup_type", "drop_off_type");
	private static final List<String> TRANSIT_FREQUENCIES_COLUMNS = List.of(
		"trip_id", "start_time_seconds", "end_time_seconds", "headway_seconds", "exact_times");
	private static final List<String> TRANSIT_FEED_INFO_COLUMNS = List.of("id", "feed_end_date");
	// 임의(휴리스틱) 값: transit_stop_times 사전 COUNT(*) 전체 스캔을 없애고 일반 번들의 초기 재배열을 줄인다.
	private static final int INITIAL_STOP_TIMES_CAPACITY = 65_536;
	// 임의(휴리스틱) 값: 읽기 전용 SQLite 컴파일 연결의 페이지 캐시 상한(16 MiB, 연결 종료 시 즉시 해제).
	private static final String SQLITE_READONLY_CACHE_PRAGMA = "PRAGMA cache_size=-16384";
	private static final String SELECT_TRANSIT_TRIPS_LEGACY = """
		SELECT id, route_id, service_id, trip_headsign, direction_id, service_class, service_pattern,
		 service_day_start_seconds FROM transit_trips ORDER BY id COLLATE BINARY
		""";
	private static final String SELECT_TRANSIT_TRIPS_WITH_TRAIN_NO = """
		SELECT id, route_id, service_id, trip_headsign, direction_id, service_class, service_pattern,
		 train_no, service_day_start_seconds FROM transit_trips ORDER BY id COLLATE BINARY
		""";
	// #458: 전국 공식 시간표 번들(실측 81.6MiB, #903 반영 예상 약 105MiB)에 여유를 둔 값.
	// data server-route-bundle-build-contract.json maxTotalDecompressedBytes와 함께 바꾼다.
	static final long MAX_TOTAL_DECOMPRESSED_BYTES = 192L * 1024L * 1024L;
	private final long maxTotalDecompressedBytes;

	public RouteBundleSqliteRuntimeCompiler() {
		this(MAX_TOTAL_DECOMPRESSED_BYTES);
	}

	RouteBundleSqliteRuntimeCompiler(long maxTotalDecompressedBytes) {
		if (maxTotalDecompressedBytes < 1 || maxTotalDecompressedBytes > MAX_TOTAL_DECOMPRESSED_BYTES) {
			throw new IllegalArgumentException("route-bundle total decompression limit is invalid");
		}
		this.maxTotalDecompressedBytes = maxTotalDecompressedBytes;
	}

	public RaptorRouteBundleRuntimeView compile(Input input) {
		CompiledPayloads compiled = read(input, true);
		return RaptorRouteBundleRuntimeView.compileWithFareTables(
			input.routeBundleSha256(), input.generation(), compiled.timetable(), compiled.smrtElevatorFacilities(),
			compiled.fareQuotes(), compiled.itxFareQuotes(), compiled.canonicalStationLines(), compiled.facilityEdgeIds(),
			compiled.canonicalStationIds(), compiled.bundleFacilities(), compiled.bundleStationExits(),
			compiled.subwayFareTable(), compiled.subwayDistances(),
			compiled.transitionFacilityRequirements(), compiled.transitionEdgeIdsByTransitionKey());
	}

	/**
	 * 사전 컴파일된 바이너리 RAPTOR 인덱스({@code raptor-index.bin.zst} + SHA-256)가 유효하면
	 * SQLite 시간표 컴파일을 건너뛰어 바로 적재하고, 없거나 손상·불일치하면 SQLite 컴파일로 자동 폴백한다.
	 */
	public RaptorRouteBundleRuntimeView compileWithOptionalBinaryIndex(
		Input input,
		byte[] binaryIndexBytes,
		String expectedBinaryIndexSha256
	) {
		Objects.requireNonNull(input, "input");
		if (binaryIndexBytes != null && binaryIndexBytes.length > 0 && expectedBinaryIndexSha256 != null) {
			try {
				CompiledPayloads nonTimetable = read(input, false);
				return RaptorRouteBundleRuntimeView.fromBinaryIndex(
					input.routeBundleSha256(),
					input.generation(),
					binaryIndexBytes,
					expectedBinaryIndexSha256,
					() -> readTimetable(input),
					nonTimetable.smrtElevatorFacilities(),
					nonTimetable.fareQuotes(),
					nonTimetable.itxFareQuotes(),
					nonTimetable.canonicalStationLines(),
					nonTimetable.facilityEdgeIds(),
					nonTimetable.canonicalStationIds(),
					nonTimetable.bundleFacilities(),
					nonTimetable.bundleStationExits(),
					nonTimetable.subwayFareTable(),
					nonTimetable.subwayDistances(),
					nonTimetable.transitionFacilityRequirements(),
					nonTimetable.transitionEdgeIdsByTransitionKey()
				);
			} catch (RuntimeException exception) {
				log.warn("Binary RAPTOR index rejected for bundle {} gen {}; falling back to SQLite compilation: {}",
					input.bundleId(), input.generation(), exception.getMessage());
			}
		}
		return compile(input);
	}

	/**
	 * 캐시 디렉터리의 {@code raptor-index.bin.zst} + {@code .sha256}를 우선 적재하고,
	 * 미스·손상·세대 불일치 시 SQLite로 컴파일한 뒤 다음 기동을 위해 원자적으로 기록한다.
	 */
	public RaptorRouteBundleRuntimeView compileWithBinaryCache(Input input, Path cacheDirectory) {
		Objects.requireNonNull(input, "input");
		if (cacheDirectory != null) {
			Path binPath = cacheDirectory.resolve(RaptorBinaryIndexCodec.INDEX_FILE_NAME);
			Path shaPath = cacheDirectory.resolve(RaptorBinaryIndexCodec.SHA256_FILE_NAME);
			if (Files.isRegularFile(binPath) && Files.isRegularFile(shaPath)) {
				try {
					String sha = Files.readString(shaPath, StandardCharsets.UTF_8).strip();
					byte[] bytes = Files.readAllBytes(binPath);
					return compileWithOptionalBinaryIndex(input, bytes, sha);
				} catch (IOException exception) {
					log.warn("Failed reading cached binary RAPTOR index from {}; falling back to SQLite: {}",
						cacheDirectory, exception.getMessage());
				}
			}
		}
		RaptorRouteBundleRuntimeView compiled = compile(input);
		if (cacheDirectory != null) {
			try {
				RaptorBinaryIndexCodec.writeToDirectory(cacheDirectory, compiled);
			} catch (IOException | RuntimeException exception) {
				log.warn("Failed writing binary RAPTOR index cache to {}: {}", cacheDirectory, exception.getMessage());
			}
		}
		return compiled;
	}

	RouteTimetable readTimetable(Input input) {
		return read(input, true).timetable();
	}

	// 검증·해제 수명은 여기서 끝내고 탐색용 인덱스 생성과 분리한다.
	private CompiledPayloads read(Input input, boolean loadTimetablePayload) {
		Objects.requireNonNull(input, "input");
		Map<String, byte[]> payloads = input.compressedPayloads();
		if (!payloads.keySet().equals(PAYLOAD_PATHS)) {
			throw new IllegalArgumentException("route-bundle payload inventory is invalid");
		}
		Map<String, String> admittedPayloadSha256s = input.admittedPayloadSha256s();
		if (!admittedPayloadSha256s.keySet().equals(PAYLOAD_PATHS)) {
			throw new IllegalArgumentException("route-bundle admitted payload digest inventory is invalid");
		}
		MessageDigest payloadDigest = RouteBundleSqliteSchemaReader.newSha256Digest();
		for (String payloadPath : PAYLOAD_PATHS) {
			if (!admittedPayloadSha256s.get(payloadPath).equals(
				RouteBundleSqliteSchemaReader.sha256(payloadDigest, payloads.get(payloadPath)))) {
				throw new IllegalArgumentException("route-bundle admitted payload digest mismatch");
			}
		}
		Path directory = null;
		var components = new ArrayList<Component>();
		try {
			directory = RouteBundleSqliteSchemaReader.createPrivateTempDirectory();
			long decompressedBytes = 0;
			for (String payloadPath : ORDERED_PAYLOAD_PATHS) {
				Path sqlite = directory.resolve(payloadPath.substring("payload/".length()).replace(".zst", ""));
				decompressedBytes = Math.addExact(decompressedBytes,
					RouteBundleSqliteSchemaReader.decompress(payloads.get(payloadPath), sqlite, maxTotalDecompressedBytes - decompressedBytes));
				components.add(open(payloadPath, sqlite, input));
			}
			Map<String, Component> byPath = new HashMap<>();
			components.forEach(component -> byPath.put(component.payloadPath(), component));
			requireEqualReferences(components);
			var topology = RouteBundleSqliteAccessibilityLoader.loadTopology(byPath.get(TOPOLOGY_PATH).connection());
			var accessibilityConn = byPath.get(ACCESSIBILITY_PATH).connection();
			var evaluations = RouteBundleSqliteAccessibilityLoader.validateAccessibility(accessibilityConn, topology);
			var carDoorHints = RouteBundleSqliteAccessibilityLoader.loadCarDoorHints(accessibilityConn);
			var platformGaps = RouteBundleSqliteAccessibilityLoader.loadPlatformGaps(accessibilityConn);
			var references = components.getFirst().references();
			var canonicalStationIds = canonicalStationIds(references);
			var fareConnection = byPath.get(FARE_PATH).connection();
			LoadedFares loadedFares = loadFare(fareConnection, canonicalStationIds);
			SubwayFareTable subwayFareTable = loadSubwayFareTable(fareConnection);
			SubwayDistanceTable subwayDistances = loadSubwayDistances(topology);
			var loadedFacilities = RouteBundleSqliteAccessibilityLoader.loadFacilities(accessibilityConn);
			var bundleStationExits = RouteBundleSqliteAccessibilityLoader.loadStationExits(accessibilityConn);
			var transitionFacilityRequirements =
				RouteBundleSqliteAccessibilityLoader.loadTransitionFacilityRequirements(accessibilityConn);
			var transitionEdgeIdsByTransitionKey = RouteBundleSqliteAccessibilityLoader.indexTransitionEdgeIds(
				topology, transitionFacilityRequirements.transitionKeys());
			RouteTimetable loadedTimetable = loadTimetablePayload
				? loadTimetable(byPath.get(TIMETABLE_PATH).connection(), references, topology, evaluations, carDoorHints, platformGaps)
				: null;
			return new CompiledPayloads(loadedTimetable,
				loadedFacilities.smrtElevatorFacilities(), loadedFares.subwayQuotes(), loadedFares.itxQuotes(),
				subwayFareTable, subwayDistances,
				canonicalStationLines(references),
				RouteBundleSqliteAccessibilityLoader.indexFacilityEdgeIds(topology), canonicalStationIds,
				loadedFacilities.bundleFacilities(), bundleStationExits,
				transitionFacilityRequirements, transitionEdgeIdsByTransitionKey);
		} catch (IOException | SQLException exception) {
			throw new IllegalArgumentException("route-bundle SQLite runtime compilation failed", exception);
		} finally {
			for (var component : components) component.closeQuietly();
			if (directory != null) RouteBundleSqliteSchemaReader.deleteDirectory(directory);
		}
	}

	/** Image preflight entry point: proves that the pinned native library loads without /tmp extraction. */
	public static void main(String[] arguments) throws SQLException, IOException {
		if (arguments.length != 0) throw new IllegalArgumentException("SQLite runtime probe takes no arguments");
		byte[] expected = "easysubway-zstd-runtime-probe".getBytes(StandardCharsets.UTF_8);
		try (var source = new ZstdInputStream(new ByteArrayInputStream(Zstd.compress(expected)));
			var target = new ByteArrayOutputStream()) {
			source.transferTo(target);
			if (!Arrays.equals(expected, target.toByteArray())) {
				throw new IllegalStateException("zstd runtime probe mismatch");
			}
		}
		try (var connection = DriverManager.getConnection("jdbc:sqlite::memory:");
			var statement = connection.createStatement();
			var rows = statement.executeQuery("SELECT sqlite_version()")) {
			if (!rows.next() || !"3.53.2".equals(rows.getString(1)) || rows.next()) {
				throw new IllegalStateException("SQLite runtime version mismatch");
			}
		}
	}

	private static Component open(String payloadPath, Path sqlite, Input input) throws SQLException {
		Connection connection = DriverManager.getConnection("jdbc:sqlite:" + sqlite.toAbsolutePath());
		try {
			RouteBundleSqliteSchemaReader.execute(connection, "PRAGMA query_only=ON");
			RouteBundleSqliteSchemaReader.execute(connection, "PRAGMA temp_store=MEMORY");
			RouteBundleSqliteSchemaReader.execute(connection, SQLITE_READONLY_CACHE_PRAGMA);
			RouteBundleSqliteSchemaReader.requireSqliteIntegrity(connection);
			RouteBundleSqliteSchemaReader.requireColumns(
				connection, "artifact_component_identity", ARTIFACT_COMPONENT_IDENTITY_COLUMNS);
			RouteBundleSqliteSchemaReader.requireColumns(connection, "stations", ID_ONLY_COLUMNS);
			RouteBundleSqliteSchemaReader.requireColumns(connection, "lines", ID_ONLY_COLUMNS);
			RouteBundleSqliteSchemaReader.requireColumns(connection, "station_lines", STATION_LINES_COLUMNS);
			requireComponentIdentity(connection, input);
			return new Component(payloadPath, connection, references(connection));
		} catch (RuntimeException | SQLException exception) {
			connection.close();
			throw exception;
		}
	}

	private static void requireComponentIdentity(Connection connection, Input input) throws SQLException {
		try (var statement = connection.createStatement();
			var rows = statement.executeQuery("SELECT bundleId, releaseSequence, stationSetSha256, serviceTimezone FROM artifact_component_identity")) {
			if (!rows.next()
				|| !input.bundleId().equals(rows.getString(1))
				|| input.releaseSequence() != rows.getLong(2)
				|| !input.stationSetSha256().equals(rows.getString(3))
				|| !"Asia/Seoul".equals(rows.getString(4))
				|| rows.next()) {
				throw new IllegalArgumentException("route-bundle component identity mismatch");
			}
		}
	}

	private static References references(Connection connection) throws SQLException {
		return new References(
			RouteBundleSqliteSchemaReader.queryStrings(connection, "SELECT id FROM stations ORDER BY id COLLATE BINARY"),
			RouteBundleSqliteSchemaReader.queryStrings(connection, "SELECT id FROM lines ORDER BY id COLLATE BINARY"),
			queryStationLineRefs(connection));
	}

	private static List<StationLineRef> queryStationLineRefs(Connection connection) throws SQLException {
		var values = new ArrayList<StationLineRef>();
		try (var statement = connection.createStatement();
			var rows = statement.executeQuery(
				"SELECT station_id, line_id, line_sequence FROM station_lines ORDER BY station_id COLLATE BINARY, line_id COLLATE BINARY")) {
			while (rows.next()) {
				values.add(new StationLineRef(rows.getString(1), rows.getString(2), rows.getString(3)));
			}
		}
		return List.copyOf(values);
	}

	private static void requireEqualReferences(List<Component> components) {
		References expected = components.getFirst().references();
		if (expected.stations().isEmpty() || expected.lines().isEmpty() || expected.stationLines().isEmpty()
			|| components.stream().anyMatch(component -> !expected.equals(component.references()))) {
			throw new IllegalArgumentException("route-bundle component reference rows mismatch");
		}
	}

	// 정본 역 집합은 네 구성요소 일치 검증을 통과한 stations 표의 id 바이트 순서를 그대로 보존한다.
	private static Set<String> canonicalStationIds(References references) {
		return Collections.unmodifiableSet(new LinkedHashSet<>(references.stations()));
	}

	// #476: 네 구성요소가 같다고 확인한 station_lines가 역 시간표의 정본 역·노선이다.
	private static Set<StationLine> canonicalStationLines(References references) {
		List<StationLineRef> refs = references.stationLines();
		var stationLines = HashSet.<StationLine>newHashSet(refs.size());
		for (StationLineRef ref : refs) {
			stationLines.add(new StationLine(ref.stationId(), ref.lineId()));
		}
		return Set.copyOf(stationLines);
	}

	private static LoadedFares loadFare(
		Connection connection,
		Set<String> canonicalStationIds
	) throws SQLException {
		RouteBundleSqliteSchemaReader.requireColumns(
			connection, "official_od_fare_quotes", OFFICIAL_OD_FARE_QUOTES_COLUMNS);
		var fareStore = BitPackedOdFareStore.builder(canonicalStationIds);
		Map<String, OfficialFareQuote> itxQuotes = new HashMap<>();
		try (var statement = connection.createStatement(); var rows = statement.executeQuery("""
			SELECT origin_station_id, destination_station_id, source_id, snapshot_id, mapping_ledger_hash,
			 gnrl_card_fare, gnrl_cash_fare, yung_card_fare, yung_cash_fare, child_card_fare, child_cash_fare
			FROM official_od_fare_quotes
			""")) {
			while (rows.next()) {
				String origin = RouteBundleSqliteSchemaReader.requireText(rows.getString(1), "fare origin station");
				String destination = RouteBundleSqliteSchemaReader.requireText(rows.getString(2), "fare destination station");
				if (origin.equals(destination)) {
					throw new IllegalArgumentException("fare origin and destination must differ");
				}
				String sourceId = RouteBundleSqliteSchemaReader.requireText(rows.getString(3), "fare source");
				String snapshotId = RouteBundleSqliteSchemaReader.requireText(rows.getString(4), "fare snapshot");
				String mappingLedgerHash = RouteBundleSqliteSchemaReader.requireSha256(rows.getString(5), "fare mapping ledger");
				for (int column = 6; column <= 11; column++) {
					int fareValue = rows.getInt(column);
					if (rows.wasNull() || fareValue < 0) {
						throw new IllegalArgumentException("fare value is invalid");
					}
				}
				if (OfficialFareQuote.ITX_CHEONGCHUN_SOURCE_ID.equals(sourceId)) {
					String key = OfficialFareQuote.fareKey(origin, destination);
					var quote = new OfficialFareQuote(
						origin, destination, sourceId, snapshotId, mappingLedgerHash,
						rows.getInt(6), rows.getInt(7), rows.getInt(8),
						rows.getInt(9), rows.getInt(10), rows.getInt(11));
					if (itxQuotes.putIfAbsent(key, quote) != null) {
						throw new IllegalArgumentException("duplicate official_od_fare_quotes key: " + key);
					}
				} else {
					fareStore.add(
						origin, destination, sourceId, snapshotId, mappingLedgerHash,
						rows.getInt(6), rows.getInt(7), rows.getInt(8),
						rows.getInt(9), rows.getInt(10), rows.getInt(11));
				}
			}
		}
		return new LoadedFares(fareStore.build(), itxQuotes.isEmpty() ? Map.of() : Map.copyOf(itxQuotes));
	}

	private static SubwayFareTable loadSubwayFareTable(Connection connection) throws SQLException {
		boolean hasZones = RouteBundleSqliteSchemaReader.hasTable(connection, "fare_zones");
		boolean hasRules = RouteBundleSqliteSchemaReader.hasTable(connection, "fare_rules");
		boolean hasDiscounts = RouteBundleSqliteSchemaReader.hasTable(connection, "fare_discounts");
		boolean hasStationZones = RouteBundleSqliteSchemaReader.hasTable(connection, "station_fare_zones");
		if (!hasZones && !hasRules && !hasDiscounts && !hasStationZones) return SubwayFareTable.empty();
		if (!hasZones || !hasRules || !hasDiscounts || !hasStationZones) {
			throw new IllegalArgumentException("fare rule tables are incomplete");
		}
		var zones = new ArrayList<SubwayFareTable.Zone>();
		try (var statement = connection.createStatement(); var rows = statement.executeQuery(
			"SELECT id, source_id FROM fare_zones ORDER BY id COLLATE BINARY")) {
			while (rows.next()) {
				zones.add(new SubwayFareTable.Zone(rows.getString(1), rows.getString(2)));
			}
		}
		var rules = new ArrayList<SubwayFareTable.Rule>();
		try (var statement = connection.createStatement(); var rows = statement.executeQuery("""
			SELECT id, zone_id, base_card_fare, base_cash_fare, base_distance_meters, additional_steps_json
			FROM fare_rules ORDER BY id COLLATE BINARY
			""")) {
			while (rows.next()) {
				rules.add(new SubwayFareTable.Rule(
					rows.getString(1), rows.getString(2), rows.getInt(3), rows.getInt(4), rows.getInt(5),
					parseAdditionalSteps(rows.getString(6), rows.getString(1))));
			}
		}
		var discounts = new ArrayList<SubwayFareTable.Discount>();
		try (var statement = connection.createStatement(); var rows = statement.executeQuery("""
			SELECT zone_id, rider_type, card_fare, cash_fare
			FROM fare_discounts ORDER BY zone_id COLLATE BINARY, rider_type COLLATE BINARY
			""")) {
			while (rows.next()) {
				discounts.add(new SubwayFareTable.Discount(
					rows.getString(1), rows.getString(2), nullableInt(rows, 3), nullableInt(rows, 4)));
			}
		}
		var stationZones = new LinkedHashMap<SubwayFareTable.StationLineKey, String>();
		try (var statement = connection.createStatement(); var rows = statement.executeQuery("""
			SELECT station_id, line_id, zone_id
			FROM station_fare_zones ORDER BY station_id COLLATE BINARY, line_id COLLATE BINARY
			""")) {
			while (rows.next()) {
				var key = new SubwayFareTable.StationLineKey(rows.getString(1), rows.getString(2));
				if (stationZones.put(key, rows.getString(3)) != null) {
					throw new IllegalArgumentException("duplicate station fare zone: " + key);
				}
			}
		}
		return SubwayFareTable.of(zones, rules, discounts, stationZones);
	}

	private static List<SubwayFareTable.AdditionalStep> parseAdditionalSteps(String json, String ruleId) {
		JsonNode root;
		try {
			root = com.easysubway.common.json.SharedObjectMappers.readStandardTree(json);
		} catch (IOException exception) {
			throw new IllegalArgumentException("fare rule additional steps JSON is invalid: " + ruleId, exception);
		}
		if (root == null || !root.isArray()) {
			throw new IllegalArgumentException("fare rule additional steps must be an array: " + ruleId);
		}
		var steps = new ArrayList<SubwayFareTable.AdditionalStep>();
		for (JsonNode node : root) {
			if (!node.isObject()) {
				throw new IllegalArgumentException("fare rule additional step must be an object: " + ruleId);
			}
			steps.add(new SubwayFareTable.AdditionalStep(
				requiredInt(node, "distanceMeters", ruleId),
				requiredInt(node, "cardFare", ruleId),
				requiredInt(node, "cashFare", ruleId),
				optionalInt(node, "youthCardFare", ruleId),
				optionalInt(node, "youthCashFare", ruleId),
				optionalInt(node, "childCardFare", ruleId),
				optionalInt(node, "childCashFare", ruleId)));
		}
		return steps;
	}

	private static int requiredInt(JsonNode node, String field, String ruleId) {
		JsonNode value = node.get(field);
		if (value == null || !value.isIntegralNumber() || !value.canConvertToInt()) {
			throw new IllegalArgumentException("fare rule step field is invalid: " + ruleId + "." + field);
		}
		return value.intValue();
	}

	private static Integer optionalInt(JsonNode node, String field, String ruleId) {
		JsonNode value = node.get(field);
		if (value == null || value.isNull()) return null;
		if (!value.isIntegralNumber() || !value.canConvertToInt()) {
			throw new IllegalArgumentException("fare rule step field is invalid: " + ruleId + "." + field);
		}
		return value.intValue();
	}

	private static Integer nullableInt(java.sql.ResultSet rows, int column) throws SQLException {
		int value = rows.getInt(column);
		return rows.wasNull() ? null : value;
	}

	private static SubwayDistanceTable loadSubwayDistances(
		Map<String, RouteBundleSqliteAccessibilityLoader.TopologyEdge> topology
	) {
		var builder = SubwayDistanceTable.builder();
		for (var edge : topology.values()) {
			if (!"RIDE".equals(edge.type()) || !"SUBWAY".equals(edge.serviceClass())
				|| edge.distanceMeters() <= 0) {
				continue;
			}
			String[] from = edge.fromNodeId().split(":");
			String[] to = edge.toNodeId().split(":");
			if (from.length < 2 || to.length < 2 || !from[1].equals(to[1])) {
				throw new IllegalArgumentException("subway RIDE edge endpoint is invalid: " + edge.id());
			}
			builder.add(from[1], from[0], to[0], edge.distanceMeters());
		}
		return builder.build();
	}

	private static RouteTimetable loadTimetable(
		Connection connection, References references, Map<String, TopologyEdge> topology,
		Map<String, Evaluation> evaluations, List<CarDoorHint> carDoorHints,
		Map<PlatformGapKey, List<PlatformGap>> platformGaps)
		throws SQLException {
		boolean hasTrainNo = requireTimetableColumns(connection);
		Map<String, String> canonicalStations = identityMap(references.stations());
		Map<String, String> canonicalLines = identityMap(references.lines());
		var calendars = new ArrayList<ServiceCalendar>();
		var canonicalServiceIds = new HashMap<String, String>();
		try (var statement = connection.createStatement(); var rows = statement.executeQuery("""
			SELECT service_id, monday, tuesday, wednesday, thursday, friday, saturday, sunday,
			 start_date, end_date, timezone FROM service_calendars ORDER BY service_id COLLATE BINARY
			""")) {
			while (rows.next()) {
				String serviceId = rows.getString(1);
				canonicalServiceIds.put(serviceId, serviceId);
				calendars.add(new ServiceCalendar(
					serviceId, rows.getBoolean(2), rows.getBoolean(3), rows.getBoolean(4), rows.getBoolean(5),
					rows.getBoolean(6), rows.getBoolean(7), rows.getBoolean(8),
					RouteBundleSqliteSchemaReader.serviceDate(rows.getString(9)),
					RouteBundleSqliteSchemaReader.serviceDate(rows.getString(10)), rows.getString(11)));
			}
		}
		var calendarDates = new ArrayList<ServiceCalendarDate>();
		try (var statement = connection.createStatement(); var rows = statement.executeQuery(
			"SELECT service_id, date, exception_type FROM service_calendar_dates ORDER BY service_id COLLATE BINARY, date COLLATE BINARY")) {
			while (rows.next()) {
				String serviceId = rows.getString(1);
				calendarDates.add(new ServiceCalendarDate(
					canonicalServiceIds.getOrDefault(serviceId, serviceId),
					RouteBundleSqliteSchemaReader.serviceDate(rows.getString(2)), rows.getInt(3)));
			}
		}
		var routes = new ArrayList<TransitRoute>();
		var canonicalRouteIds = new HashMap<String, String>();
		try (var statement = connection.createStatement(); var rows = statement.executeQuery(
			"SELECT id, line_id, route_short_name, route_long_name, direction_name, timezone FROM transit_routes ORDER BY id COLLATE BINARY")) {
			while (rows.next()) {
				String routeId = rows.getString(1);
				String lineId = rows.getString(2);
				canonicalRouteIds.put(routeId, routeId);
				routes.add(new TransitRoute(
					routeId, canonicalLines.getOrDefault(lineId, lineId),
					rows.getString(3), rows.getString(4), rows.getString(5), rows.getString(6)));
			}
		}
		var trips = new ArrayList<TransitTrip>();
		String tripQuery = hasTrainNo ? SELECT_TRANSIT_TRIPS_WITH_TRAIN_NO : SELECT_TRANSIT_TRIPS_LEGACY;
		try (var statement = connection.createStatement(); var rows = statement.executeQuery(tripQuery)) {
			while (rows.next()) {
				String normalizedTrainNo = null;
				if (hasTrainNo) {
					String rawTrainNo = rows.getString(8);
					if (rawTrainNo != null && !rawTrainNo.isBlank()) {
						normalizedTrainNo = rawTrainNo.strip();
					}
				}
				int serviceDayStartSeconds = rows.getInt(hasTrainNo ? 9 : 8);
				String routeId = rows.getString(2);
				String serviceId = rows.getString(3);
				trips.add(new TransitTrip(
					rows.getString(1),
					canonicalRouteIds.getOrDefault(routeId, routeId),
					canonicalServiceIds.getOrDefault(serviceId, serviceId),
					rows.getString(4), rows.getString(5),
					rows.getString(6), rows.getString(7), normalizedTrainNo, serviceDayStartSeconds));
			}
		}
		var stopTimes = new ArrayList<TransitStopTime>(INITIAL_STOP_TIMES_CAPACITY);
		try (var statement = connection.createStatement(); var rows = statement.executeQuery("""
			SELECT trip_id, stop_sequence, station_id, line_id, arrival_seconds, departure_seconds,
			 pickup_type, drop_off_type FROM transit_stop_times ORDER BY trip_id COLLATE BINARY, stop_sequence
			""")) {
			String prevTripId = null;
			while (rows.next()) {
				String tripId = rows.getString(1);
				if (Objects.equals(tripId, prevTripId)) {
					tripId = prevTripId;
				} else {
					prevTripId = tripId;
				}
				String stationId = rows.getString(3);
				String lineId = rows.getString(4);
				stopTimes.add(new TransitStopTime(
					tripId, rows.getInt(2),
					canonicalStations.getOrDefault(stationId, stationId),
					canonicalLines.getOrDefault(lineId, lineId),
					rows.getInt(5), rows.getInt(6), rows.getInt(7), rows.getInt(8)));
			}
		}
		var frequencies = new ArrayList<TransitFrequency>();
		try (var statement = connection.createStatement(); var rows = statement.executeQuery("""
			SELECT trip_id, start_time_seconds, end_time_seconds, headway_seconds, exact_times
			FROM transit_frequencies ORDER BY trip_id COLLATE BINARY, start_time_seconds
			""")) {
			while (rows.next()) frequencies.add(new TransitFrequency(
				rows.getString(1), rows.getInt(2), rows.getInt(3), rows.getInt(4), rows.getBoolean(5)));
		}
		LocalDate feedEndDate = null;
		try (var statement = connection.createStatement();
			var rows = statement.executeQuery("SELECT feed_end_date FROM transit_feed_info WHERE id=1")) {
			if (rows.next()) feedEndDate = RouteBundleSqliteSchemaReader.serviceDate(rows.getString(1));
			if (rows.next()) throw new IllegalArgumentException("transit feed info must contain one row");
		}
		if (calendars.isEmpty() || routes.isEmpty() || trips.isEmpty() || stopTimes.isEmpty()) {
			throw new IllegalArgumentException("route-bundle timetable is empty");
		}
		return new RouteTimetable(
			calendars, calendarDates, routes, trips, stopTimes, frequencies, List.of(), feedEndDate,
			RouteBundleSqliteAccessibilityLoader.projectAccess(topology, evaluations, carDoorHints, platformGaps));
	}

	private static Map<String, String> identityMap(List<String> values) {
		Map<String, String> map = HashMap.newHashMap(values.size());
		for (String value : values) {
			map.put(value, value);
		}
		return map;
	}

	private static boolean requireTimetableColumns(Connection connection) throws SQLException {
		RouteBundleSqliteSchemaReader.requireColumns(connection, "service_calendars", SERVICE_CALENDARS_COLUMNS);
		RouteBundleSqliteSchemaReader.requireColumns(
			connection, "service_calendar_dates", SERVICE_CALENDAR_DATES_COLUMNS);
		RouteBundleSqliteSchemaReader.requireColumns(connection, "transit_routes", TRANSIT_ROUTES_COLUMNS);
		boolean hasTrainNo = requireTransitTripsColumns(connection);
		RouteBundleSqliteSchemaReader.requireColumns(connection, "transit_stop_times", TRANSIT_STOP_TIMES_COLUMNS);
		RouteBundleSqliteSchemaReader.requireColumns(connection, "transit_frequencies", TRANSIT_FREQUENCIES_COLUMNS);
		RouteBundleSqliteSchemaReader.requireColumns(connection, "transit_feed_info", TRANSIT_FEED_INFO_COLUMNS);
		return hasTrainNo;
	}

	private static boolean requireTransitTripsColumns(Connection connection) throws SQLException {
		var columns = RouteBundleSqliteSchemaReader.readTableColumns(connection, "transit_trips");
		if (columns.equals(TRANSIT_TRIPS_COLUMNS_WITH_TRAIN_NO)) {
			return true;
		}
		if (columns.equals(TRANSIT_TRIPS_COLUMNS_LEGACY)) {
			return false;
		}
		throw new IllegalArgumentException("SQLite table schema mismatch: transit_trips");
	}

	public record Input(
		String routeBundleSha256,
		long generation,
		String bundleId,
		long releaseSequence,
		String stationSetSha256,
		Map<String, String> admittedPayloadSha256s,
		Map<String, byte[]> compressedPayloads) {

		public Input {
			routeBundleSha256 = RouteBundleSqliteSchemaReader.requireSha256(routeBundleSha256, "routeBundleSha256");
			if (generation < 1) throw new IllegalArgumentException("generation must be positive");
			bundleId = RouteBundleSqliteSchemaReader.requireText(bundleId, "bundleId");
			if (releaseSequence < 1 || releaseSequence > 9_007_199_254_740_991L) {
				throw new IllegalArgumentException("releaseSequence is invalid");
			}
			stationSetSha256 = RouteBundleSqliteSchemaReader.requireSha256(stationSetSha256, "stationSetSha256");
			Objects.requireNonNull(admittedPayloadSha256s, "admittedPayloadSha256s");
			var copiedDigests = new LinkedHashMap<String, String>();
			admittedPayloadSha256s.forEach((path, digest) -> copiedDigests.put(
				RouteBundleSqliteSchemaReader.requireText(path, "admitted payload path"),
				RouteBundleSqliteSchemaReader.requireSha256(digest, "admitted payload digest")));
			admittedPayloadSha256s = Map.copyOf(copiedDigests);
			Objects.requireNonNull(compressedPayloads, "compressedPayloads");
			var copied = new LinkedHashMap<String, byte[]>();
			compressedPayloads.forEach((path, bytes) -> {
				if (bytes == null) throw new IllegalArgumentException("route-bundle payload bytes must not be null");
				copied.put(RouteBundleSqliteSchemaReader.requireText(path, "payload path"), bytes.clone());
			});
			compressedPayloads = Map.copyOf(copied);
		}

		@Override
		public Map<String, byte[]> compressedPayloads() {
			return compressedPayloads;
		}
	}

	private record Component(String payloadPath, Connection connection, References references) {
		private void closeQuietly() {
			try {
				connection.close();
			} catch (SQLException ignored) {
				// Cleanup only.
			}
		}
	}

	private record StationLineRef(String stationId, String lineId, String lineSequence) {
	}

	private record References(List<String> stations, List<String> lines, List<StationLineRef> stationLines) {
	}

	private record LoadedFares(
		Map<String, OfficialFareQuote> subwayQuotes,
		Map<String, OfficialFareQuote> itxQuotes) {
	}

	private record CompiledPayloads(
		RouteTimetable timetable,
		List<RouteBundleFacilityCatalog.Facility> smrtElevatorFacilities,
		Map<String, OfficialFareQuote> fareQuotes,
		Map<String, OfficialFareQuote> itxFareQuotes,
		SubwayFareTable subwayFareTable,
		SubwayDistanceTable subwayDistances,
		Set<StationLine> canonicalStationLines,
		Map<String, Set<String>> facilityEdgeIds,
		Set<String> canonicalStationIds,
		List<RouteBundleFacilityCatalog.BundleFacility> bundleFacilities,
		List<RouteBundleFacilityCatalog.BundleStationExit> bundleStationExits,
		RouteBundleTransitionFacilityRequirements transitionFacilityRequirements,
		Map<String, Set<String>> transitionEdgeIdsByTransitionKey) {
	}
}
