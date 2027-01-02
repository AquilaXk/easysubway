package com.easysubway.route.application.service;

import com.easysubway.journey.application.FacilityAvailabilityPort;
import com.easysubway.journey.application.FacilityAvailabilityView;
import com.easysubway.journey.application.FacilityStatusUnavailableException;
import com.easysubway.journey.application.JourneyAlternatives;
import com.easysubway.journey.application.JourneyCandidate;
import com.easysubway.journey.application.JourneyRequest;
import com.easysubway.journey.bundle.RouteBundleFacilityCatalog;
import com.easysubway.journey.bundle.RouteBundleServingPolicy;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.BitSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * 요청마다 시설 가동 뷰를 한 번 캡처해 차단 전용 오버레이로 컴파일한다(point·profile 공용).
 *
 * <p>차단은 뷰가 신선할 때만 적용한다: 가용 상태이고, observedAt이 있으며, 현재 기준 5분 이내이고
 * 30초를 넘는 미래가 아니며, 모든 차단 edge id가 캡처된 번들의 전환으로 해석되어야 한다. 그렇지 않은
 * 뷰(조회 실패 포함)는 무단차 요청에서 required=true면 명시적 오류가 되고, 그 밖의 요청에서는 차단 0건이다.</p>
 */
final class JourneyFacilityBlockOverlay {

	static final Duration MAX_AGE = Duration.ofMinutes(5);
	static final Duration REALTIME_ELEVATOR_GRACE_WINDOW = RouteBundleServingPolicy.REALTIME_ELEVATOR_GRACE_WINDOW;
	static final Duration MAX_FUTURE_SKEW = Duration.ofSeconds(30);

	private static final Logger log = LoggerFactory.getLogger(JourneyFacilityBlockOverlay.class);

	private final FacilityAvailabilityPort port;
	private final boolean required;
	private final Clock clock;

	JourneyFacilityBlockOverlay(FacilityAvailabilityPort port, boolean required, Clock clock) {
		this.port = Objects.requireNonNull(port, "facilityAvailabilityPort");
		this.required = required;
		this.clock = Objects.requireNonNull(clock, "clock");
	}

	RaptorRealtimeOverlay capture(
		JourneyRequest.ConstraintMode constraintMode,
		RaptorCompiledTimetable timetable
	) {
		return captureWithStatus(constraintMode, timetable).overlay();
	}

	/**
	 * #469: 차단 overlay와 함께 시설 가동 정보를 실제로 적용했는지 돌려준다. 뷰가 신선하지 않아 차단 0건으로 탐색하면
	 * {@code UNOBSERVED}다. 그 경우 계단 없는 여정의 엘리베이터 현재 가동은 확인되지 않은 것이다.
	 */
	Capture captureWithStatus(
		JourneyRequest.ConstraintMode constraintMode,
		RaptorCompiledTimetable timetable
	) {
		FacilityAvailabilityView view = currentView(constraintMode);
		BitSet blocked = new BitSet();
		String unusableReason = unusableReason(view, clock.instant());
		String unmappedReason = null;
		String internalUnmappedReason = null;
		Set<String> internalBlocked = view != null ? view.internalBlockedPathwayEdgeIds() : Set.of();
		boolean hasInternalBlocked = internalBlocked != null && !internalBlocked.isEmpty();
		if (unusableReason == null) {
			unmappedReason = compileBlocked(view.blockedPathwayEdgeIds(), timetable, blocked);
			if (hasInternalBlocked) {
				internalUnmappedReason = compileBlocked(internalBlocked, timetable, blocked);
				if (unmappedReason == null) {
					unmappedReason = internalUnmappedReason;
				}
			}
		} else if (hasInternalBlocked) {
			// 외부 실시간 피드가 지연·부재 상태여도 ADMIN_VERIFIED 등 내부 확정 차단 간선은 해제하지 않는다.
			internalUnmappedReason = compileBlocked(internalBlocked, timetable, blocked);
			unmappedReason = internalUnmappedReason;
		}
		Set<String> feedOutOfService = view != null && unusableReason == null
			? nonNullSet(view.outOfServiceFacilityIds()) : Set.of();
		Set<String> internalOutOfService = view != null
			? nonNullSet(view.internalOutOfServiceFacilityIds()) : Set.of();
		if (unusableReason == null && unmappedReason == null) {
			return new Capture(RaptorRealtimeOverlay.blockedOnly(blocked),
				JourneyAlternatives.FacilityStatus.APPLIED, feedOutOfService, internalOutOfService);
		}
		if (required && constraintMode == JourneyRequest.ConstraintMode.REQUIRE_STEP_FREE) {
			String reason = unusableReason != null ? unusableReason : unmappedReason;
			throw new FacilityStatusUnavailableException("FACILITY_STATUS_UNAVAILABLE: " + reason);
		}
		RaptorRealtimeOverlay overlay;
		if (!blocked.isEmpty()
			&& (!required || (unusableReason != null && unmappedReason == null))) {
			overlay = RaptorRealtimeOverlay.blockedOnly(blocked);
		} else if (unusableReason == null && hasInternalBlocked && internalUnmappedReason == null) {
			// 외부 피드 차단 간선 중 미매핑 항목이 있어도 내부 확정 차단 간선은 유지한다.
			BitSet internalOnly = new BitSet();
			compileBlocked(internalBlocked, timetable, internalOnly);
			overlay = RaptorRealtimeOverlay.blockedOnly(internalOnly);
		} else {
			overlay = RaptorRealtimeOverlay.empty();
		}
		return new Capture(overlay, JourneyAlternatives.FacilityStatus.UNOBSERVED, Set.of(), internalOutOfService);
	}

	enum StationElevatorAccess {
		STEP_FREE_AVAILABLE,
		OUT_OF_SERVICE_ALERT,
		UNKNOWN
	}

	/** 출발/도착역 승강장-지상 엘리베이터 가동 요약을 O(1) 색인 조회로 판정한다. */
	static StationElevatorAccess evaluateStationElevatorAccess(
		RouteBundleFacilityCatalog catalog,
		String stationId,
		Capture capture
	) {
		Objects.requireNonNull(catalog, "catalog");
		Objects.requireNonNull(capture, "capture");
		List<String> elevatorIds = catalog.elevatorFacilityIdsForStation(stationId);
		if (elevatorIds.isEmpty()) {
			return StationElevatorAccess.UNKNOWN;
		}
		Set<String> feedOut = capture.status() == JourneyAlternatives.FacilityStatus.APPLIED
			? capture.outOfServiceFacilityIds() : Set.of();
		Set<String> internalOut = capture.internalOutOfServiceFacilityIds();
		for (String elevatorId : elevatorIds) {
			if (feedOut.contains(elevatorId) || internalOut.contains(elevatorId)) {
				return StationElevatorAccess.OUT_OF_SERVICE_ALERT;
			}
		}
		return capture.status() == JourneyAlternatives.FacilityStatus.APPLIED
			? StationElevatorAccess.STEP_FREE_AVAILABLE
			: StationElevatorAccess.UNKNOWN;
	}

	/** 출발/도착역 엘리베이터 고장 시 여정 accessibility.reasonCodes에 부착할 안내 코드를 만든다(0-환승 포함). */
	static List<String> stationElevatorAdvisories(
		RouteBundleFacilityCatalog catalog,
		String originStationId,
		String destinationStationId,
		Capture capture
	) {
		return stationElevatorAdvisories(catalog, originStationId, destinationStationId, List.of(), capture);
	}

	/**
	 * 출발·환승·도착역 엘리베이터 고장 시 여정별 {@code accessibility.reasonCodes}에 부착할 안내 코드를 만든다.
	 * 고장 시설이 전혀 없으면 O(1) 빈 목록으로 즉시 반환해 핫패스 할당을 피한다.
	 */
	static List<String> stationElevatorAdvisories(
		RouteBundleFacilityCatalog catalog,
		String originStationId,
		String destinationStationId,
		List<? extends RouteTimetableRaptorPlanner.JourneyLegProjection> legs,
		Capture capture
	) {
		Objects.requireNonNull(catalog, "catalog");
		Objects.requireNonNull(capture, "capture");
		if (!hasAnyOutOfService(capture)) {
			return List.of();
		}
		boolean originAlert = evaluateStationElevatorAccess(catalog, originStationId, capture)
			== StationElevatorAccess.OUT_OF_SERVICE_ALERT;
		boolean transferAlert = hasTransferStationElevatorOutage(catalog, legs, capture);
		boolean destinationAlert = evaluateStationElevatorAccess(catalog, destinationStationId, capture)
			== StationElevatorAccess.OUT_OF_SERVICE_ALERT;
		if (!originAlert && !transferAlert && !destinationAlert) {
			return List.of();
		}
		List<String> advisories = new java.util.ArrayList<>(3);
		if (originAlert) {
			advisories.add(JourneyCandidate.Accessibility.REASON_ORIGIN_ELEVATOR_OUT_OF_SERVICE);
		}
		if (transferAlert) {
			advisories.add(JourneyCandidate.Accessibility.REASON_TRANSFER_ELEVATOR_OUT_OF_SERVICE);
		}
		if (destinationAlert) {
			advisories.add(JourneyCandidate.Accessibility.REASON_DESTINATION_ELEVATOR_OUT_OF_SERVICE);
		}
		return List.copyOf(advisories);
	}

	private static boolean hasAnyOutOfService(Capture capture) {
		boolean feedHasOut = capture.status() == JourneyAlternatives.FacilityStatus.APPLIED
			&& !capture.outOfServiceFacilityIds().isEmpty();
		return feedHasOut || !capture.internalOutOfServiceFacilityIds().isEmpty();
	}

	private static boolean hasTransferStationElevatorOutage(
		RouteBundleFacilityCatalog catalog,
		List<? extends RouteTimetableRaptorPlanner.JourneyLegProjection> legs,
		Capture capture
	) {
		if (legs == null || legs.isEmpty()) {
			return false;
		}
		for (RouteTimetableRaptorPlanner.JourneyLegProjection leg : legs) {
			if (leg instanceof RouteTimetableRaptorPlanner.JourneyAccessProjection access
				&& access.kind() == RouteTimetableRaptorPlanner.JourneyAccessKind.TRANSFER) {
				if (evaluateStationElevatorAccess(catalog, access.fromStationId(), capture)
					== StationElevatorAccess.OUT_OF_SERVICE_ALERT) {
					return true;
				}
				if (!access.toStationId().equals(access.fromStationId())
					&& evaluateStationElevatorAccess(catalog, access.toStationId(), capture)
					== StationElevatorAccess.OUT_OF_SERVICE_ALERT) {
					return true;
				}
			}
		}
		return false;
	}

	private static Set<String> nonNullSet(Set<String> values) {
		return values == null ? Set.of() : values;
	}

	record Capture(
		RaptorRealtimeOverlay overlay,
		JourneyAlternatives.FacilityStatus status,
		Set<String> outOfServiceFacilityIds,
		Set<String> internalOutOfServiceFacilityIds
	) {
		Capture(RaptorRealtimeOverlay overlay, JourneyAlternatives.FacilityStatus status) {
			this(overlay, status, Set.of(), Set.of());
		}

		Capture {
			java.util.Objects.requireNonNull(overlay, "overlay");
			java.util.Objects.requireNonNull(status, "status");
			outOfServiceFacilityIds = outOfServiceFacilityIds == null ? Set.of() : Set.copyOf(outOfServiceFacilityIds);
			internalOutOfServiceFacilityIds = internalOutOfServiceFacilityIds == null
				? Set.of() : Set.copyOf(internalOutOfServiceFacilityIds);
		}
	}

	private FacilityAvailabilityView currentView(JourneyRequest.ConstraintMode constraintMode) {
		try {
			return port.currentView(constraintMode);
		} catch (RuntimeException exception) {
			log.warn("Facility availability lookup failed; facility status is treated as unavailable", exception);
			return null;
		}
	}

	private static String unusableReason(FacilityAvailabilityView view, Instant now) {
		if (view == null || !view.available()) return "facility status unavailable";
		Instant observedAt = view.observedAt();
		if (observedAt == null) return "facility status has no observation time";
		Duration effectiveMaxAge = MAX_AGE.plus(REALTIME_ELEVATOR_GRACE_WINDOW);
		if (observedAt.isBefore(now.minus(effectiveMaxAge))) return "facility status is older than 5 minutes";
		if (observedAt.isAfter(now.plus(MAX_FUTURE_SKEW))) return "facility status observation time is in the future";
		return null;
	}

	private static String compileBlocked(
		Set<String> blockedEdgeIds,
		RaptorCompiledTimetable timetable,
		BitSet blocked
	) {
		if (blockedEdgeIds == null || blockedEdgeIds.isEmpty()) {
			return null;
		}
		String missingEdgeReason = null;
		for (String edgeId : blockedEdgeIds) {
			int[] transitions = timetable.transitionIdsForEdge(edgeId);
			if (transitions.length == 0) {
				missingEdgeReason = "blocked pathway edge is not in the captured route bundle";
				continue;
			}
			for (int transition : transitions) {
				blocked.set(transition);
			}
		}
		return missingEdgeReason;
	}
}
