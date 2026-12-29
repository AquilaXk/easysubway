package com.easysubway.route.domain;

import com.easysubway.profile.domain.MobilityType;
import java.util.Objects;

public final class ProfileWalkTimeCalculator {

	/** 임의(휴리스틱) 값: 무단차(STEP_FREE) 환승의 엘리베이터·리프트 대기 시간 가산(60초). */
	private static final int STEP_FREE_FACILITY_WAIT_SECONDS = 60;
	/** 실측·공공 기준 값: 공공 환승 소요시간 산정 기준 보행속도 1.2 m/s(보행 프로필 앵커). */
	public static final int OFFICIAL_ANCHOR_SPEED_METERS_PER_HOUR = 4_320;
	/**
	 * 임의(휴리스틱) 기준 값: 긴 환승 도보 판정 임계값(6분 = 360초). 수도권 검증 환승 297방향의 공식 실측 반영 분포에서
	 * 상위 약 17%(50방향, 21개 대형 환승역)에 해당하며 기존 엔진 환승 기준 상수(360초)와 일치한다.
	 */
	public static final int LONG_TRANSFER_WALK_THRESHOLD_SECONDS = 360;

	private ProfileWalkTimeCalculator() {
	}

	public static boolean isLongTransferWalk(long durationSeconds) {
		return durationSeconds >= LONG_TRANSFER_WALK_THRESHOLD_SECONDS;
	}

	public static WalkTime estimateSeconds(
		int baselineSeconds,
		MobilityPreset preset,
		WalkTimeSource timeSource,
		boolean facilityWaitAlreadyIncluded
	) {
		if (baselineSeconds < 0) {
			throw new IllegalArgumentException("baselineSeconds must not be negative");
		}
		Objects.requireNonNull(preset, "preset must not be null");
		Objects.requireNonNull(timeSource, "timeSource must not be null");

		int seconds = Math.toIntExact(Math.ceilDiv((long) baselineSeconds * preset.speedFactorPercent, 100));
		if (preset == MobilityPreset.STEP_FREE && !facilityWaitAlreadyIncluded) {
			seconds += STEP_FREE_FACILITY_WAIT_SECONDS;
		}
		return new WalkTime(seconds, timeSource, preset);
	}

	public static int journeySeconds(
		int distanceMeters,
		int speedMetersPerHour,
		MobilityPreset mobilityPreset,
		boolean facilityWaitAlreadyIncluded
	) {
		if (distanceMeters <= 0) {
			throw new IllegalArgumentException("distanceMeters must be positive");
		}
		if (speedMetersPerHour <= 0) {
			throw new IllegalArgumentException("speedMetersPerHour must be positive");
		}
		Objects.requireNonNull(mobilityPreset, "mobilityPreset must not be null");
		long seconds = Math.ceilDiv((long) distanceMeters * 3_600L, speedMetersPerHour);
		if (mobilityPreset == MobilityPreset.STEP_FREE && !facilityWaitAlreadyIncluded) {
			seconds = Math.addExact(seconds, STEP_FREE_FACILITY_WAIT_SECONDS);
		}
		return Math.toIntExact(seconds);
	}

	/**
	 * #454·data#876: 거리 없이 공식 실측 소요시간만 있는 검증 환승(서울교통공사 15098252)의 프로필 반영 시간.
	 *
	 * <p>실측 시간이 하한이다. 걸음 속도가 공공 산정 기준 1.2 m/s({@link #OFFICIAL_ANCHOR_SPEED_METERS_PER_HOUR},
	 * 보행 프로필 앵커)보다 느리면 실측 시간 × 1.2 m/s ÷ 걸음 속도로 늘리고(올림), 같거나 빠르면 실측 시간을 그대로 쓴다.
	 * 무단차 프리셋은 거리 환승({@link #journeySeconds})과 같은 시설 대기 시간을 더한다.</p>
	 */
	public static int measuredJourneySeconds(
		int measuredSeconds,
		int speedMetersPerHour,
		MobilityPreset mobilityPreset,
		boolean facilityWaitAlreadyIncluded
	) {
		if (measuredSeconds <= 0) {
			throw new IllegalArgumentException("measuredSeconds must be positive");
		}
		if (speedMetersPerHour <= 0) {
			throw new IllegalArgumentException("speedMetersPerHour must be positive");
		}
		Objects.requireNonNull(mobilityPreset, "mobilityPreset must not be null");
		long seconds = speedMetersPerHour >= OFFICIAL_ANCHOR_SPEED_METERS_PER_HOUR
			? measuredSeconds
			: Math.ceilDiv((long) measuredSeconds * OFFICIAL_ANCHOR_SPEED_METERS_PER_HOUR, speedMetersPerHour);
		if (mobilityPreset == MobilityPreset.STEP_FREE && !facilityWaitAlreadyIncluded) {
			seconds = Math.addExact(seconds, STEP_FREE_FACILITY_WAIT_SECONDS);
		}
		return Math.toIntExact(seconds);
	}

	/**
	 * 검증 환승의 프로필 반영 소요시간.
	 *
	 * <p>{@code measuredDurationPrimary}가 true이면(서울교통공사 15098252 등 공식 실측 소요시간 원천)
	 * 수평 거리({@code distanceMeters})가 함께 실려 있더라도 실측 시간 하한({@link #measuredJourneySeconds})과
	 * 거리 기반 보행 시간({@link #journeySeconds}) 중 큰 값을 쓴다. 그렇지 않으면 기존 규칙대로 거리가 양수면
	 * 거리 ÷ 걸음 속도를, 거리가 0이면 시간 전용 실측 규칙을 적용한다.</p>
	 */
	public static int verifiedTransferSeconds(
		int durationSeconds,
		int distanceMeters,
		boolean measuredDurationPrimary,
		int speedMetersPerHour,
		MobilityPreset mobilityPreset,
		boolean facilityWaitAlreadyIncluded
	) {
		if (durationSeconds < 0) {
			throw new IllegalArgumentException("durationSeconds must not be negative");
		}
		if (distanceMeters < 0) {
			throw new IllegalArgumentException("distanceMeters must not be negative");
		}
		if (distanceMeters <= 0 && durationSeconds <= 0) {
			throw new IllegalArgumentException("distanceMeters or durationSeconds must be positive");
		}
		if (measuredDurationPrimary && durationSeconds > 0) {
			int byDuration = measuredJourneySeconds(
				durationSeconds, speedMetersPerHour, mobilityPreset, facilityWaitAlreadyIncluded);
			int byDistance = distanceMeters > 0
				? journeySeconds(distanceMeters, speedMetersPerHour, mobilityPreset, facilityWaitAlreadyIncluded)
				: 0;
			return Math.max(byDistance, byDuration);
		}
		if (distanceMeters > 0) {
			return journeySeconds(distanceMeters, speedMetersPerHour, mobilityPreset, facilityWaitAlreadyIncluded);
		}
		return measuredJourneySeconds(durationSeconds, speedMetersPerHour, mobilityPreset, facilityWaitAlreadyIncluded);
	}

	public static MobilityPreset presetFor(MobilityType mobilityType) {
		return switch (Objects.requireNonNull(mobilityType, "mobilityType must not be null")) {
			case SENIOR, PREGNANT, TEMPORARY_INJURY -> MobilityPreset.SLOW;
			case LUGGAGE -> MobilityPreset.NO_STAIRS;
			case STROLLER, WHEELCHAIR -> MobilityPreset.STEP_FREE;
		};
	}

	public record WalkTime(int seconds, WalkTimeSource timeSource, MobilityPreset appliedPreset) {
	}

	public enum WalkTimeSource {
		MEASURED_PATHWAY,
		OFFICIAL_BASELINE,
		DISTANCE_ESTIMATE
	}

	public enum MobilityPreset {
		STANDARD(100),
		SLOW(135),
		NO_STAIRS(120),
		STEP_FREE(100);

		private final int speedFactorPercent;

		MobilityPreset(int speedFactorPercent) {
			this.speedFactorPercent = speedFactorPercent;
		}
	}
}
