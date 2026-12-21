package com.easysubway.realtime.adapter.out.persistence;

import com.easysubway.realtime.application.RealtimeQuery;
import com.easysubway.realtime.application.port.out.RealtimeMappingPort;
import com.easysubway.realtime.domain.RealtimeMapping;
import com.easysubway.realtime.domain.RealtimeTripMapping;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
@Profile("prod | staging | release | prod-like")
public class JdbcRealtimeMappingRepository implements RealtimeMappingPort {

	private static final int MAX_CACHE_ENTRIES = 4_096;
	private static final Duration CACHE_TTL = Duration.ofSeconds(30);
	private static final String ARRIVAL_SELECT_FROM = """
		SELECT sm.provider_id,
			sm.station_id,
			sm.line_id,
			sm.provider_line_id,
			sm.provider_station_id,
			sm.query_name,
			lm.provider_line_name,
			(sm.supports_arrivals AND lm.supports_arrivals) AS supports_arrivals,
			(sm.supports_train_positions AND lm.supports_train_positions) AS supports_train_positions,
			CASE
				WHEN sm.mapping_confidence IN ('OFFICIAL', 'MANUAL')
					AND lm.mapping_confidence IN ('OFFICIAL', 'MANUAL')
					THEN sm.mapping_confidence
				ELSE 'UNKNOWN'
			END AS mapping_confidence,
			CASE
				WHEN sm.cache_version > lm.cache_version THEN sm.cache_version
				ELSE lm.cache_version
			END AS cache_version
		FROM realtime_provider_station_mappings sm
		JOIN realtime_provider_line_mappings lm
			ON lm.provider_id = sm.provider_id
			AND lm.provider_line_id = sm.provider_line_id
			AND lm.line_id = sm.line_id
		""";
	private static final String TRAIN_POSITION_SELECT_FROM = """
		SELECT lm.provider_id,
			'' AS station_id,
			lm.line_id,
			lm.provider_line_id,
			'' AS provider_station_id,
			'' AS query_name,
			lm.provider_line_name,
			lm.supports_arrivals,
			lm.supports_train_positions,
			lm.mapping_confidence,
			lm.cache_version
		FROM realtime_provider_line_mappings lm
		""";
	private static final String TRIP_SELECT_FROM = """
		SELECT provider_id,
			line_id,
			provider_line_id,
			raw_direction,
			canonical_direction,
			raw_destination,
			canonical_destination,
			raw_service_pattern,
			canonical_service_pattern,
			mapping_confidence,
			cache_version
		FROM realtime_provider_trip_mappings
		""";

	private final JdbcTemplate jdbcTemplate;
	private final Clock clock;
	private final Object cacheLock = new Object();
	private final Map<Object, CachedLookup> lookupCache = new LinkedHashMap<>(256, 0.75f, true) {
		@Override
		protected boolean removeEldestEntry(Map.Entry<Object, CachedLookup> eldest) {
			return size() > MAX_CACHE_ENTRIES;
		}
	};

	@Autowired
	public JdbcRealtimeMappingRepository(DataSource dataSource) {
		this(new JdbcTemplate(dataSource), Clock.systemUTC());
	}

	JdbcRealtimeMappingRepository(JdbcTemplate jdbcTemplate) {
		this(jdbcTemplate, Clock.systemUTC());
	}

	JdbcRealtimeMappingRepository(JdbcTemplate jdbcTemplate, Clock clock) {
		this.jdbcTemplate = jdbcTemplate;
		this.clock = clock;
	}

	public void clearCache() {
		synchronized (cacheLock) {
			lookupCache.clear();
		}
	}

	@Override
	public Optional<RealtimeMapping> findArrivalMapping(String providerId, RealtimeQuery query) {
		ArrivalCacheKey key = new ArrivalCacheKey(providerId, query.stationId(), query.lineId(), query.providerLineId());
		CachedLookup cached = cachedLookup(key);
		if (cached != null) {
			@SuppressWarnings("unchecked")
			Optional<RealtimeMapping> hit = (Optional<RealtimeMapping>) cached.value();
			return hit;
		}
		Optional<RealtimeMapping> loaded;
		if (hasValue(query.lineId()) || hasValue(query.providerLineId())) {
			loaded = queryArrivalMapping(providerId, query.stationId(), query.lineId(), query.providerLineId(), true);
			if (loaded.isEmpty()) {
				loaded = queryArrivalMapping(providerId, query.stationId(), query.lineId(), query.providerLineId(), false);
			}
		} else {
			loaded = queryArrivalMapping(providerId, query.stationId(), null, null, true);
		}
		storeLookup(key, loaded);
		return loaded;
	}

	private Optional<RealtimeMapping> queryArrivalMapping(
		String providerId,
		String stationId,
		String lineId,
		String providerLineId,
		boolean exactOnly
	) {
		boolean hasLineId = hasValue(lineId);
		boolean hasProviderLineId = hasValue(providerLineId);
		StringBuilder sql = new StringBuilder(ARRIVAL_SELECT_FROM);
		List<Object> params = new ArrayList<>(8);
		sql.append("WHERE sm.provider_id = ?\n\tAND sm.station_id = ?\n");
		params.add(providerId);
		params.add(stationId);
		if (hasLineId) {
			if (exactOnly) {
				sql.append("\tAND sm.line_id = ?\n");
				params.add(lineId);
			} else if (hasProviderLineId) {
				sql.append("\tAND (sm.line_id = ? OR sm.line_id_normalized LIKE ? ESCAPE '!')\n");
				params.add(lineId);
				params.add("%-" + escapeLike(normalizeLikeValue(lineId)));
			} else {
				sql.append("\tAND sm.line_id_normalized LIKE ? ESCAPE '!'\n");
				params.add("%-" + escapeLike(normalizeLikeValue(lineId)));
			}
		}
		if (hasProviderLineId) {
			if (exactOnly) {
				sql.append("\tAND sm.provider_line_id = ?\n");
				params.add(providerLineId);
			} else if (hasLineId) {
				sql.append("\tAND (sm.provider_line_id = ? OR sm.provider_station_id_normalized LIKE ? ESCAPE '!')\n");
				params.add(providerLineId);
				params.add("%" + escapeLike(normalizeLikeValue(providerLineId)));
			} else {
				sql.append("\tAND sm.provider_station_id_normalized LIKE ? ESCAPE '!'\n");
				params.add("%" + escapeLike(normalizeLikeValue(providerLineId)));
			}
		}
		sql.append("""
				AND (lm.valid_from IS NULL OR lm.valid_from <= CURRENT_TIMESTAMP)
				AND (lm.valid_until IS NULL OR lm.valid_until > CURRENT_TIMESTAMP)
			ORDER BY
			""");
		if (!exactOnly && hasLineId && hasProviderLineId) {
			sql.append("\tCASE WHEN sm.line_id = ? THEN 1 ELSE 0 END DESC,\n");
			params.add(lineId);
			sql.append("\tCASE WHEN sm.provider_line_id = ? THEN 1 ELSE 0 END DESC,\n");
			params.add(providerLineId);
		}
		sql.append("""
				(CASE WHEN sm.cache_version > lm.cache_version THEN sm.cache_version ELSE lm.cache_version END) DESC,
				sm.line_id ASC,
				sm.provider_line_id ASC,
				sm.provider_station_id ASC
			LIMIT 1
			""");
		return jdbcTemplate.query(sql.toString(), this::mapMapping, params.toArray()).stream().findFirst();
	}

	@Override
	public Optional<RealtimeMapping> findTrainPositionMapping(String providerId, RealtimeQuery query) {
		PositionCacheKey key = new PositionCacheKey(providerId, query.lineId(), query.lineName(), query.providerLineId());
		CachedLookup cached = cachedLookup(key);
		if (cached != null) {
			@SuppressWarnings("unchecked")
			Optional<RealtimeMapping> hit = (Optional<RealtimeMapping>) cached.value();
			return hit;
		}
		Optional<RealtimeMapping> loaded;
		if (hasValue(query.lineId())) {
			loaded = queryTrainPositionMappingByLineId(providerId, query.lineId(), query.providerLineId(), true);
			if (loaded.isEmpty()) {
				loaded = queryTrainPositionMappingByLineId(providerId, query.lineId(), query.providerLineId(), false);
			}
		} else {
			loaded = queryTrainPositionMappingByLineName(providerId, query.lineName(), query.providerLineId());
		}
		storeLookup(key, loaded);
		return loaded;
	}

	private Optional<RealtimeMapping> queryTrainPositionMappingByLineId(
		String providerId,
		String lineId,
		String providerLineId,
		boolean exactOnly
	) {
		StringBuilder sql = new StringBuilder(TRAIN_POSITION_SELECT_FROM);
		List<Object> params = new ArrayList<>(3);
		sql.append("WHERE lm.provider_id = ?\n");
		params.add(providerId);
		if (exactOnly) {
			sql.append("\tAND lm.line_id = ?\n");
			params.add(lineId);
		} else {
			sql.append("\tAND lm.line_id_normalized LIKE ? ESCAPE '!'\n");
			params.add("%-" + escapeLike(normalizeLikeValue(lineId)));
		}
		if (hasValue(providerLineId)) {
			sql.append("\tAND lm.provider_line_id = ?\n");
			params.add(providerLineId);
		}
		sql.append("""
				AND (lm.valid_from IS NULL OR lm.valid_from <= CURRENT_TIMESTAMP)
				AND (lm.valid_until IS NULL OR lm.valid_until > CURRENT_TIMESTAMP)
			ORDER BY
				lm.cache_version DESC,
				lm.line_id ASC,
				lm.provider_line_id ASC
			LIMIT 1
			""");
		return jdbcTemplate.query(sql.toString(), this::mapMapping, params.toArray()).stream().findFirst();
	}

	private Optional<RealtimeMapping> queryTrainPositionMappingByLineName(
		String providerId,
		String lineName,
		String providerLineId
	) {
		if (lineName == null) {
			return Optional.empty();
		}
		StringBuilder sql = new StringBuilder(TRAIN_POSITION_SELECT_FROM);
		List<Object> params = new ArrayList<>(3);
		sql.append("WHERE lm.provider_id = ?\n\tAND lm.provider_line_name = ?\n");
		params.add(providerId);
		params.add(lineName);
		if (hasValue(providerLineId)) {
			sql.append("\tAND lm.provider_line_id = ?\n");
			params.add(providerLineId);
		}
		sql.append("""
				AND (lm.valid_from IS NULL OR lm.valid_from <= CURRENT_TIMESTAMP)
				AND (lm.valid_until IS NULL OR lm.valid_until > CURRENT_TIMESTAMP)
			ORDER BY
				lm.cache_version DESC,
				lm.line_id ASC,
				lm.provider_line_id ASC
			LIMIT 1
			""");
		return jdbcTemplate.query(sql.toString(), this::mapMapping, params.toArray()).stream().findFirst();
	}

	@Override
	public Optional<RealtimeTripMapping> findTripMapping(
		String providerId,
		String lineId,
		String providerLineId,
		String rawDirection,
		String rawDestination,
		String rawServicePattern
	) {
		TripCacheKey key = new TripCacheKey(
			providerId,
			lineId,
			providerLineId,
			rawDirection,
			rawDestination,
			rawServicePattern
		);
		CachedLookup cached = cachedLookup(key);
		if (cached != null) {
			@SuppressWarnings("unchecked")
			Optional<RealtimeTripMapping> hit = (Optional<RealtimeTripMapping>) cached.value();
			return hit;
		}
		Optional<RealtimeTripMapping> loaded;
		if (hasValue(lineId)) {
			loaded = queryTripMapping(
				providerId, lineId, true, providerLineId, rawDirection, rawDestination, rawServicePattern);
			if (loaded.isEmpty()) {
				loaded = queryTripMapping(
					providerId, lineId, false, providerLineId, rawDirection, rawDestination, rawServicePattern);
			}
		} else {
			loaded = queryTripMapping(
				providerId, null, true, providerLineId, rawDirection, rawDestination, rawServicePattern);
		}
		storeLookup(key, loaded);
		return loaded;
	}

	private Optional<RealtimeTripMapping> queryTripMapping(
		String providerId,
		String lineId,
		boolean exactLineOnly,
		String providerLineId,
		String rawDirection,
		String rawDestination,
		String rawServicePattern
	) {
		StringBuilder sql = new StringBuilder(TRIP_SELECT_FROM);
		List<Object> params = new ArrayList<>(6);
		sql.append("WHERE provider_id = ?\n");
		params.add(providerId);
		if (hasValue(lineId)) {
			if (exactLineOnly) {
				sql.append("\tAND line_id = ?\n");
				params.add(lineId);
			} else {
				sql.append("\tAND line_id_normalized LIKE ? ESCAPE '!'\n");
				params.add("%-" + escapeLike(normalizeLikeValue(lineId)));
			}
		}
		if (hasValue(providerLineId)) {
			sql.append("\tAND provider_line_id = ?\n");
			params.add(providerLineId);
		}
		appendTripRawMatch(sql, params, "raw_direction", rawDirection);
		appendTripRawMatch(sql, params, "raw_destination", rawDestination);
		appendTripRawMatch(sql, params, "raw_service_pattern", rawServicePattern);
		sql.append("""
				AND mapping_confidence IN ('OFFICIAL', 'MANUAL')
				AND (valid_from IS NULL OR valid_from <= CURRENT_TIMESTAMP)
				AND (valid_until IS NULL OR valid_until > CURRENT_TIMESTAMP)
			ORDER BY
				(CASE WHEN raw_direction = '' THEN 0 ELSE 1 END
				 + CASE WHEN raw_destination = '' THEN 0 ELSE 1 END
				 + CASE WHEN raw_service_pattern = '' THEN 0 ELSE 1 END) DESC,
				cache_version DESC
			LIMIT 1
			""");
		return jdbcTemplate.query(sql.toString(), this::mapTripMapping, params.toArray()).stream().findFirst();
	}

	private static void appendTripRawMatch(StringBuilder sql, List<Object> params, String column, String value) {
		if (hasValue(value)) {
			sql.append("\tAND ").append(column).append(" IN (?, '')\n");
			params.add(value);
		} else {
			sql.append("\tAND ").append(column).append(" = ''\n");
		}
	}

	private static boolean hasValue(String value) {
		return value != null && !value.isEmpty();
	}

	private CachedLookup cachedLookup(Object key) {
		Instant now = clock.instant();
		synchronized (cacheLock) {
			CachedLookup entry = lookupCache.get(key);
			if (entry == null) {
				return null;
			}
			if (!entry.expiresAt().isAfter(now)) {
				lookupCache.remove(key);
				return null;
			}
			return entry;
		}
	}

	private void storeLookup(Object key, Optional<?> value) {
		Instant expiresAt = clock.instant().plus(CACHE_TTL);
		synchronized (cacheLock) {
			lookupCache.put(key, new CachedLookup(value, expiresAt));
		}
	}

	// 저장값(seoul-4)과 요청 shorthand(4), providerStationId alias(448)의 접미어 매칭을 유지해야 하므로
	// 정규화 컬럼에서도 LIKE를 쓴다. 동등 비교는 접두어가 다른 shorthand·부분일치 의미를 깨뜨린다.
	private static String normalizeLikeValue(String value) {
		return value.trim().toLowerCase(Locale.ROOT);
	}

	private static String escapeLike(String value) {
		StringBuilder escaped = new StringBuilder(value.length());
		for (int i = 0; i < value.length(); i++) {
			char c = value.charAt(i);
			if (c == '!' || c == '%' || c == '_') {
				escaped.append('!');
			}
			escaped.append(c);
		}
		return escaped.toString();
	}

	private record CachedLookup(Optional<?> value, Instant expiresAt) {}

	private record ArrivalCacheKey(String providerId, String stationId, String lineId, String providerLineId) {}

	private record PositionCacheKey(String providerId, String lineId, String lineName, String providerLineId) {}

	private record TripCacheKey(
		String providerId,
		String lineId,
		String providerLineId,
		String rawDirection,
		String rawDestination,
		String rawServicePattern
	) {}

	private RealtimeMapping mapMapping(ResultSet resultSet, int rowNumber) throws SQLException {
		return new RealtimeMapping(
			resultSet.getString("provider_id"),
			resultSet.getString("station_id"),
			resultSet.getString("line_id"),
			resultSet.getString("provider_line_id"),
			resultSet.getString("provider_station_id"),
			resultSet.getString("query_name"),
			resultSet.getString("provider_line_name"),
			resultSet.getBoolean("supports_arrivals"),
			resultSet.getBoolean("supports_train_positions"),
			resultSet.getString("mapping_confidence"),
			resultSet.getLong("cache_version")
		);
	}

	private RealtimeTripMapping mapTripMapping(ResultSet resultSet, int rowNumber) throws SQLException {
		return new RealtimeTripMapping(
			resultSet.getString("provider_id"),
			resultSet.getString("line_id"),
			resultSet.getString("provider_line_id"),
			resultSet.getString("raw_direction"),
			resultSet.getString("canonical_direction"),
			resultSet.getString("raw_destination"),
			resultSet.getString("canonical_destination"),
			resultSet.getString("raw_service_pattern"),
			resultSet.getString("canonical_service_pattern"),
			resultSet.getString("mapping_confidence"),
			resultSet.getLong("cache_version")
		);
	}
}
