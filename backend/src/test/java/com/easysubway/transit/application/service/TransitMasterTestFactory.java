package com.easysubway.transit.application.service;

import com.easysubway.notification.application.port.in.FacilityStatusAlertUseCase;
import com.easysubway.transit.application.port.out.FacilityOperationalStatusStore;
import com.easysubway.transit.application.port.out.LoadTransitMasterPort;
import com.easysubway.transit.application.port.out.SaveAccessibilityFacilityStatusPort;
import com.easysubway.transit.application.port.out.SaveRouteEdgePort;
import com.easysubway.transit.application.port.out.SaveRouteNodePort;
import com.easysubway.transit.application.port.out.SaveSimplifiedStationLayoutStatusPort;
import com.easysubway.transit.application.port.out.SaveStationLayoutSourcePort;
import java.time.Clock;

public final class TransitMasterTestFactory {

	private TransitMasterTestFactory() {
	}

	public static TransitMasterService create(
		LoadTransitMasterPort loadPort,
		SaveAccessibilityFacilityStatusPort saveFacilityStatusPort
	) {
		return create(loadPort, saveFacilityStatusPort, command -> { }, Clock.systemUTC());
	}

	public static TransitMasterService create(
		LoadTransitMasterPort loadPort,
		SaveAccessibilityFacilityStatusPort saveFacilityStatusPort,
		Clock clock
	) {
		return create(loadPort, saveFacilityStatusPort, command -> { }, clock);
	}

	public static TransitMasterService create(
		LoadTransitMasterPort loadPort,
		SaveAccessibilityFacilityStatusPort saveFacilityStatusPort,
		FacilityStatusAlertUseCase alertUseCase,
		Clock clock
	) {
		return create(loadPort, saveFacilityStatusPort, alertUseCase, null, clock);
	}

	public static TransitMasterService create(
		LoadTransitMasterPort loadPort,
		SaveAccessibilityFacilityStatusPort saveFacilityStatusPort,
		FacilityOperationalStatusStore facilityOperationalStatusStore,
		Clock clock
	) {
		return create(loadPort, saveFacilityStatusPort, command -> { }, facilityOperationalStatusStore, clock);
	}

	public static TransitMasterService create(
		LoadTransitMasterPort loadPort,
		SaveAccessibilityFacilityStatusPort saveFacilityStatusPort,
		FacilityStatusAlertUseCase alertUseCase,
		FacilityOperationalStatusStore facilityOperationalStatusStore,
		Clock clock
	) {
		return new TransitMasterService(
			loadPort,
			saveFacilityStatusPort,
			loadPort instanceof SaveStationLayoutSourcePort port ? port : source -> { },
			loadPort instanceof SaveSimplifiedStationLayoutStatusPort port ? port : (layoutId, status, reviewedBy, updatedAt) -> { },
			loadPort instanceof SaveRouteNodePort port ? port : routeNode -> { },
			loadPort instanceof SaveRouteEdgePort port ? port : routeEdge -> { },
			alertUseCase,
			facilityOperationalStatusStore,
			clock
		);
	}
}
