package com.easysubway.route.application.service;

import com.easysubway.journey.application.JourneyAlternatives;
import com.easysubway.journey.application.JourneyProfileRaptorPort;
import com.easysubway.route.application.port.out.RouteCongestionPort;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyItinerary;
import com.easysubway.route.application.service.RaptorTimetableModels.Label;
import com.easysubway.route.application.service.RaptorTimetableModels.RideLeg;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.RoutePersona;
import com.easysubway.route.application.service.RaptorTimetableModels.ScanInput;
import com.easysubway.route.application.service.RaptorTimetableModels.ScheduledTrip;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.PARETO_LIMIT;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.PLATFORM_BOUNDARY;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.STAIR_ACCESS_STAIRS;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.STAIR_ACCESS_STEP_FREE;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.STAIR_ACCESS_UNCONFIRMED;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.UNREACHED;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.WARNING_STAIRS;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.WARNING_STATE_COUNT;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.calculateJourneyPenalty;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.getTransferLimitSeconds;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;

final class RaptorDestinationComposition {

	private static final Label[] NO_WARNING_ALTERNATIVES = new Label[0];

	private RaptorDestinationComposition() {}

	static List<Label> destinationLabels(
		String destinationStationId,
		RaptorCompiledTimetable timetable,
		RaptorScanWorkspace workspace,
		int destination,
		int startSeconds,
		ScanInput input,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		return destinationLabels(destinationStationId, timetable, workspace, destination, startSeconds,
			input, realtimeOverlay, null, null);
	}

	static List<Label> destinationLabels(
		String destinationStationId,
		RaptorCompiledTimetable timetable,
		RaptorScanWorkspace workspace,
		int destination,
		int startSeconds,
		ScanInput input,
		RaptorRealtimeOverlay realtimeOverlay,
		FareCatalog fareCatalog,
		RouteCongestionPort congestionPort
	) {
		// #2534·#469: 스캔은 경고를 Pareto 차원으로 유지하는데(RaptorScanWorkspace.relax의 경고 부분집합 지배),
		// 추출이 환승 수마다 라벨 1개만 남기면 그 차원이 버려져 "느리지만 무단차"인 대안이 소실된다.
		// 엄격 무단차가 아니면(무단차 선호·표준·느린 걸음) 경고 상태별 최선 후보를 함께 담고
		// 지배 판정은 paretoFront가 일괄 처리한다. 결과 수와 순서는 composeAlternatives가 정한다.
		boolean preserveWarningAlternatives = input.preservesStairAlternatives();
		if (input.usesGeneralizedCost()) {
			return generalizedDestinationLabels(
				destinationStationId, timetable, workspace, startSeconds, input, realtimeOverlay,
				fareCatalog, congestionPort, preserveWarningAlternatives);
		}
		List<Label> labels = new ArrayList<>(PARETO_LIMIT * timetable.lineCount());
		Label[] bestByWarningState = preserveWarningAlternatives
			? new Label[WARNING_STATE_COUNT]
			: NO_WARNING_ALTERNATIVES;
		for (int boardings = 1; boardings <= PARETO_LIMIT; boardings += 1) {
			Label bestForBoardings = null;
			Arrays.fill(bestByWarningState, null);
			int lineOffset = timetable.stationLineOffset(destination);
			int lineCountAtStation = timetable.stationLineCount(destination);
			for (int lineIdx = 0; lineIdx < lineCountAtStation; lineIdx += 1) {
				// #454: 도착역의 어느 승강장(역-노선)에 내려도 도착이다. 하차 간선을 찾지 않는다.
				int incomingLine = timetable.stationLine(lineOffset + lineIdx);
				int baseSlot = workspace.stationSlotBase(boardings, destination, incomingLine);
				if (baseSlot < 0) {
					continue;
				}
				for (int rem = workspace.reachedMaskAtBase(baseSlot); rem != 0; rem &= rem - 1) {
					int warningState = Integer.numberOfTrailingZeros(rem);
					int slot = baseSlot + warningState;
					Label candidate = reconstructSlotLabel(
						destinationStationId, timetable, workspace, slot, boardings, startSeconds, realtimeOverlay);
					if (bestForBoardings == null || compareDestinationLabels(candidate, bestForBoardings) < 0) {
						bestForBoardings = candidate;
					}
					if (preserveWarningAlternatives) {
						int candidateWarningState = Byte.toUnsignedInt(candidate.warningBits());
						Label incumbent = bestByWarningState[candidateWarningState];
						if (incumbent == null || compareDestinationLabels(candidate, incumbent) < 0) {
							bestByWarningState[candidateWarningState] = candidate;
						}
					}
				}
			}
			if (bestForBoardings == null) {
				continue;
			}
			// 기존 승자를 먼저 담아 동률 정렬(안정 정렬)에서의 표시 순서를 그대로 유지한다.
			labels.add(bestForBoardings);
			for (Label candidate : bestByWarningState) {
				// 버킷 안의 부분집합 지배도 paretoFront(labels, true)가 동일하게 걸러낸다.
				if (candidate != null && candidate != bestForBoardings) {
					labels.add(candidate);
				}
			}
		}
		return paretoFront(labels, preserveWarningAlternatives, false);
	}

	private static List<Label> generalizedDestinationLabels(
		String destinationStationId,
		RaptorCompiledTimetable timetable,
		RaptorScanWorkspace workspace,
		int startSeconds,
		ScanInput input,
		RaptorRealtimeOverlay realtimeOverlay,
		FareCatalog fareCatalog,
		RouteCongestionPort congestionPort,
		boolean preserveWarningAlternatives
	) {
		List<Label> scored = new ArrayList<>(workspace.generalizedTargetCandidates.size());
		java.util.Set<String> seenSignatures = new java.util.HashSet<>();
		for (RaptorScanWorkspace.TargetCandidate tc : workspace.generalizedTargetCandidates) {
			Label base = reconstructTargetCandidateLabel(
				destinationStationId, timetable, workspace, tc, startSeconds, realtimeOverlay);
			String sig = pathSignature(base);
			if (!seenSignatures.add(sig)) {
				continue;
			}
			int costC1 = RaptorGeneralizedCost.computeLabelCostC1(input, timetable, base, fareCatalog, congestionPort);
			scored.add(base.withGeneralizedCostC1(costC1));
		}
		scored.sort(RaptorDestinationComposition::compareLabelsByGeneralizedCost);
		return paretoFront(scored, preserveWarningAlternatives, true);
	}

	private static String pathSignature(Label label) {
		StringBuilder sb = new StringBuilder();
		for (RideLeg leg : label.path()) {
			sb.append(leg.scheduledTrip().index()).append(':')
				.append(leg.fromIndex()).append('-')
				.append(leg.toIndex()).append(';');
		}
		return sb.append('|').append(label.warningBits()).toString();
	}

	private static Label reconstructSlotLabel(
		String destinationStationId,
		RaptorCompiledTimetable timetable,
		RaptorScanWorkspace workspace,
		int slot,
		int boardings,
		int startSeconds,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		List<RideLeg> path = new ArrayList<>(boardings);
		int[] accessTransitions = new int[boardings];
		int currentSlot = slot;
		int currentBoardings = boardings;
		while (currentBoardings > 0) {
			ScheduledTrip trip = timetable.scheduledTrip(workspace.parentTrip(currentSlot));
			int boardingPosition = workspace.parentBoardStop(currentSlot);
			int alightingPosition = workspace.parentAlightStop(currentSlot);
			path.add(new RideLeg(trip, boardingPosition, alightingPosition, realtimeOverlay));
			accessTransitions[currentBoardings - 1] = workspace.parentAccessTransition(currentSlot);
			currentSlot = workspace.parentLabelSlot(currentSlot);
			currentBoardings -= 1;
		}
		java.util.Collections.reverse(path);
		int penaltySeconds = computeOutOfStationPenaltySeconds(timetable, path, accessTransitions);
		return new Label(
			destinationStationId,
			workspace.arrivalSeconds[slot],
			startSeconds,
			boardings,
			List.copyOf(path),
			accessTransitions,
			PLATFORM_BOUNDARY,
			workspace.warningBits[slot],
			penaltySeconds
		);
	}

	private static Label reconstructTargetCandidateLabel(
		String destinationStationId,
		RaptorCompiledTimetable timetable,
		RaptorScanWorkspace workspace,
		RaptorScanWorkspace.TargetCandidate tc,
		int startSeconds,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		int boardings = tc.boardings();
		List<RideLeg> path = new ArrayList<>(boardings);
		int[] accessTransitions = new int[boardings];
		path.add(new RideLeg(timetable.scheduledTrip(tc.trip()), tc.boardStop(), tc.alightStop(), realtimeOverlay));
		accessTransitions[boardings - 1] = tc.accessTransition();
		int currentSlot = tc.previousLabelSlot();
		int currentBoardings = boardings - 1;
		while (currentBoardings > 0) {
			ScheduledTrip trip = timetable.scheduledTrip(workspace.parentTrip(currentSlot));
			int boardingPosition = workspace.parentBoardStop(currentSlot);
			int alightingPosition = workspace.parentAlightStop(currentSlot);
			path.add(new RideLeg(trip, boardingPosition, alightingPosition, realtimeOverlay));
			accessTransitions[currentBoardings - 1] = workspace.parentAccessTransition(currentSlot);
			currentSlot = workspace.parentLabelSlot(currentSlot);
			currentBoardings -= 1;
		}
		java.util.Collections.reverse(path);
		int penaltySeconds = computeOutOfStationPenaltySeconds(timetable, path, accessTransitions);
		return new Label(
			destinationStationId,
			tc.arrivalSeconds(),
			startSeconds,
			boardings,
			List.copyOf(path),
			accessTransitions,
			PLATFORM_BOUNDARY,
			tc.warningBits(),
			penaltySeconds
		);
	}

	private static int computeOutOfStationPenaltySeconds(
		RaptorCompiledTimetable timetable,
		List<RideLeg> path,
		int[] accessTransitions
	) {
		int penaltySeconds = 0;
		for (int i = 1; i < path.size(); i += 1) {
			int transition = accessTransitions[i];
			if (timetable.isOutOfStationTransition(transition)) {
				RideLeg prevLeg = path.get(i - 1);
				RideLeg nextLeg = path.get(i);
				int elapsed = nextLeg.departureSeconds() - prevLeg.arrivalSeconds();
				int limit = getTransferLimitSeconds(prevLeg.arrivalSeconds(), nextLeg.departureSeconds());
				penaltySeconds += calculateJourneyPenalty(elapsed, limit);
			}
		}
		return penaltySeconds;
	}

	private static List<Label> paretoFront(List<Label> labels, boolean warningDimension, boolean generalizedCostDimension) {
		List<Label> front = new ArrayList<>(labels.size());
		for (int index = 0; index < labels.size(); index += 1) {
			Label candidate = labels.get(index);
			boolean dominated = false;
			for (int other = 0; other < labels.size() && !dominated; other += 1) {
				dominated = other != index
					&& dominates(labels.get(other), candidate, warningDimension, generalizedCostDimension, other < index);
			}
			if (!dominated) {
				front.add(candidate);
			}
		}
		return List.copyOf(front);
	}

	static boolean dominates(Label other, Label candidate, boolean warningDimension, boolean earlier) {
		return dominates(other, candidate, warningDimension, false, earlier);
	}

	static boolean dominates(
		Label other,
		Label candidate,
		boolean warningDimension,
		boolean generalizedCostDimension,
		boolean earlier
	) {
		if (other.boardings() > candidate.boardings() || other.virtualCostSeconds() > candidate.virtualCostSeconds()) {
			return false;
		}
		if (generalizedCostDimension && other.generalizedCostC1() > candidate.generalizedCostC1()) {
			return false;
		}
		if (!warningDimension) {
			return !generalizedCostDimension
				|| other.boardings() < candidate.boardings()
				|| other.virtualCostSeconds() < candidate.virtualCostSeconds()
				|| other.generalizedCostC1() < candidate.generalizedCostC1()
				|| earlier;
		}
		if ((other.warningBits() & candidate.warningBits()) != other.warningBits()) {
			return false;
		}
		// 모든 차원이 같은 쌍은 현재 생기지 않는다(버킷 안 라벨은 warningBits가 서로 다르고 버킷
		// 사이에는 boardings가 다르다). earlier는 향후 중복 라벨이 생길 때의 상호 소거 방어다.
		return other.boardings() < candidate.boardings()
			|| other.virtualCostSeconds() < candidate.virtualCostSeconds()
			|| (generalizedCostDimension && other.generalizedCostC1() < candidate.generalizedCostC1())
			|| other.warningBits() != candidate.warningBits()
			|| earlier;
	}

	/**
	 * #469: point 결과 구성. 도착역 파레토 집합에서 최대 {@code alternativeCount}개를 고른다.
	 */
	static JourneyAlternatives.Selection<Label> composeAlternatives(List<Label> front, ScanInput input) {
		Comparator<Label> ordering = input.usesGeneralizedCost()
			? RaptorDestinationComposition::compareLabelsByGeneralizedCost
			: RaptorDestinationComposition::compareLabels;
		return JourneyAlternatives.compose(front, input.alternativeCount(), input.prefersStepFree(),
			ordering, Label::boardings, label -> !hasStairWarning(label));
	}

	/**
	 * #469: 이 여정의 계단 환승 중 같은 환승의 계단 없는 동선이 이 프로필·시설 차단으로 막히지 않았지만 근거(검증
	 * 상태·실측)가 없어 쓰지 못한 곳이 있는지. 있으면 이 여정을 계단 없이 갈 수 있는지 확정할 수 없다.
	 */
	static boolean hasUnconfirmedStairFreeTransfer(
		RaptorCompiledTimetable timetable, Label label, int profileBit, RaptorRealtimeOverlay realtimeOverlay
	) {
		List<RideLeg> path = label.path();
		for (int index = 1; index < path.size(); index += 1) {
			if (unconfirmedStairFreeTransfer(timetable, label.accessTransitions()[index], profileBit, realtimeOverlay)) {
				return true;
			}
		}
		return false;
	}

	/**
	 * #469 F1(#480): 이 환승에서 계단 없이 갈 수 있는지 확정할 수 없는지. 쓴 동선의 계단 상태가 미확정이거나, 계단 확정
	 * 동선을 썼지만 같은 환승의 다른 동선 중 계단 없음이 확정되지 않았거나 근거가 없어 쓰지 못한 동선이 있으면 true다.
	 */
	static boolean unconfirmedStairFreeTransfer(
		RaptorCompiledTimetable timetable, int transition, int profileBit, RaptorRealtimeOverlay realtimeOverlay
	) {
		byte access = timetable.transitionStairAccess(transition);
		if (access == STAIR_ACCESS_UNCONFIRMED) {
			return true;
		}
		return access == STAIR_ACCESS_STAIRS && hasUnconfirmedStairFreeAlternative(
			timetable, timetable.transitionGroup(transition), transition, profileBit, realtimeOverlay);
	}

	/** {@code group} 안에 {@code transition} 말고 근거가 없어 쓰지 못한 계단 없는 동선이 있는지. */
	static boolean hasUnconfirmedStairFreeAlternative(
		RaptorCompiledTimetable timetable, int[] group, int transition, int profileBit, RaptorRealtimeOverlay realtimeOverlay
	) {
		for (int candidate : group) {
			if (candidate != transition
				&& unconfirmedStairFreeCandidate(timetable, candidate, profileBit, realtimeOverlay)) {
				return true;
			}
		}
		return false;
	}

	private static boolean unconfirmedStairFreeCandidate(
		RaptorCompiledTimetable timetable, int candidate, int profileBit, RaptorRealtimeOverlay realtimeOverlay
	) {
		byte access = timetable.transitionStairAccess(candidate);
		return access != STAIR_ACCESS_STAIRS
			&& !realtimeOverlay.isTransitionBlocked(candidate)
			&& timetable.isTransitionEligible(candidate, profileBit, false, false, false)
			&& !(access == STAIR_ACCESS_STEP_FREE
				&& timetable.isTransitionEligible(candidate, profileBit, false, true, true));
	}

	static boolean hasStairWarning(Label label) {
		return (label.warningBits() & WARNING_STAIRS) != 0;
	}

	static Map<RoutePersona, JourneyItinerary> classifyPersonas(List<JourneyItinerary> itineraries) {
		if (itineraries == null || itineraries.isEmpty()) {
			return Map.of();
		}
		Map<RoutePersona, JourneyItinerary> map = new EnumMap<>(RoutePersona.class);

		JourneyItinerary fastest = itineraries.stream()
			.min(Comparator.comparing((JourneyItinerary it) -> Duration.between(it.plannedDepartureTime(), it.plannedArrivalTime()))
				.thenComparing(JourneyItinerary::plannedArrivalTime))
			.orElse(itineraries.getFirst());
		map.put(RoutePersona.FASTEST, fastest);

		JourneyItinerary stepFree = itineraries.stream()
			.min(Comparator.comparing((JourneyItinerary it) -> it.metrics().accessibilityBurden())
				.thenComparing(it -> Duration.between(it.plannedDepartureTime(), it.plannedArrivalTime())))
			.orElse(fastest);
		map.put(RoutePersona.STEP_FREE, stepFree);

		JourneyItinerary minWalk = itineraries.stream()
			.min(Comparator.comparing((JourneyItinerary it) -> it.metrics().accessDistanceMeters())
				.thenComparing(it -> Duration.between(it.plannedDepartureTime(), it.plannedArrivalTime())))
			.orElse(fastest);
		map.put(RoutePersona.MIN_WALK, minWalk);

		JourneyItinerary relaxedSlack = itineraries.stream()
			.filter(it -> slackSeconds(it) >= 300)
			.min(Comparator.comparing((JourneyItinerary it) -> Duration.between(it.plannedDepartureTime(), it.plannedArrivalTime())))
			.orElseGet(() -> itineraries.stream()
				.max(Comparator.comparing(RaptorDestinationComposition::slackSeconds))
				.orElse(fastest));
		map.put(RoutePersona.RELAXED_SLACK, relaxedSlack);

		return map;
	}

	static long slackSeconds(JourneyItinerary itinerary) {
		if (itinerary.metrics().connectionSlack() instanceof JourneyProfileRaptorPort.MinimumTransferSeconds min) {
			return min.seconds();
		}
		return itinerary.metrics().connectionSlack() instanceof JourneyProfileRaptorPort.NoTransfer ? Long.MAX_VALUE : 0;
	}

	static List<JourneyItinerary> assignPersonas(List<JourneyItinerary> itineraries) {
		if (itineraries == null || itineraries.isEmpty()) {
			return List.of();
		}
		Map<RoutePersona, JourneyItinerary> personas = classifyPersonas(itineraries);
		List<JourneyItinerary> result = new ArrayList<>(itineraries.size());

		for (JourneyItinerary it : itineraries) {
			RoutePersona personaToAssign = RoutePersona.FASTEST;
			for (RoutePersona persona : RoutePersona.values()) {
				if (personas.get(persona) == it) {
					personaToAssign = persona;
					break;
				}
			}
			result.add(it.withPersona(personaToAssign));
		}
		return List.copyOf(result);
	}

	private static int compareDestinationLabels(Label left, Label right) {
		RideLeg leftLast = left.path().getLast();
		RideLeg rightLast = right.path().getLast();
		return compareDestinationLabelKeys(
			left.virtualCostSeconds(), left.warningBits(), leftLast.scheduledTrip().index(), leftLast.fromIndex(),
			right.virtualCostSeconds(), right.warningBits(), rightLast.scheduledTrip().index(), rightLast.fromIndex()
		);
	}

	static int compareReadyBoardingKeys(
		int leftTime, byte leftWarnings, int leftSlot,
		int rightTime, byte rightWarnings, int rightSlot,
		boolean preferWarnings
	) {
		int comparison = preferWarnings
			? Integer.compare(warningCount(leftWarnings), warningCount(rightWarnings))
			: Integer.compare(leftTime, rightTime);
		if (comparison == 0) {
			comparison = preferWarnings
				? Integer.compare(leftTime, rightTime)
				: Integer.compare(warningCount(leftWarnings), warningCount(rightWarnings));
		}
		return comparison != 0 ? comparison : Integer.compare(leftSlot, rightSlot);
	}

	static int compareDestinationLabelKeys(
		int leftTime, byte leftWarnings, int leftTrip, int leftStop,
		int rightTime, byte rightWarnings, int rightTrip, int rightStop
	) {
		int comparison = compareReadyBoardingKeys(
			leftTime, leftWarnings, leftTrip,
			rightTime, rightWarnings, rightTrip, false);
		return comparison != 0 ? comparison : Integer.compare(leftStop, rightStop);
	}

	static int warningCount(byte warningBits) {
		return Integer.bitCount(Byte.toUnsignedInt(warningBits));
	}

	private static int compareLabels(Label left, Label right) {
		return Comparator.comparingInt(Label::virtualCostSeconds)
			.thenComparingInt(Label::boardings)
			.thenComparingInt(label -> label.path().size())
			.compare(left, right);
	}

	private static int compareLabelsByGeneralizedCost(Label left, Label right) {
		return Comparator.comparingInt(Label::generalizedCostC1)
			.thenComparingInt(Label::virtualCostSeconds)
			.thenComparingInt(Label::boardings)
			.thenComparingInt(label -> label.path().size())
			.compare(left, right);
	}
}
