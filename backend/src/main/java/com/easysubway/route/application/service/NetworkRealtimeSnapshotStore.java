/*
 * Copyright (c) 2026 EasySubway. All rights reserved.
 *
 * Immutable network-wide realtime snapshot store with atomic AtomicReference
 * publication and single-flight coalesced refresh (OTP2 TimetableSnapshot pattern).
 */
package com.easysubway.route.application.service;

import com.easysubway.journey.application.JourneyRealtimePort.RealtimeObservation;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;

/**
 * 불변 실시간 스냅샷 저장소.
 *
 * <p>요청마다 업스트림 팬아웃과 {@link RaptorRealtimeOverlay} 재컴파일을 반복하지 않도록
 * 검증을 통과한 불변 {@link NetworkRealtimeSnapshot}을 {@link AtomicReference}로 원자 게시하고,
 * 동시 미스·만료 구간은 키별 단일 비행({@link CompletableFuture})으로 병합한다.
 * 만료·부분 오류·미검증 스냅샷은 절대 게시하거나 재사용하지 않는다(Fail-Closed).</p>
 */
public final class NetworkRealtimeSnapshotStore {

	// 임의(휴리스틱) 상한: 요청 범위별 스냅샷 캐시가 무제한 커지지 않도록 상한을 둔다.
	static final int MAX_SCOPED_SNAPSHOTS = 64;

	private final AtomicReference<NetworkRealtimeSnapshot> latestNetworkSnapshot = new AtomicReference<>();
	private final ConcurrentHashMap<SnapshotKey, NetworkRealtimeSnapshot> scopedSnapshots = new ConcurrentHashMap<>();
	private final ConcurrentHashMap<SnapshotKey, CompletableFuture<NetworkRealtimeSnapshot>> inFlight =
		new ConcurrentHashMap<>();

	public NetworkRealtimeSnapshot latestNetworkSnapshot() {
		return latestNetworkSnapshot.get();
	}

	public void invalidate() {
		latestNetworkSnapshot.set(null);
		scopedSnapshots.clear();
	}

	/**
	 * 요청 범위와 세대·신선도 조건에 맞는 기존 불변 스냅샷을 O(1)로 재사용하거나,
	 * 없거나 갱신 시점이 지났으면 단일 비행(single-flight)으로 한 번만 컴파일해 원자 게시한다.
	 */
	NetworkRealtimeSnapshot getOrRefresh(
		SnapshotKey key,
		Instant now,
		Instant effectiveInstant,
		Supplier<NetworkRealtimeSnapshot> loader
	) {
		Objects.requireNonNull(key, "key");
		Objects.requireNonNull(now, "now");
		Objects.requireNonNull(effectiveInstant, "effectiveInstant");
		Objects.requireNonNull(loader, "loader");

		NetworkRealtimeSnapshot network = latestNetworkSnapshot.get();
		if (network != null && network.covers(key, now, effectiveInstant)) {
			return network;
		}
		NetworkRealtimeSnapshot scoped = scopedSnapshots.get(key);
		if (scoped != null) {
			if (scoped.covers(key, now, effectiveInstant)) {
				return scoped;
			}
			scopedSnapshots.remove(key, scoped);
		}
		return loadSingleFlight(key, loader, false);
	}

	/**
	 * 네트워크 단위 스냅샷을 백그라운드에서 비동기 갱신하고, 검증을 통과한 경우에만
	 * {@link AtomicReference}에 원자 게시한다. 실패 시 기존 상태를 오염시키지 않는다.
	 */
	public CompletableFuture<NetworkRealtimeSnapshot> refreshNetworkAsync(
		SnapshotKey key,
		Executor executor,
		Supplier<NetworkRealtimeSnapshot> loader
	) {
		Objects.requireNonNull(key, "key");
		Objects.requireNonNull(executor, "executor");
		Objects.requireNonNull(loader, "loader");
		return CompletableFuture.supplyAsync(() -> loadSingleFlight(key, loader, true), executor);
	}

	private NetworkRealtimeSnapshot loadSingleFlight(
		SnapshotKey key,
		Supplier<NetworkRealtimeSnapshot> loader,
		boolean publishAsNetworkWide
	) {
		CompletableFuture<NetworkRealtimeSnapshot> created = new CompletableFuture<>();
		CompletableFuture<NetworkRealtimeSnapshot> existing = inFlight.putIfAbsent(key, created);
		if (existing != null) {
			return joinUnwrapping(existing);
		}
		try {
			NetworkRealtimeSnapshot fresh = Objects.requireNonNull(loader.get(), "loaded snapshot");
			if (publishAsNetworkWide) {
				latestNetworkSnapshot.set(fresh);
			} else {
				if (scopedSnapshots.size() >= MAX_SCOPED_SNAPSHOTS) {
					scopedSnapshots.clear();
				}
				scopedSnapshots.put(key, fresh);
			}
			created.complete(fresh);
			return fresh;
		} catch (RuntimeException exception) {
			created.completeExceptionally(exception);
			throw exception;
		} catch (Error error) {
			created.completeExceptionally(error);
			throw error;
		} finally {
			inFlight.remove(key, created);
		}
	}

	private static NetworkRealtimeSnapshot joinUnwrapping(CompletableFuture<NetworkRealtimeSnapshot> future) {
		try {
			return future.join();
		} catch (CompletionException exception) {
			Throwable cause = exception.getCause();
			if (cause instanceof RuntimeException runtimeException) {
				throw runtimeException;
			}
			throw exception;
		}
	}

	public record SnapshotKey(
		String routeBundleSha256,
		long generation,
		Set<String> stationScope,
		Set<LocalDate> serviceDates
	) {
		public SnapshotKey {
			Objects.requireNonNull(routeBundleSha256, "routeBundleSha256");
			if (generation < 1) {
				throw new IllegalArgumentException("generation must be positive");
			}
			stationScope = Set.copyOf(Objects.requireNonNull(stationScope, "stationScope"));
			serviceDates = Set.copyOf(Objects.requireNonNull(serviceDates, "serviceDates"));
		}
	}

	public record NetworkRealtimeSnapshot(
		SnapshotKey key,
		RealtimeObservation observation,
		Instant capturedAt,
		Instant refreshAfter,
		int queriedStationCount,
		int observedStationCount,
		boolean partialStationCoverage
	) {
		public NetworkRealtimeSnapshot {
			key = Objects.requireNonNull(key, "key");
			observation = Objects.requireNonNull(observation, "observation");
			capturedAt = Objects.requireNonNull(capturedAt, "capturedAt");
			refreshAfter = Objects.requireNonNull(refreshAfter, "refreshAfter");
			if (queriedStationCount < 1 || observedStationCount < 0 || observedStationCount > queriedStationCount) {
				throw new IllegalArgumentException("station coverage counts are invalid");
			}
		}

		boolean covers(SnapshotKey requested, Instant now, Instant effectiveInstant) {
			if (!key.routeBundleSha256().equals(requested.routeBundleSha256())
				|| key.generation() != requested.generation()) {
				return false;
			}
			if (now.isBefore(capturedAt) || !now.isBefore(refreshAfter)) {
				return false;
			}
			Instant validUntil = observation.validUntil();
			if (!observation.fresh() || !validUntil.isAfter(now) || !validUntil.isAfter(effectiveInstant)) {
				return false;
			}
			return key.serviceDates().containsAll(requested.serviceDates())
				&& key.stationScope().containsAll(requested.stationScope());
		}

		static Instant computeRefreshAfter(Instant capturedAt, Instant validUntil, Duration refreshInterval) {
			Instant byInterval = capturedAt.plus(refreshInterval);
			return byInterval.isBefore(validUntil) ? byInterval : validUntil;
		}
	}
}
