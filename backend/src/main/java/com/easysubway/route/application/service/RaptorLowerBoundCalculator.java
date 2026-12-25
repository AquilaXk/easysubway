package com.easysubway.route.application.service;

import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.OutOfStationFootpath;
import com.easysubway.route.application.service.RaptorTimetableModels.ScanInput;
import com.easysubway.route.application.service.RaptorTimetableModels.ScheduledTrip;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.UNREACHABLE_BOARDINGS;
import java.util.Arrays;
import java.util.List;

final class RaptorLowerBoundCalculator {

	private RaptorLowerBoundCalculator() {}

	static int[] computeStationLowerBounds(RaptorCompiledTimetable timetable, int destinationStation) {
		int stationCount = timetable.stationCount();
		int[] lb = new int[stationCount];
		Arrays.fill(lb, Integer.MAX_VALUE / 2);
		if (destinationStation < 0 || destinationStation >= stationCount) {
			return lb;
		}
		lb[destinationStation] = 0;
		RaptorStationHeap pq = new RaptorStationHeap(lb);
		pq.decreased(destinationStation);

		while (!pq.isEmpty()) {
			int u = pq.poll();
			int dist = lb[u];
			propagatePatternLowerBounds(timetable, u, dist, lb, pq);
			propagateFootpathLowerBounds(timetable, u, dist, lb, pq);
		}
		return lb;
	}

	private static void propagatePatternLowerBounds(
		RaptorCompiledTimetable timetable, int u, int dist, int[] lb, RaptorStationHeap pq
	) {
		int[] occurrences = timetable.stopOccurrences(u);
		for (int packed : occurrences) {
			int pattern = packed >>> 16;
			int pos = packed & 0xFFFF;
			int[] stops = timetable.patternStops(pattern);
			int[] hops = timetable.minPatternRunningTimes(pattern);
			for (int prevPos = 0; prevPos < pos; prevPos += 1) {
				int v = stops[prevPos];
				long nextDist = (long) dist + hops[prevPos * stops.length + pos];
				if (nextDist < lb[v]) {
					lb[v] = (int) nextDist;
					pq.decreased(v);
				}
			}
		}
	}

	private static void propagateFootpathLowerBounds(
		RaptorCompiledTimetable timetable, int u, int dist, int[] lb, RaptorStationHeap pq
	) {
		OutOfStationFootpath[] incoming = timetable.footpathsToStation(u);
		if (incoming != null) {
			for (OutOfStationFootpath fp : incoming) {
				int v = fp.fromStation();
				int[] cand = fp.candidateTransitionsDirect();
				int footTime = cand.length > 0 ? timetable.transitionDurationSeconds(cand[0]) : 0;
				long nextDist = (long) dist + footTime;
				if (nextDist < lb[v]) {
					lb[v] = (int) nextDist;
					pq.decreased(v);
				}
			}
		}
	}

	/**
	 * #461 프로필 대안 창의 가지치기 하한(각 역에서 도착역까지). 노선 최소 주행 시간만 더하고 역 밖 환승 보행은 0으로
	 * 둔다(걸음 속도에 따라 줄 수 있음). 실시간 변경이 닿은 패턴은 변경 시각으로 최소 주행 시간을 다시 잡아 하한이
	 * 실제보다 커지지 않게 한다.
	 */
	static int[] computeProfileLowerBounds(
		RaptorCompiledTimetable timetable,
		int destinationStation,
		List<RaptorRealtimeOverlay> overlays
	) {
		return profileLowerBounds(timetable, destinationStation, overlays, true);
	}

	/** {@link #computeProfileLowerBounds}의 방향을 뒤집은 하한(출발역에서 각 역까지). 도착 희망·막차 탐색이 쓴다. */
	static int[] computeProfileLowerBoundsFrom(
		RaptorCompiledTimetable timetable,
		int originStation,
		List<RaptorRealtimeOverlay> overlays
	) {
		return profileLowerBounds(timetable, originStation, overlays, false);
	}

	static int[] computeStaticProfileLowerBounds(
		RaptorCompiledTimetable timetable,
		int anchorStation,
		boolean towardAnchor
	) {
		return computeProfileLowerBounds(timetable, anchorStation, null, towardAnchor);
	}

	private static int[] profileLowerBounds(
		RaptorCompiledTimetable timetable,
		int anchorStation,
		List<RaptorRealtimeOverlay> overlays,
		boolean towardAnchor
	) {
		int stationCount = timetable.stationCount();
		if (anchorStation < 0 || anchorStation >= stationCount) {
			int[] lb = new int[stationCount];
			Arrays.fill(lb, Integer.MAX_VALUE / 2);
			return lb;
		}
		int[][] realtimeHops = realtimeMinimumHops(timetable, overlays);
		if (realtimeHops == null) {
			return timetable.staticProfileLowerBounds(anchorStation, towardAnchor);
		}
		return computeProfileLowerBounds(timetable, anchorStation, realtimeHops, towardAnchor);
	}

	private static int[] computeProfileLowerBounds(
		RaptorCompiledTimetable timetable,
		int anchorStation,
		int[][] realtimeHops,
		boolean towardAnchor
	) {
		int stationCount = timetable.stationCount();
		int[] lb = new int[stationCount];
		Arrays.fill(lb, Integer.MAX_VALUE / 2);
		lb[anchorStation] = 0;
		RaptorStationHeap pq = new RaptorStationHeap(lb);
		pq.decreased(anchorStation);
		while (!pq.isEmpty()) {
			int u = pq.poll();
			int dist = lb[u];
			for (int packed : timetable.stopOccurrences(u)) {
				int pattern = packed >>> 16;
				int pos = packed & 0xFFFF;
				int[] stops = timetable.patternStops(pattern);
				int[] adjusted = realtimeHops != null ? realtimeHops[pattern] : null;
				int from = towardAnchor ? 0 : pos + 1;
				int to = towardAnchor ? pos : stops.length;
				for (int other = from; other < to; other += 1) {
					int earlier = towardAnchor ? other : pos;
					int later = towardAnchor ? pos : other;
					int runTime = adjusted != null ? adjusted[earlier * stops.length + later]
						: timetable.minPatternRunningTime(pattern, earlier, later);
					long nextDist = (long) dist + Math.max(0, runTime);
					int v = stops[other];
					if (nextDist < lb[v]) {
						lb[v] = (int) nextDist;
						pq.decreased(v);
					}
				}
			}
			OutOfStationFootpath[] footpaths = towardAnchor
				? timetable.footpathsToStation(u) : timetable.footpathsFromStation(u);
			if (footpaths != null) {
				for (OutOfStationFootpath fp : footpaths) {
					int v = towardAnchor ? fp.fromStation() : fp.toStation();
					if (dist < lb[v]) {
						lb[v] = dist;
						pq.decreased(v);
					}
				}
			}
		}
		return lb;
	}

	private static int[][] realtimeMinimumHops(RaptorCompiledTimetable timetable, List<RaptorRealtimeOverlay> overlays) {
		int[][] adjusted = null;
		for (RaptorRealtimeOverlay overlay : overlays) {
			for (int entry = 0; entry < overlay.tripIndexes.length; entry += 1) {
				if (overlay.cancelled[entry]) continue;
				int durationDelta = overlay.arrivalDeltas[entry] - overlay.departureDeltas[entry];
				if (durationDelta >= 0) continue;
				ScheduledTrip trip = timetable.scheduledTrip(overlay.tripIndexes[entry]);
				int pattern = timetable.patternOfScheduledTrip(trip.index());
				if (pattern < 0) continue;
				int numStops = timetable.patternStopCount(pattern);
				if (adjusted == null) {
					adjusted = new int[timetable.routePatternCount()][];
				}
				int[] hops = adjusted[pattern];
				if (hops == null) {
					hops = timetable.minPatternRunningTimes(pattern).clone();
					adjusted[pattern] = hops;
				}
				for (int i = 0; i < numStops; i += 1) {
					int depI = trip.departureSeconds(i);
					int rowOffset = i * numStops;
					for (int j = i + 1; j < numStops; j += 1) {
						int duration = trip.arrivalSeconds(j) - depI + durationDelta;
						if (duration < hops[rowOffset + j]) hops[rowOffset + j] = duration;
					}
				}
			}
		}
		return adjusted;
	}

	/**
	 * #461: (역, 들어온 노선)에서 도착역까지 필요한 최소 승차 수. 시각을 보지 않는 완화이고 환승 적격성은 출발 범위
	 * 탐색과 같은 규칙(역 안 환승 {@link RaptorCompiledTimetable#transferTransition}, 역 밖 보행 {@code selectTransition})을
	 * 쓴다. 결과는 {@code station * lineCount + line} 색인이며 {@code maxBoardings}를 넘으면
	 * {@link #UNREACHABLE_BOARDINGS}다.
	 */
	static int[] forwardRemainingBoardings(
		RaptorCompiledTimetable timetable,
		ScanInput input,
		RaptorRealtimeOverlay accessOverlay,
		int destination,
		int maxBoardings
	) {
		int lines = timetable.lineCount();
		int stations = timetable.stationCount();
		int totalStates = stations * lines;
		int[] remaining = new int[totalStates];
		Arrays.fill(remaining, UNREACHABLE_BOARDINGS);
		if (destination < 0 || destination >= stations) return remaining;
		for (int line = 0; line < lines; line += 1) remaining[destination * lines + line] = 0;
		int wordCount = (totalStates + 63) >>> 6;
		long[] boardableBits = new long[wordCount];
		long[] updatedBits = new long[wordCount];
		int[] updatedList = new int[totalStates];
		int patternCount = timetable.routePatternCount();
		int accessProfileBit = input.accessProfileBit();
		boolean requireVerified = input.requiresVerifiedJourneyDistance();
		for (int boardings = 1; boardings <= maxBoardings; boardings += 1) {
			Arrays.fill(boardableBits, 0L);
			boolean anyBoardable = false;
			int prevLimit = boardings - 1;
			for (int pattern = 0; pattern < patternCount; pattern += 1) {
				int[] stops = timetable.patternStops(pattern);
				ScheduledTrip representative = timetable.patternRepresentative(pattern);
				if (timetable.isSingleLinePattern(pattern)) {
					int singleLine = timetable.patternLine(pattern, 0);
					boolean reachedAfter = false;
					for (int pos = stops.length - 1; pos >= 0; pos -= 1) {
						int stateIdx = stops[pos] * lines + singleLine;
						if (reachedAfter && representative.allowsPickup(pos)) {
							boardableBits[stateIdx >>> 6] |= (1L << stateIdx);
							anyBoardable = true;
						}
						if (!reachedAfter && representative.allowsDropOff(pos) && remaining[stateIdx] <= prevLimit) {
							reachedAfter = true;
						}
					}
				} else {
					for (int board = 0; board < stops.length; board += 1) {
						if (!representative.allowsPickup(board)) continue;
						int line = timetable.patternLine(pattern, board);
						if (line < 0) continue;
						for (int alight = board + 1; alight < stops.length; alight += 1) {
							if (representative.allowsDropOff(alight)
								&& remaining[stops[alight] * lines + line] <= prevLimit) {
								int stateIdx = stops[board] * lines + line;
								boardableBits[stateIdx >>> 6] |= (1L << stateIdx);
								anyBoardable = true;
								break;
							}
						}
					}
				}
			}
			if (!anyBoardable) {
				break;
			}
			int updatedCount = 0;
			for (int station = 0; station < stations; station += 1) {
				int localLineCount = timetable.stationLineCount(station);
				int stationBase = station * lines;
				boolean stationHasBoardable = false;
				for (int local = 0; local < localLineCount; local += 1) {
					int bIdx = stationBase + timetable.stationLine(station, local);
					if ((boardableBits[bIdx >>> 6] & (1L << bIdx)) != 0L) {
						stationHasBoardable = true;
						break;
					}
				}
				OutOfStationFootpath[] footpaths = timetable.footpathsFromStation(station);
				if (!stationHasBoardable && footpaths == null) {
					continue;
				}
				if (stationHasBoardable) {
					for (int localIn = 0; localIn < localLineCount; localIn += 1) {
						int incoming = timetable.stationLine(station, localIn);
						int index = stationBase + incoming;
						if (remaining[index] <= boardings) continue;
						for (int local = 0; local < localLineCount; local += 1) {
							int boardingLine = timetable.stationLine(station, local);
							int bIdx = stationBase + boardingLine;
							if ((boardableBits[bIdx >>> 6] & (1L << bIdx)) != 0L
								&& timetable.transferTransition(station, incoming, boardingLine, accessProfileBit, false,
									requireVerified, accessOverlay) >= 0) {
								updatedBits[index >>> 6] |= (1L << index);
								updatedList[updatedCount++] = index;
								break;
							}
						}
					}
				}
				if (footpaths != null) {
					for (OutOfStationFootpath footpath : footpaths) {
						int incoming = footpath.fromLine();
						int index = stationBase + incoming;
						if (remaining[index] <= boardings || (updatedBits[index >>> 6] & (1L << index)) != 0L) continue;
						int targetIdx = footpath.toStation() * lines + footpath.toLine();
						if ((boardableBits[targetIdx >>> 6] & (1L << targetIdx)) != 0L
							&& timetable.selectTransition(footpath.candidateTransitionsDirect(), accessProfileBit, false,
								requireVerified, accessOverlay) >= 0) {
							updatedBits[index >>> 6] |= (1L << index);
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
				remaining[idx] = boardings;
				updatedBits[idx >>> 6] &= ~(1L << idx);
			}
		}
		return remaining;
	}
}
