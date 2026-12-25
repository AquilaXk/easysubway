package com.easysubway.transit.domain;

import java.time.Instant;
import java.util.Objects;

/**
 * {@code facility_operational_status} 한 행(#419). {@code sourceCode}는 서울교통공사 원천이 마지막으로 보고한
 * {@code oprtngSitu} 코드이며, 원천 관측 전에 관리자 확인만 있던 시설은 비어 있다.
 */
public record FacilityOperationalStatus(
	String facilityId,
	FacilityOperationalState status,
	FacilityStatusSource source,
	String sourceCode,
	Instant observedAt,
	Instant updatedAt,
	Instant expiresAt
) {

	public FacilityOperationalStatus(
		String facilityId,
		FacilityOperationalState status,
		FacilityStatusSource source,
		String sourceCode,
		Instant observedAt,
		Instant updatedAt
	) {
		this(facilityId, status, source, sourceCode, observedAt, updatedAt, null);
	}

	public FacilityOperationalStatus {
		Objects.requireNonNull(facilityId, "facilityId");
		Objects.requireNonNull(status, "status");
		Objects.requireNonNull(source, "source");
		Objects.requireNonNull(observedAt, "observedAt");
		Objects.requireNonNull(updatedAt, "updatedAt");
	}

	/** 선택적 만료 시각({@code expiresAt})이 설정되어 있고 {@code now}가 만료 시각 이상이면 참이다. */
	public boolean isExpiredAt(Instant now) {
		Objects.requireNonNull(now, "now");
		return expiresAt != null && !now.isBefore(expiresAt);
	}
}
