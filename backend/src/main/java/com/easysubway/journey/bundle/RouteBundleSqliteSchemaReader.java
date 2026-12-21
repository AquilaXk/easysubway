package com.easysubway.journey.bundle;

import com.easysubway.common.domain.Sha256Hex;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.github.luben.zstd.ZstdInputStream;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

final class RouteBundleSqliteSchemaReader {

	private static final int SQLITE_USER_VERSION = 19;
	static final ObjectMapper JSON = new ObjectMapper();
	private static final DateTimeFormatter SERVICE_DATE = DateTimeFormatter.BASIC_ISO_DATE;
	private static final HexFormat HEX = HexFormat.of();
	private static final ThreadLocal<MessageDigest> SHA256_DIGEST = ThreadLocal.withInitial(
		RouteBundleSqliteSchemaReader::newSha256Digest);

	private RouteBundleSqliteSchemaReader() {
	}

	static Path createPrivateTempDirectory() throws IOException {
		return Files.createTempDirectory(
			"journey-route-bundle-",
			PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")));
	}

	static void deleteDirectory(Path directory) {
		try (var paths = Files.walk(directory)) {
			paths.sorted(Comparator.reverseOrder()).forEach(path -> {
				try {
					Files.deleteIfExists(path);
				} catch (IOException ignored) {
					// A failed cleanup cannot turn a verified runtime into a different runtime.
				}
			});
		} catch (IOException ignored) {
			// Best-effort cleanup of task-owned temporary files.
		}
	}

	static long decompress(byte[] compressed, Path output, long remainingBytes) {
		try (OutputStream target = Files.newOutputStream(output, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)) {
			return copyBounded(compressed, target, remainingBytes);
		} catch (IOException exception) {
			throw temporaryStorageFailure(exception);
		}
	}

	// #458: 임시 저장소(/tmp) 쓰기 실패(ENOSPC 등)와 zstd 디코드 오류를 다른 메시지로 드러낸다. 둘 다 컴파일 실패다.
	static long copyBounded(byte[] compressed, OutputStream target, long remainingBytes) {
		if (compressed == null || compressed.length == 0) {
			throw new IllegalArgumentException("route-bundle zstd payload is empty");
		}
		if (remainingBytes < 1) {
			throw new IllegalArgumentException("route-bundle total decompression limit exceeded");
		}
		try (var source = new ZstdInputStream(new ByteArrayInputStream(compressed))) {
			byte[] buffer = new byte[64 * 1024];
			long written = 0;
			for (int read; (read = source.read(buffer)) >= 0;) {
				if (read == 0) continue;
				written = Math.addExact(written, read);
				if (written > remainingBytes) {
					throw new IllegalArgumentException("route-bundle total decompression limit exceeded");
				}
				try {
					target.write(buffer, 0, read);
				} catch (IOException exception) {
					throw temporaryStorageFailure(exception);
				}
			}
			if (written == 0) throw new IllegalArgumentException("route-bundle zstd payload is empty");
			return written;
		} catch (IOException exception) {
			throw new IllegalArgumentException("route-bundle zstd payload is invalid", exception);
		}
	}

	private static IllegalArgumentException temporaryStorageFailure(IOException exception) {
		return new IllegalArgumentException("route-bundle temporary storage write failed", exception);
	}

	static void requireSqliteIntegrity(Connection connection) throws SQLException {
		if (querySingleInt(connection, "PRAGMA user_version") != SQLITE_USER_VERSION) {
			throw new IllegalArgumentException("SQLite user_version is not 19");
		}
		try (var statement = connection.createStatement(); var rows = statement.executeQuery("PRAGMA integrity_check")) {
			if (!rows.next() || !"ok".equals(rows.getString(1)) || rows.next()) {
				throw new IllegalArgumentException("SQLite integrity check failed");
			}
		}
		try (var statement = connection.createStatement(); var rows = statement.executeQuery("PRAGMA foreign_key_check")) {
			if (rows.next()) throw new IllegalArgumentException("SQLite foreign key check failed");
		}
	}

	static void requireColumns(Connection connection, String table, List<String> expected) throws SQLException {
		var columns = readTableColumns(connection, table);
		if (!columns.equals(expected)) throw new IllegalArgumentException("SQLite table schema mismatch: " + table);
	}

	static Set<String> requireRequiredColumns(Connection connection, String table, List<String> required)
		throws SQLException {
		var columns = new LinkedHashSet<>(readTableColumns(connection, table));
		if (!columns.containsAll(required)) throw new IllegalArgumentException("SQLite table schema mismatch: " + table);
		return columns;
	}

	static List<String> readTableColumns(Connection connection, String table) throws SQLException {
		var columns = new ArrayList<String>();
		try (var statement = connection.prepareStatement("SELECT name FROM pragma_table_info(?) ORDER BY cid")) {
			statement.setString(1, table);
			try (var rows = statement.executeQuery()) {
				while (rows.next()) columns.add(rows.getString("name"));
			}
		}
		return columns;
	}

	static boolean hasTable(Connection connection, String table) throws SQLException {
		try (var statement = connection.prepareStatement(
			"SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")) {
			statement.setString(1, table);
			try (var rows = statement.executeQuery()) {
				return rows.next();
			}
		}
	}

	static List<String> queryStrings(Connection connection, String sql) throws SQLException {
		var values = new ArrayList<String>();
		try (var statement = connection.createStatement(); var rows = statement.executeQuery(sql)) {
			while (rows.next()) {
				values.add(rows.getString(1));
			}
		}
		return List.copyOf(values);
	}

	static int querySingleInt(Connection connection, String sql) throws SQLException {
		try (var statement = connection.createStatement(); var rows = statement.executeQuery(sql)) {
			if (!rows.next()) throw new IllegalArgumentException("SQLite scalar query is empty");
			int value = rows.getInt(1);
			if (rows.next()) throw new IllegalArgumentException("SQLite scalar query has extra rows");
			return value;
		}
	}

	static void execute(Connection connection, String sql) throws SQLException {
		try (var statement = connection.createStatement()) {
			statement.execute(sql);
		}
	}

	static Double optionalFiniteDouble(ResultSet rows, String column) throws SQLException {
		Object value = rows.getObject(column);
		if (value == null) {
			return null;
		}
		if (value instanceof Number number) {
			double parsed = number.doubleValue();
			if (!Double.isFinite(parsed)) {
				throw new IllegalArgumentException("bundle station_exit " + column + " must be finite");
			}
			return parsed;
		}
		throw new IllegalArgumentException("bundle station_exit " + column + " must be numeric");
	}

	static LocalDate serviceDate(String value) {
		try {
			return LocalDate.parse(value, SERVICE_DATE);
		} catch (RuntimeException exception) {
			throw new IllegalArgumentException("timetable service date is invalid", exception);
		}
	}

	static String canonical(JsonNode node) throws IOException {
		return canonicalWithout(node, null);
	}

	static String canonicalWithout(JsonNode node, String excludedKey) throws IOException {
		return JSON.writeValueAsString(sortedWithout(node, excludedKey));
	}

	private static JsonNode sortedWithout(JsonNode node, String excludedKey) {
		if (node.isObject()) {
			ObjectNode result = JSON.createObjectNode();
			var names = new ArrayList<String>();
			node.fieldNames().forEachRemaining(name -> {
				if (!name.equals(excludedKey)) {
					names.add(name);
				}
			});
			names.sort(Comparator.naturalOrder());
			for (var name : names) {
				result.set(name, sortedWithout(node.get(name), null));
			}
			return result;
		}
		if (node.isArray()) {
			ArrayNode result = JSON.createArrayNode();
			node.forEach(value -> result.add(sortedWithout(value, null)));
			return result;
		}
		return node;
	}

	private static MessageDigest newSha256Digest() {
		try {
			return MessageDigest.getInstance("SHA-256");
		} catch (NoSuchAlgorithmException exception) {
			throw new IllegalStateException("SHA-256 is unavailable", exception);
		}
	}

	static String sha256(byte[] bytes) {
		MessageDigest digest = SHA256_DIGEST.get();
		digest.reset();
		return HEX.formatHex(digest.digest(bytes));
	}

	static String requireSha256(String value, String field) {
		if (!Sha256Hex.isLowercaseHex64(value)) {
			throw new IllegalArgumentException(field + " must be a lowercase SHA-256");
		}
		return value;
	}

	static String requireText(String value, String field) {
		if (value == null || value.isBlank()) throw new IllegalArgumentException(field + " must not be blank");
		return value;
	}
}
