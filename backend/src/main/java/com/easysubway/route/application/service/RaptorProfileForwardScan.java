package com.easysubway.route.application.service;

import com.easysubway.journey.application.JourneyRaptorPort.ScanMetrics;
import com.easysubway.journey.application.JourneyRaptorPruningInventoryV1;
import com.easysubway.route.application.service.RaptorProfileTripIndex.ProfileDatedTrip;
import com.easysubway.route.application.service.RaptorProfileTripIndex.ProfileDatedTripView;
import com.easysubway.route.application.service.RaptorProfileTripIndex.ProfileLimitTracker;
import com.easysubway.route.application.service.RaptorProfileTripIndex.ProfilePatternTrips;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyItinerary;
import com.easysubway.route.application.service.RaptorTimetableModels.Label;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.OutOfStationFootpath;
import com.easysubway.route.application.service.RaptorTimetableModels.ProfilePlanningLimit;
import com.easysubway.route.application.service.RaptorTimetableModels.ProfilePlanningLimitException;
import com.easysubway.route.application.service.RaptorTimetableModels.RideLeg;
import com.easysubway.route.application.service.RaptorTimetableModels.ScanInput;
import com.easysubway.route.application.service.RaptorTimetableModels.ScheduledTrip;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.PLATFORM_BOUNDARY;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.UNREACHABLE_BOARDINGS;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.UNREACHED;
import static com.easysubway.route.application.service.RaptorLowerBoundCalculator.computeProfileLowerBounds;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.journeyTransferSeconds;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.throwIfCancelled;
import static com.easysubway.route.application.service.RaptorItineraryProjector.toJourneyItinerary;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;

final class RaptorProfileForwardScan {

	private RaptorProfileForwardScan() {}

	/** 4-ary long 값 최소 힙. 프로필 탐색은 상위 32비트에 우선순위, 하위 32비트에 라벨 번호를 넣는다. */
	static final class LongMinHeap {
		private long[] heap;
		private int size;

		LongMinHeap(int initialCapacity) {
			heap = new long[Math.max(16, initialCapacity)];
		}

		boolean isEmpty() {
			return size == 0;
		}

		void add(long value) {
			if (size == heap.length) heap = Arrays.copyOf(heap, size << 1);
			int index = size++;
			while (index > 0) {
				int parent = (index - 1) >>> 2;
				if (heap[parent] <= value) break;
				heap[index] = heap[parent];
				index = parent;
			}
			heap[index] = value;
		}

		long poll() {
			if (size == 0) throw new IllegalStateException("Empty heap");
			long result = heap[0];
			long last = heap[--size];
			if (size > 0) {
				int index = 0;
				while (true) {
					int firstChild = (index << 2) + 1;
					if (firstChild >= size) break;
					int minChild = firstChild;
					long minVal = heap[firstChild];
					int lastChild = Math.min(firstChild + 4, size);
					for (int child = firstChild + 1; child < lastChild; child += 1) {
						long candidate = heap[child];
						if (candidate < minVal) {
							minVal = candidate;
							minChild = child;
						}
					}
					if (last <= minVal) break;
					heap[index] = minVal;
					index = minChild;
				}
				heap[index] = last;
			}
			return result;
		}
	}

	private static final class IntArrayList {
		private int[] data;
		private int size;

		IntArrayList(int cap) {
			data = new int[Math.max(2, cap)];
			size = 0;
		}

		int size() {
			return size;
		}

		int get(int index) {
			return data[index];
		}

		void set(int index, int value) {
			data[index] = value;
		}

		void add(int value) {
			if (size == data.length) {
				data = Arrays.copyOf(data, data.length * 2);
			}
			data[size++] = value;
		}

		void truncate(int newSize) {
			size = newSize;
		}
	}

	/**
	 * Incremental, profile-only multi-label forward scan for Journey V3 {@code DEPART_BETWEEN}
	 * queries. A later breakpoint remains in the label state while earlier breakpoints add only
	 * newly reachable labels, so this is not a repeated point-query loop. The scalar
	 * RaptorScanWorkspace remains the Journey V3 point-query ({@code DEPART_AT}) implementation.
	 */
	static final class ProfileMultiLabelForwardScan {
		private final ScanInput input;
		private final RaptorCompiledTimetable timetable;
		private final ProfileDatedTripView trips;
		private final RaptorRealtimeOverlay accessOverlay;
		private final ProfileLimitTracker limits;
		private final RaptorProfileLabelPool pool = new RaptorProfileLabelPool(64);
		private final PrimitiveLongObjectMap<IntArrayList> labelsByState = new PrimitiveLongObjectMap<>(16);
		private final List<IntArrayList> destinationStateLists = new ArrayList<>(4);
		private long[] activeBits = new long[2];
		/** 도착 + 하한이 작은 라벨부터 꺼낸다. 대안 창 상한이 빨리 좁혀져 같은 결과를 더 적은 확장으로 얻는다. */
		private final LongMinHeap pending = new LongMinHeap(64);
		/** 도착역까지 노선 최소 주행 시간 하한. 환승 시간을 빼므로 실제보다 크지 않다. */
		private final int[] lowerBounds;
		private final int destination;
		private final int windowSeconds;
		/** 지금까지 도착역에 닿은 가장 이른 도착. 처리 중인 시점보다 늦게 출발한 라벨도 그 시점에서 탈 수 있다. */
		private int bestDestinationArrival = UNREACHED;
		/** 이 시각보다 늦게 도착하는 여정은 어떤 남은 시점에서도 대안 창 밖이다. */
		private int arrivalBound = UNREACHED;
		/** 도착역까지 남은 최소 승차 수({@link RaptorCompiledTimetable#forwardRemainingBoardings}). */
		private final int[] remainingBoardings;
		/**
		 * 패턴·승차 위치마다 그 뒤 하차로 도착역까지 남는 최소 승차 수(그 노선으로 내린 상태 기준). 패턴 번호로 찾는
		 * 질의 단위 캐시이고 처음 보는 패턴만 채운다(#462).
		 */
		private final int[][] remainingAfterBoarding;
		private final boolean[] excludedLineFlags;
		private int expandedRoutes;
		private int expandedTrips;
		private int expandedTransfers;

		ProfileMultiLabelForwardScan(
			ScanInput input,
			RaptorCompiledTimetable timetable,
			ProfileDatedTripView trips,
			RaptorRealtimeOverlay accessOverlay,
			ProfileLimitTracker limits,
			int destination,
			int windowSeconds
		) {
			this.input = Objects.requireNonNull(input, "input");
			this.timetable = Objects.requireNonNull(timetable, "timetable");
			this.trips = Objects.requireNonNull(trips, "trips");
			this.accessOverlay = Objects.requireNonNull(accessOverlay, "accessOverlay");
			this.limits = Objects.requireNonNull(limits, "limits");
			this.destination = destination;
			this.lowerBounds = computeProfileLowerBounds(timetable, destination, trips.overlays());
			this.windowSeconds = windowSeconds;
			this.remainingBoardings = timetable.forwardRemainingBoardings(
				input, accessOverlay, destination, input.maxTransfers() + 1);
			this.remainingAfterBoarding = new int[timetable.routePatternCount()][];
			this.excludedLineFlags = RaptorForwardRoundScanner.excludedLineFlags(input, timetable);
		}

		/** 지금 승차 수에서 이 상태로 내린 뒤 도착역까지 가면 승차 예산을 넘는가. */
		private boolean overBudget(int boardings, int station, int incomingLine) {
			return incomingLine < 0 || (long) boardings
				+ remainingBoardings[station * timetable.lineCount() + incomingLine] > input.maxTransfers() + 1L;
		}

		private int remainingAfterBoarding(int pattern, int position) {
			int[] values = remainingAfterBoarding[pattern];
			if (values == null) {
				int[] stops = timetable.patternStops(pattern);
				ScheduledTrip representative = timetable.patternRepresentative(pattern);
				int[] result = new int[stops.length];
				int lineCount = timetable.lineCount();
				int suffixBest = UNREACHABLE_BOARDINGS;
				for (int pos = stops.length - 1; pos >= 0; pos -= 1) {
					int posLine = timetable.patternLine(pattern, pos);
					result[pos] = posLine >= 0 ? suffixBest : UNREACHABLE_BOARDINGS;
					if (posLine >= 0 && representative.allowsDropOff(pos)) {
						suffixBest = Math.min(suffixBest, remainingBoardings[stops[pos] * lineCount + posLine]);
					}
				}
				values = result;
				remainingAfterBoarding[pattern] = values;
			}
			return values[position];
		}

		boolean improveOrigin(int origin, int readyAtSeconds) {
			return admitCandidate(
				readyAtSeconds, readyAtSeconds, 0, origin, -1, (byte) 0,
				0, 0, 0, RaptorProfileLabelPool.NO_TRANSFER_SLACK,
				-1, -1, -1, -1, -1, null, null, -1, -1);
		}

		/** 하한을 더해도 대안 창 끝을 넘으면 도착역에서 창 안으로 들어올 수 없다. */
		private boolean outsideWindow(int arrivalSeconds, int station) {
			return arrivalBound != UNREACHED && (long) arrivalSeconds + lowerBounds[station] > arrivalBound;
		}

		void propagate() {
			while (!pending.isEmpty()) {
				throwIfCancelled(input);
				int label = (int) pending.poll();
				if (!isCurrent(label)) continue;
				int labelBoardings = pool.boardings[label];
				if (labelBoardings > input.maxTransfers()) continue;
				int labelStation = pool.station[label];
				// 도착역에서 더 타고 나가 다시 오는 여정은 앞부분 여정에 지배된다(도착·환승·보행·계단·여유 모두 같거나 나쁨).
				if (labelBoardings > 0 && labelStation == destination) continue;
				if (outsideWindow(pool.arrivalSeconds[label], labelStation)) {
					limits.count(JourneyRaptorPruningInventoryV1.PROFILE_ALTERNATIVE_WINDOW);
					continue;
				}
				int labelIncomingLine = pool.incomingLine[label];

				for (int packed : timetable.stopOccurrences(labelStation)) {
					limits.consumeWork();
					expandedRoutes += 1;
					int pattern = packed >>> 16;
					int position = packed & 0xFFFF;
					if (input.excludeExpress() && timetable.patternAllExpress(pattern)) continue;
					ProfilePatternTrips patternTrips = trips.tripsByPattern(pattern);
					if (patternTrips.isEmpty()) continue;
					int boardingLine = timetable.patternLine(pattern, position);
					if (boardingLine < 0 || (excludedLineFlags != null && excludedLineFlags[boardingLine])) continue;
					int transition = labelBoardings == 0
						? PLATFORM_BOUNDARY
						: timetable.transferTransition(labelStation, labelIncomingLine, boardingLine,
							input.accessProfileBit(), false, input.requiresVerifiedJourneyDistance(), accessOverlay);
					if (transition < 0) {
						limits.count("HARD_TRANSFER_ACCESS_ELIGIBILITY_V1");
						continue;
					}
					if (labelBoardings > 0) expandedTransfers += 1;
					boardPattern(label, pattern, position, boardingLine, transition, patternTrips);
					if (labelBoardings > 0 && input.preservesStairAlternatives()) {
						int altTransition = timetable.secondaryTransferTransition(
							labelStation, labelIncomingLine, boardingLine, transition,
							input.accessProfileBit(), input.requiresVerifiedJourneyDistance(), accessOverlay);
						if (altTransition >= 0) {
							expandedTransfers += 1;
							boardPattern(label, pattern, position, boardingLine, altTransition, patternTrips);
						}
					}
				}
				if (labelBoardings > 0) {
					propagateOutOfStationFootpaths(label, labelStation, labelIncomingLine);
				}
			}
		}

		// 역 밖 환승은 역 안 환승 목록이 아니라 footpath로 컴파일되므로 point·역방향 탐색처럼 따로 읽는다.
		private void propagateOutOfStationFootpaths(int label, int labelStation, int labelIncomingLine) {
			OutOfStationFootpath[] footpaths = timetable.footpathsFromStation(labelStation);
			if (footpaths == null) return;
			for (OutOfStationFootpath footpath : footpaths) {
				if (footpath.fromLine() != labelIncomingLine) continue;
				if (excludedLineFlags != null && excludedLineFlags[footpath.toLine()]) continue;
				int transition = timetable.selectTransition(footpath.candidateTransitionsDirect(), input.accessProfileBit(),
					false, input.requiresVerifiedJourneyDistance(), accessOverlay);
				if (transition < 0) {
					limits.count("HARD_TRANSFER_ACCESS_ELIGIBILITY_V1");
					continue;
				}
				int altTransition = input.preservesStairAlternatives()
					? timetable.secondaryParetoTransition(
						footpath.candidateTransitionsDirect(), transition,
						input.accessProfileBit(), input.requiresVerifiedJourneyDistance(), accessOverlay)
					: -1;
				for (int packed : timetable.stopOccurrences(footpath.toStation())) {
					limits.consumeWork();
					expandedRoutes += 1;
					// stopOccurrences는 순환 노선의 재방문 위치까지 모두 포함한다.
					int pattern = packed >>> 16;
					int position = packed & 0xFFFF;
					if (input.excludeExpress() && timetable.patternAllExpress(pattern)) continue;
					ProfilePatternTrips patternTrips = trips.tripsByPattern(pattern);
					if (patternTrips.isEmpty()
						|| timetable.patternLine(pattern, position) != footpath.toLine()) continue;
					expandedTransfers += 1;
					boardPattern(label, pattern, position, footpath.toLine(), transition, patternTrips);
					if (altTransition >= 0) {
						expandedTransfers += 1;
						boardPattern(label, pattern, position, footpath.toLine(), altTransition, patternTrips);
					}
				}
			}
		}

		private void boardPattern(
			int label,
			int pattern,
			int position,
			int boardingLine,
			int transition,
			ProfilePatternTrips patternTrips
		) {
			int labelBoardings = pool.boardings[label];
			int labelArrivalSeconds = pool.arrivalSeconds[label];
			int labelAccessSeconds = pool.accessSeconds[label];
			int labelAccessMeters = pool.accessDistanceMeters[label];
			int labelStairs = pool.stairBurden[label];
			int labelSlack = pool.slackSeconds[label];
			byte labelWarnings = pool.warningBits[label];
			int accessSeconds = labelBoardings == 0 ? 0 : journeyTransferSeconds(input,
				timetable.transitionDurationSeconds(transition), timetable.transitionDistanceMeters(transition),
				timetable.transitionMeasuredDurationPrimary(transition));
			int earliestDeparture = Math.addExact(Math.addExact(labelArrivalSeconds, accessSeconds),
				input.boardingSlackSeconds());
			int[] stops = timetable.patternStops(pattern);
			if ((long) labelBoardings + 1 + remainingAfterBoarding(pattern, position) > input.maxTransfers() + 1L) {
				limits.count(JourneyRaptorPruningInventoryV1.PROFILE_TRANSFER_BUDGET);
				return;
			}
			int childStart = pool.startSeconds[label];
			int childBoardings = labelBoardings + 1;
			int childAccessSec = Math.addExact(labelAccessSeconds, accessSeconds);
			int childAccessMeters = Math.addExact(labelAccessMeters, timetable.transitionDistanceMeters(transition));
			int childStairs = Math.addExact(labelStairs, timetable.transitionIncludesStairs(transition) ? 1 : 0);
			byte warnings = (byte) (labelWarnings
				| timetable.transitionWarningCodes(transition, input.accessProfileBit(), false));
			int stopCount = stops.length;
			for (int block = 0; block < patternTrips.blockCount(); block += 1) {
				int blockLen = patternTrips.blockLength(block);
				if (blockLen == 0) continue;
				boolean ordered = patternTrips.ordered(block);
				int from = ordered ? patternTrips.firstDepartingAtOrAfter(block, position, earliestDeparture) : 0;
				LocalDate nativeDate = patternTrips.nativeServiceDate(block);
				for (int localIdx = from; localIdx < blockLen; localIdx += 1) {
					limits.consumeWork();
					int departure = patternTrips.departureSeconds(block, localIdx, position);
					if (departure < earliestDeparture) continue;
					if (outsideWindow(departure, stops[position])) {
						limits.count(JourneyRaptorPruningInventoryV1.PROFILE_ALTERNATIVE_WINDOW);
						// 시각 순서가 보장된 묶음에서는 뒤 열차도 모두 창 밖이다.
						if (ordered) break;
						continue;
					}
					if (!patternTrips.allowsPickup(block, localIdx, position)
						|| patternTrips.cancelled(block, localIdx)
						|| (input.excludeExpress() && patternTrips.isExpress(block, localIdx))) continue;
					expandedTrips += 1;
					long transferSlack = (long) departure - labelArrivalSeconds - accessSeconds - input.boardingSlackSeconds();
					if (transferSlack < 0) continue;
					int childSlack = labelBoardings == 0
						? RaptorProfileLabelPool.NO_TRANSFER_SLACK
						: Math.min(labelSlack, (int) Math.min(transferSlack, Integer.MAX_VALUE - 1L));
					int tripIdx = patternTrips.tripIndex(block, localIdx);
					for (int alight = position + 1; alight < stopCount; alight += 1) {
						limits.consumeWork();
						if (!patternTrips.allowsDropOff(block, localIdx, alight)) continue;
						int alightStation = stops[alight];
						int alightLine = timetable.patternLine(pattern, alight);
						if (alightLine < 0 || (excludedLineFlags != null && excludedLineFlags[alightLine])) continue;
						if (overBudget(childBoardings, alightStation, alightLine)) {
							limits.count(JourneyRaptorPruningInventoryV1.PROFILE_TRANSFER_BUDGET);
							continue;
						}
						int arrival = patternTrips.arrivalSeconds(block, localIdx, alight);
						if (outsideWindow(arrival, alightStation)) {
							limits.count(JourneyRaptorPruningInventoryV1.PROFILE_ALTERNATIVE_WINDOW);
							continue;
						}
						admitCandidate(
							childStart, arrival, childBoardings, alightStation, alightLine, warnings,
							childAccessSec, childAccessMeters, childStairs, childSlack,
							label, tripIdx, position, alight, transition, nativeDate,
							patternTrips, block, localIdx);
					}
				}
			}
		}

		static long packProfileStateKey(int boardings, int station, int incomingLine) {
			if ((boardings & ~0x7F) != 0
				|| station < 0 || station >= (1 << 28)
				|| incomingLine < -1 || incomingLine >= (1 << 27)) {
				throw new IllegalArgumentException(
					"Profile state key out of packed range: boardings=" + boardings
						+ ", station=" + station + ", incomingLine=" + incomingLine);
			}
			return ((long) boardings << 56)
				| ((long) station << 28)
				| ((long) (incomingLine + 1) & 0x0FFF_FFFFL);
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
			return (activeBits[label >>> 6] & (1L << label)) != 0L;
		}

		List<JourneyItinerary> destinationItineraries(
			ScanInput pointInput,
			int destination,
			int accessProfileBit
		) {
			IntArrayList candidates = new IntArrayList(8);
			int earliestArrival = UNREACHED;
			for (int s = 0, sCount = destinationStateLists.size(); s < sCount; s += 1) {
				IntArrayList list = destinationStateLists.get(s);
				int labelCount = list.size();
				for (int i = 0; i < labelCount; i += 1) {
					int label = list.get(i);
					limits.consumeWork();
					earliestArrival = Math.min(earliestArrival, pool.arrivalSeconds[label]);
					candidates.add(label);
				}
			}
			// #461: 이 시점의 가장 이른 도착 + 대안 창 안의 여정만 파레토 집합에 넣는다.
			long windowEnd = (long) earliestArrival + windowSeconds;
			int candCount = candidates.size();
			IntArrayList windowed = new IntArrayList(candCount);
			for (int i = 0; i < candCount; i += 1) {
				int label = candidates.get(i);
				if (pool.arrivalSeconds[label] <= windowEnd) windowed.add(label);
				else limits.count(JourneyRaptorPruningInventoryV1.PROFILE_ALTERNATIVE_WINDOW);
			}
			int[] frontier = destinationFrontier(windowed);
			limits.observeDestinationLabels(frontier.length);
			if (frontier.length > limits.maxDestinationProfileLabels()) {
				limits.count("FAIL_CLOSED_FRONTIER_CAPACITY_V1");
				throw new ProfilePlanningLimitException(ProfilePlanningLimit.MAX_DESTINATION_PROFILE_LABELS,
					frontier.length, limits.maxDestinationProfileLabels());
			}
			if (frontier.length == 0) {
				return List.of();
			}
			List<JourneyItinerary> result = new ArrayList<>(frontier.length);
			int readyAt = pointInput.readyAtSeconds();
			for (int labelIdx : frontier) {
				result.add(toJourneyItinerary(pointInput, timetable, toScalarLabel(labelIdx, readyAt)));
			}
			result.sort(Comparator.comparing(JourneyItinerary::plannedArrivalTime)
				.thenComparing(JourneyItinerary::plannedDepartureTime));
			return List.copyOf(result);
		}

		ScanMetrics scanMetrics() {
			return new ScanMetrics(expandedRoutes, expandedTrips, expandedTransfers);
		}

		private boolean admitCandidate(
			int candStart,
			int candArrival,
			int candBoardings,
			int candStation,
			int candIncomingLine,
			byte candWarnings,
			int candAccessSec,
			int candAccessMeters,
			int candStairs,
			int candSlack,
			int candParent,
			int candTripIdx,
			int candFromStop,
			int candToStop,
			int candTransition,
			LocalDate candDate,
			ProfilePatternTrips patternTrips,
			int block,
			int localIdx
		) {
			limits.consumeWork();
			if (outsideWindow(candArrival, candStation)) {
				limits.count(JourneyRaptorPruningInventoryV1.PROFILE_ALTERNATIVE_WINDOW);
				return false;
			}
			if (candBoardings > 0 && candStation == destination
				&& candArrival < bestDestinationArrival) {
				bestDestinationArrival = candArrival;
				long bound = (long) bestDestinationArrival + windowSeconds;
				if (arrivalBound == UNREACHED || bound < arrivalBound) {
					arrivalBound = (int) Math.min(bound, UNREACHED - 1L);
				}
			}
			long stateKey = packProfileStateKey(candBoardings, candStation, candIncomingLine);
			IntArrayList labels = labelsByState.get(stateKey);
			if (labels == null) {
				labels = new IntArrayList(4);
				labelsByState.put(stateKey, labels);
				if (candBoardings > 0 && candStation == destination) {
					destinationStateLists.add(labels);
				}
			}
			// 한 번 훑으며 (1) 상한이 좁혀져 창 밖이 된 라벨을 비우고 (2) 지배 판정을 풀 할당 전에 수행한다.
			int kept = 0;
			boolean rejected = false;
			int size = labels.size();
			for (int read = 0; read < size; read += 1) {
				int existing = labels.get(read);
				if (outsideWindow(pool.arrivalSeconds[existing], pool.station[existing])) {
					limits.count(JourneyRaptorPruningInventoryV1.PROFILE_ALTERNATIVE_WINDOW);
					clearActive(existing);
					continue;
				}
				if (!rejected) {
					if (RaptorProfileLabelPool.dominatesCandidate(
						pool, existing, candArrival, candBoardings, candAccessSec, candAccessMeters,
						candStairs, candSlack, candWarnings)) {
						limits.count("FORWARD_STATE_DOMINANCE_V1");
						rejected = true;
					} else if (RaptorProfileLabelPool.sameVectorCandidate(
						pool, existing, candArrival, candBoardings, candAccessSec, candAccessMeters,
						candStairs, candSlack, candWarnings)) {
						limits.count("FORWARD_STATE_EQUAL_VECTOR_CANONICAL_TRACE_V1");
						if (RaptorProfileLabelPool.compareTraceToCandidate(
							pool, existing, candParent, candDate, candTripIdx,
							candFromStop, candToStop, candTransition) <= 0) {
							rejected = true;
						} else {
							clearActive(existing);
							continue;
						}
					} else if (RaptorProfileLabelPool.candidateDominates(
						pool, candArrival, candBoardings, candAccessSec, candAccessMeters,
						candStairs, candSlack, candWarnings, existing)) {
						limits.count("FORWARD_STATE_DOMINANCE_V1");
						clearActive(existing);
						continue;
					}
				}
				labels.set(kept++, existing);
			}
			labels.truncate(kept);
			if (rejected) return false;
			ProfileDatedTrip datedTrip = patternTrips != null ? patternTrips.materializeTrip(block, localIdx) : null;
			int candidate = pool.allocate(
				candStart, candArrival, candBoardings, candStation, candIncomingLine, candWarnings,
				candAccessSec, candAccessMeters, candStairs, candSlack,
				candParent, candTripIdx, candFromStop, candToStop, candTransition, candDate, datedTrip);
			labels.add(candidate);
			markActive(candidate);
			limits.observeStateLabels(labels.size());
			if (labels.size() > limits.maxLabelsPerState()) {
				limits.count("FAIL_CLOSED_FRONTIER_CAPACITY_V1");
				throw new ProfilePlanningLimitException(ProfilePlanningLimit.MAX_LABELS_PER_STATE,
					labels.size(), limits.maxLabelsPerState());
			}
			long priority = (long) candArrival + lowerBounds[candStation];
			pending.add((priority << 32) | candidate);
			return true;
		}

		private int[] destinationFrontier(IntArrayList labels) {
			int count = labels.size();
			if (count == 0) {
				return new int[0];
			}
			int[] frontier = new int[count];
			int kept = 0;
			for (int i = 0; i < count; i += 1) {
				int candidate = labels.get(i);
				boolean dominated = false;
				for (int j = 0; j < count; j += 1) {
					if (j != i && destinationDominates(labels.get(j), candidate)) {
						dominated = true;
						break;
					}
				}
				if (!dominated) {
					frontier[kept++] = candidate;
				} else {
					limits.count("FORWARD_DESTINATION_DOMINANCE_V1");
				}
			}
			for (int i = 1; i < kept; i += 1) {
				int key = frontier[i];
				int j = i - 1;
				while (j >= 0 && RaptorProfileLabelPool.compareTrace(pool, frontier[j], key) > 0) {
					frontier[j + 1] = frontier[j];
					j -= 1;
				}
				frontier[j + 1] = key;
			}
			return kept == count ? frontier : Arrays.copyOf(frontier, kept);
		}

		private boolean destinationDominates(int leftLabel, int rightLabel) {
			int leftArrival = pool.arrivalSeconds[leftLabel];
			int rightArrival = pool.arrivalSeconds[rightLabel];
			int leftBoardings = pool.boardings[leftLabel];
			int rightBoardings = pool.boardings[rightLabel];
			int leftAccessSec = pool.accessSeconds[leftLabel];
			int rightAccessSec = pool.accessSeconds[rightLabel];
			int leftAccessMeters = pool.accessDistanceMeters[leftLabel];
			int rightAccessMeters = pool.accessDistanceMeters[rightLabel];
			int leftStairs = pool.stairBurden[leftLabel];
			int rightStairs = pool.stairBurden[rightLabel];
			int leftSlack = pool.slackSeconds[leftLabel];
			int rightSlack = pool.slackSeconds[rightLabel];
			byte leftWarnings = pool.warningBits[leftLabel];
			byte rightWarnings = pool.warningBits[rightLabel];

			// 한 profile point의 준비 시각은 같다. 이전 iteration의 시작 시각은 state 재사용에만 쓴다.
			return leftArrival <= rightArrival
				&& leftBoardings <= rightBoardings
				&& leftAccessSec <= rightAccessSec
				&& leftAccessMeters <= rightAccessMeters
				&& leftStairs <= rightStairs
				&& leftSlack >= rightSlack
				&& (leftWarnings & rightWarnings) == leftWarnings
				&& (leftArrival < rightArrival
					|| leftBoardings < rightBoardings
					|| leftAccessSec < rightAccessSec
					|| leftAccessMeters < rightAccessMeters
					|| leftStairs < rightStairs
					|| leftSlack > rightSlack
					|| leftWarnings != rightWarnings);
		}

		private Label toScalarLabel(int labelIdx, int readyAtSeconds) {
			int boardingsCount = pool.boardings[labelIdx];
			List<RideLeg> reversePath = new ArrayList<>(boardingsCount);
			int[] transitions = new int[boardingsCount];
			int current = labelIdx;
			for (int index = boardingsCount - 1; index >= 0; index -= 1) {
				ProfileDatedTrip datedTrip = pool.trip[current];
				if (datedTrip == null) throw new IllegalStateException("profile label trace is incomplete");
				reversePath.add(new RideLeg(
					datedTrip.scheduledTrip(), pool.fromStopIndex(current), pool.toStopIndex(current),
					datedTrip.realtimeOverlay(), datedTrip.nativeServiceDate()));
				transitions[index] = pool.transition[current];
				current = pool.parentIndex[current];
			}
			java.util.Collections.reverse(reversePath);
			return new Label("", pool.arrivalSeconds[labelIdx], readyAtSeconds, boardingsCount,
				List.copyOf(reversePath), transitions, PLATFORM_BOUNDARY, pool.warningBits[labelIdx]);
		}
	}
}
