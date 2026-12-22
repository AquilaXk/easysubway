package com.easysubway.route.application.port;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.easysubway.profile.domain.MobilityType;
import com.easysubway.route.application.port.in.RouteSearchUseCase;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeQuery;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeUpdate;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeUpdates;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableTripDeparture;
import com.easysubway.route.application.port.in.SearchInternalRouteCommand;
import com.easysubway.route.application.port.in.SearchRouteCommand;
import com.easysubway.route.application.port.in.SubmitRouteFeedbackCommand;
import com.easysubway.route.domain.ConstraintMode;
import com.easysubway.route.domain.EtaSource;
import com.easysubway.route.domain.InternalRouteResult;
import com.easysubway.route.domain.RouteFeedback;
import com.easysubway.route.domain.RouteFeedbackRating;
import com.easysubway.route.domain.RouteEtaOffsetBucket;
import com.easysubway.route.domain.RouteRefreshResult;
import com.easysubway.route.domain.RouteSearchResult;
import com.easysubway.route.domain.RouteSearchStatus;
import com.easysubway.transit.application.port.out.LoadTransitMasterPort;
import com.easysubway.transit.domain.AccessibilityFacility;
import com.easysubway.transit.domain.AccessibilityFacilityStatus;
import com.easysubway.transit.domain.AccessibilityFacilityType;
import com.easysubway.transit.domain.DataConfidenceLevel;
import com.easysubway.transit.domain.DataSourceType;
import com.easysubway.transit.domain.Station;
import com.easysubway.transit.domain.StationExit;
import com.easysubway.transit.domain.StationLine;
import com.easysubway.transit.domain.SubwayLine;
import com.easysubway.transit.domain.TransitOperator;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("경로 검색 포트 계약")
class RouteSearchPortContractsTest {

	private static final Instant READY_AT = Instant.parse("2026-07-01T09:00:00Z");
	private static final TimetableTripDeparture DEPARTURE = new TimetableTripDeparture(
		"trip-1", "train-1", "LOCAL", READY_AT.plusSeconds(60), READY_AT.plusSeconds(120));
	private static final TimetableRealtimeUpdate UPDATE = new TimetableRealtimeUpdate(
		"trip-1", 30, 30, false, "snapshot-1", READY_AT);

	@Test
	@DisplayName("RouteSearchUseCase 기본 메서드는 하위 구현으로 위임하거나 빈 값을 반환한다")
	void useCaseDefaultMethodsDelegateAndReturnDefaults() {
		var useCase = new StubUseCase();
		var command = new SearchRouteCommand("origin", "destination", MobilityType.SENIOR);
		assertThat(useCase.planRouteAlternatives(command, 2)).hasSize(1);
		useCase.validateRouteSearch(command);
		var timetable = new ArrayList<>(List.of(result()));
		var applied = useCase.applyRealtimeToTimetableCandidates(command, timetable);
		timetable.clear();
		assertThat(applied).hasSize(1);
		var realtime = useCase.resolveTimetableRealtime(List.of(query()));
		assertThat(realtime.available()).isFalse();
		assertThat(realtime.fallbackCode()).isEqualTo("REALTIME_OVERLAY_UNSUPPORTED");
		assertThat(useCase.supportsRealtimeOverlay()).isTrue();
	}

	@Test
	@DisplayName("Timetable 실시간 질의·운행 기록은 필수 텍스트와 시각을 검증한다")
	void timetableQueryAndTripDepartureValidateFields() {
		var query = query();
		assertThat(query.departures()).containsExactly(DEPARTURE);
		assertThat(new TimetableTripDeparture("trip-2", "train-2", null, READY_AT, READY_AT).servicePattern()).isNull();
		assertThat(UPDATE.providerSnapshotId()).isEqualTo("snapshot-1");
		assertThatThrownBy(() -> new TimetableRealtimeQuery(null, "line", READY_AT, List.of()))
			.hasMessage("stationId must not be blank");
		assertThatThrownBy(() -> new TimetableRealtimeQuery(" ", "line", READY_AT, List.of()))
			.hasMessage("stationId must not be blank");
		assertThatThrownBy(() -> new TimetableRealtimeQuery("station", null, READY_AT, List.of()))
			.hasMessage("lineId must not be blank");
		assertThatThrownBy(() -> new TimetableRealtimeQuery("station", " ", READY_AT, List.of()))
			.hasMessage("lineId must not be blank");
		assertThatThrownBy(() -> new TimetableRealtimeQuery("station", "line", null, List.of()))
			.isInstanceOf(NullPointerException.class);
		assertThatThrownBy(() -> new TimetableRealtimeQuery("station", "line", READY_AT, null))
			.isInstanceOf(NullPointerException.class);
		assertThatThrownBy(() -> new TimetableTripDeparture(null, "train", "LOCAL", READY_AT, READY_AT))
			.hasMessage("tripId must not be blank");
		assertThatThrownBy(() -> new TimetableTripDeparture(" ", "train", "LOCAL", READY_AT, READY_AT))
			.hasMessage("tripId must not be blank");
		assertThatThrownBy(() -> new TimetableTripDeparture("trip", null, "LOCAL", READY_AT, READY_AT))
			.hasMessage("trainNo must not be blank");
		assertThatThrownBy(() -> new TimetableTripDeparture("trip", " ", "LOCAL", READY_AT, READY_AT))
			.hasMessage("trainNo must not be blank");
		assertThatThrownBy(() -> new TimetableTripDeparture("trip", "train", "LOCAL", null, READY_AT))
			.isInstanceOf(NullPointerException.class);
		assertThatThrownBy(() -> new TimetableTripDeparture("trip", "train", "LOCAL", READY_AT, null))
			.isInstanceOf(NullPointerException.class);
	}

	@Test
	@DisplayName("Timetable 실시간 갱신은 식별자와 관측 시각을 검증한다")
	void timetableRealtimeUpdateValidatesFields() {
		assertThatThrownBy(() -> new TimetableRealtimeUpdate(null, 0, 0, false, "snapshot", READY_AT))
			.hasMessage("tripId must not be blank");
		assertThatThrownBy(() -> new TimetableRealtimeUpdate(" ", 0, 0, false, "snapshot", READY_AT))
			.hasMessage("tripId must not be blank");
		assertThatThrownBy(() -> new TimetableRealtimeUpdate("trip", 0, 0, false, null, READY_AT))
			.hasMessage("providerSnapshotId must not be blank");
		assertThatThrownBy(() -> new TimetableRealtimeUpdate("trip", 0, 0, false, " ", READY_AT))
			.hasMessage("providerSnapshotId must not be blank");
		assertThatThrownBy(() -> new TimetableRealtimeUpdate("trip", 0, 0, false, "snapshot", null))
			.isInstanceOf(NullPointerException.class);
	}

	@Test
	@DisplayName("Timetable 실시간 갱신 집합은 available·sparse 근거·fallback 계약을 검증한다")
	void timetableRealtimeUpdatesValidateSparseContract() {
		var withUpdate = new TimetableRealtimeUpdates("v1", true, List.of(UPDATE), List.of(), null);
		assertThat(withUpdate.updates()).containsExactly(UPDATE);
		assertThat(withUpdate.blockedPathwayEdgeIds()).isEmpty();
		var blockedOnly = new TimetableRealtimeUpdates("v2", true, List.of(), List.of("edge-1"), null);
		assertThat(blockedOnly.blockedPathwayEdgeIds()).containsExactly("edge-1");
		var nullBlocked = new TimetableRealtimeUpdates("v3", true, List.of(UPDATE), null, null);
		assertThat(nullBlocked.blockedPathwayEdgeIds()).isEmpty();
		var fourArg = new TimetableRealtimeUpdates("v4", true, List.of(UPDATE), null);
		assertThat(fourArg.updates()).containsExactly(UPDATE);
		var unavailable = TimetableRealtimeUpdates.unavailable("OVERLAY_OFF");
		assertThat(unavailable.available()).isFalse();
		assertThat(unavailable.fallbackCode()).isEqualTo("OVERLAY_OFF");
		var blockedCopy = new ArrayList<>(List.of("edge-1"));
		var copied = new TimetableRealtimeUpdates("v5", true, List.of(UPDATE), blockedCopy, null);
		blockedCopy.clear();
		assertThat(copied.blockedPathwayEdgeIds()).containsExactly("edge-1");

		assertThatThrownBy(() -> new TimetableRealtimeUpdates(null, true, List.of(UPDATE), null))
			.hasMessage("available realtime updates require a version and sparse updates or blocked edges");
		assertThatThrownBy(() -> new TimetableRealtimeUpdates(" ", true, List.of(UPDATE), null))
			.hasMessage("available realtime updates require a version and sparse updates or blocked edges");
		assertThatThrownBy(() -> new TimetableRealtimeUpdates("v1", true, List.of(), List.of(), null))
			.hasMessage("available realtime updates require a version and sparse updates or blocked edges");
		assertThatThrownBy(() -> new TimetableRealtimeUpdates("v1", false, List.of(UPDATE), List.of(), "OVERLAY_OFF"))
			.hasMessage("unavailable realtime updates must be empty");
		assertThatThrownBy(() -> new TimetableRealtimeUpdates("v1", false, List.of(), List.of("edge-1"), "OVERLAY_OFF"))
			.hasMessage("unavailable realtime updates must be empty");
		assertThatThrownBy(() -> new TimetableRealtimeUpdates("v1", false, List.of(), List.of(), null))
			.hasMessage("fallbackCode must not be blank");
		assertThatThrownBy(() -> new TimetableRealtimeUpdates("v1", false, List.of(), List.of(), " "))
			.hasMessage("fallbackCode must not be blank");
		assertThatThrownBy(() -> new TimetableRealtimeUpdates("v1", true, null, null))
			.isInstanceOf(NullPointerException.class);
	}

	@Test
	@DisplayName("경로 검색 명령은 기본 제약·환승 한도·피드백 선택 필드를 정규화한다")
	void commandsDefaultConstraintModeClampTransfersAndKeepOptionalFields() {
		var threeArgWheelchair = new SearchRouteCommand("origin", "destination", MobilityType.WHEELCHAIR);
		assertThat(threeArgWheelchair.constraintMode()).isEqualTo(ConstraintMode.STRICT_STEP_FREE);
		assertThat(threeArgWheelchair.maxTransfers()).isEqualTo(1);
		assertThat(threeArgWheelchair.departureTime()).isNull();
		assertThat(threeArgWheelchair.useRealtime()).isFalse();
		var threeArgSenior = new SearchRouteCommand("origin", "destination", MobilityType.SENIOR);
		assertThat(threeArgSenior.constraintMode()).isEqualTo(ConstraintMode.PREFER_STEP_FREE);
		var fourArg = new SearchRouteCommand(
			"origin", "destination", MobilityType.SENIOR, ConstraintMode.ALLOW_WITH_WARNINGS);
		assertThat(fourArg.constraintMode()).isEqualTo(ConstraintMode.ALLOW_WITH_WARNINGS);
		assertThat(fourArg.maxTransfers()).isEqualTo(1);
		var fiveArg = new SearchRouteCommand(
			"origin", "destination", MobilityType.SENIOR, ConstraintMode.PREFER_STEP_FREE, -3);
		assertThat(fiveArg.maxTransfers()).isZero();
		var nullConstraint = new SearchRouteCommand(
			"origin", "destination", MobilityType.WHEELCHAIR, null, 2);
		assertThat(nullConstraint.constraintMode()).isEqualTo(ConstraintMode.STRICT_STEP_FREE);
		assertThat(nullConstraint.maxTransfers()).isEqualTo(2);

		var internal = new SearchInternalRouteCommand("station", "from", "to", MobilityType.STROLLER);
		assertThat(internal.mobilityType()).isEqualTo(MobilityType.STROLLER);

		var shortFeedback = new SubmitRouteFeedbackCommand(
			"route-1", "user-1", RouteFeedbackRating.HELPFUL, "좋아요");
		assertThat(shortFeedback.itineraryId()).isEmpty();
		assertThat(shortFeedback.etaOffsetBucket()).isEqualTo(RouteEtaOffsetBucket.NOT_PROVIDED);
		assertThat(shortFeedback.etaFeedbackOptedIn()).isFalse();
		var fullFeedback = new SubmitRouteFeedbackCommand(
			"route-1", "user-1", RouteFeedbackRating.NOT_HELPFUL, "아쉬워요", "itinerary-1",
			MobilityType.WHEELCHAIR, ConstraintMode.STRICT_STEP_FREE, EtaSource.REALTIME,
			RouteEtaOffsetBucket.LATE_1_TO_3_MINUTES, true);
		assertThat(fullFeedback.etaFeedbackOptedIn()).isTrue();
	}

	@Test
	@DisplayName("LoadTransitMasterPort 기본 메서드는 미지원 조회를 거부하고 식별자 조회를 필터링한다")
	void loadTransitMasterPortDefaultsFilterAndRejectUnsupportedLookups() {
		var port = new MinimalTransitMasterPort();
		assertThat(port.loadStation("station-1")).isPresent();
		assertThat(port.loadStation("missing")).isEmpty();
		assertThat(port.loadAccessibilityFacility("facility-1")).isPresent();
		assertThat(port.loadAccessibilityFacility("missing")).isEmpty();
		assertThatThrownBy(port::loadStationLayoutSources)
			.isInstanceOf(UnsupportedOperationException.class)
			.hasMessage("Station layout source loading is not implemented.");
		assertThatThrownBy(port::loadSimplifiedStationLayouts)
			.isInstanceOf(UnsupportedOperationException.class)
			.hasMessage("Simplified station layout loading is not implemented.");
		assertThatThrownBy(port::loadRouteNodes)
			.isInstanceOf(UnsupportedOperationException.class)
			.hasMessage("Route node loading is not implemented.");
		assertThatThrownBy(port::loadRouteEdges)
			.isInstanceOf(UnsupportedOperationException.class)
			.hasMessage("Route edge loading is not implemented.");
	}

	private static TimetableRealtimeQuery query() {
		return new TimetableRealtimeQuery("station-1", "line-1", READY_AT, List.of(DEPARTURE));
	}

	private static RouteSearchResult result() {
		return new RouteSearchResult(
			"route-1", "origin", "출발역", "destination", "도착역",
			MobilityType.SENIOR, RouteSearchStatus.FOUND, "line-1", "1호선", 0,
			List.of(), List.of(), List.of(), java.time.LocalDateTime.of(2026, 7, 1, 9, 0)
		);
	}

	private static final class StubUseCase implements RouteSearchUseCase {

		@Override
		public RouteSearchResult searchRoute(SearchRouteCommand command) {
			return result();
		}

		@Override
		public List<RouteSearchResult> searchRouteAlternatives(SearchRouteCommand command, int alternativeCount) {
			return List.of(result());
		}

		@Override
		public InternalRouteResult searchInternalRoute(SearchInternalRouteCommand command) {
			return null;
		}

		@Override
		public RouteSearchResult getRouteSearch(String routeSearchId) {
			return null;
		}

		@Override
		public RouteRefreshResult refreshRoute(String routeSearchId) {
			return null;
		}

		@Override
		public RouteFeedback submitRouteFeedback(SubmitRouteFeedbackCommand command) {
			return null;
		}
	}

	private static final class MinimalTransitMasterPort implements LoadTransitMasterPort {

		private static final Station STATION = new Station(
			"station-1", "출발역", "Origin", "수도권",
			BigDecimal.ONE, BigDecimal.ONE, com.easysubway.transit.domain.DataQualityLevel.LEVEL_1,
			DataSourceType.OFFICIAL_FILE, LocalDate.of(2026, 7, 1), true);

		private static final AccessibilityFacility FACILITY = new AccessibilityFacility(
			"facility-1", "station-1", "exit-1", AccessibilityFacilityType.ELEVATOR, "엘리베이터",
			"1층", "2층", BigDecimal.ONE, BigDecimal.ONE, "설명",
			AccessibilityFacilityStatus.NORMAL, DataConfidenceLevel.HIGH,
			DataSourceType.OFFICIAL_FILE, LocalDate.of(2026, 7, 1));

		@Override
		public List<TransitOperator> loadOperators() {
			return List.of();
		}

		@Override
		public List<SubwayLine> loadLines() {
			return List.of();
		}

		@Override
		public List<Station> loadStations() {
			return List.of(STATION);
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
			return List.of(FACILITY);
		}
	}
}
