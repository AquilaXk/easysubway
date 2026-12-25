package com.easysubway.route.application.service;

import com.easysubway.journey.application.JourneyProfileRaptorPort;
import com.easysubway.journey.application.ServiceDayResolver;
import com.easysubway.route.application.service.ReverseRaptorTripIndex.DatedScheduledTrip;
import com.easysubway.route.application.service.ReverseRaptorTripIndex.ReverseLimitTracker;
import com.easysubway.route.application.service.ReverseTimetableRaptorPlanner.Query;
import com.easysubway.route.application.service.ReverseTimetableRaptorPlanner.TransferEvaluation;
import com.easysubway.route.application.service.ReverseTimetableRaptorPlanner.TransferMatch;
import com.easysubway.route.domain.ProfileWalkTimeCalculator;
import com.easysubway.route.domain.ProfileWalkTimeCalculator.WalkTimeSource;
import com.easysubway.route.domain.TransferConnectionRisk;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

final class ReverseRaptorItineraryProjector {

	private ReverseRaptorItineraryProjector() {
	}

	sealed interface TraceLeg permits TraceAccess, TraceRide {
	}

	/** #454: 승차 사이의 환승 이동. 출발·도착은 승강장이라 진입·하차 이동은 없다. */
	record TraceAccess(int transition, String fromStationId, String toStationId)
		implements TraceLeg {
	}

	record TraceRide(DatedScheduledTrip trip, int boardIndex, int alightIndex)
		implements TraceLeg {
	}

	record Candidate(
		int readyAtSeconds,
		int arrivalAtDestinationSeconds,
		int transfersUsed,
		long verifiedAccessSeconds,
		long verifiedAccessDistanceMeters,
		long stairBurden,
		JourneyProfileRaptorPort.ConnectionSlack connectionSlack,
		List<TraceLeg> legs
	) {
		Candidate {
			if (verifiedAccessSeconds < 0 || verifiedAccessDistanceMeters < 0 || stairBurden < 0) {
				throw new IllegalArgumentException("candidate access facts must not be negative");
			}
			connectionSlack = Objects.requireNonNull(connectionSlack, "connectionSlack");
			legs = List.copyOf(legs);
		}
	}

	static int selectTransferTransition(
		RaptorCompiledTimetable timetable,
		int[] candidates,
		Query query,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		if (candidates.length == 0) {
			return -1;
		}
		int transfer = timetable.selectTransition(candidates, query.accessProfileBit(), false, true, realtimeOverlay);
		if (transfer < 0 && !query.requiresVerifiedJourneyDistance()) {
			transfer = timetable.selectTransition(candidates, query.accessProfileBit(), false, false, realtimeOverlay);
		}
		return transfer;
	}

	private static TransferMatch findBestFootpath(
		RaptorCompiledTimetable timetable,
		Query query,
		int upstreamStation,
		String upstreamStationId,
		int upstreamLine,
		RouteTimetableRaptorPlanner.OutOfStationFootpath[] footpaths,
		boolean preferStepFree,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		if (footpaths == null) {
			return null;
		}
		TransferMatch bestMatch = null;
		for (RouteTimetableRaptorPlanner.OutOfStationFootpath fp : footpaths) {
			if (fp.fromStation() == upstreamStation && fp.fromLine() == upstreamLine) {
				int fpTransfer = selectTransferTransition(timetable, fp.candidateTransitionsDirect(), query, realtimeOverlay);
				if (verifiedTransition(timetable, fpTransfer)) {
					boolean fpHasStairs = timetable.transitionIncludesStairs(fpTransfer);
					if (bestMatch == null) {
						bestMatch = new TransferMatch(fpTransfer, upstreamStationId);
						if (!preferStepFree || !fpHasStairs) {
							break;
						}
					} else if (!fpHasStairs) {
						bestMatch = new TransferMatch(fpTransfer, upstreamStationId);
						break;
					}
				}
			}
		}
		return bestMatch;
	}

	static TransferEvaluation evaluateTransfer(
		RaptorCompiledTimetable timetable,
		Query query,
		int station,
		String boardStation,
		int downstreamLine,
		int upstreamStation,
		String upstreamStationId,
		int upstreamLine,
		RouteTimetableRaptorPlanner.OutOfStationFootpath[] footpaths,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		if (station < 0 || downstreamLine < 0 || upstreamStation < 0 || upstreamLine < 0) {
			return TransferEvaluation.NONE;
		}
		boolean preferStepFree = RouteTimetableRaptorPlanner.prefersStepFree(query.accessProfileBit());
		boolean allowParetoAlternative =
			(query.accessProfileBit() & RouteTimetableRaptorPlanner.STRICT_PROFILE_MASK) == 0;
		if (upstreamStation == station) {
			int[] inCandidates = timetable.transferTransitions(station, upstreamLine, downstreamLine);
			int inTransfer = selectTransferTransition(timetable, inCandidates, query, realtimeOverlay);
			boolean inVerified = verifiedTransition(timetable, inTransfer);

			TransferMatch bestFootpath = findBestFootpath(
				timetable, query, upstreamStation, upstreamStationId, upstreamLine, footpaths, preferStepFree, realtimeOverlay);

			TransferMatch primary = null;
			if (preferStepFree) {
				if (inVerified && !timetable.transitionIncludesStairs(inTransfer)) {
					primary = new TransferMatch(inTransfer, boardStation);
				} else if (bestFootpath != null && !timetable.transitionIncludesStairs(bestFootpath.transition())) {
					primary = bestFootpath;
				}
			}
			if (primary == null) {
				if (inVerified) {
					primary = new TransferMatch(inTransfer, boardStation);
				} else if (bestFootpath != null) {
					primary = bestFootpath;
				} else {
					return TransferEvaluation.INELIGIBLE;
				}
			}
			TransferMatch alternative = null;
			if (allowParetoAlternative) {
				if (inVerified && primary.transition() != inTransfer
					&& isParetoAlternative(timetable, primary.transition(), inTransfer, query.requiresVerifiedJourneyDistance())) {
					alternative = new TransferMatch(inTransfer, boardStation);
				} else {
					int inAlt = selectSecondaryTransferTransition(timetable, inCandidates, primary.transition(), query, realtimeOverlay);
					if (verifiedTransition(timetable, inAlt)) {
						alternative = new TransferMatch(inAlt, boardStation);
					} else if (bestFootpath != null && bestFootpath.transition() != primary.transition()
						&& isParetoAlternative(timetable, primary.transition(), bestFootpath.transition(), query.requiresVerifiedJourneyDistance())) {
						alternative = bestFootpath;
					} else {
						alternative = findSecondaryFootpath(timetable, query, upstreamStation, upstreamStationId, upstreamLine,
							footpaths, primary.transition(), realtimeOverlay);
					}
				}
			}
			return TransferEvaluation.of(primary, alternative);
		}

		if (footpaths != null) {
			boolean hasOpportunity = false;
			for (RouteTimetableRaptorPlanner.OutOfStationFootpath fp : footpaths) {
				if (fp.fromStation() == upstreamStation && fp.fromLine() == upstreamLine) {
					hasOpportunity = true;
					break;
				}
			}
			if (hasOpportunity) {
				TransferMatch bestMatch = findBestFootpath(
					timetable, query, upstreamStation, upstreamStationId, upstreamLine, footpaths, preferStepFree, realtimeOverlay);
				if (bestMatch != null) {
					TransferMatch alternative = allowParetoAlternative
						? findSecondaryFootpath(timetable, query, upstreamStation, upstreamStationId, upstreamLine,
							footpaths, bestMatch.transition(), realtimeOverlay)
						: null;
					return TransferEvaluation.of(bestMatch, alternative);
				}
				return TransferEvaluation.INELIGIBLE;
			}
		}

		return TransferEvaluation.NONE;
	}

	private static int selectSecondaryTransferTransition(
		RaptorCompiledTimetable timetable,
		int[] candidates,
		int primary,
		Query query,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		if (candidates.length < 2) {
			return -1;
		}
		int transfer = timetable.secondaryParetoTransition(
			candidates, primary, query.accessProfileBit(), true, realtimeOverlay);
		if (transfer < 0 && !query.requiresVerifiedJourneyDistance()) {
			transfer = timetable.secondaryParetoTransition(
				candidates, primary, query.accessProfileBit(), false, realtimeOverlay);
		}
		return transfer;
	}

	private static TransferMatch findSecondaryFootpath(
		RaptorCompiledTimetable timetable,
		Query query,
		int upstreamStation,
		String upstreamStationId,
		int upstreamLine,
		RouteTimetableRaptorPlanner.OutOfStationFootpath[] footpaths,
		int primary,
		RaptorRealtimeOverlay realtimeOverlay
	) {
		if (footpaths == null) {
			return null;
		}
		TransferMatch best = null;
		for (RouteTimetableRaptorPlanner.OutOfStationFootpath fp : footpaths) {
			if (fp.fromStation() == upstreamStation && fp.fromLine() == upstreamLine) {
				int[] candidates = fp.candidateTransitionsDirect();
				int alt = selectSecondaryTransferTransition(timetable, candidates, primary, query, realtimeOverlay);
				if (!verifiedTransition(timetable, alt)) {
					int single = selectTransferTransition(timetable, candidates, query, realtimeOverlay);
					if (verifiedTransition(timetable, single) && single != primary
						&& isParetoAlternative(timetable, primary, single, query.requiresVerifiedJourneyDistance())) {
						alt = single;
					}
				}
				if (verifiedTransition(timetable, alt)
					&& (best == null || timetable.transitionDistanceMeters(alt)
						< timetable.transitionDistanceMeters(best.transition()))) {
					best = new TransferMatch(alt, upstreamStationId);
				}
			}
		}
		return best;
	}

	private static boolean isParetoAlternative(
		RaptorCompiledTimetable timetable, int primary, int candidate, boolean requireVerifiedDistance
	) {
		boolean primaryStairs = timetable.transitionIncludesStairs(primary);
		boolean candidateStairs = timetable.transitionIncludesStairs(candidate);
		if (primaryStairs == candidateStairs) {
			return false;
		}
		if (primaryStairs) {
			return true;
		}
		if (!requireVerifiedDistance) {
			return timetable.transitionDurationSeconds(candidate) < timetable.transitionDurationSeconds(primary)
				|| timetable.transitionDistanceMeters(candidate) < timetable.transitionDistanceMeters(primary);
		}
		int primaryDist = timetable.transitionDistanceMeters(primary);
		int candidateDist = timetable.transitionDistanceMeters(candidate);
		if (primaryDist > 0) {
			return candidateDist < primaryDist;
		}
		return candidateDist > 0
			|| timetable.transitionDurationSeconds(candidate) < timetable.transitionDurationSeconds(primary);
	}

	private static boolean verifiedTransition(RaptorCompiledTimetable timetable, int transition) {
		return transition >= 0 && timetable.transitionVerified(transition);
	}

	static int transferSeconds(
		Query query, RaptorCompiledTimetable timetable, int transition
	) {
		int baseline = timetable.transitionDurationSeconds(transition);
		if (query.requiresVerifiedJourneyDistance()) {
			return RouteTimetableRaptorPlanner.verifiedTransferSeconds(baseline,
				timetable.transitionDistanceMeters(transition), query.walkingSpeedMetersPerHour(), query.mobilityPreset());
		}
		return ProfileWalkTimeCalculator.estimateSeconds(
			baseline, query.mobilityPreset(), WalkTimeSource.OFFICIAL_BASELINE, false).seconds();
	}

	static List<Candidate> destinationFrontier(List<Candidate> candidates, ReverseLimitTracker limits) {
		int candidateCount = candidates.size();
		List<Candidate> frontier = new ArrayList<>(candidateCount);
		byte[] digitsA = new byte[12];
		byte[] digitsB = new byte[12];
		for (int i = 0; i < candidateCount; i += 1) {
			Candidate candidate = candidates.get(i);
			boolean dominated = false;
			for (int j = 0; j < candidateCount; j += 1) {
				if (j != i && dominates(candidates.get(j), candidate)) {
					dominated = true;
					break;
				}
			}
			if (dominated) {
				limits.count("REVERSE_DESTINATION_DOMINANCE_V1");
				continue;
			}
			boolean equalVectorRejected = false;
			for (int f = 0; f < frontier.size(); f += 1) {
				Candidate existing = frontier.get(f);
				if (sameVector(existing, candidate)
					&& compareTrace(existing, candidate, digitsA, digitsB) <= 0) {
					equalVectorRejected = true;
					break;
				}
			}
			if (equalVectorRejected) {
				limits.count("REVERSE_DESTINATION_EQUAL_VECTOR_CANONICAL_TRACE_V1");
				continue;
			}
			for (int f = frontier.size() - 1; f >= 0; f -= 1) {
				Candidate existing = frontier.get(f);
				if (sameVector(existing, candidate)
					&& compareTrace(candidate, existing, digitsA, digitsB) < 0) {
					limits.count("REVERSE_DESTINATION_EQUAL_VECTOR_CANONICAL_TRACE_V1");
					frontier.remove(f);
				}
			}
			frontier.add(candidate);
		}
		frontier.sort((left, right) -> compareTrace(left, right, digitsA, digitsB));
		return List.copyOf(frontier);
	}

	private static boolean dominates(Candidate left, Candidate right) {
		return left.readyAtSeconds() >= right.readyAtSeconds()
			&& left.arrivalAtDestinationSeconds() <= right.arrivalAtDestinationSeconds()
			&& left.transfersUsed() <= right.transfersUsed()
			&& left.verifiedAccessSeconds() <= right.verifiedAccessSeconds()
			&& left.verifiedAccessDistanceMeters() <= right.verifiedAccessDistanceMeters()
			&& left.stairBurden() <= right.stairBurden()
			&& JourneyProfileRaptorPort.ConnectionSlack.compareSafety(left.connectionSlack(), right.connectionSlack()) >= 0
			&& (left.readyAtSeconds() > right.readyAtSeconds()
				|| left.arrivalAtDestinationSeconds() < right.arrivalAtDestinationSeconds()
				|| left.transfersUsed() < right.transfersUsed()
				|| left.verifiedAccessSeconds() < right.verifiedAccessSeconds()
				|| left.verifiedAccessDistanceMeters() < right.verifiedAccessDistanceMeters()
				|| left.stairBurden() < right.stairBurden()
				|| JourneyProfileRaptorPort.ConnectionSlack.compareSafety(left.connectionSlack(), right.connectionSlack()) > 0);
	}

	private static boolean sameVector(Candidate left, Candidate right) {
		return left.readyAtSeconds() == right.readyAtSeconds()
			&& left.arrivalAtDestinationSeconds() == right.arrivalAtDestinationSeconds()
			&& left.transfersUsed() == right.transfersUsed()
			&& left.verifiedAccessSeconds() == right.verifiedAccessSeconds()
			&& left.verifiedAccessDistanceMeters() == right.verifiedAccessDistanceMeters()
			&& left.stairBurden() == right.stairBurden()
			&& JourneyProfileRaptorPort.ConnectionSlack.compareSafety(left.connectionSlack(), right.connectionSlack()) == 0;
	}

	static int compareTrace(Candidate left, Candidate right) {
		return compareTrace(left, right, new byte[12], new byte[12]);
	}

	private static int compareTrace(Candidate left, Candidate right, byte[] digitsA, byte[] digitsB) {
		List<TraceLeg> leftLegs = left.legs();
		List<TraceLeg> rightLegs = right.legs();
		int leftSize = leftLegs.size();
		int rightSize = rightLegs.size();
		int minSize = Math.min(leftSize, rightSize);
		for (int i = 0; i < minSize; i += 1) {
			TraceLeg l = leftLegs.get(i);
			TraceLeg r = rightLegs.get(i);
			char nextL = (i + 1 < leftSize) ? '/' : '\0';
			char nextR = (i + 1 < rightSize) ? '/' : '\0';
			if (l instanceof TraceAccess lAcc && r instanceof TraceAccess rAcc) {
				int cmp = ReverseRaptorPrimitivePools.compareIntWithNextChar(
					lAcc.transition(), nextL, rAcc.transition(), nextR, digitsA, digitsB);
				if (cmp != 0) return cmp;
			} else if (l instanceof TraceRide lRide && r instanceof TraceRide rRide) {
				int cmp = RaptorProfileLabelPool.compareIsoDate(lRide.trip().serviceDate(), rRide.trip().serviceDate());
				if (cmp != 0) return cmp;
				cmp = ReverseRaptorPrimitivePools.compareIntWithNextChar(
					lRide.trip().index(), ':', rRide.trip().index(), ':', digitsA, digitsB);
				if (cmp != 0) return cmp;
				cmp = ReverseRaptorPrimitivePools.compareIntWithNextChar(
					lRide.boardIndex(), ':', rRide.boardIndex(), ':', digitsA, digitsB);
				if (cmp != 0) return cmp;
				cmp = ReverseRaptorPrimitivePools.compareIntWithNextChar(
					lRide.alightIndex(), nextL, rRide.alightIndex(), nextR, digitsA, digitsB);
				if (cmp != 0) return cmp;
			} else {
				return l instanceof TraceAccess ? -1 : 1;
			}
		}
		return Integer.compare(leftSize, rightSize);
	}

	static RouteTimetableRaptorPlanner.JourneyItinerary toItinerary(
		Query query,
		RaptorCompiledTimetable timetable,
		Candidate candidate
	) {
		List<RouteTimetableRaptorPlanner.JourneyLegProjection> legs = projectLegs(query, timetable, candidate.legs());
		// #454: 여정은 첫 승차로 시작해 마지막 승차로 끝난다(진입·하차 구간 없음).
		TraceRide firstRide = (TraceRide) candidate.legs().getFirst();
		TraceRide lastRide = (TraceRide) candidate.legs().getLast();
		int plannedReadyAt = ReverseRaptorTripIndex.serviceDateOffsetSeconds(query.serviceDate(), firstRide.trip().serviceDate())
			+ firstRide.trip().departureSeconds(firstRide.boardIndex())
			- query.boardingSlackSeconds();
		int plannedArrivalAtDestination = ReverseRaptorTripIndex.serviceDateOffsetSeconds(
			query.serviceDate(), lastRide.trip().serviceDate())
			+ lastRide.trip().arrivalSeconds(lastRide.alightIndex());
		return new RouteTimetableRaptorPlanner.JourneyItinerary(
			query.serviceDate(),
			serviceInstant(query.serviceDate(), plannedReadyAt),
			serviceInstant(query.serviceDate(), plannedArrivalAtDestination),
			firstRide.trip().realtimeOverlay().available()
				? serviceInstant(query.serviceDate(), candidate.readyAtSeconds()) : null,
			lastRide.trip().realtimeOverlay().available()
				? serviceInstant(query.serviceDate(), candidate.arrivalAtDestinationSeconds()) : null,
			RaptorItineraryProjector.itineraryMetrics(legs, query.boardingSlackSeconds()),
			legs
		);
	}

	private static List<RouteTimetableRaptorPlanner.JourneyLegProjection> projectLegs(
		Query query,
		RaptorCompiledTimetable timetable,
		List<TraceLeg> legs
	) {
		List<RouteTimetableRaptorPlanner.JourneyLegProjection> projected = new ArrayList<>(legs.size());
		for (int index = 0; index < legs.size(); index += 1) {
			TraceLeg leg = legs.get(index);
			if (leg instanceof TraceAccess access) {
				TraceRide previous = (TraceRide) legs.get(index - 1);
				TraceRide next = (TraceRide) legs.get(index + 1);
				int alightSeconds = arrivalSeconds(query, previous.trip(), previous.alightIndex());
				int boardSeconds = departureSeconds(query, next.trip(), next.boardIndex());
				int elapsed = boardSeconds - alightSeconds;
				int verifiedTransferSeconds = transferSeconds(query, timetable, access.transition());
				String transferType = null;
				Boolean farePenaltyApplies = null;
				Integer transferLimitMinutes = null;
				if (timetable.isOutOfStationTransition(access.transition())) {
					transferType = "OUT_OF_STATION";
					int limit = RouteTimetableRaptorPlanner.getTransferLimitSeconds(alightSeconds, boardSeconds);
					boolean timeout = elapsed > limit;
					farePenaltyApplies = timeout;
					transferLimitMinutes = limit / 60;
				}
				Integer nextHeadwaySeconds = timetable.nextHeadwaySeconds(
					next.trip().serviceDate(),
					next.trip().stopTimes().get(next.boardIndex()).stationId(),
					next.trip().stopTimes().get(next.alightIndex()).stationId(),
					next.trip().scheduledTrip().route().lineId(),
					next.trip().realtimeOverlay().departureSeconds(next.trip().scheduledTrip(), next.boardIndex()),
					next.trip().realtimeOverlay()
				);
				TransferConnectionRisk connectionRisk = TransferConnectionRisk.evaluate(
					(long) elapsed - verifiedTransferSeconds,
					verifiedTransferSeconds,
					nextHeadwaySeconds
				);
				List<RouteTimetableRaptorPlanner.AlightingCarDoor> fastTransferCarDoors =
					RaptorItineraryProjector.fastTransferCarDoorsOnly(
						((RouteTimetableRaptorPlanner.JourneyRideProjection) projected.getLast()).alightingCarDoors()
					);
				projected.add(new RouteTimetableRaptorPlanner.JourneyAccessProjection(
					RouteTimetableRaptorPlanner.JourneyAccessKind.TRANSFER,
					access.fromStationId(), access.toStationId(),
					verifiedTransferSeconds,
					timetable.transitionDistanceMeters(access.transition()),
					timetable.transitionIncludesStairs(access.transition()),
					timetable.transitionVerified(access.transition()),
					timetable.transitionVerificationStatus(access.transition()),
					transferType,
					farePenaltyApplies,
					transferLimitMinutes,
					timetable.transitionStairAccess(access.transition())
						== RouteTimetableRaptorPlanner.STAIR_ACCESS_UNCONFIRMED,
					connectionRisk,
					fastTransferCarDoors
				));
			} else {
				TraceRide ride = (TraceRide) leg;
				RaptorRealtimeOverlay rideOverlay = ride.trip().realtimeOverlay();
				boolean hasRealtimeEvidence = rideOverlay.evidence(ride.trip().scheduledTrip()) != null;
				boolean nextIsTransfer = index + 1 < legs.size();
				boolean stepFree = RaptorItineraryProjector.stepFreeAlightingCarDoors(
					query.mobilityPreset(), query.accessProfileBit());
				List<RouteTimetableRaptorPlanner.AlightingCarDoor> alightingCarDoors = timetable.selectAlightingCarDoors(
					ride.trip().stopTimes().get(ride.alightIndex()).stationId(),
					ride.trip().scheduledTrip().route().lineId(),
					ride.trip().scheduledTrip().trip().directionId(),
					nextIsTransfer,
					stepFree
				);
				List<RouteTimetableRaptorPlanner.JourneyStopProjection> stops = new ArrayList<>();
				for (int i = ride.boardIndex(); i <= ride.alightIndex(); i++) {
					if (i == ride.boardIndex() || i == ride.alightIndex()
						|| ride.trip().allowsPickup(i) || ride.trip().allowsDropOff(i)) {
						String stationId = ride.trip().stopTimes().get(i).stationId();
						Instant plannedArr = i == ride.boardIndex() ? null
							: serviceInstant(ride.trip().serviceDate(), ride.trip().arrivalSeconds(i));
						Instant plannedDep = i == ride.alightIndex() ? null
							: serviceInstant(ride.trip().serviceDate(), ride.trip().departureSeconds(i));
						Instant realtimeArr = !hasRealtimeEvidence || i == ride.boardIndex() ? null
							: serviceInstant(ride.trip().serviceDate(), rideOverlay.arrivalSeconds(ride.trip().scheduledTrip(), i));
						Instant realtimeDep = !hasRealtimeEvidence || i == ride.alightIndex() ? null
							: serviceInstant(ride.trip().serviceDate(), rideOverlay.departureSeconds(ride.trip().scheduledTrip(), i));
						stops.add(new RouteTimetableRaptorPlanner.JourneyStopProjection(
							stationId, plannedArr, plannedDep, realtimeArr, realtimeDep
						));
					}
				}
				projected.add(new RouteTimetableRaptorPlanner.JourneyRideProjection(
					ride.trip().scheduledTrip().route().lineId(),
					ride.trip().scheduledTrip().trip().id(),
					ride.trip().stopTimes().getLast().stationId(),
					ride.trip().stopTimes().get(ride.boardIndex()).stationId(),
					ride.trip().stopTimes().get(ride.alightIndex()).stationId(),
					ride.trip().scheduledTrip().trip().servicePattern(),
					serviceInstant(ride.trip().serviceDate(), ride.trip().departureSeconds(ride.boardIndex())),
					serviceInstant(ride.trip().serviceDate(), ride.trip().arrivalSeconds(ride.alightIndex())),
					!hasRealtimeEvidence ? null : serviceInstant(ride.trip().serviceDate(),
						rideOverlay.departureSeconds(ride.trip().scheduledTrip(), ride.boardIndex())),
					!hasRealtimeEvidence ? null : serviceInstant(ride.trip().serviceDate(),
						rideOverlay.arrivalSeconds(ride.trip().scheduledTrip(), ride.alightIndex())),
					List.copyOf(stops),
					alightingCarDoors,
					timetable.platformGaps(
						ride.trip().stopTimes().get(ride.boardIndex()).stationId(),
						ride.trip().scheduledTrip().route().lineId(),
						ride.trip().scheduledTrip().trip().directionId()),
					timetable.platformGaps(
						ride.trip().stopTimes().get(ride.alightIndex()).stationId(),
						ride.trip().scheduledTrip().route().lineId(),
						ride.trip().scheduledTrip().trip().directionId()),
					ride.trip().scheduledTrip().trip().serviceClass()
				));
			}
		}
		return List.copyOf(projected);
	}

	private static Instant serviceInstant(LocalDate serviceDate, int serviceSeconds) {
		return serviceDate.atStartOfDay(ServiceDayResolver.ZONE).plusSeconds(serviceSeconds).toInstant();
	}

	private static int departureSeconds(Query query, DatedScheduledTrip trip, int stopIndex) {
		return Math.addExact(ReverseRaptorTripIndex.serviceDateOffsetSeconds(query.serviceDate(), trip.serviceDate()),
			trip.realtimeOverlay().departureSeconds(trip.scheduledTrip(), stopIndex));
	}

	private static int arrivalSeconds(Query query, DatedScheduledTrip trip, int stopIndex) {
		return Math.addExact(ReverseRaptorTripIndex.serviceDateOffsetSeconds(query.serviceDate(), trip.serviceDate()),
			trip.realtimeOverlay().arrivalSeconds(trip.scheduledTrip(), stopIndex));
	}
}
