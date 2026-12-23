package com.easysubway.train.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.groups.Tuple.tuple;

import com.easysubway.train.application.TrainSearchCache.CachedCatalog;
import com.easysubway.train.application.TrainSearchCache.CachedLeg;
import com.easysubway.train.application.TrainSearchProvider.Catalog;
import com.easysubway.train.domain.TrainSearchModels.Journey;
import com.easysubway.train.domain.TrainSearchModels.LegQuery;
import com.easysubway.train.domain.TrainSearchModels.SearchCriteria;
import com.easysubway.train.domain.TrainSearchModels.Station;
import com.easysubway.train.domain.TrainSearchModels.TrainType;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.AbstractExecutorService;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class TrainSearchServiceTest {

	private static final Instant NOW = Instant.parse("2026-07-19T00:00:00Z");
	private FakeProvider provider;
	private FakeCache cache;
	private TrainSearchService service;

	@BeforeEach
	void setUp() {
		provider = new FakeProvider();
		cache = new FakeCache();
		service = new TrainSearchService(
			provider,
			cache,
			new ObjectMapper().registerModule(new JavaTimeModule()),
			Clock.fixed(NOW, ZoneOffset.UTC),
			duration -> {},
			() -> "owner"
		);
	}

	@Test
	void joinsConcurrentMissesIntoOneProviderSearch() throws Exception {
		provider.blockSearch = true;
		var pool = Executors.newFixedThreadPool(2);
		try {
			var first = CompletableFuture.supplyAsync(() -> service.search(criteria(null)), pool);
			assertThat(provider.searchStarted.await(5, TimeUnit.SECONDS)).isTrue();
			var second = CompletableFuture.supplyAsync(() -> service.search(criteria(null)), pool);
			assertThat(cache.secondLegRead.await(5, TimeUnit.SECONDS)).isTrue();
			provider.continueSearch.countDown();

			assertThat(first.get(5, TimeUnit.SECONDS)).isEqualTo(second.get(5, TimeUnit.SECONDS));
			assertThat(provider.searchCalls).hasValue(1);
		} finally {
			provider.continueSearch.countDown();
			pool.shutdownNow();
			assertThat(pool.awaitTermination(5, TimeUnit.SECONDS)).isTrue();
		}
	}

	@Test
	void threeNodesShareOneProviderCallThroughTheDatabaseLease() throws Exception {
		var mapper = new ObjectMapper().registerModule(new JavaTimeModule());
		var clock = Clock.fixed(NOW, ZoneOffset.UTC);
		var firstNode = new TrainSearchService(
			provider, cache, mapper, clock, Thread::sleep, () -> "node-a"
		);
		var secondNode = new TrainSearchService(
			provider, cache, mapper, clock, Thread::sleep, () -> "node-b"
		);
		var thirdNode = new TrainSearchService(
			provider, cache, mapper, clock, Thread::sleep, () -> "node-c"
		);
		provider.blockSearch = true;
		var pool = Executors.newFixedThreadPool(3);
		try {
			var first = CompletableFuture.supplyAsync(() -> firstNode.search(criteria(null)), pool);
			assertThat(provider.searchStarted.await(5, TimeUnit.SECONDS)).isTrue();
			var second = CompletableFuture.supplyAsync(() -> secondNode.search(criteria(null)), pool);
			var third = CompletableFuture.supplyAsync(() -> thirdNode.search(criteria(null)), pool);
			assertThat(cache.followerLeaseAttempts.await(5, TimeUnit.SECONDS)).isTrue();
			provider.continueSearch.countDown();

			assertThat(List.of(
				first.get(5, TimeUnit.SECONDS),
				second.get(5, TimeUnit.SECONDS),
				third.get(5, TimeUnit.SECONDS)
			)).allMatch(first.join()::equals);
			assertThat(provider.searchCalls).hasValue(1);
		} finally {
			provider.continueSearch.countDown();
			pool.shutdownNow();
			assertThat(pool.awaitTermination(5, TimeUnit.SECONDS)).isTrue();
		}
	}

	@Test
	void deduplicatesSameScheduleAcrossTrainTypesKeepingLowestCanonicalTrainNumber() {
		provider.catalogTrainTypes = List.of(
			new TrainType("KTX", "KTX", List.of("00")),
			new TrainType("KTX_SANCHEON", "KTX-산천", List.of("01"))
		);
		provider.searchResponses = query -> List.of(new Journey(
			"KTX".equals(query.trainType()) ? "251" : "201",
			query.trainType(),
			query.departureStationId(), query.departureStationName(),
			OffsetDateTime.parse(query.departureDate() + "T05:00:00+09:00"),
			query.arrivalStationId(), query.arrivalStationName(),
			OffsetDateTime.parse(query.departureDate() + "T06:00:00+09:00"),
			60, 10_000
		));

		var result = service.search(new SearchCriteria(
			"NAT010000", "NAT011668", LocalDate.parse("2026-07-20"), null, null
		));

		assertThat(result.outbound()).singleElement().satisfies(journey -> {
			assertThat(journey.trainNumber()).isEqualTo("201");
			assertThat(journey.trainType()).isEqualTo("KTX_SANCHEON");
		});
	}

	@Test
	void passesEveryProviderCodeAndStationNameInOneCanonicalLegQuery() {
		service.search(criteria(null));

		assertThat(provider.queries).singleElement().satisfies(query -> {
			assertThat(query.trainType()).isEqualTo("KTX");
			assertThat(query.providerTrainGradeCodes()).containsExactly("00", "10");
			assertThat(query.departureStationName()).isEqualTo("서울");
			assertThat(query.arrivalStationName()).isEqualTo("대전");
		});
	}

	@Test
	void usesFiveMinutesForTodayAndSixHoursForFutureRoundTrip() {
		var snapshot = service.searchWithMetadata(criteria(LocalDate.parse("2026-07-21")));
		var result = snapshot.result();

		assertThat(result.outbound()).hasSize(1);
		assertThat(result.inbound()).hasSize(1);
		assertThat(provider.queries).extracting(LegQuery::departureStationId, LegQuery::arrivalStationId)
			.containsExactlyInAnyOrder(
				tuple("NAT010000", "NAT011668"),
				tuple("NAT011668", "NAT010000")
			);
		assertThat(cache.legs.values()).extracting(CachedLeg::expiresAt)
			.containsExactlyInAnyOrder(NOW.plus(Duration.ofMinutes(5)), NOW.plus(Duration.ofHours(6)));
		assertThat(snapshot.expiresAt()).isEqualTo(NOW.plus(Duration.ofMinutes(5)));
	}

	@Test
	void purgeExpiredRemovesExpiredEntriesFromTheProcessLocalCache() {
		var clock = new TestClock(NOW);
		service = serviceWith(clock, duration -> {});
		service.search(criteria(null));
		clock.advance(Duration.ofMinutes(6));

		assertThat(service.purgeExpired()).isEqualTo(1);

		cache.legs.clear();
		service.search(criteria(null));
		assertThat(provider.searchCalls).hasValue(2);
	}

	@Test
	void rejectsARoundTripSnapshotWhenTheFirstLegExpiresDuringAssembly() {
		var clock = new TestClock(NOW);
		service = serviceWith(clock, duration -> {});
		service.search(criteria(null));
		CachedLeg outbound = cache.legs.values().iterator().next();
		cache.legs.put(outbound.key(), new CachedLeg(
			outbound.key(),
			outbound.normalizedQueryJson(),
			outbound.payloadJson(),
			outbound.payloadSha256(),
			outbound.observedAt(),
			NOW.plusSeconds(1)
		));
		service = serviceWith(clock, duration -> {});
		provider.beforeSearchReturn = () -> clock.advance(Duration.ofSeconds(2));

		assertThatThrownBy(() -> service.searchWithMetadata(criteria(LocalDate.parse("2026-07-21"))))
			.isInstanceOf(TrainSearchService.TrainSearchFailure.class)
			.extracting("code")
			.isEqualTo("TRAIN_SEARCH_UNAVAILABLE");
	}

	@Test
	void refreshesAFutureEntryWhenItsServiceDayStartsAtThreeAmInKorea() {
		service = serviceAt(Instant.parse("2026-07-19T17:59:00Z"));
		service.search(criteriaFor(LocalDate.parse("2026-07-20"), null));

		service = serviceAt(Instant.parse("2026-07-19T18:00:00Z"));
		service.search(criteriaFor(LocalDate.parse("2026-07-20"), null));

		assertThat(provider.searchCalls).hasValue(2);
	}

	@Test
	void capsCurrentServiceDayTtlAtTheNextThreeAmBoundary() {
		service = serviceAt(Instant.parse("2026-07-19T17:59:00Z"));

		var snapshot = service.searchWithMetadata(criteriaFor(LocalDate.parse("2026-07-19"), null));

		assertThat(cache.legs.values()).singleElement().satisfies(leg ->
			assertThat(leg.expiresAt()).isEqualTo(Instant.parse("2026-07-19T18:00:00Z"))
		);
		assertThat(snapshot.expiresAt()).isEqualTo(Instant.parse("2026-07-19T18:00:00Z"));
	}

	@Test
	void keepsAnAdmittedServiceDayResultFreshWhenProviderCompletionCrossesThreeAm() {
		var clock = new TestClock(Instant.parse("2026-07-19T17:59:59Z"));
		service = serviceWith(clock, duration -> {});
		provider.beforeSearchReturn = () -> clock.advance(Duration.ofSeconds(2));

		var snapshot = service.searchWithMetadata(criteriaFor(LocalDate.parse("2026-07-19"), null));

		assertThat(cache.legs.values()).singleElement().satisfies(leg -> {
			assertThat(leg.observedAt()).isEqualTo(Instant.parse("2026-07-19T18:00:01Z"));
			assertThat(leg.expiresAt()).isEqualTo(Instant.parse("2026-07-19T18:05:01Z"));
			assertThat(leg.expiresAt()).isAfter(leg.observedAt());
		});
		assertThat(snapshot.expiresAt()).isEqualTo(Instant.parse("2026-07-19T18:05:01Z"));
	}

	@Test
	void usesTodayTtlWhenAFutureServiceDayBecomesCurrentDuringProviderLoading() {
		var clock = new TestClock(Instant.parse("2026-07-19T17:59:59Z"));
		service = serviceWith(clock, duration -> {});
		provider.beforeSearchReturn = () -> clock.advance(Duration.ofSeconds(2));

		var snapshot = service.searchWithMetadata(criteriaFor(LocalDate.parse("2026-07-20"), null));

		assertThat(cache.legs.values()).singleElement().satisfies(leg -> {
			assertThat(leg.observedAt()).isEqualTo(Instant.parse("2026-07-19T18:00:01Z"));
			assertThat(leg.expiresAt()).isEqualTo(Instant.parse("2026-07-19T18:05:01Z"));
			assertThat(leg.expiresAt()).isAfter(leg.observedAt());
		});
		assertThat(snapshot.expiresAt()).isEqualTo(Instant.parse("2026-07-19T18:05:01Z"));
	}

	@Test
	void previousCalendarDateRemainsSearchableUntilTheThreeAmServiceDayBoundary() {
		service = serviceAt(Instant.parse("2026-07-19T17:30:00Z"));

		service.search(criteriaFor(LocalDate.parse("2026-07-19"), null));

		assertThat(provider.searchCalls).hasValue(1);

		service = serviceAt(Instant.parse("2026-07-19T18:00:00Z"));
		assertThatThrownBy(() -> service.search(criteriaFor(LocalDate.parse("2026-07-19"), null)))
			.isInstanceOf(TrainSearchService.TrainSearchFailure.class)
			.extracting("code")
			.isEqualTo("TRAIN_SEARCH_INVALID_ARGUMENT");
		assertThat(provider.searchCalls).hasValue(1);
	}

	@Test
	void keepsTheLegLeaseBeyondTheBoundedProviderSearchWindow() {
		service.search(criteria(null));

		assertThat(cache.leaseTtls.values())
			.anySatisfy(ttl -> assertThat(ttl).isGreaterThanOrEqualTo(Duration.ofMinutes(15)));
	}

	@Test
	void capsHttpWaitingForAnOccupiedLegLease() {
		service.catalog();
		cache.denyLeases = true;
		Duration[] slept = { Duration.ZERO };
		service = serviceWith(Clock.fixed(NOW, ZoneOffset.UTC), duration -> slept[0] = slept[0].plus(duration));

		assertThatThrownBy(() -> service.search(criteria(null)))
			.isInstanceOf(TrainSearchService.TrainSearchFailure.class)
			.extracting("code")
			.isEqualTo("TRAIN_SEARCH_UNAVAILABLE");
		assertThat(slept[0]).isPositive().isLessThanOrEqualTo(Duration.ofSeconds(5));
	}

	@Test
	void returnsUnavailableBeforeAnAbandonedLegLeaseExpires() {
		service.search(criteria(null));
		String key = cache.legs.keySet().iterator().next();
		cache.legs.clear();
		cache.leases.put(key, "failed-owner");
		provider.searchCalls.set(0);
		var clock = new TestClock(NOW);
		Duration[] slept = { Duration.ZERO };
		service = serviceWith(clock, duration -> {
			slept[0] = slept[0].plus(duration);
			clock.advance(duration);
			if (slept[0].compareTo(Duration.ofMinutes(15)) >= 0) {
				cache.leases.remove(key, "failed-owner");
			}
		});

		assertThatThrownBy(() -> service.search(criteria(null)))
			.isInstanceOf(TrainSearchService.TrainSearchFailure.class)
			.extracting("code")
			.isEqualTo("TRAIN_SEARCH_UNAVAILABLE");

		assertThat(slept[0]).isPositive().isLessThanOrEqualTo(Duration.ofSeconds(5));
		assertThat(provider.searchCalls).hasValue(0);
		assertThat(cache.legs).doesNotContainKey(key);
	}

	@Test
	void returnsAvailableTrainTypesWhenOneTypeFailsDuringAllTypeSearch() {
		provider.catalogTrainTypes = allSupportedTrainTypes();
		provider.failingTrainType = "KTX_SANCHEON";

		var result = service.search(new SearchCriteria(
			"NAT010000", "NAT011668", LocalDate.parse("2026-07-19"), null, null
		));

		assertThat(result.outbound()).extracting(Journey::trainType)
			.containsExactlyInAnyOrder(
				"KTX", "ITX_MAUM", "ITX_SAEMAEUL",
				"SAEMAEUL", "MUGUNGHWA", "NURIRO"
			);
		assertThat(result.unavailableTrainTypes()).containsExactly("KTX_SANCHEON");
	}

	@Test
	void rejectsAbolishedSrtForStationsAndSearchAndNormalizesLegacyCachedCatalog() throws Exception {
		assertThatThrownBy(() -> service.stations("수서", "SRT"))
			.isInstanceOf(TrainSearchService.TrainSearchFailure.class)
			.extracting("code")
			.isEqualTo("TRAIN_SEARCH_UNSUPPORTED_TRAIN_TYPE");
		assertThatThrownBy(() -> service.search(new SearchCriteria(
			"NAT010000", "NAT011668", LocalDate.parse("2026-07-19"), null, "SRT"
		)))
			.isInstanceOf(TrainSearchService.TrainSearchFailure.class)
			.extracting("code")
			.isEqualTo("TRAIN_SEARCH_UNSUPPORTED_TRAIN_TYPE");

		Catalog legacyCatalog = new Catalog(
			NOW,
			List.of(
				new Station("NAT010000", "수서"),
				new Station("NAT011668", "평택지제")
			),
			List.of(
				new TrainType("KTX", "KTX", List.of("00")),
				new TrainType("KTX_SANCHEON", "KTX-산천", List.of("01", "10")),
				new TrainType("SRT", "SRT", List.of("17"))
			)
		);
		var mapper = new ObjectMapper().registerModule(new JavaTimeModule());
		String legacyJson = mapper.writeValueAsString(legacyCatalog);
		String sha = java.util.HexFormat.of().formatHex(
			java.security.MessageDigest.getInstance("SHA-256")
				.digest(legacyJson.getBytes(java.nio.charset.StandardCharsets.UTF_8))
		);
		cache.replaceCatalog(List.of(new CachedCatalog(
			"catalog",
			legacyJson,
			sha,
			NOW,
			NOW.plus(Duration.ofHours(12))
		)));

		var result = service.search(new SearchCriteria(
			"NAT010000", "NAT011668", LocalDate.parse("2026-07-19"), null, null
		));

		assertThat(result.outbound()).extracting(Journey::trainType)
			.containsExactlyInAnyOrder("KTX", "KTX_SANCHEON")
			.doesNotContain("SRT");
		assertThat(result.unavailableTrainTypes()).isEmpty();
		assertThat(provider.queries)
			.filteredOn(query -> "KTX_SANCHEON".equals(query.trainType()))
			.singleElement()
			.extracting(LegQuery::providerTrainGradeCodes)
			.isEqualTo(List.of("01", "10", "17"));
	}

	@Test
	void searchesEachSupportedTrainTypeIndividually() {
		provider.catalogTrainTypes = allSupportedTrainTypes();
		for (TrainType type : allSupportedTrainTypes()) {
			var result = service.search(new SearchCriteria(
				"NAT010000", "NAT011668", LocalDate.parse("2026-07-19"), null, type.code()
			));

			assertThat(result.outbound()).extracting(Journey::trainType).containsExactly(type.code());
			assertThat(result.unavailableTrainTypes()).isEmpty();
		}
	}

	@Test
	void returnsEveryTrainTypeWhenAllTypeSearchSucceeds() {
		provider.catalogTrainTypes = allSupportedTrainTypes();

		var result = service.search(new SearchCriteria(
			"NAT010000", "NAT011668", LocalDate.parse("2026-07-19"), null, null
		));

		assertThat(result.outbound()).extracting(Journey::trainType)
			.containsExactlyInAnyOrder(
				"KTX", "KTX_SANCHEON", "ITX_MAUM", "ITX_SAEMAEUL",
				"SAEMAEUL", "MUGUNGHWA", "NURIRO"
			);
		assertThat(result.unavailableTrainTypes()).isEmpty();
	}

	@Test
	void keepsCompletedTypesWhenAnEarlierTypeFinishesAfterTheRequestDeadline() throws Exception {
		var clock = new TestClock(NOW);
		var completedTypeSearches = new CountDownLatch(6);
		provider.catalogTrainTypes = allSupportedTrainTypes();
		provider.blockingTrainType = "KTX";
		service = serviceWith(
			clock,
			duration -> {},
			() -> new TrackingExecutor(completedTypeSearches)
		);
		var pool = Executors.newFixedThreadPool(2);
		try {
			var deadlineGate = CompletableFuture.runAsync(() -> {
				await(provider.blockedSearchStarted, 5);
				await(cache.sixLegsStored, 5);
				// Advance the deadline only after the service tasks have completed, not when the leg
				// first lands in the cache inside a still-running task.
				await(completedTypeSearches, 5);
				clock.advance(Duration.ofSeconds(31));
				provider.continueBlockedSearch.countDown();
			}, pool);
			var search = CompletableFuture.supplyAsync(() -> service.search(new SearchCriteria(
				"NAT010000", "NAT011668", LocalDate.parse("2026-07-19"), null, null
			)), pool);

			var result = search.get(5, TimeUnit.SECONDS);

			assertThat(result.outbound()).extracting(Journey::trainType)
				.containsExactlyInAnyOrder(
					"KTX_SANCHEON", "ITX_MAUM", "ITX_SAEMAEUL",
					"SAEMAEUL", "MUGUNGHWA", "NURIRO"
				);
			assertThat(result.unavailableTrainTypes()).containsExactly("KTX");
			deadlineGate.get(5, TimeUnit.SECONDS);
		} finally {
			provider.continueBlockedSearch.countDown();
			pool.shutdownNow();
			assertThat(pool.awaitTermination(5, TimeUnit.SECONDS)).isTrue();
		}
	}

	@Test
	void cancelsRunningTypeSearchesWithInterruptAndReleasesLeasesWhenTheDeadlineExpires() throws Exception {
		var clock = new TestClock(NOW);
		provider.catalogTrainTypes = allSupportedTrainTypes();
		provider.beforeCatalogReturn = () -> clock.advance(Duration.ofSeconds(29));
		provider.blockSearch = true;
		provider.awaitInterruption = true;
		service = serviceWith(clock, duration -> {});
		var clockAdvance = CompletableFuture.runAsync(() -> {
			await(provider.allTypeSearchesStarted, 5);
			clock.advance(Duration.ofSeconds(2));
		});
		try {
			assertThatThrownBy(() -> service.search(new SearchCriteria(
				"NAT010000", "NAT011668", LocalDate.parse("2026-07-19"), null, null
			)))
				.isInstanceOf(TrainSearchService.TrainSearchFailure.class)
				.extracting("code")
				.isEqualTo("TRAIN_SEARCH_UNAVAILABLE");

			clockAdvance.get(5, TimeUnit.SECONDS);
			assertThat(provider.searchInterrupted.await(5, TimeUnit.SECONDS)).isTrue();
			assertThat(cache.allLegLeasesReleased.await(5, TimeUnit.SECONDS)).isTrue();
			assertThat(cache.leases).isEmpty();
			assertThat(cache.legs).isEmpty();
		} finally {
			provider.continueSearch.countDown();
			clockAdvance.cancel(true);
		}
	}

	@Test
	void coldAllTypeSearchFailsClosedWhenTheRequestDeadlineExpiresBeforeAnyTypeCompletes() {
		var clock = new TestClock(NOW);
		provider.catalogTrainTypes = allSupportedTrainTypes();
		provider.beforeSearchReturn = () -> clock.advance(Duration.ofSeconds(31));
		service = serviceWith(clock, duration -> clock.advance(duration));

		assertThatThrownBy(() -> service.search(new SearchCriteria(
			"NAT010000", "NAT011668", LocalDate.parse("2026-07-19"), null, null
		)))
			.isInstanceOf(TrainSearchService.TrainSearchFailure.class)
			.extracting("code")
			.isEqualTo("TRAIN_SEARCH_UNAVAILABLE");

		assertThat(provider.searchCalls.get()).isBetween(1, 7);
		List<String> supportedCodes = allSupportedTrainTypes().stream().map(TrainType::code).toList();
		assertThat(provider.queries).extracting(LegQuery::trainType)
			.doesNotHaveDuplicates()
			.allSatisfy(code -> assertThat(supportedCodes).contains(code));
		assertThat(cache.legs).isEmpty();
		assertThat(cache.leases).isEmpty();
	}

	@Test
	void scheduledCatalogRefreshReplacesAStillFreshCatalog() {
		service.catalog();

		service.refreshCatalog();

		assertThat(provider.catalogCalls).hasValue(2);
	}

	@Test
	void catalogAvailabilityRechecksFreshCacheAfterAcquiringTheLease() {
		service.catalog();
		CachedCatalog concurrentlyStored = cache.catalogs.get("catalog");
		cache.catalogs.clear();
		provider.catalogCalls.set(0);
		cache.beforeLeaseAcquire = () -> cache.catalogs.put("catalog", concurrentlyStored);

		Catalog result = service.ensureCatalogAvailable();

		assertThat(result.stations()).extracting(Station::name).containsExactly("서울", "대전");
		assertThat(provider.catalogCalls).hasValue(0);
		assertThat(cache.leases).doesNotContainKey("catalog-refresh-v1");
	}

	@Test
	void forcedCatalogRefreshRechecksAChangedCacheAfterPollReacquiresTheLease() {
		service.catalog();
		CachedCatalog baseline = cache.catalogs.get("catalog");
		CachedCatalog concurrentlyRefreshed = new CachedCatalog(
			baseline.kind(),
			baseline.payloadJson(),
			baseline.payloadSha256(),
			baseline.observedAt(),
			baseline.expiresAt().plus(Duration.ofHours(1))
		);
		cache.leases.put("catalog-refresh-v1", "other-owner");
		AtomicInteger attempts = new AtomicInteger();
		cache.beforeLeaseAcquire = () -> {
			if (attempts.incrementAndGet() == 2) {
				cache.catalogs.put("catalog", concurrentlyRefreshed);
				cache.leases.remove("catalog-refresh-v1", "other-owner");
			}
		};

		Catalog result = service.refreshCatalog();

		assertThat(result.stations()).extracting(Station::name).containsExactly("서울", "대전");
		assertThat(provider.catalogCalls).hasValue(1);
		assertThat(cache.catalogs.get("catalog").expiresAt()).isEqualTo(concurrentlyRefreshed.expiresAt());
		assertThat(cache.leases).doesNotContainKey("catalog-refresh-v1");
	}

	@Test
	void catalogAvailabilityPreparationRecoversAnEmptyCatalogOutsideTheHttpBudget() {
		cache.leases.put("catalog-refresh-v1", "other-owner");
		var clock = new TestClock(NOW);
		Duration[] slept = { Duration.ZERO };
		service = serviceWith(clock, duration -> {
			slept[0] = slept[0].plus(duration);
			clock.advance(duration);
			if (slept[0].compareTo(Duration.ofMinutes(6)) >= 0) {
				cache.leases.remove("catalog-refresh-v1", "other-owner");
			}
		});

		service.ensureCatalogAvailable();

		assertThat(slept[0]).isGreaterThanOrEqualTo(Duration.ofMinutes(6));
		assertThat(provider.catalogCalls).hasValue(1);
		Instant acquiredAt = NOW.plus(slept[0]);
		assertThat(provider.catalogDeadlines).containsExactly(acquiredAt.plus(Duration.ofMinutes(5)));
		assertThat(cache.catalogs).containsKey("catalog");
	}

	@Test
	void forcedCatalogRefreshWaitsForAnOrphanLeaseAndKeepsLoadInsideTheNewLease() {
		service.catalog();
		cache.leases.put("catalog-refresh-v1", "other-owner");
		var clock = new TestClock(NOW);
		Duration[] slept = { Duration.ZERO };
		service = serviceWith(clock, duration -> {
			slept[0] = slept[0].plus(duration);
			clock.advance(duration);
			if (slept[0].compareTo(Duration.ofMinutes(6)) >= 0) {
				cache.leases.remove("catalog-refresh-v1", "other-owner");
			}
		});

		service.refreshCatalog();

		assertThat(slept[0]).isGreaterThanOrEqualTo(Duration.ofMinutes(6));
		assertThat(provider.catalogCalls).hasValue(2);
		assertThat(cache.leaseTtls.get("catalog-refresh-v1")).isEqualTo(Duration.ofMinutes(6));
		Instant acquiredAt = NOW.plus(slept[0]);
		assertThat(provider.catalogDeadlines).last().isEqualTo(acquiredAt.plus(Duration.ofMinutes(5)));
		assertThat(provider.catalogDeadlines.getLast()).isBefore(acquiredAt.plus(Duration.ofMinutes(6)));
	}

	@Test
	void catalogMissDoesNotWaitOnAnotherProviderCallMonitor() throws Exception {
		provider.blockCatalog = true;
		var pool = Executors.newFixedThreadPool(2);
		try {
			var first = CompletableFuture.supplyAsync(service::catalog, pool);
			assertThat(provider.catalogStarted.await(5, TimeUnit.SECONDS)).isTrue();
			var second = CompletableFuture.supplyAsync(service::catalog, pool);
			assertThatThrownBy(() -> second.get(1, TimeUnit.SECONDS))
				.isInstanceOf(ExecutionException.class)
				.hasCauseInstanceOf(TrainSearchService.TrainSearchFailure.class);
			provider.continueCatalog.countDown();
			first.get(5, TimeUnit.SECONDS);
		} finally {
			provider.continueCatalog.countDown();
			pool.shutdownNow();
			assertThat(pool.awaitTermination(5, TimeUnit.SECONDS)).isTrue();
		}
	}

	@Test
	void rejectsInvalidInputsBeforeSearchingAndKeepsItxOutOfTheCatalog() {
		assertThatThrownBy(() -> service.stations("서", null))
			.isInstanceOf(TrainSearchService.TrainSearchFailure.class)
			.extracting("code")
			.isEqualTo("TRAIN_SEARCH_INVALID_ARGUMENT");
		assertThatThrownBy(() -> service.search(new SearchCriteria(
			"UNKNOWN", "NAT011668", LocalDate.parse("2026-07-19"), null, "KTX"
		)))
			.isInstanceOf(TrainSearchService.TrainSearchFailure.class)
			.extracting("code")
			.isEqualTo("TRAIN_SEARCH_INVALID_ARGUMENT");

		assertThat(service.stations("서울", "KTX")).extracting(Station::name).containsExactly("서울");
		assertThat(service.catalog().trainTypes()).extracting(TrainType::code)
			.containsExactly("KTX")
			.doesNotContain("ITX_CHEONGCHUN");
		assertThat(provider.searchCalls).hasValue(0);
	}

	@Test
	void stationSearchMatchesNamesWithTrailingStationSuffix() {
		provider.catalogStations = List.of(
			new Station("NAT010000", "서울"),
			new Station("NAT011668", "대전"),
			new Station("NAT014445", "부산")
		);

		assertThat(service.stations("부산역", null)).extracting(Station::name).containsExactly("부산");
		assertThat(service.stations("서울역", null)).extracting(Station::name).containsExactly("서울");
		assertThat(service.stations("대전", null)).extracting(Station::name).containsExactly("대전");
	}

	@Test
	void rejectsStructurallyInvalidSearchBeforeCatalogLookup() {
		assertThatThrownBy(() -> service.search(null))
			.isInstanceOf(TrainSearchService.TrainSearchFailure.class)
			.extracting("code")
			.isEqualTo("TRAIN_SEARCH_INVALID_ARGUMENT");

		assertThat(provider.catalogCalls).hasValue(0);
	}

	@Test
	void rejectsCatalogAndLegPayloadsWhoseSha256DoesNotMatch() {
		service.catalog();
		CachedCatalog catalog = cache.catalogs.get("catalog");
		cache.catalogs.put("catalog", new CachedCatalog(
			catalog.kind(), catalog.payloadJson(), "0".repeat(64), catalog.observedAt(), catalog.expiresAt()
		));

		assertThatThrownBy(() -> newService().catalog())
			.isInstanceOf(TrainSearchService.TrainSearchFailure.class)
			.extracting("code")
			.isEqualTo("TRAIN_SEARCH_UNAVAILABLE");

		cache.catalogs.clear();
		service.search(criteria(null));
		CachedLeg leg = cache.legs.values().iterator().next();
		cache.legs.put(leg.key(), new CachedLeg(
			leg.key(), leg.normalizedQueryJson(), leg.payloadJson(), "0".repeat(64), leg.observedAt(), leg.expiresAt()
		));

		assertThatThrownBy(() -> newService().search(criteria(null)))
			.isInstanceOf(TrainSearchService.TrainSearchFailure.class)
			.extracting("code")
			.isEqualTo("TRAIN_SEARCH_UNAVAILABLE");
	}

	@Test
	void rejectsALegWhoseNormalizedQueryDoesNotMatchItsCacheKey() {
		service.search(criteria(null));
		CachedLeg leg = cache.legs.values().iterator().next();
		cache.legs.put(leg.key(), new CachedLeg(
			leg.key(),
			leg.normalizedQueryJson().replace("NAT010000", "NAT999999"),
			leg.payloadJson(),
			leg.payloadSha256(),
			leg.observedAt(),
			leg.expiresAt()
		));

		assertThatThrownBy(() -> newService().search(criteria(null)))
			.isInstanceOf(TrainSearchService.TrainSearchFailure.class)
			.extracting("code")
			.isEqualTo("TRAIN_SEARCH_UNAVAILABLE");
	}

	@Test
	void mapsCacheReadFailureToUnavailable() {
		cache.failCatalogRead = true;

		assertThatThrownBy(service::catalog)
			.isInstanceOf(TrainSearchService.TrainSearchFailure.class)
			.hasFieldOrPropertyWithValue("code", "TRAIN_SEARCH_UNAVAILABLE")
			.hasCauseInstanceOf(IllegalStateException.class);
	}

	@Test
	void checksTheRequestDeadlineAfterCatalogCacheRead() {
		var clock = new TestClock(NOW);
		service = serviceWith(clock, duration -> clock.advance(duration));
		service.catalog();
		cache.beforeCatalogReturn = () -> clock.advance(Duration.ofSeconds(30));

		assertThatThrownBy(() -> service.stations("서울", null))
			.isInstanceOf(TrainSearchService.TrainSearchFailure.class)
			.extracting("code")
			.isEqualTo("TRAIN_SEARCH_UNAVAILABLE");
		assertThat(provider.catalogCalls).hasValue(1);
	}

	@Test
	void startsTodayTtlWhenTheProviderCallCompletes() {
		var clock = new TestClock(NOW);
		service = serviceWith(clock, duration -> {});
		provider.beforeSearchReturn = () -> clock.advance(Duration.ofSeconds(10));

		service.search(criteria(null));

		assertThat(cache.legs.values()).singleElement().satisfies(leg -> {
			assertThat(leg.observedAt()).isEqualTo(NOW.plus(Duration.ofSeconds(10)));
			assertThat(leg.expiresAt()).isEqualTo(NOW.plus(Duration.ofMinutes(5)).plusSeconds(10));
		});
	}

	@Test
	void mapsProviderQuotaFailureToUnavailableWithoutServingAnExpiredRow() {
		service.search(criteria(null));
		CachedLeg fresh = cache.legs.values().iterator().next();
		cache.legs.put(fresh.key(), new CachedLeg(
			fresh.key(),
			fresh.normalizedQueryJson(),
			fresh.payloadJson(),
			fresh.payloadSha256(),
			fresh.observedAt(),
			NOW.minusSeconds(1)
		));
		provider.failureCode = "TRAIN_SEARCH_UNAVAILABLE";

		assertThatThrownBy(() -> newService().search(criteria(null)))
			.isInstanceOf(TrainSearchService.TrainSearchFailure.class)
			.extracting("code")
			.isEqualTo("TRAIN_SEARCH_UNAVAILABLE");
	}

	@Test
	void l1DecodedCacheHitSkipsSecondLevelCacheReadsAndMultiTypePrefetchesInOneBatch() {
		provider.catalogTrainTypes = allSupportedTrainTypes();
		var criteria = new SearchCriteria(
			"NAT010000", "NAT011668", LocalDate.parse("2026-07-19"), null, null
		);

		var first = service.search(criteria);
		int afterFirstFreshLegs = cache.freshLegsCalls.get();
		int afterFirstCatalog = cache.freshCatalogCalls.get();
		int afterFirstCatalogSha = cache.freshCatalogSha256Calls.get();
		assertThat(afterFirstFreshLegs).isEqualTo(1);
		assertThat(cache.lastFreshLegsBatchSize.get()).isEqualTo(7);

		// Second call hits warm L1 decoded legs (0 freshLegs/freshLeg calls) and lightweight catalog SHA check.
		var second = service.search(criteria);
		assertThat(second.outbound()).isEqualTo(first.outbound());
		assertThat(cache.freshLegsCalls).hasValue(afterFirstFreshLegs);
		assertThat(cache.freshCatalogCalls).hasValue(afterFirstCatalog);
		assertThat(cache.freshCatalogSha256Calls).hasValue(afterFirstCatalogSha + 1);

		// Fresh instance misses L1, hits L2 via single freshLegs batch call (size 7).
		var coldInstance = newService();
		var third = coldInstance.search(criteria);
		assertThat(third.outbound()).isEqualTo(first.outbound());
		assertThat(cache.freshLegsCalls).hasValue(afterFirstFreshLegs + 1);
		assertThat(cache.lastFreshLegsBatchSize.get()).isEqualTo(7);
		assertThat(provider.searchCalls).hasValue(7);
	}

	@Test
	void l1DecodedCacheHonorsExactExpiryBoundary() {
		var clock = new TestClock(NOW);
		service = serviceWith(clock, duration -> {});
		var criteria = criteria(null);
		service.search(criteria);
		assertThat(provider.searchCalls).hasValue(1);
		int freshLegsAfterMiss = cache.freshLegsCalls.get();
		assertThat(freshLegsAfterMiss).isEqualTo(1);

		clock.advance(Duration.ofMinutes(5).minusNanos(1));
		service.search(criteria);
		assertThat(provider.searchCalls).hasValue(1);
		assertThat(cache.freshLegsCalls).hasValue(freshLegsAfterMiss);

		clock.advance(Duration.ofNanos(1));
		service.search(criteria);
		assertThat(provider.searchCalls).hasValue(2);
		assertThat(cache.freshLegsCalls).hasValue(freshLegsAfterMiss + 1);
	}

	@Test
	void catalogReloadsWhenLightweightShaChangesAndRefreshesWhenMissing() {
		service.catalog();
		int afterColdLoad = cache.freshCatalogCalls.get();
		assertThat(afterColdLoad).isGreaterThanOrEqualTo(1);
		CachedCatalog original = cache.catalogs.get("catalog");
		cache.catalogs.put("catalog", new CachedCatalog(
			original.kind(),
			original.payloadJson(),
			original.payloadSha256(),
			original.observedAt(),
			original.expiresAt().plus(Duration.ofHours(1))
		));
		// Same SHA -> uses L1 without calling freshCatalog.
		service.catalog();
		assertThat(cache.freshCatalogCalls).hasValue(afterColdLoad);
		assertThat(cache.freshCatalogSha256Calls).hasValue(1);

		// Different SHA -> reloads full catalog payload once via freshCatalog.
		Catalog updated = new Catalog(
			original.observedAt().plus(Duration.ofMinutes(5)),
			List.of(
				new Station("NAT010000", "서울"),
				new Station("NAT011668", "대전"),
				new Station("NAT014445", "부산")
			),
			List.of(new TrainType("KTX", "KTX", List.of("00")))
		);
		String updatedJson;
		String updatedSha;
		try {
			var mapper = new ObjectMapper().registerModule(new JavaTimeModule());
			updatedJson = mapper.writeValueAsString(updated);
			updatedSha = java.util.HexFormat.of().formatHex(
				java.security.MessageDigest.getInstance("SHA-256")
					.digest(updatedJson.getBytes(java.nio.charset.StandardCharsets.UTF_8))
			);
		} catch (Exception e) {
			throw new RuntimeException(e);
		}
		cache.catalogs.put("catalog", new CachedCatalog(
			original.kind(),
			updatedJson,
			updatedSha,
			updated.observedAt(),
			original.expiresAt().plus(Duration.ofHours(2))
		));
		assertThat(service.catalog().stations()).hasSize(3);
		assertThat(cache.freshCatalogCalls).hasValue(afterColdLoad + 1);

		// Missing catalog -> clears L1 and reloads via provider.
		cache.catalogs.clear();
		service.catalog();
		assertThat(provider.catalogCalls).hasValue(2);
	}

	@Test
	void roundTripRunsOutboundAndInboundInParallel() {
		var bothStarted = new CountDownLatch(2);
		provider.beforeSearchReturn = () -> {
			bothStarted.countDown();
			await(bothStarted, 5);
		};

		var result = service.search(criteria(LocalDate.parse("2026-07-21")));

		assertThat(result.outbound()).hasSize(1);
		assertThat(result.inbound()).hasSize(1);
		assertThat(bothStarted.getCount()).isZero();
	}

	@Test
	void hashesTheCanonicalLegKeyWithoutProviderCodesOrCredentials() {
		service.search(criteria(null));

		assertThat(cache.legs.keySet()).singleElement().satisfies(key -> assertThat(key).matches("^[0-9a-f]{64}$"));
		assertThat(cache.legs.values()).singleElement().satisfies(leg -> {
			assertThat(leg.normalizedQueryJson()).doesNotContain(
				"providerTrainGradeCodes", "departureStationName", "arrivalStationName", "serviceKey"
			);
			assertThat(leg.normalizedQueryJson()).contains("NAT010000", "NAT011668", "KTX");
		});
	}

	private SearchCriteria criteria(LocalDate returnDate) {
		return criteriaFor(LocalDate.parse("2026-07-19"), returnDate);
	}

	private SearchCriteria criteriaFor(LocalDate departureDate, LocalDate returnDate) {
		return new SearchCriteria(
			"NAT010000", "NAT011668", departureDate, returnDate, "KTX"
		);
	}

	private TrainSearchService serviceAt(Instant instant) {
		return serviceWith(Clock.fixed(instant, ZoneOffset.UTC), duration -> {});
	}

	private TrainSearchService serviceWith(Clock clock, TrainSearchService.Sleeper sleeper) {
		return serviceWith(clock, sleeper, Executors::newVirtualThreadPerTaskExecutor);
	}

	private TrainSearchService serviceWith(
		Clock clock,
		TrainSearchService.Sleeper sleeper,
		Supplier<ExecutorService> executorFactory
	) {
		return new TrainSearchService(
			provider,
			cache,
			new ObjectMapper().registerModule(new JavaTimeModule()),
			clock,
			sleeper,
			() -> "owner",
			executorFactory
		);
	}

	private TrainSearchService newService() {
		return new TrainSearchService(
			provider,
			cache,
			new ObjectMapper().registerModule(new JavaTimeModule()),
			Clock.fixed(NOW, ZoneOffset.UTC),
			duration -> {},
			() -> "owner"
		);
	}

	private static void await(CountDownLatch latch, long seconds) {
		try {
			if (!latch.await(seconds, TimeUnit.SECONDS)) {
				throw new AssertionError("timed out waiting for latch");
			}
		} catch (InterruptedException exception) {
			Thread.currentThread().interrupt();
			throw new AssertionError(exception);
		}
	}

	private List<TrainType> allSupportedTrainTypes() {
		return List.of(
			new TrainType("KTX", "KTX", List.of("00")),
			new TrainType("KTX_SANCHEON", "KTX-산천", List.of("01", "02", "10")),
			new TrainType("ITX_MAUM", "ITX-마음", List.of("03")),
			new TrainType("ITX_SAEMAEUL", "ITX-새마을", List.of("04")),
			new TrainType("SAEMAEUL", "새마을호", List.of("05")),
			new TrainType("MUGUNGHWA", "무궁화호", List.of("06")),
			new TrainType("NURIRO", "누리로", List.of("08"))
		);
	}

	private static final class FakeProvider implements TrainSearchProvider {
		private final AtomicInteger catalogCalls = new AtomicInteger();
		private final AtomicInteger searchCalls = new AtomicInteger();
		private final List<LegQuery> queries = new java.util.concurrent.CopyOnWriteArrayList<>();
		private final List<Instant> catalogDeadlines = new java.util.concurrent.CopyOnWriteArrayList<>();
		private final CountDownLatch searchStarted = new CountDownLatch(1);
		private final CountDownLatch allTypeSearchesStarted = new CountDownLatch(7);
		private final CountDownLatch continueSearch = new CountDownLatch(1);
		private final CountDownLatch searchInterrupted = new CountDownLatch(7);
		private final CountDownLatch catalogStarted = new CountDownLatch(1);
		private final CountDownLatch continueCatalog = new CountDownLatch(1);
		private final CountDownLatch blockedSearchStarted = new CountDownLatch(1);
		private final CountDownLatch continueBlockedSearch = new CountDownLatch(1);
		private volatile boolean blockSearch;
		private volatile boolean blockCatalog;
		private volatile boolean awaitInterruption;
		private volatile String blockingTrainType;
		private volatile String failureCode;
		private volatile String failingTrainType;
		private volatile java.util.function.Function<LegQuery, List<Journey>> searchResponses;
		private volatile Runnable beforeCatalogReturn = () -> {};
		private volatile Runnable beforeSearchReturn = () -> {};
		private volatile List<Station> catalogStations = List.of(
			new Station("NAT010000", "서울"),
			new Station("NAT011668", "대전")
		);
		private volatile List<TrainType> catalogTrainTypes = List.of(
			new TrainType("KTX", "KTX", List.of("00", "10")),
			new TrainType("ITX_CHEONGCHUN", "ITX-청춘", List.of("09"))
		);

		@Override
		public Catalog catalog() {
			catalogCalls.incrementAndGet();
			catalogStarted.countDown();
			if (blockCatalog) {
				try {
					continueCatalog.await(5, TimeUnit.SECONDS);
				} catch (InterruptedException exception) {
					Thread.currentThread().interrupt();
				}
			}
			beforeCatalogReturn.run();
			return new Catalog(
				NOW,
				catalogStations,
				catalogTrainTypes
			);
		}

		@Override
		public Catalog catalog(Instant deadline) {
			catalogDeadlines.add(deadline);
			return catalog();
		}

		@Override
		public List<Journey> search(LegQuery query) {
			if (failureCode != null) throw new ProviderFailure(failureCode);
			if (query.trainType().equals(failingTrainType)) throw new ProviderFailure("TRAIN_SEARCH_PROVIDER_ERROR");
			searchCalls.incrementAndGet();
			queries.add(query);
			searchStarted.countDown();
			allTypeSearchesStarted.countDown();
			if (query.trainType().equals(blockingTrainType)) {
				blockedSearchStarted.countDown();
				try {
					continueBlockedSearch.await(5, TimeUnit.SECONDS);
				} catch (InterruptedException exception) {
					Thread.currentThread().interrupt();
				}
			}
			if (blockSearch) {
				try {
					continueSearch.await(5, TimeUnit.SECONDS);
				} catch (InterruptedException exception) {
					Thread.currentThread().interrupt();
					if (awaitInterruption) {
						searchInterrupted.countDown();
						throw new ProviderFailure("TRAIN_SEARCH_UNAVAILABLE");
					}
				}
			}
			beforeSearchReturn.run();
			if (searchResponses != null) return searchResponses.apply(query);
			int offsetMinutes = switch (query.trainType()) {
				case "KTX" -> 0;
				case "KTX_SANCHEON" -> 10;
				case "ITX_MAUM" -> 20;
				case "ITX_SAEMAEUL" -> 30;
				case "SAEMAEUL" -> 40;
				case "MUGUNGHWA" -> 50;
				case "NURIRO" -> 60;
				default -> 70;
			};
			return List.of(new Journey(
				"101", query.trainType(),
				query.departureStationId(), query.departureStationName(),
				OffsetDateTime.parse(query.departureDate() + "T" + clockAt(9, offsetMinutes) + "+09:00"),
				query.arrivalStationId(), query.arrivalStationName(),
				OffsetDateTime.parse(query.departureDate() + "T" + clockAt(10, offsetMinutes) + "+09:00"),
				60, 10_000
			));
		}

		private static String clockAt(int baseHour, int offsetMinutes) {
			int totalMinutes = baseHour * 60 + offsetMinutes;
			return "%02d:%02d:00".formatted(totalMinutes / 60, totalMinutes % 60);
		}
	}

	private static final class FakeCache implements TrainSearchCache {
		private final Map<String, CachedCatalog> catalogs = new ConcurrentHashMap<>();
		private final Map<String, CachedLeg> legs = new ConcurrentHashMap<>();
		private final Map<String, String> leases = new ConcurrentHashMap<>();
		private final Map<String, Duration> leaseTtls = new ConcurrentHashMap<>();
		private final AtomicInteger freshCatalogCalls = new AtomicInteger();
		private final AtomicInteger freshCatalogSha256Calls = new AtomicInteger();
		private final AtomicInteger freshLegsCalls = new AtomicInteger();
		private final AtomicInteger lastFreshLegsBatchSize = new AtomicInteger();
		private final AtomicInteger freshLegCalls = new AtomicInteger();
		private final CountDownLatch secondLegRead = new CountDownLatch(1);
		private final CountDownLatch followerLeaseAttempts = new CountDownLatch(2);
		private final java.util.Set<String> followerLeaseOwners = ConcurrentHashMap.newKeySet();
		private final CountDownLatch sixLegsStored = new CountDownLatch(6);
		private final CountDownLatch allLegLeasesReleased = new CountDownLatch(7);
		private volatile boolean failCatalogRead;
		private volatile boolean denyLeases;
		private volatile Runnable beforeCatalogReturn = () -> {};
		private volatile Runnable beforeLeaseAcquire = () -> {};

		@Override
		public Optional<CachedCatalog> freshCatalog(String kind, Instant now) {
			if (failCatalogRead) throw new IllegalStateException("database unavailable");
			freshCatalogCalls.incrementAndGet();
			beforeCatalogReturn.run();
			return Optional.ofNullable(catalogs.get(kind)).filter(value -> value.expiresAt().isAfter(now));
		}

		@Override
		public Optional<String> freshCatalogSha256(String kind, Instant now) {
			if (failCatalogRead) throw new IllegalStateException("database unavailable");
			freshCatalogSha256Calls.incrementAndGet();
			beforeCatalogReturn.run();
			return Optional.ofNullable(catalogs.get(kind))
				.filter(value -> value.expiresAt().isAfter(now))
				.map(CachedCatalog::payloadSha256);
		}

		@Override
		public Map<String, CachedLeg> freshLegs(java.util.Collection<String> keys, Instant now) {
			freshLegsCalls.incrementAndGet();
			lastFreshLegsBatchSize.set(keys.size());
			return TrainSearchCache.super.freshLegs(keys, now);
		}

		@Override
		public void replaceCatalog(List<CachedCatalog> values) {
			catalogs.clear();
			values.forEach(value -> catalogs.put(value.kind(), value));
		}

		@Override
		public Optional<CachedLeg> freshLeg(String key, Instant now) {
			if (freshLegCalls.incrementAndGet() >= 2) secondLegRead.countDown();
			return Optional.ofNullable(legs.get(key)).filter(value -> value.expiresAt().isAfter(now));
		}

		@Override
		public boolean tryAcquireLease(String key, String owner, Instant now, Duration ttl) {
			leaseTtls.put(key, ttl);
			beforeLeaseAcquire.run();
			if (denyLeases) return false;
			boolean acquired = leases.putIfAbsent(key, owner) == null;
			if (!acquired && followerLeaseOwners.add(owner)) followerLeaseAttempts.countDown();
			return acquired;
		}

		@Override
		public void releaseLease(String key, String owner) {
			if (leases.remove(key, owner) && !"catalog-refresh-v1".equals(key)) {
				allLegLeasesReleased.countDown();
			}
		}

		@Override
		public boolean storeLegAndRelease(String key, String owner, CachedLeg leg) {
			if (!leases.remove(key, owner)) return false;
			legs.put(key, leg);
			sixLegsStored.countDown();
			allLegLeasesReleased.countDown();
			return true;
		}

		@Override
		public int purgeExpiredBefore(Instant cutoff) {
			int before = legs.size();
			legs.values().removeIf(value -> value.expiresAt().isBefore(cutoff));
			return before - legs.size();
		}
	}

	private static final class TrackingExecutor extends AbstractExecutorService {
		private final ExecutorService delegate = Executors.newVirtualThreadPerTaskExecutor();
		private final CountDownLatch completed;

		private TrackingExecutor(CountDownLatch completed) {
			this.completed = completed;
		}

		@Override
		public void execute(Runnable command) {
			delegate.execute(() -> {
				try {
					command.run();
				} finally {
					completed.countDown();
				}
			});
		}

		@Override
		public void shutdown() {
			delegate.shutdown();
		}

		@Override
		public java.util.List<Runnable> shutdownNow() {
			return delegate.shutdownNow();
		}

		@Override
		public boolean isShutdown() {
			return delegate.isShutdown();
		}

		@Override
		public boolean isTerminated() {
			return delegate.isTerminated();
		}

		@Override
		public boolean awaitTermination(long timeout, TimeUnit unit) throws InterruptedException {
			return delegate.awaitTermination(timeout, unit);
		}
	}

	private static final class TestClock extends Clock {
		private Instant instant;

		private TestClock(Instant instant) {
			this.instant = instant;
		}

		synchronized void advance(Duration duration) {
			instant = instant.plus(duration);
		}

		@Override
		public ZoneId getZone() {
			return ZoneOffset.UTC;
		}

		@Override
		public synchronized Clock withZone(ZoneId zone) {
			return Clock.fixed(instant, zone);
		}

		@Override
		public synchronized Instant instant() {
			return instant;
		}
	}
}
