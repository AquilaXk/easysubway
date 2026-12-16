package com.easysubway.realtime.adapter.out.persistence;

import com.easysubway.realtime.domain.RealtimeMapping;
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.zip.GZIPInputStream;

/**
 * 수도권 실시간 도착·열차 위치 제공기관 매핑 시드.
 *
 * <p>매핑은 코드가 아니라 자원 데이터({@code realtime/seoul-topis-mappings.tsv.gz.b64})로 관리한다. 노선·역
 * 식별자와 제공기관 조회명을 함께 고정해 이름 검색만으로 노선을 추정하지 않는다. 운영 계열 프로필에서는
 * {@link RealtimeMappingSeedInitializer}가 DB에 없는 신규 시드 행만 추가하고(기존 행은 보존), 개발 프로필에서는
 * {@link InMemoryRealtimeMappingPort}가 같은 목록을 읽는다.
 */
final class RealtimeMappingSeedCatalog {

	static final String PROVIDER_ID = "seoul-topis";
	private static final String RESOURCE_PATH = "/realtime/seoul-topis-mappings.tsv.gz.b64";

	private final List<LineSeed> lines;
	private final List<StationSeed> stations;

	private RealtimeMappingSeedCatalog(List<LineSeed> lines, List<StationSeed> stations) {
		this.lines = List.copyOf(lines);
		this.stations = List.copyOf(stations);
	}

	static RealtimeMappingSeedCatalog load() {
		return loadResource(RESOURCE_PATH);
	}

	static RealtimeMappingSeedCatalog loadResource(String resourcePath) {
		InputStream stream = RealtimeMappingSeedCatalog.class.getResourceAsStream(resourcePath);
		if (stream == null) {
			throw new IllegalStateException("실시간 매핑 시드 자원을 찾을 수 없습니다: " + resourcePath);
		}
		try (InputStream input = stream) {
			String encoded = new String(input.readAllBytes(), StandardCharsets.US_ASCII);
			byte[] compressed = Base64.getMimeDecoder().decode(encoded);
			try (InputStream gzip = new GZIPInputStream(new ByteArrayInputStream(compressed))) {
				return parse(gzip);
			}
		} catch (IOException | IllegalArgumentException exception) {
			throw new IllegalStateException("실시간 매핑 시드 자원을 읽지 못했습니다: " + resourcePath, exception);
		}
	}

	static RealtimeMappingSeedCatalog parse(InputStream input) throws IOException {
		List<LineSeed> lines = new ArrayList<>();
		List<StationSeed> stations = new ArrayList<>();
		Set<String> lineKeys = new LinkedHashSet<>();
		Set<String> stationKeys = new LinkedHashSet<>();
		try (BufferedReader reader = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8))) {
			String rawLine;
			while ((rawLine = reader.readLine()) != null) {
				String line = rawLine.strip();
				if (line.isEmpty() || line.startsWith("#")) {
					continue;
				}
				String[] fields = line.split("\t", -1);
				if (fields.length == 5) {
					String providerLineId = required(fields[0]);
					String lineId = required(fields[1]);
					if (!lineKeys.add(providerLineId + "\u0000" + lineId)) {
						throw new IllegalStateException("중복 실시간 노선 매핑 시드: " + providerLineId + "/" + lineId);
					}
					lines.add(new LineSeed(
						providerLineId,
						lineId,
						required(fields[2]),
						parseBoolean(fields[3]),
						parseBoolean(fields[4])
					));
				} else if (fields.length == 7) {
					String providerLineId = required(fields[0]);
					String providerStationId = required(fields[1]);
					String stationId = required(fields[2]);
					String lineId = required(fields[3]);
					if (!stationKeys.add(providerLineId + "\u0000" + providerStationId)) {
						throw new IllegalStateException(
							"중복 실시간 역 매핑 시드: " + providerLineId + "/" + providerStationId
						);
					}
					stations.add(new StationSeed(
						providerLineId,
						providerStationId,
						stationId,
						lineId,
						required(fields[4]),
						parseBoolean(fields[5]),
						parseBoolean(fields[6])
					));
				} else {
					throw new IllegalStateException("실시간 매핑 시드 열 수가 올바르지 않습니다: " + fields.length);
				}
			}
		}
		if (lines.isEmpty() || stations.isEmpty()) {
			throw new IllegalStateException("실시간 매핑 시드가 비어 있습니다.");
		}
		return new RealtimeMappingSeedCatalog(lines, stations);
	}

	List<LineSeed> lines() {
		return lines;
	}

	List<StationSeed> stations() {
		return stations;
	}

	List<RealtimeMapping> inMemoryMappings() {
		List<RealtimeMapping> mappings = new ArrayList<>(stations.size());
		for (StationSeed station : stations) {
			String providerLineName = lines.stream()
				.filter(line -> line.providerLineId().equals(station.providerLineId()))
				.map(LineSeed::providerLineName)
				.findFirst()
				.orElse("");
			mappings.add(new RealtimeMapping(
				PROVIDER_ID,
				station.stationId(),
				station.lineId(),
				station.providerLineId(),
				station.providerStationId(),
				station.queryName(),
				providerLineName,
				station.supportsArrivals(),
				station.supportsTrainPositions(),
				"OFFICIAL",
				1L
			));
		}
		return mappings;
	}

	private static String required(String value) {
		String trimmed = value.strip();
		if (trimmed.isEmpty()) {
			throw new IllegalStateException("실시간 매핑 시드에 빈 값이 있습니다.");
		}
		return trimmed;
	}

	private static boolean parseBoolean(String value) {
		if ("true".equalsIgnoreCase(value.strip())) {
			return true;
		}
		if ("false".equalsIgnoreCase(value.strip())) {
			return false;
		}
		throw new IllegalStateException("실시간 매핑 시드 불리언 값이 올바르지 않습니다: " + value);
	}

	record LineSeed(
		String providerLineId,
		String lineId,
		String providerLineName,
		boolean supportsArrivals,
		boolean supportsTrainPositions
	) {
	}

	record StationSeed(
		String providerLineId,
		String providerStationId,
		String stationId,
		String lineId,
		String queryName,
		boolean supportsArrivals,
		boolean supportsTrainPositions
	) {
	}
}
