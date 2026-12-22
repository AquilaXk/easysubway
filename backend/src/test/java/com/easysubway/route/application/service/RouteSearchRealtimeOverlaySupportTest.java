package com.easysubway.route.application.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.profile.domain.MobilityType;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeQuery;
import com.easysubway.route.application.port.in.SearchRouteCommand;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableTripDeparture;
import com.easysubway.route.application.port.out.RealtimeArrivalResolver;
import com.easysubway.route.domain.ArrivalCandidate;
import com.easysubway.route.domain.ArrivalFreshness;
import com.easysubway.route.domain.ConstraintMode;
import com.easysubway.route.domain.EtaConfidence;
import com.easysubway.route.domain.RouteStep;
import com.easysubway.transit.application.port.out.LoadTransitMasterPort;
import com.easysubway.transit.domain.AccessibilityFacility;
import com.easysubway.transit.domain.DataQualityLevel;
import com.easysubway.transit.domain.DataSourceType;
import com.easysubway.transit.domain.Station;
import com.easysubway.transit.domain.StationExit;
import com.easysubway.transit.domain.StationLine;
import com.easysubway.transit.domain.SubwayLine;
import com.easysubway.transit.domain.TransitOperator;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Function;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("경로 검색 실시간 오버레이 지원")
class RouteSearchRealtimeOverlaySupportTest {

	private static final Instant T0 = Instant.parse("2026-07-01T09:00:00Z");
	private static final Clock CLOCK = Clock.fixed(T0, ZoneId.of("Asia/Seoul"));
	private static final String STATION_A = "station-a";
	private static final String STATION_B = "station-b";
	private static final String LINE_4 = "line-4";

	@Test
	@DisplayName("리졸버 부재·빈 질의·공급자 오류·비신선 응답은 명시적 unavailable로 돌아간다")
	void resolveTimetableRealtimeHandlesUnavailableInputsAndProviderFailures() {
		var port = new TestPort();
		var noResolver = new RouteSearchRealtimeOverlaySupport(port, CLOCK, null);
		assertThat(noResolver.supportsRealtimeOverlay()).isFalse();
		assertThat(noResolver.resolveTimetableRealtime(List.of(query(STATION_A, LINE_4))).fallbackCode())
			.isEqualTo("REALTIME_OVERLAY_UNAVAILABLE");

		var staleResolver = resolver(contract -> resolution(ArrivalFreshness.STALE_REALTIME, null, null, null, List.of()));
		var support = new RouteSearchRealtimeOverlaySupport(port, CLOCK, staleResolver);
		assertThat(support.supportsRealtimeOverlay()).isTrue();
		assertThat(support.resolveTimetableRealtime(null).fallbackCode())
			.isEqualTo("REALTIME_OVERLAY_UNAVAILABLE");
		assertThat(support.resolveTimetableRealtime(List.of()).fallbackCode())
			.isEqualTo("REALTIME_OVERLAY_UNAVAILABLE");
		assertThat(support.resolveTimetableRealtime(List.of(query(STATION_A, LINE_4))).fallbackCode())
			.isEqualTo("STALE_REALTIME");

		var explicitFallbackResolver = resolver(contract -> resolution(
			ArrivalFreshness.STALE_REALTIME, "STALE_FALLBACK", null, null, List.of()));
		assertThat(new RouteSearchRealtimeOverlaySupport(port, CLOCK, explicitFallbackResolver)
			.resolveTimetableRealtime(List.of(query(STATION_A, LINE_4))).fallbackCode())
			.isEqualTo("STALE_FALLBACK");

		var blankFallbackResolver = resolver(contract -> resolution(
			ArrivalFreshness.UNAVAILABLE, " ", null, null, List.of()));
		assertThat(new RouteSearchRealtimeOverlaySupport(port, CLOCK, blankFallbackResolver)
			.resolveTimetableRealtime(List.of(query(STATION_A, LINE_4))).fallbackCode())
			.isEqualTo("UNAVAILABLE");

		var nullSnapshotResolver = resolver(contract -> resolution(
			ArrivalFreshness.FRESH_REALTIME, "NO_SNAPSHOT", null, T0, List.of()));
		assertThat(new RouteSearchRealtimeOverlaySupport(port, CLOCK, nullSnapshotResolver)
			.resolveTimetableRealtime(List.of(query(STATION_A, LINE_4))).fallbackCode())
			.isEqualTo("NO_SNAPSHOT");
		var blankSnapshotResolver = resolver(contract -> resolution(
			ArrivalFreshness.FRESH_REALTIME, "BLANK_SNAPSHOT", " ", T0, List.of()));
		assertThat(new RouteSearchRealtimeOverlaySupport(port, CLOCK, blankSnapshotResolver)
			.resolveTimetableRealtime(List.of(query(STATION_A, LINE_4))).fallbackCode())
			.isEqualTo("BLANK_SNAPSHOT");
		var nullReceivedResolver = resolver(contract -> resolution(
			ArrivalFreshness.FRESH_REALTIME, "NO_RECEIVED_AT", "snapshot", null, List.of()));
		assertThat(new RouteSearchRealtimeOverlaySupport(port, CLOCK, nullReceivedResolver)
			.resolveTimetableRealtime(List.of(query(STATION_A, LINE_4))).fallbackCode())
			.isEqualTo("NO_RECEIVED_AT");

		var throwingResolver = resolver(contract -> {
			throw new IllegalStateException("provider down");
		});
		assertThat(new RouteSearchRealtimeOverlaySupport(port, CLOCK, throwingResolver)
			.resolveTimetableRealtime(List.of(query(STATION_A, LINE_4))).fallbackCode())
			.isEqualTo("REALTIME_PROVIDER_ERROR");

		var missingStationSupport = new RouteSearchRealtimeOverlaySupport(port, CLOCK, staleResolver);
		assertThat(missingStationSupport.resolveTimetableRealtime(
			List.of(query("missing-station", LINE_4))).fallbackCode())
			.isEqualTo("REALTIME_PROVIDER_ERROR");
		assertThat(missingStationSupport.resolveTimetableRealtime(
			List.of(query(STATION_A, "missing-line"))).fallbackCode())
			.isEqualTo("REALTIME_PROVIDER_ERROR");
	}

	@Test
	@DisplayName("정확한 편성번호 후보와 취소를 sparse 실시간 갱신으로 병합하고 중복을 정리한다")
	void resolveTimetableRealtimeBuildsSparseUpdatesAndCancellations() {
		var port = new TestPort();
		var departures = List.of(
			departure("trip-1", "train-1", T0.plusSeconds(60), T0.plusSeconds(90)),
			departure("trip-2", "train-2", T0.plusSeconds(120), T0.plusSeconds(150)),
			departure("trip-3", "train-3", T0.plusSeconds(180), T0.plusSeconds(210))
		);
		var candidates = List.of(
			candidate("train-1", ArrivalFreshness.FRESH_REALTIME, T0.plusSeconds(120), T0.minusSeconds(30)),
			candidate("train-1", ArrivalFreshness.FRESH_REALTIME, T0.plusSeconds(180), T0.minusSeconds(25)),
			candidate("train-2", ArrivalFreshness.FRESH_REALTIME, T0.plusSeconds(300), T0.minusSeconds(30)),
			candidate("train-2", ArrivalFreshness.FRESH_REALTIME, T0.plusSeconds(240), T0.minusSeconds(30)),
			candidate("train-1", ArrivalFreshness.STALE_REALTIME, T0.plusSeconds(100), T0.minusSeconds(30)),
			candidate(" ", ArrivalFreshness.FRESH_REALTIME, T0.plusSeconds(100), T0.minusSeconds(30)),
			candidate("train-other", ArrivalFreshness.FRESH_REALTIME, T0.plusSeconds(100), T0.minusSeconds(30)),
			candidate("train-1", ArrivalFreshness.FRESH_REALTIME, T0.minusSeconds(1), T0.minusSeconds(30)),
			candidate("train-1", ArrivalFreshness.FRESH_REALTIME, T0.plusSeconds(100), null)
		);
		var resolver = resolver(contract -> new RealtimeArrivalResolver.Resolution(
			ArrivalFreshness.FRESH_REALTIME,
			null,
			"snapshot-1",
			T0.minusSeconds(10),
			candidates,
			List.of("train-3", "train-unknown")
		));
		var support = new RouteSearchRealtimeOverlaySupport(port, CLOCK, resolver);
		var updates = support.resolveTimetableRealtime(List.of(
			new TimetableRealtimeQuery(STATION_A, LINE_4, T0, departures)
		));

		assertThat(updates.available()).isTrue();
		assertThat(updates.version()).isEqualTo("snapshot-1");
		assertThat(updates.updates()).extracting("tripId").containsExactly("trip-1", "trip-2", "trip-3");
		assertThat(updates.updates().get(0).arrivalDeltaSeconds()).isEqualTo(60);
		assertThat(updates.updates().get(0).departureDeltaSeconds()).isEqualTo(60);
		assertThat(updates.updates().get(0).cancelled()).isFalse();
		assertThat(updates.updates().get(0).providerObservedAt()).isEqualTo(T0.minusSeconds(30));
		assertThat(updates.updates().get(1).arrivalDeltaSeconds()).isEqualTo(120);
		assertThat(updates.updates().get(2).cancelled()).isTrue();
		assertThat(updates.updates().get(0).providerSnapshotId()).isEqualTo("snapshot-1");

		var confirmation = new RealtimeArrivalResolver.Resolution(
			ArrivalFreshness.FRESH_REALTIME, null, "snapshot-1", T0.minusSeconds(10),
			List.of(candidate("train-1", ArrivalFreshness.FRESH_REALTIME, T0.plusSeconds(120), T0.minusSeconds(30))));
		var duplicateQuery = new TimetableRealtimeQuery(
			STATION_A, LINE_4, T0, List.of(departure("trip-1", "train-1", T0.plusSeconds(60), T0.plusSeconds(90))));
		var deduplicated = new RouteSearchRealtimeOverlaySupport(port, CLOCK, query -> confirmation)
			.resolveTimetableRealtime(List.of(duplicateQuery, duplicateQuery));
		assertThat(deduplicated.available()).isTrue();
		assertThat(deduplicated.updates()).singleElement()
			.satisfies(update -> assertThat(update.tripId()).isEqualTo("trip-1"));
	}

	@Test
	@DisplayName("중복 편성·충돌 갱신·범위 초과 델타·매칭 후보 부재는 unavailable로 처리한다")
	void resolveTimetableRealtimeRejectsAmbiguousConflictingAndUnusableResponses() {
		var port = new TestPort();
		var resolver = resolver(contract -> resolution(
			ArrivalFreshness.FRESH_REALTIME, null, "snapshot", T0,
			List.of(candidate("train-1", ArrivalFreshness.FRESH_REALTIME, T0.plusSeconds(120), T0))));
		var support = new RouteSearchRealtimeOverlaySupport(port, CLOCK, resolver);

		var duplicateTrainNo = support.resolveTimetableRealtime(List.of(new TimetableRealtimeQuery(
			STATION_A, LINE_4, T0, List.of(
				departure("trip-1", "train-1", T0.plusSeconds(60), T0.plusSeconds(90)),
				departure("trip-2", "train-1", T0.plusSeconds(60), T0.plusSeconds(90))
			))));
		assertThat(duplicateTrainNo.available()).isFalse();
		assertThat(duplicateTrainNo.fallbackCode()).isEqualTo("AMBIGUOUS_TIMETABLE_TRAIN_NO");

		var conflictResolver = new SequenceResolver(List.of(
			resolution(ArrivalFreshness.FRESH_REALTIME, null, "snapshot-a", T0,
				List.of(candidate("train-1", ArrivalFreshness.FRESH_REALTIME, T0.plusSeconds(120), T0))),
			resolution(ArrivalFreshness.FRESH_REALTIME, null, "snapshot-b", T0,
				List.of(candidate("train-1", ArrivalFreshness.FRESH_REALTIME, T0.plusSeconds(150), T0)))
		));
		var conflictQuery = new TimetableRealtimeQuery(
			STATION_A, LINE_4, T0, List.of(departure("trip-1", "train-1", T0.plusSeconds(60), T0.plusSeconds(90))));
		var conflicting = new RouteSearchRealtimeOverlaySupport(port, CLOCK, conflictResolver)
			.resolveTimetableRealtime(List.of(conflictQuery, conflictQuery));
		assertThat(conflicting.available()).isFalse();
		assertThat(conflicting.fallbackCode()).isEqualTo("CONFLICTING_REALTIME_TRIP_UPDATE");

		var cancelConflictResolver = new SequenceResolver(List.of(
			new RealtimeArrivalResolver.Resolution(
				ArrivalFreshness.FRESH_REALTIME, null, "snapshot-a", T0, List.of(), List.of("train-1")),
			resolution(ArrivalFreshness.FRESH_REALTIME, null, "snapshot-b", T0,
				List.of(candidate("train-1", ArrivalFreshness.FRESH_REALTIME, T0.plusSeconds(120), T0)))
		));
		var cancelConflict = new RouteSearchRealtimeOverlaySupport(port, CLOCK, cancelConflictResolver)
			.resolveTimetableRealtime(List.of(conflictQuery, conflictQuery));
		assertThat(cancelConflict.fallbackCode()).isEqualTo("CONFLICTING_REALTIME_TRIP_UPDATE");

		var extremeResolver = resolver(contract -> resolution(
			ArrivalFreshness.FRESH_REALTIME, null, "snapshot", T0,
			List.of(candidate("train-1", ArrivalFreshness.FRESH_REALTIME, T0.plusSeconds(3_000_000_000L), T0))));
		assertThat(new RouteSearchRealtimeOverlaySupport(port, CLOCK, extremeResolver)
			.resolveTimetableRealtime(List.of(conflictQuery)).fallbackCode())
			.isEqualTo("INVALID_REALTIME_DELTA");

		var noCandidateResolver = resolver(contract -> resolution(
			ArrivalFreshness.FRESH_REALTIME, null, "snapshot", T0,
			List.of(candidate("train-other", ArrivalFreshness.FRESH_REALTIME, T0.plusSeconds(120), T0))));
		assertThat(new RouteSearchRealtimeOverlaySupport(port, CLOCK, noCandidateResolver)
			.resolveTimetableRealtime(List.of(conflictQuery)).fallbackCode())
			.isEqualTo("NO_USABLE_REALTIME_CANDIDATE");

		var twoVersionsResolver = new SequenceResolver(List.of(
			resolution(ArrivalFreshness.FRESH_REALTIME, null, "snapshot-b", T0,
				List.of(candidate("train-1", ArrivalFreshness.FRESH_REALTIME, T0.plusSeconds(120), T0))),
			resolution(ArrivalFreshness.FRESH_REALTIME, null, "snapshot-a", T0,
				List.of(candidate("train-2", ArrivalFreshness.FRESH_REALTIME, T0.plusSeconds(120), T0)))
		));
		var twoQueries = new RouteSearchRealtimeOverlaySupport(port, CLOCK, twoVersionsResolver)
			.resolveTimetableRealtime(List.of(
				conflictQuery,
				new TimetableRealtimeQuery(STATION_A, LINE_4, T0, List.of(
					departure("trip-2", "train-2", T0.plusSeconds(60), T0.plusSeconds(90))))
			));
		assertThat(twoQueries.available()).isTrue();
		assertThat(twoQueries.version()).isEqualTo("snapshot-a+snapshot-b");
		assertThat(twoQueries.updates()).extracting("tripId").containsExactly("trip-1", "trip-2");

		var mergingResolver = new SequenceResolver(List.of(
			resolution(ArrivalFreshness.FRESH_REALTIME, null, "snapshot-a", T0,
				List.of(candidate("train-1", ArrivalFreshness.FRESH_REALTIME, T0.plusSeconds(120), T0.plusSeconds(5)))),
			resolution(ArrivalFreshness.FRESH_REALTIME, null, "snapshot-a", T0,
				List.of(candidate("train-1", ArrivalFreshness.FRESH_REALTIME, T0.plusSeconds(120), T0.plusSeconds(20)))),
			resolution(ArrivalFreshness.FRESH_REALTIME, null, "snapshot-a", T0,
				List.of(candidate("train-1", ArrivalFreshness.FRESH_REALTIME, T0.plusSeconds(120), T0.plusSeconds(1))))
		));
		var merged = new RouteSearchRealtimeOverlaySupport(port, CLOCK, mergingResolver)
			.resolveTimetableRealtime(List.of(conflictQuery, conflictQuery, conflictQuery));
		assertThat(merged.available()).isTrue();
		assertThat(merged.updates().getFirst().providerObservedAt()).isEqualTo(T0.plusSeconds(20));
	}

	@Test
	@DisplayName("사후 단계 오버레이는 실패·비신선 응답·이미 실시간인 단계를 안전하게 유지한다")
	void realtimeAwareRouteStepsAppliesOverlayAndFallsBackPerStep() {
		var port = new TestPort();
		var command = new SearchRouteCommand(
			STATION_A, STATION_B, MobilityType.SENIOR, ConstraintMode.PREFER_STEP_FREE, 1,
			T0.atOffset(ZoneOffset.UTC), true);
		var plannedSteps = List.of(
			step(1, "entry", STATION_A, STATION_A, LINE_4, 2, "PLANNED", "train-1"),
			step(2, "ride", STATION_A, STATION_B, LINE_4, 5, "PLANNED", "train-1")
		);
		var resolver = resolver(query -> resolution(
			ArrivalFreshness.FRESH_REALTIME, null, "snapshot-1", T0.plusSeconds(200),
			List.of(
				candidate("train-1", ArrivalFreshness.FRESH_REALTIME, query.readyAt().plusSeconds(120), T0.plusSeconds(200)),
				candidate("train-other", ArrivalFreshness.FRESH_REALTIME, query.readyAt().plusSeconds(60), T0.plusSeconds(200))
			)));
		var support = new RouteSearchRealtimeOverlaySupport(port, CLOCK, resolver);
		var overlaid = support.realtimeAwareRouteSteps(command, plannedSteps);
		assertThat(overlaid).hasSize(2);
		assertThat(overlaid.get(0).timeSource()).isEqualTo("PLANNED");
		assertThat(overlaid.get(1).timeSource()).isEqualTo("REALTIME");
		assertThat(overlaid.get(1).estimatedMinutes()).isEqualTo(7);
		assertThat(overlaid.get(1).confidenceLabel()).isEqualTo("HIGH");
		assertThat(overlaid.get(1).providerSnapshotId()).isEqualTo("snapshot-1");
		assertThat(overlaid.get(1).servedAt()).isEqualTo(T0.toString());
		assertThat(overlaid.get(1).reasonCodes()).contains("MATCHED_REALTIME", "REALTIME_POST_SCAN_FALLBACK");

		var sameQuery = new SearchRouteCommand(
			STATION_A, STATION_B, MobilityType.SENIOR, ConstraintMode.PREFER_STEP_FREE, 1,
			T0.atOffset(ZoneOffset.UTC), false);
		var withoutRealtime = support.realtimeAwareRouteSteps(sameQuery, plannedSteps);
		assertThat(withoutRealtime).isEqualTo(plannedSteps);
		var nullDeparture = new SearchRouteCommand(
			STATION_A, STATION_B, MobilityType.SENIOR, ConstraintMode.PREFER_STEP_FREE, 1, null, true);
		assertThat(support.realtimeAwareRouteSteps(nullDeparture, plannedSteps)).isEqualTo(plannedSteps);
		var noResolver = new RouteSearchRealtimeOverlaySupport(port, CLOCK, null);
		assertThat(noResolver.realtimeAwareRouteSteps(command, plannedSteps)).isEqualTo(plannedSteps);

		var failureResolver = resolver(query -> {
			throw new IllegalStateException("post scan unavailable");
		});
		var fallbackSteps = new RouteSearchRealtimeOverlaySupport(port, CLOCK, failureResolver)
			.realtimeAwareRouteSteps(command, List.of(
				step(1, "entry", STATION_A, STATION_A, LINE_4, -1, "PLANNED", null),
				step(2, "ride", STATION_A, STATION_B, LINE_4, 5, "PLANNED", "train-1"),
				step(3, "ride", STATION_A, STATION_B, LINE_4, 5, "REALTIME", "train-2"),
				step(4, "ride", STATION_A, STATION_B, LINE_4, 5, "PLANNED", null)
			));
		assertThat(fallbackSteps.get(1).timeSource()).isEqualTo("PLANNED_WITHOUT_REALTIME");
		assertThat(fallbackSteps.get(1).reasonCodes()).contains("REALTIME_PROVIDER_ERROR");
		assertThat(fallbackSteps.get(2).timeSource()).isEqualTo("REALTIME");
		assertThat(fallbackSteps.get(3).timeSource()).isEqualTo("PLANNED_WITHOUT_REALTIME");
	}

	@Test
	@DisplayName("사후 오버레이는 도착역명이 없거나 노선 코드가 비어도 기본 표기를 사용한다")
	void realtimeAwareRouteStepsHandlesMissingDestinationAndBlankLineCode() {
		var port = new TestPort();
		var command = new SearchRouteCommand(
			STATION_A, STATION_B, MobilityType.LUGGAGE, ConstraintMode.ALLOW_WITH_WARNINGS, 1,
			T0.atOffset(ZoneOffset.UTC), true);
		var resolver = resolver(query -> resolution(
			ArrivalFreshness.STALE_REALTIME, "STALE", null, T0,
			List.of(candidate("train-1", ArrivalFreshness.FRESH_REALTIME, query.readyAt().plusSeconds(30), T0))));
		var support = new RouteSearchRealtimeOverlaySupport(port, CLOCK, resolver);
		var steps = support.realtimeAwareRouteSteps(command, List.of(
			step(1, "ride", STATION_A, "missing-station", "line-k", 3, "PLANNED", "train-1"),
			step(2, "ride", STATION_A, STATION_B, "line-blank", 3, "PLANNED", "")
		));
		assertThat(steps).hasSize(2);
		assertThat(steps.get(0).timeSource()).isEqualTo("PLANNED");
		assertThat(steps.get(0).reasonCodes()).contains("STALE_REALTIME");
		assertThat(steps.get(1).timeSource()).isEqualTo("PLANNED");
		var preScanQuery = new TimetableRealtimeQuery(
			STATION_A, "line-k", T0, List.of(departure("trip-1", "train-1", T0.plusSeconds(60), T0.plusSeconds(90))));
		var updates = support.resolveTimetableRealtime(List.of(preScanQuery));
		assertThat(updates.available()).isFalse();
		assertThat(support.resolveTimetableRealtime(List.of(
			new TimetableRealtimeQuery(STATION_A, "line-blank", T0,
				List.of(departure("trip-1", "train-1", T0.plusSeconds(60), T0.plusSeconds(90)))))).fallbackCode())
			.isEqualTo("STALE");
	}

	private static TimetableRealtimeQuery query(String stationId, String lineId) {
		return new TimetableRealtimeQuery(stationId, lineId, T0, List.of(
			departure("trip-1", "train-1", T0.plusSeconds(60), T0.plusSeconds(90))));
	}

	private static TimetableTripDeparture departure(String tripId, String trainNo, Instant arrival, Instant departure) {
		return new TimetableTripDeparture(tripId, trainNo, "LOCAL", arrival, departure);
	}

	private static ArrivalCandidate candidate(
		String trainNo,
		ArrivalFreshness freshness,
		Instant expectedArrivalAt,
		Instant providerReceivedAt
	) {
		return new ArrivalCandidate(
			trainNo, LINE_4, "도착역 방면", "도착역", 60, expectedArrivalAt,
			providerReceivedAt, "LOCAL", freshness, EtaConfidence.HIGH);
	}

	private static RealtimeArrivalResolver.Resolution resolution(
		ArrivalFreshness status,
		String fallbackCode,
		String snapshotId,
		Instant receivedAt,
		List<ArrivalCandidate> candidates
	) {
		return new RealtimeArrivalResolver.Resolution(status, fallbackCode, snapshotId, receivedAt, candidates);
	}

	private static RealtimeArrivalResolver resolver(Function<RealtimeArrivalResolver.Query,
		RealtimeArrivalResolver.Resolution> handler) {
		return new FunctionResolver(handler);
	}

	private static RouteStep step(
		int sequence,
		String stepType,
		String fromStationId,
		String toStationId,
		String lineId,
		int estimatedMinutes,
		String timeSource,
		String trainNo
	) {
		return new RouteStep(
			sequence, stepType, "제목", "설명", lineId, "노선명",
			fromStationId, toStationId, estimatedMinutes, 100, false, "STEP_FREE", false,
			timeSource, "SOURCE", "라벨", List.of(), null, null, null, null, 0,
			"trip-" + sequence, trainNo, "LOCAL", "LOCAL", null, null);
	}

	private static final class FunctionResolver implements RealtimeArrivalResolver {

		private final Function<Query, Resolution> handler;
		private final List<Query> queries = new ArrayList<>();

		private FunctionResolver(Function<Query, Resolution> handler) {
			this.handler = handler;
		}

		@Override
		public Resolution resolve(Query query) {
			queries.add(query);
			return handler.apply(query);
		}
	}

	private static final class SequenceResolver implements RealtimeArrivalResolver {

		private final List<Resolution> resolutions;
		private int index;

		private SequenceResolver(List<Resolution> resolutions) {
			this.resolutions = resolutions;
		}

		@Override
		public Resolution resolve(Query query) {
			Resolution resolution = resolutions.get(Math.min(index, resolutions.size() - 1));
			index += 1;
			return resolution;
		}
	}

	private static final class TestPort implements LoadTransitMasterPort {

		@Override
		public List<TransitOperator> loadOperators() {
			return List.of();
		}

		@Override
		public List<SubwayLine> loadLines() {
			return List.of(
				new SubwayLine(LINE_4, "operator", "4호선", "#00A5DE", "수도권", "4", true),
				new SubwayLine("line-k", "operator", "경춘선", "#0c8e72", "강원권", null, true),
				new SubwayLine("line-blank", "operator", "공백코드선", "#000000", "수도권", " ", true)
			);
		}

		@Override
		public List<Station> loadStations() {
			return List.of(
				station(STATION_A, "출발역", true),
				station(STATION_B, "도착역", true),
				station("inactive-station", "비활성역", false)
			);
		}

		@Override
		public List<StationLine> loadStationLines() {
			return List.of();
		}

		@Override
		public List<StationExit> loadStationExits() {
			return List.of();
		}

		@Override
		public List<AccessibilityFacility> loadAccessibilityFacilities() {
			return List.of();
		}

		private static Station station(String id, String name, boolean active) {
			return new Station(
				id, name, name, "수도권",
				BigDecimal.ONE, BigDecimal.ONE, DataQualityLevel.LEVEL_1,
				DataSourceType.OFFICIAL_FILE, LocalDate.of(2026, 7, 1), active);
		}
	}
}
