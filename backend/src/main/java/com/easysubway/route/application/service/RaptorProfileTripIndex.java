package com.easysubway.route.application.service;

import com.easysubway.journey.application.JourneyProfileResourcePolicy;
import com.easysubway.route.application.service.RaptorActiveServiceDay.PatternTripTable;
import com.easysubway.route.application.service.RaptorTimetableModels.ProfilePlanningLimit;
import com.easysubway.route.application.service.RaptorTimetableModels.ProfilePlanningLimitException;
import com.easysubway.route.application.service.RaptorTimetableModels.ScheduledTrip;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.SERVICE_ZONE;
import java.time.Duration;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;

final class RaptorProfileTripIndex {

	private RaptorProfileTripIndex() {}

	static final class ProfileLimitTracker {
		private final JourneyProfileResourcePolicy.ProfilePlanningLimits limits;
		private final JourneyProfilePruningObservationAccumulator observations;
		private long work;
		int breakpoints;

		ProfileLimitTracker(JourneyProfileResourcePolicy.ProfilePlanningLimits limits,
			JourneyProfilePruningObservationAccumulator observations) {
			this.limits = Objects.requireNonNull(limits, "limits");
			this.observations = observations;
		}

		void reserveBreakpoints(int additional) {
			breakpoints = Math.addExact(breakpoints, additional);
			if (observations != null) observations.reserveProfileBreakpoints(additional);
			if (breakpoints > limits.maxProfileBreakpoints()) {
				throw new ProfilePlanningLimitException(ProfilePlanningLimit.MAX_PROFILE_BREAKPOINTS,
					breakpoints, limits.maxProfileBreakpoints());
			}
		}

		void consumeWork() {
			work = Math.addExact(work, 1L);
			if (observations != null) observations.consumeWork();
			if (work > limits.maxEstimatedWork()) {
				throw new ProfilePlanningLimitException(ProfilePlanningLimit.MAX_ESTIMATED_WORK,
					work, limits.maxEstimatedWork());
			}
		}

		int maxLabelsPerState() {
			return limits.maxLabelsPerState();
		}

		int maxDestinationProfileLabels() {
			return limits.maxDestinationProfileLabels();
		}

		void count(String ruleId) {
			if (observations != null) observations.increment(ruleId);
		}

		void observeStateLabels(int labels) {
			if (observations != null) observations.observeStateLabels(labels);
		}

		void observeDestinationLabels(int labels) {
			if (observations != null) observations.observeDestinationLabels(labels);
		}
	}

	/** 원본 운행일·실시간 관측을 보존하고 준비시각 기준 좌표로만 탐색한다. */
	record ProfileDatedTripOccurrences(List<ProfileServiceDateBlock> blocks) {
		ProfileDatedTripView forReadinessAnchor(LocalDate anchorDate, ProfileLimitTracker limits, int patternCount) {
			return new ProfileDatedTripView(blocks, anchorDate, limits, patternCount);
		}
	}

	/** 한 원본 운행일의 활성 운행. 패턴 안에서는 정류장마다 출발·도착이 줄지 않는다(비추월 묶음). */
	record ProfileServiceDateBlock(
		LocalDate nativeServiceDate,
		RaptorActiveServiceDay activeServiceDay,
		RaptorRealtimeOverlay realtimeOverlay
	) {
	}

	record ProfileDatedTrip(
		LocalDate nativeServiceDate,
		ScheduledTrip scheduledTrip,
		RaptorRealtimeOverlay realtimeOverlay,
		int readinessOffsetSeconds
	) {
	}

	/**
	 * 한 패턴의 날짜별 열차 묶음. 블록별 원시 테이블·메타데이터를 공유해 패턴 펼침 시 열차별 래퍼 할당을 없앤다.
	 * {@code ordered[i]}가 참이면 그 묶음은 시각 순서가 보장되어(실시간 변경 없음) 평탄 테이블 이분 탐색과 조기 종료를 쓴다.
	 */
	static final class ProfilePatternTrips {
		private final List<ScheduledTrip>[] blockTrips;
		private final PatternTripTable[] blockTables;
		private final LocalDate[] blockDates;
		private final RaptorRealtimeOverlay[] blockOverlays;
		private final int[] blockOffsets;
		private final boolean[] ordered;
		private final int totalTrips;

		ProfilePatternTrips(
			List<ScheduledTrip>[] blockTrips,
			PatternTripTable[] blockTables,
			LocalDate[] blockDates,
			RaptorRealtimeOverlay[] blockOverlays,
			int[] blockOffsets,
			boolean[] ordered,
			int totalTrips
		) {
			this.blockTrips = blockTrips;
			this.blockTables = blockTables;
			this.blockDates = blockDates;
			this.blockOverlays = blockOverlays;
			this.blockOffsets = blockOffsets;
			this.ordered = ordered;
			this.totalTrips = totalTrips;
		}

		boolean isEmpty() {
			return totalTrips == 0;
		}

		int blockCount() {
			return blockTrips.length;
		}

		int blockLength(int block) {
			return blockTrips[block].size();
		}

		boolean ordered(int block) {
			return ordered[block];
		}

		LocalDate nativeServiceDate(int block) {
			return blockDates[block];
		}

		int tripIndex(int block, int localIndex) {
			PatternTripTable table = blockTables[block];
			return table != null ? table.tripIndex(localIndex) : blockTrips[block].get(localIndex).index();
		}

		int departureSeconds(int block, int localIndex, int stopIndex) {
			PatternTripTable table = blockTables[block];
			int raw = table != null
				? table.departureSeconds(stopIndex, localIndex)
				: blockOverlays[block].departureSeconds(blockTrips[block].get(localIndex), stopIndex);
			return Math.addExact(blockOffsets[block], raw);
		}

		int arrivalSeconds(int block, int localIndex, int stopIndex) {
			PatternTripTable table = blockTables[block];
			int raw = table != null
				? table.arrivalSeconds(stopIndex, localIndex)
				: blockOverlays[block].arrivalSeconds(blockTrips[block].get(localIndex), stopIndex);
			return Math.addExact(blockOffsets[block], raw);
		}

		boolean allowsPickup(int block, int localIndex, int stopIndex) {
			PatternTripTable table = blockTables[block];
			return table != null
				? table.allowsPickup(stopIndex, localIndex)
				: blockTrips[block].get(localIndex).allowsPickup(stopIndex);
		}

		boolean allowsDropOff(int block, int localIndex, int stopIndex) {
			PatternTripTable table = blockTables[block];
			return table != null
				? table.allowsDropOff(stopIndex, localIndex)
				: blockTrips[block].get(localIndex).allowsDropOff(stopIndex);
		}

		boolean cancelled(int block, int localIndex) {
			return !ordered[block] && blockOverlays[block].cancelled(blockTrips[block].get(localIndex));
		}

		boolean isExpress(int block, int localIndex) {
			return "EXPRESS".equals(blockTrips[block].get(localIndex).trip().servicePattern());
		}

		int firstDepartingAtOrAfter(int block, int position, int earliest) {
			PatternTripTable table = blockTables[block];
			int offset = blockOffsets[block];
			int low = 0;
			int high = blockTrips[block].size();
			while (low < high) {
				int middle = (low + high) >>> 1;
				long dep = (long) offset + table.departureSeconds(position, middle);
				if (dep < earliest) {
					low = middle + 1;
				} else {
					high = middle;
				}
			}
			return low;
		}

		ProfileDatedTrip materializeTrip(int block, int localIndex) {
			return new ProfileDatedTrip(
				blockDates[block],
				blockTrips[block].get(localIndex),
				blockOverlays[block],
				blockOffsets[block]);
		}
	}

	static final class ProfileDatedTripView {
		private final List<ProfileServiceDateBlock> blocks;
		private final LocalDate[] blockDates;
		private final RaptorRealtimeOverlay[] blockOverlays;
		private final int[] blockOffsets;
		private final ProfileLimitTracker limits;
		/** 패턴 번호로 바로 찾는 질의 단위 캐시(#462). 처음 보는 패턴만 펼친다. */
		private final ProfilePatternTrips[] byPattern;

		ProfileDatedTripView(
			List<ProfileServiceDateBlock> blocks, LocalDate anchorDate, ProfileLimitTracker limits, int patternCount
		) {
			this.blocks = blocks;
			int count = blocks.size();
			this.blockDates = new LocalDate[count];
			this.blockOverlays = new RaptorRealtimeOverlay[count];
			this.blockOffsets = new int[count];
			var anchorStart = anchorDate.atStartOfDay(SERVICE_ZONE);
			for (int i = 0; i < count; i += 1) {
				ProfileServiceDateBlock block = blocks.get(i);
				this.blockDates[i] = block.nativeServiceDate();
				this.blockOverlays[i] = block.realtimeOverlay();
				this.blockOffsets[i] = Math.toIntExact(Duration.between(
					anchorStart, block.nativeServiceDate().atStartOfDay(SERVICE_ZONE)).toSeconds());
			}
			this.limits = limits;
			this.byPattern = new ProfilePatternTrips[patternCount];
		}

		boolean isEmpty() {
			return blocks.isEmpty();
		}

		List<RaptorRealtimeOverlay> overlays() {
			return List.of(blockOverlays);
		}

		/** 탐색이 처음 보는 패턴만 날짜별 열차 묶음으로 준비한다. 열차마다 작업량 1이다. */
		@SuppressWarnings("unchecked")
		ProfilePatternTrips tripsByPattern(int pattern) {
			ProfilePatternTrips cached = byPattern[pattern];
			if (cached != null) return cached;
			int count = blocks.size();
			List<ScheduledTrip>[] bTrips = new List[count];
			PatternTripTable[] bTables = new PatternTripTable[count];
			boolean[] ordered = new boolean[count];
			int total = 0;
			for (int index = 0; index < count; index += 1) {
				ProfileServiceDateBlock block = blocks.get(index);
				List<ScheduledTrip> pTrips = block.activeServiceDay().tripsByPattern(pattern);
				bTrips[index] = pTrips;
				boolean isOrdered = !block.realtimeOverlay().affectsPattern(pattern);
				ordered[index] = isOrdered;
				int size = pTrips.size();
				if (size > 0) {
					if (isOrdered) {
						bTables[index] = block.activeServiceDay().patternTripTable(
							pattern, pTrips.getFirst().stopCount());
					}
					for (int t = 0; t < size; t += 1) {
						limits.consumeWork();
					}
					total += size;
				}
			}
			ProfilePatternTrips value = new ProfilePatternTrips(
				bTrips, bTables, blockDates, blockOverlays, blockOffsets, ordered, total);
			byPattern[pattern] = value;
			return value;
		}

		/** 출발역의 유효 준비 시각 분기점만 중복 제거해 오름차순으로 모은다(래퍼 객체 할당 없음). */
		int[] collectUniqueReadyAtBreakpoints(
			RaptorCompiledTimetable timetable,
			int origin,
			int slackSeconds,
			int earliestReadyAtSeconds,
			int latestReadyAtSeconds
		) {
			int[] raw = new int[16];
			int rawCount = 0;
			raw[rawCount++] = latestReadyAtSeconds;
			for (int packed : timetable.stopOccurrences(origin)) {
				int pattern = packed >>> 16;
				int stopIndex = packed & 0xFFFF;
				ProfilePatternTrips patternTrips = tripsByPattern(pattern);
				if (patternTrips.isEmpty()) {
					continue;
				}
				int blockCount = patternTrips.blockCount();
				for (int block = 0; block < blockCount; block += 1) {
					int len = patternTrips.blockLength(block);
					for (int idx = 0; idx < len; idx += 1) {
						if (patternTrips.cancelled(block, idx)
							|| !patternTrips.allowsPickup(block, idx, stopIndex)) {
							continue;
						}
						int readyAt = patternTrips.departureSeconds(block, idx, stopIndex) - slackSeconds;
						if (readyAt >= earliestReadyAtSeconds && readyAt <= latestReadyAtSeconds) {
							if (rawCount == raw.length) {
								raw = Arrays.copyOf(raw, raw.length << 1);
							}
							raw[rawCount++] = readyAt;
						}
					}
				}
			}
			Arrays.sort(raw, 0, rawCount);
			int uniqueCount = 0;
			for (int i = 0; i < rawCount; i += 1) {
				int value = raw[i];
				if (uniqueCount == 0 || raw[uniqueCount - 1] != value) {
					raw[uniqueCount++] = value;
				}
			}
			return Arrays.copyOf(raw, uniqueCount);
		}
	}
}
