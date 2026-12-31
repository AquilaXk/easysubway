package com.easysubway.journey.bundle;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * 번들 accessibility 구성요소의 {@code transition_facility_requirement} 표를 판정 가능한 형태로 묶은 색인.
 *
 * <p>전환 키는 경로 간선 끝점인 승강장 노드({@code stationId:lineId})다. 한 전환은 요구 행이 있는 모든 방향에서
 * 통과 경로가 하나 이상 있을 때만 통과한다. 경로는 모든 시설 묶음을 통과해야 하고, 묶음은 시설 한 대 이상이
 * 가동 중이면 통과한다. 가동 판정은 호출자가 넘긴 고장 시설 집합으로 정한다: 집합에 없는 시설(관측 없음 포함)은
 * 가동 중으로 본다(#403).</p>
 */
public final class RouteBundleTransitionFacilityRequirements {

	private static final RouteBundleTransitionFacilityRequirements EMPTY =
		new RouteBundleTransitionFacilityRequirements(Map.of(), Set.of());

	private final Map<String, List<DirectionRequirement>> byTransitionKey;
	private final Set<String> allFacilityIds;

	private RouteBundleTransitionFacilityRequirements(
		Map<String, List<DirectionRequirement>> byTransitionKey,
		Set<String> allFacilityIds
	) {
		this.byTransitionKey = byTransitionKey;
		this.allFacilityIds = allFacilityIds;
	}

	public static RouteBundleTransitionFacilityRequirements empty() {
		return EMPTY;
	}

	public static RouteBundleTransitionFacilityRequirements of(List<Requirement> requirements) {
		if (requirements == null || requirements.isEmpty()) {
			return EMPTY;
		}
		// transitionKey -> directionNextStationId -> pathId -> groupKind -> facilityIds
		Map<String, Map<String, Map<String, Map<String, LinkedHashSet<String>>>>> grouped = new LinkedHashMap<>();
		Set<String> facilityIds = new LinkedHashSet<>();
		for (Requirement requirement : requirements) {
			Objects.requireNonNull(requirement, "requirement");
			facilityIds.add(requirement.facilityId());
			grouped
				.computeIfAbsent(requirement.transitionKey(), ignored -> new LinkedHashMap<>())
				.computeIfAbsent(requirement.directionNextStationId(), ignored -> new LinkedHashMap<>())
				.computeIfAbsent(requirement.pathId(), ignored -> new LinkedHashMap<>())
				.computeIfAbsent(requirement.groupKind(), ignored -> new LinkedHashSet<>())
				.add(requirement.facilityId());
		}
		Map<String, List<DirectionRequirement>> compiled = new LinkedHashMap<>(grouped.size());
		grouped.forEach((transitionKey, directions) -> {
			List<DirectionRequirement> compiledDirections = new ArrayList<>(directions.size());
			directions.forEach((nextStationId, paths) -> {
				List<PathRequirement> compiledPaths = new ArrayList<>(paths.size());
				paths.forEach((pathId, groups) -> {
					List<GroupRequirement> compiledGroups = new ArrayList<>(groups.size());
					groups.forEach((groupKind, ids) ->
						compiledGroups.add(new GroupRequirement(groupKind, List.copyOf(ids))));
					compiledPaths.add(new PathRequirement(pathId, List.copyOf(compiledGroups)));
				});
				compiledDirections.add(new DirectionRequirement(nextStationId, List.copyOf(compiledPaths)));
			});
			compiled.put(transitionKey, List.copyOf(compiledDirections));
		});
		return new RouteBundleTransitionFacilityRequirements(Map.copyOf(compiled), Set.copyOf(facilityIds));
	}

	public boolean isEmpty() {
		return byTransitionKey.isEmpty();
	}

	public Set<String> transitionKeys() {
		return byTransitionKey.keySet();
	}

	/** 고장 시설 집합이 이 요구 표의 어떤 시설이라도 포함하면 참이다(관련 없는 고장의 전체 순회를 건너뛰는 용도). */
	public boolean affectsAny(Set<String> outOfServiceFacilityIds) {
		if (outOfServiceFacilityIds == null || outOfServiceFacilityIds.isEmpty() || allFacilityIds.isEmpty()) {
			return false;
		}
		for (String facilityId : outOfServiceFacilityIds) {
			if (facilityId != null && allFacilityIds.contains(facilityId)) {
				return true;
			}
		}
		return false;
	}

	/** 지정한 고장 시설 집합에서 이 전환이 무단차로 통과 가능한지 판정한다. 요구 행이 없는 전환은 통과다. */
	public boolean isPassable(String transitionKey, Set<String> outOfServiceFacilityIds) {
		List<DirectionRequirement> directions = byTransitionKey.get(transitionKey);
		if (directions == null) {
			return true;
		}
		Set<String> outOfService = outOfServiceFacilityIds == null ? Set.of() : outOfServiceFacilityIds;
		for (DirectionRequirement direction : directions) {
			if (!isDirectionPassable(direction, outOfService)) {
				return false;
			}
		}
		return true;
	}

	private static boolean isDirectionPassable(DirectionRequirement direction, Set<String> outOfService) {
		for (PathRequirement path : direction.paths()) {
			if (isPathPassable(path, outOfService)) {
				return true;
			}
		}
		return false;
	}

	private static boolean isPathPassable(PathRequirement path, Set<String> outOfService) {
		for (GroupRequirement group : path.groups()) {
			if (!hasOperatingFacility(group.facilityIds(), outOfService)) {
				return false;
			}
		}
		return true;
	}

	private static boolean hasOperatingFacility(List<String> facilityIds, Set<String> outOfService) {
		for (String facilityId : facilityIds) {
			if (!outOfService.contains(facilityId)) {
				return true;
			}
		}
		return false;
	}

	public record Requirement(
		String transitionKey,
		String pathId,
		String directionNextStationId,
		String groupKind,
		String facilityId
	) {

		public Requirement {
			Objects.requireNonNull(transitionKey, "transitionKey");
			Objects.requireNonNull(pathId, "pathId");
			Objects.requireNonNull(directionNextStationId, "directionNextStationId");
			Objects.requireNonNull(groupKind, "groupKind");
			Objects.requireNonNull(facilityId, "facilityId");
		}
	}

	private record DirectionRequirement(String nextStationId, List<PathRequirement> paths) {
	}

	private record PathRequirement(String pathId, List<GroupRequirement> groups) {
	}

	private record GroupRequirement(String groupKind, List<String> facilityIds) {
	}
}
