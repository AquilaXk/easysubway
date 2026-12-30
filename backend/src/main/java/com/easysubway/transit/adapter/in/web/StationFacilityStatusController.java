package com.easysubway.transit.adapter.in.web;

import com.easysubway.common.web.ApiResponse;
import com.easysubway.transit.application.port.in.TransitMasterQueryUseCase;
import com.easysubway.transit.domain.AccessibilityFacilityStatus;
import com.easysubway.transit.domain.StationFacilityStatus;
import com.easysubway.transit.domain.StationFacilityStatusOrigin;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

@RestController
class StationFacilityStatusController {

	private final TransitMasterQueryUseCase transitMasterQueryUseCase;

	StationFacilityStatusController(TransitMasterQueryUseCase transitMasterQueryUseCase) {
		this.transitMasterQueryUseCase = transitMasterQueryUseCase;
	}

	@GetMapping("/api/v1/stations/{stationId}/facility-statuses")
	ResponseEntity<ApiResponse<StationFacilityStatusResponse>> stationFacilityStatuses(
		@PathVariable String stationId
	) {
		List<StationFacilityStatus> statuses = transitMasterQueryUseCase
			.listStationFacilityStatuses(stationId);
		StationFacilityStatusResponse response = new StationFacilityStatusResponse(
			stationId,
			statuses.stream().map(FacilityStatusResponse::from).toList()
		);
		return ResponseEntity.ok()
			.cacheControl(CacheControl.noStore())
			.body(ApiResponse.ok(response));
	}

	record StationFacilityStatusResponse(
		String stationId,
		List<FacilityStatusResponse> facilities
	) {
	}

	record FacilityStatusResponse(
		String facilityId,
		AccessibilityFacilityStatus status,
		StationFacilityStatusOrigin statusOrigin
	) {
		static FacilityStatusResponse from(StationFacilityStatus facilityStatus) {
			return new FacilityStatusResponse(
				facilityStatus.facilityId(),
				facilityStatus.status(),
				facilityStatus.statusOrigin()
			);
		}
	}
}
