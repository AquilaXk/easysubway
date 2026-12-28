/*
 * Copyright (c) 2026 EasySubway. All rights reserved.
 *
 * Timetable-based RAPTOR journey planner backed by flat contiguous schedule arrays,
 * 64-bit service-day bitfields, and pre-indexed primitive station/line lookups.
 */
package com.easysubway.route.application.service;

import com.easysubway.journey.application.JourneyAlternatives;
import com.easysubway.journey.application.JourneyProfileRaptorPort;
import com.easysubway.journey.application.JourneyProfileResourcePolicy;
import com.easysubway.journey.application.JourneyRaptorPort.ScanMetrics;
import com.easysubway.journey.application.JourneyRaptorQuery;
import com.easysubway.journey.application.JourneyRequest;
import com.easysubway.journey.application.JourneyRequestMeasurement;
import com.easysubway.journey.application.ServiceDayResolver;
import com.easysubway.profile.domain.MobilityType;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeUpdates;
import com.easysubway.route.application.port.out.RouteCongestionPort;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayEdge;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PlatformGap;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteTimetable;
import com.easysubway.route.application.service.RaptorTimetableModels.DepartureEvent;
import com.easysubway.route.application.service.RaptorTimetableModels.JourneyDepartureProfilePoint;
import com.easysubway.route.application.service.RaptorTimetableModels.ScanInput;
import com.easysubway.route.application.service.RaptorTimetableModels.ScanResult;
import com.easysubway.route.application.service.RaptorTimetableModels.ServiceDay;
import com.easysubway.route.domain.ConstraintMode;
import com.easysubway.route.domain.ProfileWalkTimeCalculator;
import com.easysubway.route.domain.ProfileWalkTimeCalculator.MobilityPreset;
import com.easysubway.route.domain.ProfileWalkTimeCalculator.WalkTimeSource;
import com.easysubway.route.domain.TransferConnectionRisk;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReferenceArray;
import java.util.function.Function;

public final class RouteTimetableRaptorPlanner {

	static final ZoneId SERVICE_ZONE = ServiceDayResolver.ZONE;
	static final int PARETO_LIMIT = 4;
	static final int TRANSFER_DURATION_SECONDS = 360;
	static final String TARGET_FACILITY_TRANSFER = "TRANSFER";
	static final int TRANSFER_DISTANCE_METERS = 260;
	/**
	 * #454: 경로는 출발역 승강장(역-노선)에서 시작해 도착역 승강장에서 끝난다(QA 2026-10-02).
	 * 출발·도착 경계는 이동이 없는 단일 전환으로 표현한다. 거리·시간 0, 경고·차단 없음, 검증 상태는
	 * {@code NOT_APPLICABLE}이며 응답 구간으로 내보내지 않는다. 진입·하차(ENTRY/EXIT) 간선과 그 기본값은 쓰지 않는다.
	 */
	static final int PLATFORM_BOUNDARY = 0;
	static final String PLATFORM_BOUNDARY_STATUS = "NOT_APPLICABLE";
	static final int UNREACHED = Integer.MAX_VALUE;
	static final int[] NO_PATTERNS = new int[0];
	static final int[] NO_TRANSITIONS = new int[0];
	static final byte WARNING_LOW_CONFIDENCE = 1;
	static final byte WARNING_STAIRS = 1 << 1;
	static final byte WARNING_STALE = 1 << 2;
	/**
	 * #469 F1(#480): 환승 동선의 계단 접근 상태 3가지. 원천 {@code stair_access_state}가 STEP_FREE이고 계단 플래그가 없을
	 * 때만 계단 없음이 확정이다. 계단 플래그가 있거나 STAIR_ONLY면 계단 확정, 그 밖(UNKNOWN·필드 없음·다른 값)은 미확정이다.
	 * 엔진은 확정되지 않은 동선을 계단 쪽으로 다룬다(계단 경고, 계단 부담, 엄격 무단차 제외).
	 */
	static final byte STAIR_ACCESS_STEP_FREE = 0;
	static final byte STAIR_ACCESS_STAIRS = 1;
	static final byte STAIR_ACCESS_UNCONFIRMED = 2;
	static final int WARNING_STATE_COUNT = 1 << 3;
	static final int[] PROPER_SUBMASK_MASK = new int[WARNING_STATE_COUNT];
	static final int[] PROPER_SUPERMASK_MASK = new int[WARNING_STATE_COUNT];

	static {
		for (int w = 0; w < WARNING_STATE_COUNT; w += 1) {
			int subMask = 0;
			int supMask = 0;
			for (int other = 0; other < WARNING_STATE_COUNT; other += 1) {
				if (other == w) {
					continue;
				}
				if ((other & w) == other) {
					subMask |= (1 << other);
				}
				if ((w & other) == w) {
					supMask |= (1 << other);
				}
			}
			PROPER_SUBMASK_MASK[w] = subMask;
			PROPER_SUPERMASK_MASK[w] = supMask;
		}
	}

	static final int STRICT_PROFILE_MASK = profileMask(ConstraintMode.STRICT_STEP_FREE);
	static final int PREFER_STEP_FREE_PROFILE_MASK = profileMask(ConstraintMode.PREFER_STEP_FREE);
	static final int NON_STRICT_PROFILE_MASK = profileMask(
		ConstraintMode.PREFER_STEP_FREE, ConstraintMode.ALLOW_WITH_WARNINGS);
	/** 도착(출발)역에 닿을 수 없음을 뜻하는 남은 승차 수. */
	static final int UNREACHABLE_BOARDINGS = Integer.MAX_VALUE / 4;

	private final ScanWorkspacePool workspacePool;

	public RouteTimetableRaptorPlanner() {
		this(ScanWorkspacePool.shared());
	}

	public RouteTimetableRaptorPlanner(ScanWorkspacePool workspacePool) {
		this.workspacePool = Objects.requireNonNull(workspacePool, "workspacePool");
	}

	static boolean prefersStepFree(int profileBit) {
		return (profileBit & PREFER_STEP_FREE_PROFILE_MASK) != 0;
	}

	JourneyPlan journeyItineraries(
		JourneyRaptorQuery query,
		RouteTimetable timetable
	) {
		return journeyItineraries(query, compile(timetable));
	}

	JourneyPlan journeyItineraries(
		JourneyRaptorQuery query,
		RaptorCompiledTimetable timetable
	) {
		return journeyItineraries(query, timetable, RaptorRealtimeOverlay.empty());
	}

	JourneyPlan journeyItineraries(
		JourneyRaptorQuery query,
		RaptorCompiledTimetable timetable,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		return journeyItineraries(query, timetable, realtimeOverlay,
			new JourneyRequestMeasurement(query.requestId()), query.requestId(),
			timetable.routeBundleSha256(), timetable.generation());
	}

	JourneyPlan journeyItineraries(
		JourneyRaptorQuery query,
		RaptorCompiledTimetable timetable,
		RaptorRealtimeOverlay realtimeOverlay,
		JourneyRequestMeasurement requestMeasurement,
		String requestId,
		String routeBundleSha256,
		long generation
	) {
		return journeyItineraries(scanInput(query), timetable, realtimeOverlay,
			requestMeasurement, requestId, routeBundleSha256, generation, null, null);
	}

	JourneyPlan journeyItineraries(
		JourneyRaptorQuery query,
		RaptorCompiledTimetable timetable,
		RaptorRealtimeOverlay realtimeOverlay,
		JourneyRequestMeasurement requestMeasurement,
		String requestId,
		String routeBundleSha256,
		long generation,
		FareCatalog fareCatalog,
		RouteCongestionPort congestionPort
	) {
		return journeyItineraries(scanInput(query), timetable, realtimeOverlay,
			requestMeasurement, requestId, routeBundleSha256, generation, fareCatalog, congestionPort);
	}

	JourneyPlan sameTripPassThroughItineraries(
		JourneyRaptorQuery query,
		RaptorCompiledTimetable timetable,
		LocalDate serviceDate,
		String sameTripId,
		String sameLineId,
		Instant leg1Arrival,
		RaptorRealtimeOverlay realtimeOverlay,
		JourneyRequestMeasurement requestMeasurement,
		String requestId,
		String routeBundleSha256,
		long generation
	) {
		return RaptorForwardRoundScanner.sameTripPassThroughItineraries(
			workspacePool, query, timetable, serviceDate, sameTripId, sameLineId, leg1Arrival,
			realtimeOverlay, requestMeasurement, requestId, routeBundleSha256, generation);
	}

	private JourneyPlan journeyItineraries(
		ScanInput input,
		RaptorCompiledTimetable timetable,
		RaptorRealtimeOverlay realtimeOverlay,
		JourneyRequestMeasurement requestMeasurement,
		String requestId,
		String routeBundleSha256,
		long generation,
		FareCatalog fareCatalog,
		RouteCongestionPort congestionPort
	) {
		ScanResult scanResult = RaptorForwardRoundScanner.scanDestinationLabels(
			workspacePool, input, timetable, false, realtimeOverlay, fareCatalog, congestionPort);
		return RaptorItineraryProjector.buildJourneyPlan(
			input, timetable, realtimeOverlay, scanResult, requestMeasurement, requestId, routeBundleSha256, generation);
	}

	/** #469 F1(#480): 원천 사실로 정한 계단 접근 상태. 추정으로 계단 없음을 만들지 않는다. */
	static byte stairAccess(PathwayEdge edge) {
		String state = edge.stairAccessState();
		if (edge.includesStairs() || "STAIR_ONLY".equals(state)) {
			return STAIR_ACCESS_STAIRS;
		}
		return "STEP_FREE".equals(state) ? STAIR_ACCESS_STEP_FREE : STAIR_ACCESS_UNCONFIRMED;
	}

	static int journeyTransferSeconds(
		ScanInput input,
		int baselineSeconds,
		int distanceMeters
	) {
		return journeyTransferSeconds(input, baselineSeconds, distanceMeters, false);
	}

	static int journeyTransferSeconds(
		ScanInput input,
		int baselineSeconds,
		int distanceMeters,
		boolean measuredDurationPrimary
	) {
		if (input.requiresVerifiedJourneyDistance()) {
			return verifiedTransferSeconds(baselineSeconds, distanceMeters, measuredDurationPrimary,
				input.walkingSpeedMetersPerHour(), input.mobilityPreset());
		}
		return ProfileWalkTimeCalculator.estimateSeconds(
			baselineSeconds, input.mobilityPreset(), WalkTimeSource.OFFICIAL_BASELINE, false).seconds();
	}

	/**
	 * 검증 환승의 프로필 반영 시간. 공식 실측 소요시간 원천({@code measuredDurationPrimary == true})은
	 * 수평 거리가 함께 있어도 실측 시간 하한과 거리 기반 보행 시간 중 큰 값을 쓴다.
	 * 그 밖의 거리 환승은 거리 ÷ 걸음 속도, 거리 없는 시간 전용 환승은 실측 시간 하한 규칙을 쓴다.
	 */
	static int verifiedTransferSeconds(
		JourneyRequest request,
		int durationSeconds,
		int distanceMeters
	) {
		return verifiedTransferSeconds(request, durationSeconds, distanceMeters, false);
	}

	static int verifiedTransferSeconds(
		JourneyRequest request,
		int durationSeconds,
		int distanceMeters,
		boolean measuredDurationPrimary
	) {
		return verifiedTransferSeconds(
			durationSeconds,
			distanceMeters,
			measuredDurationPrimary,
			request.walkingPace().speedMetersPerHour(),
			mobilityPreset(request.mobilityProfile())
		);
	}

	static int verifiedTransferSeconds(
		int durationSeconds,
		int distanceMeters,
		int walkingSpeedMetersPerHour,
		MobilityPreset mobilityPreset
	) {
		return verifiedTransferSeconds(
			durationSeconds, distanceMeters, false, walkingSpeedMetersPerHour, mobilityPreset);
	}

	static int verifiedTransferSeconds(
		int durationSeconds,
		int distanceMeters,
		boolean measuredDurationPrimary,
		int walkingSpeedMetersPerHour,
		MobilityPreset mobilityPreset
	) {
		return ProfileWalkTimeCalculator.verifiedTransferSeconds(
			durationSeconds, distanceMeters, measuredDurationPrimary,
			walkingSpeedMetersPerHour, mobilityPreset, false);
	}

	static MobilityPreset mobilityPreset(
		JourneyRequest.MobilityProfile mobilityProfile
	) {
		return switch (mobilityProfile) {
			case STANDARD -> MobilityPreset.STANDARD;
			case SLOW -> MobilityPreset.SLOW;
			case NO_STAIRS -> MobilityPreset.NO_STAIRS;
			case STEP_FREE -> MobilityPreset.STEP_FREE;
		};
	}

	static int profileBit(MobilityType mobilityType, ConstraintMode constraintMode) {
		int mobility = switch (mobilityType) {
			case SENIOR -> 0;
			case STROLLER -> 1;
			case WHEELCHAIR -> 2;
			case PREGNANT -> 3;
			case TEMPORARY_INJURY -> 4;
			case LUGGAGE -> 5;
		};
		int constraint = switch (constraintMode) {
			case STRICT_STEP_FREE -> 0;
			case PREFER_STEP_FREE -> 1;
			case ALLOW_WITH_WARNINGS -> 2;
		};
		return 1 << (mobility * ConstraintMode.values().length + constraint);
	}

	private static int profileMask(ConstraintMode... constraintModes) {
		int mask = 0;
		for (var mobilityType : MobilityType.values()) {
			for (ConstraintMode constraintMode : constraintModes) {
				mask |= profileBit(mobilityType, constraintMode);
			}
		}
		return mask;
	}

	static ScanInput scanInput(JourneyRaptorQuery query) {
		JourneyRaptorQuery requiredQuery = Objects.requireNonNull(query, "query");
		if (!(requiredQuery.temporalQuery() instanceof JourneyRaptorQuery.DepartAt departAt)) {
			throw new IllegalArgumentException("Journey RAPTOR point planner does not support temporal profile queries");
		}
		var resolved = ServiceDayResolver.resolve(departAt.readyAt());
		return scanInput(requiredQuery,
			new ServiceDay(resolved.serviceDate(), resolved.secondsFromServiceDayStart()));
	}

	static ScanInput scanInput(JourneyRaptorQuery requiredQuery, ServiceDay serviceDay) {
		MobilityPreset mobilityPreset = switch (requiredQuery.mobilityProfile()) {
			case STANDARD -> MobilityPreset.STANDARD;
			case SLOW -> MobilityPreset.SLOW;
			case NO_STAIRS -> MobilityPreset.NO_STAIRS;
			case STEP_FREE -> MobilityPreset.STEP_FREE;
		};
		JourneyAccessProfile accessProfile = switch (requiredQuery.mobilityProfile()) {
			case STANDARD -> JourneyAccessProfile.STANDARD;
			case SLOW -> JourneyAccessProfile.SLOW;
			case NO_STAIRS -> JourneyAccessProfile.NO_STAIRS;
			case STEP_FREE -> JourneyAccessProfile.STEP_FREE;
		};
		ConstraintMode constraintMode = requiredQuery.constraintMode()
			== JourneyRequest.ConstraintMode.REQUIRE_STEP_FREE
			? ConstraintMode.STRICT_STEP_FREE
			: accessProfile == JourneyAccessProfile.STEP_FREE
				? ConstraintMode.PREFER_STEP_FREE
				: ConstraintMode.ALLOW_WITH_WARNINGS;
		return new ScanInput(
			requiredQuery.originStationId(),
			requiredQuery.destinationStationId(),
			serviceDay,
			serviceDay.departureSeconds(),
			accessProfile.profileBit(constraintMode),
			mobilityPreset,
			constraintMode,
			requiredQuery.walkingPace().speedMetersPerHour(),
			journeyBoardingSlackSeconds(accessProfile),
			true,
			requiredQuery.timePolicy() == JourneyRequest.TimePolicy.REALTIME_REQUIRED,
			requiredQuery.maxTransfers(),
			requiredQuery.alternativeCount(),
			requiredQuery.cancellationSignal(),
			requiredQuery.excludeLines(),
			requiredQuery.excludeExpress(),
			requiredQuery.farePreference(),
			requiredQuery.avoidCrowded()
		);
	}

	ReverseTimetableRaptorPlanner.Query reverseArriveByQuery(
		JourneyRaptorQuery query,
		LocalDate serviceDate,
		int earliestReadyAtSeconds,
		int arrivalDeadlineSeconds
	) {
		ScanInput input = scanInput(Objects.requireNonNull(query, "query"),
			new ServiceDay(Objects.requireNonNull(serviceDate, "serviceDate"), earliestReadyAtSeconds));
		return new ReverseTimetableRaptorPlanner.Query(
			input.originStationId(), input.destinationStationId(), serviceDate, earliestReadyAtSeconds,
			arrivalDeadlineSeconds, input.maxTransfers(), input.accessProfileBit(), input.boardingSlackSeconds(),
			input.mobilityPreset(), input.walkingSpeedMetersPerHour(), input.requiresVerifiedJourneyDistance(),
			input.cancellationSignal(), input.excludeLines(), input.excludeExpress());
	}

	ReverseTimetableRaptorPlanner.LastConnectionQuery reverseLastConnectionQuery(
		JourneyRaptorQuery query,
		LocalDate serviceDate
	) {
		ScanInput input = scanInput(Objects.requireNonNull(query, "query"),
			new ServiceDay(Objects.requireNonNull(serviceDate, "serviceDate"), 0));
		return new ReverseTimetableRaptorPlanner.LastConnectionQuery(
			input.originStationId(), input.destinationStationId(), serviceDate, input.maxTransfers(),
			input.accessProfileBit(), input.boardingSlackSeconds(), input.mobilityPreset(),
			input.walkingSpeedMetersPerHour(), input.requiresVerifiedJourneyDistance(), input.cancellationSignal(),
			input.excludeLines(), input.excludeExpress());
	}

	static int boardingSlackSeconds(JourneyRequest request) {
		return switch (request.mobilityProfile()) {
			case STANDARD, NO_STAIRS -> journeyBoardingSlackSeconds(JourneyAccessProfile.STANDARD);
			case SLOW -> journeyBoardingSlackSeconds(JourneyAccessProfile.SLOW);
			case STEP_FREE -> journeyBoardingSlackSeconds(JourneyAccessProfile.STEP_FREE);
		};
	}

	private static int journeyBoardingSlackSeconds(JourneyAccessProfile accessProfile) {
		return switch (accessProfile) {
			case STANDARD, NO_STAIRS -> 60;
			case SLOW -> 90;
			case STEP_FREE -> 180;
		};
	}

	static void throwIfCancelled(ScanInput input) {
		if (input.cancellationSignal().getAsBoolean()) {
			throw new IllegalStateException("Journey RAPTOR scan cancelled");
		}
	}

	RaptorCompiledTimetable compile(RouteTimetable timetable) {
		return new RaptorCompiledTimetable(timetable);
	}

	RaptorCompiledTimetable compile(String routeBundleSha256, long generation, RouteTimetable timetable) {
		return new RaptorCompiledTimetable(timetable, routeBundleSha256, generation);
	}

	static String computeTimetableDigest(RouteTimetable timetable) {
		return RaptorTimetableCompiler.computeTimetableDigest(timetable);
	}

	boolean matchesActiveJourneyRealtimeDeparture(
		RaptorCompiledTimetable timetable,
		JourneyTimetableRealtimeResolver.Departure departure
	) {
		return RaptorTimetableCompiler.matchesActiveJourneyRealtimeDeparture(timetable, departure);
	}

	List<DepartureEvent> departureEvents(
		RaptorActiveServiceDay activeServiceDay,
		String originStationId,
		int earliestDepartureSeconds,
		int latestDepartureSeconds,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		return RaptorTimetableCompiler.departureEvents(
			activeServiceDay, originStationId, earliestDepartureSeconds, latestDepartureSeconds, realtimeOverlay);
	}

	List<JourneyDepartureProfilePoint> departureProfile(
		JourneyRaptorQuery query,
		RaptorCompiledTimetable timetable,
		RaptorRealtimeOverlay realtimeOverlay,
		JourneyProfileResourcePolicy.ProfilePlanningLimits planningLimits
	) {
		return RaptorDepartureProfilePlanner.departureProfile(
			query, timetable, ignored -> realtimeOverlay, realtimeOverlay, planningLimits, null);
	}

	List<JourneyDepartureProfilePoint> departureProfile(
		JourneyRaptorQuery query,
		RaptorCompiledTimetable timetable,
		RaptorRealtimeOverlay realtimeOverlay,
		JourneyProfileResourcePolicy.ProfilePlanningLimits planningLimits,
		JourneyProfilePruningObservationAccumulator observations
	) {
		return RaptorDepartureProfilePlanner.departureProfile(
			query, timetable, ignored -> realtimeOverlay, realtimeOverlay, planningLimits, observations);
	}

	List<JourneyDepartureProfilePoint> departureProfile(
		JourneyRaptorQuery query,
		RaptorCompiledTimetable timetable,
		Function<LocalDate, RaptorRealtimeOverlay> overlays,
		RaptorRealtimeOverlay accessOverlay,
		JourneyProfileResourcePolicy.ProfilePlanningLimits planningLimits,
		JourneyProfilePruningObservationAccumulator observations
	) {
		return RaptorDepartureProfilePlanner.departureProfile(
			query, timetable, overlays, accessOverlay, planningLimits, observations);
	}

	List<JourneyDepartureProfilePoint> departureProfile(
		JourneyRaptorQuery query,
		RaptorCompiledTimetable timetable,
		RaptorRealtimeRuntimeView realtimeRuntime,
		JourneyProfileResourcePolicy.ProfilePlanningLimits planningLimits,
		JourneyProfilePruningObservationAccumulator observations
	) {
		Objects.requireNonNull(realtimeRuntime, "realtimeRuntime must not be null");
		return RaptorDepartureProfilePlanner.departureProfile(
			query, timetable, realtimeRuntime::realtimeOverlay, RaptorRealtimeOverlay.empty(),
			planningLimits, observations);
	}

	List<LocalDate> realtimeQueryServiceDates(JourneyRaptorQuery query) {
		ScanInput input = scanInput(query);
		return RaptorTimetableCompiler.realtimeQueryServiceDates(input.serviceDay().date(), input.readyAtSeconds());
	}

	List<JourneyTimetableRealtimeResolver.Query> realtimeQueries(
		JourneyRaptorQuery query,
		RaptorCompiledTimetable timetable
	) {
		return RaptorTimetableCompiler.realtimeQueries(scanInput(query), timetable);
	}

	List<JourneyTimetableRealtimeResolver.Query> realtimeQueriesForStations(
		List<String> stationIds,
		JourneyRaptorQuery query,
		RaptorCompiledTimetable timetable
	) {
		ScanInput input = scanInput(query);
		LocalDate primaryDate = input.serviceDay().date();
		Instant readyAt = RaptorItineraryProjector.serviceInstant(input.serviceDay(), input.readyAtSeconds());
		List<LocalDate> queryDates = RaptorTimetableCompiler.realtimeQueryServiceDates(primaryDate, input.readyAtSeconds());
		return RaptorTimetableCompiler.realtimeQueriesForStations(
			stationIds, readyAt, queryDates, timetable, primaryDate, readyAt.minusSeconds(3600));
	}

	List<String> reachableTransferStations(
		String originStationId,
		RaptorCompiledTimetable timetable,
		int maxExtraStations
	) {
		return RaptorTimetableCompiler.reachableTransferStations(originStationId, timetable, maxExtraStations);
	}

	List<JourneyTimetableRealtimeResolver.Query> realtimeQueriesForDates(
		String originStationId,
		Instant readyAt,
		List<LocalDate> queryDates,
		RaptorCompiledTimetable timetable
	) {
		return RaptorTimetableCompiler.realtimeQueriesForDates(originStationId, readyAt, queryDates, timetable);
	}

	RaptorRealtimeOverlay compileRealtimeOverlay(
		RaptorCompiledTimetable timetable,
		TimetableRealtimeUpdates realtimeUpdates
	) {
		return RaptorTimetableCompiler.compileRealtimeOverlay(timetable, realtimeUpdates);
	}

	static int getTransferLimitSeconds(int alightSeconds, int boardSeconds) {
		int alightOfDay = Math.floorMod(alightSeconds, 86400);
		int boardOfDay = Math.floorMod(boardSeconds, 86400);
		boolean isNight = (alightOfDay >= 21 * 3600 || alightOfDay < 7 * 3600)
			|| (boardOfDay >= 21 * 3600 || boardOfDay < 7 * 3600);
		return isNight ? 3600 : 1800;
	}

	static int calculateJourneyPenalty(int elapsedSeconds, int limitSeconds) {
		if (elapsedSeconds > limitSeconds) {
			return 600;
		}
		if (limitSeconds == 1800 && elapsedSeconds > 18 * 60) {
			return 300;
		}
		return 0;
	}

	private enum JourneyAccessProfile {
		STANDARD(5),
		SLOW(0),
		NO_STAIRS(5),
		STEP_FREE(2);

		private final int index;

		JourneyAccessProfile(int index) {
			this.index = index;
		}

		private int profileBit(ConstraintMode constraintMode) {
			return 1 << (index * ConstraintMode.values().length + constraintMode.ordinal());
		}
	}

	public static record OutOfStationFootpath(
		int fromStation,
		int fromLine,
		int toStation,
		int toLine,
		int[] candidateTransitions
	) {
		public OutOfStationFootpath {
			candidateTransitions = candidateTransitions == null ? new int[0] : candidateTransitions.clone();
		}

		@Override
		public int[] candidateTransitions() {
			return candidateTransitions.clone();
		}

		int[] candidateTransitionsDirect() {
			return candidateTransitions;
		}

		@Override
		public boolean equals(Object obj) {
			if (this == obj) return true;
			if (!(obj instanceof OutOfStationFootpath other)) return false;
			return fromStation == other.fromStation
				&& fromLine == other.fromLine
				&& toStation == other.toStation
				&& toLine == other.toLine
				&& Arrays.equals(candidateTransitions, other.candidateTransitions);
		}

		@Override
		public int hashCode() {
			int result = Objects.hash(fromStation, fromLine, toStation, toLine);
			result = 31 * result + Arrays.hashCode(candidateTransitions);
			return result;
		}

		@Override
		public String toString() {
			return "OutOfStationFootpath[fromStation=" + fromStation
				+ ", fromLine=" + fromLine
				+ ", toStation=" + toStation
				+ ", toLine=" + toLine
				+ ", candidateTransitions=" + Arrays.toString(candidateTransitions) + "]";
		}
	}

	/**
	 * Lock-free, bounded workspace pool for {@link RaptorScanWorkspace}.
	 *
	 * <p>Under Virtual Threads, {@link ThreadLocal} storage leads to per-request workspace allocations
	 * (~28MB per request for Seoul Metro topology) and severe GC churn because virtual threads are
	 * ephemeral and discarded after task completion. This pool decouples workspace lifecycle from
	 * thread lifecycle, allowing virtual threads to borrow pre-allocated workspaces, reuse memory,
	 * and return them safely.</p>
	 */
	public static final class ScanWorkspacePool {

		static final int MAX_POOL_SIZE = 32;
		private static final int DEFAULT_MAX_IDLE_WORKSPACES =
			Math.min(MAX_POOL_SIZE, Math.max(16, Runtime.getRuntime().availableProcessors() * 2));

		private static final class SharedHolder {
			private static final ScanWorkspacePool INSTANCE = new ScanWorkspacePool(DEFAULT_MAX_IDLE_WORKSPACES);
		}

		private final int maxIdleWorkspaces;
		private final AtomicReferenceArray<RaptorScanWorkspace> slots;
		private final AtomicInteger totalAllocated = new AtomicInteger();

		public static ScanWorkspacePool shared() {
			return SharedHolder.INSTANCE;
		}

		public ScanWorkspacePool() {
			this(DEFAULT_MAX_IDLE_WORKSPACES);
		}

		public ScanWorkspacePool(int maxIdleWorkspaces) {
			if (maxIdleWorkspaces <= 0) {
				throw new IllegalArgumentException("maxIdleWorkspaces must be positive: " + maxIdleWorkspaces);
			}
			this.maxIdleWorkspaces = Math.min(MAX_POOL_SIZE, maxIdleWorkspaces);
			this.slots = new AtomicReferenceArray<>(this.maxIdleWorkspaces);
		}

		RaptorScanWorkspace acquire() {
			int len = slots.length();
			int start = slotHint(len);
			for (int i = 0; i < len; i += 1) {
				int idx = (start + i) % len;
				if (slots.get(idx) != null) {
					RaptorScanWorkspace workspace = slots.getAndSet(idx, null);
					if (workspace != null) {
						return workspace;
					}
				}
			}
			totalAllocated.incrementAndGet();
			return new RaptorScanWorkspace();
		}

		void release(RaptorScanWorkspace workspace) {
			if (workspace == null) {
				return;
			}
			int len = slots.length();
			int start = slotHint(len);
			for (int pass = 0; pass < 2; pass += 1) {
				boolean sawContention = false;
				for (int i = 0; i < len; i += 1) {
					int idx = (start + i) % len;
					if (slots.get(idx) == null) {
						if (slots.compareAndSet(idx, null, workspace)) {
							return;
						}
						sawContention = true;
					}
				}
				if (!sawContention) {
					return;
				}
			}
		}

		private static int slotHint(int len) {
			long tid = Thread.currentThread().threadId();
			int hash = (int) (tid ^ (tid >>> 32));
			return (hash & 0x7FFF_FFFF) % len;
		}

		public int idleCount() {
			int count = 0;
			int len = slots.length();
			for (int i = 0; i < len; i += 1) {
				if (slots.get(i) != null) {
					count += 1;
				}
			}
			return count;
		}

		public int maxIdleWorkspaces() {
			return maxIdleWorkspaces;
		}

		public int totalAllocated() {
			return totalAllocated.get();
		}
	}

	/** #469: {@code stairFreeStatus}는 결과가 있을 때만 있다(결과가 없으면 null). */
	record JourneyPlan(List<JourneyItinerary> itineraries, ScanMetrics scanMetrics,
		JourneyRequestMeasurement.RouteObservation measurementObservation,
		JourneyAlternatives.StairFreeStatus stairFreeStatus) {
		JourneyPlan {
			itineraries = List.copyOf(itineraries);
			scanMetrics = Objects.requireNonNull(scanMetrics, "scanMetrics");
			if (itineraries.isEmpty() != (stairFreeStatus == null)) {
				throw new IllegalArgumentException("stairFreeStatus must be present exactly when itineraries exist");
			}
		}
	}

	public enum RoutePersona {
		FASTEST,
		STEP_FREE,
		MIN_WALK,
		RELAXED_SLACK
	}

	record JourneyItinerary(
		LocalDate serviceDate,
		Instant plannedDepartureTime,
		Instant plannedArrivalTime,
		Instant realtimeDepartureTime,
		Instant realtimeArrivalTime,
		JourneyProfileRaptorPort.ItineraryMetrics metrics,
		List<JourneyLegProjection> legs,
		RoutePersona persona,
		Set<JourneyAlternatives.Category> alternativeCategories,
		boolean unconfirmedStairFreeTransfer
	) {
		JourneyItinerary {
			metrics = Objects.requireNonNull(metrics, "metrics");
			legs = List.copyOf(legs);
			alternativeCategories = alternativeCategories == null ? null : Set.copyOf(alternativeCategories);
		}

		JourneyItinerary(
			LocalDate serviceDate,
			Instant plannedDepartureTime,
			Instant plannedArrivalTime,
			Instant realtimeDepartureTime,
			Instant realtimeArrivalTime,
			JourneyProfileRaptorPort.ItineraryMetrics metrics,
			List<JourneyLegProjection> legs
		) {
			this(serviceDate, plannedDepartureTime, plannedArrivalTime, realtimeDepartureTime, realtimeArrivalTime, metrics, legs,
				null, null, false);
		}

		JourneyItinerary withPersona(RoutePersona newPersona) {
			return new JourneyItinerary(
				serviceDate, plannedDepartureTime, plannedArrivalTime, realtimeDepartureTime, realtimeArrivalTime,
				metrics, legs, newPersona, alternativeCategories, unconfirmedStairFreeTransfer
			);
		}

		/**
		 * #469: 결과 구성에서 이 여정이 대표하는 묶음과, 계단 환승에 근거 없는 계단 없는 동선이 있는지. 구성 전 여정의
		 * 묶음은 null이다.
		 */
		JourneyItinerary withComposition(
			Set<JourneyAlternatives.Category> categories, boolean unconfirmedStairFree
		) {
			return new JourneyItinerary(
				serviceDate, plannedDepartureTime, plannedArrivalTime, realtimeDepartureTime, realtimeArrivalTime,
				metrics, legs, persona, Objects.requireNonNull(categories, "categories"), unconfirmedStairFree
			);
		}

		/** 환승 동선에 계단이 없는지(환승 없는 여정은 계단 없음). */
		boolean stairFree() {
			return legs.stream().noneMatch(leg -> leg instanceof JourneyAccessProjection access && access.includesStairs());
		}

		/** #457: 여정 내 모든 환승 구간의 결정론적 환승 여유 위험도 목록(승차 순서). */
		List<TransferConnectionRisk> transferConnectionRisks() {
			return legs.stream()
				.filter(JourneyAccessProjection.class::isInstance)
				.map(JourneyAccessProjection.class::cast)
				.map(JourneyAccessProjection::connectionRisk)
				.filter(Objects::nonNull)
				.toList();
		}

		/** #457: 여정 내 환승 구간 중 가장 위험도가 높은 환승 위험도(환승이 없으면 {@code null}). */
		TransferConnectionRisk highestTransferConnectionRisk() {
			return transferConnectionRisks().stream()
				.min(TransferConnectionRisk.RISK_DESCENDING)
				.orElse(null);
		}
	}

	sealed interface JourneyLegProjection permits JourneyAccessProjection, JourneyRideProjection {
	}

	/** #454: 승강장 기준 여정의 이동 구간은 승차 사이의 환승뿐이다. 진입·하차 구간은 만들지 않는다. */
	enum JourneyAccessKind {
		TRANSFER
	}

	record JourneyAccessProjection(
		JourneyAccessKind kind,
		String fromStationId,
		String toStationId,
		int durationSeconds,
		int distanceMeters,
		boolean includesStairs,
		boolean verified,
		String verificationStatus,
		String transferType,
		Boolean farePenaltyApplies,
		Integer transferLimitMinutes,
		boolean stairAccessUnconfirmed,
		TransferConnectionRisk connectionRisk,
		List<AlightingCarDoor> fastTransferCarDoors
	) implements JourneyLegProjection {
		JourneyAccessProjection {
			if (stairAccessUnconfirmed && !includesStairs) {
				throw new IllegalArgumentException("unconfirmed stair access must be reported as includesStairs");
			}
			fastTransferCarDoors = List.copyOf(Objects.requireNonNullElse(fastTransferCarDoors, List.of()));
			for (AlightingCarDoor door : fastTransferCarDoors) {
				if (!TARGET_FACILITY_TRANSFER.equals(door.targetFacilityType())) {
					throw new IllegalArgumentException("fastTransferCarDoors must only contain TRANSFER hints");
				}
			}
		}

		JourneyAccessProjection(
			JourneyAccessKind kind,
			String fromStationId,
			String toStationId,
			int durationSeconds,
			int distanceMeters,
			boolean includesStairs,
			boolean verified,
			String verificationStatus,
			String transferType,
			Boolean farePenaltyApplies,
			Integer transferLimitMinutes,
			boolean stairAccessUnconfirmed
		) {
			this(kind, fromStationId, toStationId, durationSeconds, distanceMeters, includesStairs, verified,
				verificationStatus, transferType, farePenaltyApplies, transferLimitMinutes, stairAccessUnconfirmed,
				null, List.of());
		}

		/** 계단 접근 상태를 확정으로 다루는 생성자(계단 없음 확정 또는 계단 확정). 미확정 동선은 마지막 인자로 명시한다. */
		JourneyAccessProjection(
			JourneyAccessKind kind,
			String fromStationId,
			String toStationId,
			int durationSeconds,
			int distanceMeters,
			boolean includesStairs,
			boolean verified,
			String verificationStatus,
			String transferType,
			Boolean farePenaltyApplies,
			Integer transferLimitMinutes
		) {
			this(kind, fromStationId, toStationId, durationSeconds, distanceMeters, includesStairs, verified,
				verificationStatus, transferType, farePenaltyApplies, transferLimitMinutes, false);
		}

		JourneyAccessProjection(
			JourneyAccessKind kind,
			String fromStationId,
			String toStationId,
			int durationSeconds,
			int distanceMeters,
			boolean includesStairs,
			boolean verified,
			String verificationStatus
		) {
			this(kind, fromStationId, toStationId, durationSeconds, distanceMeters, includesStairs, verified,
				verificationStatus, null, null, null);
		}
	}

	public record AlightingCarDoor(int carNumber, int doorNumber, String targetFacilityType) {
		public AlightingCarDoor {
			if (carNumber < 1 || carNumber > 10) {
				throw new IllegalArgumentException("carNumber must be between 1 and 10");
			}
			if (doorNumber < 1 || doorNumber > 4) {
				throw new IllegalArgumentException("doorNumber must be between 1 and 4");
			}
			Objects.requireNonNull(targetFacilityType, "targetFacilityType");
		}
	}

	public record JourneyStopProjection(
		String stationId,
		Instant plannedArrivalTime,
		Instant plannedDepartureTime,
		Instant realtimeArrivalTime,
		Instant realtimeDepartureTime
	) {
	}

	record JourneyRideProjection(
		String lineId,
		String tripId,
		String directionStationId,
		String fromStationId,
		String toStationId,
		String servicePattern,
		Instant plannedDepartureTime,
		Instant plannedArrivalTime,
		Instant realtimeDepartureTime,
		Instant realtimeArrivalTime,
		List<JourneyStopProjection> stops,
		List<AlightingCarDoor> alightingCarDoors,
		List<PlatformGap> boardingPlatformGaps,
		List<PlatformGap> alightingPlatformGaps,
		String serviceClass
	) implements JourneyLegProjection {
		public JourneyRideProjection {
			alightingCarDoors = alightingCarDoors == null ? List.of() : List.copyOf(alightingCarDoors);
			boardingPlatformGaps = boardingPlatformGaps == null ? List.of() : List.copyOf(boardingPlatformGaps);
			alightingPlatformGaps = alightingPlatformGaps == null ? List.of() : List.copyOf(alightingPlatformGaps);
			serviceClass = serviceClass == null || serviceClass.isBlank() ? "SUBWAY" : serviceClass;
		}
	}
}
