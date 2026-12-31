package com.easysubway.route.application.service;

import com.easysubway.journey.application.JourneyRaptorRuntimeView;
import com.easysubway.journey.bundle.RouteBundleFacilityCatalog;
import com.easysubway.journey.bundle.RouteBundleTransitionFacilityRequirements;
import com.easysubway.journey.application.StationTimetableIndex;
import com.easysubway.journey.application.StationTimetableSnapshotPort.StationLine;
import com.easysubway.journey.bundle.RouteBundleRuntimeView;
import com.easysubway.journey.bundle.RouteBundleStationTimetableSource;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteTimetable;
import java.time.LocalDate;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;
import com.easysubway.common.domain.Sha256Hex;

public final class RaptorRouteBundleRuntimeView
	implements RouteBundleRuntimeView, JourneyRaptorRuntimeView, RouteBundleFacilityCatalog,
	RouteBundleStationTimetableSource {


	private final String routeBundleSha256;
	private final long generation;
	private final RaptorCompiledTimetable compiledTimetable;
	private final List<Facility> smrtElevatorFacilities;
	private final BitPackedOdFareStore officialFareQuotes;
	private final Map<String, OfficialFareQuote> itxFareQuotes;
	private final SubwayFareTable subwayFareTable;
	private final SubwayDistanceTable subwayDistances;
	private final FareCatalog fareCatalog;
	private final Set<StationLine> canonicalStationLines;
	private final Map<String, Set<String>> transitionEdgeIdsByFacility;
	private final RouteBundleTransitionFacilityRequirements transitionFacilityRequirements;
	private final Map<String, Set<String>> transitionEdgeIdsByTransitionKey;
	private final Set<String> canonicalStationIds;
	private final List<BundleFacility> bundleFacilities;
	private final Map<String, List<String>> elevatorFacilityIdsByStation;
	private final List<BundleStationExit> bundleStationExits;
	private final Object stationTimetableIndexLock = new Object();
	private final AtomicReference<StationTimetableIndex> stationTimetableIndex = new AtomicReference<>();
	private volatile RouteTimetable pendingTimetableForStationIndex; // NOSONAR java:S3077 -- cleared once StationTimetableIndex materializes
	private volatile Supplier<RouteTimetable> lazyTimetableSupplierForStationIndex; // NOSONAR java:S3077 -- cleared once StationTimetableIndex materializes

	private RaptorRouteBundleRuntimeView(
		String routeBundleSha256,
		long generation,
		RaptorCompiledTimetable compiledTimetable,
		RouteTimetable pendingTimetableForStationIndex,
		List<Facility> smrtElevatorFacilities,
		Map<String, OfficialFareQuote> officialFareQuotes,
		Map<String, OfficialFareQuote> itxFareQuotes,
		SubwayFareTable subwayFareTable,
		SubwayDistanceTable subwayDistances,
		Set<StationLine> canonicalStationLines,
		Map<String, Set<String>> candidateFacilityEdgeIds,
		Set<String> canonicalStationIds,
		List<BundleFacility> bundleFacilities,
		List<BundleStationExit> bundleStationExits,
		RouteBundleTransitionFacilityRequirements transitionFacilityRequirements,
		Map<String, Set<String>> candidateTransitionEdgeIds
	) {
		this(
			routeBundleSha256,
			generation,
			compiledTimetable,
			pendingTimetableForStationIndex,
			smrtElevatorFacilities,
			officialFareQuotes,
			itxFareQuotes,
			subwayFareTable,
			subwayDistances,
			canonicalStationLines,
			filterCompiledTransitionEdges(compiledTimetable, candidateFacilityEdgeIds),
			canonicalStationIds,
			bundleFacilities,
			bundleStationExits,
			Objects.requireNonNull(transitionFacilityRequirements, "transitionFacilityRequirements"),
			filterCompiledTransitionEdges(compiledTimetable, candidateTransitionEdgeIds),
			true
		);
	}

	private RaptorRouteBundleRuntimeView(
		String routeBundleSha256,
		long generation,
		RaptorCompiledTimetable compiledTimetable,
		RouteTimetable pendingTimetableForStationIndex,
		List<Facility> smrtElevatorFacilities,
		Map<String, OfficialFareQuote> officialFareQuotes,
		Map<String, OfficialFareQuote> itxFareQuotes,
		SubwayFareTable subwayFareTable,
		SubwayDistanceTable subwayDistances,
		Set<StationLine> canonicalStationLines,
		Map<String, Set<String>> transitionEdgeIdsByFacility,
		Set<String> canonicalStationIds,
		List<BundleFacility> bundleFacilities,
		List<BundleStationExit> bundleStationExits,
		RouteBundleTransitionFacilityRequirements transitionFacilityRequirements,
		Map<String, Set<String>> transitionEdgeIdsByTransitionKey,
		boolean alreadyFiltered
	) {
		this.routeBundleSha256 = requireSha256(routeBundleSha256);
		if (generation < 1) throw new IllegalArgumentException("generation must be positive");
		this.generation = generation;
		this.compiledTimetable = Objects.requireNonNull(compiledTimetable, "compiledTimetable");
		this.pendingTimetableForStationIndex = pendingTimetableForStationIndex;
		this.smrtElevatorFacilities = List.copyOf(smrtElevatorFacilities);
		Objects.requireNonNull(officialFareQuotes, "officialFareQuotes");
		if (!(officialFareQuotes instanceof BitPackedOdFareStore)) {
			for (var entry : officialFareQuotes.entrySet()) {
				Objects.requireNonNull(entry.getValue(), "fareQuote");
				String expectedKey = OfficialFareQuote.fareKey(entry.getValue().originStationId(), entry.getValue().destinationStationId());
				if (!expectedKey.equals(entry.getKey())) {
					throw new IllegalArgumentException("officialFareQuotes key mismatch: expected " + expectedKey + " but got " + entry.getKey());
				}
			}
		}
		Objects.requireNonNull(itxFareQuotes, "itxFareQuotes");
		for (var entry : itxFareQuotes.entrySet()) {
			Objects.requireNonNull(entry.getValue(), "itxFareQuote");
			String expectedKey = OfficialFareQuote.fareKey(entry.getValue().originStationId(), entry.getValue().destinationStationId());
			if (!expectedKey.equals(entry.getKey())) {
				throw new IllegalArgumentException("itxFareQuotes key mismatch: expected " + expectedKey + " but got " + entry.getKey());
			}
			if (!entry.getValue().isItxCheongchun()) {
				throw new IllegalArgumentException("itxFareQuotes source mismatch: " + entry.getValue().sourceId());
			}
		}
		this.canonicalStationIds = Collections.unmodifiableSet(
			new LinkedHashSet<>(Objects.requireNonNull(canonicalStationIds, "canonicalStationIds")));
		this.canonicalStationLines = Set.copyOf(Objects.requireNonNull(canonicalStationLines, "canonicalStationLines"));
		this.transitionEdgeIdsByFacility = alreadyFiltered
			? transitionEdgeIdsByFacility
			: filterCompiledTransitionEdges(this.compiledTimetable, transitionEdgeIdsByFacility);
		this.transitionFacilityRequirements = Objects.requireNonNull(
			transitionFacilityRequirements, "transitionFacilityRequirements");
		this.transitionEdgeIdsByTransitionKey = filterCompiledTransitionEdges(
			this.compiledTimetable, transitionEdgeIdsByTransitionKey);
		this.officialFareQuotes = officialFareQuotes instanceof BitPackedOdFareStore store
			? store
			: BitPackedOdFareStore.from(this.canonicalStationIds, officialFareQuotes);
		this.itxFareQuotes = itxFareQuotes.isEmpty() ? Map.of() : Map.copyOf(itxFareQuotes);
		this.subwayFareTable = Objects.requireNonNull(subwayFareTable, "subwayFareTable");
		this.subwayDistances = Objects.requireNonNull(subwayDistances, "subwayDistances");
		this.fareCatalog = new FareCatalog(
			this.officialFareQuotes,
			this.itxFareQuotes.isEmpty() ? null : this.itxFareQuotes,
			this.subwayFareTable,
			this.subwayDistances);
		this.bundleFacilities = List.copyOf(Objects.requireNonNull(bundleFacilities, "bundleFacilities"));
		this.elevatorFacilityIdsByStation = indexElevatorFacilitiesByStation(this.bundleFacilities);
		this.bundleStationExits = List.copyOf(Objects.requireNonNull(bundleStationExits, "bundleStationExits"));
	}

	/** 시설 목록 없이 경로 탐색 런타임만 만든다. 번들 컴파일러는 아래 시설 목록 판을 쓴다. */
	public static RaptorRouteBundleRuntimeView compile(
		String routeBundleSha256,
		long generation,
		RouteTimetable timetable
	) {
		return compile(routeBundleSha256, generation, timetable, List.of(), Map.of());
	}

	/** 공식 운임만 담고 시설 목록 없이 만든다. */
	public static RaptorRouteBundleRuntimeView compile(
		String routeBundleSha256,
		long generation,
		RouteTimetable timetable,
		Map<String, OfficialFareQuote> officialFareQuotes
	) {
		return compile(routeBundleSha256, generation, timetable, List.of(), officialFareQuotes);
	}

	/** #419 시설 목록과 #430 공식 운임을 함께 담는다. 정본 역·노선이 없어 역 시간표는 모든 역을 찾지 못함으로 답한다. */
	public static RaptorRouteBundleRuntimeView compile(
		String routeBundleSha256,
		long generation,
		RouteTimetable timetable,
		List<Facility> smrtElevatorFacilities,
		Map<String, OfficialFareQuote> officialFareQuotes
	) {
		return compile(routeBundleSha256, generation, timetable, smrtElevatorFacilities, officialFareQuotes, Set.of());
	}

	/** #476 번들 station_lines(정본 역·노선)를 함께 담아 역 시간표가 같은 세대에서 읽게 한다. */
	public static RaptorRouteBundleRuntimeView compile(
		String routeBundleSha256,
		long generation,
		RouteTimetable timetable,
		List<Facility> smrtElevatorFacilities,
		Map<String, OfficialFareQuote> officialFareQuotes,
		Set<StationLine> canonicalStationLines
	) {
		return compile(
			routeBundleSha256,
			generation,
			timetable,
			smrtElevatorFacilities,
			officialFareQuotes,
			canonicalStationLines,
			Map.of()
		);
	}

	/** 번들 토폴로지의 facility_id별 간선 중 실제 RAPTOR 전환으로 컴파일된 edgeId만 색인으로 보존한다. */
	public static RaptorRouteBundleRuntimeView compile(
		String routeBundleSha256,
		long generation,
		RouteTimetable timetable,
		List<Facility> smrtElevatorFacilities,
		Map<String, OfficialFareQuote> officialFareQuotes,
		Set<StationLine> canonicalStationLines,
		Map<String, Set<String>> candidateFacilityEdgeIds
	) {
		return compile(
			routeBundleSha256,
			generation,
			timetable,
			smrtElevatorFacilities,
			officialFareQuotes,
			canonicalStationLines,
			candidateFacilityEdgeIds,
			Set.of(),
			List.of(),
			List.of()
		);
	}

	/** 정본 역 집합·전체 시설·출입구 카탈로그까지 함께 담아 마스터 저장소와 같은 세대로 읽게 한다. */
	public static RaptorRouteBundleRuntimeView compile(
		String routeBundleSha256,
		long generation,
		RouteTimetable timetable,
		List<Facility> smrtElevatorFacilities,
		Map<String, OfficialFareQuote> officialFareQuotes,
		Set<StationLine> canonicalStationLines,
		Map<String, Set<String>> candidateFacilityEdgeIds,
		Set<String> canonicalStationIds,
		List<BundleFacility> bundleFacilities,
		List<BundleStationExit> bundleStationExits
	) {
		return compileWithFareTables(
			routeBundleSha256,
			generation,
			timetable,
			smrtElevatorFacilities,
			officialFareQuotes,
			canonicalStationLines,
			candidateFacilityEdgeIds,
			canonicalStationIds,
			bundleFacilities,
			bundleStationExits,
			SubwayFareTable.empty(),
			SubwayDistanceTable.empty()
		);
	}

	/** 번들 fare 구성요소의 거리비례 규칙과 지하철 구간 거리 색인까지 함께 싣는다. */
	public static RaptorRouteBundleRuntimeView compileWithFareTables(
		String routeBundleSha256,
		long generation,
		RouteTimetable timetable,
		List<Facility> smrtElevatorFacilities,
		Map<String, OfficialFareQuote> officialFareQuotes,
		Set<StationLine> canonicalStationLines,
		Map<String, Set<String>> candidateFacilityEdgeIds,
		Set<String> canonicalStationIds,
		List<BundleFacility> bundleFacilities,
		List<BundleStationExit> bundleStationExits,
		SubwayFareTable subwayFareTable,
		SubwayDistanceTable subwayDistances
	) {
		return compileWithFareTables(
			routeBundleSha256,
			generation,
			timetable,
			smrtElevatorFacilities,
			officialFareQuotes,
			Map.of(),
			canonicalStationLines,
			candidateFacilityEdgeIds,
			canonicalStationIds,
			bundleFacilities,
			bundleStationExits,
			subwayFareTable,
			subwayDistances
		);
	}

	/** 번들 fare 구성요소의 지하철·ITX 공식 O-D 인용을 분리 보존하고 거리비례 규칙·거리 색인을 함께 싣는다. */
	public static RaptorRouteBundleRuntimeView compileWithFareTables(
		String routeBundleSha256,
		long generation,
		RouteTimetable timetable,
		List<Facility> smrtElevatorFacilities,
		Map<String, OfficialFareQuote> officialFareQuotes,
		Map<String, OfficialFareQuote> itxFareQuotes,
		Set<StationLine> canonicalStationLines,
		Map<String, Set<String>> candidateFacilityEdgeIds,
		Set<String> canonicalStationIds,
		List<BundleFacility> bundleFacilities,
		List<BundleStationExit> bundleStationExits,
		SubwayFareTable subwayFareTable,
		SubwayDistanceTable subwayDistances
	) {
		return compileWithFareTables(
			routeBundleSha256,
			generation,
			timetable,
			smrtElevatorFacilities,
			officialFareQuotes,
			itxFareQuotes,
			canonicalStationLines,
			candidateFacilityEdgeIds,
			canonicalStationIds,
			bundleFacilities,
			bundleStationExits,
			subwayFareTable,
			subwayDistances,
			RouteBundleTransitionFacilityRequirements.empty(),
			Map.of()
		);
	}

	/** 무단차 전환 요구 표와 승강장 노드별 전환 간선 색인까지 함께 싣는다. */
	public static RaptorRouteBundleRuntimeView compileWithFareTables(
		String routeBundleSha256,
		long generation,
		RouteTimetable timetable,
		List<Facility> smrtElevatorFacilities,
		Map<String, OfficialFareQuote> officialFareQuotes,
		Map<String, OfficialFareQuote> itxFareQuotes,
		Set<StationLine> canonicalStationLines,
		Map<String, Set<String>> candidateFacilityEdgeIds,
		Set<String> canonicalStationIds,
		List<BundleFacility> bundleFacilities,
		List<BundleStationExit> bundleStationExits,
		SubwayFareTable subwayFareTable,
		SubwayDistanceTable subwayDistances,
		RouteBundleTransitionFacilityRequirements transitionFacilityRequirements,
		Map<String, Set<String>> candidateTransitionEdgeIds
	) {
		RouteTimetable requiredTimetable = Objects.requireNonNull(timetable, "timetable");
		return new RaptorRouteBundleRuntimeView(
			routeBundleSha256,
			generation,
			new RouteTimetableRaptorPlanner().compile(requiredTimetable),
			requiredTimetable,
			Objects.requireNonNull(smrtElevatorFacilities, "smrtElevatorFacilities"),
			officialFareQuotes,
			itxFareQuotes,
			subwayFareTable,
			subwayDistances,
			canonicalStationLines,
			candidateFacilityEdgeIds,
			canonicalStationIds,
			bundleFacilities,
			bundleStationExits,
			transitionFacilityRequirements,
			candidateTransitionEdgeIds
		);
	}

	/**
	 * 사전 컴파일된 바이너리 RAPTOR 인덱스({@code raptor-index.bin.zst} + SHA-256)에서 런타임을 직접 복원한다.
	 * 무단차 전환 요구 표와 승강장 노드별 전환 간선 색인도 함께 싣는다.
	 */
	public static RaptorRouteBundleRuntimeView fromBinaryIndex(
		String routeBundleSha256,
		long generation,
		byte[] binaryIndexBytes,
		String expectedBinaryIndexSha256,
		Supplier<RouteTimetable> lazyStationTimetableSupplier,
		List<Facility> smrtElevatorFacilities,
		Map<String, OfficialFareQuote> officialFareQuotes,
		Map<String, OfficialFareQuote> itxFareQuotes,
		Set<StationLine> canonicalStationLines,
		Map<String, Set<String>> candidateFacilityEdgeIds,
		Set<String> canonicalStationIds,
		List<BundleFacility> bundleFacilities,
		List<BundleStationExit> bundleStationExits,
		SubwayFareTable subwayFareTable,
		SubwayDistanceTable subwayDistances,
		RouteBundleTransitionFacilityRequirements transitionFacilityRequirements,
		Map<String, Set<String>> candidateTransitionEdgeIds
	) {
		RaptorCompiledTimetable decoded = RaptorBinaryIndexCodec.decode(
			binaryIndexBytes, expectedBinaryIndexSha256, routeBundleSha256, generation);
		RaptorRouteBundleRuntimeView view = new RaptorRouteBundleRuntimeView(
			routeBundleSha256,
			generation,
			decoded,
			null,
			Objects.requireNonNull(smrtElevatorFacilities, "smrtElevatorFacilities"),
			officialFareQuotes,
			itxFareQuotes,
			subwayFareTable,
			subwayDistances,
			canonicalStationLines,
			candidateFacilityEdgeIds,
			canonicalStationIds,
			bundleFacilities,
			bundleStationExits,
			transitionFacilityRequirements,
			candidateTransitionEdgeIds
		);
		view.lazyTimetableSupplierForStationIndex = Objects.requireNonNull(
			lazyStationTimetableSupplier, "lazyStationTimetableSupplier");
		return view;
	}

	@Override
	public String routeBundleSha256() {
		return routeBundleSha256;
	}

	@Override
	public long generation() {
		return generation;
	}

	RaptorCompiledTimetable compiledTimetable() {
		return compiledTimetable;
	}

	RaptorRouteBundleRuntimeView withGeneration(long targetGeneration) {
		if (generation == targetGeneration) {
			return this;
		}
		var copy = new RaptorRouteBundleRuntimeView(
			routeBundleSha256,
			targetGeneration,
			compiledTimetable,
			pendingTimetableForStationIndex,
			smrtElevatorFacilities,
			officialFareQuotes,
			itxFareQuotes,
			subwayFareTable,
			subwayDistances,
			canonicalStationLines,
			transitionEdgeIdsByFacility,
			canonicalStationIds,
			bundleFacilities,
			bundleStationExits,
			transitionFacilityRequirements,
			transitionEdgeIdsByTransitionKey,
			true
		);
		StationTimetableIndex cached = stationTimetableIndex.get();
		if (cached != null) {
			copy.stationTimetableIndex.set(cached);
			copy.pendingTimetableForStationIndex = null;
		} else {
			copy.lazyTimetableSupplierForStationIndex = this.lazyTimetableSupplierForStationIndex;
		}
		return copy;
	}

	@Override
	public void prewarmServiceDays(LocalDate... serviceDates) {
		if (serviceDates == null) {
			return;
		}
		for (LocalDate serviceDate : serviceDates) {
			if (serviceDate != null) {
				compiledTimetable.activeServiceDay(serviceDate);
			}
		}
	}

	@Override
	public List<Facility> smrtElevatorFacilities() {
		return smrtElevatorFacilities;
	}

	@Override
	public Set<String> transitionEdgeIdsForFacility(String facilityId) {
		if (facilityId == null || facilityId.isBlank()) {
			return Set.of();
		}
		return transitionEdgeIdsForOutOfServiceFacilities(Set.of(facilityId));
	}

	@Override
	public Set<String> transitionEdgeIdsForOutOfServiceFacilities(Set<String> facilityIds) {
		if (facilityIds == null || facilityIds.isEmpty()) {
			return Set.of();
		}
		LinkedHashSet<String> edgeIds = new LinkedHashSet<>();
		for (String facilityId : facilityIds) {
			if (facilityId == null || facilityId.isBlank()) {
				continue;
			}
			edgeIds.addAll(transitionEdgeIdsByFacility.getOrDefault(facilityId, Set.of()));
		}
		if (!transitionFacilityRequirements.isEmpty() && transitionFacilityRequirements.affectsAny(facilityIds)) {
			for (String transitionKey : transitionFacilityRequirements.transitionKeys()) {
				if (!transitionFacilityRequirements.isPassable(transitionKey, facilityIds)) {
					edgeIds.addAll(transitionEdgeIdsByTransitionKey.getOrDefault(transitionKey, Set.of()));
				}
			}
		}
		return edgeIds.isEmpty() ? Set.of() : Set.copyOf(edgeIds);
	}

	@Override
	public Set<String> canonicalStationIds() {
		return canonicalStationIds;
	}

	@Override
	public List<BundleFacility> bundleFacilities() {
		return bundleFacilities;
	}

	@Override
	public List<String> elevatorFacilityIdsForStation(String stationId) {
		if (stationId == null || stationId.isBlank()) {
			return List.of();
		}
		return elevatorFacilityIdsByStation.getOrDefault(stationId, List.of());
	}

	private static Map<String, List<String>> indexElevatorFacilitiesByStation(List<BundleFacility> facilities) {
		if (facilities.isEmpty()) {
			return Map.of();
		}
		Map<String, List<String>> grouped = new LinkedHashMap<>();
		for (BundleFacility facility : facilities) {
			if ("ELEVATOR".equalsIgnoreCase(facility.type())) {
				grouped.computeIfAbsent(facility.stationId(), ignored -> new java.util.ArrayList<>()).add(facility.id());
			}
		}
		if (grouped.isEmpty()) {
			return Map.of();
		}
		Map<String, List<String>> immutable = new LinkedHashMap<>(grouped.size());
		grouped.forEach((stationId, ids) -> immutable.put(stationId, List.copyOf(ids)));
		return Map.copyOf(immutable);
	}

	@Override
	public List<BundleStationExit> bundleStationExits() {
		return bundleStationExits;
	}

	private static Map<String, Set<String>> filterCompiledTransitionEdges(
		RaptorCompiledTimetable compiledTimetable,
		Map<String, Set<String>> candidateFacilityEdgeIds
	) {
		if (candidateFacilityEdgeIds == null || candidateFacilityEdgeIds.isEmpty()) {
			return Map.of();
		}
		Map<String, Set<String>> filtered = new LinkedHashMap<>();
		for (var entry : candidateFacilityEdgeIds.entrySet()) {
			String facilityId = entry.getKey();
			if (facilityId == null || facilityId.isBlank() || entry.getValue() == null || entry.getValue().isEmpty()) {
				continue;
			}
			LinkedHashSet<String> transitionEdgeIds = new LinkedHashSet<>();
			for (String edgeId : entry.getValue()) {
				if (edgeId != null && !edgeId.isBlank() && compiledTimetable.transitionIdsForEdge(edgeId).length > 0) {
					transitionEdgeIds.add(edgeId);
				}
			}
			if (!transitionEdgeIds.isEmpty()) {
				filtered.put(facilityId, Set.copyOf(transitionEdgeIds));
			}
		}
		return filtered.isEmpty() ? Map.of() : Map.copyOf(filtered);
	}

	public Map<String, OfficialFareQuote> officialFareQuotes() {
		return Collections.unmodifiableMap(officialFareQuotes);
	}

	public FareCatalog fareCatalog() {
		return fareCatalog;
	}

	// #476 F3: 역 시간표 색인은 이 세대 객체에 묶어 처음 쓰일 때 한 번만 만든다. 세대가 바뀌면 새 객체가 새 색인을 만들고,
	// 이전 세대 색인은 그 세대 객체와 함께 버려진다.
	@Override
	public StationTimetableIndex stationTimetableIndex() {
		StationTimetableIndex cached = stationTimetableIndex.get();
		if (cached != null) return cached;
		synchronized (stationTimetableIndexLock) {
			cached = stationTimetableIndex.get();
			if (cached == null) {
				RouteTimetable sourceTimetable = pendingTimetableForStationIndex;
				if (sourceTimetable == null) {
					sourceTimetable = Objects.requireNonNull(
						Objects.requireNonNull(lazyTimetableSupplierForStationIndex, "station timetable source").get(),
						"timetable");
				}
				cached = StationTimetableIndex.of(sourceTimetable);
				stationTimetableIndex.set(cached);
				pendingTimetableForStationIndex = null;
				lazyTimetableSupplierForStationIndex = null;
			}
			return cached;
		}
	}

	@Override
	public Set<StationLine> canonicalStationLines() {
		return canonicalStationLines;
	}

	private static String requireSha256(String value) {
		Objects.requireNonNull(value, "routeBundleSha256");
		if (!Sha256Hex.isLowercaseHex64(value)) {
			throw new IllegalArgumentException("routeBundleSha256 must be lowercase SHA-256");
		}
		return value;
	}
}
