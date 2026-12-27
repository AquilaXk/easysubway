/*
 * Copyright (c) 2026 EasySubway. All rights reserved.
 *
 * Forward RAPTOR round scanner over flat contiguous timetable arrays with
 * touched-slot frontier tracking and bitmask-filtered state pruning.
 */
package com.easysubway.route.application.service;

import com.easysubway.journey.application.JourneyAlternatives;
import com.easysubway.journey.application.JourneyRaptorPort.ScanMetrics;
import com.easysubway.journey.application.JourneyRaptorQuery;
import com.easysubway.journey.application.JourneyRequestMeasurement;
import com.easysubway.route.application.port.out.RouteCongestionPort;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyPlan;
import com.easysubway.route.application.service.RaptorTimetableModels.Label;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.OutOfStationFootpath;
import com.easysubway.route.application.service.RaptorActiveServiceDay.PatternTripTable;
import com.easysubway.route.application.service.RaptorTimetableModels.ReadyBoarding;
import com.easysubway.route.application.service.RaptorTimetableModels.ScanInput;
import com.easysubway.route.application.service.RaptorTimetableModels.ScanResult;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.ScanWorkspacePool;
import com.easysubway.route.application.service.RaptorTimetableModels.ScheduledTrip;
import com.easysubway.route.application.service.RaptorTimetableModels.ServiceDay;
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
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.journeyTransferSeconds;
import static com.easysubway.route.application.service.RouteTimetableRaptorPlanner.throwIfCancelled;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Objects;

final class RaptorForwardRoundScanner {

	record RoundOverrides(int slackSeconds, int accessProfileBit) {}

	static final class RoundScanContext {
		final RaptorCompiledTimetable timetable;
		final RaptorScanWorkspace workspace;
		final int round;
		final int slackSeconds;
		final int accessProfileBit;
		final ScanInput input;
		final boolean ignoreAccessBlocks;
		final RaptorRealtimeOverlay realtimeOverlay;
		final boolean[] excludedLineFlags;
		final RouteCongestionPort congestionPort;

		RoundScanContext(
			RaptorCompiledTimetable timetable,
			RaptorScanWorkspace workspace,
			int round,
			ScanInput input,
			boolean ignoreAccessBlocks,
			RaptorRealtimeOverlay realtimeOverlay
		) {
			this(
				timetable,
				workspace,
				round,
				input,
				ignoreAccessBlocks,
				realtimeOverlay,
				new RoundOverrides(input.boardingSlackSeconds(), input.accessProfileBit()),
				null,
				null
			);
		}

		RoundScanContext(
			RaptorCompiledTimetable timetable,
			RaptorScanWorkspace workspace,
			int round,
			ScanInput input,
			boolean ignoreAccessBlocks,
			RaptorRealtimeOverlay realtimeOverlay,
			RoundOverrides overrides
		) {
			this(timetable, workspace, round, input, ignoreAccessBlocks, realtimeOverlay, overrides, null, null);
		}

		RoundScanContext(
			RaptorCompiledTimetable timetable,
			RaptorScanWorkspace workspace,
			int round,
			ScanInput input,
			boolean ignoreAccessBlocks,
			RaptorRealtimeOverlay realtimeOverlay,
			RoundOverrides overrides,
			boolean[] excludedLineFlags,
			RouteCongestionPort congestionPort
		) {
			this.timetable = timetable;
			this.workspace = workspace;
			this.round = round;
			this.slackSeconds = overrides.slackSeconds();
			this.accessProfileBit = overrides.accessProfileBit();
			this.input = input;
			this.ignoreAccessBlocks = ignoreAccessBlocks;
			this.realtimeOverlay = realtimeOverlay;
			this.excludedLineFlags = excludedLineFlags;
			this.congestionPort = congestionPort;
		}
	}

	private RaptorForwardRoundScanner() {}

	static JourneyPlan sameTripPassThroughItineraries(
		ScanWorkspacePool workspacePool,
		JourneyRaptorQuery query,
		RaptorCompiledTimetable timetable,
		LocalDate serviceDate,
		String sameTripId,
		String sameLineId,
		Instant leg1Arrival,
		RaptorRealtimeOverlay realtimeOverlay,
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
		RaptorActiveServiceDay activeServiceDay = timetable.activeServiceDay(serviceDate);
		RaptorScanWorkspace workspace = workspacePool.acquire();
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
			workspace.setTargetStation(destination, targetLowerBounds(timetable, destination, realtimeOverlay));
			for (int pattern : timetable.patternsByStop(origin)) {
				int[] stops = timetable.patternStops(pattern);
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
					scanMarkedRounds(input, timetable, activeServiceDay, workspace, false, realtimeOverlay, 1);
				}
			}
			ScanResult scanResult = destinationScanResult(input, timetable, workspace, destination, realtimeOverlay);
			return RaptorItineraryProjector.buildJourneyPlan(
				input, timetable, realtimeOverlay, scanResult, requestMeasurement, requestId, routeBundleSha256, generation);
		} finally {
			workspacePool.release(workspace);
		}
	}

	static ScanResult scanDestinationLabels(
		ScanWorkspacePool workspacePool,
		ScanInput input,
		RaptorCompiledTimetable timetable,
		boolean ignoreAccessBlocks,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		return scanDestinationLabels(workspacePool, input, timetable, ignoreAccessBlocks, realtimeOverlay, null, null);
	}

	static ScanResult scanDestinationLabels(
		ScanWorkspacePool workspacePool,
		ScanInput input,
		RaptorCompiledTimetable timetable,
		boolean ignoreAccessBlocks,
		RaptorRealtimeOverlay realtimeOverlay,
		FareCatalog fareCatalog,
		RouteCongestionPort congestionPort
	) {
		RaptorActiveServiceDay activeServiceDay = timetable.activeServiceDay(input.serviceDay().date());
		RaptorScanWorkspace workspace = workspacePool.acquire();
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
			if (input.usesGeneralizedCost()) {
				workspace.enableGeneralizedCost(input.readyAtSeconds());
			}
			int[] lowerBounds = targetLowerBounds(timetable, destination, realtimeOverlay);
			workspace.setTargetStation(destination, lowerBounds);
			workspace.improveOrigin(origin, input.readyAtSeconds());

			scanMarkedRounds(input, timetable, activeServiceDay, workspace, ignoreAccessBlocks, realtimeOverlay, 0,
				congestionPort);
			return destinationScanResult(
				input, timetable, workspace, destination, realtimeOverlay, fareCatalog, congestionPort);
		} finally {
			workspacePool.release(workspace);
		}
	}

	private static int[] targetLowerBounds(
		RaptorCompiledTimetable timetable,
		int destination,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		if (realtimeOverlay.hasNegativeDurationDelta()) {
			return RaptorLowerBoundCalculator.computeProfileLowerBounds(
				timetable, destination, List.of(realtimeOverlay));
		}
		return timetable.destinationLowerBounds(destination);
	}

	private static void scanMarkedRounds(
		ScanInput input,
		RaptorCompiledTimetable timetable,
		RaptorActiveServiceDay activeServiceDay,
		RaptorScanWorkspace workspace,
		boolean ignoreAccessBlocks,
		RaptorRealtimeOverlay realtimeOverlay,
		int startRound
	) {
		scanMarkedRounds(input, timetable, activeServiceDay, workspace, ignoreAccessBlocks, realtimeOverlay, startRound, null);
	}

	private static void scanMarkedRounds(
		ScanInput input,
		RaptorCompiledTimetable timetable,
		RaptorActiveServiceDay activeServiceDay,
		RaptorScanWorkspace workspace,
		boolean ignoreAccessBlocks,
		RaptorRealtimeOverlay realtimeOverlay,
		int startRound,
		RouteCongestionPort congestionPort
	) {
		boolean[] excludedLineFlags = excludedLineFlags(input, timetable);
		RoundOverrides defaultOverrides = new RoundOverrides(input.boardingSlackSeconds(), input.accessProfileBit());
		for (int round = startRound; round <= input.maxTransfers() && workspace.markedStopCount > 0; round += 1) {
			throwIfCancelled(input);
			RoundScanContext context = new RoundScanContext(
				timetable, workspace, round, input, ignoreAccessBlocks, realtimeOverlay, defaultOverrides,
				excludedLineFlags, congestionPort);
			collectMarkedPatterns(timetable, workspace);
			for (int wordIndex = 0; wordIndex < workspace.patternWordCount; wordIndex += 1) {
				long word = workspace.markedPatternWords[wordIndex];
				if (word == 0L) {
					continue;
				}
				workspace.markedPatternWords[wordIndex] = 0L;
				int basePattern = wordIndex << 6;
				while (word != 0L) {
					int pattern = basePattern + Long.numberOfTrailingZeros(word);
					word &= word - 1L;
					int firstMarkedPos = workspace.firstMarkedPosition[pattern];
					workspace.firstMarkedPosition[pattern] = -1;
					scanPattern(context, activeServiceDay, pattern, firstMarkedPos);
				}
			}
			relaxFootpaths(timetable, workspace, round + 1);
			workspace.finishRound();
		}
	}

	private static boolean[] excludedLineFlags(ScanInput input, RaptorCompiledTimetable timetable) {
		if (!input.hasLineExclusions()) {
			return null;
		}
		boolean[] flags = new boolean[timetable.lineCount()];
		boolean anyMatched = false;
		for (String lineId : input.excludeLines()) {
			int idx = timetable.lineIndex(lineId);
			if (idx >= 0) {
				flags[idx] = true;
				anyMatched = true;
			}
		}
		return anyMatched ? flags : null;
	}

	static void relaxFootpaths(
		RaptorCompiledTimetable timetable,
		RaptorScanWorkspace workspace,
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
		RaptorCompiledTimetable timetable,
		RaptorScanWorkspace workspace,
		int destination,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		return destinationScanResult(input, timetable, workspace, destination, realtimeOverlay, null, null);
	}

	private static ScanResult destinationScanResult(
		ScanInput input,
		RaptorCompiledTimetable timetable,
		RaptorScanWorkspace workspace,
		int destination,
		RaptorRealtimeOverlay realtimeOverlay,
		FareCatalog fareCatalog,
		RouteCongestionPort congestionPort
	) {
		JourneyAlternatives.Selection<Label> selected = composeAlternatives(
			destinationLabels(
				input.destinationStationId(), timetable, workspace, destination, input.readyAtSeconds(),
				input, realtimeOverlay, fareCatalog, congestionPort),
			input);
		return new ScanResult(input.serviceDay(), selected, scanMetrics(workspace));
	}

	private static ScanMetrics scanMetrics(RaptorScanWorkspace workspace) {
		return new ScanMetrics(workspace.expandedRoutes, workspace.expandedTrips, workspace.expandedTransfers);
	}

	private static void collectMarkedPatterns(RaptorCompiledTimetable timetable, RaptorScanWorkspace workspace) {
		for (int index = 0; index < workspace.markedStopCount; index += 1) {
			int station = workspace.markedStops[index];
			for (int packed : timetable.packedFirstPatternPosByStop(station)) {
				int pattern = packed >>> 16;
				int position = packed & 0xFFFF;
				if (workspace.firstMarkedPosition[pattern] < 0) {
					workspace.markedPatternWords[pattern >>> 6] |= (1L << pattern);
					workspace.firstMarkedPosition[pattern] = position;
				} else if (position < workspace.firstMarkedPosition[pattern]) {
					workspace.firstMarkedPosition[pattern] = position;
				}
			}
		}
	}

	@SuppressWarnings("java:S3776")
	private static void scanPattern(
		RoundScanContext context,
		RaptorActiveServiceDay activeServiceDay,
		int pattern,
		int firstMarkedPosition
	) {
		RaptorCompiledTimetable timetable = context.timetable;
		RaptorScanWorkspace workspace = context.workspace;
		int round = context.round;
		ScanInput input = context.input;
		RaptorRealtimeOverlay realtimeOverlay = context.realtimeOverlay;
		boolean skipUnobservedItxAtOrigin = round == 0 && input.realtimeRequired() && realtimeOverlay.available();
		if (skipUnobservedItxAtOrigin && timetable.patternAllItx(pattern) && !realtimeOverlay.affectsPattern(pattern)) {
			return;
		}
		if (input.excludeExpress() && timetable.patternAllExpress(pattern)) {
			return;
		}
		if (context.excludedLineFlags != null && timetable.isSingleLinePattern(pattern)) {
			int singleLine = timetable.patternLine(pattern, 0);
			if (singleLine >= 0 && context.excludedLineFlags[singleLine]) {
				return;
			}
		}
		workspace.expandedRoutes += 1;
		if (realtimeOverlay.affectsPattern(pattern)
			|| (skipUnobservedItxAtOrigin && timetable.patternHasItx(pattern))
			|| (input.excludeExpress() && timetable.patternHasExpress(pattern))
			|| context.excludedLineFlags != null
			|| input.usesGeneralizedCost()) {
			List<ScheduledTrip> trips = activeServiceDay.tripsByPattern(pattern);
			if (trips.isEmpty()) {
				return;
			}
			scanPatternWithRealtime(context, pattern, firstMarkedPosition, trips);
			return;
		}
		int[] stops = timetable.patternStops(pattern);
		PatternTripTable table = activeServiceDay.patternTripTable(pattern, stops.length);
		if (table.isEmpty()) {
			return;
		}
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
					int tripSlot = workspace.bagTripSlots[w];
					if (position > workspace.bagBoardPositions[w] && table.allowsDropOff(position, tripSlot)) {
						workspace.relaxAtStationSlot(
							station,
							stationSlot,
							round + 1,
							table.arrivalSeconds(position, tripSlot),
							table.tripIndex(tripSlot),
							workspace.bagBoardPositions[w],
							position,
							workspace.bagAccessTransitions[w],
							workspace.bagReadySlots[w],
							workspace.bagWarningBits[w]
						);
					}
				}
			}
			collectReadyBoardings(context, station, boardingLine, UNREACHED);

			for (int rem = workspace.readyActiveMask; rem != 0; rem &= rem - 1) {
				int w = Integer.numberOfTrailingZeros(rem);
				int earliestDepartureSeconds = workspace.readyEarliestDepartureSeconds[w];
				boolean hasIncumbent = (workspace.bagActiveMask & (1 << w)) != 0;
				int incumbentSlot = -1;
				int highBound = -1;
				if (hasIncumbent) {
					incumbentSlot = workspace.bagTripSlots[w];
					int incumbentDep = table.departureSeconds(position, incumbentSlot);
					if (incumbentDep < earliestDepartureSeconds) {
						continue;
					}
					int readySlot = workspace.readySlots[w];
					int accessTransition = workspace.readyAccessTransitions[w];
					byte warningBits = workspace.readyWarningBits[w];
					if (table.allowsPickup(position, incumbentSlot)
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
					highBound = incumbentSlot;
				}
				int candidateSlot = hasIncumbent
					? table.earliestBoardableTripSlot(position, earliestDepartureSeconds, highBound)
					: table.earliestBoardableTripSlot(position, earliestDepartureSeconds);
				if (candidateSlot < 0 || candidateSlot == incumbentSlot) {
					continue;
				}

				updateBagWithTableCandidateMasked(workspace, table, w, candidateSlot, position);
			}
			enforceBagTableCapacityMasked(workspace, table, position, PARETO_LIMIT);
		}
	}

	@SuppressWarnings("java:S3776")
	private static void scanPatternWithRealtime(
		RoundScanContext context,
		int pattern,
		int firstMarkedPosition,
		List<ScheduledTrip> trips
	) {
		RaptorCompiledTimetable timetable = context.timetable;
		RaptorScanWorkspace workspace = context.workspace;
		int round = context.round;
		ScanInput input = context.input;
		RaptorRealtimeOverlay realtimeOverlay = context.realtimeOverlay;
		int[] stops = timetable.patternStops(pattern);
		boolean skipUnobservedItxAtOrigin = round == 0 && input.realtimeRequired() && realtimeOverlay.available();
		boolean[] excludedLineFlags = context.excludedLineFlags;
		boolean useGeneralizedCost = input.usesGeneralizedCost();
		for (ScheduledTrip trip : trips) {
			throwIfCancelled(input);
			if (realtimeOverlay.cancelled(trip)) {
				continue;
			}
			if (input.excludeExpress() && "EXPRESS".equals(trip.trip().servicePattern())) {
				continue;
			}
			if (skipUnobservedItxAtOrigin
				&& "ITX_CHEONGCHUN".equals(trip.trip().serviceClass())
				&& realtimeOverlay.evidence(trip) == null) {
				continue;
			}
			workspace.clearRealtimeBag();
			for (int position = firstMarkedPosition; position < stops.length; position += 1) {
				throwIfCancelled(input);
				int station = stops[position];
				int boardingLine = timetable.patternLine(pattern, position);
				if (boardingLine < 0 || (excludedLineFlags != null && excludedLineFlags[boardingLine])) {
					continue;
				}
				if (workspace.rtActiveMask != 0 && trip.allowsDropOff(position)) {
					int stationSlot = timetable.slotOfStopInPattern(pattern, position);
					int alightArrivalSeconds = realtimeOverlay.arrivalSeconds(trip, position);
					for (int rem = workspace.rtActiveMask; rem != 0; rem &= rem - 1) {
						int w = Integer.numberOfTrailingZeros(rem);
						int boardPos = workspace.rtBoardingPositions[w];
						if (position > boardPos) {
							if (useGeneralizedCost) {
								int boardDep = realtimeOverlay.departureSeconds(trip, boardPos);
								int readySlot = workspace.rtReadySlots[w];
								int parentCostC1 = workspace.slotCostC1(readySlot);
								int parentArr = workspace.arrivalSeconds[readySlot];
								int penalty = RaptorGeneralizedCost.incrementalPenaltySeconds(
									input, trip, boardDep, alightArrivalSeconds, context.congestionPort);
								int transferCost = round > 0 ? RaptorGeneralizedCost.TRANSFER_COST_SECONDS : 0;
								long costLong = (long) parentCostC1 + Math.max(0, alightArrivalSeconds - parentArr)
									+ transferCost + penalty;
								int candidateCostC1 = (int) Math.min(Integer.MAX_VALUE / 2, costLong);
								workspace.relaxAtStationSlotWithCost(
									station, stationSlot, round + 1,
									alightArrivalSeconds, candidateCostC1, trip.index(),
									boardPos, position, workspace.rtAccessTransitions[w],
									readySlot, workspace.rtWarningBits[w]);
							} else {
								workspace.relaxAtStationSlot(
									station, stationSlot, round + 1,
									alightArrivalSeconds, trip.index(),
									boardPos, position, workspace.rtAccessTransitions[w],
									workspace.rtReadySlots[w], workspace.rtWarningBits[w]);
							}
						}
					}
				}
				if (!trip.allowsPickup(position)) {
					continue;
				}
				int departureSeconds = realtimeOverlay.departureSeconds(trip, position);
				collectReadyBoardings(context, station, boardingLine, departureSeconds);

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
		RaptorScanWorkspace workspace,
		int warningState,
		int position,
		int earliestDepartureSeconds,
		int accessTransition,
		int readySlot,
		byte warningBits
	) {
		updateRealtimeBagWithCandidateMasked(
			workspace, warningState, position, earliestDepartureSeconds, accessTransition, readySlot, warningBits);
	}

	private static void updateRealtimeBagWithCandidateMasked(
		RaptorScanWorkspace workspace,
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
		workspace.rtActiveMask &= ~PROPER_SUPERMASK_MASK[warningState];
		int bit = 1 << warningState;
		if ((workspace.rtActiveMask & bit) == 0 || compareReadyBoardingKeys(
			earliestDepartureSeconds, warningBits, readySlot,
			workspace.rtEarliestDepartureSeconds[warningState],
			workspace.rtWarningBits[warningState],
			workspace.rtReadySlots[warningState], true) < 0) {
			workspace.rtActiveMask |= bit;
			workspace.rtBoardingPositions[warningState] = position;
			workspace.rtEarliestDepartureSeconds[warningState] = earliestDepartureSeconds;
			workspace.rtAccessTransitions[warningState] = accessTransition;
			workspace.rtReadySlots[warningState] = readySlot;
			workspace.rtWarningBits[warningState] = warningBits;
			workspace.expandedTrips += 1;
		}
	}

	static void updateBagWithTableCandidateMasked(
		RaptorScanWorkspace workspace,
		PatternTripTable table,
		int warningState,
		int candidateSlot,
		int position
	) {
		int candidateDep = table.departureSeconds(position, candidateSlot);
		int candidateArr = table.arrivalSeconds(position, candidateSlot);

		for (int rem = workspace.bagActiveMask & PROPER_SUBMASK_MASK[warningState]; rem != 0; rem &= rem - 1) {
			int sub = Integer.numberOfTrailingZeros(rem);
			int subSlot = workspace.bagTripSlots[sub];
			int subDep = table.departureSeconds(position, subSlot);
			int subArr = table.arrivalSeconds(position, subSlot);
			if (subArr < candidateArr || (subArr == candidateArr && subDep <= candidateDep)) {
				return;
			}
		}

		for (int rem = workspace.bagActiveMask & PROPER_SUPERMASK_MASK[warningState]; rem != 0; rem &= rem - 1) {
			int sup = Integer.numberOfTrailingZeros(rem);
			int supSlot = workspace.bagTripSlots[sup];
			int supDep = table.departureSeconds(position, supSlot);
			int supArr = table.arrivalSeconds(position, supSlot);
			if (candidateArr < supArr || (candidateArr == supArr && candidateDep <= supDep)) {
				workspace.bagTripSlots[sup] = -1;
				workspace.bagActiveMask &= ~(1 << sup);
			}
		}

		int bit = 1 << warningState;
		boolean hasIncumbent = (workspace.bagActiveMask & bit) != 0;
		int incumbentSlot = workspace.bagTripSlots[warningState];
		if (!hasIncumbent
			|| candidateDep < table.departureSeconds(position, incumbentSlot)
			|| (candidateSlot != incumbentSlot
				&& candidateDep == table.departureSeconds(position, incumbentSlot)
				&& candidateArr <= table.arrivalSeconds(position, incumbentSlot))) {
			workspace.bagTripSlots[warningState] = candidateSlot;
			workspace.bagActiveMask |= bit;
			workspace.bagBoardPositions[warningState] = position;
			workspace.bagEarliestDepartureSeconds[warningState] = workspace.readyEarliestDepartureSeconds[warningState];
			workspace.bagAccessTransitions[warningState] = workspace.readyAccessTransitions[warningState];
			workspace.bagReadySlots[warningState] = workspace.readySlots[warningState];
			workspace.bagWarningBits[warningState] = workspace.readyWarningBits[warningState];
			workspace.expandedTrips += 1;
		}
	}

	static void enforceBagTableCapacityMasked(
		RaptorScanWorkspace workspace,
		PatternTripTable table,
		int position,
		int capacity
	) {
		int count = Integer.bitCount(workspace.bagActiveMask);
		while (count > capacity) {
			int worstW = -1;
			int worstDep = -1;
			int worstWarningCount = -1;
			for (int rem = workspace.bagActiveMask; rem != 0; rem &= rem - 1) {
				int w = Integer.numberOfTrailingZeros(rem);
				int dep = table.departureSeconds(position, workspace.bagTripSlots[w]);
				int wc = warningCount(workspace.bagWarningBits[w]);
				if (worstW < 0
					|| dep > worstDep
					|| (dep == worstDep && (wc > worstWarningCount || (wc == worstWarningCount && w > worstW)))) {
					worstW = w;
					worstDep = dep;
					worstWarningCount = wc;
				}
			}
			workspace.bagTripSlots[worstW] = -1;
			workspace.bagActiveMask &= ~(1 << worstW);
			count -= 1;
		}
	}

	static void enforceRealtimeBagCapacity(RaptorScanWorkspace workspace, int capacity) {
		enforceRealtimeBagCapacityMasked(workspace, capacity);
	}

	private static void enforceRealtimeBagCapacityMasked(RaptorScanWorkspace workspace, int capacity) {
		workspace.rtActiveMask = evictWorstActiveSlots(
			workspace.rtActiveMask, workspace.rtEarliestDepartureSeconds,
			workspace.rtWarningBits, capacity);
	}

	static void enforceReadyCapacity(RaptorScanWorkspace workspace, int capacity) {
		enforceReadyCapacityMasked(workspace, capacity);
	}

	private static void enforceReadyCapacityMasked(RaptorScanWorkspace workspace, int capacity) {
		workspace.readyActiveMask = evictWorstActiveSlots(
			workspace.readyActiveMask, workspace.readyEarliestDepartureSeconds,
			workspace.readyWarningBits, capacity);
	}

	private static int evictWorstActiveSlots(
		int activeMask,
		int[] earliestDepartureSeconds,
		byte[] warningBits,
		int capacity
	) {
		int mask = activeMask;
		int count = Integer.bitCount(mask);
		while (count > capacity) {
			int worstW = -1;
			int worstDep = -1;
			int worstWarningCount = -1;
			for (int rem = mask; rem != 0; rem &= rem - 1) {
				int w = Integer.numberOfTrailingZeros(rem);
				int dep = earliestDepartureSeconds[w];
				int wc = warningCount(warningBits[w]);
				if (worstW < 0
					|| dep > worstDep
					|| (dep == worstDep && (wc > worstWarningCount || (wc == worstWarningCount && w > worstW)))) {
					worstW = w;
					worstDep = dep;
					worstWarningCount = wc;
				}
			}
			mask &= ~(1 << worstW);
			count -= 1;
		}
		return mask;
	}

	@SuppressWarnings("java:S3776")
	static void collectReadyBoardings(
		RoundScanContext context,
		int station,
		int boardingLine,
		int boardingDeadlineSeconds
	) {
		RaptorCompiledTimetable timetable = context.timetable;
		RaptorScanWorkspace workspace = context.workspace;
		int round = context.round;
		ScanInput input = context.input;
		RaptorRealtimeOverlay realtimeOverlay = context.realtimeOverlay;
		workspace.clearReady();
		int lineCount = round == 0 ? 1 : timetable.stationLineCount(station);
		int lineOffset = round == 0 ? 0 : timetable.stationLineOffset(station);
		for (int i = 0; i < lineCount; i += 1) {
			int incomingLine = round == 0 ? workspace.noIncomingLine() : timetable.stationLine(lineOffset + i);
			int localIndex = round == 0 ? timetable.stationLineCount(station) : i;
			int readyBaseSlot = workspace.baseSlotForLocalIncomingLine(
				timetable, round, station, localIndex, incomingLine);
			if (!workspace.hasReachedAtBase(readyBaseSlot)) {
				continue;
			}
			// #454: 0회차는 출발역 승강장에서 바로 탄다. 진입 간선을 찾지 않는다.
			int canonicalTransition = round == 0
				? PLATFORM_BOUNDARY
				: timetable.transferTransition(station, incomingLine, boardingLine, context.accessProfileBit,
					context.ignoreAccessBlocks, input.requiresVerifiedJourneyDistance(), realtimeOverlay);
			if (canonicalTransition < 0) {
				continue;
			}
			if (round > 0) {
				workspace.expandedTransfers += 1;
			}
			evaluateTransitionIntoReadyAtBase(
				context, station, readyBaseSlot, canonicalTransition, boardingDeadlineSeconds);

			// #469: 엄격 무단차가 아니면 경고 상태(계단 없음 확정 여부)마다 환승 시간이 가장 짧은 동선도 본다.
			if (round > 0 && input.preservesStairAlternatives()) {
				evaluateWarningStateAlternatives(
					context, station, incomingLine, boardingLine, readyBaseSlot, canonicalTransition, boardingDeadlineSeconds);
			}
		}
		if (round > 0) {
			evaluateFootpathsIntoReady(context, station, boardingLine, boardingDeadlineSeconds);
		}
		enforceReadyCapacityMasked(workspace, PARETO_LIMIT);
	}

	private static void evaluateWarningStateAlternatives(
		RoundScanContext context,
		int station,
		int incomingLine,
		int boardingLine,
		int readyBaseSlot,
		int canonicalTransition,
		int boardingDeadlineSeconds
	) {
		RaptorCompiledTimetable timetable = context.timetable;
		RaptorScanWorkspace workspace = context.workspace;
		ScanInput input = context.input;
		RaptorRealtimeOverlay realtimeOverlay = context.realtimeOverlay;
		int[] candidates = timetable.transferTransitions(station, incomingLine, boardingLine);
		if (candidates.length < 2) {
			return;
		}
		// 질의마다 할당하지 않도록 작업 공간의 칸을 다시 쓴다.
		int[] bestByWarningState = workspace.alternativeTransitions;
		int[] bestSeconds = workspace.alternativeSeconds;
		int activeMask = 0;
		for (int candidate : candidates) {
			if ((realtimeOverlay != null && realtimeOverlay.isTransitionBlocked(candidate))
				|| !timetable.isTransitionEligible(candidate, context.accessProfileBit, context.ignoreAccessBlocks,
					input.requiresVerifiedJourneyDistance(), true)) {
				continue;
			}
			int state = Byte.toUnsignedInt(
				timetable.transitionWarningCodes(candidate, context.accessProfileBit, context.ignoreAccessBlocks));
			int seconds = journeyTransferSeconds(input, timetable.transitionDurationSeconds(candidate),
				timetable.transitionDistanceMeters(candidate));
			int bit = 1 << state;
			if ((activeMask & bit) == 0 || seconds < bestSeconds[state]) {
				activeMask |= bit;
				bestByWarningState[state] = candidate;
				bestSeconds[state] = seconds;
			}
		}
		for (int rem = activeMask; rem != 0; rem &= rem - 1) {
			int state = Integer.numberOfTrailingZeros(rem);
			int alternative = bestByWarningState[state];
			if (alternative != canonicalTransition) {
				evaluateTransitionIntoReadyAtBase(
					context, station, readyBaseSlot, alternative, boardingDeadlineSeconds);
			}
		}
	}

	private static void evaluateTransitionIntoReadyAtBase(
		RoundScanContext context,
		int station,
		int readyBaseSlot,
		int accessTransition,
		int boardingDeadlineSeconds
	) {
		RaptorCompiledTimetable timetable = context.timetable;
		RaptorScanWorkspace workspace = context.workspace;
		int accessSeconds = context.round == 0 ? 0
			: journeyTransferSeconds(context.input, timetable.transitionDurationSeconds(accessTransition),
				timetable.transitionDistanceMeters(accessTransition));
		byte transitionWarnings = timetable.transitionWarningCodes(
			accessTransition, context.accessProfileBit, context.ignoreAccessBlocks);
		for (int rem = workspace.reachedMaskAtBase(readyBaseSlot); rem != 0; rem &= rem - 1) {
			int warningState = Integer.numberOfTrailingZeros(rem);
			int readySlot = readyBaseSlot + warningState;
			int readySeconds = workspace.arrivalSeconds[readySlot];
			int earliestDepartureSeconds = readySeconds + accessSeconds + context.slackSeconds;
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
		RaptorScanWorkspace workspace,
		int candidateWarningState,
		int readySlot,
		int accessTransition,
		int earliestDepartureSeconds,
		byte warningBits,
		boolean hasDeadline
	) {
		updateReadyBoardingMasked(
			workspace, candidateWarningState, readySlot, accessTransition,
			earliestDepartureSeconds, warningBits, hasDeadline);
	}

	private static void updateReadyBoardingMasked(
		RaptorScanWorkspace workspace,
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
				workspace.readyActiveMask &= ~(1 << w);
			}
		}
		int bit = 1 << candidateWarningState;
		if ((workspace.readyActiveMask & bit) != 0) {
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
			workspace.readyActiveMask |= bit;
			workspace.readyEarliestDepartureSeconds[candidateWarningState] = earliestDepartureSeconds;
			workspace.readyAccessTransitions[candidateWarningState] = accessTransition;
			workspace.readySlots[candidateWarningState] = readySlot;
			workspace.readyWarningBits[candidateWarningState] = warningBits;
		}
	}

	private static void evaluateFootpathsIntoReady(
		RoundScanContext context,
		int station,
		int boardingLine,
		int boardingDeadlineSeconds
	) {
		OutOfStationFootpath[] footpaths = context.timetable.footpathsToStationLine(station, boardingLine);
		if (footpaths == null) {
			return;
		}
		for (OutOfStationFootpath footpath : footpaths) {
			evaluateFootpathTransitions(context, footpath, station, boardingDeadlineSeconds);
		}
	}

	private static void evaluateFootpathTransitions(
		RoundScanContext context,
		OutOfStationFootpath footpath,
		int station,
		int boardingDeadlineSeconds
	) {
		RaptorCompiledTimetable timetable = context.timetable;
		RaptorScanWorkspace workspace = context.workspace;
		ScanInput input = context.input;
		RaptorRealtimeOverlay realtimeOverlay = context.realtimeOverlay;
		int readyBaseSlot = workspace.slot(context.round, footpath.fromStation(), footpath.fromLine(), 0);
		if (!workspace.hasReachedAtBase(readyBaseSlot)) {
			return;
		}
		for (int accessTransition : footpath.candidateTransitionsDirect()) {
			if ((realtimeOverlay != null && realtimeOverlay.isTransitionBlocked(accessTransition))
				|| !timetable.isTransitionEligible(
				accessTransition, context.accessProfileBit, context.ignoreAccessBlocks,
				input.requiresVerifiedJourneyDistance(), true)) {
				continue;
			}
			int walkSeconds = journeyTransferSeconds(input,
				timetable.transitionDurationSeconds(accessTransition),
				timetable.transitionDistanceMeters(accessTransition));
			byte transitionWarnings = timetable.transitionWarningCodes(
				accessTransition, context.accessProfileBit, context.ignoreAccessBlocks);
			for (int rem = workspace.reachedMaskAtBase(readyBaseSlot); rem != 0; rem &= rem - 1) {
				int warningState = Integer.numberOfTrailingZeros(rem);
				int readySlot = readyBaseSlot + warningState;
				int readySeconds = workspace.arrivalSeconds[readySlot];
				int earliestDepartureSeconds = readySeconds + walkSeconds + context.slackSeconds;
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
		RoundScanContext context,
		int station,
		int boardingLine,
		int boardingDeadlineSeconds
	) {
		RaptorScanWorkspace workspace = context.workspace;
		collectReadyBoardings(context, station, boardingLine, boardingDeadlineSeconds);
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
}
