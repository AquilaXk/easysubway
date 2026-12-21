package com.easysubway.route.application.service;

import com.easysubway.profile.domain.MobilityType;
import com.easysubway.route.application.port.in.SearchInternalRouteCommand;
import com.easysubway.route.domain.InternalRouteResult;
import com.easysubway.route.domain.InternalRouteStep;
import com.easysubway.route.domain.InvalidRouteSearchException;
import com.easysubway.route.domain.RouteNotFoundException;
import com.easysubway.route.domain.RouteProfileWeight;
import com.easysubway.route.domain.RouteSearchStatus;
import com.easysubway.route.domain.RouteWarning;
import com.easysubway.route.domain.RouteWarningCode;
import com.easysubway.transit.application.port.out.LoadTransitMasterPort;
import com.easysubway.transit.domain.AccessibilityFacility;
import com.easysubway.transit.domain.AccessibilityFacilityStatus;
import com.easysubway.transit.domain.DataConfidenceLevel;
import com.easysubway.transit.domain.RouteEdge;
import com.easysubway.transit.domain.RouteNode;
import com.easysubway.transit.domain.Station;
import com.easysubway.transit.domain.StationNotFoundException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.PriorityQueue;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.stream.Collectors;

final class InternalStationRoutePlanner {

	private final LoadTransitMasterPort loadTransitMasterPort;

	InternalStationRoutePlanner(LoadTransitMasterPort loadTransitMasterPort) {
		this.loadTransitMasterPort = loadTransitMasterPort;
	}

	InternalRouteResult searchInternalRoute(SearchInternalRouteCommand command) {
		requireInternalRouteCommand(command);
		Station station = loadActiveStation(command.stationId());
		Map<String, RouteNode> nodesById = stationRouteNodes(station.id())
			.stream()
			.collect(Collectors.toMap(RouteNode::id, Function.identity()));
		RouteNode fromNode = loadStationRouteNode(nodesById, command.fromNodeId());
		RouteNode toNode = loadStationRouteNode(nodesById, command.toNodeId());
		if (fromNode.id().equals(toNode.id())) {
			throw new InvalidRouteSearchException("출발 노드와 도착 노드가 달라야 합니다.");
		}

		RouteProfileWeight profileWeight = RouteProfileWeight.from(command.mobilityType());
		List<RouteEdge> edges = stationInternalRouteEdges(station.id(), nodesById);
		Optional<List<RouteEdge>> path = findInternalRoutePath(
			edges,
			fromNode.id(),
			toNode.id(),
			edge -> isAllowedInternalEdge(station.id(), edge, profileWeight, nodesById)
		);
		if (path.isEmpty()) {
			if (profileWeight.blocksStairOnlyAccess() && hasAnyInternalPath(edges, fromNode.id(), toNode.id())) {
				return blockedInternalRoute(station, fromNode, toNode, command.mobilityType());
			}
			throw new RouteNotFoundException();
		}

		List<InternalRouteStep> steps = internalRouteSteps(path.get(), nodesById);
		List<RouteWarning> warnings = internalRouteWarnings(steps);
		return new InternalRouteResult(
			station.id(),
			station.nameKo(),
			fromNode.id(),
			fromNode.name(),
			toNode.id(),
			toNode.name(),
			command.mobilityType(),
			RouteSearchStatus.FOUND,
			steps.stream().mapToInt(InternalRouteStep::distanceMeters).sum(),
			steps.stream().mapToInt(InternalRouteStep::estimatedSeconds).sum(),
			steps,
			warnings,
			List.of()
		);
	}

	Optional<Boolean> hasStairOnlyInternalEdges(String stationId) {
		List<RouteEdge> activeStationEdges = loadTransitMasterPort.loadRouteEdges()
			.stream()
			.filter(RouteEdge::active)
			.filter(edge -> edge.stationId().equals(stationId))
			.filter(InternalStationRoutePlanner::isInternalMovementEdge)
			.toList();
		if (activeStationEdges.isEmpty()) {
			return Optional.empty();
		}
		Optional<Map<String, RouteNode>> nodesById = stationRouteNodesByIdIfSupported(stationId);
		if (nodesById.isEmpty()) {
			return Optional.empty();
		}
		List<RouteEdge> edgesWithNodes = activeStationEdges.stream()
			.filter(edge -> nodesById.get().containsKey(edge.fromNodeId()) && nodesById.get().containsKey(edge.toNodeId()))
			.toList();
		if (edgesWithNodes.isEmpty()) {
			return Optional.empty();
		}
		// 내부 이동 간선 데이터가 있으면 출구 요약보다 실제 승강장 연결 동선을 우선한다.
		boolean hasUsableStepFreeInternalEdge = edgesWithNodes.stream()
			.anyMatch(edge -> isUsableStepFreeInternalEdge(stationId, edge, nodesById.get()));
		return Optional.of(!hasUsableStepFreeInternalEdge);
	}

	static boolean isStepFreeFacility(AccessibilityFacility facility) {
		return switch (facility.type()) {
			case ELEVATOR, WHEELCHAIR_LIFT, RAMP -> true;
			default -> false;
		};
	}

	static boolean hasUsableStatus(AccessibilityFacility facility) {
		return facility.status() == AccessibilityFacilityStatus.NORMAL
			|| facility.status() == AccessibilityFacilityStatus.ADMIN_VERIFIED;
	}

	private static void requireInternalRouteCommand(SearchInternalRouteCommand command) {
		if (command.stationId() == null || command.stationId().isBlank()) {
			throw new InvalidRouteSearchException("역을 선택해야 합니다.");
		}
		if (command.fromNodeId() == null || command.fromNodeId().isBlank()) {
			throw new InvalidRouteSearchException("출발 노드를 선택해야 합니다.");
		}
		if (command.toNodeId() == null || command.toNodeId().isBlank()) {
			throw new InvalidRouteSearchException("도착 노드를 선택해야 합니다.");
		}
		if (command.mobilityType() == null) {
			throw new InvalidRouteSearchException("이동 유형을 선택해야 합니다.");
		}
	}

	private Station loadActiveStation(String stationId) {
		return loadTransitMasterPort.loadStations()
			.stream()
			.filter(Station::active)
			.filter(station -> station.id().equals(stationId))
			.findFirst()
			.orElseThrow(StationNotFoundException::new);
	}

	private Optional<Map<String, RouteNode>> stationRouteNodesByIdIfSupported(String stationId) {
		try {
			return Optional.of(stationRouteNodes(stationId)
				.stream()
				.collect(Collectors.toMap(RouteNode::id, Function.identity())));
		} catch (UnsupportedOperationException ignored) {
			// Optional adapter path: some RouteNodePort implementations do not expose station nodes.
			// Empty means "no internal-edge accessibility signal", not a request failure.
			return Optional.empty();
		}
	}

	private boolean isUsableStepFreeInternalEdge(
		String stationId,
		RouteEdge edge,
		Map<String, RouteNode> nodesById
	) {
		if (edge.hasStairs() || edge.requiresEscalator()) {
			return false;
		}
		if (edge.requiresElevator()) {
			return hasUsableStepFreeFacilityForInternalEdge(stationId, edge, nodesById);
		}
		return true;
	}

	private static boolean isInternalMovementEdge(RouteEdge edge) {
		return switch (edge.type()) {
			case WALK, WALKWAY, STAIR, ELEVATOR, ESCALATOR, RAMP, FACILITY_CONNECTOR -> true;
			case TRAIN, RIDE, TRANSFER, IN_STATION_TRANSFER, OUT_OF_STATION_TRANSFER, ENTRY, EXIT, LEGACY_TRANSFER -> false;
		};
	}

	private List<RouteNode> stationRouteNodes(String stationId) {
		return loadTransitMasterPort.loadRouteNodes()
			.stream()
			.filter(node -> node.stationId().equals(stationId))
			.toList();
	}

	private static RouteNode loadStationRouteNode(Map<String, RouteNode> nodesById, String nodeId) {
		RouteNode node = nodesById.get(nodeId);
		if (node == null) {
			throw new RouteNotFoundException();
		}
		return node;
	}

	private List<RouteEdge> stationInternalRouteEdges(String stationId, Map<String, RouteNode> nodesById) {
		return loadTransitMasterPort.loadRouteEdges()
			.stream()
			.filter(RouteEdge::active)
			.filter(edge -> edge.stationId().equals(stationId))
			.filter(InternalStationRoutePlanner::isInternalMovementEdge)
			.filter(edge -> nodesById.containsKey(edge.fromNodeId()) && nodesById.containsKey(edge.toNodeId()))
			.toList();
	}

	private boolean isAllowedInternalEdge(
		String stationId,
		RouteEdge edge,
		RouteProfileWeight profileWeight,
		Map<String, RouteNode> nodesById
	) {
		if (!profileWeight.blocksStairOnlyAccess()) {
			return true;
		}
		if (edge.hasStairs() || edge.requiresEscalator()) {
			return false;
		}
		return !edge.requiresElevator() || hasUsableStepFreeFacilityForInternalEdge(stationId, edge, nodesById);
	}

	private boolean hasUsableStepFreeFacilityForInternalEdge(
		String stationId,
		RouteEdge edge,
		Map<String, RouteNode> nodesById
	) {
		List<String> facilityIds = internalEdgeFacilityIds(edge, nodesById);
		if (facilityIds.isEmpty()) {
			return false;
		}
		return loadTransitMasterPort.loadAccessibilityFacilities().stream()
			.filter(facility -> facility.stationId().equals(stationId))
			.filter(facility -> facilityIds.contains(facility.id()))
			.filter(facility -> facility.dataConfidence() == DataConfidenceLevel.HIGH)
			.filter(InternalStationRoutePlanner::isStepFreeFacility)
			.anyMatch(InternalStationRoutePlanner::hasUsableStatus);
	}

	private static List<String> internalEdgeFacilityIds(RouteEdge edge, Map<String, RouteNode> nodesById) {
		List<String> facilityIds = new ArrayList<>();
		addFacilityId(facilityIds, nodesById.get(edge.fromNodeId()));
		addFacilityId(facilityIds, nodesById.get(edge.toNodeId()));
		return List.copyOf(facilityIds);
	}

	private static void addFacilityId(List<String> facilityIds, RouteNode node) {
		if (node != null && node.facilityId() != null) {
			facilityIds.add(node.facilityId());
		}
	}

	private static Optional<List<RouteEdge>> findInternalRoutePath(
		List<RouteEdge> edges,
		String fromNodeId,
		String toNodeId,
		Predicate<RouteEdge> edgeFilter
	) {
		Map<String, List<RouteEdge>> edgesByFromNode = edges.stream()
			.filter(edgeFilter)
			.collect(Collectors.groupingBy(RouteEdge::fromNodeId));
		PriorityQueue<InternalRouteCandidate> queue = new PriorityQueue<>(
			Comparator.comparing(InternalRouteCandidate::cost)
		);
		Map<String, InternalRouteCost> bestCostByNodeId = new HashMap<>();
		Map<String, RouteEdge> predecessorByNodeId = new HashMap<>();
		queue.add(new InternalRouteCandidate(fromNodeId, InternalRouteCost.ZERO));
		bestCostByNodeId.put(fromNodeId, InternalRouteCost.ZERO);

		while (!queue.isEmpty()) {
			InternalRouteCandidate current = queue.poll();
			if (current.cost().compareTo(bestCostByNodeId.getOrDefault(current.nodeId(), InternalRouteCost.MAX)) > 0) {
				continue;
			}
			if (current.nodeId().equals(toNodeId)) {
				List<RouteEdge> path = new ArrayList<>();
				String nodeId = toNodeId;
				while (!nodeId.equals(fromNodeId)) {
					RouteEdge edge = predecessorByNodeId.get(nodeId);
					if (edge == null) {
						return Optional.empty();
					}
					path.add(edge);
					nodeId = edge.fromNodeId();
				}
				Collections.reverse(path);
				return Optional.of(List.copyOf(path));
			}
			for (RouteEdge edge : edgesByFromNode.getOrDefault(current.nodeId(), List.of())) {
				InternalRouteCost nextCost = current.cost().plus(internalEdgeCost(edge));
				if (nextCost.compareTo(bestCostByNodeId.getOrDefault(edge.toNodeId(), InternalRouteCost.MAX)) >= 0) {
					continue;
				}
				bestCostByNodeId.put(edge.toNodeId(), nextCost);
				predecessorByNodeId.put(edge.toNodeId(), edge);
				queue.add(new InternalRouteCandidate(edge.toNodeId(), nextCost));
			}
		}
		return Optional.empty();
	}

	private static boolean hasAnyInternalPath(List<RouteEdge> edges, String fromNodeId, String toNodeId) {
		return findInternalRoutePath(edges, fromNodeId, toNodeId, edge -> true).isPresent();
	}

	private static InternalRouteCost internalEdgeCost(RouteEdge edge) {
		int stairPenalty = edge.hasStairs() ? 120 : 0;
		int elevatorPenalty = edge.requiresElevator() ? 20 : 0;
		int escalatorPenalty = edge.requiresEscalator() ? 35 : 0;
		int slopePenalty = edge.slopeLevel() * 8;
		int widthPenalty = (6 - edge.widthLevel()) * 4;
		return new InternalRouteCost(
			edge.estimatedSeconds(),
			edge.distanceMeters() + stairPenalty + elevatorPenalty + escalatorPenalty + slopePenalty + widthPenalty
		);
	}

	private static List<InternalRouteStep> internalRouteSteps(List<RouteEdge> path, Map<String, RouteNode> nodesById) {
		List<InternalRouteStep> steps = new ArrayList<>();
		for (int index = 0; index < path.size(); index++) {
			RouteEdge edge = path.get(index);
			RouteNode fromNode = nodesById.get(edge.fromNodeId());
			RouteNode toNode = nodesById.get(edge.toNodeId());
			steps.add(new InternalRouteStep(
				index + 1,
				edge.id(),
				fromNode.id(),
				fromNode.name(),
				toNode.id(),
				toNode.name(),
				edge.type(),
				edge.distanceMeters(),
				edge.estimatedSeconds(),
				edge.hasStairs(),
				edge.requiresElevator(),
				edge.requiresEscalator(),
				edge.slopeLevel(),
				edge.widthLevel(),
				edge.reliabilityScore(),
				internalRouteGuidance(edge, fromNode, toNode)
			));
		}
		return List.copyOf(steps);
	}

	private static String internalRouteGuidance(RouteEdge edge, RouteNode fromNode, RouteNode toNode) {
		if (edge.hasStairs()) {
			return fromNode.displayLabel() + "에서 " + toNode.displayLabel() + "까지 계단 포함 구간입니다.";
		}
		if (edge.requiresElevator()) {
			return fromNode.displayLabel() + "에서 " + toNode.displayLabel() + "까지 엘리베이터 연결을 이용합니다.";
		}
		if (edge.requiresEscalator()) {
			return fromNode.displayLabel() + "에서 " + toNode.displayLabel() + "까지 에스컬레이터 연결을 확인합니다.";
		}
		return fromNode.displayLabel() + "에서 " + toNode.displayLabel() + "까지 이동합니다.";
	}

	private static List<RouteWarning> internalRouteWarnings(List<InternalRouteStep> steps) {
		List<RouteWarning> warnings = new ArrayList<>();
		if (steps.stream().anyMatch(InternalRouteStep::includesStairs)) {
			warnings.add(new RouteWarning(RouteWarningCode.STAIR_ONLY_ACCESS));
		}
		if (steps.stream().anyMatch(step -> step.reliabilityScore() < 80)) {
			warnings.add(new RouteWarning(RouteWarningCode.LOW_DATA_CONFIDENCE));
		}
		return List.copyOf(warnings);
	}

	private static InternalRouteResult blockedInternalRoute(
		Station station,
		RouteNode fromNode,
		RouteNode toNode,
		MobilityType mobilityType
	) {
		return new InternalRouteResult(
			station.id(),
			station.nameKo(),
			fromNode.id(),
			fromNode.name(),
			toNode.id(),
			toNode.name(),
			mobilityType,
			RouteSearchStatus.BLOCKED,
			0,
			0,
			List.of(),
			List.of(new RouteWarning(RouteWarningCode.STAIR_ONLY_ACCESS)),
			List.of("계단 없는 내부 이동 경로를 찾을 수 없습니다.")
		);
	}

	record InternalRouteCandidate(
		String nodeId,
		InternalRouteCost cost
	) {
	}

	record InternalRouteCost(
		int timeSeconds,
		int burdenScore
	) implements Comparable<InternalRouteCost> {

		static final InternalRouteCost ZERO = new InternalRouteCost(0, 0);
		static final InternalRouteCost MAX = new InternalRouteCost(Integer.MAX_VALUE, Integer.MAX_VALUE);

		InternalRouteCost plus(InternalRouteCost other) {
			return new InternalRouteCost(
				Math.addExact(timeSeconds, other.timeSeconds),
				Math.addExact(burdenScore, other.burdenScore)
			);
		}

		@Override
		public int compareTo(InternalRouteCost other) {
			int timeComparison = Integer.compare(timeSeconds, other.timeSeconds);
			if (timeComparison != 0) {
				return timeComparison;
			}
			return Integer.compare(burdenScore, other.burdenScore);
		}
	}
}
