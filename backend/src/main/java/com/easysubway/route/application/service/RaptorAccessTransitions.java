package com.easysubway.route.application.service;

import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayEdge;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayNode;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteEdgeEvidence;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteTimetable;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitStopTime;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransferRule;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.OutOfStationFootpath;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.NON_STRICT_PROFILE_MASK;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.NO_TRANSITIONS;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.PLATFORM_BOUNDARY_STATUS;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.STAIR_ACCESS_STEP_FREE;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.STAIR_ACCESS_UNCONFIRMED;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.STRICT_PROFILE_MASK;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.TARGET_FACILITY_TRANSFER;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.TRANSFER_DISTANCE_METERS;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.TRANSFER_DURATION_SECONDS;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.WARNING_LOW_CONFIDENCE;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.WARNING_STAIRS;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.WARNING_STALE;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.prefersStepFree;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class RaptorAccessTransitions {
	private static final Comparator<Candidate> CANDIDATE_ORDER = Comparator
		.comparingInt(Candidate::durationSeconds)
		.thenComparingInt(candidate -> Integer.bitCount(candidate.warningCodes()))
		.thenComparingInt(Candidate::distanceMeters)
		.thenComparing(candidate -> candidate.edgeId() == null ? "" : candidate.edgeId());
	private final int stationCount;
	private final int lineCount;
	private final long[] transferKeys;
	private final long[] explicitTransferKeys;
	/**
	 * #462: (역, 출발 노선)마다 정렬된 {@link #transferKeys}에서 그 접두사가 시작하는 칸. 칸 {@code p}의 범위는
	 * {@code [transferRangeStart[p], transferRangeStart[p + 1])}이고 그 안에서 도착 노선만 찾는다.
	 */
	private final int[] transferRangeStart;
	private static final int FLAG_WARNING_MASK = 0x7;
	private static final int STAIR_ACCESS_SHIFT = 3;
	private static final int STAIR_ACCESS_MASK = 0x3;
	private static final int FLAG_INCLUDES_STAIRS = 1 << 5;
	private static final int FLAG_OUT_OF_STATION = 1 << 6;
	private static final int FLAG_VERIFIED = 1 << 7;
	private static final int FLAG_HAS_MEASUREMENT = 1 << 8;
	private static final int FLAG_MEASURED_DURATION = 1 << 9;
	private static final int FLAG_VERIFIED_WITH_MEASUREMENT = FLAG_VERIFIED | FLAG_HAS_MEASUREMENT;

	private final int[][] transferTransitions;
	private final int[] durationSeconds;
	private final int[] distanceMeters;
	private final int[] blockedProfiles;
	private final int[] warningProfiles;
	/** 컴파일 시점 비트 플래그: [0..2]=warningCodes, [3..4]=stairAccess, 5=includesStairs, 6=outOfStation, 7=verified, 8=hasMeasurement, 9=measuredDurationPrimary. */
	private final int[] transitionFlags;
	private final String[] edgeIds;
	private final Map<String, int[]> edgeTransitions;
	private final String[] verificationStatuses;
	private final List<OutOfStationFootpath> outOfStationFootpaths;
	/** #469: 전환마다 같은 환승(또는 같은 역 밖 보행)의 동선 후보 묶음. 컴파일 때 한 번 만든다. */
	private final int[][] transitionGroups;
	private final int unsupportedTransferCount;
	private RaptorAccessTransitions(
		int stationCount,
		int lineCount,
		long[] transferKeys,
		long[] explicitTransferKeys,
		int[][] transferTransitions,
		int[] durationSeconds,
		int[] distanceMeters,
		int[] blockedProfiles,
		int[] warningProfiles,
		int[] transitionFlags,
		String[] edgeIds,
		String[] verificationStatuses,
		List<OutOfStationFootpath> outOfStationFootpaths,
		int unsupportedTransferCount
	) {
		this.stationCount = stationCount;
		this.lineCount = lineCount;
		this.transferKeys = transferKeys;
		this.explicitTransferKeys = explicitTransferKeys;
		this.transferRangeStart = buildTransferRangeStart(stationCount, lineCount, transferKeys);
		this.transferTransitions = transferTransitions;
		this.durationSeconds = durationSeconds;
		this.distanceMeters = distanceMeters;
		this.blockedProfiles = blockedProfiles;
		this.warningProfiles = warningProfiles;
		this.transitionFlags = transitionFlags;
		this.edgeIds = edgeIds;
		this.verificationStatuses = verificationStatuses;
		this.outOfStationFootpaths = List.copyOf(outOfStationFootpaths);
		this.unsupportedTransferCount = unsupportedTransferCount;
		this.edgeTransitions = buildEdgeTransitions(edgeIds);
		this.transitionGroups = buildTransitionGroups(durationSeconds.length, transferTransitions, this.outOfStationFootpaths);
	}

	private static int[] buildTransferRangeStart(int stationCount, int lineCount, long[] transferKeys) {
		int[] rangeStart = new int[stationCount * lineCount + 1];
		for (long key : transferKeys) {
			rangeStart[(int) (key / lineCount) + 1] += 1;
		}
		for (int prefix = 0; prefix < stationCount * lineCount; prefix += 1) {
			rangeStart[prefix + 1] += rangeStart[prefix];
		}
		return rangeStart;
	}

	private static Map<String, int[]> buildEdgeTransitions(String[] edgeIds) {
		Map<String, List<Integer>> edgeMap = new HashMap<>();
		for (int index = 0; index < edgeIds.length; index += 1) {
			String edgeId = edgeIds[index];
			if (edgeId != null) {
				edgeMap.computeIfAbsent(edgeId, ignored -> new ArrayList<>()).add(index);
			}
		}
		Map<String, int[]> compiled = HashMap.newHashMap(edgeMap.size());
		for (Map.Entry<String, List<Integer>> entry : edgeMap.entrySet()) {
			compiled.put(entry.getKey(), entry.getValue().stream().mapToInt(Integer::intValue).toArray());
		}
		return Map.copyOf(compiled);
	}

	private static int[][] buildTransitionGroups(
		int transitionCount,
		int[][] transferTransitions,
		List<OutOfStationFootpath> outOfStationFootpaths
	) {
		int[][] groups = new int[transitionCount][];
		Arrays.fill(groups, NO_TRANSITIONS);
		for (int[] group : transferTransitions) {
			for (int transition : group) {
				groups[transition] = group;
			}
		}
		for (OutOfStationFootpath footpath : outOfStationFootpaths) {
			int[] group = footpath.candidateTransitionsDirect();
			for (int transition : group) {
				groups[transition] = group;
			}
		}
		return groups;
	}

	static final class BinaryState {
		private final int stationCount;
		private final int lineCount;
		private final long[] transferKeys;
		private final long[] explicitTransferKeys;
		private final int[][] transferTransitions;
		private final int[] durationSeconds;
		private final int[] distanceMeters;
		private final int[] blockedProfiles;
		private final int[] warningProfiles;
		private final int[] transitionFlags;
		private final String[] edgeIds;
		private final String[] verificationStatuses;
		private final List<OutOfStationFootpath> outOfStationFootpaths;
		private final int unsupportedTransferCount;

		BinaryState(
			int stationCount,
			int lineCount,
			long[] transferKeys,
			long[] explicitTransferKeys,
			int[][] transferTransitions,
			int[] durationSeconds,
			int[] distanceMeters,
			int[] blockedProfiles,
			int[] warningProfiles,
			int[] transitionFlags,
			String[] edgeIds,
			String[] verificationStatuses,
			List<OutOfStationFootpath> outOfStationFootpaths,
			int unsupportedTransferCount
		) {
			this.stationCount = stationCount;
			this.lineCount = lineCount;
			this.transferKeys = transferKeys;
			this.explicitTransferKeys = explicitTransferKeys;
			this.transferTransitions = transferTransitions;
			this.durationSeconds = durationSeconds;
			this.distanceMeters = distanceMeters;
			this.blockedProfiles = blockedProfiles;
			this.warningProfiles = warningProfiles;
			this.transitionFlags = transitionFlags;
			this.edgeIds = edgeIds;
			this.verificationStatuses = verificationStatuses;
			this.outOfStationFootpaths = outOfStationFootpaths;
			this.unsupportedTransferCount = unsupportedTransferCount;
		}

		int stationCount() { return stationCount; }
		int lineCount() { return lineCount; }
		long[] transferKeys() { return transferKeys; }
		long[] explicitTransferKeys() { return explicitTransferKeys; }
		int[][] transferTransitions() { return transferTransitions; }
		int[] durationSeconds() { return durationSeconds; }
		int[] distanceMeters() { return distanceMeters; }
		int[] blockedProfiles() { return blockedProfiles; }
		int[] warningProfiles() { return warningProfiles; }
		int[] transitionFlags() { return transitionFlags; }
		String[] edgeIds() { return edgeIds; }
		String[] verificationStatuses() { return verificationStatuses; }
		List<OutOfStationFootpath> outOfStationFootpaths() { return outOfStationFootpaths; }
		int unsupportedTransferCount() { return unsupportedTransferCount; }
	}

	BinaryState toBinaryState() {
		return new BinaryState(
			stationCount, lineCount, transferKeys, explicitTransferKeys, transferTransitions,
			durationSeconds, distanceMeters, blockedProfiles, warningProfiles, transitionFlags,
			edgeIds, verificationStatuses, outOfStationFootpaths, unsupportedTransferCount);
	}

	static RaptorAccessTransitions fromBinaryState(BinaryState state) {
		return new RaptorAccessTransitions(
			state.stationCount(), state.lineCount(), state.transferKeys(), state.explicitTransferKeys(),
			state.transferTransitions(), state.durationSeconds(), state.distanceMeters(),
			state.blockedProfiles(), state.warningProfiles(), state.transitionFlags(),
			state.edgeIds(), state.verificationStatuses(), state.outOfStationFootpaths(),
			state.unsupportedTransferCount());
	}

	private RaptorAccessTransitions(
		int stationCount,
		int lineCount,
		long[] transferKeys,
		long[] explicitTransferKeys,
		int[][] transferTransitions,
		List<Candidate> candidates,
		boolean[] outOfStation,
		List<OutOfStationFootpath> outOfStationFootpaths,
		int unsupportedTransferCount
	) {
		this.stationCount = stationCount;
		this.lineCount = lineCount;
		this.transferKeys = transferKeys;
		this.explicitTransferKeys = explicitTransferKeys;
		this.transferRangeStart = new int[stationCount * lineCount + 1];
		for (long key : transferKeys) {
			transferRangeStart[(int) (key / lineCount) + 1] += 1;
		}
		for (int prefix = 0; prefix < stationCount * lineCount; prefix += 1) {
			transferRangeStart[prefix + 1] += transferRangeStart[prefix];
		}
		this.transferTransitions = transferTransitions;
		this.outOfStationFootpaths = outOfStationFootpaths;
		this.unsupportedTransferCount = unsupportedTransferCount;
		durationSeconds = new int[candidates.size()];
		distanceMeters = new int[candidates.size()];
		blockedProfiles = new int[candidates.size()];
		warningProfiles = new int[candidates.size()];
		transitionFlags = new int[candidates.size()];
		edgeIds = new String[candidates.size()];
		verificationStatuses = new String[candidates.size()];
		Map<String, List<Integer>> edgeMap = new HashMap<>();
		for (int index = 0; index < candidates.size(); index += 1) {
			Candidate candidate = candidates.get(index);
			int dur = candidate.durationSeconds();
			int dist = candidate.distanceMeters();
			byte warn = candidate.warningCodes();
			String status = candidate.verificationStatus();
			durationSeconds[index] = dur;
			distanceMeters[index] = dist;
			blockedProfiles[index] = candidate.blockedProfiles();
			warningProfiles[index] = candidate.warningProfiles();
			int flags = (Byte.toUnsignedInt(warn) & FLAG_WARNING_MASK)
				| ((Byte.toUnsignedInt(candidate.stairAccess()) & STAIR_ACCESS_MASK) << STAIR_ACCESS_SHIFT);
			if (candidate.includesStairs()) {
				flags |= FLAG_INCLUDES_STAIRS;
			}
			if (outOfStation[index]) {
				flags |= FLAG_OUT_OF_STATION;
			}
			if ("VERIFIED".equals(status) && (warn & (WARNING_LOW_CONFIDENCE | WARNING_STALE)) == 0) {
				flags |= FLAG_VERIFIED;
			}
			if (dist > 0 || dur > 0) {
				flags |= FLAG_HAS_MEASUREMENT;
			}
			if (candidate.measuredDurationPrimary()) {
				flags |= FLAG_MEASURED_DURATION;
			}
			transitionFlags[index] = flags;
			edgeIds[index] = candidate.edgeId();
			verificationStatuses[index] = status;
			String edgeId = candidate.edgeId();
			if (edgeId != null) {
				edgeMap.computeIfAbsent(edgeId, ignored -> new ArrayList<>()).add(index);
			}
		}
		Map<String, int[]> compiledEdgeTransitions = new HashMap<>();
		for (Map.Entry<String, List<Integer>> entry : edgeMap.entrySet()) {
			compiledEdgeTransitions.put(entry.getKey(), entry.getValue().stream().mapToInt(Integer::intValue).toArray());
		}
		this.edgeTransitions = Map.copyOf(compiledEdgeTransitions);
		this.transitionGroups = new int[candidates.size()][];
		Arrays.fill(transitionGroups, NO_TRANSITIONS);
		for (int[] group : transferTransitions) {
			for (int transition : group) {
				transitionGroups[transition] = group;
			}
		}
		for (OutOfStationFootpath footpath : outOfStationFootpaths) {
			int[] group = footpath.candidateTransitionsDirect();
			for (int transition : group) {
				transitionGroups[transition] = group;
			}
		}
	}

	int[] transitionGroup(int transition) {
		return transitionGroups[transition];
	}

	static RaptorAccessTransitions compile(
		RouteTimetable timetable,
		Map<String, Integer> stationIndex,
		Map<String, Integer> lineIndex
	) {
		int stationCount = stationIndex.size();
		int lineCount = lineIndex.size();
		Map<Long, List<Candidate>> transfers = new HashMap<>();
		Map<String, PathwayEdge> edges = new HashMap<>();
		Set<String> ambiguousEdgeIds = new HashSet<>();
		for (PathwayEdge edge : timetable.routeAccessData().pathwayEdges()) {
			indexEdge(edges, ambiguousEdgeIds, edge.id(), edge);
			indexEdge(edges, ambiguousEdgeIds, edge.legacyInternalRouteEdgeId(), edge);
		}
		Map<String, PathwayNode> nodes = new HashMap<>();
		for (PathwayNode node : timetable.routeAccessData().pathwayNodes()) {
			nodes.put(node.id(), node);
		}
		Map<EvidenceKey, List<RouteEdgeEvidence>> evidenceByIdentity = new HashMap<>();
		for (RouteEdgeEvidence evidence : timetable.routeAccessData().routeEdgeEvidence()) {
			PathwayEdge edge = edges.get(evidence.edgeId());
			evidenceByIdentity.computeIfAbsent(EvidenceKey.from(evidence, edge == null ? evidence.edgeId() : edge.id()),
				ignored -> new ArrayList<>())
				.add(evidence);
		}
		// #454: 진입·하차(ENTRY/EXIT) 간선은 번들에 남아 있어도 전환으로 만들지 않는다(하위 호환 무시).
		int unsupported = 0;
		List<List<Candidate>> outFootpathCandidates = new ArrayList<>();
		List<int[]> outFootpathEndpoints = new ArrayList<>();
		for (TransferRule rule : timetable.routeAccessData().transferRules()) {
			boolean outOfStation = "OUT_OF_STATION".equals(rule.transferType())
				|| !rule.fromStationId().equals(rule.toStationId());
			Integer fromStation = stationIndex.get(rule.fromStationId());
			Integer toStation = stationIndex.get(rule.toStationId());
			Integer fromLine = lineIndex.get(rule.fromLineId());
			Integer toLine = lineIndex.get(rule.toLineId());
			if (fromStation == null || toStation == null || fromLine == null || toLine == null) {
				unsupported += 1;
				continue;
			}
			List<Candidate> candidates;
			if (outOfStation) {
				candidates = new ArrayList<>();
				outFootpathCandidates.add(candidates);
				outFootpathEndpoints.add(new int[] {fromStation, fromLine, toStation, toLine});
			} else {
				long key = transferKey(fromStation, fromLine, toLine, lineCount);
				candidates = transfers.computeIfAbsent(key, ignored -> new ArrayList<>());
			}
			PathwayEdge normalEdge = ownedByRule(edges.get(rule.pathwayEdgeId()), rule, nodes);
			PathwayEdge strictEdge = ownedByRule(edges.get(rule.strictStepFreePathwayEdgeId()), rule, nodes);
			int beforeSize = candidates.size();
			if (normalEdge == null && strictEdge == null && rule.minTransferSeconds() > 0) {
				// #469 F1: 동선이 없는 규칙은 계단 여부도 미확정이다.
				candidates.add(new Candidate(rule.minTransferSeconds(), TRANSFER_DISTANCE_METERS,
					STRICT_PROFILE_MASK, NON_STRICT_PROFILE_MASK, (byte) (WARNING_LOW_CONFIDENCE | WARNING_STAIRS),
					true, STAIR_ACCESS_UNCONFIRMED, null, "MISSING", false));
			}
			if (normalEdge != null) {
				boolean strictCandidate = normalEdge.id().equals(rule.strictStepFreePathwayEdgeId());
				candidates.add(candidate(
					normalEdge,
					uniqueTransferEvidence(evidenceByIdentity, rule, normalEdge.id()),
					rule,
					Math.max(rule.minTransferSeconds(), normalEdge.durationSeconds()),
					strictCandidate
				));
			}
			if (strictEdge != null && (normalEdge == null || !strictEdge.id().equals(normalEdge.id()))) {
				candidates.add(candidate(
					strictEdge,
					uniqueTransferEvidence(evidenceByIdentity, rule, strictEdge.id()),
					rule,
					Math.max(rule.minTransferSeconds(), strictEdge.durationSeconds()),
					true
				));
			}
			if (candidates.size() == beforeSize) {
				unsupported += 1;
			}
		}
		long[] explicitTransferKeys = transfers.keySet().stream().mapToLong(Long::longValue).sorted().toArray();
		boolean[][] served = new boolean[stationCount][lineCount];
		for (TransitStopTime stopTime : timetable.transitStopTimes()) {
			Integer station = stationIndex.get(stopTime.stationId());
			Integer line = lineIndex.get(stopTime.lineId());
			if (station != null && line != null) {
				served[station][line] = true;
			}
		}
		for (int station = 0; station < stationCount; station += 1) {
			for (int line = 0; line < lineCount; line += 1) {
				if (!served[station][line]) {
					continue;
				}
				for (int toLine = 0; toLine < lineCount; toLine += 1) {
					if (served[station][toLine]) {
						long key = transferKey(station, line, toLine, lineCount);
						List<Candidate> transferList = transfers.computeIfAbsent(key, ignored -> new ArrayList<>());
						addDefaultIfEmpty(
							transferList,
							TRANSFER_DURATION_SECONDS,
							TRANSFER_DISTANCE_METERS
						);
					}
				}
			}
		}
		List<Candidate> flattened = new ArrayList<>();
		// 출발·도착 승강장 경계(PLATFORM_BOUNDARY): 이동 없음, 경고·차단 없음, 간선 없음.
		flattened.add(new Candidate(0, 0, 0, 0, (byte) 0, false, STAIR_ACCESS_STEP_FREE, null, PLATFORM_BOUNDARY_STATUS, false));

		long[] transferKeys = transfers.keySet().stream().mapToLong(Long::longValue).sorted().toArray();
		int[][] transferIds = new int[transferKeys.length][];
		for (int k = 0; k < transferKeys.length; k += 1) {
			long key = transferKeys[k];
			List<Candidate> candidates = transfers.get(key);
			candidates.sort(CANDIDATE_ORDER);
			int[] ids = new int[candidates.size()];
			for (int index = 0; index < candidates.size(); index += 1) {
				ids[index] = flattened.size();
				flattened.add(candidates.get(index));
			}
			transferIds[k] = ids;
		}
		int inStationCount = flattened.size();

		List<OutOfStationFootpath> outOfStationFootpaths = new ArrayList<>();
		for (int index = 0; index < outFootpathCandidates.size(); index += 1) {
			List<Candidate> candidates = outFootpathCandidates.get(index);
			if (candidates.isEmpty()) {
				continue;
			}
			candidates.sort(CANDIDATE_ORDER);
			int[] ids = new int[candidates.size()];
			for (int c = 0; c < candidates.size(); c += 1) {
				ids[c] = flattened.size();
				flattened.add(candidates.get(c));
			}
			int[] ep = outFootpathEndpoints.get(index);
			outOfStationFootpaths.add(new OutOfStationFootpath(ep[0], ep[1], ep[2], ep[3], ids));
		}
		boolean[] outOfStation = new boolean[flattened.size()];
		for (int i = inStationCount; i < flattened.size(); i += 1) {
			outOfStation[i] = true;
		}
		return new RaptorAccessTransitions(
			stationCount, lineCount, transferKeys, explicitTransferKeys, transferIds, flattened, outOfStation, outOfStationFootpaths, unsupported);
	}
	private static void indexEdge(Map<String, PathwayEdge> edges, Set<String> ambiguous, String id, PathwayEdge edge) {
		if (id == null || id.isBlank() || ambiguous.contains(id)) {
			return;
		}
		PathwayEdge existing = edges.putIfAbsent(id, edge);
		if (existing != null && existing != edge) {
			edges.remove(id);
			ambiguous.add(id);
		}
	}
	private static PathwayEdge ownedByRule(PathwayEdge edge, TransferRule rule, Map<String, PathwayNode> nodes) {
		if (edge == null) {
			return null;
		}
		PathwayNode from = nodes.get(edge.fromNodeId()), to = nodes.get(edge.toNodeId());
		boolean forward = from != null && to != null && rule.fromStationId().equals(from.stationId())
			&& rule.toStationId().equals(to.stationId()) && rule.fromLineId().equals(from.lineId())
			&& rule.toLineId().equals(to.lineId());
		boolean reverse = edge.bidirectional() && from != null && to != null
			&& rule.fromStationId().equals(to.stationId()) && rule.toStationId().equals(from.stationId())
			&& rule.fromLineId().equals(to.lineId()) && rule.toLineId().equals(from.lineId());
		return forward || reverse ? edge : null;
	}
	private static Candidate candidate(
		PathwayEdge edge,
		RouteEdgeEvidence evidence,
		TransferRule rule,
		int durationSeconds,
		boolean strictCandidate
	) {
		boolean verified = evidence != null
			&& "VERIFIED".equals(evidence.verificationStatus())
			&& "VERIFIED".equals(edge.verificationStatus())
			&& "VERIFIED".equals(rule.verificationStatus());
		boolean trusted = evidence != null
			&& trustedProvenance(evidence.provenanceKind())
			&& trustedProvenance(edge.provenanceKind());
		boolean available = "AVAILABLE".equals(edge.accessibilityStatus());
		boolean unavailable = "UNAVAILABLE".equals(edge.accessibilityStatus())
			|| "UNDER_MAINTENANCE".equals(edge.accessibilityStatus());
		byte stairAccess = RouteTimetableRaptorPlanner.stairAccess(edge);
		boolean mayIncludeStairs = stairAccess != STAIR_ACCESS_STEP_FREE;
		boolean strictAllowed = strictCandidate
			&& verified
			&& trusted
			&& available
			&& edge.reliabilityScore() >= 80
			&& evidence.strictRouteEligible()
			&& !mayIncludeStairs;
		byte warnings = 0;
		if (!verified || !trusted || !available || edge.reliabilityScore() < 80
			|| evidence != null && !evidence.strictRouteEligible()) {
			warnings |= WARNING_LOW_CONFIDENCE;
		}
		if (mayIncludeStairs) {
			warnings |= WARNING_STAIRS;
		}
		if ("STALE".equals(edge.verificationStatus())
			|| evidence != null && "STALE".equals(evidence.verificationStatus())
			|| "STALE".equals(rule.verificationStatus())) {
			warnings |= WARNING_STALE;
		}
		String verificationStatus = combinedVerificationStatus(edge, evidence, rule);
		return new Candidate(
			durationSeconds,
			edge.distanceMeters(),
			unavailable ? STRICT_PROFILE_MASK | NON_STRICT_PROFILE_MASK
				: (strictAllowed ? 0 : STRICT_PROFILE_MASK),
			warnings == 0 ? 0 : NON_STRICT_PROFILE_MASK,
			warnings,
			mayIncludeStairs,
			stairAccess,
			edge.id(),
			verificationStatus,
			edge.measuredDurationPrimary()
		);
	}

	private static boolean trustedProvenance(String provenance) {
		return "OFFICIAL_SOURCE".equals(provenance)
			|| "OPERATOR_CONFIRMED".equals(provenance)
			|| "FIELD_VERIFIED".equals(provenance);
	}
	private static String combinedVerificationStatus(
		PathwayEdge edge,
		RouteEdgeEvidence evidence,
		TransferRule rule
	) {
		if (evidence == null) {
			return "MISSING";
		}
		List<String> statuses = List.of(
			edge.verificationStatus(), evidence.verificationStatus(), rule.verificationStatus());
		if (statuses.contains("STALE")) {
			return "STALE";
		}
		if (statuses.contains("GENERATED")) {
			return "GENERATED";
		}
		if (statuses.contains("MISSING")) {
			return "MISSING";
		}
		return statuses.stream().allMatch("VERIFIED"::equals) ? "VERIFIED" : "UNKNOWN";
	}

	private static RouteEdgeEvidence uniqueTransferEvidence(
		Map<EvidenceKey, List<RouteEdgeEvidence>> evidenceByIdentity,
		TransferRule rule,
		String edgeId
	) {
		List<RouteEdgeEvidence> evidence = evidenceByIdentity.getOrDefault(
			new EvidenceKey(rule.toStationId(), rule.toLineId(), edgeId, TARGET_FACILITY_TRANSFER),
			List.of()
		);
		return evidence.size() == 1 ? evidence.getFirst() : null;
	}

	private static void addDefaultIfEmpty(List<Candidate> candidates, int durationSeconds, int distanceMeters) {
		if (candidates.isEmpty()) {
			candidates.add(new Candidate(
				durationSeconds,
				distanceMeters,
				STRICT_PROFILE_MASK,
				NON_STRICT_PROFILE_MASK,
				(byte) (WARNING_LOW_CONFIDENCE | WARNING_STAIRS),
				// #469 F1: 동선 근거가 없으면 계단 여부도 미확정이다.
				true,
				STAIR_ACCESS_UNCONFIRMED,
				null,
				"MISSING",
				false
			));
		}
	}
	private static long transferKey(int station, int fromLine, int toLine, int lineCount) {
		return (((long) station) * lineCount + fromLine) * lineCount + toLine;
	}
	boolean hasExplicitTransferRule(int station, int fromLine, int toLine) {
		if (station < 0 || station >= stationCount || fromLine < 0 || fromLine >= lineCount || toLine < 0 || toLine >= lineCount) {
			return false;
		}
		return Arrays.binarySearch(explicitTransferKeys, transferKey(station, fromLine, toLine, lineCount)) >= 0;
	}
	int[] transitionIdsForEdge(String edgeId) {
		if (edgeId == null) {
			return NO_TRANSITIONS;
		}
		int[] ids = edgeTransitions.get(edgeId);
		return ids != null ? ids : NO_TRANSITIONS;
	}
	int transfer(
		int station, int fromLine, int toLine, int profileBit, boolean ignoreBlocked, boolean requireVerifiedDistance, RaptorRealtimeOverlay realtimeOverlay
	) {
		return select(transferCandidates(station, fromLine, toLine), profileBit,
			ignoreBlocked, requireVerifiedDistance, requireVerifiedDistance, realtimeOverlay);
	}
	int select(
		int[] candidates,
		int profileBit,
		boolean ignoreBlocked,
		boolean requireVerified,
		boolean requireMeasurement,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		if (requireVerified) {
			int requiredFlags = requireMeasurement ? FLAG_VERIFIED_WITH_MEASUREMENT : FLAG_VERIFIED;
			int selected = -1;
			for (int transition : candidates) {
				if (isTransitionBlocked(realtimeOverlay, transition)) {
					continue;
				}
				if ((ignoreBlocked || (blockedProfiles[transition] & profileBit) == 0)
					&& (transitionFlags[transition] & requiredFlags) == requiredFlags
					&& (selected < 0 || isPreferredVerifiedTransition(transition, selected, profileBit))) {
					selected = transition;
				}
			}
			return selected;
		}
		for (int transition : candidates) {
			if (isTransitionBlocked(realtimeOverlay, transition)) {
				continue;
			}
			if (ignoreBlocked || (blockedProfiles[transition] & profileBit) == 0) {
				return transition;
			}
		}
		return -1;
	}

	/**
	 * P1-06: 비엄격 모드에서 대표 전환({@code primary})과 계단 여부가 다른 파레토 대안 전환 1개를 고른다.
	 * {@code primary}가 계단·미확정이면 가장 짧은 확정 무단차 전환을, 확정 무단차이면 {@code primary}보다
	 * 짧은 최속 전환을 반환한다. 엄격 무단차이거나 대안이 없으면 -1이다.
	 */
	int secondaryPareto(
		int[] candidates,
		int primary,
		int profileBit,
		boolean requireVerified,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		if (candidates.length < 2 || (profileBit & STRICT_PROFILE_MASK) != 0) {
			return -1;
		}
		int requiredFlags = requireVerified ? FLAG_VERIFIED_WITH_MEASUREMENT : 0;
		int best = -1;
		for (int transition : candidates) {
			if (transition == primary || isTransitionBlocked(realtimeOverlay, transition)
				|| (blockedProfiles[transition] & profileBit) != 0
				|| (transitionFlags[transition] & requiredFlags) != requiredFlags
				|| !isParetoAlternative(primary, transition, requireVerified)) {
				continue;
			}
			if (best < 0 || (requireVerified && distanceMeters[transition] < distanceMeters[best])) {
				best = transition;
			}
		}
		return best;
	}

	boolean isParetoAlternative(int primary, int candidate, boolean requireVerified) {
		boolean primaryHasStairs = includesStairs(primary);
		if (primaryHasStairs == includesStairs(candidate)) {
			return false;
		}
		if (primaryHasStairs) {
			return true;
		}
		if (!requireVerified) {
			return durationSeconds[candidate] < durationSeconds[primary];
		}
		int primaryDist = distanceMeters[primary];
		int candidateDist = distanceMeters[candidate];
		if (primaryDist > 0) {
			return candidateDist < primaryDist;
		}
		return candidateDist > 0 || durationSeconds[candidate] < durationSeconds[primary];
	}

	private static boolean isTransitionBlocked(RaptorRealtimeOverlay realtimeOverlay, int transition) {
		return realtimeOverlay != null && realtimeOverlay.isTransitionBlocked(transition);
	}
	private boolean isPreferredVerifiedTransition(int candidate, int selected, int profileBit) {
		boolean preferStepFree = prefersStepFree(profileBit);
		boolean candidateHasStairs = (transitionFlags[candidate] & WARNING_STAIRS) != 0;
		boolean selectedHasStairs = (transitionFlags[selected] & WARNING_STAIRS) != 0;
		if (preferStepFree && candidateHasStairs != selectedHasStairs) {
			return !candidateHasStairs;
		}
		return distanceMeters[candidate] < distanceMeters[selected];
	}
	int durationSeconds(int transition) {
		return durationSeconds[transition];
	}
	int distanceMeters(int transition) {
		return distanceMeters[transition];
	}
	String verificationStatus(int transition) {
		return verificationStatuses[transition];
	}
	byte warningCodes(int transition, int profileBit, boolean ignoreBlocked) {
		return ignoreBlocked || (warningProfiles[transition] & profileBit) != 0
			? (byte) (transitionFlags[transition] & FLAG_WARNING_MASK) : 0;
	}
	boolean includesStairs(int transition) {
		return (transitionFlags[transition] & FLAG_INCLUDES_STAIRS) != 0;
	}
	byte stairAccess(int transition) {
		return (byte) ((transitionFlags[transition] >>> STAIR_ACCESS_SHIFT) & STAIR_ACCESS_MASK);
	}
	boolean verified(int transition) {
		return (transitionFlags[transition] & FLAG_VERIFIED) != 0;
	}
	boolean isOutOfStation(int transition) {
		return (transitionFlags[transition] & FLAG_OUT_OF_STATION) != 0;
	}
	boolean measuredDurationPrimary(int transition) {
		return (transitionFlags[transition] & FLAG_MEASURED_DURATION) != 0;
	}
	List<OutOfStationFootpath> outOfStationFootpaths() {
		return outOfStationFootpaths;
	}
	int select(int[] candidates, int profileBit, boolean ignoreBlocked, boolean requireVerifiedDistance) {
		return select(candidates, profileBit, ignoreBlocked, requireVerifiedDistance, requireVerifiedDistance, null);
	}
	int allocatedTransferSlotCount() {
		return transferKeys.length;
	}
	int[] transferCandidates(int station, int fromLine, int toLine) {
		if (station < 0 || station >= stationCount || fromLine < 0 || fromLine >= lineCount || toLine < 0 || toLine >= lineCount) {
			return NO_TRANSITIONS;
		}
		long key = transferKey(station, fromLine, toLine, lineCount);
		int prefix = station * lineCount + fromLine;
		for (int index = transferRangeStart[prefix]; index < transferRangeStart[prefix + 1]; index += 1) {
			if (transferKeys[index] == key) {
				return transferTransitions[index];
			}
		}
		return NO_TRANSITIONS;
	}
	boolean isEligible(
		int transition, int profileBit, boolean ignoreBlocked, boolean requireVerifiedDistance, boolean requireMeasurement
	) {
		if (transition < 0 || transition >= blockedProfiles.length) {
			return false;
		}
		if (!ignoreBlocked && (blockedProfiles[transition] & profileBit) != 0) {
			return false;
		}
		if (requireVerifiedDistance) {
			int requiredFlags = requireMeasurement ? FLAG_VERIFIED_WITH_MEASUREMENT : FLAG_VERIFIED;
			if ((transitionFlags[transition] & requiredFlags) != requiredFlags) {
				return false;
			}
		}
		return true;
	}
	int unsupportedTransferCount() {
		return unsupportedTransferCount;
	}
	private record Candidate(
		int durationSeconds,
		int distanceMeters,
		int blockedProfiles,
		int warningProfiles,
		byte warningCodes,
		boolean includesStairs,
		byte stairAccess,
		String edgeId,
		String verificationStatus,
		boolean measuredDurationPrimary
	) {
	}
	private record EvidenceKey(String stationId, String lineId, String edgeId, String edgeType) {
		private static EvidenceKey from(RouteEdgeEvidence evidence, String edgeId) {
			return new EvidenceKey(
				evidence.stationId(), evidence.lineId(), edgeId, evidence.edgeType());
		}
	}
}
