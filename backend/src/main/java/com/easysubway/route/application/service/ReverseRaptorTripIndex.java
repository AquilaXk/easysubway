package com.easysubway.route.application.service;

import com.easysubway.journey.application.JourneyProfileResourcePolicy;
import com.easysubway.journey.application.ServiceDayResolver;
import com.easysubway.route.application.service.RaptorActiveServiceDay.PatternTripTable;
import com.easysubway.route.application.service.RaptorTimetableModels.ScheduledTrip;
import com.easysubway.route.application.service.ReverseTimetableRaptorPlanner.PlanningLimit;
import com.easysubway.route.application.service.ReverseTimetableRaptorPlanner.ReversePlanningLimitException;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.BitSet;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.BooleanSupplier;
import java.util.function.Function;

final class ReverseRaptorTripIndex {

	private ReverseRaptorTripIndex() {
	}

	static int serviceDateOffsetSeconds(LocalDate anchorServiceDate, LocalDate serviceDate) {
		return Math.toIntExact(Duration.between(
			anchorServiceDate.atStartOfDay(ServiceDayResolver.ZONE),
			serviceDate.atStartOfDay(ServiceDayResolver.ZONE)).toSeconds());
	}

	record DatedScheduledTrip(
		LocalDate serviceDate,
		ScheduledTrip scheduledTrip,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		DatedScheduledTrip {
			serviceDate = Objects.requireNonNull(serviceDate, "serviceDate");
			scheduledTrip = Objects.requireNonNull(scheduledTrip, "scheduledTrip");
			realtimeOverlay = Objects.requireNonNull(realtimeOverlay, "realtimeOverlay");
		}

		int index() { return scheduledTrip.index(); }
		String stationId(int stopIndex) { return scheduledTrip.stationId(stopIndex); }
		String lastStationId() { return scheduledTrip.lastStationId(); }
		int departureSeconds(int stopIndex) { return scheduledTrip.departureSeconds(stopIndex); }
		int arrivalSeconds(int stopIndex) { return scheduledTrip.arrivalSeconds(stopIndex); }
		boolean allowsPickup(int stopIndex) { return scheduledTrip.allowsPickup(stopIndex); }
		boolean allowsDropOff(int stopIndex) { return scheduledTrip.allowsDropOff(stopIndex); }
	}

	private record DateBlock(
		LocalDate serviceDate,
		RaptorActiveServiceDay activeServiceDay,
		RaptorRealtimeOverlay realtimeOverlay
	) {
	}

	/**
	 * #461: 질의 서비스일 범위의 활성 운행. 패턴별 열차는 탐색이 그 패턴을 처음 볼 때만 준비한다(열차별 래퍼 복사 없음).
	 * 시각은 질의 서비스일 0시 기준 초다.
	 */
	static final class ReverseTrips {
		private final List<DateBlock> blocks;
		private final LocalDate[] blockDates;
		private final RaptorRealtimeOverlay[] blockOverlays;
		private final int[] blockOffsets;
		private final ReverseLimitTracker limits;
		/** 패턴 번호로 바로 찾는 질의 단위 캐시(#462). 처음 보는 패턴만 준비한다. */
		private final ReversePatternTrips[] byPattern;
		private final Map<RaptorRealtimeOverlay, Integer> groupByOverlay =
			new IdentityHashMap<>();
		private final Map<BitSet, Integer> groupByBlockedTransitions = new HashMap<>();

		private ReverseTrips(
			List<DateBlock> blocks, LocalDate anchorServiceDate, ReverseLimitTracker limits, int patternCount
		) {
			this.blocks = List.copyOf(blocks);
			int count = this.blocks.size();
			this.blockDates = new LocalDate[count];
			this.blockOverlays = new RaptorRealtimeOverlay[count];
			this.blockOffsets = new int[count];
			for (int i = 0; i < count; i += 1) {
				DateBlock block = this.blocks.get(i);
				this.blockDates[i] = block.serviceDate();
				this.blockOverlays[i] = block.realtimeOverlay();
				this.blockOffsets[i] = serviceDateOffsetSeconds(anchorServiceDate, block.serviceDate());
			}
			this.limits = limits;
			this.byPattern = new ReversePatternTrips[patternCount];
		}

		/** 취소되면 null이다. */
		static ReverseTrips of(
			LocalDate anchorServiceDate,
			LocalDate firstServiceDate,
			LocalDate lastServiceDate,
			Function<LocalDate, RaptorActiveServiceDay> activeDays,
			Function<LocalDate, RaptorRealtimeOverlay> overlays,
			ReverseLimitTracker limits,
			BooleanSupplier cancelled
		) {
			List<DateBlock> blocks = new ArrayList<>();
			int patternCount = 0;
			for (LocalDate serviceDate = firstServiceDate; !serviceDate.isAfter(lastServiceDate);
				serviceDate = serviceDate.plusDays(1)) {
				if (cancelled.getAsBoolean()) return null;
				limits.consumeWork();
				RaptorActiveServiceDay activeServiceDay = activeDays.apply(serviceDate);
				patternCount = activeServiceDay.patternCount();
				if (activeServiceDay.routePatternTripLinkCount() == 0) continue;
				blocks.add(new DateBlock(serviceDate, activeServiceDay,
					Objects.requireNonNull(overlays.apply(serviceDate), "realtime overlay must not be null")));
			}
			return new ReverseTrips(blocks, anchorServiceDate, limits, patternCount);
		}

		boolean noActiveService() {
			return blocks.isEmpty();
		}

		/** overlay가 막는 전환 집합의 번호. 집합 내용이 같으면 overlay가 달라도 같은 번호다. */
		int blockedGroup(RaptorRealtimeOverlay overlay) {
			Integer known = groupByOverlay.get(overlay);
			if (known != null) return known;
			BitSet blocked = overlay.blockedTransitionsCopy();
			Integer group = groupByBlockedTransitions.get(blocked);
			if (group == null) {
				group = groupByBlockedTransitions.size();
				groupByBlockedTransitions.put(blocked, group);
			}
			groupByOverlay.put(overlay, group);
			return group;
		}

		List<RaptorRealtimeOverlay> overlays() {
			return List.of(blockOverlays);
		}

		/** 한 패턴의 날짜별 열차 묶음. 열차마다 작업량 1이다. */
		@SuppressWarnings("unchecked")
		ReversePatternTrips pattern(int pattern) {
			ReversePatternTrips cached = byPattern[pattern];
			if (cached != null) return cached;
			int count = blocks.size();
			List<ScheduledTrip>[] bTrips = new List[count];
			PatternTripTable[] bTables = new PatternTripTable[count];
			boolean[] ordered = new boolean[count];
			ScheduledTrip first = null;
			int total = 0;
			for (int index = 0; index < count; index += 1) {
				DateBlock block = blocks.get(index);
				List<ScheduledTrip> pTrips = block.activeServiceDay().tripsByPattern(pattern);
				bTrips[index] = pTrips;
				boolean isOrdered = !block.realtimeOverlay().affectsPattern(pattern);
				ordered[index] = isOrdered;
				int size = pTrips.size();
				if (size > 0) {
					if (first == null) {
						first = pTrips.getFirst();
					}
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
			ReversePatternTrips value = new ReversePatternTrips(
				bTrips, bTables, blockDates, blockOverlays, blockOffsets, ordered, first, total);
			byPattern[pattern] = value;
			return value;
		}
	}

	/**
	 * 한 패턴의 날짜별 열차 묶음. 블록별 원시 테이블·메타데이터를 공유해 래퍼 할당을 없애고,
	 * 실시간 변경이 닿지 않은 묶음은 평탄 테이블 이분 탐색과 조기 종료를 쓴다.
	 */
	static final class ReversePatternTrips {
		private final List<ScheduledTrip>[] blockTrips;
		private final PatternTripTable[] blockTables;
		private final LocalDate[] blockDates;
		private final RaptorRealtimeOverlay[] blockOverlays;
		private final int[] blockOffsets;
		private final boolean[] ordered;
		private final ScheduledTrip firstTrip;
		private final int totalTrips;

		private ReversePatternTrips(
			List<ScheduledTrip>[] blockTrips,
			PatternTripTable[] blockTables,
			LocalDate[] blockDates,
			RaptorRealtimeOverlay[] blockOverlays,
			int[] blockOffsets,
			boolean[] ordered,
			ScheduledTrip firstTrip,
			int totalTrips
		) {
			this.blockTrips = blockTrips;
			this.blockTables = blockTables;
			this.blockDates = blockDates;
			this.blockOverlays = blockOverlays;
			this.blockOffsets = blockOffsets;
			this.ordered = ordered;
			this.firstTrip = firstTrip;
			this.totalTrips = totalTrips;
		}

		boolean isEmpty() { return totalTrips == 0; }
		ScheduledTrip first() { return firstTrip; }
		int blockCount() { return blockTrips.length; }
		int blockLength(int block) { return blockTrips[block].size(); }
		boolean ordered(int block) { return ordered[block]; }
		LocalDate serviceDate(int block) { return blockDates[block]; }
		RaptorRealtimeOverlay overlay(int block) { return blockOverlays[block]; }
		ScheduledTrip scheduledTrip(int block, int localIndex) { return blockTrips[block].get(localIndex); }

		boolean cancelled(int block, int localIndex) {
			return !ordered[block] && blockOverlays[block].cancelled(blockTrips[block].get(localIndex));
		}

		boolean isExpress(int block, int localIndex) {
			return "EXPRESS".equals(blockTrips[block].get(localIndex).trip().servicePattern());
		}

		boolean allowsPickup(int block, int localIndex, int stop) {
			PatternTripTable table = blockTables[block];
			return table != null
				? table.allowsPickup(stop, localIndex)
				: blockTrips[block].get(localIndex).allowsPickup(stop);
		}

		int arrivalSeconds(int block, int localIndex, int stop) {
			PatternTripTable table = blockTables[block];
			int raw = table != null
				? table.arrivalSeconds(stop, localIndex)
				: blockOverlays[block].arrivalSeconds(blockTrips[block].get(localIndex), stop);
			return Math.addExact(blockOffsets[block], raw);
		}

		int departureSeconds(int block, int localIndex, int stop) {
			PatternTripTable table = blockTables[block];
			int raw = table != null
				? table.departureSeconds(stop, localIndex)
				: blockOverlays[block].departureSeconds(blockTrips[block].get(localIndex), stop);
			return Math.addExact(blockOffsets[block], raw);
		}

		DatedScheduledTrip materializeTrip(int block, int localIndex) {
			return new DatedScheduledTrip(
				blockDates[block], blockTrips[block].get(localIndex), blockOverlays[block]);
		}

		/** 순서가 보장된 블록에서 stop 도착이 limit 이하인 마지막 열차 인덱스. 없으면 -1. */
		int lastArrivingAtOrBefore(int block, int stop, long limit) {
			PatternTripTable table = blockTables[block];
			int offset = blockOffsets[block];
			int low = 0;
			int high = blockTrips[block].size();
			while (low < high) {
				int middle = (low + high) >>> 1;
				long arr = (long) offset + table.arrivalSeconds(stop, middle);
				if (arr <= limit) low = middle + 1;
				else high = middle;
			}
			return low - 1;
		}
	}

	static final class ReverseLimitTracker {
		private final JourneyProfileResourcePolicy.ProfilePlanningLimits limits;
		private long work;
		private final JourneyProfilePruningObservationAccumulator observations;

		ReverseLimitTracker(
			JourneyProfileResourcePolicy.ProfilePlanningLimits limits,
			JourneyProfilePruningObservationAccumulator observations
		) {
			this.limits = Objects.requireNonNull(limits, "limits");
			this.observations = observations;
		}

		void consumeWork() {
			work = Math.addExact(work, 1L);
			if (observations != null) observations.consumeWork();
			if (work > limits.maxEstimatedWork()) {
				throw new ReversePlanningLimitException(PlanningLimit.MAX_ESTIMATED_WORK, work, limits.maxEstimatedWork());
			}
		}

		int maxDestinationProfileLabels() { return limits.maxDestinationProfileLabels(); }
		void count(String ruleId) { if (observations != null) observations.increment(ruleId); }
		void observeDestinationLabels(int labels) { if (observations != null) observations.observeDestinationLabels(labels); }
		void observeStateLabels(int labels) { if (observations != null) observations.observeStateLabels(labels); }
		int maxLabelsPerState() { return limits.maxLabelsPerState(); }
	}
}
