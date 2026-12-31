package com.easysubway.transit.application.service;

import com.easysubway.notification.application.port.in.FacilityStatusAlertUseCase;
import com.easysubway.notification.application.port.in.FacilityStatusChangedAlertCommand;
import com.easysubway.transit.application.port.out.FacilityOperationalStatusStore;
import com.easysubway.transit.application.port.out.LoadBundleElevatorFacilitiesPort;
import com.easysubway.transit.application.port.out.LoadBundleElevatorFacilitiesPort.BundleElevatorFacility;
import com.easysubway.transit.domain.AccessibilityFacilityStatus;
import com.easysubway.transit.domain.FacilityOperationalState;
import com.easysubway.transit.domain.SmrtElevatorFacilityIds;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * 관리자가 확인한 시설 운영 상태를 기록하는 경로(#419). 미검증 시민 제보는 여기로 쓰지 않고, 관리자 화면(제보 확인 대기열의
 * 엘리베이터 가동 상태 확인 기록)에서 관리자가 확인한 결과만 {@code ADMIN_VERIFIED}로 남긴다. 대상 시설은 활성 경로 번들의
 * {@code smrt-elev} 목록에서 고른 정규 id만 받는다.
 *
 * <p>우선순위({@link com.easysubway.transit.domain.FacilityOperationalStatusPriority}): 관리자 확인은 원천이 확인 당시와 같은
 * 코드를 되풀이하는 동안 유지되고, 확인 뒤 원천 값이 바뀐 것이 관측되면 원천 값으로 바뀐다. 확인 시각보다 새 관측이 이미 있으면
 * 기록하지 않는다. 기록으로 상태가 바뀌면 제보 승인과 같은 시설 알림을 보낸다.
 */
@Service
public class FacilityOperationalStatusAdminService {

	private static final Logger log = LoggerFactory.getLogger(FacilityOperationalStatusAdminService.class);

	private final FacilityOperationalStatusStore store;
	private final LoadBundleElevatorFacilitiesPort bundleFacilities;
	private final FacilityStatusAlertUseCase alertUseCase;
	private final Clock clock;

	@Autowired
	public FacilityOperationalStatusAdminService(
		FacilityOperationalStatusStore store,
		LoadBundleElevatorFacilitiesPort bundleFacilities,
		FacilityStatusAlertUseCase alertUseCase
	) {
		this(store, bundleFacilities, alertUseCase, Clock.systemUTC());
	}

	public FacilityOperationalStatusAdminService(
		FacilityOperationalStatusStore store,
		LoadBundleElevatorFacilitiesPort bundleFacilities
	) {
		this(store, bundleFacilities, null, Clock.systemUTC());
	}

	FacilityOperationalStatusAdminService(
		FacilityOperationalStatusStore store,
		LoadBundleElevatorFacilitiesPort bundleFacilities,
		Clock clock
	) {
		this(store, bundleFacilities, null, clock);
	}

	FacilityOperationalStatusAdminService(
		FacilityOperationalStatusStore store,
		LoadBundleElevatorFacilitiesPort bundleFacilities,
		FacilityStatusAlertUseCase alertUseCase,
		Clock clock
	) {
		this.store = store;
		this.bundleFacilities = bundleFacilities;
		this.alertUseCase = alertUseCase;
		this.clock = clock;
	}

	/**
	 * @throws CatalogUnavailableException 활성 번들 목록을 읽을 수 없을 때
	 */
	public List<BundleElevatorFacility> selectableFacilities() {
		return bundleFacilities.loadActiveBundleElevatorFacilities().orElseThrow(CatalogUnavailableException::new);
	}

	/**
	 * @return 관리자 확인 기록 결과
	 * @throws IllegalArgumentException 정규 smrt-elev id가 아니거나, 활성 번들 목록에 없거나, 상태가 없을 때
	 * @throws CatalogUnavailableException 활성 번들 목록을 읽을 수 없을 때
	 */
	public FacilityOperationalStatusStore.AdminVerifiedResult recordAdminVerified(String facilityId, FacilityOperationalState state) {
		return recordAdminVerified(facilityId, state, null);
	}

	/**
	 * 선택적 만료 TTL을 붙여 관리자 확인 상태를 기록한다. {@code ttl}이 {@code null}이면 만료 없음(기존 동작)이다.
	 *
	 * @throws IllegalArgumentException 정규 smrt-elev id가 아니거나, 상태가 없거나, ttl이 0 이하이거나, 활성 번들 목록에 없을 때
	 * @throws CatalogUnavailableException 활성 번들 목록을 읽을 수 없을 때
	 */
	public FacilityOperationalStatusStore.AdminVerifiedResult recordAdminVerified(
		String facilityId,
		FacilityOperationalState state,
		Duration ttl
	) {
		if (!SmrtElevatorFacilityIds.isCanonical(facilityId)) {
			throw new IllegalArgumentException("facilityId must be a canonical smrt-elev identifier");
		}
		if (state == null) {
			throw new IllegalArgumentException("state is required");
		}
		if (ttl != null && (ttl.isZero() || ttl.isNegative())) {
			throw new IllegalArgumentException("ttl must be positive");
		}
		boolean listed = selectableFacilities().stream().anyMatch(facility -> facility.facilityId().equals(facilityId));
		if (!listed) {
			throw new IllegalArgumentException("facilityId is not in the active route bundle smrt-elev facility list");
		}
		Instant verifiedAt = clock.instant().truncatedTo(ChronoUnit.MICROS);
		Instant expiresAt = ttl == null ? null : verifiedAt.plus(ttl).truncatedTo(ChronoUnit.MICROS);
		FacilityOperationalStatusStore.AdminVerifiedResult result =
			store.recordAdminVerified(facilityId, state, verifiedAt, expiresAt);
		notifyStatusChanged(facilityId, state, result);
		return result;
	}

	// 제보 승인(FacilityReportService)과 같은 기준: 실제로 기록되고 상태가 바뀌었을 때만 즐겨찾기 사용자에게 알린다.
	// 기존 상태가 없을 때는 고장 기록만 알린다.
	private void notifyStatusChanged(
		String facilityId,
		FacilityOperationalState state,
		FacilityOperationalStatusStore.AdminVerifiedResult result
	) {
		if (alertUseCase == null || !result.recorded()) {
			return;
		}
		boolean changed = result.previousState()
			.map(previous -> previous != state)
			.orElse(state == FacilityOperationalState.OUT_OF_SERVICE);
		if (!changed) {
			return;
		}
		try {
			alertUseCase.alertFacilityStatusChanged(
				new FacilityStatusChangedAlertCommand(facilityId, alertStatus(state)));
		} catch (RuntimeException exception) {
			// 알림 실패가 이미 기록한 관리자 확인을 되돌리지 않게 수집기와 같은 방식으로 로그만 남긴다.
			log.warn(
				"Failed to dispatch facility status alert after admin verification: facilityId={}, cause={}",
				facilityId,
				exception.getClass().getSimpleName()
			);
		}
	}

	private static AccessibilityFacilityStatus alertStatus(FacilityOperationalState state) {
		return switch (state) {
			case OPERATING -> AccessibilityFacilityStatus.NORMAL;
			case OUT_OF_SERVICE -> AccessibilityFacilityStatus.BROKEN;
		};
	}

	/** 활성 경로 번들의 smrt-elev 시설 목록을 읽을 수 없다. 대신 쓸 목록은 없다. */
	public static final class CatalogUnavailableException extends IllegalStateException {

		private static final long serialVersionUID = 1L;

		CatalogUnavailableException() {
			super("active route bundle smrt-elev facility list is unavailable");
		}
	}
}
