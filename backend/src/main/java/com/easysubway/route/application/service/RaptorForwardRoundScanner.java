/*
 * Copyright (c) 2026 EasySubway. All rights reserved.
 *
 * This class incorporates architectural patterns and low-level algorithms from:
 * 1. vigna/fastutil (Apache License 2.0, Copyright (C) 2002-2024 Sebastiano Vigna)
 *    - Touched slot tracking and bitmask frontier pruning for arrival state updates.
 * 2. motis-project/nigiri (MIT License, Copyright (c) 2022 Felix Gündling / MOTIS Project)
 *    - Flat contiguous timetable array scanning and bitmask-filtered round expansion.
 */
package com.easysubway.route.application.service;

import com.easysubway.journey.application.JourneyAlternatives;
import com.easysubway.journey.application.JourneyRaptorPort.ScanMetrics;
import com.easysubway.journey.application.JourneyRaptorQuery;
import com.easysubway.journey.application.JourneyRequestMeasurement;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.ActiveServiceDay;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.CompiledTimetable;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyItinerary;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyPlan;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.Label;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.OutOfStationFootpath;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.ReadyBoarding;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.RealtimeOverlay;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.ScanInput;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.ScanResult;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.ScanWorkspace;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.ScanWorkspacePool;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.ScheduledTrip;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.ServiceDay;
import static com.easysubway.route.application.service.RaptorDestinationComposition.compareReadyBoardingKeys;
import static com.easysubway.route.application.service.RaptorDestinationComposition.composeAlternatives;
import static com.easysubway.route.application.service.RaptorDestinationComposition.destinationLabels;
import static com.easysubway.route.application.service.RaptorDestinationComposition.warningCount;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.PARETO_LIMIT;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.PLATFORM_BOUNDARY;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.PROPER_SUBMASK_MASK;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.PROPER_SUPERMASK_MASK;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.SERVICE_ZONE;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.UNREACHED;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.WARNING_STATE_COUNT;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.journeyTransferSeconds;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.throwIfCancelled;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;

final class RaptorForwardRoundScanner {

	private RaptorForwardRoundScanner() {}

	static JourneyPlan sameTripPassThroughItineraries(
		ScanWorkspacePool workspacePool,
		JourneyRaptorQuery query,
		CompiledTimetable timetable,
		LocalDate serviceDate,
		String sameTripId,
		String sameLineId,
		Instant leg1Arrival,
		RealtimeOverlay realtimeOverlay,
		JourneyRequestMeasurement requestMeasurement,
		String requestId,
		String routeBundleSha256,
		long generation
	) {
		Objects.requireNonNull(serviceDate, "serviceDate");
		Objects.requireNonNull(sameTripId, "sameTripId");
		Objects.requireNonNull(sameLineId, "sameLineId");
		Objects.requireNonNull(leg1Arrival, "leg1Arrival");
		int arrivalSecondsAtVia = (int) Duration.between(
			serviceDate.atStartOfDay(SERVICE_ZONE).toInstant(),
			leg1Arrival
		).getSeconds();
		ScanInput input = RouteTimetableRaptorPlanner.scanInput(query, new ServiceDay(serviceDate, arrivalSecondsAtVia));
		ActiveServiceDay activeServiceDay = timetable.activeServiceDay(serviceDate);
		ScanWorkspace workspace = workspacePool.acquire();
		try {
			workspace.prepare(timetable);
			int origin = timetable.stationIndex(input.originStationId());
			int destination = timetable.stationIndex(input.destinationStationId());
			int sameLineIdx = timetable.lineIndex(sameLineId);
			if (origin < 0 || destination < 0 || sameLineIdx < 0 || activeServiceDay.trips().isEmpty()) {
				return new JourneyPlan(
					List.of(),
					scanMetrics(workspace),
					requestMeasurement.observeDirectRaptor(requestId, routeBundleSha256, generation),
					null
				);
			}
			workspace.setTargetStation(destination, timetable.destinationLowerBounds(destination));
			for (int pattern : timetable.patternsByStop(origin)) {
				int[] stops = timetable.stopsByPattern(pattern);
				for (ScheduledTrip trip : activeServiceDay.tripsByPattern(pattern)) {
					if (!sameTripId.equals(trip.trip().id()) || realtimeOverlay.cancelled(trip)) {
						continue;
					}
					for (int viaPos = 0; viaPos < stops.length - 1; viaPos += 1) {
						if (stops[viaPos] != origin || timetable.patternLine(pattern, viaPos) != sameLineIdx) {
							continue;
						}
						int depSeconds = realtimeOverlay.departureSeconds(trip, viaPos);
						int arrSeconds = realtimeOverlay.arrivalSeconds(trip, viaPos);
						if (arrSeconds == arrivalSecondsAtVia && depSeconds >= arrivalSecondsAtVia) {
							for (int pos = viaPos + 1; pos < stops.length; pos += 1) {
								if (!trip.allowsDropOff(pos)) {
									continue;
								}
								int dropLine = timetable.patternLine(pattern, pos);
								if (dropLine >= 0) {
									workspace.relax(
										stops[pos],
										1,
										dropLine,
										realtimeOverlay.arrivalSeconds(trip, pos),
										trip.index(),
										viaPos,
										pos,
										-1,
										0,
										(byte) 0
									);
								}
							}
							workspace.expandedTrips += 1;
						}
					}
				}
			}
			if (workspace.nextMarkedStopCount > 0) {
				relaxFootpaths(timetable, workspace, 1);
				workspace.finishRound();
				if (input.maxTransfers() >= 1 && workspace.markedStopCount > 0) {
					scanMarkedRounds(
						input,
						timetable,
						activeServiceDay,
						workspace,
						input.boardingSlackSeconds(),
						input.accessProfileBit(),
						false,
						realtimeOverlay,
						1
					);
				}
			}
			ScanResult scanResult = destinationScanResult(input, timetable, workspace, destination, realtimeOverlay);
			List<JourneyItinerary> itineraries = RaptorItineraryProjector.journeyItineraries(
				input, timetable, realtimeOverlay, scanResult);
			var measurementObservation = requestMeasurement.observeDirectRaptor(
				requestId, routeBundleSha256, generation);
			JourneyAlternatives.StairFreeStatus stairFreeStatus = itineraries.isEmpty() ? null
				: JourneyAlternatives.stairFreeStatus(
					itineraries.stream().anyMatch(JourneyItinerary::stairFree),
					scanResult.selection().stairFreeOmitted(),
					itineraries.stream().anyMatch(JourneyItinerary::unconfirmedStairFreeTransfer));
			return new JourneyPlan(itineraries, scanResult.scanMetrics(), measurementObservation, stairFreeStatus);
		} finally {
			workspacePool.release(workspace);
		}
	}

	static ScanResult scanDestinationLabels(
		ScanWorkspacePool workspacePool,
		ScanInput input,
		CompiledTimetable timetable,
		boolean ignoreAccessBlocks,
		RealtimeOverlay realtimeOverlay
	) {
		ActiveServiceDay activeServiceDay = timetable.activeServiceDay(input.serviceDay().date());
		ScanWorkspace workspace = workspacePool.acquire();
		try {
			workspace.prepare(timetable);
			if (activeServiceDay.trips().isEmpty()) {
				return new ScanResult(input.serviceDay(), JourneyAlternatives.Selection.empty(), scanMetrics(workspace));
			}
			int origin = timetable.stationIndex(input.originStationId());
			int destination = timetable.stationIndex(input.destinationStationId());
			if (origin < 0 || destination < 0) {
				return new ScanResult(input.serviceDay(), JourneyAlternatives.Selection.empty(), scanMetrics(workspace));
			}
			int[] lowerBounds = timetable.destinationLowerBounds(destination);
			workspace.setTargetStation(destination, lowerBounds);
			workspace.improveOrigin(origin, input.readyAtSeconds());

			int slackSeconds = input.boardingSlackSeconds();
			int accessProfileBit = input.accessProfileBit();
			scanMarkedRounds(
				input, timetable, activeServiceDay, workspace, slackSeconds, accessProfileBit, ignoreAccessBlocks, realtimeOverlay);
			return destinationScanResult(input, timetable, workspace, destination, realtimeOverlay);
		} finally {
			workspacePool.release(workspace);
		}
	}

	private static void scanMarkedRounds(
		ScanInput input,
		CompiledTimetable timetable,
		ActiveServiceDay activeServiceDay,
		ScanWorkspace workspace,
		int slackSeconds,
		int accessProfileBit,
		boolean ignoreAccessBlocks,
		RealtimeOverlay realtimeOverlay
	) {
		scanMarkedRounds(
			input,
			timetable,
			activeServiceDay,
			workspace,
			slackSeconds,
			accessProfileBit,
			ignoreAccessBlocks,
			realtimeOverlay,
			0
		);
	}

	private static void scanMarkedRounds(
		ScanInput input,
		CompiledTimetable timetable,
		ActiveServiceDay activeServiceDay,
		ScanWorkspace workspace,
		int slackSeconds,
		int accessProfileBit,
		boolean ignoreAccessBlocks,
		RealtimeOverlay realtimeOverlay,
		int startRound
	) {
		for (int round = startRound; round <= input.maxTransfers() && workspace.markedStopCount > 0; round += 1) {
			throwIfCancelled(input);
			collectMarkedPatterns(timetable, workspace);
			Arrays.sort(workspace.markedPatterns, 0, workspace.markedPatternCount);
			for (int index = 0; index < workspace.markedPatternCount; index += 1) {
				int pattern = workspace.markedPatterns[index];
				scanPattern(
					timetable,
					activeServiceDay,
					workspace,
					pattern,
					workspace.firstMarkedPosition[pattern],
					round,
					slackSeconds,
					accessProfileBit,
					input,
					ignoreAccessBlocks,
					realtimeOverlay
				);
			}
			relaxFootpaths(timetable, workspace, round + 1);
			workspace.finishRound();
		}
	}

	static void relaxFootpaths(
		CompiledTimetable timetable,
		ScanWorkspace workspace,
		int round
	) {
		int count = workspace.nextMarkedStopCount;
		for (int i = 0; i < count; i += 1) {
			int fromStation = workspace.nextMarkedStops[i];
			OutOfStationFootpath[] footpaths = timetable.footpathsFromStation(fromStation);
			if (footpaths == null) {
				continue;
			}
			for (OutOfStationFootpath footpath : footpaths) {
				int baseSlot = workspace.slot(round, fromStation, footpath.fromLine(), 0);
				if (workspace.hasReachedAtBase(baseSlot)) {
					workspace.markNext(footpath.toStation());
				}
			}
		}
	}

	private static ScanResult destinationScanResult(
		ScanInput input,
		CompiledTimetable timetable,
		ScanWorkspace workspace,
		int destination,
		RealtimeOverlay realtimeOverlay
	) {
		JourneyAlternatives.Selection<Label> selected = composeAlternatives(
			destinationLabels(
				input.destinationStationId(), timetable, workspace, destination, input.readyAtSeconds(),
				input, realtimeOverlay),
			input);
		return new ScanResult(input.serviceDay(), selected, scanMetrics(workspace));
	}

	private static ScanMetrics scanMetrics(ScanWorkspace workspace) {
		return new ScanMetrics(workspace.expandedRoutes, workspace.expandedTrips, workspace.expandedTransfers);
	}

	private static void collectMarkedPatterns(CompiledTimetable timetable, ScanWorkspace workspace) {
		for (int index = 0; index < workspace.markedStopCount; index += 1) {
			int station = workspace.markedStops[index];
			for (int packed : timetable.packedFirstPatternPosByStop(station)) {
				int pattern = packed >>> 16;
				int position = packed & 0xFFFF;
				if (workspace.firstMarkedPosition[pattern] < 0) {
					workspace.markedPatterns[workspace.markedPatternCount++] = pattern;
					workspace.firstMarkedPosition[pattern] = position;
				} else if (position < workspace.firstMarkedPosition[pattern]) {
					workspace.firstMarkedPosition[pattern] = position;
				}
			}
		}
	}

	@SuppressWarnings({"java:S107", "java:S3776"})
	private static void scanPattern(
		CompiledTimetable timetable,
		ActiveServiceDay activeServiceDay,
		ScanWorkspace workspace,
		int pattern,
		int firstMarkedPosition,
		int round,
		int slackSeconds,
		int accessProfileBit,
		ScanInput input,
		boolean ignoreAccessBlocks,
		RealtimeOverlay realtimeOverlay
	) {
		workspace.expandedRoutes += 1;
		List<ScheduledTrip> trips = activeServiceDay.tripsByPattern(pattern);
		if (trips.isEmpty()) {
			return;
		}
		if (realtimeOverlay.affectsPattern(pattern)) {
			scanPatternWithRealtime(
				timetable, workspace, pattern, firstMarkedPosition, round, slackSeconds,
				accessProfileBit, input, ignoreAccessBlocks, realtimeOverlay, trips);
			return;
		}
		int[] stops = timetable.stopsByPattern(pattern);
		workspace.clearBag();
		for (int position = firstMarkedPosition; position < stops.length; position += 1) {
			throwIfCancelled(input);
			int station = stops[position];
			int boardingLine = timetable.patternLine(pattern, position);
			if (boardingLine < 0) {
				continue;
			}
			if (workspace.bagActiveMask != 0) {
				int stationSlot = timetable.slotOfStopInPattern(pattern, position);
				for (int rem = workspace.bagActiveMask; rem != 0; rem &= rem - 1) {
					int w = Integer.numberOfTrailingZeros(rem);
					ScheduledTrip boardedTrip = workspace.bagTrips[w];
					if (position > workspace.bagBoardPositions[w] && boardedTrip.allowsDropOff(position)) {
						workspace.relaxAtStationSlot(
							station,
							stationSlot,
							round + 1,
							boardedTrip.arrivalSeconds(position),
							boardedTrip.index(),
							workspace.bagBoardPositions[w],
							position,
							workspace.bagAccessTransitions[w],
							workspace.bagReadySlots[w],
							workspace.bagWarningBits[w]
						);
					}
				}
			}
			collectReadyBoardings(
				timetable, workspace, station, boardingLine, round, slackSeconds,
				accessProfileBit, input, ignoreAccessBlocks, UNREACHED, realtimeOverlay);

			for (int rem = workspace.readyActiveMask; rem != 0; rem &= rem - 1) {
				int w = Integer.numberOfTrailingZeros(rem);
				int earliestDepartureSeconds = workspace.readyEarliestDepartureSeconds[w];
				ScheduledTrip candidate = earliestBoardableTrip(trips, position, earliestDepartureSeconds);
				if (candidate == null) {
					continue;
				}
				int readySlot = workspace.readySlots[w];
				int accessTransition = workspace.readyAccessTransitions[w];
				byte warningBits = workspace.readyWarningBits[w];

				ScheduledTrip incumbent = workspace.bagTrips[w];
				if (incumbent != null && incumbent.allowsPickup(position)
					&& incumbent.departureSeconds(position) >= earliestDepartureSeconds
					&& compareReadyBoardingKeys(
						earliestDepartureSeconds, warningBits, readySlot,
						workspace.bagEarliestDepartureSeconds[w],
						workspace.bagWarningBits[w],
						workspace.bagReadySlots[w], true) < 0) {
					workspace.bagBoardPositions[w] = position;
					workspace.bagEarliestDepartureSeconds[w] = earliestDepartureSeconds;
					workspace.bagAccessTransitions[w] = accessTransition;
					workspace.bagReadySlots[w] = readySlot;
					workspace.bagWarningBits[w] = warningBits;
				}

				updateBagWithCandidateMasked(workspace, w, candidate, position, earliestDepartureSeconds,
					accessTransition, readySlot, warningBits);
			}
			enforceBagCapacityMasked(workspace, position, PARETO_LIMIT);
		}
	}

	@SuppressWarnings({"java:S107", "java:S3776"})
	private static void scanPatternWithRealtime(
		CompiledTimetable timetable,
		ScanWorkspace workspace,
		int pattern,
		int firstMarkedPosition,
		int round,
		int slackSeconds,
		int accessProfileBit,
		ScanInput input,
		boolean ignoreAccessBlocks,
		RealtimeOverlay realtimeOverlay,
		List<ScheduledTrip> trips
	) {
		int[] stops = timetable.stopsByPattern(pattern);
		for (ScheduledTrip trip : trips) {
			throwIfCancelled(input);
			if (realtimeOverlay.cancelled(trip)) {
				continue;
			}
			workspace.clearRealtimeBag();
			for (int position = firstMarkedPosition; position < stops.length; position += 1) {
				throwIfCancelled(input);
				int station = stops[position];
				int boardingLine = timetable.patternLine(pattern, position);
				if (boardingLine < 0) {
					continue;
				}
				if (workspace.rtActiveMask != 0 && trip.allowsDropOff(position)) {
					int stationSlot = timetable.slotOfStopInPattern(pattern, position);
					for (int rem = workspace.rtActiveMask; rem != 0; rem &= rem - 1) {
						int w = Integer.numberOfTrailingZeros(rem);
						if (position > workspace.rtBoardingPositions[w]) {
							workspace.relaxAtStationSlot(
								station, stationSlot, round + 1,
								realtimeOverlay.arrivalSeconds(trip, position), trip.index(),
								workspace.rtBoardingPositions[w], position, workspace.rtAccessTransitions[w],
								workspace.rtReadySlots[w], workspace.rtWarningBits[w]);
						}
					}
				}
				if (!trip.allowsPickup(position)) {
					continue;
				}
				int departureSeconds = realtimeOverlay.departureSeconds(trip, position);
				collectReadyBoardings(
					timetable, workspace, station, boardingLine, round, slackSeconds,
					accessProfileBit, input, ignoreAccessBlocks, departureSeconds, realtimeOverlay);

				for (int rem = workspace.readyActiveMask; rem != 0; rem &= rem - 1) {
					int w = Integer.numberOfTrailingZeros(rem);
					int earliestDepartureSeconds = workspace.readyEarliestDepartureSeconds[w];
					if (departureSeconds < earliestDepartureSeconds) {
						continue;
					}
					updateRealtimeBagWithCandidateMasked(
						workspace,
						w,
						position,
						earliestDepartureSeconds,
						workspace.readyAccessTransitions[w],
						workspace.readySlots[w],
						workspace.readyWarningBits[w]
					);
				}
				enforceRealtimeBagCapacityMasked(workspace, PARETO_LIMIT);
			}
		}
	}

	static void updateRealtimeBagWithCandidate(
		ScanWorkspace workspace,
		int warningState,
		int position,
		int earliestDepartureSeconds,
		int accessTransition,
		int readySlot,
		byte warningBits
	) {
		workspace.syncRtMask();
		updateRealtimeBagWithCandidateMasked(
			workspace, warningState, position, earliestDepartureSeconds, accessTransition, readySlot, warningBits);
	}

	private static void updateRealtimeBagWithCandidateMasked(
		ScanWorkspace workspace,
		int warningState,
		int position,
		int earliestDepartureSeconds,
		int accessTransition,
		int readySlot,
		byte warningBits
	) {
		if ((workspace.rtActiveMask & PROPER_SUBMASK_MASK[warningState]) != 0) {
			return;
		}
		int toEvict = workspace.rtActiveMask & PROPER_SUPERMASK_MASK[warningState];
		if (toEvict != 0) {
			workspace.rtActiveMask &= ~toEvict;
			for (int rem = toEvict; rem != 0; rem &= rem - 1) {
				workspace.rtActive[Integer.numberOfTrailingZeros(rem)] = false;
			}
		}
		if (!workspace.rtActive[warningState] || compareReadyBoardingKeys(
			earliestDepartureSeconds, warningBits, readySlot,
			workspace.rtEarliestDepartureSeconds[warningState],
			workspace.rtWarningBits[warningState],
			workspace.rtReadySlots[warningState], true) < 0) {
			workspace.rtActive[warningState] = true;
			workspace.rtActiveMask |= (1 << warningState);
			workspace.rtBoardingPositions[warningState] = position;
			workspace.rtEarliestDepartureSeconds[warningState] = earliestDepartureSeconds;
			workspace.rtAccessTransitions[warningState] = accessTransition;
			workspace.rtReadySlots[warningState] = readySlot;
			workspace.rtWarningBits[warningState] = warningBits;
			workspace.expandedTrips += 1;
		}
	}

	@SuppressWarnings("java:S107")
	static void updateBagWithCandidate(
		ScanWorkspace workspace,
		int warningState,
		ScheduledTrip candidate,
		int position,
		int earliestDepartureSeconds,
		int accessTransition,
		int readySlot,
		byte warningBits
	) {
		workspace.syncBagMask();
		updateBagWithCandidateMasked(
			workspace, warningState, candidate, position, earliestDepartureSeconds, accessTransition, readySlot, warningBits);
	}

	@SuppressWarnings("java:S107")
	private static void updateBagWithCandidateMasked(
		ScanWorkspace workspace,
		int warningState,
		ScheduledTrip candidate,
		int position,
		int earliestDepartureSeconds,
		int accessTransition,
		int readySlot,
		byte warningBits
	) {
		int candidateDep = candidate.departureSeconds(position);
		int candidateArr = candidate.arrivalSeconds(position);

		for (int rem = workspace.bagActiveMask & PROPER_SUBMASK_MASK[warningState]; rem != 0; rem &= rem - 1) {
			int sub = Integer.numberOfTrailingZeros(rem);
			ScheduledTrip subTrip = workspace.bagTrips[sub];
			int subDep = subTrip.departureSeconds(position);
			int subArr = subTrip.arrivalSeconds(position);
			if (subArr < candidateArr || (subArr == candidateArr && subDep <= candidateDep)) {
				return;
			}
		}

		for (int rem = workspace.bagActiveMask & PROPER_SUPERMASK_MASK[warningState]; rem != 0; rem &= rem - 1) {
			int sup = Integer.numberOfTrailingZeros(rem);
			ScheduledTrip supTrip = workspace.bagTrips[sup];
			int supDep = supTrip.departureSeconds(position);
			int supArr = supTrip.arrivalSeconds(position);
			if (candidateArr < supArr || (candidateArr == supArr && candidateDep <= supDep)) {
				workspace.bagTrips[sup] = null;
				workspace.bagActiveMask &= ~(1 << sup);
			}
		}

		ScheduledTrip incumbent = workspace.bagTrips[warningState];
		if (incumbent == null
			|| candidateDep < incumbent.departureSeconds(position)
			|| (candidate != incumbent
				&& candidateDep == incumbent.departureSeconds(position)
				&& candidateArr <= incumbent.arrivalSeconds(position))) {
			workspace.bagTrips[warningState] = candidate;
			workspace.bagActiveMask |= (1 << warningState);
			workspace.bagBoardPositions[warningState] = position;
			workspace.bagEarliestDepartureSeconds[warningState] = earliestDepartureSeconds;
			workspace.bagAccessTransitions[warningState] = accessTransition;
			workspace.bagReadySlots[warningState] = readySlot;
			workspace.bagWarningBits[warningState] = warningBits;
			workspace.expandedTrips += 1;
		}
	}

	static void enforceBagCapacity(ScanWorkspace workspace, int position, int capacity) {
		workspace.syncBagMask();
		enforceBagCapacityMasked(workspace, position, capacity);
	}

	private static void enforceBagCapacityMasked(ScanWorkspace workspace, int position, int capacity) {
		int count = Integer.bitCount(workspace.bagActiveMask);
		while (count > capacity) {
			int worstW = -1;
			int worstDep = -1;
			int worstWarningCount = -1;
			for (int rem = workspace.bagActiveMask; rem != 0; rem &= rem - 1) {
				int w = Integer.numberOfTrailingZeros(rem);
				ScheduledTrip trip = workspace.bagTrips[w];
				int dep = trip.departureSeconds(position);
				int wc = warningCount(workspace.bagWarningBits[w]);
				if (worstW < 0
					|| dep > worstDep
					|| (dep == worstDep && (wc > worstWarningCount || (wc == worstWarningCount && w > worstW)))) {
					worstW = w;
					worstDep = dep;
					worstWarningCount = wc;
				}
			}
			workspace.bagTrips[worstW] = null;
			workspace.bagActiveMask &= ~(1 << worstW);
			count -= 1;
		}
	}

	static void enforceRealtimeBagCapacity(ScanWorkspace workspace, int capacity) {
		workspace.syncRtMask();
		enforceRealtimeBagCapacityMasked(workspace, capacity);
	}

	private static void enforceRealtimeBagCapacityMasked(ScanWorkspace workspace, int capacity) {
		int count = Integer.bitCount(workspace.rtActiveMask);
		while (count > capacity) {
			int worstW = -1;
			int worstDep = -1;
			int worstWarningCount = -1;
			for (int rem = workspace.rtActiveMask; rem != 0; rem &= rem - 1) {
				int w = Integer.numberOfTrailingZeros(rem);
				int dep = workspace.rtEarliestDepartureSeconds[w];
				int wc = warningCount(workspace.rtWarningBits[w]);
				if (worstW < 0
					|| dep > worstDep
					|| (dep == worstDep && (wc > worstWarningCount || (wc == worstWarningCount && w > worstW)))) {
					worstW = w;
					worstDep = dep;
					worstWarningCount = wc;
				}
			}
			workspace.rtActive[worstW] = false;
			workspace.rtActiveMask &= ~(1 << worstW);
			count -= 1;
		}
	}

	static void enforceReadyCapacity(ScanWorkspace workspace, int capacity) {
		workspace.syncReadyMask();
		enforceReadyCapacityMasked(workspace, capacity);
	}

	private static void enforceReadyCapacityMasked(ScanWorkspace workspace, int capacity) {
		int count = Integer.bitCount(workspace.readyActiveMask);
		while (count > capacity) {
			int worstW = -1;
			int worstDep = -1;
			int worstWarningCount = -1;
			for (int rem = workspace.readyActiveMask; rem != 0; rem &= rem - 1) {
				int w = Integer.numberOfTrailingZeros(rem);
				int dep = workspace.readyEarliestDepartureSeconds[w];
				int wc = warningCount(workspace.readyWarningBits[w]);
				if (worstW < 0
					|| dep > worstDep
					|| (dep == worstDep && (wc > worstWarningCount || (wc == worstWarningCount && w > worstW)))) {
					worstW = w;
					worstDep = dep;
					worstWarningCount = wc;
				}
			}
			workspace.readyActive[worstW] = false;
			workspace.readyActiveMask &= ~(1 << worstW);
			count -= 1;
		}
	}

	@SuppressWarnings("java:S107")
	static void collectReadyBoardings(
		CompiledTimetable timetable,
		ScanWorkspace workspace,
		int station,
		int boardingLine,
		int round,
		int slackSeconds,
		int accessProfileBit,
		ScanInput input,
		boolean ignoreAccessBlocks,
		int boardingDeadlineSeconds
	) {
		collectReadyBoardings(
			timetable, workspace, station, boardingLine, round, slackSeconds,
			accessProfileBit, input, ignoreAccessBlocks, boardingDeadlineSeconds, null);
	}

	@SuppressWarnings({"java:S107", "java:S3776"})
	static void collectReadyBoardings(
		CompiledTimetable timetable,
		ScanWorkspace workspace,
		int station,
		int boardingLine,
		int round,
		int slackSeconds,
		int accessProfileBit,
		ScanInput input,
		boolean ignoreAccessBlocks,
		int boardingDeadlineSeconds,
		RealtimeOverlay realtimeOverlay
	) {
		workspace.clearReady();
		int lineCount = round == 0 ? 1 : timetable.stationLineCount(station);
		int lineOffset = round == 0 ? 0 : timetable.stationLineOffset(station);
		for (int i = 0; i < lineCount; i += 1) {
			int incomingLine = round == 0 ? workspace.noIncomingLine() : timetable.stationLine(lineOffset + i);
			// #454: 0회차는 출발역 승강장에서 바로 탄다. 진입 간선을 찾지 않는다.
			int canonicalTransition = round == 0
				? PLATFORM_BOUNDARY
				: timetable.transferTransition(station, incomingLine, boardingLine, accessProfileBit, ignoreAccessBlocks,
					input.requiresVerifiedJourneyDistance(), realtimeOverlay);
			if (canonicalTransition < 0) {
				continue;
			}
			if (round > 0) {
				workspace.expandedTransfers += 1;
			}
			int readyBaseSlot = workspace.slot(round, station, incomingLine, 0);
			if (!workspace.hasReachedAtBase(readyBaseSlot)) {
				continue;
			}
			evaluateTransitionIntoReadyAtBase(
				timetable, workspace, station, readyBaseSlot, canonicalTransition, round, slackSeconds,
				accessProfileBit, input, ignoreAccessBlocks, boardingDeadlineSeconds);

			// #469: 엄격 무단차가 아니면 경고 상태(계단 없음 확정 여부)마다 환승 시간이 가장 짧은 동선도 본다.
			if (round > 0 && input.preservesStairAlternatives()) {
				evaluateWarningStateAlternatives(timetable, workspace, station, incomingLine, boardingLine,
					readyBaseSlot, canonicalTransition, round, slackSeconds, accessProfileBit, input, ignoreAccessBlocks,
					boardingDeadlineSeconds, realtimeOverlay);
			}
		}
		if (round > 0) {
			evaluateFootpathsIntoReady(
				timetable, workspace, station, boardingLine, round, slackSeconds,
				accessProfileBit, input, ignoreAccessBlocks, boardingDeadlineSeconds, realtimeOverlay);
		}
		enforceReadyCapacityMasked(workspace, PARETO_LIMIT);
	}

	@SuppressWarnings("java:S107")
	private static void evaluateWarningStateAlternatives(
		CompiledTimetable timetable,
		ScanWorkspace workspace,
		int station,
		int incomingLine,
		int boardingLine,
		int readyBaseSlot,
		int canonicalTransition,
		int round,
		int slackSeconds,
		int accessProfileBit,
		ScanInput input,
		boolean ignoreAccessBlocks,
		int boardingDeadlineSeconds,
		RealtimeOverlay realtimeOverlay
	) {
		int[] candidates = timetable.transferTransitions(station, incomingLine, boardingLine);
		if (candidates.length < 2) {
			return;
		}
		// 질의마다 할당하지 않도록 작업 공간의 칸을 다시 쓴다.
		int[] bestByWarningState = workspace.alternativeTransitions;
		int[] bestSeconds = workspace.alternativeSeconds;
		Arrays.fill(bestByWarningState, -1);
		for (int candidate : candidates) {
			if ((realtimeOverlay != null && realtimeOverlay.isTransitionBlocked(candidate))
				|| !timetable.isTransitionEligible(candidate, accessProfileBit, ignoreAccessBlocks,
					input.requiresVerifiedJourneyDistance(), true)) {
				continue;
			}
			int state = Byte.toUnsignedInt(timetable.transitionWarningCodes(candidate, accessProfileBit, ignoreAccessBlocks));
			int seconds = journeyTransferSeconds(input, timetable.transitionDurationSeconds(candidate),
				timetable.transitionDistanceMeters(candidate));
			if (bestByWarningState[state] < 0 || seconds < bestSeconds[state]) {
				bestByWarningState[state] = candidate;
				bestSeconds[state] = seconds;
			}
		}
		for (int state = 0; state < WARNING_STATE_COUNT; state += 1) {
			int alternative = bestByWarningState[state];
			if (alternative >= 0 && alternative != canonicalTransition) {
				evaluateTransitionIntoReadyAtBase(
					timetable, workspace, station, readyBaseSlot, alternative, round, slackSeconds,
					accessProfileBit, input, ignoreAccessBlocks, boardingDeadlineSeconds);
			}
		}
	}

	@SuppressWarnings("java:S107")
	private static void evaluateTransitionIntoReadyAtBase(
		CompiledTimetable timetable,
		ScanWorkspace workspace,
		int station,
		int readyBaseSlot,
		int accessTransition,
		int round,
		int slackSeconds,
		int accessProfileBit,
		ScanInput input,
		boolean ignoreAccessBlocks,
		int boardingDeadlineSeconds
	) {
		int accessSeconds = round == 0 ? 0
			: journeyTransferSeconds(input, timetable.transitionDurationSeconds(accessTransition),
				timetable.transitionDistanceMeters(accessTransition));
		byte transitionWarnings = timetable.transitionWarningCodes(
			accessTransition, accessProfileBit, ignoreAccessBlocks);
		for (int warningState = 0; warningState < WARNING_STATE_COUNT; warningState += 1) {
			int readySlot = readyBaseSlot + warningState;
			int readySeconds = workspace.arrivalSeconds[readySlot];
			if (readySeconds == UNREACHED) {
				continue;
			}
			int earliestDepartureSeconds = readySeconds + accessSeconds + slackSeconds;
			if (earliestDepartureSeconds > boardingDeadlineSeconds) {
				continue;
			}
			byte warningBits = (byte) (workspace.warningBits[readySlot] | transitionWarnings);
			int candidateWarningState = Byte.toUnsignedInt(warningBits);
			if (workspace.isDominatedByTarget(station, earliestDepartureSeconds, candidateWarningState)) {
				continue;
			}
			updateReadyBoardingMasked(
				workspace, candidateWarningState, readySlot, accessTransition,
				earliestDepartureSeconds, warningBits, boardingDeadlineSeconds != UNREACHED);
		}
	}

	static void updateReadyBoarding(
		ScanWorkspace workspace,
		int candidateWarningState,
		int readySlot,
		int accessTransition,
		int earliestDepartureSeconds,
		byte warningBits,
		boolean hasDeadline
	) {
		workspace.syncReadyMask();
		updateReadyBoardingMasked(
			workspace, candidateWarningState, readySlot, accessTransition,
			earliestDepartureSeconds, warningBits, hasDeadline);
	}

	private static void updateReadyBoardingMasked(
		ScanWorkspace workspace,
		int candidateWarningState,
		int readySlot,
		int accessTransition,
		int earliestDepartureSeconds,
		byte warningBits,
		boolean hasDeadline
	) {
		for (int rem = workspace.readyActiveMask & PROPER_SUBMASK_MASK[candidateWarningState]; rem != 0; rem &= rem - 1) {
			int w = Integer.numberOfTrailingZeros(rem);
			if (workspace.readyEarliestDepartureSeconds[w] <= earliestDepartureSeconds) {
				return;
			}
		}
		for (int rem = workspace.readyActiveMask & PROPER_SUPERMASK_MASK[candidateWarningState]; rem != 0; rem &= rem - 1) {
			int w = Integer.numberOfTrailingZeros(rem);
			if (earliestDepartureSeconds <= workspace.readyEarliestDepartureSeconds[w]) {
				workspace.readyActive[w] = false;
				workspace.readyActiveMask &= ~(1 << w);
			}
		}
		if (workspace.readyActive[candidateWarningState]) {
			if (compareReadyBoardingKeys(
				earliestDepartureSeconds, warningBits, readySlot,
				workspace.readyEarliestDepartureSeconds[candidateWarningState],
				workspace.readyWarningBits[candidateWarningState],
				workspace.readySlots[candidateWarningState],
				hasDeadline) < 0) {
				workspace.readyEarliestDepartureSeconds[candidateWarningState] = earliestDepartureSeconds;
				workspace.readyAccessTransitions[candidateWarningState] = accessTransition;
				workspace.readySlots[candidateWarningState] = readySlot;
				workspace.readyWarningBits[candidateWarningState] = warningBits;
			}
		} else {
			workspace.readyActive[candidateWarningState] = true;
			workspace.readyActiveMask |= (1 << candidateWarningState);
			workspace.readyEarliestDepartureSeconds[candidateWarningState] = earliestDepartureSeconds;
			workspace.readyAccessTransitions[candidateWarningState] = accessTransition;
			workspace.readySlots[candidateWarningState] = readySlot;
			workspace.readyWarningBits[candidateWarningState] = warningBits;
		}
	}

	@SuppressWarnings({"java:S107", "java:S3776"})
	private static void evaluateFootpathsIntoReady(
		CompiledTimetable timetable,
		ScanWorkspace workspace,
		int station,
		int boardingLine,
		int round,
		int slackSeconds,
		int accessProfileBit,
		ScanInput input,
		boolean ignoreAccessBlocks,
		int boardingDeadlineSeconds,
		RealtimeOverlay realtimeOverlay
	) {
		OutOfStationFootpath[] footpaths = timetable.footpathsToStationLine(station, boardingLine);
		if (footpaths == null) {
			return;
		}
		for (int fpIndex = 0; fpIndex < footpaths.length; fpIndex += 1) {
			OutOfStationFootpath footpath = footpaths[fpIndex];
			boolean footpathDominated = evaluateFootpathTransitions(
				timetable, workspace, footpath, station, round, slackSeconds,
				accessProfileBit, input, ignoreAccessBlocks, boardingDeadlineSeconds, realtimeOverlay
			);
			if (footpathDominated && canPruneRemainingFootpaths(
				timetable, workspace, footpaths, fpIndex + 1, station, round,
				slackSeconds, accessProfileBit, input, ignoreAccessBlocks, realtimeOverlay
			)) {
				break;
			}
		}
	}

	@SuppressWarnings("java:S107")
	private static boolean evaluateFootpathTransitions(
		CompiledTimetable timetable,
		ScanWorkspace workspace,
		OutOfStationFootpath footpath,
		int station,
		int round,
		int slackSeconds,
		int accessProfileBit,
		ScanInput input,
		boolean ignoreAccessBlocks,
		int boardingDeadlineSeconds,
		RealtimeOverlay realtimeOverlay
	) {
		boolean footpathDominated = true;
		int minDepartureForFootpath = Integer.MAX_VALUE;
		int readyBaseSlot = workspace.slot(round, footpath.fromStation(), footpath.fromLine(), 0);
		if (!workspace.hasReachedAtBase(readyBaseSlot)) {
			return false;
		}
		for (int accessTransition : footpath.candidateTransitions()) {
			if ((realtimeOverlay != null && realtimeOverlay.isTransitionBlocked(accessTransition))
				|| !timetable.isTransitionEligible(
				accessTransition, accessProfileBit, ignoreAccessBlocks,
				input.requiresVerifiedJourneyDistance(), true)) {
				continue;
			}
			int walkSeconds = journeyTransferSeconds(input,
				timetable.transitionDurationSeconds(accessTransition),
				timetable.transitionDistanceMeters(accessTransition));
			byte transitionWarnings = timetable.transitionWarningCodes(
				accessTransition, accessProfileBit, ignoreAccessBlocks);
			for (int warningState = 0; warningState < WARNING_STATE_COUNT; warningState += 1) {
				int readySlot = readyBaseSlot + warningState;
				int readySeconds = workspace.arrivalSeconds[readySlot];
				if (readySeconds == UNREACHED) {
					continue;
				}
				int earliestDepartureSeconds = readySeconds + walkSeconds + slackSeconds;
				if (earliestDepartureSeconds < minDepartureForFootpath) {
					minDepartureForFootpath = earliestDepartureSeconds;
				}
				if (earliestDepartureSeconds > boardingDeadlineSeconds) {
					continue;
				}
				byte warningBits = (byte) (workspace.warningBits[readySlot] | transitionWarnings);
				int candidateWarningState = Byte.toUnsignedInt(warningBits);
				if (workspace.isDominatedByTarget(station, earliestDepartureSeconds, candidateWarningState)) {
					continue;
				}
				footpathDominated = false;
				updateReadyBoardingMasked(
					workspace, candidateWarningState, readySlot, accessTransition,
					earliestDepartureSeconds, warningBits, boardingDeadlineSeconds != UNREACHED);
			}
		}
		return footpathDominated
			&& minDepartureForFootpath != Integer.MAX_VALUE
			&& workspace.isTargetDominatingDeparture(station, minDepartureForFootpath);
	}

	@SuppressWarnings("java:S107")
	private static boolean canPruneRemainingFootpaths(
		CompiledTimetable timetable,
		ScanWorkspace workspace,
		OutOfStationFootpath[] footpaths,
		int startIndex,
		int station,
		int round,
		int slackSeconds,
		int accessProfileBit,
		ScanInput input,
		boolean ignoreAccessBlocks,
		RealtimeOverlay realtimeOverlay
	) {
		for (int nextIdx = startIndex; nextIdx < footpaths.length; nextIdx += 1) {
			if (!isFootpathCandidateDominated(
				timetable, workspace, footpaths[nextIdx], station, round,
				slackSeconds, accessProfileBit, input, ignoreAccessBlocks, realtimeOverlay
			)) {
				return false;
			}
		}
		return true;
	}

	@SuppressWarnings("java:S107")
	private static boolean isFootpathCandidateDominated(
		CompiledTimetable timetable,
		ScanWorkspace workspace,
		OutOfStationFootpath nextFp,
		int station,
		int round,
		int slackSeconds,
		int accessProfileBit,
		ScanInput input,
		boolean ignoreAccessBlocks,
		RealtimeOverlay realtimeOverlay
	) {
		int fromBaseSlot = workspace.slot(round, nextFp.fromStation(), nextFp.fromLine(), 0);
		if (!workspace.hasReachedAtBase(fromBaseSlot)) {
			return true;
		}
		for (int nextCandidate : nextFp.candidateTransitions()) {
			if ((realtimeOverlay != null && realtimeOverlay.isTransitionBlocked(nextCandidate))
				|| !timetable.isTransitionEligible(
				nextCandidate, accessProfileBit, ignoreAccessBlocks,
				input.requiresVerifiedJourneyDistance(), true)) {
				continue;
			}
			int walkSeconds = journeyTransferSeconds(input,
				timetable.transitionDurationSeconds(nextCandidate),
				timetable.transitionDistanceMeters(nextCandidate));
			byte candidateWarnings = timetable.transitionWarningCodes(
				nextCandidate, accessProfileBit, ignoreAccessBlocks);
			for (int warningState = 0; warningState < WARNING_STATE_COUNT; warningState += 1) {
				int slot = fromBaseSlot + warningState;
				int ready = workspace.arrivalSeconds[slot];
				if (ready == UNREACHED) {
					continue;
				}
				int dep = ready + walkSeconds + slackSeconds;
				byte warningBits = (byte) (workspace.warningBits[slot] | candidateWarnings);
				int candidateWarningState = Byte.toUnsignedInt(warningBits);
				if (!workspace.isDominatedByTarget(station, dep, candidateWarningState)) {
					return false;
				}
			}
		}
		return true;
	}

	static ReadyBoarding updateBestReadyBoarding(
		ReadyBoarding currentBest,
		int readySlot,
		int accessTransition,
		int earliestDepartureSeconds,
		byte warningBits,
		boolean hasDeadline
	) {
		if (currentBest == null || compareReadyBoardingKeys(
			earliestDepartureSeconds, warningBits, readySlot,
			currentBest.earliestDepartureSeconds(), currentBest.warningBits(), currentBest.readySlot(),
			hasDeadline
		) < 0) {
			return new ReadyBoarding(readySlot, accessTransition, earliestDepartureSeconds, warningBits);
		}
		return currentBest;
	}

	static ReadyBoarding bestReadyBoarding(
		CompiledTimetable timetable,
		ScanWorkspace workspace,
		int station,
		int boardingLine,
		int round,
		int slackSeconds,
		int accessProfileBit,
		ScanInput input,
		boolean ignoreAccessBlocks,
		int boardingDeadlineSeconds
	) {
		collectReadyBoardings(
			timetable, workspace, station, boardingLine, round, slackSeconds,
			accessProfileBit, input, ignoreAccessBlocks, boardingDeadlineSeconds);
		ReadyBoarding best = null;
		for (int rem = workspace.readyActiveMask; rem != 0; rem &= rem - 1) {
			int w = Integer.numberOfTrailingZeros(rem);
			best = updateBestReadyBoarding(
				best,
				workspace.readySlots[w],
				workspace.readyAccessTransitions[w],
				workspace.readyEarliestDepartureSeconds[w],
				workspace.readyWarningBits[w],
				boardingDeadlineSeconds != UNREACHED);
		}
		return best;
	}

	private static ScheduledTrip earliestBoardableTrip(
		List<ScheduledTrip> trips,
		int stopPosition,
		int earliestDepartureSeconds
	) {
		int low = 0;
		int high = trips.size();
		while (low < high) {
			int middle = (low + high) >>> 1;
			if (trips.get(middle).departureSeconds(stopPosition) < earliestDepartureSeconds) {
				low = middle + 1;
			} else {
				high = middle;
			}
		}
		while (low < trips.size()) {
			ScheduledTrip trip = trips.get(low++);
			if (trip.allowsPickup(stopPosition)) {
				return trip;
			}
		}
		return null;
	}
}
