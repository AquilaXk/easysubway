package com.easysubway.route.application.service;

import com.easysubway.route.application.port.in.RouteSearchUseCase;
import com.easysubway.route.application.port.in.SearchInternalRouteCommand;
import com.easysubway.route.application.port.in.SearchRouteCommand;
import com.easysubway.route.application.port.in.SubmitRouteFeedbackCommand;
import com.easysubway.route.application.port.out.LoadRouteSearchPort;
import com.easysubway.route.application.port.out.RealtimeArrivalResolver;
import com.easysubway.route.application.port.out.SaveRouteFeedbackPort;
import com.easysubway.route.application.port.out.SaveRouteSearchPort;
import com.easysubway.route.application.service.RouteSearchAccessibilityAndStepBuilder.DirectLine;
import com.easysubway.route.application.service.RouteSearchAccessibilityAndStepBuilder.MultiTransferRoute;
import com.easysubway.route.application.service.RouteSearchAccessibilityAndStepBuilder.RoutePlan;
import com.easysubway.route.application.service.RouteSearchAccessibilityAndStepBuilder.RouteSegment;
import com.easysubway.route.domain.EtaConfidence;
import com.easysubway.route.domain.EtaSource;
import com.easysubway.route.domain.InternalRouteResult;
import com.easysubway.route.domain.InvalidRouteFeedbackException;
import com.easysubway.route.domain.InvalidRouteSearchException;
import com.easysubway.route.domain.RouteFeedback;
import com.easysubway.route.domain.RouteNotFoundException;
import com.easysubway.route.domain.RouteProfileWeight;
import com.easysubway.route.domain.RouteRefreshResult;
import com.easysubway.route.domain.RouteRefreshStatus;
import com.easysubway.route.domain.RouteSearchNotFoundException;
import com.easysubway.route.domain.RouteSearchResult;
import com.easysubway.route.domain.RouteSearchStatus;
import com.easysubway.route.domain.RouteStep;
import com.easysubway.route.domain.RouteWarning;
import com.easysubway.route.domain.RouteWarningCode;
import com.easysubway.transit.application.port.out.LoadTransitMasterPort;
import com.easysubway.transit.domain.Station;
import com.easysubway.transit.domain.StationLine;
import com.easysubway.transit.domain.StationNotFoundException;
import com.easysubway.transit.domain.SubwayLine;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.PriorityQueue;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

@Service
public final class RouteSearchService implements RouteSearchUseCase {

	private final LoadRouteSearchPort loadRouteSearchPort;
	private final SaveRouteSearchPort saveRouteSearchPort;
	private final SaveRouteFeedbackPort saveRouteFeedbackPort;
	private final LoadTransitMasterPort loadTransitMasterPort;
	private final Clock clock;
	private final RouteSearchRealtimeOverlaySupport realtimeOverlaySupport;
	private final InternalStationRoutePlanner internalStationRoutePlanner;
	private final RouteSearchAccessibilityAndStepBuilder accessibilityAndStepBuilder;

	@Autowired
	public RouteSearchService(
		LoadRouteSearchPort loadRouteSearchPort,
		SaveRouteSearchPort saveRouteSearchPort,
		SaveRouteFeedbackPort saveRouteFeedbackPort,
		LoadTransitMasterPort loadTransitMasterPort,
		ObjectProvider<RealtimeArrivalResolver> realtimeArrivalResolver
	) {
		this(
			loadRouteSearchPort,
			saveRouteSearchPort,
			saveRouteFeedbackPort,
			loadTransitMasterPort,
			Clock.systemUTC(),
			realtimeArrivalResolver.getIfAvailable()
		);
	}

	public RouteSearchService(
		LoadRouteSearchPort loadRouteSearchPort,
		SaveRouteSearchPort saveRouteSearchPort,
		SaveRouteFeedbackPort saveRouteFeedbackPort,
		LoadTransitMasterPort loadTransitMasterPort,
		Clock clock,
		RealtimeArrivalResolver realtimeArrivalResolver
	) {
		this.loadRouteSearchPort = loadRouteSearchPort;
		this.saveRouteSearchPort = saveRouteSearchPort;
		this.saveRouteFeedbackPort = saveRouteFeedbackPort;
		this.loadTransitMasterPort = loadTransitMasterPort;
		this.clock = clock;
		this.realtimeOverlaySupport = new RouteSearchRealtimeOverlaySupport(
			loadTransitMasterPort, clock, realtimeArrivalResolver);
		this.internalStationRoutePlanner = new InternalStationRoutePlanner(loadTransitMasterPort);
		this.accessibilityAndStepBuilder = new RouteSearchAccessibilityAndStepBuilder(
			loadTransitMasterPort, internalStationRoutePlanner, clock);
	}

	@Override
	public boolean supportsRealtimeOverlay() {
		return realtimeOverlaySupport.supportsRealtimeOverlay();
	}

	@Override
	public RouteSearchResult searchRoute(SearchRouteCommand command) {
		return searchRouteAlternatives(command, 1).getFirst();
	}

	public List<RouteSearchResult> searchRouteAlternatives(SearchRouteCommand command, int alternativeCount) {
		return planRouteAlternatives(command, alternativeCount).stream()
			.map(saveRouteSearchPort::saveRouteSearch)
			.toList();
	}

	@Override
	public List<RouteSearchResult> planRouteAlternatives(SearchRouteCommand command, int alternativeCount) {
		return buildRouteSearchAlternatives(command, alternativeCount);
	}

	@Override
	public void validateRouteSearch(SearchRouteCommand command) {
		validatedRouteStations(command);
	}

	@Override
	public List<RouteSearchResult> applyRealtimeToTimetableCandidates(
		SearchRouteCommand command,
		List<RouteSearchResult> timetableResults
	) {
		if (!command.useRealtime()) {
			return List.copyOf(timetableResults);
		}
		return timetableResults.stream()
			.map(result -> withSteps(result, realtimeOverlaySupport.realtimeAwareRouteSteps(command, result.steps())))
			.toList();
	}

	@Override
	public TimetableRealtimeUpdates resolveTimetableRealtime(List<TimetableRealtimeQuery> queries) {
		return realtimeOverlaySupport.resolveTimetableRealtime(queries);
	}

	@Override
	public InternalRouteResult searchInternalRoute(SearchInternalRouteCommand command) {
		return internalStationRoutePlanner.searchInternalRoute(command);
	}

	@Override
	public RouteSearchResult getRouteSearch(String routeSearchId) {
		if (routeSearchId == null || routeSearchId.isBlank()) {
			throw new RouteSearchNotFoundException();
		}
		return loadRouteSearchPort.loadRouteSearch(routeSearchId)
			.orElseThrow(RouteSearchNotFoundException::new);
	}

	@Override
	public RouteRefreshResult refreshRoute(String routeSearchId) {
		RouteSearchResult routeSearch = getRouteSearch(routeSearchId);
		RouteRefreshStatus status = refreshStatus(routeSearch);
		return new RouteRefreshResult(
			routeSearch.routeSearchId(),
			status,
			routeSearch,
			LocalDateTime.now(clock),
			routeSearch.etaSource(),
			etaConfidence(routeSearch),
			sourceLabel(status, routeSearch),
			reasonCodes(status, routeSearch)
		);
	}

	@Override
	public RouteFeedback submitRouteFeedback(SubmitRouteFeedbackCommand command) {
		requireFeedbackCommand(command);
		String routeSearchId = command.routeSearchId().trim();
		if (loadRouteSearchPort.loadRouteSearch(routeSearchId).isEmpty()) {
			throw new RouteSearchNotFoundException();
		}
		return saveRouteFeedbackPort.saveRouteFeedback(new RouteFeedback(
			newRouteFeedbackId(),
			routeSearchId,
			command.userId().trim(),
			command.rating(),
			normalizeFeedbackComment(command.comment()),
			normalizeItineraryId(command.itineraryId()),
			command.mobilityType(),
			command.constraintMode(),
			command.etaSource(),
			command.etaOffsetBucket(),
			command.etaFeedbackOptedIn(),
			LocalDateTime.now(clock)
		));
	}

	private static RouteSearchResult withSteps(RouteSearchResult result, List<RouteStep> steps) {
		return new RouteSearchResult(
			result.routeSearchId(),
			result.originStationId(),
			result.originStationName(),
			result.destinationStationId(),
			result.destinationStationName(),
			result.mobilityType(),
			result.status(),
			result.lineId(),
			result.lineName(),
			result.score(),
			steps,
			result.warnings(),
			result.blockedReasons(),
			result.createdAt(),
			result.objectiveTags(),
			result.officialFare()
		);
	}

	private List<RouteSearchResult> buildRouteSearchAlternatives(SearchRouteCommand command, int alternativeCount) {
		RouteStations routeStations = validatedRouteStations(command);
		Station origin = routeStations.origin();
		Station destination = routeStations.destination();

		RouteProfileWeight profileWeight = RouteProfileWeight.from(command.mobilityType(), command.constraintMode());
		List<RoutePlan> routePlans = findRoutePlans(
			origin.id(),
			destination.id(),
			profileWeight,
			command.maxTransfers(),
			Math.max(1, alternativeCount)
		);
		if (routePlans.isEmpty()) {
			throw new RouteNotFoundException();
		}
		return routePlans.stream()
			.map(routePlan -> routeSearchResult(command, origin, destination, profileWeight, routePlan))
			.toList();
	}

	private RouteStations validatedRouteStations(SearchRouteCommand command) {
		requireCommand(command);
		Station origin = loadActiveStation(command.originStationId());
		Station destination = loadActiveStation(command.destinationStationId());
		if (origin.id().equals(destination.id())) {
			throw new InvalidRouteSearchException("출발역과 도착역이 달라야 합니다.");
		}
		return new RouteStations(origin, destination);
	}

	private record RouteStations(Station origin, Station destination) {
	}

	private RouteSearchResult routeSearchResult(
		SearchRouteCommand command,
		Station origin,
		Station destination,
		RouteProfileWeight profileWeight,
		RoutePlan routePlan
	) {
		List<String> accessibilityStationIds = routePlan.accessibilityStationIds(origin.id(), destination.id());
		boolean stairOnlyAccess = accessibilityAndStepBuilder.hasStairOnlyAccess(accessibilityStationIds);
		List<RouteWarning> warnings = accessibilityAndStepBuilder.routeWarnings(accessibilityStationIds, stairOnlyAccess);

		if (profileWeight.blocksStairOnlyAccess() && stairOnlyAccess) {
			return new RouteSearchResult(
				newRouteSearchId(),
				origin.id(),
				origin.nameKo(),
				destination.id(),
				destination.nameKo(),
				command.mobilityType(),
				RouteSearchStatus.BLOCKED,
				routePlan.lineId(),
				routePlan.lineName(),
				0,
				List.of(),
				warnings,
				List.of("계단 없는 역 접근 경로를 확인할 수 없습니다."),
				LocalDateTime.now(clock)
			);
		}

		List<RouteStep> routeSteps = realtimeOverlaySupport.realtimeAwareRouteSteps(
			command,
			accessibilityAndStepBuilder.routeSteps(origin, destination, routePlan, profileWeight)
		);
		return new RouteSearchResult(
			newRouteSearchId(),
			origin.id(),
			origin.nameKo(),
			destination.id(),
			destination.nameKo(),
			command.mobilityType(),
			RouteSearchStatus.FOUND,
			routePlan.lineId(),
			routePlan.lineName(),
			RouteSearchAccessibilityAndStepBuilder.routeScore(profileWeight, routePlan, warnings),
			routeSteps,
			warnings,
			List.of(),
			LocalDateTime.now(clock)
		);
	}

	private static RouteRefreshStatus refreshStatus(RouteSearchResult routeSearch) {
		if (routeSearch.status() != RouteSearchStatus.FOUND || routeSearch.steps().isEmpty()) {
			return RouteRefreshStatus.REROUTE_REQUIRED;
		}
		if (routeSearch.etaSource() == EtaSource.PLANNED_WITHOUT_REALTIME
			|| hasWarning(routeSearch, RouteWarningCode.STALE_ACCESSIBILITY_DATA)) {
			return RouteRefreshStatus.PLANNED_WITHOUT_REALTIME;
		}
		if (routeSearch.etaSource() == EtaSource.REALTIME
			|| routeSearch.etaSource() == EtaSource.MIXED) {
			return RouteRefreshStatus.UPDATED_ETA;
		}
		return RouteRefreshStatus.UNCHANGED;
	}

	private static EtaConfidence etaConfidence(RouteSearchResult routeSearch) {
		return switch (routeSearch.etaSource()) {
			case REALTIME -> EtaConfidence.HIGH;
			case MIXED -> EtaConfidence.MEDIUM;
			case PLANNED -> EtaConfidence.MEDIUM;
			case STATIC_BACKEND_ESTIMATE, PLANNED_WITHOUT_REALTIME -> EtaConfidence.LOW;
		};
	}

	private static String sourceLabel(RouteRefreshStatus status, RouteSearchResult routeSearch) {
		return switch (status) {
			case UPDATED_ETA -> "실시간 도착 정보 기준";
			case PLANNED_WITHOUT_REALTIME -> "최근 확인 시간이 오래되어 계획 시간으로 안내";
			case REROUTE_REQUIRED -> "경로를 다시 찾아야 합니다";
			case UNCHANGED -> routeSearch.etaSource() == EtaSource.PLANNED
				? "계획 시간 기준"
				: routeSearch.etaSource() == EtaSource.STATIC_BACKEND_ESTIMATE
					? "상수 추정 기준"
					: "기존 안내 유지";
		};
	}

	private static List<String> reasonCodes(RouteRefreshStatus status, RouteSearchResult routeSearch) {
		List<String> reasons = new ArrayList<>();
		if (status == RouteRefreshStatus.REROUTE_REQUIRED) {
			reasons.add("REROUTE_REQUIRED");
		}
		if (status == RouteRefreshStatus.PLANNED_WITHOUT_REALTIME) {
			reasons.add("PLANNED_WITHOUT_REALTIME");
		}
		routeSearch.warnings().stream()
			.map(warning -> warning.code().name())
			.forEach(reasons::add);
		return List.copyOf(reasons.stream().distinct().toList());
	}

	private static boolean hasWarning(RouteSearchResult routeSearch, RouteWarningCode warningCode) {
		return routeSearch.warnings().stream()
			.anyMatch(warning -> warning.code() == warningCode);
	}

	private static void requireCommand(SearchRouteCommand command) {
		if (command.originStationId() == null || command.originStationId().isBlank()) {
			throw new InvalidRouteSearchException("출발역을 선택해야 합니다.");
		}
		if (command.destinationStationId() == null || command.destinationStationId().isBlank()) {
			throw new InvalidRouteSearchException("도착역을 선택해야 합니다.");
		}
		if (command.mobilityType() == null) {
			throw new InvalidRouteSearchException("이동 유형을 선택해야 합니다.");
		}
	}

	private static void requireFeedbackCommand(SubmitRouteFeedbackCommand command) {
		if (command == null || command.routeSearchId() == null || command.routeSearchId().isBlank()) {
			throw new RouteSearchNotFoundException();
		}
		if (command.userId() == null || command.userId().isBlank()) {
			throw new InvalidRouteFeedbackException("피드백 작성자를 확인해야 합니다.");
		}
		if (command.rating() == null) {
			throw new InvalidRouteFeedbackException("피드백 평가를 선택해야 합니다.");
		}
		if (!command.etaFeedbackOptedIn()) {
			return;
		}
		if (command.itineraryId() == null || command.itineraryId().isBlank()
			|| command.mobilityType() == null
			|| command.constraintMode() == null
			|| command.etaSource() == null
			|| command.etaOffsetBucket() == null) {
			throw new InvalidRouteFeedbackException("ETA 보정 피드백은 경로, 이동 조건, ETA 출처, offset bucket이 필요합니다.");
		}
	}

	private static String normalizeFeedbackComment(String comment) {
		if (comment == null) {
			return "";
		}
		return comment.trim();
	}

	private static String normalizeItineraryId(String itineraryId) {
		if (itineraryId == null) {
			return "";
		}
		return itineraryId.trim();
	}

	private Station loadActiveStation(String stationId) {
		return loadTransitMasterPort.loadStations()
			.stream()
			.filter(Station::active)
			.filter(station -> station.id().equals(stationId))
			.findFirst()
			.orElseThrow(StationNotFoundException::new);
	}

	private List<RoutePlan> findRoutePlans(
		String originStationId,
		String destinationStationId,
		RouteProfileWeight profileWeight,
		int maxTransfers,
		int candidateLimit
	) {
		List<RoutePlan> candidates = new ArrayList<>();
		findDirectLine(originStationId, destinationStationId)
			.map(RoutePlan::direct)
			.ifPresent(candidates::add);
		if (maxTransfers >= 1) {
			findOneTransferRoutes(originStationId, destinationStationId, profileWeight)
				.stream()
				.map(RoutePlan::transfer)
				.forEach(candidates::add);
		}
		if (maxTransfers >= 2) {
			findMultiTransferRoutes(originStationId, destinationStationId, profileWeight, maxTransfers)
				.stream()
				.map(RoutePlan::multiTransfer)
				.forEach(candidates::add);
		}
		Set<String> signatures = new HashSet<>();
		return candidates.stream()
			.sorted(routePlanComparator(originStationId, destinationStationId, profileWeight))
			.filter(routePlan -> signatures.add(routePlanSignature(routePlan, originStationId, destinationStationId)))
			.limit(Math.max(1, candidateLimit))
			.toList();
	}

	private Comparator<RoutePlan> routePlanComparator(
		String originStationId,
		String destinationStationId,
		RouteProfileWeight profileWeight
	) {
		return Comparator.comparingInt((RoutePlan routePlan) ->
				accessibilityAndStepBuilder.routeAccessibilityRank(
					routePlan, originStationId, destinationStationId, profileWeight))
			.thenComparingInt(routePlan ->
				accessibilityAndStepBuilder.routeCandidateCost(
					routePlan, originStationId, destinationStationId, profileWeight))
			.thenComparingInt(RoutePlan::transferCount)
			.thenComparing(RoutePlan::lineName);
	}

	private static String routePlanSignature(RoutePlan routePlan, String originStationId, String destinationStationId) {
		return routePlan.lineId() + "|" + String.join(">", routePlan.accessibilityStationIds(originStationId, destinationStationId));
	}

	private Optional<DirectLine> findDirectLine(String originStationId, String destinationStationId) {
		Map<String, SubwayLine> activeLinesById = loadTransitMasterPort.loadLines()
			.stream()
			.filter(SubwayLine::active)
			.collect(Collectors.toMap(SubwayLine::id, Function.identity()));

		Map<String, StationLine> originLinesByLineId = loadTransitMasterPort.loadStationLines()
			.stream()
			.filter(stationLine -> stationLine.stationId().equals(originStationId))
			.filter(stationLine -> activeLinesById.containsKey(stationLine.lineId()))
			.collect(Collectors.toMap(StationLine::lineId, Function.identity()));

		return loadTransitMasterPort.loadStationLines()
			.stream()
			.filter(stationLine -> stationLine.stationId().equals(destinationStationId))
			.filter(stationLine -> originLinesByLineId.containsKey(stationLine.lineId()))
			.filter(stationLine -> activeLinesById.containsKey(stationLine.lineId()))
			.map(destinationLine -> new DirectLine(
				activeLinesById.get(destinationLine.lineId()),
				originLinesByLineId.get(destinationLine.lineId()),
				destinationLine
			))
			.min(Comparator.comparingInt(DirectLine::stopCount));
	}

	private List<TransferRoute> findOneTransferRoutes(
		String originStationId,
		String destinationStationId,
		RouteProfileWeight profileWeight
	) {
		Map<String, Boolean> stairOnlyAccessCache = new HashMap<>();
		Map<String, Boolean> lowAccessibilityDataCache = new HashMap<>();
		Predicate<String> stairOnlyAccess = stationId ->
			stairOnlyAccessCache.computeIfAbsent(stationId, accessibilityAndStepBuilder::hasStairOnlyAccess);
		Predicate<String> lowAccessibilityData = stationId ->
			lowAccessibilityDataCache.computeIfAbsent(stationId, accessibilityAndStepBuilder::hasLowAccessibilityData);

		return new TransferRouteGraph(
			loadTransitMasterPort.loadLines(),
			loadTransitMasterPort.loadStations(),
			loadTransitMasterPort.loadStationLines()
		).findOneTransferRoutes(
			originStationId,
			destinationStationId,
			profileWeight,
			stairOnlyAccess,
			lowAccessibilityData
		);
	}

	private List<MultiTransferRoute> findMultiTransferRoutes(
		String originStationId,
		String destinationStationId,
		RouteProfileWeight profileWeight,
		int maxTransfers
	) {
		Map<String, SubwayLine> activeLinesById = loadTransitMasterPort.loadLines()
			.stream()
			.filter(SubwayLine::active)
			.collect(Collectors.toMap(SubwayLine::id, Function.identity()));
		Map<String, Station> activeStationsById = loadTransitMasterPort.loadStations()
			.stream()
			.filter(Station::active)
			.collect(Collectors.toMap(Station::id, Function.identity()));
		List<StationLine> activeStationLines = loadTransitMasterPort.loadStationLines()
			.stream()
			.filter(stationLine -> activeLinesById.containsKey(stationLine.lineId()))
			.filter(stationLine -> activeStationsById.containsKey(stationLine.stationId()))
			.toList();
		Map<String, List<StationLine>> stationLinesByStationId = activeStationLines.stream()
			.collect(Collectors.groupingBy(StationLine::stationId));
		Map<String, List<StationLine>> stationLinesByLineId = activeStationLines.stream()
			.collect(Collectors.groupingBy(StationLine::lineId));
		PriorityQueue<MultiTransferCandidate> queue = new PriorityQueue<>(
			Comparator.comparingInt(MultiTransferCandidate::cost)
				.thenComparingInt(candidate -> candidate.segments().size())
		);
		for (StationLine originLine : stationLinesByStationId.getOrDefault(originStationId, List.of())) {
			queue.add(new MultiTransferCandidate(originLine, List.of(), Set.of(originStationId + ":" + originLine.lineId())));
		}

		List<MultiTransferRoute> routes = new ArrayList<>();
		while (!queue.isEmpty()) {
			MultiTransferCandidate current = queue.poll();
			for (StationLine lineStop : stationLinesByLineId.getOrDefault(current.currentLine().lineId(), List.of())) {
				if (lineStop.stationId().equals(current.currentLine().stationId())) {
					continue;
				}
				List<RouteSegment> nextSegments = appendSegment(current.segments(), current.currentLine(), lineStop);
				if (lineStop.stationId().equals(destinationStationId)) {
					routes.add(new MultiTransferRoute(nextSegments, activeLinesById, activeStationsById));
					continue;
				}
				int nextTransferCount = nextSegments.size();
				if (nextTransferCount > maxTransfers) {
					continue;
				}
				for (StationLine transferLine : stationLinesByStationId.getOrDefault(lineStop.stationId(), List.of())) {
					if (transferLine.lineId().equals(lineStop.lineId())) {
						continue;
					}
					String visitKey = transferLine.stationId() + ":" + transferLine.lineId();
					if (current.visited().contains(visitKey)) {
						continue;
					}
					Set<String> visited = new HashSet<>(current.visited());
					visited.add(visitKey);
					queue.add(new MultiTransferCandidate(
						transferLine,
						nextSegments,
						Set.copyOf(visited)
					));
				}
			}
		}
		return routes.stream()
			.filter(route -> route.transferCount() <= maxTransfers)
			.sorted(Comparator.comparingInt((MultiTransferRoute route) ->
					accessibilityAndStepBuilder.accessibilityRank(
						route.accessibilityStationIds(originStationId, destinationStationId), profileWeight))
				.thenComparingInt(route -> accessibilityAndStepBuilder.accessibilityAwareCost(
					route.stopCount(),
					route.transferCount(),
					route.accessibilityStationIds(originStationId, destinationStationId),
					profileWeight
				))
				.thenComparingInt(MultiTransferRoute::transferCount)
				.thenComparing(MultiTransferRoute::lineName))
			.toList();
	}

	private static List<RouteSegment> appendSegment(List<RouteSegment> segments, StationLine from, StationLine to) {
		List<RouteSegment> next = new ArrayList<>(segments);
		next.add(new RouteSegment(from, to));
		return List.copyOf(next);
	}

	private static String newRouteSearchId() {
		return "route-" + UUID.randomUUID();
	}

	private static String newRouteFeedbackId() {
		return "route-feedback-" + UUID.randomUUID();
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

	private record MultiTransferCandidate(
		StationLine currentLine,
		List<RouteSegment> segments,
		Set<String> visited
	) {

		int cost() {
			return segments.stream()
				.mapToInt(RouteSegment::stopCount)
				.sum() + segments.size() * 100;
		}
	}
}

enum AccessNoPathReason {
	BLOCKED,
	UNKNOWN,
	UNSUPPORTED,
	NO_DATA
}

record AccessPath(
	int estimatedMinutes,
	int distanceMeters,
	boolean includesStairs,
	String stairAccessState,
	List<String> evidenceSources,
	AccessNoPathReason noPathReason,
	List<String> reasonCodes
) {

	static AccessPath found(
		int estimatedMinutes,
		int distanceMeters,
		boolean includesStairs,
		String stationId,
		String lineId,
		String evidenceKind
	) {
		List<String> evidenceSources = new ArrayList<>();
		evidenceSources.add("station:" + stationId);
		if (lineId != null && !lineId.isBlank()) {
			evidenceSources.add("line:" + lineId);
		}
		evidenceSources.add("access:" + evidenceKind);
		return new AccessPath(
			estimatedMinutes,
			distanceMeters,
			includesStairs,
			includesStairs ? "STAIR_ONLY" : "UNKNOWN",
			List.copyOf(evidenceSources),
			null,
			List.of()
		);
	}

	static AccessPath transfer(
		String stationId,
		String fromLineId,
		String toLineId,
		boolean includesStairs,
		RouteProfileWeight profileWeight
	) {
		return new AccessPath(
			profileWeight.profiledMinutes(360),
			260,
			includesStairs,
			includesStairs ? "STAIR_ONLY" : "UNKNOWN",
			List.of("station:" + stationId, "transfer:" + fromLineId + ":" + toLineId, "access:transfer"),
			null,
			List.of()
		);
	}

	static AccessPath blocked(List<String> reasonCodes) {
		return noPath(AccessNoPathReason.BLOCKED, reasonCodes);
	}

	static AccessPath unknown(List<String> reasonCodes) {
		return noPath(AccessNoPathReason.UNKNOWN, reasonCodes);
	}

	static AccessPath unsupported(List<String> reasonCodes) {
		return noPath(AccessNoPathReason.UNSUPPORTED, reasonCodes);
	}

	static AccessPath noData() {
		return noPath(AccessNoPathReason.NO_DATA, List.of("NO_DATA"));
	}

	private static AccessPath noPath(AccessNoPathReason reason, List<String> reasonCodes) {
		return new AccessPath(0, 0, false, "UNKNOWN", List.of(), reason, List.copyOf(reasonCodes));
	}
}

final class AccessGraphRouter {

	AccessPath entryAccess(
		String stationId,
		String lineId,
		boolean includesStairs,
		RouteProfileWeight profileWeight
	) {
		if (profileWeight.blocksStairOnlyAccess() && includesStairs) {
			return AccessPath.blocked(List.of("STAIR_ONLY_ACCESS"));
		}
		return AccessPath.found(profileWeight.profiledMinutes(240), 180, includesStairs, stationId, lineId, "entry");
	}

	AccessPath egressAccess(
		String stationId,
		String lineId,
		boolean includesStairs,
		RouteProfileWeight profileWeight
	) {
		if (profileWeight.blocksStairOnlyAccess() && includesStairs) {
			return AccessPath.blocked(List.of("STAIR_ONLY_ACCESS"));
		}
		return AccessPath.found(profileWeight.profiledMinutes(180), 120, includesStairs, stationId, lineId, "egress");
	}

	AccessPath generatedConnector(String edgeId, RouteProfileWeight profileWeight) {
		if (profileWeight.blocksStairOnlyAccess()) {
			return AccessPath.unknown(List.of("GENERATED_CONNECTOR_UNVERIFIED"));
		}
		return AccessPath.found(0, 0, false, edgeId, "", "generated");
	}
}

final class StationPathwayRouter {

	AccessPath transferPath(
		String stationId,
		String fromLineId,
		String toLineId,
		boolean includesStairs,
		RouteProfileWeight profileWeight
	) {
		if (profileWeight.blocksStairOnlyAccess() && includesStairs) {
			return AccessPath.blocked(List.of("STAIR_ONLY_ACCESS"));
		}
		return AccessPath.transfer(stationId, fromLineId, toLineId, includesStairs, profileWeight);
	}
}

record TransferAccess(
	AccessPath path,
	int transferReadyAtMinutes,
	int slackMinutes,
	boolean feasible
) {
}

final class TransferAccessResolver {

	TransferAccess resolve(AccessPath path, int alightAtMinutes, int nextDepartureMinutes) {
		int transferReadyAtMinutes = alightAtMinutes + path.estimatedMinutes();
		return new TransferAccess(
			path,
			transferReadyAtMinutes,
			nextDepartureMinutes - transferReadyAtMinutes,
			nextDepartureMinutes >= transferReadyAtMinutes
		);
	}
}

final class RouteAssembler {

	List<RouteStep> assemble(List<RouteStep> steps) {
		// ponytail: keep this boundary thin until E/F add schedule and realtime inputs.
		return List.copyOf(steps);
	}
}
