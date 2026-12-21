package com.easysubway.train.application;

import java.time.Duration;
import java.time.Instant;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;

public interface TrainSearchCache {

	Optional<CachedCatalog> freshCatalog(String kind, Instant now);

	default Optional<String> freshCatalogSha256(String kind, Instant now) {
		return freshCatalog(kind, now).map(CachedCatalog::payloadSha256);
	}

	void replaceCatalog(List<CachedCatalog> catalogs);

	Optional<CachedLeg> freshLeg(String key, Instant now);

	default Map<String, CachedLeg> freshLegs(Collection<String> keys, Instant now) {
		Objects.requireNonNull(keys, "keys must not be null");
		Objects.requireNonNull(now, "now must not be null");
		if (keys.isEmpty()) {
			return Map.of();
		}
		Map<String, CachedLeg> found = new LinkedHashMap<>();
		for (String key : keys) {
			if (key == null) {
				continue;
			}
			freshLeg(key, now).ifPresent(leg -> found.put(key, leg));
		}
		return found;
	}

	boolean tryAcquireLease(String key, String owner, Instant now, Duration ttl);

	void releaseLease(String key, String owner);

	boolean storeLegAndRelease(String key, String owner, CachedLeg leg);

	int purgeExpiredBefore(Instant cutoff);

	record CachedCatalog(
		String kind,
		String payloadJson,
		String payloadSha256,
		Instant observedAt,
		Instant expiresAt
	) {}

	record CachedLeg(
		String key,
		String normalizedQueryJson,
		String payloadJson,
		String payloadSha256,
		Instant observedAt,
		Instant expiresAt
	) {}
}
