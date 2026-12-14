package com.easysubway.route.application.service;

import com.easysubway.profile.domain.MobilityType;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeQuery;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeUpdate;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeUpdates;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableTripDeparture;
import com.easysubway.route.application.port.in.SearchRouteCommand;
import com.easysubway.route.application.port.out.RealtimeArrivalResolver;
import com.easysubway.route.domain.ArrivalCandidate;
import com.easysubway.route.domain.ArrivalFreshness;
import com.easysubway.route.domain.BoardingSlackPolicy;
import com.easysubway.route.domain.EtaSource;
import com.easysubway.route.domain.RealtimeEtaOverlay;
import com.easysubway.route.domain.RouteNotFoundException;
import com.easysubway.route.domain.RouteStep;
import com.easysubway.transit.application.port.out.LoadTransitMasterPort;
import com.easysubway.transit.domain.Station;
import com.easysubway.transit.domain.StationNotFoundException;
import com.easysubway.transit.domain.SubwayLine;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

final class RouteSearchRealtimeOverlaySupport {

	private static final Logger log = LoggerFactory.getLogger(RouteSearchRealtimeOverlaySupport.class);
	private static final String MATCHED_REALTIME_REASON = "MATCHED_REALTIME";
	private static final String POST_SCAN_REALTIME_FALLBACK_REASON = "REALTIME_POST_SCAN_FALLBACK";

	private final LoadTransitMasterPort loadTransitMasterPort;
	private final Clock clock;
	private final RealtimeArrivalResolver realtimeArrivalResolver;
	private final RealtimeEtaOverlay realtimeEtaOverlay;

	RouteSearchRealtimeOverlaySupport(
		LoadTransitMasterPort loadTransitMasterPort,
		Clock clock,
		RealtimeArrivalResolver realtimeArrivalResolver
	) {
		this.loadTransitMasterPort = loadTransitMasterPort;
		this.clock = clock;
		this.realtimeArrivalResolver = realtimeArrivalResolver;
		this.realtimeEtaOverlay = new RealtimeEtaOverlay();
	}

	boolean supportsRealtimeOverlay() {
		return realtimeArrivalResolver != null;
	}

	TimetableRealtimeUpdates resolveTimetableRealtime(List<TimetableRealtimeQuery> queries) {
		if (realtimeArrivalResolver == null || queries == null || queries.isEmpty()) {
			return TimetableRealtimeUpdates.unavailable("REALTIME_OVERLAY_UNAVAILABLE");
		}
		Map<String, TimetableRealtimeUpdate> updatesByTripId = new HashMap<>();
		Set<String> versions = new TreeSet<>();
		for (TimetableRealtimeQuery query : queries) {
			RealtimeArrivalResolver.Resolution resolution;
			try {
				resolution = realtimeArrivalResolver.resolve(preScanRealtimeQuery(query));
			} catch (RuntimeException exception) {
				// Provider failure is mapped to an explicit unavailable result; warn for ops visibility.
				log.warn(
					"Pre-scan realtime overlay query failed for {} / {}; returning unavailable",
					query.stationId(),
					query.lineId(),
					exception
				);
				return TimetableRealtimeUpdates.unavailable("REALTIME_PROVIDER_ERROR");
			}
			if (resolution.status() != ArrivalFreshness.FRESH_REALTIME
				|| resolution.providerSnapshotId() == null || resolution.providerSnapshotId().isBlank()
				|| resolution.providerReceivedAt() == null) {
				return TimetableRealtimeUpdates.unavailable(realtimeFallbackCode(resolution));
			}
			versions.add(resolution.providerSnapshotId());
			Map<String, TimetableTripDeparture> plannedByTrainNo = exactPlannedDepartures(query.departures());
			if (plannedByTrainNo == null) {
				return TimetableRealtimeUpdates.unavailable("AMBIGUOUS_TIMETABLE_TRAIN_NO");
			}
			boolean queryMatchedRealtime = false;
			Set<String> cancelled = Set.copyOf(resolution.cancelledTrainNos());
			for (String trainNo : cancelled) {
				TimetableTripDeparture planned = plannedByTrainNo.get(trainNo);
				if (planned != null) {
					queryMatchedRealtime = true;
					if (!mergeRealtimeUpdate(updatesByTripId, new TimetableRealtimeUpdate(
						planned.tripId(), 0, 0, true,
						resolution.providerSnapshotId(), resolution.providerReceivedAt()))) {
						return TimetableRealtimeUpdates.unavailable("CONFLICTING_REALTIME_TRIP_UPDATE");
					}
				}
			}
			Map<String, ArrivalCandidate> candidateByTrainNo = new HashMap<>();
			for (var candidate : resolution.candidates()) {
				if (candidate == null || candidate.freshness() != ArrivalFreshness.FRESH_REALTIME
					|| candidate.trainNo() == null || candidate.trainNo().isBlank()
					|| candidate.providerReceivedAt() == null
					|| candidate.expectedArrivalAt().isBefore(query.readyAt())
					|| cancelled.contains(candidate.trainNo())
					|| !plannedByTrainNo.containsKey(candidate.trainNo())) {
					continue;
				}
				candidateByTrainNo.merge(
					candidate.trainNo(), candidate,
					(left, right) -> left.expectedArrivalAt().isAfter(right.expectedArrivalAt()) ? right : left);
			}
			for (var entry : candidateByTrainNo.entrySet()) {
				TimetableTripDeparture planned = plannedByTrainNo.get(entry.getKey());
				queryMatchedRealtime = true;
				long arrivalDelta = Duration.between(
					planned.scheduledArrivalAt(), entry.getValue().expectedArrivalAt()).toSeconds();
				Instant expectedDepartureAt = entry.getValue().expectedArrivalAt().plus(
					Duration.between(planned.scheduledArrivalAt(), planned.scheduledDepartureAt()));
				long departureDelta = Duration.between(
					planned.scheduledDepartureAt(), expectedDepartureAt).toSeconds();
				if (arrivalDelta < Integer.MIN_VALUE || arrivalDelta > Integer.MAX_VALUE
					|| departureDelta < Integer.MIN_VALUE || departureDelta > Integer.MAX_VALUE) {
					return TimetableRealtimeUpdates.unavailable("INVALID_REALTIME_DELTA");
				}
				if (!mergeRealtimeUpdate(updatesByTripId, new TimetableRealtimeUpdate(
					planned.tripId(), (int) arrivalDelta, (int) departureDelta, false,
					resolution.providerSnapshotId(), entry.getValue().providerReceivedAt()))) {
					return TimetableRealtimeUpdates.unavailable("CONFLICTING_REALTIME_TRIP_UPDATE");
				}
			}
			if (!queryMatchedRealtime) {
				return TimetableRealtimeUpdates.unavailable("NO_USABLE_REALTIME_CANDIDATE");
			}
		}
		List<TimetableRealtimeUpdate> updates = new ArrayList<>(updatesByTripId.values());
		updates.sort(Comparator.comparing(TimetableRealtimeUpdate::tripId));
		return new TimetableRealtimeUpdates(String.join("+", versions), true, updates, null);
	}

	List<RouteStep> realtimeAwareRouteSteps(SearchRouteCommand command, List<RouteStep> plannedSteps) {
		if (!command.useRealtime() || realtimeArrivalResolver == null || command.departureTime() == null) {
			return plannedSteps;
		}
		List<RouteStep> realtimeSteps = new ArrayList<>(plannedSteps);
		int elapsedSeconds = 0;
		for (int index = 0; index < realtimeSteps.size(); index++) {
			RouteStep step = realtimeSteps.get(index);
			if (!"ride".equals(step.stepType()) || EtaSource.REALTIME.name().equals(step.timeSource())) {
				elapsedSeconds += durationSeconds(step);
				continue;
			}
			int boardingSlackSeconds = boardingSlackSeconds(command.mobilityType());
			Instant readyAt = command.departureTime().toInstant().plusSeconds((long) elapsedSeconds + boardingSlackSeconds);
			RealtimeArrivalResolver.Resolution resolution;
			try {
				resolution = realtimeArrivalResolver.resolve(realtimeQuery(step, readyAt));
			} catch (RuntimeException exception) {
				// Per-step overlay failure falls back to UNAVAILABLE without failing the whole route.
				log.warn(
					"Post-scan realtime fallback query failed for {} / {}; step stays unavailable",
					step.fromStationId(),
					step.lineId(),
					exception
				);
				resolution = new RealtimeArrivalResolver.Resolution(
					ArrivalFreshness.UNAVAILABLE,
					"REALTIME_PROVIDER_ERROR",
					null,
					null,
					List.of()
				);
			}
			RealtimeEtaOverlay.Result overlay = realtimeEtaOverlay.overlay(
				readyAt,
				durationSeconds(step),
				directionFor(step),
				resolution.status(),
				resolution.fallbackCode(),
				resolution.providerSnapshotId(),
				resolution.providerReceivedAt(),
				resolution.candidates().size(),
				realtimeCandidatesFor(step, resolution.candidates())
			);
			RouteStep realtimeStep = withEtaOverlay(step, overlay);
			realtimeSteps.set(index, realtimeStep);
			elapsedSeconds += boardingSlackSeconds + realtimeWaitSeconds(overlay) + durationSeconds(step);
		}
		return List.copyOf(realtimeSteps);
	}

	private static boolean mergeRealtimeUpdate(
		Map<String, TimetableRealtimeUpdate> updatesByTripId,
		TimetableRealtimeUpdate update
	) {
		TimetableRealtimeUpdate previous = updatesByTripId.get(update.tripId());
		if (previous != null && (previous.cancelled() != update.cancelled()
			|| previous.arrivalDeltaSeconds() != update.arrivalDeltaSeconds()
			|| previous.departureDeltaSeconds() != update.departureDeltaSeconds())) {
			return false;
		}
		if (previous == null || previous.providerObservedAt().isBefore(update.providerObservedAt())) {
			updatesByTripId.put(update.tripId(), update);
		}
		return true;
	}

	private RealtimeArrivalResolver.Query preScanRealtimeQuery(TimetableRealtimeQuery query) {
		Station station = loadActiveStation(query.stationId());
		SubwayLine line = loadActiveLine(query.lineId());
		return new RealtimeArrivalResolver.Query(
			station.id(), line.id(), providerLineId(line), station.nameKo(), line.name(), "", query.readyAt());
	}

	private static Map<String, TimetableTripDeparture> exactPlannedDepartures(List<TimetableTripDeparture> departures) {
		Map<String, TimetableTripDeparture> byTrainNo = new HashMap<>();
		for (TimetableTripDeparture departure : departures) {
			if (departure.trainNo() == null || departure.trainNo().isBlank()
				|| departure.scheduledArrivalAt() == null || departure.scheduledDepartureAt() == null
				|| byTrainNo.putIfAbsent(departure.trainNo(), departure) != null) {
				return null;
			}
		}
		return byTrainNo;
	}

	private static String realtimeFallbackCode(RealtimeArrivalResolver.Resolution resolution) {
		return resolution.fallbackCode() == null || resolution.fallbackCode().isBlank()
			? resolution.status().name()
			: resolution.fallbackCode();
	}

	private static List<ArrivalCandidate> realtimeCandidatesFor(RouteStep step, List<ArrivalCandidate> candidates) {
		if (step.trainNo() == null || step.trainNo().isBlank()) {
			return candidates;
		}
		return candidates.stream()
			.filter(candidate -> candidate != null && step.trainNo().equals(candidate.trainNo()))
			.toList();
	}

	private RealtimeArrivalResolver.Query realtimeQuery(RouteStep step, Instant readyAt) {
		Station station = loadActiveStation(step.fromStationId());
		SubwayLine line = loadActiveLine(step.lineId());
		return new RealtimeArrivalResolver.Query(
			station.id(),
			line.id(),
			providerLineId(line),
			station.nameKo(),
			line.name(),
			directionFor(step),
			readyAt
		);
	}

	private RouteStep withEtaOverlay(RouteStep step, RealtimeEtaOverlay.Result overlay) {
		return new RouteStep(
			step.sequence(),
			step.stepType(),
			step.title(),
			step.description(),
			step.lineId(),
			step.lineName(),
			step.fromStationId(),
			step.toStationId(),
			step.estimatedMinutes() + ((realtimeWaitSeconds(overlay) + 59) / 60),
			step.distanceMeters(),
			step.includesStairs(),
			step.stairAccessState(),
			step.requiresAccessibilityCheck(),
			overlay.etaSource().name(),
			step.distanceSource(),
			overlay.confidence().name(),
			reasonCodesFor(overlay),
			overlay.providerSnapshotId(),
			formatInstant(overlay.providerObservedAt()),
			formatInstant(overlay.gatewayReceivedAt()),
			formatInstant(Instant.now(clock)),
			step.walkSeconds(),
			step.tripId(),
			step.trainNo(),
			step.serviceClass(),
			step.servicePattern(),
			step.plannedDepartureTime(),
			step.plannedArrivalTime()
		);
	}

	private static List<String> reasonCodesFor(RealtimeEtaOverlay.Result overlay) {
		if (overlay.etaSource() != EtaSource.REALTIME) {
			return overlay.warningCodes();
		}
		List<String> reasonCodes = new ArrayList<>();
		reasonCodes.add(MATCHED_REALTIME_REASON);
		reasonCodes.add(POST_SCAN_REALTIME_FALLBACK_REASON);
		reasonCodes.addAll(overlay.warningCodes());
		return List.copyOf(reasonCodes);
	}

	private static String formatInstant(Instant instant) {
		return instant == null ? null : instant.toString();
	}

	private static int durationSeconds(RouteStep step) {
		return Math.max(0, step.estimatedMinutes()) * 60;
	}

	private static int realtimeWaitSeconds(RealtimeEtaOverlay.Result overlay) {
		if (overlay.etaSource() != EtaSource.REALTIME) {
			return 0;
		}
		return Math.max(0, overlay.waitSeconds());
	}

	private static int boardingSlackSeconds(MobilityType mobilityType) {
		return BoardingSlackPolicy.secondsFor(mobilityType);
	}

	private String directionFor(RouteStep step) {
		try {
			return loadActiveStation(step.toStationId()).nameKo() + " 방면";
		} catch (StationNotFoundException ignored) {
			// Display-only direction label; missing station name must not fail the step overlay.
			return "";
		}
	}

	private static String providerLineId(SubwayLine line) {
		return line.lineCode() == null || line.lineCode().isBlank() ? line.id() : line.lineCode();
	}

	private Station loadActiveStation(String stationId) {
		return loadTransitMasterPort.loadStations()
			.stream()
			.filter(Station::active)
			.filter(station -> station.id().equals(stationId))
			.findFirst()
			.orElseThrow(StationNotFoundException::new);
	}

	private SubwayLine loadActiveLine(String lineId) {
		return loadTransitMasterPort.loadLines()
			.stream()
			.filter(SubwayLine::active)
			.filter(line -> line.id().equals(lineId))
			.findFirst()
			.orElseThrow(RouteNotFoundException::new);
	}
}
