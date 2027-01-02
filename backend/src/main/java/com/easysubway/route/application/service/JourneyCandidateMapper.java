package com.easysubway.route.application.service;

import com.easysubway.journey.application.ActiveJourneySnapshotPort;
import com.easysubway.journey.application.ActiveJourneySnapshotPort.ActiveJourneySnapshot;
import com.easysubway.journey.application.JourneyAlternatives;
import com.easysubway.journey.application.JourneyCandidate;
import com.easysubway.journey.application.JourneyRaptorPort;
import com.easysubway.journey.application.JourneyRaptorQuery;
import com.easysubway.journey.application.JourneyRealtimePort.RealtimeObservation;
import com.easysubway.journey.application.JourneyRequest;
import com.easysubway.journey.application.JourneyRequestMeasurement;
import com.easysubway.journey.application.ServiceDayResolver;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

final class JourneyCandidateMapper {

	private JourneyCandidateMapper() {
	}

	static List<JourneyAlternatives.Category> ordered(Set<JourneyAlternatives.Category> categories) {
		return Objects.requireNonNull(categories, "categories").stream().sorted().toList();
	}

	static JourneyRaptorPort.RouteMeasurementReceipt measurementReceipt(
		JourneyRequest request,
		ActiveJourneySnapshot snapshot,
		JourneyRequestMeasurement requestMeasurement,
		JourneyRequestMeasurement.RouteObservation observation
	) {
		var measurement = snapshot.measurementReceipt();
		if (measurement.status() != ActiveJourneySnapshotPort.SnapshotMeasurementReceipt.Status.OBSERVED) {
			requestMeasurement.markUnobservable();
			return JourneyRaptorPort.RouteMeasurementReceipt.unobservable();
		}
		var identity = measurement.identity();
		if (!request.requestId().equals(identity.requestId())
			|| !snapshot.routeBundleSha256().equals(identity.routeBundleSha256())
			|| snapshot.generation() != identity.generation()) {
			requestMeasurement.markUnobservable();
			return JourneyRaptorPort.RouteMeasurementReceipt.unobservable();
		}
		return observation == null ? JourneyRaptorPort.RouteMeasurementReceipt.unobservable()
			: JourneyRaptorPort.RouteMeasurementReceipt.observed(observation);
	}

	static RaptorRouteBundleRuntimeView requireRouteRuntime(ActiveJourneySnapshot snapshot) {
		if (!(snapshot.runtimeView() instanceof RaptorRouteBundleRuntimeView runtime)) {
			throw new IllegalArgumentException("unsupported Journey RAPTOR runtime view");
		}
		if (!snapshot.routeBundleSha256().equals(runtime.routeBundleSha256())
			|| snapshot.generation() != runtime.generation()) {
			throw new IllegalArgumentException("Journey RAPTOR runtime view does not match snapshot");
		}
		return runtime;
	}

	static RaptorRealtimeOverlay requireRealtimeOverlay(
		JourneyRequest request,
		ActiveJourneySnapshot snapshot,
		RaptorRouteBundleRuntimeView routeRuntime,
		RealtimeObservation realtimeOrNull,
		JourneyRaptorQuery query,
		RaptorRealtimeOverlay facilityOverlay
	) {
		return requireRealtimeOverlay(request, snapshot, routeRuntime, realtimeOrNull, serviceDate(query), facilityOverlay);
	}

	static RaptorRealtimeOverlay requireRealtimeOverlay(
		JourneyRequest request,
		ActiveJourneySnapshot snapshot,
		RaptorRouteBundleRuntimeView routeRuntime,
		RealtimeObservation realtimeOrNull,
		LocalDate serviceDate,
		RaptorRealtimeOverlay facilityOverlay
	) {
		if (request.timePolicy() == JourneyRequest.TimePolicy.TIMETABLE_REQUIRED) {
			if (realtimeOrNull != null) {
				throw new IllegalArgumentException("timetable Journey request must not receive realtime");
			}
			return facilityOverlay;
		}
		if (realtimeOrNull == null
			|| !(realtimeOrNull.runtimeView() instanceof RaptorRealtimeRuntimeView realtimeRuntime)
			|| realtimeRuntime.routeRuntimeView() != routeRuntime
			|| !realtimeOrNull.identity().equals(realtimeRuntime.identity())
			|| !snapshot.routeBundleSha256().equals(realtimeRuntime.routeBundleSha256())
			|| snapshot.generation() != realtimeRuntime.generation()) {
			throw new IllegalArgumentException("realtime runtime view does not match captured Journey generation");
		}
		RaptorRealtimeOverlay trainOverlay = realtimeRuntime.realtimeOverlay(serviceDate);
		return RaptorRealtimeOverlay.combine(trainOverlay, facilityOverlay);
	}

	private static LocalDate serviceDate(JourneyRaptorQuery query) {
		if (!(query.temporalQuery() instanceof JourneyRaptorQuery.DepartAt departure)) {
			throw new IllegalArgumentException("Journey realtime requires a point query");
		}
		return ServiceDayResolver.resolve(departure.readyAt()).serviceDate();
	}

	static JourneyCandidate toCandidate(
		JourneyRequest request,
		Instant effectiveInstant,
		RouteTimetableRaptorPlanner.JourneyItinerary itinerary,
		Map<String, OfficialFareQuote> fareQuotes
	) {
		Objects.requireNonNull(fareQuotes, "fareQuotes");
		return toCandidate(request, effectiveInstant, itinerary, FareCatalog.quotesOnly(fareQuotes), List.of());
	}

	static JourneyCandidate toCandidate(
		JourneyRequest request,
		Instant effectiveInstant,
		RouteTimetableRaptorPlanner.JourneyItinerary itinerary,
		FareCatalog fareCatalog,
		List<String> stationElevatorAdvisories
	) {
		requireLegOrder(itinerary);
		boolean realtime = request.timePolicy() == JourneyRequest.TimePolicy.REALTIME_REQUIRED;
		List<JourneyCandidate.Leg> legs = new ArrayList<>(itinerary.legs().size());
		long walkingDistanceMeters = 0;
		int transferCount = 0;
		int rideCount = 0;
		for (RouteTimetableRaptorPlanner.JourneyLegProjection projection : itinerary.legs()) {
			if (projection instanceof RouteTimetableRaptorPlanner.JourneyAccessProjection access) {
				if (!access.verified()) {
					throw new IllegalArgumentException("Journey accessibility transition is not verified");
				}
				if (request.constraintMode() == JourneyRequest.ConstraintMode.REQUIRE_STEP_FREE
					&& access.includesStairs()) {
					throw new IllegalArgumentException("Journey accessibility transition includes stairs");
				}
				walkingDistanceMeters = Math.addExact(walkingDistanceMeters, access.distanceMeters());
				// #454: 이동 구간은 승차 사이 환승뿐이다. 진입·하차(Entry/Exit) 구간은 만들지 않는다.
				transferCount = Math.addExact(transferCount, 1);
				legs.add(new JourneyCandidate.Transfer(
					access.fromStationId(),
					access.toStationId(),
					access.durationSeconds(),
					access.transferType(),
					access.farePenaltyApplies(),
					access.transferLimitMinutes()
				));
				continue;
			}
			RouteTimetableRaptorPlanner.JourneyRideProjection ride =
				(RouteTimetableRaptorPlanner.JourneyRideProjection) projection;
			rideCount = Math.addExact(rideCount, 1);
			boolean hasRealtimeDeparture = ride.realtimeDepartureTime() != null;
			boolean hasRealtimeArrival = ride.realtimeArrivalTime() != null;
			if (hasRealtimeDeparture != hasRealtimeArrival
				|| (!realtime && hasRealtimeDeparture)
				|| (realtime && rideCount == 1 && !hasRealtimeDeparture)) {
				throw new IllegalArgumentException("Journey realtime overlay is incomplete for selected ride");
			}
			legs.add(new JourneyCandidate.Ride(
				ride.lineId(),
				ride.tripId(),
				ride.directionStationId(),
				ride.fromStationId(),
				ride.toStationId(),
				ride.servicePattern(),
				ride.plannedDepartureTime(),
				ride.plannedArrivalTime(),
				ride.realtimeDepartureTime(),
				ride.realtimeArrivalTime(),
				ride.stops().stream().map(stop -> new JourneyCandidate.Stop(
					stop.stationId(),
					stop.plannedArrivalTime(),
					stop.plannedDepartureTime(),
					stop.realtimeArrivalTime(),
					stop.realtimeDepartureTime()
				)).toList(),
				ride.alightingCarDoors().stream()
					.map(d -> new JourneyCandidate.AlightingCarDoor(d.carNumber(), d.doorNumber(), d.targetFacilityType()))
					.toList(),
				ride.boardingPlatformGaps(),
				ride.alightingPlatformGaps(),
				ride.serviceClass() == null ? "SUBWAY" : ride.serviceClass()
			));
		}
		if (rideCount == 0 || transferCount != rideCount - 1) {
			throw new IllegalArgumentException("Journey RAPTOR leg order is invalid");
		}
		if ((itinerary.realtimeDepartureTime() != null) != realtime
			|| (itinerary.realtimeArrivalTime() != null) != realtime) {
			throw new IllegalArgumentException("Journey realtime interval is incomplete");
		}
		Instant plannedDeparture = effectiveInstant;
		Instant realtimeDeparture = realtime ? effectiveInstant : null;
		JourneyCandidate.Fare fare = calculateFare(itinerary, fareCatalog);
		return new JourneyCandidate(
			journeyId(request, plannedDeparture, itinerary),
			plannedDeparture,
			itinerary.plannedArrivalTime(),
			realtimeDeparture,
			itinerary.realtimeArrivalTime(),
			Duration.between(plannedDeparture, itinerary.plannedArrivalTime()).toSeconds(),
			transferCount,
			walkingDistanceMeters,
			realtime ? JourneyCandidate.TimeSource.REALTIME : JourneyCandidate.TimeSource.TIMETABLE,
			accessibilityOf(itinerary).withAdditionalReasonCodes(stationElevatorAdvisories),
			fare,
			legs,
			List.of()
		);
	}

	/** #503: 여정 환승들의 계단 접근 상태(계단 없음 확정 / 확정 계단 / 미확정)에서 stairFree와 reasonCodes를 만든다. */
	static JourneyCandidate.Accessibility accessibilityOf(RouteTimetableRaptorPlanner.JourneyItinerary itinerary) {
		boolean anyStairs = false;
		boolean anyUnconfirmed = false;
		for (RouteTimetableRaptorPlanner.JourneyLegProjection leg : itinerary.legs()) {
			if (leg instanceof RouteTimetableRaptorPlanner.JourneyAccessProjection access) {
				anyStairs |= access.includesStairs();
				anyUnconfirmed |= access.stairAccessUnconfirmed();
			}
		}
		return JourneyCandidate.Accessibility.ofStairAccess(anyStairs, anyUnconfirmed);
	}

	/**
	 * 재승차가 없으면 첫 승차역 -> 최종 하차역 공식 O-D 운임 한 건만 조회한다(#430).
	 * 역 밖 환승 제한 시간을 넘긴 환승(farePenaltyApplies == true)이 있으면 그 지점에서 여정을 승차 구간으로 나누고,
	 * 구간마다 공식 O-D 운임을 조회해 합한다(#444). 어느 구간이라도 표에 없으면 여정 전체가 UNAVAILABLE이다.
	 * point 검색과 profile 계획이 같은 planner 투영으로 이 함수를 함께 쓴다.
	 */
	static JourneyCandidate.Fare calculateFare(
		RouteTimetableRaptorPlanner.JourneyItinerary itinerary,
		Map<String, OfficialFareQuote> fareQuotes
	) {
		Objects.requireNonNull(fareQuotes, "fareQuotes");
		return calculateFare(itinerary, FareCatalog.quotesOnly(fareQuotes));
	}

	static JourneyCandidate.Fare calculateFare(
		RouteTimetableRaptorPlanner.JourneyItinerary itinerary,
		FareCatalog fareCatalog
	) {
		Objects.requireNonNull(fareCatalog, "fareCatalog");
		List<RouteTimetableRaptorPlanner.JourneyRideProjection> sectionRides = new ArrayList<>();
		var totals = new FareTotals();
		boolean unavailable = false;
		String sectionSystem = null;

		for (RouteTimetableRaptorPlanner.JourneyLegProjection leg : itinerary.legs()) {
			if (leg instanceof RouteTimetableRaptorPlanner.JourneyRideProjection ride) {
				String system = "ITX_CHEONGCHUN".equals(ride.serviceClass()) ? "ITX_CHEONGCHUN" : "SUBWAY";
				if (!sectionRides.isEmpty() && !system.equals(sectionSystem)) {
					if (!unavailable && !applyFareSection(sectionRides, sectionSystem, fareCatalog, totals)) {
						unavailable = true;
					}
					sectionRides.clear();
					sectionSystem = null;
				}
				sectionRides.add(ride);
				sectionSystem = system;
			} else if (Boolean.TRUE.equals(
				((RouteTimetableRaptorPlanner.JourneyAccessProjection) leg).farePenaltyApplies())) {
				// planner는 탑승 사이 TRANSFER 구간에만 재승차 여부를 싣는다.
				if (sectionRides.isEmpty()) {
					throw new IllegalArgumentException("Journey re-boarding transfer must follow a ride");
				}
				if (!unavailable && !applyFareSection(sectionRides, sectionSystem, fareCatalog, totals)) {
					unavailable = true;
				}
				sectionRides.clear();
				sectionSystem = null;
			}
		}
		if (sectionRides.isEmpty()) {
			throw new IllegalArgumentException("Journey itinerary must contain a ride to quote a fare");
		}
		if (unavailable || !applyFareSection(sectionRides, sectionSystem, fareCatalog, totals)) {
			return JourneyCandidate.Fare.unavailable();
		}
		return totals.available();
	}

	private static boolean applyFareSection(
		List<RouteTimetableRaptorPlanner.JourneyRideProjection> rides,
		String system,
		FareCatalog fareCatalog,
		FareTotals totals
	) {
		if (rides.isEmpty()) return true;
		if ("ITX_CHEONGCHUN".equals(system)) {
			for (RouteTimetableRaptorPlanner.JourneyRideProjection ride : rides) {
				OfficialFareQuote quote = fareCatalog.itxQuote(ride.fromStationId(), ride.toStationId());
				if (quote == null) return false;
				totals.add(quote);
			}
			return true;
		}
		RouteTimetableRaptorPlanner.JourneyRideProjection firstRide = rides.getFirst();
		RouteTimetableRaptorPlanner.JourneyRideProjection lastRide = rides.getLast();
		OfficialFareQuote wholeQuote = fareCatalog.subwayQuote(firstRide.fromStationId(), lastRide.toStationId());
		if (wholeQuote != null) {
			totals.add(wholeQuote);
			return true;
		}
		SubwayFareTable table = fareCatalog.subwayFareTable();
		String zoneId = null;
		long totalDistanceMeters = 0;
		for (RouteTimetableRaptorPlanner.JourneyRideProjection ride : rides) {
			if (!"SUBWAY".equals(ride.serviceClass())) return false;
			List<String> stopStationIds = new ArrayList<>(ride.stops().size());
			for (RouteTimetableRaptorPlanner.JourneyStopProjection stop : ride.stops()) {
				stopStationIds.add(stop.stationId());
				String stopZone = table.zoneFor(stop.stationId(), ride.lineId());
				if (stopZone == null) return false;
				if (zoneId == null) {
					zoneId = stopZone;
				} else if (!zoneId.equals(stopZone)) {
					return false;
				}
			}
			final String expectedZoneId = zoneId;
			final String rideLineId = ride.lineId();
			int rideDistance = fareCatalog.subwayDistances().distanceMeters(
				rideLineId,
				stopStationIds,
				intermediateStationId -> expectedZoneId.equals(table.zoneFor(intermediateStationId, rideLineId)));
			if (rideDistance <= 0) return false;
			totalDistanceMeters = Math.addExact(totalDistanceMeters, rideDistance);
			if (totalDistanceMeters > Integer.MAX_VALUE) return false;
		}
		if (zoneId == null || totalDistanceMeters <= 0) return false;
		SubwayFareTable.Estimate estimate = table.estimate(zoneId, (int) totalDistanceMeters);
		if (estimate == null) return false;
		totals.add(estimate);
		return true;
	}

	private static final class FareTotals {
		private int adultCard;
		private int adultCash;
		private int youthCard;
		private int youthCash;
		private int childCard;
		private int childCash;
		private final SnapshotIdCollector snapshotIds = new SnapshotIdCollector();

		void add(OfficialFareQuote quote) {
			adultCard = Math.addExact(adultCard, quote.gnrlCardFare());
			adultCash = Math.addExact(adultCash, quote.gnrlCashFare());
			youthCard = Math.addExact(youthCard, quote.yungCardFare());
			youthCash = Math.addExact(youthCash, quote.yungCashFare());
			childCard = Math.addExact(childCard, quote.childCardFare());
			childCash = Math.addExact(childCash, quote.childCashFare());
			snapshotIds.add(quote.snapshotId());
		}

		void add(SubwayFareTable.Estimate estimate) {
			adultCard = Math.addExact(adultCard, estimate.adultCardWon());
			adultCash = Math.addExact(adultCash, estimate.adultCashWon());
			youthCard = Math.addExact(youthCard, estimate.youthCardWon());
			youthCash = Math.addExact(youthCash, estimate.youthCashWon());
			childCard = Math.addExact(childCard, estimate.childCardWon());
			childCash = Math.addExact(childCash, estimate.childCashWon());
			for (String snapshotId : estimate.sourceSnapshotIds()) snapshotIds.add(snapshotId);
		}

		JourneyCandidate.Fare available() {
			return JourneyCandidate.Fare.available(
				adultCard, adultCash, youthCard, youthCash, childCard, childCash, snapshotIds.toList());
		}
	}

	private static final class SnapshotIdCollector {
		private String first;
		private Set<String> multiple;

		void add(String snapshotId) {
			if (first == null) {
				first = snapshotId;
			} else if (multiple != null) {
				multiple.add(snapshotId);
			} else if (!first.equals(snapshotId)) {
				multiple = new LinkedHashSet<>();
				multiple.add(first);
				multiple.add(snapshotId);
			}
		}

		List<String> toList() {
			return multiple != null ? List.copyOf(multiple) : List.of(first);
		}
	}

	private static void requireLegOrder(RouteTimetableRaptorPlanner.JourneyItinerary itinerary) {
		// #454: 승차(출발역 승강장) → [환승 → 승차]* (도착역 승강장). 진입·하차 구간은 없다.
		List<RouteTimetableRaptorPlanner.JourneyLegProjection> projections = itinerary.legs();
		boolean expectRide = true;
		for (var projection : projections) {
			if (expectRide && projection instanceof RouteTimetableRaptorPlanner.JourneyRideProjection) {
				expectRide = false;
			} else if (!expectRide && projection instanceof RouteTimetableRaptorPlanner.JourneyAccessProjection) {
				expectRide = true;
			} else {
				throw new IllegalArgumentException("Journey RAPTOR leg order is invalid");
			}
		}
		if (expectRide) throw new IllegalArgumentException("Journey RAPTOR leg order is invalid");
	}

	private static String journeyId(
		JourneyRequest request,
		Instant plannedDeparture,
		RouteTimetableRaptorPlanner.JourneyItinerary itinerary
	) {
		StringBuilder canonical = new StringBuilder();
		appendCanonical(canonical,
			ServiceDayResolver.resolve(plannedDeparture).serviceDate().toString());
		appendCanonical(canonical, request.originStationId());
		appendCanonical(canonical, request.destinationStationId());
		appendCanonical(canonical, plannedDeparture.toString());
		appendCanonical(canonical, itinerary.plannedArrivalTime().toString());
		for (RouteTimetableRaptorPlanner.JourneyLegProjection projection : itinerary.legs()) {
			if (projection instanceof RouteTimetableRaptorPlanner.JourneyAccessProjection access) {
				appendCanonical(canonical, access.kind().name());
				appendCanonical(canonical, access.fromStationId());
				appendCanonical(canonical, access.toStationId());
				appendCanonical(canonical, Integer.toString(access.durationSeconds()));
				appendCanonical(canonical, Integer.toString(access.distanceMeters()));
			} else {
				var ride = (RouteTimetableRaptorPlanner.JourneyRideProjection) projection;
				appendCanonical(canonical, "RIDE");
				appendCanonical(canonical, ride.tripId());
				appendCanonical(canonical, ride.lineId());
				appendCanonical(canonical, ride.directionStationId());
				appendCanonical(canonical, ride.fromStationId());
				appendCanonical(canonical, ride.toStationId());
				appendCanonical(canonical, ride.plannedDepartureTime().toString());
				appendCanonical(canonical, ride.plannedArrivalTime().toString());
			}
		}
		try {
			return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
				.digest(canonical.toString().getBytes(StandardCharsets.UTF_8)));
		} catch (NoSuchAlgorithmException exception) {
			throw new IllegalStateException("SHA-256 is unavailable", exception);
		}
	}

	private static void appendCanonical(StringBuilder target, String value) {
		Objects.requireNonNull(value, "canonical value");
		target.append(value.length()).append(':').append(value);
	}
}
