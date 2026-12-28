package com.easysubway.route.application.service;

import com.easysubway.journey.application.JourneyProfileRaptorPort;
import com.easysubway.journey.application.JourneyRaptorPruningInventoryV1;
import com.easysubway.route.application.service.ReverseRaptorItineraryProjector.Candidate;
import com.easysubway.route.application.service.ReverseRaptorItineraryProjector.TraceAccess;
import com.easysubway.route.application.service.ReverseRaptorItineraryProjector.TraceLeg;
import com.easysubway.route.application.service.ReverseRaptorItineraryProjector.TraceRide;
import com.easysubway.route.application.service.ReverseRaptorPrimitivePools.ReverseIntList;
import com.easysubway.route.application.service.ReverseRaptorPrimitivePools.ReverseLabelPool;
import com.easysubway.route.application.service.ReverseRaptorPrimitivePools.ReverseOffer;
import com.easysubway.route.application.service.ReverseRaptorPrimitivePools.ReverseQueueHeap;
import com.easysubway.route.application.service.ReverseRaptorPrimitivePools.ReverseSeedPool;
import com.easysubway.route.application.service.ReverseRaptorTripIndex.DatedScheduledTrip;
import com.easysubway.route.application.service.ReverseRaptorTripIndex.ReverseLimitTracker;
import com.easysubway.route.application.service.ReverseRaptorTripIndex.ReversePatternTrips;
import com.easysubway.route.application.service.ReverseRaptorTripIndex.ReverseTrips;
import com.easysubway.route.application.service.ReverseTimetableRaptorPlanner.LastConnectionQuery;
import com.easysubway.route.application.service.ReverseTimetableRaptorPlanner.Outcome;
import com.easysubway.route.application.service.ReverseTimetableRaptorPlanner.PlanningLimit;
import com.easysubway.route.application.service.ReverseTimetableRaptorPlanner.Query;
import com.easysubway.route.application.service.ReverseTimetableRaptorPlanner.Result;
import com.easysubway.route.application.service.ReverseTimetableRaptorPlanner.ReversePlanningLimitException;
import com.easysubway.route.application.service.ReverseTimetableRaptorPlanner.TransferEvaluation;
import com.easysubway.route.application.service.ReverseTimetableRaptorPlanner.TransferMatch;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * #461: 도착역에서 출발역 쪽으로 넓히는 다기준 라벨 탐색.
 *
 * <p>상태는 (뒤쪽 환승 수, 승차역, 승차 노선)이고 라벨은 그 승차부터 도착역까지의 뒷부분 여정이다. 같은 상태에서
 * 출발이 늦지 않고 도착·환승 보행·거리·계단이 나쁘지 않으며 환승 여유가 작지 않은 라벨은 앞쪽으로 어떻게 이어도
 * 같거나 나은 여정을 만든다(앞쪽 환승 동선 선택은 상태만으로 정해진다). 그래서 상태마다 지배되지 않는 라벨만 남긴다.</p>
 *
 * <p>라벨은 가능한 준비 시각의 상한({@code 승차 출발 - 출발역에서 승차역까지 최소 주행 - 승차 여유})이 큰 것부터
 * 꺼낸다. 대안 창 시작은 {@code max(가장 이른 준비 시각, 지금까지 찾은 가장 늦은 준비 시각 - 창 길이)}이고 늘기만
 * 한다. 꺼낸 상한이 창 시작보다 작으면 남은 라벨도 모두 창 밖이므로 탐색을 끝낸다.</p>
 */
final class ReverseRaptorWindowedSearch {

	private static final long NO_TRANSFER_SLACK = Long.MAX_VALUE;

	private final Query query;
	private final RaptorCompiledTimetable timetable;
	private final ReverseTrips trips;
	private final ReverseLimitTracker limits;
	private final int origin;
	private final int destination;
	private final int[] fromOrigin;
	/** 출발역에서 (역, 승차 노선)으로 타기 전까지 필요한 최소 승차 수({@link #ridesBeforeBoarding}). */
	private final int[] ridesBefore;
	/** 패턴·하차 위치마다 그 앞 승차 위치들의 최소 선행 승차 수(출발역 승차는 0). */
	private final int[][] ridesBeforeAlight;
	private final boolean[] excludedLineFlags;
	private final ReverseQueueHeap queue = new ReverseQueueHeap();
	private final ReverseSeedPool seedPool = new ReverseSeedPool();
	private final ReverseLabelPool labelPool = new ReverseLabelPool();
	private final PrimitiveLongObjectMap<ReverseIntList> labelsByState = new PrimitiveLongObjectMap<>(16);
	private long[] activeBits = new long[16];
	private final List<Candidate> candidates = new ArrayList<>();
	private byte[] traceDigitsA;
	private byte[] traceDigitsB;
	private final ReverseOffer offerScratch = new ReverseOffer();
	private int sequence;
	private long latestReadyAt = Long.MIN_VALUE;
	private long windowStart;
	// 임의(휴리스틱) 값: 도보 환승 출발역 중복 제거용 재사용 버퍼 초기 크기
	private int[] upstreamStationScratch = new int[0];

	ReverseRaptorWindowedSearch(
		Query query,
		RaptorCompiledTimetable timetable,
		ReverseTrips trips,
		ReverseLimitTracker limits,
		int origin,
		int destination
	) {
		this.query = query;
		this.timetable = timetable;
		this.trips = trips;
		this.limits = limits;
		this.origin = origin;
		this.destination = destination;
		this.fromOrigin = RaptorLowerBoundCalculator.computeProfileLowerBoundsFrom(timetable, origin, trips.overlays());
		this.ridesBeforeAlight = new int[timetable.routePatternCount()][];
		this.windowStart = query.earliestReadyAtSeconds();
		this.ridesBefore = ridesBeforeBoarding(timetable, query, origin, query.maxTransfers());
		this.excludedLineFlags = RaptorForwardRoundScanner.excludedLineFlags(query.excludeLines(), timetable);
	}

	/**
	 * #461: 출발역에서 (역, 승차 노선)으로 타기 전까지 필요한 최소 승차 수. 시각을 보지 않는 완화이고 환승 적격성은
	 * 역방향 탐색과 같은 {@link ReverseRaptorItineraryProjector#evaluateTransfer}로 판정한다(실시간 차단은 선택지를
	 * 줄이기만 하므로 빼도 완화다). 결과는 {@code station * lineCount + line} 색인이고 {@code maxRides}를 넘으면 도달 불가 값이다.
	 */
	static int[] ridesBeforeBoarding(
		RaptorCompiledTimetable timetable,
		Query query,
		int origin,
		int maxRides
	) {
		return timetable.ridesBeforeBoarding(query, origin, maxRides);
	}

	static int[] computeRidesBeforeBoarding(
		RaptorCompiledTimetable timetable,
		Query query,
		int origin,
		int maxRides
	) {
		int lines = timetable.lineCount();
		int stations = timetable.stationCount();
		int totalStates = stations * lines;
		int[] before = new int[totalStates];
		Arrays.fill(before, RouteTimetableRaptorPlanner.UNREACHABLE_BOARDINGS);
		if (origin < 0 || lines == 0) return before;
		for (int pattern : timetable.patternsByStop(origin)) {
			int[] stops = timetable.patternStops(pattern);
			RaptorTimetableModels.ScheduledTrip representative = timetable.patternRepresentative(pattern);
			for (int position = 0; position < stops.length; position += 1) {
				int line = timetable.patternLine(pattern, position);
				if (stops[position] == origin && representative.allowsPickup(position) && line >= 0) {
					before[origin * lines + line] = 0;
				}
			}
		}
		RaptorRealtimeOverlay noBlocking = RaptorRealtimeOverlay.empty();
		int wordCount = (totalStates + 63) >>> 6;
		long[] alightedBits = new long[wordCount];
		long[] updatedBits = new long[wordCount];
		int[] updatedList = new int[Math.min(Math.max(16, stations), Math.max(1, totalStates))];
		int patternCount = timetable.routePatternCount();
		for (int rides = 1; rides <= maxRides; rides += 1) {
			Arrays.fill(alightedBits, 0L);
			boolean anyAlighted = false;
			int prevLimit = rides - 1;
			for (int pattern = 0; pattern < patternCount; pattern += 1) {
				int[] stops = timetable.patternStops(pattern);
				RaptorTimetableModels.ScheduledTrip representative = timetable.patternRepresentative(pattern);
				boolean boarded = false;
				for (int position = 0; position < stops.length; position += 1) {
					int line = timetable.patternLine(pattern, position);
					if (line < 0) continue;
					int stateIdx = stops[position] * lines + line;
					if (boarded && representative.allowsDropOff(position)) {
						alightedBits[stateIdx >>> 6] |= (1L << stateIdx);
						anyAlighted = true;
					}
					if (!boarded && representative.allowsPickup(position) && before[stateIdx] <= prevLimit) {
						boarded = true;
					}
				}
			}
			if (!anyAlighted) {
				break;
			}
			int updatedCount = 0;
			for (int word = 0; word < wordCount; word += 1) {
				long bits = alightedBits[word];
				while (bits != 0L) {
					int stateIdx = (word << 6) + Long.numberOfTrailingZeros(bits);
					bits &= bits - 1;
					int upstreamStation = stateIdx / lines;
					int upstreamLine = stateIdx - upstreamStation * lines;
					String upstreamStationId = timetable.stationId(upstreamStation);
					int localCount = timetable.stationLineCount(upstreamStation);
					int upstreamBase = upstreamStation * lines;
					for (int local = 0; local < localCount; local += 1) {
						int line = timetable.stationLine(upstreamStation, local);
						int index = upstreamBase + line;
						if (before[index] <= rides || (updatedBits[index >>> 6] & (1L << index)) != 0L) continue;
						if (ReverseRaptorItineraryProjector.evaluateTransfer(
							timetable, query, upstreamStation, upstreamStationId, line, upstreamStation,
							upstreamStationId, upstreamLine, timetable.footpathsToStationLine(upstreamStation, line),
							noBlocking).match() != null) {
							updatedBits[index >>> 6] |= (1L << index);
							if (updatedCount == updatedList.length) {
								updatedList = Arrays.copyOf(updatedList, updatedList.length << 1);
							}
							updatedList[updatedCount++] = index;
						}
					}
					RouteTimetableRaptorPlanner.OutOfStationFootpath[] outgoing = timetable.footpathsFromStation(upstreamStation);
					if (outgoing == null) continue;
					for (RouteTimetableRaptorPlanner.OutOfStationFootpath footpath : outgoing) {
						if (footpath.fromLine() != upstreamLine) continue;
						int index = footpath.toStation() * lines + footpath.toLine();
						if (before[index] <= rides || (updatedBits[index >>> 6] & (1L << index)) != 0L) continue;
						if (ReverseRaptorItineraryProjector.evaluateTransfer(
							timetable, query, footpath.toStation(), timetable.stationId(footpath.toStation()),
							footpath.toLine(), upstreamStation, upstreamStationId, upstreamLine,
							timetable.footpathsToStationLine(footpath.toStation(), footpath.toLine()), noBlocking).match() != null) {
							updatedBits[index >>> 6] |= (1L << index);
							if (updatedCount == updatedList.length) {
								updatedList = Arrays.copyOf(updatedList, updatedList.length << 1);
							}
							updatedList[updatedCount++] = index;
						}
					}
				}
			}
			if (updatedCount == 0) {
				break;
			}
			for (int i = 0; i < updatedCount; i += 1) {
				int idx = updatedList[i];
				before[idx] = rides;
				updatedBits[idx >>> 6] &= ~(1L << idx);
			}
		}
		return before;
	}

	/** 막차 기준 도착: 그 서비스일에 도착역에 내리는 운행 열차 중 가장 늦은 도착. 도착역 정차 색인만 본다. */
	static Integer terminalDeadline(
		LastConnectionQuery query,
		RaptorCompiledTimetable timetable,
		ReverseTrips trips,
		ReverseLimitTracker limits
	) {
		int destination = timetable.stationIndex(query.destinationStationId());
		if (destination < 0) return null;
		boolean[] excludedLineFlags = RaptorForwardRoundScanner.excludedLineFlags(query.excludeLines(), timetable);
		Integer latest = null;
		int prevPattern = -1;
		ReversePatternTrips patternTrips = null;
		for (int packed : timetable.stopOccurrences(destination)) {
			int pattern = packed >>> 16;
			int alight = packed & 0xFFFF;
			if (pattern != prevPattern) {
				prevPattern = pattern;
				limits.consumeWork();
				if (query.cancelled().getAsBoolean()) return null;
				patternTrips = (query.excludeExpress() && timetable.patternAllExpress(pattern))
					? null : trips.pattern(pattern);
			}
			if (alight == 0 || patternTrips == null || patternTrips.isEmpty() || !patternTrips.first().allowsDropOff(alight)) continue;
			int alightLine = timetable.patternLine(pattern, alight);
			if (alightLine < 0 || (excludedLineFlags != null && excludedLineFlags[alightLine])) continue;
			for (int block = 0; block < patternTrips.blockCount(); block += 1) {
				for (int localIdx = patternTrips.blockLength(block) - 1; localIdx >= 0; localIdx -= 1) {
					limits.consumeWork();
					if (patternTrips.cancelled(block, localIdx)
						|| (query.excludeExpress() && patternTrips.isExpress(block, localIdx))) continue;
					// #454: 도착역 승강장에 내리는 시각이 도착이다(하차 시간 없음).
					int arrival = patternTrips.arrivalSeconds(block, localIdx, alight);
					if (latest == null || arrival > latest) latest = arrival;
					// 순서가 보장된 묶음은 마지막 열차의 도착이 가장 늦다.
					if (patternTrips.ordered(block)) break;
				}
			}
		}
		return latest;
	}

	private int ridesBefore(int station, int line) {
		if (station == origin) return 0;
		return line < 0 ? RouteTimetableRaptorPlanner.UNREACHABLE_BOARDINGS
			: ridesBefore[station * timetable.lineCount() + line];
	}

	/** 이 패턴의 alight 위치에서 내리는 승차 중 출발역에서 가장 적은 선행 승차로 닿는 값. */
	private int ridesBeforeAlight(int pattern, int alight) {
		int[] values = ridesBeforeAlight[pattern];
		if (values == null) {
			int[] stops = timetable.patternStops(pattern);
			RaptorTimetableModels.ScheduledTrip representative = timetable.patternRepresentative(pattern);
			int[] result = new int[stops.length];
			int best = RouteTimetableRaptorPlanner.UNREACHABLE_BOARDINGS;
			for (int position = 0; position < stops.length; position += 1) {
				result[position] = best;
				if (representative.allowsPickup(position)) {
					best = Math.min(best, ridesBefore(stops[position],
						timetable.patternLine(pattern, position)));
				}
			}
			values = result;
			ridesBeforeAlight[pattern] = values;
		}
		return values[alight];
	}

	Result run() {
		boolean permittedDestinationStopExists = false;
		boolean arrivalCanMeetDeadline = false;
		int prevPattern = -1;
		ReversePatternTrips patternTrips = null;
		for (int packed : timetable.stopOccurrences(destination)) {
			int pattern = packed >>> 16;
			int alight = packed & 0xFFFF;
			if (pattern != prevPattern) {
				prevPattern = pattern;
				if (query.cancelled().getAsBoolean()) return Result.cancelled();
				limits.consumeWork();
				patternTrips = (query.excludeExpress() && timetable.patternAllExpress(pattern))
					? null : trips.pattern(pattern);
			}
			if (alight == 0 || patternTrips == null || patternTrips.isEmpty()) continue;
			int alightLine = timetable.patternLine(pattern, alight);
			if (alightLine < 0 || (excludedLineFlags != null && excludedLineFlags[alightLine])) continue;
			limits.consumeWork();
			// 같은 패턴의 열차는 정차역마다 승하차 허용이 같다(패턴 키에 포함).
			if (!patternTrips.first().allowsDropOff(alight)) continue;
			permittedDestinationStopExists = true;
			boolean withinBudget = ridesBeforeAlight(pattern, alight) <= query.maxTransfers();
			if (!withinBudget) limits.count(JourneyRaptorPruningInventoryV1.PROFILE_TRANSFER_BUDGET);
			for (int block = 0; block < patternTrips.blockCount(); block += 1) {
				int blockLen = patternTrips.blockLength(block);
				if (blockLen == 0) continue;
				if (patternTrips.ordered(block)) {
					int last = patternTrips.lastArrivingAtOrBefore(block, alight, query.arrivalDeadlineSeconds());
					if (last >= 0) {
						arrivalCanMeetDeadline = true;
						if (withinBudget) pushSeed(pattern, alight, block, last, true);
					}
				} else {
					for (int localIdx = 0; localIdx < blockLen; localIdx += 1) {
						limits.consumeWork();
						if (patternTrips.arrivalSeconds(block, localIdx, alight) > query.arrivalDeadlineSeconds()) continue;
						arrivalCanMeetDeadline = true;
						if (withinBudget) pushSeed(pattern, alight, block, localIdx, false);
					}
				}
			}
		}
		while (!queue.isEmpty()) {
			if (query.cancelled().getAsBoolean()) return Result.cancelled();
			long potential = queue.peekPotential();
			int payload = queue.pollPayload();
			if (potential < windowStart) {
				limits.count(JourneyRaptorPruningInventoryV1.PROFILE_ALTERNATIVE_WINDOW);
				break;
			}
			if (payload < 0) {
				expandSeed(~payload);
			} else if (isCurrent(payload)) {
				expand(payload);
			}
		}
		if (candidates.isEmpty()) {
			if (!permittedDestinationStopExists) return Result.of(Outcome.NO_OD_CONNECTION);
			return Result.of(arrivalCanMeetDeadline ? Outcome.NO_OD_CONNECTION : Outcome.DEADLINE_MISS);
		}
		long threshold = Math.max(query.earliestReadyAtSeconds(),
			latestReadyAt - JourneyRaptorPruningInventoryV1.PROFILE_ALTERNATIVE_WINDOW_SECONDS);
		List<Candidate> windowed = new ArrayList<>(candidates.size());
		for (Candidate candidate : candidates) {
			if (candidate.readyAtSeconds() >= threshold) windowed.add(candidate);
			else limits.count(JourneyRaptorPruningInventoryV1.PROFILE_ALTERNATIVE_WINDOW);
		}
		List<Candidate> frontier = ReverseRaptorItineraryProjector.destinationFrontier(windowed, limits);
		limits.observeDestinationLabels(frontier.size());
		if (frontier.size() > limits.maxDestinationProfileLabels()) {
			limits.count("FAIL_CLOSED_FRONTIER_CAPACITY_V1");
			throw new ReversePlanningLimitException(PlanningLimit.MAX_DESTINATION_PROFILE_LABELS,
				frontier.size(), limits.maxDestinationProfileLabels());
		}
		return Result.found(frontier, query, timetable);
	}

	/** 도착역에 내리는 열차 하나. 순서가 보장된 묶음은 한 번에 하나씩, 더 이른 열차를 다음 씨앗으로 넣는다. */
	private void pushSeed(int pattern, int alight, int block, int localIdx, boolean cursor) {
		ReversePatternTrips patternTrips = trips.pattern(pattern);
		// 이 열차에서 만들 라벨의 준비 시각 상한: 도착 - 출발역에서 도착역까지 최소 주행 - 승차 여유.
		long potential = (long) patternTrips.arrivalSeconds(block, localIdx, alight)
			- fromOrigin[destination] - query.boardingSlackSeconds();
		int seedId = seedPool.allocate(pattern, alight, block, localIdx, cursor);
		queue.add(potential, sequence++, ~seedId);
	}

	private void expandSeed(int seedId) {
		limits.consumeWork();
		int pattern = seedPool.pattern[seedId];
		int alight = seedPool.alight[seedId];
		int block = seedPool.block[seedId];
		int localIdx = seedPool.index[seedId];
		boolean cursor = seedPool.cursor[seedId];
		ReversePatternTrips patternTrips = trips.pattern(pattern);
		if (cursor && localIdx - 1 >= 0) {
			pushSeed(pattern, alight, block, localIdx - 1, true);
		}
		if (patternTrips.cancelled(block, localIdx)
			|| (query.excludeExpress() && patternTrips.isExpress(block, localIdx))) return;
		// #454: 도착역 승강장에 내리는 시각이 도착이다. 하차 간선·시간을 쓰지 않는다.
		int arrival = patternTrips.arrivalSeconds(block, localIdx, alight);
		int[] stops = timetable.patternStops(pattern);
		offerScratch.setOriginAndAccess(arrival, 0L, 0L, 0L, NO_TRANSFER_SLACK);
		offerScratch.setTransferLink(-1, null, null, -1);
		for (int board = 0; board < alight; board += 1) {
			limits.consumeWork();
			if (!patternTrips.allowsPickup(block, localIdx, board)) continue;
			int boardLine = timetable.patternLine(pattern, board);
			if (boardLine < 0 || (excludedLineFlags != null && excludedLineFlags[boardLine])) continue;
			offer(0, pattern, patternTrips, stops, block, localIdx, board, alight);
		}
	}

	private void expand(int label) {
		int station = labelPool.station(label);
		String stationId = timetable.stationId(station);
		RouteTimetableRaptorPlanner.OutOfStationFootpath[] footpaths =
			timetable.footpathsToStationLine(station, labelPool.line(label));
		if (footpaths == null) {
			expandFromUpstreamStation(label, station, stationId, null, station);
			return;
		}
		int requiredCapacity = footpaths.length + 1;
		if (upstreamStationScratch.length < requiredCapacity) {
			upstreamStationScratch = new int[requiredCapacity];
		}
		int upstreamCount = 1;
		upstreamStationScratch[0] = station;
		for (RouteTimetableRaptorPlanner.OutOfStationFootpath footpath : footpaths) {
			int fromStation = footpath.fromStation();
			boolean seen = false;
			for (int i = 0; i < upstreamCount; i += 1) {
				if (upstreamStationScratch[i] == fromStation) {
					seen = true;
					break;
				}
			}
			if (!seen) {
				upstreamStationScratch[upstreamCount++] = fromStation;
			}
		}
		for (int i = 0; i < upstreamCount; i += 1) {
			expandFromUpstreamStation(label, station, stationId, footpaths, upstreamStationScratch[i]);
		}
	}

	private void expandFromUpstreamStation(
		int label,
		int station,
		String stationId,
		RouteTimetableRaptorPlanner.OutOfStationFootpath[] footpaths,
		int upstreamStation
	) {
		String upstreamStationId = timetable.stationId(upstreamStation);
		int labelTransfersUsed = labelPool.transfersUsed(label);
		int labelLine = labelPool.line(label);
		int labelDeparture = labelPool.departure[label];
		RaptorRealtimeOverlay labelOverlay = labelPool.trip[label].realtimeOverlay();
		int prevPattern = -1;
		ReversePatternTrips patternTrips = null;
		int[] stops = null;
		for (int packed : timetable.stopOccurrences(upstreamStation)) {
			int pattern = packed >>> 16;
			int alight = packed & 0xFFFF;
			if (pattern != prevPattern) {
				prevPattern = pattern;
				limits.consumeWork();
				patternTrips = (query.excludeExpress() && timetable.patternAllExpress(pattern))
					? null : trips.pattern(pattern);
				stops = (patternTrips == null || patternTrips.isEmpty()) ? null : timetable.patternStops(pattern);
			}
			if (alight == 0 || stops == null) continue;
			limits.consumeWork();
			if (!patternTrips.first().allowsDropOff(alight)) continue;
			if ((long) labelTransfersUsed + 1 + ridesBeforeAlight(pattern, alight) > query.maxTransfers()) {
				limits.count(JourneyRaptorPruningInventoryV1.PROFILE_TRANSFER_BUDGET);
				continue;
			}
			int upstreamLine = timetable.patternLine(pattern, alight);
			if (upstreamLine < 0 || (excludedLineFlags != null && excludedLineFlags[upstreamLine])) continue;
			for (int block = 0; block < patternTrips.blockCount(); block += 1) {
				int blockLen = patternTrips.blockLength(block);
				if (blockLen == 0) continue;
				TransferEvaluation evaluation = ReverseRaptorItineraryProjector.evaluateTransfer(
					timetable, query, station, stationId, labelLine,
					upstreamStation, upstreamStationId, upstreamLine, footpaths,
					RaptorRealtimeOverlay.combine(
						patternTrips.overlay(block), labelOverlay));
				if (evaluation.match() == null) {
					if (evaluation.hasOpportunity()) limits.count("HARD_TRANSFER_ACCESS_ELIGIBILITY_V1");
					continue;
				}
				expandTransferMatch(label, stationId, upstreamStation, labelDeparture,
					pattern, patternTrips, stops, block, blockLen, alight, evaluation.match());
				if (evaluation.alternative() != null) {
					expandTransferMatch(label, stationId, upstreamStation, labelDeparture,
						pattern, patternTrips, stops, block, blockLen, alight, evaluation.alternative());
				}
			}
		}
	}

	private void expandTransferMatch(
		int label,
		String stationId,
		int upstreamStation,
		int labelDeparture,
		int pattern,
		ReversePatternTrips patternTrips,
		int[] stops,
		int block,
		int blockLen,
		int alight,
		TransferMatch match
	) {
		int seconds = ReverseRaptorItineraryProjector.transferSeconds(query, timetable, match.transition());
		long latestArrival = (long) labelDeparture - seconds - query.boardingSlackSeconds();
		int transition = match.transition();
		String fromStationId = match.fromStationId();
		if (patternTrips.ordered(block)) {
			int last = patternTrips.lastArrivingAtOrBefore(block, alight, latestArrival);
			for (int localIdx = last; localIdx >= 0; localIdx -= 1) {
				limits.consumeWork();
				int arrival = patternTrips.arrivalSeconds(block, localIdx, alight);
				if ((long) arrival - fromOrigin[upstreamStation] - query.boardingSlackSeconds() < windowStart) {
					// 순서가 보장된 묶음에서는 더 이른 열차도 모두 창 밖이다.
					limits.count(JourneyRaptorPruningInventoryV1.PROFILE_ALTERNATIVE_WINDOW);
					break;
				}
				boardUpstream(label, pattern, patternTrips, stops, block, localIdx, alight, arrival,
					transition, seconds, fromStationId, stationId);
			}
		} else {
			for (int localIdx = 0; localIdx < blockLen; localIdx += 1) {
				limits.consumeWork();
				int arrival = patternTrips.arrivalSeconds(block, localIdx, alight);
				if (arrival > latestArrival) continue;
				if ((long) arrival - fromOrigin[upstreamStation] - query.boardingSlackSeconds() < windowStart) {
					limits.count(JourneyRaptorPruningInventoryV1.PROFILE_ALTERNATIVE_WINDOW);
					continue;
				}
				boardUpstream(label, pattern, patternTrips, stops, block, localIdx, alight, arrival,
					transition, seconds, fromStationId, stationId);
			}
		}
	}

	private void boardUpstream(
		int label,
		int pattern,
		ReversePatternTrips patternTrips,
		int[] stops,
		int block,
		int localIdx,
		int alight,
		int arrival,
		int transferTransition,
		int transferSeconds,
		String transferFromStationId,
		String transferToStationId
	) {
		if (patternTrips.cancelled(block, localIdx)
			|| (query.excludeExpress() && patternTrips.isExpress(block, localIdx))) return;
		long transferSlack = (long) labelPool.departure[label] - arrival - transferSeconds - query.boardingSlackSeconds();
		long labelSlack = labelPool.slack[label];
		long slack = labelSlack == NO_TRANSFER_SLACK ? transferSlack : Math.min(labelSlack, transferSlack);
		long accessSeconds = Math.addExact(labelPool.accessSeconds[label], transferSeconds);
		long accessMeters = Math.addExact(
			labelPool.accessMeters[label], timetable.transitionDistanceMeters(transferTransition));
		long stairs = Math.addExact(
			labelPool.stairs[label], timetable.transitionIncludesStairs(transferTransition) ? 1L : 0L);
		int nextTransfersUsed = labelPool.transfersUsed(label) + 1;
		offerScratch.setOriginAndAccess(
			labelPool.arrivalAtDestination[label], accessSeconds, accessMeters, stairs, slack);
		offerScratch.setTransferLink(
			transferTransition, transferFromStationId, transferToStationId, label);
		for (int board = 0; board < alight; board += 1) {
			limits.consumeWork();
			if (!patternTrips.allowsPickup(block, localIdx, board)) continue;
			int boardLine = timetable.patternLine(pattern, board);
			if (boardLine < 0 || (excludedLineFlags != null && excludedLineFlags[boardLine])) continue;
			offer(nextTransfersUsed, pattern, patternTrips, stops, block, localIdx, board, alight);
		}
	}

	private void offer(
		int transfersUsed,
		int pattern,
		ReversePatternTrips patternTrips,
		int[] stops,
		int block,
		int localIdx,
		int board,
		int alight
	) {
		int departure = patternTrips.departureSeconds(block, localIdx, board);
		int station = stops[board];
		ReverseOffer candidate = offerScratch;
		if (station == origin) {
			// #454: 출발역 승강장에서 바로 탄다. 준비 시각 = 출발 - 승차 여유(진입 간선·시간 없음).
			int readyAt = departure - query.boardingSlackSeconds();
			if (readyAt < query.earliestReadyAtSeconds()) return;
			DatedScheduledTrip datedTrip = patternTrips.materializeTrip(block, localIdx);
			List<TraceLeg> legs = new ArrayList<>();
			legs.add(new TraceRide(datedTrip, board, alight));
			if (candidate.accessTransition >= 0) {
				legs.add(new TraceAccess(
					candidate.accessTransition, candidate.accessFromStationId, candidate.accessToStationId));
			}
			for (int downstream = candidate.parentLabel; downstream >= 0; downstream = labelPool.parentLabel[downstream]) {
				legs.add(new TraceRide(
					labelPool.trip[downstream],
					labelPool.boardIndex(downstream),
					labelPool.alightIndex(downstream)));
				int downstreamTransition = labelPool.accessTransition[downstream];
				if (downstreamTransition >= 0) {
					legs.add(new TraceAccess(
						downstreamTransition,
						labelPool.accessFromStationId[downstream],
						labelPool.accessToStationId[downstream]));
				}
			}
			candidates.add(new Candidate(
				readyAt, candidate.arrivalAtDestination, transfersUsed,
				candidate.accessSeconds, candidate.accessMeters, candidate.stairs,
				candidate.slack == NO_TRANSFER_SLACK
					? new JourneyProfileRaptorPort.NoTransfer()
					: new JourneyProfileRaptorPort.MinimumTransferSeconds(candidate.slack),
				legs));
			if (readyAt > latestReadyAt) {
				latestReadyAt = readyAt;
				windowStart = Math.max(windowStart,
					latestReadyAt - JourneyRaptorPruningInventoryV1.PROFILE_ALTERNATIVE_WINDOW_SECONDS);
			}
			return;
		}
		long potential = (long) departure - fromOrigin[station] - query.boardingSlackSeconds();
		if (potential < windowStart) {
			limits.count(JourneyRaptorPruningInventoryV1.PROFILE_ALTERNATIVE_WINDOW);
			return;
		}
		if (transfersUsed >= query.maxTransfers()) return;
		int line = timetable.patternLine(pattern, board);
		if (line < 0) return;
		if ((long) transfersUsed + ridesBefore(station, line) > query.maxTransfers()) {
			limits.count(JourneyRaptorPruningInventoryV1.PROFILE_TRANSFER_BUDGET);
			return;
		}
		RaptorRealtimeOverlay overlay = patternTrips.overlay(block);
		long stateKey = ReverseRaptorPrimitivePools.packReverseStateKey(
			transfersUsed, station, line, trips.blockedGroup(overlay));
		candidate.setCandidateState(
			stateKey, patternTrips.serviceDate(block), patternTrips.scheduledTrip(block, localIdx),
			overlay, board, alight, departure, potential);
		admitAndEnqueue(candidate);
	}

	private void admitAndEnqueue(ReverseOffer candidate) {
		limits.consumeWork();
		ReverseIntList labels = labelsByState.get(candidate.stateKey);
		if (labels == null) {
			int label = labelPool.allocate(candidate);
			markActive(label);
			labels = new ReverseIntList(4);
			labels.add(label);
			labelsByState.put(candidate.stateKey, labels);
			limits.observeStateLabels(1);
			if (1 > limits.maxLabelsPerState()) {
				limits.count("FAIL_CLOSED_FRONTIER_CAPACITY_V1");
				throw new ReversePlanningLimitException(PlanningLimit.MAX_LABELS_PER_STATE,
					1, limits.maxLabelsPerState());
			}
			queue.add(candidate.potential, sequence++, label);
			return;
		}
		// 지배 판정을 먼저 수행해 지배되는 후보의 풀 슬롯 할당을 생략한다.
		int kept = 0;
		boolean rejected = false;
		int size = labels.size();
		for (int read = 0; read < size; read += 1) {
			int existing = labels.get(read);
			if (labelPool.potential[existing] < windowStart) {
				limits.count(JourneyRaptorPruningInventoryV1.PROFILE_ALTERNATIVE_WINDOW);
				clearActive(existing);
				continue;
			}
			if (!rejected) {
				if (poolEntryDominatesCandidate(existing, candidate)) {
					limits.count("REVERSE_STATE_DOMINANCE_V1");
					rejected = true;
				} else if (poolEntryEqualsCandidateVector(existing, candidate)) {
					limits.count("REVERSE_STATE_EQUAL_VECTOR_CANONICAL_TRACE_V1");
					if (compareExistingToCandidateTrace(existing, candidate) <= 0) {
						rejected = true;
					} else {
						clearActive(existing);
						continue;
					}
				} else if (candidateDominatesPoolEntry(candidate, existing)) {
					limits.count("REVERSE_STATE_DOMINANCE_V1");
					clearActive(existing);
					continue;
				}
			}
			labels.set(kept++, existing);
		}
		if (kept < size) {
			labels.truncate(kept);
		}
		if (rejected) return;
		int label = labelPool.allocate(candidate);
		markActive(label);
		labels.add(label);
		limits.observeStateLabels(labels.size());
		if (labels.size() > limits.maxLabelsPerState()) {
			limits.count("FAIL_CLOSED_FRONTIER_CAPACITY_V1");
			throw new ReversePlanningLimitException(PlanningLimit.MAX_LABELS_PER_STATE,
				labels.size(), limits.maxLabelsPerState());
		}
		queue.add(candidate.potential, sequence++, label);
	}

	private void markActive(int label) {
		int word = label >>> 6;
		if (word >= activeBits.length) {
			activeBits = Arrays.copyOf(activeBits, Math.max(word + 1, activeBits.length << 1));
		}
		activeBits[word] |= 1L << label;
	}

	private void clearActive(int label) {
		activeBits[label >>> 6] &= ~(1L << label);
	}

	private boolean isCurrent(int label) {
		int word = label >>> 6;
		return word < activeBits.length && (activeBits[word] & (1L << label)) != 0L;
	}

	private int compareExistingToCandidateTrace(int existingLabel, ReverseOffer candidate) {
		if (traceDigitsA == null) {
			traceDigitsA = new byte[12];
			traceDigitsB = new byte[12];
		}
		int cmp = compareTraceLegWithCandidate(existingLabel, candidate);
		if (cmp != 0) return cmp;
		int curA = labelPool.parentLabel[existingLabel];
		int curB = candidate.parentLabel;
		while (curA != curB) {
			if (curA < 0) return -1;
			if (curB < 0) return 1;
			cmp = comparePoolTraceLegs(curA, curB);
			if (cmp != 0) return cmp;
			curA = labelPool.parentLabel[curA];
			curB = labelPool.parentLabel[curB];
		}
		return 0;
	}

	private int compareTraceLegWithCandidate(int labelA, ReverseOffer candB) {
		int cmp = labelPool.trip[labelA].serviceDate().compareTo(candB.serviceDate);
		if (cmp != 0) return cmp;
		cmp = ReverseRaptorPrimitivePools.compareIntWithNextChar(
			labelPool.trip[labelA].index(), ':', candB.scheduledTrip.index(), ':', traceDigitsA, traceDigitsB);
		if (cmp != 0) return cmp;
		cmp = ReverseRaptorPrimitivePools.compareIntWithNextChar(
			labelPool.boardIndex(labelA), ':', candB.board, ':', traceDigitsA, traceDigitsB);
		if (cmp != 0) return cmp;
		int accessA = labelPool.accessTransition[labelA];
		boolean hasParentA = labelPool.parentLabel[labelA] >= 0;
		int accessB = candB.accessTransition;
		boolean hasParentB = candB.parentLabel >= 0;
		return compareAlightAndAccess(
			labelPool.alightIndex(labelA), accessA, hasParentA,
			candB.alight, accessB, hasParentB);
	}

	private int comparePoolTraceLegs(int labelA, int labelB) {
		int cmp = labelPool.trip[labelA].serviceDate().compareTo(labelPool.trip[labelB].serviceDate());
		if (cmp != 0) return cmp;
		cmp = ReverseRaptorPrimitivePools.compareIntWithNextChar(
			labelPool.trip[labelA].index(), ':', labelPool.trip[labelB].index(), ':', traceDigitsA, traceDigitsB);
		if (cmp != 0) return cmp;
		cmp = ReverseRaptorPrimitivePools.compareIntWithNextChar(
			labelPool.boardIndex(labelA), ':', labelPool.boardIndex(labelB), ':', traceDigitsA, traceDigitsB);
		if (cmp != 0) return cmp;
		return compareAlightAndAccess(
			labelPool.alightIndex(labelA), labelPool.accessTransition[labelA], labelPool.parentLabel[labelA] >= 0,
			labelPool.alightIndex(labelB), labelPool.accessTransition[labelB], labelPool.parentLabel[labelB] >= 0);
	}

	private int compareAlightAndAccess(
		int alightA, int accessA, boolean hasParentA,
		int alightB, int accessB, boolean hasParentB
	) {
		char afterAlightA = (accessA >= 0 || hasParentA) ? '/' : '\0';
		char afterAlightB = (accessB >= 0 || hasParentB) ? '/' : '\0';
		int cmp = ReverseRaptorPrimitivePools.compareIntWithNextChar(
			alightA, afterAlightA, alightB, afterAlightB, traceDigitsA, traceDigitsB);
		if (cmp != 0) return cmp;
		if (accessA >= 0 && accessB >= 0) {
			char afterAccA = hasParentA ? '/' : '\0';
			char afterAccB = hasParentB ? '/' : '\0';
			return ReverseRaptorPrimitivePools.compareIntWithNextChar(
				accessA, afterAccA, accessB, afterAccB, traceDigitsA, traceDigitsB);
		}
		if (accessA >= 0) {
			// afterAlightA == afterAlightB == '/' 이므로 side B는 반드시 hasParentB == true ('/r:...' vs '/a:...').
			return -1;
		}
		if (accessB >= 0) {
			return 1;
		}
		return 0;
	}

	private boolean poolEntryDominatesCandidate(int existing, ReverseOffer cand) {
		int eDep = labelPool.departure[existing];
		int eArr = labelPool.arrivalAtDestination[existing];
		long eSec = labelPool.accessSeconds[existing];
		long eMeters = labelPool.accessMeters[existing];
		long eStairs = labelPool.stairs[existing];
		long eSlack = labelPool.slack[existing];
		return eDep >= cand.departure
			&& eArr <= cand.arrivalAtDestination
			&& eSec <= cand.accessSeconds
			&& eMeters <= cand.accessMeters
			&& eStairs <= cand.stairs
			&& eSlack >= cand.slack
			&& (eDep > cand.departure
				|| eArr < cand.arrivalAtDestination
				|| eSec < cand.accessSeconds
				|| eMeters < cand.accessMeters
				|| eStairs < cand.stairs
				|| eSlack > cand.slack);
	}

	private boolean candidateDominatesPoolEntry(ReverseOffer cand, int existing) {
		int eDep = labelPool.departure[existing];
		int eArr = labelPool.arrivalAtDestination[existing];
		long eSec = labelPool.accessSeconds[existing];
		long eMeters = labelPool.accessMeters[existing];
		long eStairs = labelPool.stairs[existing];
		long eSlack = labelPool.slack[existing];
		return cand.departure >= eDep
			&& cand.arrivalAtDestination <= eArr
			&& cand.accessSeconds <= eSec
			&& cand.accessMeters <= eMeters
			&& cand.stairs <= eStairs
			&& cand.slack >= eSlack
			&& (cand.departure > eDep
				|| cand.arrivalAtDestination < eArr
				|| cand.accessSeconds < eSec
				|| cand.accessMeters < eMeters
				|| cand.stairs < eStairs
				|| cand.slack > eSlack);
	}

	private boolean poolEntryEqualsCandidateVector(int existing, ReverseOffer cand) {
		return labelPool.departure[existing] == cand.departure
			&& labelPool.arrivalAtDestination[existing] == cand.arrivalAtDestination
			&& labelPool.accessSeconds[existing] == cand.accessSeconds
			&& labelPool.accessMeters[existing] == cand.accessMeters
			&& labelPool.stairs[existing] == cand.stairs
			&& labelPool.slack[existing] == cand.slack;
	}
}
