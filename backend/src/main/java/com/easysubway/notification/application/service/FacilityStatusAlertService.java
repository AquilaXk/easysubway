package com.easysubway.notification.application.service;

import com.easysubway.favorite.application.port.out.LoadFavoriteFacilityAlertTargetPort;
import com.easysubway.favorite.application.port.out.LoadFavoriteRouteAlertTargetPort;
import com.easysubway.favorite.application.port.out.LoadFavoriteStationAlertTargetPort;
import com.easysubway.notification.application.port.in.DispatchPushNotificationCommand;
import com.easysubway.notification.application.port.in.FacilityStatusAlertUseCase;
import com.easysubway.notification.application.port.in.FacilityStatusChangedAlertCommand;
import com.easysubway.notification.application.port.in.PushNotificationDispatchUseCase;
import com.easysubway.notification.domain.PushNotificationType;
import com.easysubway.transit.application.port.out.LoadTransitMasterPort;
import com.easysubway.transit.domain.AccessibilityFacility;
import com.easysubway.transit.domain.AccessibilityFacilityNotFoundException;
import com.easysubway.transit.domain.AccessibilityFacilityStatus;
import com.easysubway.transit.domain.Station;
import com.easysubway.transit.domain.StationNotFoundException;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

@Service
public class FacilityStatusAlertService implements FacilityStatusAlertUseCase {

	// 휴리스틱 상수: 시설 상태 플랩핑 시 동일 (facilityId, targetStatus) 중복 발송 억제 쿨다운 버킷.
	static final Duration FLAPPING_COOLDOWN_BUCKET = Duration.ofMinutes(30);

	private final LoadTransitMasterPort loadTransitMasterPort;
	private final LoadFavoriteFacilityAlertTargetPort loadFavoriteFacilityAlertTargetPort;
	private final LoadFavoriteStationAlertTargetPort loadFavoriteStationAlertTargetPort;
	private final LoadFavoriteRouteAlertTargetPort loadFavoriteRouteAlertTargetPort;
	private final PushNotificationDispatchUseCase pushNotificationDispatchUseCase;
	private final Clock clock;

	@Autowired
	public FacilityStatusAlertService(
		LoadTransitMasterPort loadTransitMasterPort,
		LoadFavoriteFacilityAlertTargetPort loadFavoriteFacilityAlertTargetPort,
		LoadFavoriteStationAlertTargetPort loadFavoriteStationAlertTargetPort,
		LoadFavoriteRouteAlertTargetPort loadFavoriteRouteAlertTargetPort,
		PushNotificationDispatchUseCase pushNotificationDispatchUseCase
	) {
		this(
			loadTransitMasterPort,
			loadFavoriteFacilityAlertTargetPort,
			loadFavoriteStationAlertTargetPort,
			loadFavoriteRouteAlertTargetPort,
			pushNotificationDispatchUseCase,
			Clock.systemUTC()
		);
	}

	public FacilityStatusAlertService(
		LoadTransitMasterPort loadTransitMasterPort,
		LoadFavoriteFacilityAlertTargetPort loadFavoriteFacilityAlertTargetPort,
		LoadFavoriteStationAlertTargetPort loadFavoriteStationAlertTargetPort,
		LoadFavoriteRouteAlertTargetPort loadFavoriteRouteAlertTargetPort,
		PushNotificationDispatchUseCase pushNotificationDispatchUseCase,
		Clock clock
	) {
		this.loadTransitMasterPort = loadTransitMasterPort;
		this.loadFavoriteFacilityAlertTargetPort = loadFavoriteFacilityAlertTargetPort;
		this.loadFavoriteStationAlertTargetPort = loadFavoriteStationAlertTargetPort;
		this.loadFavoriteRouteAlertTargetPort = loadFavoriteRouteAlertTargetPort;
		this.pushNotificationDispatchUseCase = pushNotificationDispatchUseCase;
		this.clock = Objects.requireNonNull(clock, "clock");
	}

	@Override
	public void alertFacilityStatusChanged(FacilityStatusChangedAlertCommand command) {
		AccessibilityFacility facility = loadFacility(command.facilityId());
		Station station = loadStation(facility.stationId());
		long cooldownBucket = Math.floorDiv(
			clock.instant().getEpochSecond(),
			FLAPPING_COOLDOWN_BUCKET.toSeconds()
		);

		// 시설과 역 즐겨찾기는 같은 알림 유형이므로 사용자별 중복 발송을 먼저 제거한다.
		var stationFacilityUsers = new LinkedHashSet<String>();
		stationFacilityUsers.addAll(loadFavoriteFacilityAlertTargetPort.loadUserIdsByFavoriteFacilityId(facility.id()));
		stationFacilityUsers.addAll(loadFavoriteStationAlertTargetPort.loadUserIdsByFavoriteStationId(facility.stationId()));

		List<DispatchPushNotificationCommand> commands = new ArrayList<>();
		String stationFacilityBody = "%s역 %s 상태가 %s으로 바뀌었습니다."
			.formatted(station.nameKo(), facility.name(), statusLabel(command.status()));
		for (String userId : stationFacilityUsers) {
			commands.add(new DispatchPushNotificationCommand(
				userId,
				PushNotificationType.FAVORITE_STATION_FACILITY,
				"시설 상태 변경",
				stationFacilityBody,
				cooldownIdempotencyKey(
					PushNotificationType.FAVORITE_STATION_FACILITY,
					userId,
					facility.id(),
					command.status(),
					cooldownBucket
				)
			));
		}

		// 경로 즐겨찾기는 출발역이나 도착역이 영향을 받을 때 별도 알림 설정을 따른다.
		String routeBody = "%s역 %s 상태가 %s으로 바뀌어 즐겨찾기 경로 확인이 필요합니다."
			.formatted(station.nameKo(), facility.name(), statusLabel(command.status()));
		for (String userId : loadFavoriteRouteAlertTargetPort.loadUserIdsByRouteStationId(facility.stationId())) {
			commands.add(new DispatchPushNotificationCommand(
				userId,
				PushNotificationType.FAVORITE_ROUTE_FACILITY,
				"즐겨찾기 경로 시설 변경",
				routeBody,
				cooldownIdempotencyKey(
					PushNotificationType.FAVORITE_ROUTE_FACILITY,
					userId,
					facility.id(),
					command.status(),
					cooldownBucket
				)
			));
		}

		if (!commands.isEmpty()) {
			pushNotificationDispatchUseCase.dispatchBatch(commands);
		}
	}

	private static String cooldownIdempotencyKey(
		PushNotificationType type,
		String userId,
		String facilityId,
		AccessibilityFacilityStatus targetStatus,
		long cooldownBucket
	) {
		return "facility-status:%s:%s:%s:%s:%d".formatted(
			type.name(),
			userId,
			facilityId,
			targetStatus.name(),
			cooldownBucket
		);
	}

	private AccessibilityFacility loadFacility(String facilityId) {
		return loadTransitMasterPort.loadAccessibilityFacility(facilityId)
			.orElseThrow(AccessibilityFacilityNotFoundException::new);
	}

	private Station loadStation(String stationId) {
		return loadTransitMasterPort.loadStation(stationId)
			.orElseThrow(StationNotFoundException::new);
	}

	private String statusLabel(AccessibilityFacilityStatus status) {
		return switch (status) {
			case NORMAL -> "정상";
			case BROKEN -> "고장";
			case UNDER_CONSTRUCTION -> "공사중";
			case CLOSED -> "폐쇄";
			case UNKNOWN -> "확인 필요";
			case USER_REPORTED -> "제보 접수";
			case ADMIN_VERIFIED -> "관리자 확인";
		};
	}
}
