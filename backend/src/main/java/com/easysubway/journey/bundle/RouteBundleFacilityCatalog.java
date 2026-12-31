package com.easysubway.journey.bundle;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;

/**
 * 컴파일된 경로 번들이 accessibility 구성요소의 {@code facilities} 표에서 읽어 둔 서울교통공사 엘리베이터
 * ({@code smrt-elev:}) 시설 목록(#419)과 시설 id별 전환 간선 id 색인을 제공한다.
 */
public interface RouteBundleFacilityCatalog {

	String SMRT_ELEVATOR_PREFIX = "smrt-elev:";

	/** 시설 id 바이트 순으로 정렬된 {@code smrt-elev:} 시설. */
	List<Facility> smrtElevatorFacilities();

	/** 지정한 시설 id 하나가 고장일 때 차단되는 컴파일된 전환 간선 id 목록(없으면 빈 집합). */
	default Set<String> transitionEdgeIdsForFacility(String facilityId) {
		return Set.of();
	}

	/**
	 * 고장 시설 집합 전체를 기준으로 차단되는 컴파일된 전환 간선 id 목록. 기본 구현은 시설별 목록을 합치고,
	 * {@code transition_facility_requirement}를 가진 번들은 묶음·경로·방향 판정까지 반영해 덮어쓴다.
	 */
	default Set<String> transitionEdgeIdsForOutOfServiceFacilities(Set<String> facilityIds) {
		if (facilityIds == null || facilityIds.isEmpty()) {
			return Set.of();
		}
		var edgeIds = new LinkedHashSet<String>();
		for (String facilityId : facilityIds) {
			if (facilityId == null || facilityId.isBlank()) {
				continue;
			}
			edgeIds.addAll(transitionEdgeIdsForFacility(facilityId));
		}
		return edgeIds.isEmpty() ? Set.of() : Set.copyOf(edgeIds);
	}

	/** 번들에 포함된 정본 역 id 집합(id 바이트 순, 없으면 빈 집합). */
	default Set<String> canonicalStationIds() {
		return Set.of();
	}

	/** 번들 accessibility 구성요소 {@code facilities} 표의 전체 시설 목록(id 바이트 순). */
	default List<BundleFacility> bundleFacilities() {
		return List.of();
	}

	/** 지정한 정본 역의 번들 엘리베이터 시설 id 목록(O(1) 조회, 없으면 빈 목록). */
	default List<String> elevatorFacilityIdsForStation(String stationId) {
		return List.of();
	}

	/** 번들 accessibility 구성요소 {@code station_exits} 표의 출입구 목록(id 바이트 순). */
	default List<BundleStationExit> bundleStationExits() {
		return List.of();
	}

	record Facility(String id, String name) {

		public Facility {
			Objects.requireNonNull(id, "id");
			Objects.requireNonNull(name, "name");
		}
	}

	record BundleFacility(
		String id,
		String stationId,
		String exitId,
		String type,
		String name,
		String floorFrom,
		String floorTo,
		String description,
		String status,
		String operationalStatus,
		String provenanceKind,
		long verifiedAtEpochSeconds,
		int confidence
	) {

		public BundleFacility {
			Objects.requireNonNull(id, "id");
			Objects.requireNonNull(stationId, "stationId");
			exitId = exitId == null || exitId.isBlank() ? null : exitId;
			Objects.requireNonNull(type, "type");
			Objects.requireNonNull(name, "name");
			floorFrom = floorFrom == null ? "" : floorFrom;
			floorTo = floorTo == null ? "" : floorTo;
			description = description == null ? "" : description;
			status = status == null || status.isBlank() ? "UNKNOWN" : status;
			operationalStatus = operationalStatus == null || operationalStatus.isBlank() ? "UNKNOWN" : operationalStatus;
			provenanceKind = provenanceKind == null || provenanceKind.isBlank() ? "UNKNOWN" : provenanceKind;
		}
	}

	record BundleStationExit(
		String id,
		String stationId,
		String exitNumber,
		String description,
		Double latitude,
		Double longitude,
		boolean hasElevatorConnection,
		String dataSourceType
	) {

		public BundleStationExit {
			Objects.requireNonNull(id, "id");
			Objects.requireNonNull(stationId, "stationId");
			Objects.requireNonNull(exitNumber, "exitNumber");
			description = description == null ? "" : description;
			dataSourceType = dataSourceType == null || dataSourceType.isBlank() ? "OFFICIAL_FILE" : dataSourceType;
		}
	}
}
