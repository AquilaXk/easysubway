package com.easysubway.transit.application.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.easysubway.notification.application.port.in.FacilityStatusAlertUseCase;
import com.easysubway.notification.application.port.in.FacilityStatusChangedAlertCommand;
import com.easysubway.transit.application.port.out.FacilityOperationalStatusStore;
import com.easysubway.transit.application.port.out.FacilityOperationalStatusStore.FeedApplyResult;
import com.easysubway.transit.application.port.out.FacilityOperationalStatusStore.FeedObservation;
import com.easysubway.transit.application.port.out.LoadBundleElevatorFacilitiesPort.BundleElevatorFacility;
import com.easysubway.transit.domain.AccessibilityFacilityStatus;
import com.easysubway.transit.domain.FacilityOperationalState;
import com.easysubway.transit.domain.FacilityOperationalStatus;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("관리자 확인 시설 운영 상태 기록")
class FacilityOperationalStatusAdminServiceTest {

	private static final Instant NOW = Instant.parse("2026-09-30T01:00:30.123456789Z");

	private static final String EXIT_1 = "smrt-elev:0201:2:1번 출입구";
	private static final String NOT_IN_BUNDLE = "smrt-elev:0201:2:7번 출입구";

	private final RecordingStore store = new RecordingStore();
	private Optional<List<BundleElevatorFacility>> catalog =
		Optional.of(List.of(new BundleElevatorFacility(EXIT_1, "가역 엘리베이터 1번 출입구")));
	private final FacilityOperationalStatusAdminService service =
		new FacilityOperationalStatusAdminService(store, () -> catalog, Clock.fixed(NOW, ZoneOffset.UTC));

	@Test
	@DisplayName("정규 smrt-elev 시설 id의 관리자 확인을 현재 시각(마이크로초)으로 기록한다")
	void recordsAdminVerifiedStatusAtCurrentInstant() {
		store.result = new FacilityOperationalStatusStore.AdminVerifiedResult(true, Optional.empty(), Optional.empty());

		assertThat(service.recordAdminVerified("smrt-elev:0201:2:1번 출입구", FacilityOperationalState.OUT_OF_SERVICE))
			.isEqualTo(new FacilityOperationalStatusStore.AdminVerifiedResult(true, Optional.empty(), Optional.empty()));

		assertThat(store.records).containsExactly(new AdminRecord(
			"smrt-elev:0201:2:1번 출입구", FacilityOperationalState.OUT_OF_SERVICE, NOW.truncatedTo(ChronoUnit.MICROS)
		));
	}

	@Test
	@DisplayName("더 새 관측이 이미 있으면 기록되지 않았음을 돌려준다")
	void reportsWhenNewerObservationAlreadyExists() {
		store.result = new FacilityOperationalStatusStore.AdminVerifiedResult(false, Optional.empty(), Optional.empty());

		assertThat(service.recordAdminVerified("smrt-elev:0201:2:1번 출입구", FacilityOperationalState.OPERATING))
			.isEqualTo(new FacilityOperationalStatusStore.AdminVerifiedResult(false, Optional.empty(), Optional.empty()));
	}

	@Test
	@DisplayName("관리자가 고를 수 있는 시설은 활성 번들 smrt-elev 목록이다")
	void selectableFacilitiesComeFromTheActiveBundle() {
		assertThat(service.selectableFacilities())
			.containsExactly(new BundleElevatorFacility(EXIT_1, "가역 엘리베이터 1번 출입구"));
	}

	@Test
	@DisplayName("정규 id라도 활성 번들 목록에 없는 시설은 기록하지 않는다")
	void rejectsCanonicalIdentifierMissingFromTheBundleList() {
		assertThatThrownBy(() -> service.recordAdminVerified(NOT_IN_BUNDLE, FacilityOperationalState.OUT_OF_SERVICE))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("active route bundle");
		assertThat(store.records).isEmpty();
	}

	@Test
	@DisplayName("활성 번들 목록을 읽을 수 없으면 목록 조회와 기록 모두 명시적으로 실패한다")
	void failsExplicitlyWhenTheBundleListIsUnavailable() {
		catalog = Optional.empty();

		assertThatThrownBy(service::selectableFacilities)
			.isInstanceOf(FacilityOperationalStatusAdminService.CatalogUnavailableException.class);
		assertThatThrownBy(() -> service.recordAdminVerified(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE))
			.isInstanceOf(FacilityOperationalStatusAdminService.CatalogUnavailableException.class);
		assertThat(store.records).isEmpty();
	}

	@Test
	@DisplayName("정규 id가 아니거나 상태가 없으면 기록하지 않는다")
	void rejectsNonCanonicalIdentifierOrMissingState() {
		assertThatThrownBy(() -> service.recordAdminVerified("smrt-elev:0201:2:대합실", FacilityOperationalState.OPERATING))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> service.recordAdminVerified("facility-1", FacilityOperationalState.OPERATING))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> service.recordAdminVerified("smrt-elev:0201:2:1번 출입구", null))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> service.recordAdminVerified(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, Duration.ZERO))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("ttl");
		assertThatThrownBy(() -> service.recordAdminVerified(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, Duration.ofSeconds(-1)))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("ttl");
		assertThat(store.records).isEmpty();
	}

	@Test
	@DisplayName("선택적 TTL을 지정하면 만료 시각(verifiedAt + ttl)을 계산해 저장소에 전달한다")
	void recordsAdminVerifiedWithOptionalTtl() {
		var expiringRecords = new ArrayList<Instant>();
		FacilityOperationalStatusStore ttlStore = new FacilityOperationalStatusStore() {
			@Override
			public List<FacilityOperationalStatus> loadStatuses() {
				return List.of();
			}

			@Override
			public Optional<Instant> lastSuccessfulCollectionAt(String feed) {
				return Optional.empty();
			}

			@Override
			public FeedApplyResult applyFeedCollection(String feed, List<FeedObservation> observations, Instant observedAt) {
				throw new UnsupportedOperationException();
			}

			@Override
			public AdminVerifiedResult recordAdminVerified(String facilityId, FacilityOperationalState state, Instant verifiedAt) {
				throw new AssertionError("expected 4-arg overload");
			}

			@Override
			public AdminVerifiedResult recordAdminVerified(
				String facilityId,
				FacilityOperationalState state,
				Instant verifiedAt,
				Instant expiresAt
			) {
				expiringRecords.add(expiresAt);
				return new AdminVerifiedResult(true, Optional.empty(), Optional.empty());
			}
		};
		var ttlService = new FacilityOperationalStatusAdminService(ttlStore, () -> catalog, Clock.fixed(NOW, ZoneOffset.UTC));

		assertThat(ttlService.recordAdminVerified(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, Duration.ofHours(2)).recorded())
			.isTrue();
		assertThat(expiringRecords).containsExactly(NOW.truncatedTo(ChronoUnit.MICROS).plus(Duration.ofHours(2)));
	}

	@Test
	@DisplayName("기존 상태가 없을 때 고장을 기록하면 고장 시설 알림을 보낸다")
	void alertsWhenFirstRecordedStateIsOutOfService() {
		var alerts = new ArrayList<FacilityStatusChangedAlertCommand>();
		store.result = new FacilityOperationalStatusStore.AdminVerifiedResult(true, Optional.empty(), Optional.empty());
		var alertingService = new FacilityOperationalStatusAdminService(
			store, () -> catalog, alerts::add, Clock.fixed(NOW, ZoneOffset.UTC)
		);

		alertingService.recordAdminVerified(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE);

		assertThat(alerts).containsExactly(
			new FacilityStatusChangedAlertCommand(EXIT_1, AccessibilityFacilityStatus.BROKEN)
		);
	}

	@Test
	@DisplayName("기존 상태가 없을 때 정상을 기록하면 알리지 않는다")
	void doesNotAlertWhenFirstRecordedStateIsOperating() {
		var alerts = new ArrayList<FacilityStatusChangedAlertCommand>();
		store.result = new FacilityOperationalStatusStore.AdminVerifiedResult(true, Optional.empty(), Optional.empty());
		var alertingService = new FacilityOperationalStatusAdminService(
			store, () -> catalog, alerts::add, Clock.fixed(NOW, ZoneOffset.UTC)
		);

		alertingService.recordAdminVerified(EXIT_1, FacilityOperationalState.OPERATING);

		assertThat(alerts).isEmpty();
	}

	@Test
	@DisplayName("관리자 확인으로 상태가 바뀌면 새 상태로 알린다")
	void alertsWhenAdminVerifiedStatusChanges() {
		var alerts = new ArrayList<FacilityStatusChangedAlertCommand>();
		store.result = new FacilityOperationalStatusStore.AdminVerifiedResult(
			true, Optional.of(FacilityOperationalState.OPERATING), Optional.empty()
		);
		var alertingService = new FacilityOperationalStatusAdminService(
			store, () -> catalog, alerts::add, Clock.fixed(NOW, ZoneOffset.UTC)
		);

		alertingService.recordAdminVerified(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE);

		assertThat(alerts).containsExactly(
			new FacilityStatusChangedAlertCommand(EXIT_1, AccessibilityFacilityStatus.BROKEN)
		);
	}

	@Test
	@DisplayName("모든 운영 상태 전이에서 새 상태에 대응하는 알림 상태로 알린다")
	void alertsWithMappedStatusForEveryStateTransition() {
		Map<FacilityOperationalState, AccessibilityFacilityStatus> expectedAlerts = Map.of(
			FacilityOperationalState.OPERATING, AccessibilityFacilityStatus.NORMAL,
			FacilityOperationalState.OUT_OF_SERVICE, AccessibilityFacilityStatus.BROKEN
		);
		assertThat(expectedAlerts.keySet())
			.containsExactlyInAnyOrder(FacilityOperationalState.values());

		for (FacilityOperationalState previous : FacilityOperationalState.values()) {
			for (FacilityOperationalState next : FacilityOperationalState.values()) {
				if (previous == next) {
					continue;
				}
				var alerts = new ArrayList<FacilityStatusChangedAlertCommand>();
				store.result = new FacilityOperationalStatusStore.AdminVerifiedResult(
					true, Optional.of(previous), Optional.empty()
				);
				var alertingService = new FacilityOperationalStatusAdminService(
					store, () -> catalog, alerts::add, Clock.fixed(NOW, ZoneOffset.UTC)
				);

				alertingService.recordAdminVerified(EXIT_1, next);

				assertThat(alerts).containsExactly(
					new FacilityStatusChangedAlertCommand(EXIT_1, expectedAlerts.get(next))
				);
			}
		}
	}

	@Test
	@DisplayName("상태가 그대로이거나 기록되지 않았으면 알리지 않는다")
	void doesNotAlertWhenStatusUnchangedOrNotRecorded() {
		var alerts = new ArrayList<FacilityStatusChangedAlertCommand>();
		var alertingService = new FacilityOperationalStatusAdminService(
			store, () -> catalog, alerts::add, Clock.fixed(NOW, ZoneOffset.UTC)
		);
		store.result = new FacilityOperationalStatusStore.AdminVerifiedResult(
			true, Optional.of(FacilityOperationalState.OUT_OF_SERVICE), Optional.empty()
		);
		alertingService.recordAdminVerified(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE);
		store.result = new FacilityOperationalStatusStore.AdminVerifiedResult(
			false, Optional.of(FacilityOperationalState.OPERATING), Optional.empty()
		);
		alertingService.recordAdminVerified(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE);

		assertThat(alerts).isEmpty();
	}

	@Test
	@DisplayName("알림 발송이 실패해도 관리자 확인 기록은 유지한다")
	void keepsRecordWhenAlertDispatchFails() {
		store.result = new FacilityOperationalStatusStore.AdminVerifiedResult(true, Optional.empty(), Optional.empty());
		FacilityStatusAlertUseCase failingAlerts = command -> {
			throw new IllegalStateException("alert unavailable");
		};
		var alertingService = new FacilityOperationalStatusAdminService(
			store, () -> catalog, failingAlerts, Clock.fixed(NOW, ZoneOffset.UTC)
		);

		var result = alertingService.recordAdminVerified(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE);

		assertThat(result.recorded()).isTrue();
		assertThat(store.records).hasSize(1);
	}

	private record AdminRecord(String facilityId, FacilityOperationalState state, Instant verifiedAt) {
	}

	private static final class RecordingStore implements FacilityOperationalStatusStore {

		private final List<AdminRecord> records = new ArrayList<>();
		private AdminVerifiedResult result = new AdminVerifiedResult(true, Optional.empty(), Optional.empty());

		@Override
		public List<FacilityOperationalStatus> loadStatuses() {
			return List.of();
		}

		@Override
		public Optional<Instant> lastSuccessfulCollectionAt(String feed) {
			return Optional.empty();
		}

		@Override
		public FeedApplyResult applyFeedCollection(String feed, List<FeedObservation> observations, Instant observedAt) {
			throw new UnsupportedOperationException();
		}

		@Override
		public AdminVerifiedResult recordAdminVerified(String facilityId, FacilityOperationalState state, Instant verifiedAt) {
			records.add(new AdminRecord(facilityId, state, verifiedAt));
			return result;
		}
	}
}
