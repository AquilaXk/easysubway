package com.easysubway.route.application.service;

import com.easysubway.journey.application.JourneyProfileResourcePolicy;
import com.easysubway.journey.application.ServiceDayResolver;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitStopTime;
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
		RaptorTimetableModels.ScheduledTrip scheduledTrip,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		DatedScheduledTrip {
			serviceDate = Objects.requireNonNull(serviceDate, "serviceDate");
			scheduledTrip = Objects.requireNonNull(scheduledTrip, "scheduledTrip");
			realtimeOverlay = Objects.requireNonNull(realtimeOverlay, "realtimeOverlay");
		}

		int index() { return scheduledTrip.index(); }
		List<TransitStopTime> stopTimes() { return scheduledTrip.stopTimes(); }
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
	 * #461: 질의 서비스일 범위의 활성 운행. 패턴별 열차는 탐색이 그 패턴을 처음 볼 때만 펼친다(전 열차 사전 복사 없음).
	 * 시각은 질의 서비스일 0시 기준 초다.
	 */
	static final class ReverseTrips {
		private final List<DateBlock> blocks;
		private final LocalDate anchorServiceDate;
		private final ReverseLimitTracker limits;
		/** 패턴 번호로 바로 찾는 질의 단위 캐시(#462). 처음 보는 패턴만 펼친다. */
		private final ReversePatternTrips[] byPattern;
		private final Map<RaptorRealtimeOverlay, Integer> groupByOverlay =
			new IdentityHashMap<>();
		private final Map<BitSet, Integer> groupByBlockedTransitions = new HashMap<>();

		private ReverseTrips(
			List<DateBlock> blocks, LocalDate anchorServiceDate, ReverseLimitTracker limits, int patternCount
		) {
			this.blocks = List.copyOf(blocks);
			this.anchorServiceDate = anchorServiceDate;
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
			return blocks.stream().map(DateBlock::realtimeOverlay).toList();
		}

		/** 한 패턴의 날짜별 열차. 펼친 열차마다 작업량 1이다. */
		ReversePatternTrips pattern(int pattern) {
			ReversePatternTrips cached = byPattern[pattern];
			if (cached != null) return cached;
			List<DatedScheduledTrip> datedTrips = new ArrayList<>();
			List<Integer> offsets = new ArrayList<>();
			int[] starts = new int[blocks.size()];
			boolean[] ordered = new boolean[blocks.size()];
			RaptorRealtimeOverlay[] blockOverlays =
				new RaptorRealtimeOverlay[blocks.size()];
			for (int index = 0; index < blocks.size(); index += 1) {
				DateBlock block = blocks.get(index);
				starts[index] = datedTrips.size();
				ordered[index] = !block.realtimeOverlay().affectsPattern(pattern);
				blockOverlays[index] = block.realtimeOverlay();
				int offset = serviceDateOffsetSeconds(anchorServiceDate, block.serviceDate());
				for (RaptorTimetableModels.ScheduledTrip trip : block.activeServiceDay().tripsByPattern(pattern)) {
					limits.consumeWork();
					datedTrips.add(new DatedScheduledTrip(block.serviceDate(), trip, block.realtimeOverlay()));
					offsets.add(offset);
				}
			}
			ReversePatternTrips value = new ReversePatternTrips(datedTrips,
				offsets.stream().mapToInt(Integer::intValue).toArray(), starts, ordered, blockOverlays);
			byPattern[pattern] = value;
			return value;
		}
	}

	/**
	 * 한 패턴의 날짜별 열차 묶음. 묶음 i는 {@code blockStarts[i]}부터 다음 묶음 시작 전까지다. 실시간 변경이 닿지 않은
	 * 묶음은 정차역마다 도착·출발이 줄지 않는다(비추월 패턴)라서 이분 탐색과 조기 종료를 쓴다.
	 */
	static final class ReversePatternTrips {
		private final List<DatedScheduledTrip> trips;
		private final int[] offsets;
		private final int[] blockStarts;
		private final boolean[] ordered;
		private final RaptorRealtimeOverlay[] overlays;

		private ReversePatternTrips(
			List<DatedScheduledTrip> trips,
			int[] offsets,
			int[] blockStarts,
			boolean[] ordered,
			RaptorRealtimeOverlay[] overlays
		) {
			this.trips = List.copyOf(trips);
			this.offsets = offsets;
			this.blockStarts = blockStarts;
			this.ordered = ordered;
			this.overlays = overlays;
		}

		boolean isEmpty() { return trips.isEmpty(); }
		DatedScheduledTrip first() { return trips.getFirst(); }
		DatedScheduledTrip trip(int index) { return trips.get(index); }
		int blockCount() { return blockStarts.length; }
		int blockStart(int block) { return blockStarts[block]; }
		int blockEnd(int block) { return block + 1 < blockStarts.length ? blockStarts[block + 1] : trips.size(); }
		boolean ordered(int block) { return ordered[block]; }
		RaptorRealtimeOverlay overlay(int block) { return overlays[block]; }

		int arrivalSeconds(int index, int stop) {
			DatedScheduledTrip trip = trips.get(index);
			return Math.addExact(offsets[index], trip.realtimeOverlay().arrivalSeconds(trip.scheduledTrip(), stop));
		}

		int departureSeconds(int index, int stop) {
			DatedScheduledTrip trip = trips.get(index);
			return Math.addExact(offsets[index], trip.realtimeOverlay().departureSeconds(trip.scheduledTrip(), stop));
		}

		/** 순서가 보장된 [start, end)에서 stop 도착이 limit 이하인 마지막 열차. 없으면 start - 1. */
		int lastArrivingAtOrBefore(int start, int end, int stop, long limit) {
			int low = start;
			int high = end;
			while (low < high) {
				int middle = (low + high) >>> 1;
				if (arrivalSeconds(middle, stop) <= limit) low = middle + 1;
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
