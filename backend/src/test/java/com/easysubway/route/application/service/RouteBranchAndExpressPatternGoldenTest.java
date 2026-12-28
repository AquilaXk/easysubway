package com.easysubway.route.application.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.journey.application.JourneyProfileResourcePolicy.ProfilePlanningLimits;
import com.easysubway.journey.application.JourneyRaptorPruningInventoryV1;
import com.easysubway.journey.application.JourneyRaptorQuery;
import com.easysubway.journey.application.JourneyRequest;
import com.easysubway.journey.application.StationTimetableIndex;
import com.easysubway.journey.application.StationTimetableSearchService;
import com.easysubway.journey.application.StationTimetableSearchService.Departure;
import com.easysubway.journey.application.StationTimetableSearchService.DirectionGroup;
import com.easysubway.journey.application.StationTimetableSearchService.SearchRequest;
import com.easysubway.journey.application.StationTimetableSearchService.Selector;
import com.easysubway.journey.application.StationTimetableSearchService.SourceIdentity;
import com.easysubway.journey.application.StationTimetableSnapshotPort.StationLine;
import com.easysubway.journey.application.StationTimetableSnapshotPort.StationTimetableSnapshot;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeUpdate;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeUpdates;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteAccessData;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteTimetable;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.ServiceCalendar;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitRoute;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitStopTime;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitTrip;
import com.easysubway.route.application.service.RaptorTimetableModels.JourneyDepartureProfilePoint;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyItinerary;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyRideProjection;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyStopProjection;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneOffset;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

/**
 * 수도권 실데이터 번들({@link CapitalRealDerivedFixture}, 평일 2026-10-06)과 통과 행(pickup=1, dropOff=1)
 * 시간표 기준으로 분기·급행 패턴 노선의 경로 탐색(DepartAt·DepartBetween·ArriveBy·실시간 오버레이)과
 * 역 시간표 방향 분리에 반대 방향·타 분기·급행 미정차 열차가 섞이지 않음을 고정한다.
 */
@DisplayName("분기·급행 패턴 노선 골든 회귀 (경의중앙선·9호선·1호선·급행 미정차역)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class RouteBranchAndExpressPatternGoldenTest {

	private static final String REQUEST_ID = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
	private static final LocalDate SERVICE_DATE = CapitalRealDerivedFixture.SERVICE_DATE;
	private static final ZoneOffset KST = ZoneOffset.ofHours(9);
	private static final ProfilePlanningLimits PROFILE_LIMITS =
		new ProfilePlanningLimits(2_000_000, 64, 64, 128);

	// 노선 ID (capital-weekday-v1.json.gz provenance 기준)
	private static final String LINE_1 = "line-472a81add377";
	private static final String LINE_9 = "line-f0e747248a31";
	private static final String LINE_GYEONGUI_JUNGANG = "line-6e39be0cb6e2";

	// 경의중앙선 가좌 분기 역 ID
	private static final String GJ_MUNSAN = "station-37bb34da88b6";
	private static final String GJ_SUSAEK = "station-c4588e81ff85";
	private static final String GJ_DMC = "station-f6474f3aa572";
	private static final String GJ_GAJWA = "station-3117a2e7c7c5";
	private static final String GJ_SINCHON = "station-d6935359840d";
	private static final String GJ_SEOUL = "station-2af75c3d707b";
	private static final String GJ_HONGIK_UNIV = "station-0f50a307ac33";
	private static final String GJ_SEOGANG_UNIV = "station-cb6ebb44bfaa";
	private static final String GJ_GONGDEOK = "station-239460025840";
	private static final String GJ_YONGSAN = "station-8aa315864466";
	private static final String GJ_YONGMUN = "station-bd720ededdd3";

	// 9호선 급행·완행 및 급행 미정차 역 ID
	private static final String L9_GAEHWA = "station-2822d957f4b1";
	private static final String L9_GIMPO_AIRPORT = "station-1f38f0831cb1";
	private static final String L9_AIRPORT_MARKET = "station-be7467404d16";
	private static final String L9_SINBANGHWA = "station-8509d44bd570";
	private static final String L9_MAGONGNARU = "station-db4c1121869d";
	private static final String L9_YANGCHEON_HYANGGYO = "station-5e67c1dbe6ce";
	private static final String L9_GAYANG = "station-998660561ce9";
	private static final String L9_YEOMCHANG = "station-9dd82aab76c9";
	private static final String L9_DANGSAN = "station-83e71295d9e9";
	private static final String L9_NATIONAL_ASSEMBLY = "station-9dc26a1622bb";
	private static final String L9_YEOUIDO = "station-b2cbb36a5868";
	private static final String L9_SAETGANG = "station-c98162ac99c4";
	private static final String L9_NORYANGJIN = "station-3abacea8104e";
	private static final String L9_DONGJAK = "station-e95f8616788c";
	private static final String L9_EXPRESS_BUS_TERMINAL = "station-18a5f1c674d8";
	private static final String L9_VHS_MEDICAL_CENTER = "station-ffc95b468180";

	private static final List<String> L9_EXPRESS_STOPS_GIMPO_TO_EBT = List.of(
		L9_GIMPO_AIRPORT, L9_MAGONGNARU, L9_GAYANG, L9_YEOMCHANG,
		L9_DANGSAN, L9_YEOUIDO, L9_NORYANGJIN, L9_DONGJAK, L9_EXPRESS_BUS_TERMINAL);

	private static final Set<String> L9_SKIPPED_STOPS_BETWEEN_GIMPO_AND_EBT = Set.of(
		L9_AIRPORT_MARKET, L9_SINBANGHWA, L9_YANGCHEON_HYANGGYO,
		"station-b02fea51ac91", "station-0d7d2b65a0b8", "station-b50d2a360327", "station-28df1efa11e4",
		L9_NATIONAL_ASSEMBLY, L9_SAETGANG, "station-2a6b08a0a383", "station-e814517ade89",
		"station-e9eb3bce0dfa", "station-8b49fca3d8a2");

	// 1호선 구로·금천구청·병점 분기 역 ID
	private static final String L1_YEONGDEUNGPO = "station-8eab46dc30c9";
	private static final String L1_SINDORIM = "station-6a5e08288b46";
	private static final String L1_GURO = "station-28102e7fc597";
	private static final String L1_GUIL = "station-28621b3a4334";
	private static final String L1_INCHEON = "station-be476fd82950";
	private static final String L1_GASAN_DIGITAL_COMPLEX = "station-8ca66fbf8f8b";
	private static final String L1_DOKSAN = "station-35ecacd67635";
	private static final String L1_GEUMCHEON_GU_OFFICE = "station-51f9f0ba5718";
	private static final String L1_SEOKSU = "station-1b01fb6d3b96";
	private static final String L1_GWANGMYEONG = "station-b9590e0769c3";
	private static final String L1_SUWON = "station-86fdc698524b";
	private static final String L1_SERYU = "station-ea8992f5d538";
	private static final String L1_BYEONGJEOM = "station-7a13ff168b6d";
	private static final String L1_SEODONGTAN = "station-94e5d8904e1a";
	private static final String L1_SEMA = "station-a4c00592ed42";
	private static final String L1_SINCHANG = "station-2aebde033215";

	private final RouteTimetableRaptorPlanner planner = new RouteTimetableRaptorPlanner();
	private final ReverseTimetableRaptorPlanner reversePlanner = new ReverseTimetableRaptorPlanner();

	private RouteTimetable capitalTimetable;
	private RaptorCompiledTimetable compiledCapital;
	private StationTimetableSearchService stationTimetableService;

	@BeforeAll
	void setUpCapitalTimetable() {
		capitalTimetable = CapitalRealDerivedFixture.load();
		compiledCapital = planner.compile(capitalTimetable);
		Set<StationLine> canonicalStationLines = new LinkedHashSet<>();
		for (TransitStopTime stop : capitalTimetable.transitStopTimes()) {
			canonicalStationLines.add(new StationLine(stop.stationId(), stop.lineId()));
		}
		var snapshot = new StationTimetableSnapshot(
			new SourceIdentity(
				CapitalRealDerivedFixture.SOURCE_BUNDLE_ID,
				CapitalRealDerivedFixture.SOURCE_TIMETABLE_SHA256,
				"sha256:" + "0".repeat(64),
				"0".repeat(64),
				"1".repeat(64),
				"2".repeat(64),
				Instant.parse("2026-10-10T00:00:00Z")),
			StationTimetableIndex.of(capitalTimetable),
			canonicalStationLines);
		stationTimetableService = new StationTimetableSearchService(
			() -> snapshot,
			Clock.fixed(Instant.parse("2026-10-05T15:00:00Z"), ZoneOffset.UTC));
	}

	// =========================================================================
	// 1. 경의중앙선 분기 (가좌 -> 서울역 / 가좌 -> 용문 / 반대 방향 문산)
	// =========================================================================

	@Test
	@DisplayName("경의중앙선 가좌→서울역 분기 경로(DepartAt·DepartBetween·ArriveBy)에 용문 방면·반대 방향 열차가 섞이지 않는다")
	void gyeonguiJungangGajwaToSeoulBranchExcludesYongmunAndReverseDirectionTrains() {
		List<JourneyItinerary> morning735 = searchDepartAt(GJ_GAJWA, GJ_SEOUL, kst(7, 35, 0), 0, false);
		assertThat(morning735).isNotEmpty();
		JourneyRideProjection ride735 = singleRide(morning735.getFirst());
		assertThat(ride735.lineId()).isEqualTo(LINE_GYEONGUI_JUNGANG);
		assertThat(ride735.tripId()).isEqualTo("kk-i4108-w-deba8544eae1");
		assertThat(ride735.directionStationId()).isEqualTo(GJ_SEOUL);
		assertThat(ride735.plannedDepartureTime()).isEqualTo(kst(7, 37, 0));
		assertThat(ride735.plannedArrivalTime()).isEqualTo(kst(7, 46, 0));
		assertThat(stopIds(ride735)).containsExactly(GJ_GAJWA, GJ_SINCHON, GJ_SEOUL);

		List<JourneyItinerary> morning800 = searchDepartAt(GJ_GAJWA, GJ_SEOUL, kst(8, 0, 0), 3, false);
		assertThat(morning800).isNotEmpty();
		JourneyRideProjection ride800 = singleRide(morning800.getFirst());
		assertThat(ride800.tripId()).isEqualTo("kk-i4108-w-e7eb88289113");
		assertThat(ride800.plannedDepartureTime()).isEqualTo(kst(8, 13, 0));
		assertThat(ride800.plannedArrivalTime()).isEqualTo(kst(8, 22, 0));
		assertThat(stopIds(ride800)).containsExactly(GJ_GAJWA, GJ_SINCHON, GJ_SEOUL);

		List<JourneyDepartureProfilePoint> profile = searchDepartBetween(
			GJ_GAJWA, GJ_SEOUL, kst(7, 30, 0), kst(9, 0, 0), 0);
		assertThat(profile).isNotEmpty();
		List<JourneyItinerary> profileItineraries = profile.stream()
			.flatMap(point -> point.itineraries().stream())
			.toList();
		assertThat(profileItineraries).isNotEmpty().allSatisfy(itinerary -> {
			JourneyRideProjection ride = singleRide(itinerary);
			assertThat(ride.lineId()).isEqualTo(LINE_GYEONGUI_JUNGANG);
			assertThat(ride.directionStationId()).isEqualTo(GJ_SEOUL);
			assertThat(stopIds(ride))
				.containsExactly(GJ_GAJWA, GJ_SINCHON, GJ_SEOUL)
				.doesNotContain(GJ_HONGIK_UNIV, GJ_YONGMUN, GJ_DMC, GJ_MUNSAN);
		});

		ReverseTimetableRaptorPlanner.Result arriveBy = searchArriveBy(
			GJ_GAJWA, GJ_SEOUL, LocalTime.of(7, 30), LocalTime.of(8, 30), 0);
		assertThat(arriveBy.outcome()).isEqualTo(ReverseTimetableRaptorPlanner.Outcome.FOUND);
		assertThat(arriveBy.itineraries()).isNotEmpty().allSatisfy(itinerary -> {
			JourneyRideProjection ride = singleRide(itinerary);
			assertThat(ride.directionStationId()).isEqualTo(GJ_SEOUL);
			assertThat(stopIds(ride)).containsExactly(GJ_GAJWA, GJ_SINCHON, GJ_SEOUL);
		});
	}

	@Test
	@DisplayName("경의중앙선 가좌→용문 분기 경로(DepartAt·DepartBetween·ArriveBy)에 서울역 방면·반대 방향 열차가 섞이지 않는다")
	void gyeonguiJungangGajwaToYongmunBranchExcludesSeoulAndReverseDirectionTrains() {
		List<JourneyItinerary> morning735 = searchDepartAt(GJ_GAJWA, GJ_YONGMUN, kst(7, 35, 0), 0, false);
		assertThat(morning735).isNotEmpty();
		JourneyRideProjection ride735 = singleRide(morning735.getFirst());
		assertThat(ride735.lineId()).isEqualTo(LINE_GYEONGUI_JUNGANG);
		assertThat(ride735.tripId()).isEqualTo("kk-i4108-w-b6f3341ce125");
		assertThat(ride735.directionStationId()).isEqualTo(GJ_YONGMUN);
		assertThat(ride735.plannedDepartureTime()).isEqualTo(kst(7, 40, 30));
		assertThat(ride735.plannedArrivalTime()).isEqualTo(kst(9, 31, 30));
		assertThat(stopIds(ride735))
			.hasSize(33)
			.startsWith(GJ_GAJWA, GJ_HONGIK_UNIV, GJ_SEOGANG_UNIV, GJ_GONGDEOK)
			.endsWith(GJ_YONGMUN)
			.doesNotContain(GJ_SINCHON, GJ_SEOUL, GJ_DMC, GJ_MUNSAN);

		List<JourneyItinerary> morning800 = searchDepartAt(GJ_GAJWA, GJ_YONGMUN, kst(8, 0, 0), 0, false);
		assertThat(morning800).isNotEmpty();
		JourneyRideProjection ride800 = singleRide(morning800.getFirst());
		assertThat(ride800.tripId()).isEqualTo("kk-i4108-w-0b192e298e97");
		assertThat(ride800.plannedDepartureTime()).isEqualTo(kst(8, 16, 0));
		assertThat(ride800.plannedArrivalTime()).isEqualTo(kst(10, 7, 30));

		List<JourneyDepartureProfilePoint> profile = searchDepartBetween(
			GJ_GAJWA, GJ_YONGMUN, kst(7, 30, 0), kst(9, 0, 0), 0);
		assertThat(profile).isNotEmpty();
		assertThat(profile.stream().flatMap(point -> point.itineraries().stream()).toList())
			.isNotEmpty()
			.allSatisfy(itinerary -> {
				JourneyRideProjection ride = singleRide(itinerary);
				assertThat(ride.lineId()).isEqualTo(LINE_GYEONGUI_JUNGANG);
				assertThat(stopIds(ride))
					.startsWith(GJ_GAJWA, GJ_HONGIK_UNIV)
					.endsWith(GJ_YONGMUN)
					.doesNotContain(GJ_SINCHON, GJ_SEOUL, GJ_DMC, GJ_MUNSAN);
			});

		ReverseTimetableRaptorPlanner.Result arriveBy = searchArriveBy(
			GJ_GAJWA, GJ_YONGMUN, LocalTime.of(7, 30), LocalTime.of(10, 30), 0);
		assertThat(arriveBy.outcome()).isEqualTo(ReverseTimetableRaptorPlanner.Outcome.FOUND);
		assertThat(arriveBy.itineraries()).isNotEmpty().allSatisfy(itinerary -> {
			JourneyRideProjection ride = singleRide(itinerary);
			assertThat(stopIds(ride))
				.startsWith(GJ_GAJWA, GJ_HONGIK_UNIV)
				.endsWith(GJ_YONGMUN)
				.doesNotContain(GJ_SINCHON, GJ_SEOUL, GJ_DMC, GJ_MUNSAN);
		});
	}

	@Test
	@DisplayName("경의중앙선 서울역→가좌·신촌→디지털미디어시티 상행과 가좌 역 시간표가 3개 방향을 섞지 않고 분리한다")
	void gyeonguiJungangReverseDirectionAndGajwaStationTimetableSeparateThreeDirections() {
		List<JourneyItinerary> seoulToGajwa = searchDepartAt(GJ_SEOUL, GJ_GAJWA, kst(8, 0, 0), 0, false);
		assertThat(seoulToGajwa).isNotEmpty();
		JourneyRideProjection toGajwaRide = singleRide(seoulToGajwa.getFirst());
		assertThat(toGajwaRide.lineId()).isEqualTo(LINE_GYEONGUI_JUNGANG);
		assertThat(toGajwaRide.tripId()).isEqualTo("kk-i4108-w-b74ead87954b");
		assertThat(toGajwaRide.directionStationId()).isEqualTo(GJ_MUNSAN);
		assertThat(toGajwaRide.plannedDepartureTime()).isEqualTo(kst(8, 12, 0));
		assertThat(toGajwaRide.plannedArrivalTime()).isEqualTo(kst(8, 21, 0));
		assertThat(stopIds(toGajwaRide))
			.containsExactly(GJ_SEOUL, GJ_SINCHON, GJ_GAJWA)
			.doesNotContain(GJ_HONGIK_UNIV, GJ_YONGMUN);

		List<JourneyItinerary> sinchonToDmc = searchDepartAt(GJ_SINCHON, GJ_DMC, kst(8, 0, 0), 0, false);
		assertThat(sinchonToDmc).isNotEmpty();
		JourneyRideProjection toDmcRide = singleRide(sinchonToDmc.getFirst());
		assertThat(toDmcRide.lineId()).isEqualTo(LINE_GYEONGUI_JUNGANG);
		assertThat(toDmcRide.tripId()).isEqualTo("kk-i4108-w-06776f4eb61a");
		assertThat(toDmcRide.directionStationId()).isEqualTo(GJ_MUNSAN);
		assertThat(toDmcRide.plannedDepartureTime()).isEqualTo(kst(8, 4, 0));
		assertThat(toDmcRide.plannedArrivalTime()).isEqualTo(kst(8, 10, 0));
		assertThat(stopIds(toDmcRide))
			.containsExactly(GJ_SINCHON, GJ_GAJWA, GJ_DMC)
			.doesNotContain(GJ_HONGIK_UNIV, GJ_YONGMUN, GJ_SEOUL);

		var timetableResult = stationTimetableService.search(new SearchRequest(
			GJ_GAJWA, LINE_GYEONGUI_JUNGANG, new Selector.ServiceDateSelector(SERVICE_DATE)));
		Map<String, DirectionGroup> groups = timetableResult.directionGroups().stream()
			.collect(Collectors.toMap(DirectionGroup::nextStationId, g -> g));
		assertThat(groups.keySet()).containsExactlyInAnyOrder(GJ_DMC, GJ_HONGIK_UNIV, GJ_SINCHON);
		assertThat(groups.get(GJ_SINCHON).departures())
			.hasSize(21)
			.allSatisfy(dep -> assertThat(dep.terminalStationId()).isEqualTo(GJ_SEOUL));
		assertThat(groups.get(GJ_HONGIK_UNIV).departures())
			.hasSize(79)
			.extracting(Departure::terminalStationId)
			.contains(GJ_YONGMUN, GJ_YONGSAN)
			.doesNotContain(GJ_SEOUL, GJ_MUNSAN);
		assertThat(groups.get(GJ_DMC).departures())
			.hasSize(101)
			.extracting(Departure::terminalStationId)
			.contains(GJ_MUNSAN)
			.doesNotContain(GJ_SEOUL, GJ_YONGMUN);
	}

	// =========================================================================
	// 2. 9호선 급행·완행 (급행 추월, 반대 방향 분리, excludeExpress=true 완행)
	// =========================================================================

	@Test
	@DisplayName("9호선 김포공항↔고속터미널 급행·완행 골든: 급행 추월·반대 방향 분리·급행 제외 완행이 정확하다")
	void line9ExpressAndLocalGoldenCoversBothDirectionsOvertakingAndExcludeExpress() {
		// 하행 08:00: 08:02 급행 선택 (정차역 9개, 미정차역 0개)
		JourneyRideProjection eastboundExpress = singleRide(
			searchDepartAt(L9_GIMPO_AIRPORT, L9_EXPRESS_BUS_TERMINAL, kst(8, 0, 0), 0, false).getFirst());
		assertThat(eastboundExpress.lineId()).isEqualTo(LINE_9);
		assertThat(eastboundExpress.tripId()).isEqualTo("kc-s1109-w-a8abde3fd8a9");
		assertThat(eastboundExpress.servicePattern()).isEqualTo("EXPRESS");
		assertThat(eastboundExpress.directionStationId()).isEqualTo(L9_VHS_MEDICAL_CENTER);
		assertThat(eastboundExpress.plannedDepartureTime()).isEqualTo(kst(8, 2, 0));
		assertThat(eastboundExpress.plannedArrivalTime()).isEqualTo(kst(8, 35, 0));
		assertThat(stopIds(eastboundExpress))
			.containsExactlyElementsOf(L9_EXPRESS_STOPS_GIMPO_TO_EBT)
			.doesNotContainAnyElementsOf(L9_SKIPPED_STOPS_BETWEEN_GIMPO_AND_EBT)
			.doesNotContain(L9_GAEHWA);

		// 하행 08:01:30 (승차여유 60s -> 08:02:30): 08:03 완행(08:53 도착) 대신 추월하는 08:08 급행(08:42 도착) 선택
		JourneyRideProjection overtakingExpress = singleRide(
			searchDepartAt(L9_GIMPO_AIRPORT, L9_EXPRESS_BUS_TERMINAL, kst(8, 1, 30), 0, false).getFirst());
		assertThat(overtakingExpress.tripId()).isEqualTo("kc-s1109-w-2daec071ccca");
		assertThat(overtakingExpress.servicePattern()).isEqualTo("EXPRESS");
		assertThat(overtakingExpress.plannedDepartureTime()).isEqualTo(kst(8, 8, 0));
		assertThat(overtakingExpress.plannedArrivalTime()).isEqualTo(kst(8, 42, 0));

		// 하행 08:01:30 excludeExpress=true: 급행을 배제하고 08:03 완행(08:53 도착, 22개 정차역) 선택
		List<JourneyItinerary> eastboundLocalOnly = searchDepartAt(
			L9_GIMPO_AIRPORT, L9_EXPRESS_BUS_TERMINAL, kst(8, 1, 30), 0, true);
		assertThat(eastboundLocalOnly).isNotEmpty().allSatisfy(it ->
			assertThat(singleRide(it).servicePattern()).isEqualTo("LOCAL"));
		JourneyRideProjection eastboundLocal = singleRide(eastboundLocalOnly.getFirst());
		assertThat(eastboundLocal.tripId()).isEqualTo("kc-s1109-w-4ded9de14e18");
		assertThat(eastboundLocal.plannedDepartureTime()).isEqualTo(kst(8, 3, 0));
		assertThat(eastboundLocal.plannedArrivalTime()).isEqualTo(kst(8, 53, 0));
		assertThat(stopIds(eastboundLocal))
			.hasSize(22)
			.startsWith(L9_GIMPO_AIRPORT, L9_AIRPORT_MARKET, L9_SINBANGHWA, L9_MAGONGNARU, L9_YANGCHEON_HYANGGYO)
			.contains(L9_NATIONAL_ASSEMBLY, L9_SAETGANG)
			.endsWith(L9_EXPRESS_BUS_TERMINAL);

		// 상행(반대 방향) 고속터미널→김포공항 08:00: 08:01 완행(08:51 도착)을 추월하는 08:08 급행(08:38 도착, 김포공항행) 선택
		JourneyRideProjection westboundExpress = singleRide(
			searchDepartAt(L9_EXPRESS_BUS_TERMINAL, L9_GIMPO_AIRPORT, kst(8, 0, 0), 0, false).getFirst());
		assertThat(westboundExpress.tripId()).isEqualTo("kc-s1109-w-aebfc80b3894");
		assertThat(westboundExpress.servicePattern()).isEqualTo("EXPRESS");
		assertThat(westboundExpress.directionStationId()).isEqualTo(L9_GIMPO_AIRPORT);
		assertThat(westboundExpress.plannedDepartureTime()).isEqualTo(kst(8, 8, 0));
		assertThat(westboundExpress.plannedArrivalTime()).isEqualTo(kst(8, 38, 0));
		assertThat(stopIds(westboundExpress))
			.containsExactlyElementsOf(L9_EXPRESS_STOPS_GIMPO_TO_EBT.reversed())
			.doesNotContainAnyElementsOf(L9_SKIPPED_STOPS_BETWEEN_GIMPO_AND_EBT)
			.doesNotContain(L9_VHS_MEDICAL_CENTER);

		// 상행 excludeExpress=true: 08:01 완행(개화행, 08:51 도착) 선택, 급행 미혼입
		List<JourneyItinerary> westboundLocalOnly = searchDepartAt(
			L9_EXPRESS_BUS_TERMINAL, L9_GIMPO_AIRPORT, kst(8, 0, 0), 0, true);
		assertThat(westboundLocalOnly).isNotEmpty().allSatisfy(it ->
			assertThat(singleRide(it).servicePattern()).isEqualTo("LOCAL"));
		JourneyRideProjection westboundLocal = singleRide(westboundLocalOnly.getFirst());
		assertThat(westboundLocal.tripId()).isEqualTo("kc-s1109-w-4b00ff37664a");
		assertThat(westboundLocal.directionStationId()).isEqualTo(L9_GAEHWA);
		assertThat(westboundLocal.plannedDepartureTime()).isEqualTo(kst(8, 1, 0));
		assertThat(westboundLocal.plannedArrivalTime()).isEqualTo(kst(8, 51, 0));
		assertThat(stopIds(westboundLocal)).hasSize(22).startsWith(L9_EXPRESS_BUS_TERMINAL).endsWith(L9_GIMPO_AIRPORT);

		// DepartBetween 08:00~08:25 프로필: 모든 후보가 중앙보훈병원 방면(개화/김포공항행 반대 방향 미혼입)
		List<JourneyDepartureProfilePoint> profile = searchDepartBetween(
			L9_GIMPO_AIRPORT, L9_EXPRESS_BUS_TERMINAL, kst(8, 0, 0), kst(8, 25, 0), 0);
		assertThat(profile).isNotEmpty();
		List<JourneyRideProjection> profileRides = profile.stream()
			.flatMap(point -> point.itineraries().stream())
			.map(RouteBranchAndExpressPatternGoldenTest::singleRide)
			.toList();
		assertThat(profileRides).isNotEmpty().allSatisfy(ride -> {
			assertThat(ride.lineId()).isEqualTo(LINE_9);
			assertThat(ride.directionStationId()).isEqualTo(L9_VHS_MEDICAL_CENTER);
			assertThat(stopIds(ride)).startsWith(L9_GIMPO_AIRPORT).endsWith(L9_EXPRESS_BUS_TERMINAL);
			if ("EXPRESS".equals(ride.servicePattern())) {
				assertThat(stopIds(ride)).containsExactlyElementsOf(L9_EXPRESS_STOPS_GIMPO_TO_EBT);
			}
		});
		assertThat(profileRides).extracting(JourneyRideProjection::servicePattern).contains("EXPRESS");
	}

	// =========================================================================
	// 3. 1호선 분기 (구로 경인/경부, 금천구청 광명 셔틀, 병점 서동탄/신창)
	// =========================================================================

	@Test
	@DisplayName("1호선 구로·금천구청 분기 경로(인천·수원·광명)에 타 분기·반대 방향 열차가 섞이지 않는다")
	void line1GuroAndGeumcheonBranchesExcludeCrossBranchAndReverseDirectionTrains() {
		// 구로 -> 인천 (경인선 지선: 구일 경유, 경부선 가산디지털단지·수원 및 상행 신도림 미경유)
		JourneyRideProjection toIncheon = singleRide(
			searchDepartAt(L1_GURO, L1_INCHEON, kst(8, 0, 0), 0, false).getFirst());
		assertThat(toIncheon.lineId()).isEqualTo(LINE_1);
		assertThat(toIncheon.tripId()).isEqualTo("kc-s1101-w-ddf7ec776b9c");
		assertThat(toIncheon.directionStationId()).isEqualTo(L1_INCHEON);
		assertThat(toIncheon.plannedDepartureTime()).isEqualTo(kst(8, 4, 0));
		assertThat(toIncheon.plannedArrivalTime()).isEqualTo(kst(8, 52, 0));
		assertThat(stopIds(toIncheon))
			.hasSize(21)
			.startsWith(L1_GURO, L1_GUIL)
			.endsWith(L1_INCHEON)
			.doesNotContain(L1_GASAN_DIGITAL_COMPLEX, L1_GWANGMYEONG, L1_SUWON, L1_SINDORIM);

		List<JourneyDepartureProfilePoint> incheonProfile = searchDepartBetween(
			L1_GURO, L1_INCHEON, kst(8, 0, 0), kst(8, 30, 0), 0);
		assertThat(incheonProfile).isNotEmpty();
		assertThat(incheonProfile.stream().flatMap(p -> p.itineraries().stream()).toList())
			.isNotEmpty()
			.allSatisfy(it -> {
				JourneyRideProjection ride = singleRide(it);
				assertThat(stopIds(ride))
					.startsWith(L1_GURO, L1_GUIL)
					.endsWith(L1_INCHEON)
					.doesNotContain(L1_GASAN_DIGITAL_COMPLEX, L1_SINDORIM, L1_GWANGMYEONG);
			});

		// 구로 -> 수원 (경부선 본선: 가산디지털단지 경유, 경인선 구일·광명 셔틀·상행 신도림 미경유)
		JourneyRideProjection toSuwon = singleRide(
			searchDepartAt(L1_GURO, L1_SUWON, kst(8, 0, 0), 0, false).getFirst());
		assertThat(toSuwon.tripId()).isEqualTo("kc-s1101-w-8836bafa138e");
		assertThat(toSuwon.directionStationId()).isEqualTo(L1_SINCHANG);
		assertThat(toSuwon.plannedDepartureTime()).isEqualTo(kst(8, 9, 0));
		assertThat(toSuwon.plannedArrivalTime()).isEqualTo(kst(8, 55, 0));
		assertThat(stopIds(toSuwon))
			.hasSize(15)
			.startsWith(L1_GURO, L1_GASAN_DIGITAL_COMPLEX, L1_DOKSAN, L1_GEUMCHEON_GU_OFFICE)
			.endsWith(L1_SUWON)
			.doesNotContain(L1_GUIL, L1_INCHEON, L1_GWANGMYEONG, L1_SINDORIM);

		// 영등포 -> 광명 (금천구청 광명 셔틀 지선)
		JourneyRideProjection toGwangmyeong = singleRide(
			searchDepartAt(L1_YEONGDEUNGPO, L1_GWANGMYEONG, kst(8, 0, 0), 0, false).getFirst());
		assertThat(toGwangmyeong.tripId()).isEqualTo("kc-s1101-w-67d1ab178f84");
		assertThat(toGwangmyeong.directionStationId()).isEqualTo(L1_GWANGMYEONG);
		assertThat(toGwangmyeong.plannedDepartureTime()).isEqualTo(kst(8, 27, 0));
		assertThat(toGwangmyeong.plannedArrivalTime()).isEqualTo(kst(8, 47, 0));
		assertThat(stopIds(toGwangmyeong)).containsExactly(
			L1_YEONGDEUNGPO, L1_SINDORIM, L1_GURO, L1_GASAN_DIGITAL_COMPLEX,
			L1_DOKSAN, L1_GEUMCHEON_GU_OFFICE, L1_GWANGMYEONG);

		ReverseTimetableRaptorPlanner.Result arriveGwangmyeong = searchArriveBy(
			L1_YEONGDEUNGPO, L1_GWANGMYEONG, LocalTime.of(8, 0), LocalTime.of(9, 0), 0);
		assertThat(arriveGwangmyeong.outcome()).isEqualTo(ReverseTimetableRaptorPlanner.Outcome.FOUND);
		assertThat(arriveGwangmyeong.itineraries()).isNotEmpty().allSatisfy(it -> {
			JourneyRideProjection ride = singleRide(it);
			assertThat(ride.directionStationId()).isEqualTo(L1_GWANGMYEONG);
			assertThat(stopIds(ride)).endsWith(L1_GEUMCHEON_GU_OFFICE, L1_GWANGMYEONG)
				.doesNotContain(L1_GUIL, L1_SUWON, L1_SEODONGTAN);
		});
	}

	@Test
	@DisplayName("1호선 병점 분기(서동탄·신창) 경로와 구로·병점 역 시간표가 분기·반대 방향을 섞지 않는다")
	void line1ByeongjeomBranchAndStationTimetablesSeparateBranchesAndReverseDirection() {
		// 구로 -> 서동탄 (병점 -> 서동탄 지선, 세마/신창 미경유)
		JourneyRideProjection toSeodongtan = singleRide(
			searchDepartAt(L1_GURO, L1_SEODONGTAN, kst(8, 0, 0), 0, false).getFirst());
		assertThat(toSeodongtan.tripId()).isEqualTo("kc-s1101-w-eab71ac71366");
		assertThat(toSeodongtan.directionStationId()).isEqualTo(L1_SEODONGTAN);
		assertThat(toSeodongtan.plannedDepartureTime()).isEqualTo(kst(8, 21, 0));
		assertThat(toSeodongtan.plannedArrivalTime()).isEqualTo(kst(9, 19, 0));
		assertThat(stopIds(toSeodongtan))
			.hasSize(18)
			.startsWith(L1_GURO, L1_GASAN_DIGITAL_COMPLEX)
			.endsWith(L1_BYEONGJEOM, L1_SEODONGTAN)
			.doesNotContain(L1_SEMA, L1_SINCHANG, L1_GUIL, L1_SINDORIM);

		// 구로 -> 신창 (병점 -> 세마 본선, 서동탄 미경유)
		JourneyRideProjection toSinchang = singleRide(
			searchDepartAt(L1_GURO, L1_SINCHANG, kst(8, 0, 0), 0, false).getFirst());
		assertThat(toSinchang.tripId()).isEqualTo("kc-s1101-w-8836bafa138e");
		assertThat(toSinchang.directionStationId()).isEqualTo(L1_SINCHANG);
		assertThat(toSinchang.plannedDepartureTime()).isEqualTo(kst(8, 9, 0));
		assertThat(toSinchang.plannedArrivalTime()).isEqualTo(kst(10, 17, 0));
		assertThat(stopIds(toSinchang))
			.hasSize(36)
			.startsWith(L1_GURO, L1_GASAN_DIGITAL_COMPLEX)
			.containsSubsequence(L1_BYEONGJEOM, L1_SEMA, L1_SINCHANG)
			.doesNotContain(L1_SEODONGTAN, L1_GUIL, L1_SINDORIM);

		// 구로 역 시간표: 상행(신도림)·경부선(가산디지털단지)·경인선(구일) 3그룹 분리
		Map<String, DirectionGroup> guroGroups = stationTimetableService.search(new SearchRequest(
			L1_GURO, LINE_1, new Selector.ServiceDateSelector(SERVICE_DATE))).directionGroups().stream()
			.collect(Collectors.toMap(DirectionGroup::nextStationId, g -> g));
		assertThat(guroGroups.keySet()).containsExactlyInAnyOrder(L1_SINDORIM, L1_GASAN_DIGITAL_COMPLEX, L1_GUIL);
		assertThat(guroGroups.get(L1_SINDORIM).departures())
			.hasSize(238)
			.extracting(Departure::terminalStationId)
			.doesNotContain(L1_INCHEON, L1_SEODONGTAN, L1_SINCHANG, L1_GWANGMYEONG);
		assertThat(guroGroups.get(L1_GASAN_DIGITAL_COMPLEX).departures())
			.hasSize(129)
			.extracting(Departure::terminalStationId)
			.contains(L1_SEODONGTAN, L1_SINCHANG, L1_GWANGMYEONG)
			.doesNotContain(L1_INCHEON);
		assertThat(guroGroups.get(L1_GUIL).departures())
			.hasSize(110)
			.extracting(Departure::terminalStationId)
			.contains(L1_INCHEON)
			.doesNotContain(L1_SEODONGTAN, L1_SINCHANG, L1_GWANGMYEONG);

		// 병점 역 시간표: 상행(세류)·경부선(세마)·서동탄 지선(서동탄) 3그룹 분리
		Map<String, DirectionGroup> byeongjeomGroups = stationTimetableService.search(new SearchRequest(
			L1_BYEONGJEOM, LINE_1, new Selector.ServiceDateSelector(SERVICE_DATE))).directionGroups().stream()
			.collect(Collectors.toMap(DirectionGroup::nextStationId, g -> g));
		assertThat(byeongjeomGroups.keySet()).containsExactlyInAnyOrder(L1_SERYU, L1_SEMA, L1_SEODONGTAN);
		assertThat(byeongjeomGroups.get(L1_SERYU).departures()).hasSize(111);
		assertThat(byeongjeomGroups.get(L1_SEMA).departures())
			.hasSize(61)
			.extracting(Departure::terminalStationId)
			.contains(L1_SINCHANG)
			.doesNotContain(L1_SEODONGTAN);
		assertThat(byeongjeomGroups.get(L1_SEODONGTAN).departures())
			.hasSize(50)
			.allSatisfy(dep -> assertThat(dep.terminalStationId()).isEqualTo(L1_SEODONGTAN));
	}

	// =========================================================================
	// 4. 급행 미정차역 (실데이터 9호선 생략 패턴 + pickup=1/dropOff=1 통과 행 패턴)
	// =========================================================================

	@Test
	@DisplayName("9호선 급행 미정차역(도착역·출발역·양단 미정차) 경로와 역 시간표에 급행 열차가 섞이지 않는다")
	void line9ExpressSkippedStationsNeverMixExpressTrainsAcrossQueryModesAndTimetable() {
		// (1) 도착역이 급행 미정차역: 김포공항 -> 양천향교 (08:02 급행 배제, 08:03 완행 선택)
		List<JourneyItinerary> destSkipped = searchDepartAt(L9_GIMPO_AIRPORT, L9_YANGCHEON_HYANGGYO, kst(8, 0, 0), 3, false);
		assertThat(destSkipped).isNotEmpty().allSatisfy(it -> {
			JourneyRideProjection lastRide = lastRide(it);
			assertThat(lastRide.servicePattern()).isEqualTo("LOCAL");
			assertThat(lastRide.toStationId()).isEqualTo(L9_YANGCHEON_HYANGGYO);
		});
		JourneyRideProjection toYangcheon = singleRide(destSkipped.getFirst());
		assertThat(toYangcheon.tripId()).isEqualTo("kc-s1109-w-4ded9de14e18");
		assertThat(toYangcheon.plannedDepartureTime()).isEqualTo(kst(8, 3, 0));
		assertThat(toYangcheon.plannedArrivalTime()).isEqualTo(kst(8, 12, 0));
		assertThat(stopIds(toYangcheon)).containsExactly(
			L9_GIMPO_AIRPORT, L9_AIRPORT_MARKET, L9_SINBANGHWA, L9_MAGONGNARU, L9_YANGCHEON_HYANGGYO);

		assertThat(searchDepartBetween(L9_GIMPO_AIRPORT, L9_YANGCHEON_HYANGGYO, kst(8, 0, 0), kst(8, 25, 0), 0)
			.stream().flatMap(p -> p.itineraries().stream()).toList())
			.isNotEmpty()
			.allSatisfy(it -> assertThat(singleRide(it).servicePattern()).isEqualTo("LOCAL"));

		ReverseTimetableRaptorPlanner.Result arriveYangcheon = searchArriveBy(
			L9_GIMPO_AIRPORT, L9_YANGCHEON_HYANGGYO, LocalTime.of(8, 0), LocalTime.of(8, 30), 0);
		assertThat(arriveYangcheon.outcome()).isEqualTo(ReverseTimetableRaptorPlanner.Outcome.FOUND);
		assertThat(arriveYangcheon.itineraries()).isNotEmpty().allSatisfy(it ->
			assertThat(singleRide(it).servicePattern()).isEqualTo("LOCAL"));

		// (2) 도착역이 급행 미정차역(인접 1구간): 여의도 -> 샛강
		JourneyRideProjection toSaetgang = singleRide(
			searchDepartAt(L9_YEOUIDO, L9_SAETGANG, kst(8, 0, 0), 0, false).getFirst());
		assertThat(toSaetgang.tripId()).isEqualTo("kc-s1109-w-e743d1e4c62d");
		assertThat(toSaetgang.servicePattern()).isEqualTo("LOCAL");
		assertThat(toSaetgang.plannedDepartureTime()).isEqualTo(kst(8, 2, 0));
		assertThat(toSaetgang.plannedArrivalTime()).isEqualTo(kst(8, 4, 0));
		assertThat(stopIds(toSaetgang)).containsExactly(L9_YEOUIDO, L9_SAETGANG);

		// (3) 출발역이 급행 미정차역: 양천향교 -> 고속터미널 (첫 탑승은 반드시 LOCAL)
		List<JourneyItinerary> originSkipped = searchDepartAt(
			L9_YANGCHEON_HYANGGYO, L9_EXPRESS_BUS_TERMINAL, kst(8, 0, 0), 3, false);
		assertThat(originSkipped).isNotEmpty().allSatisfy(it -> {
			JourneyRideProjection firstRide = firstRide(it);
			assertThat(firstRide.fromStationId()).isEqualTo(L9_YANGCHEON_HYANGGYO);
			assertThat(firstRide.servicePattern()).isEqualTo("LOCAL");
		});
		JourneyRideProjection fromYangcheon = singleRide(originSkipped.getFirst());
		assertThat(fromYangcheon.tripId()).isEqualTo("kc-s1109-w-ac77c55875f9");
		assertThat(fromYangcheon.plannedDepartureTime()).isEqualTo(kst(8, 6, 0));
		assertThat(fromYangcheon.plannedArrivalTime()).isEqualTo(kst(8, 47, 0));
		assertThat(stopIds(fromYangcheon)).hasSize(18)
			.startsWith(L9_YANGCHEON_HYANGGYO, L9_GAYANG)
			.endsWith(L9_EXPRESS_BUS_TERMINAL);

		assertThat(searchDepartBetween(L9_YANGCHEON_HYANGGYO, L9_EXPRESS_BUS_TERMINAL, kst(8, 0, 0), kst(8, 25, 0), 0)
			.stream().flatMap(p -> p.itineraries().stream()).toList())
			.isNotEmpty()
			.allSatisfy(it -> assertThat(firstRide(it).servicePattern()).isEqualTo("LOCAL"));

		// (4) 양단 모두 급행 미정차역: 양천향교 -> 샛강
		JourneyRideProjection bothSkipped = singleRide(
			searchDepartAt(L9_YANGCHEON_HYANGGYO, L9_SAETGANG, kst(8, 0, 0), 0, false).getFirst());
		assertThat(bothSkipped.tripId()).isEqualTo("kc-s1109-w-ac77c55875f9");
		assertThat(bothSkipped.servicePattern()).isEqualTo("LOCAL");
		assertThat(bothSkipped.plannedDepartureTime()).isEqualTo(kst(8, 6, 0));
		assertThat(bothSkipped.plannedArrivalTime()).isEqualTo(kst(8, 29, 0));
		assertThat(stopIds(bothSkipped)).hasSize(11)
			.startsWith(L9_YANGCHEON_HYANGGYO, L9_GAYANG)
			.endsWith(L9_YEOUIDO, L9_SAETGANG);

		// (5) 역 시간표: 김포공항은 완행(공항시장)·급행(마곡나루)·상행(개화) 분리, 미정차역(양천향교·샛강)은 EXPRESS 0편
		Map<String, DirectionGroup> gimpoGroups = stationTimetableService.search(new SearchRequest(
			L9_GIMPO_AIRPORT, LINE_9, new Selector.ServiceDateSelector(SERVICE_DATE))).directionGroups().stream()
			.collect(Collectors.toMap(DirectionGroup::nextStationId, g -> g));
		assertThat(gimpoGroups.keySet()).containsExactlyInAnyOrder(L9_GAEHWA, L9_AIRPORT_MARKET, L9_MAGONGNARU);
		assertThat(gimpoGroups.get(L9_GAEHWA).departures())
			.hasSize(124)
			.allSatisfy(dep -> assertThat(dep.servicePattern()).isEqualTo("LOCAL"));
		assertThat(gimpoGroups.get(L9_AIRPORT_MARKET).departures())
			.hasSize(124)
			.allSatisfy(dep -> assertThat(dep.servicePattern()).isEqualTo("LOCAL"));
		assertThat(gimpoGroups.get(L9_MAGONGNARU).departures())
			.hasSize(115)
			.allSatisfy(dep -> {
				assertThat(dep.servicePattern()).isEqualTo("EXPRESS");
				assertThat(dep.terminalStationId()).isEqualTo(L9_VHS_MEDICAL_CENTER);
			});

		for (String skippedStation : List.of(L9_YANGCHEON_HYANGGYO, L9_SAETGANG)) {
			var res = stationTimetableService.search(new SearchRequest(
				skippedStation, LINE_9, new Selector.ServiceDateSelector(SERVICE_DATE)));
			assertThat(res.directionGroups()).hasSize(2).allSatisfy(group -> {
				assertThat(group.departures()).hasSize(125);
				assertThat(group.departures())
					.extracting(Departure::servicePattern)
					.containsOnly("LOCAL");
			});
		}
	}

	@Test
	@DisplayName("통과 행(pickup=1, dropOff=1) 급행 시간표에서 출발·도착 미정차·반대 방향·실시간 단축 시에도 급행이 혼입되지 않는다")
	void passThroughEncodedExpressNeverBoardsOrAlightsAcrossForwardProfileReverseAndRealtime() {
		LocalDate date = LocalDate.of(2026, 7, 6);
		var cal = new ServiceCalendar("daily", true, true, true, true, true, true, true, date, date, "Asia/Seoul");
		var route = new TransitRoute("r-l9", "line-9", "9", "9호선", "", "Asia/Seoul");

		// 정방향: s-a -> s-skip(급행 통과 1,1) -> s-c
		// 급행(exp-fwd)이 완행(loc-fwd)보다 먼저 출발하고 빨리 도착하지만 s-skip을 통과한다.
		// 반대 방향(exp-rev, loc-rev): s-c -> s-skip -> s-a
		var trips = List.of(
			new TransitTrip("exp-fwd", "r-l9", "daily", "s-c", "", "SUBWAY", "EXPRESS", "9001", 0),
			new TransitTrip("loc-fwd", "r-l9", "daily", "s-c", "", "SUBWAY", "LOCAL", "9002", 0),
			new TransitTrip("exp-rev", "r-l9", "daily", "s-a", "", "SUBWAY", "EXPRESS", "9003", 0),
			new TransitTrip("loc-rev", "r-l9", "daily", "s-a", "", "SUBWAY", "LOCAL", "9004", 0));
		var stops = List.of(
			new TransitStopTime("exp-fwd", 1, "s-a", "line-9", 28_860, 28_860, 0, 0),    // 08:01
			new TransitStopTime("exp-fwd", 2, "s-skip", "line-9", 28_980, 28_980, 1, 1), // 08:03 통과
			new TransitStopTime("exp-fwd", 3, "s-c", "line-9", 29_100, 29_100, 0, 0),    // 08:05
			new TransitStopTime("loc-fwd", 1, "s-a", "line-9", 28_920, 28_920, 0, 0),    // 08:02
			new TransitStopTime("loc-fwd", 2, "s-skip", "line-9", 29_160, 29_160, 0, 0), // 08:06 정차
			new TransitStopTime("loc-fwd", 3, "s-c", "line-9", 29_400, 29_400, 0, 0),    // 08:10
			new TransitStopTime("exp-rev", 1, "s-c", "line-9", 28_860, 28_860, 0, 0),    // 08:01 반대 급행
			new TransitStopTime("exp-rev", 2, "s-skip", "line-9", 28_980, 28_980, 1, 1), // 08:03 통과
			new TransitStopTime("exp-rev", 3, "s-a", "line-9", 29_100, 29_100, 0, 0),    // 08:05
			new TransitStopTime("loc-rev", 1, "s-c", "line-9", 28_920, 28_920, 0, 0),    // 08:02 반대 완행
			new TransitStopTime("loc-rev", 2, "s-skip", "line-9", 29_160, 29_160, 0, 0), // 08:06 정차
			new TransitStopTime("loc-rev", 3, "s-a", "line-9", 29_400, 29_400, 0, 0));   // 08:10
		RouteTimetable timetable = new RouteTimetable(
			List.of(cal), List.of(), List.of(route), trips, stops, List.of(), List.of(), null, RouteAccessData.empty());
		RaptorCompiledTimetable compiled = planner.compile(timetable);

		// 실시간 오버레이로 급행을 30초 앞당겨도 통과역에서는 절대 승·하차되지 않는다.
		Instant anchor = date.atTime(8, 0).toInstant(KST);
		RaptorRealtimeOverlay overlay = planner.compileRealtimeOverlay(compiled, new TimetableRealtimeUpdates(
			"rt-skip-test", true, List.of(
				new TimetableRealtimeUpdate("exp-fwd", -30, 0, false, "snap-1", anchor),
				new TimetableRealtimeUpdate("exp-rev", -30, 0, false, "snap-1", anchor)), null));

		// 1) 출발역 미정차 (s-skip -> s-c): DepartAt + 실시간 오버레이 + DepartBetween + ArriveBy
		var originSkipPoint = planner.journeyItineraries(
			departAtQuery("s-skip", "s-c", anchor, 0, false), compiled, overlay).itineraries();
		assertThat(originSkipPoint).singleElement().satisfies(it -> {
			JourneyRideProjection ride = singleRide(it);
			assertThat(ride.tripId()).isEqualTo("loc-fwd");
			assertThat(ride.servicePattern()).isEqualTo("LOCAL");
			assertThat(stopIds(ride)).containsExactly("s-skip", "s-c");
		});
		var originSkipProfile = planner.departureProfile(
			departBetweenQuery("s-skip", "s-c", anchor, anchor.plusSeconds(600), 0),
			compiled, overlay, PROFILE_LIMITS,
			new JourneyProfilePruningObservationAccumulator(REQUEST_ID, JourneyRaptorPruningInventoryV1.FORWARD_RANGE_RAPTOR));
		assertThat(originSkipProfile).isNotEmpty();
		assertThat(originSkipProfile.stream().flatMap(p -> p.itineraries().stream()).toList())
			.isNotEmpty()
			.allSatisfy(it -> assertThat(singleRide(it).tripId()).isEqualTo("loc-fwd"));
		var originSkipReverse = reversePlanner.arriveBy(
			planner.reverseArriveByQuery(
				departAtQuery("s-skip", "s-c", anchor, 0, false), date, 28_800, 29_500),
			compiled, compiled.activeServiceDay(date), overlay, PROFILE_LIMITS);
		assertThat(originSkipReverse.outcome()).isEqualTo(ReverseTimetableRaptorPlanner.Outcome.FOUND);
		assertThat(originSkipReverse.itineraries()).singleElement().satisfies(it ->
			assertThat(singleRide(it).tripId()).isEqualTo("loc-fwd"));

		// 2) 도착역 미정차 (s-a -> s-skip): DepartAt + 실시간 오버레이 + DepartBetween + ArriveBy
		var destSkipPoint = planner.journeyItineraries(
			departAtQuery("s-a", "s-skip", anchor, 0, false), compiled, overlay).itineraries();
		assertThat(destSkipPoint).singleElement().satisfies(it -> {
			JourneyRideProjection ride = singleRide(it);
			assertThat(ride.tripId()).isEqualTo("loc-fwd");
			assertThat(ride.servicePattern()).isEqualTo("LOCAL");
			assertThat(stopIds(ride)).containsExactly("s-a", "s-skip");
		});
		var destSkipProfile = planner.departureProfile(
			departBetweenQuery("s-a", "s-skip", anchor, anchor.plusSeconds(600), 0),
			compiled, overlay, PROFILE_LIMITS,
			new JourneyProfilePruningObservationAccumulator(REQUEST_ID, JourneyRaptorPruningInventoryV1.FORWARD_RANGE_RAPTOR));
		assertThat(destSkipProfile).isNotEmpty();
		assertThat(destSkipProfile.stream().flatMap(p -> p.itineraries().stream()).toList())
			.isNotEmpty()
			.allSatisfy(it -> assertThat(singleRide(it).tripId()).isEqualTo("loc-fwd"));
		var destSkipReverse = reversePlanner.arriveBy(
			planner.reverseArriveByQuery(
				departAtQuery("s-a", "s-skip", anchor, 0, false), date, 28_800, 29_500),
			compiled, compiled.activeServiceDay(date), overlay, PROFILE_LIMITS);
		assertThat(destSkipReverse.outcome()).isEqualTo(ReverseTimetableRaptorPlanner.Outcome.FOUND);
		assertThat(destSkipReverse.itineraries()).singleElement().satisfies(it ->
			assertThat(singleRide(it).tripId()).isEqualTo("loc-fwd"));

		// 3) 급행 정차 구간 (s-a -> s-c): 정방향 급행만 선택, 반대 방향(exp-rev/loc-rev)과 통과역 s-skip 미혼입
		var servedPoint = planner.journeyItineraries(
			departAtQuery("s-a", "s-c", anchor, 0, false), compiled, overlay).itineraries();
		assertThat(servedPoint).singleElement().satisfies(it -> {
			JourneyRideProjection ride = singleRide(it);
			assertThat(ride.tripId()).isEqualTo("exp-fwd");
			assertThat(ride.servicePattern()).isEqualTo("EXPRESS");
			assertThat(stopIds(ride)).containsExactly("s-a", "s-c");
		});
	}

	// =========================================================================
	// 5. 보강 골든 회귀 (분기 이전 출발·상행 프로필/ArriveBy·1호선 역방향/금천구청·미정차 상행/통과행 역방향)
	// =========================================================================

	@Test
	@DisplayName("경의중앙선 분기점 이전 출발(수색→서울역/용문)과 용문→가좌 역방향이 타 분기·반대 방향 열차를 섞지 않는다")
	void gyeonguiJungangPreJunctionAndYongmunReverseExcludeCrossBranchTrains() {
		// DMC에는 공항철도 서울역 직결 열차가 함께 있으므로 경의중앙선 단독 정차역(수색)에서 가좌 분기 통과를 고정한다.
		JourneyRideProjection susaekToSeoul = singleRide(
			searchDepartAt(GJ_SUSAEK, GJ_SEOUL, kst(8, 0, 0), 0, false).getFirst());
		assertThat(susaekToSeoul.lineId()).isEqualTo(LINE_GYEONGUI_JUNGANG);
		assertThat(susaekToSeoul.tripId()).isEqualTo("kk-i4108-w-e7eb88289113");
		assertThat(susaekToSeoul.directionStationId()).isEqualTo(GJ_SEOUL);
		assertThat(susaekToSeoul.plannedDepartureTime()).isEqualTo(kst(8, 8, 30));
		assertThat(susaekToSeoul.plannedArrivalTime()).isEqualTo(kst(8, 22, 0));
		assertThat(stopIds(susaekToSeoul))
			.containsExactly(GJ_SUSAEK, GJ_DMC, GJ_GAJWA, GJ_SINCHON, GJ_SEOUL)
			.doesNotContain(GJ_HONGIK_UNIV, GJ_YONGMUN, GJ_MUNSAN);

		JourneyRideProjection susaekToYongmun = singleRide(
			searchDepartAt(GJ_SUSAEK, GJ_YONGMUN, kst(8, 0, 0), 0, false).getFirst());
		assertThat(susaekToYongmun.lineId()).isEqualTo(LINE_GYEONGUI_JUNGANG);
		assertThat(susaekToYongmun.tripId()).isEqualTo("kk-i4108-w-0b192e298e97");
		assertThat(susaekToYongmun.directionStationId()).isEqualTo(GJ_YONGMUN);
		assertThat(susaekToYongmun.plannedDepartureTime()).isEqualTo(kst(8, 11, 30));
		assertThat(susaekToYongmun.plannedArrivalTime()).isEqualTo(kst(10, 7, 30));
		assertThat(stopIds(susaekToYongmun))
			.hasSize(35)
			.startsWith(GJ_SUSAEK, GJ_DMC, GJ_GAJWA, GJ_HONGIK_UNIV)
			.endsWith(GJ_YONGMUN)
			.doesNotContain(GJ_SINCHON, GJ_SEOUL, GJ_MUNSAN);

		JourneyRideProjection yongmunToGajwa = singleRide(
			searchDepartAt(GJ_YONGMUN, GJ_GAJWA, kst(7, 30, 0), 0, false).getFirst());
		assertThat(yongmunToGajwa.lineId()).isEqualTo(LINE_GYEONGUI_JUNGANG);
		assertThat(yongmunToGajwa.tripId()).isEqualTo("kk-i4108-w-d47060781f3b");
		assertThat(yongmunToGajwa.directionStationId()).isEqualTo(GJ_MUNSAN);
		assertThat(stopIds(yongmunToGajwa))
			.hasSize(33)
			.startsWith(GJ_YONGMUN)
			.containsSubsequence(GJ_HONGIK_UNIV, GJ_GAJWA)
			.endsWith(GJ_GAJWA)
			.doesNotContain(GJ_SINCHON, GJ_SEOUL, GJ_DMC);

		ReverseTimetableRaptorPlanner.Result yongmunArriveBy = searchArriveBy(
			GJ_YONGMUN, GJ_GAJWA, LocalTime.of(7, 30), LocalTime.of(10, 30), 0, false);
		assertThat(yongmunArriveBy.outcome()).isEqualTo(ReverseTimetableRaptorPlanner.Outcome.FOUND);
		assertThat(yongmunArriveBy.itineraries()).isNotEmpty().allSatisfy(itinerary -> {
			JourneyRideProjection ride = singleRide(itinerary);
			assertThat(ride.directionStationId()).isEqualTo(GJ_MUNSAN);
			assertThat(stopIds(ride))
				.startsWith(GJ_YONGMUN)
				.endsWith(GJ_GAJWA)
				.doesNotContain(GJ_SINCHON, GJ_SEOUL, GJ_DMC);
		});
	}

	@Test
	@DisplayName("9호선 상행 DepartBetween과 양방향 ArriveBy·excludeExpress=true가 반대 방향·급행을 섞지 않는다")
	void line9WestboundProfileAndBidirectionalArriveByRespectDirectionAndExcludeExpress() {
		List<JourneyRideProjection> westboundProfile = searchDepartBetween(
			L9_EXPRESS_BUS_TERMINAL, L9_GIMPO_AIRPORT, kst(8, 0, 0), kst(8, 25, 0), 0, false).stream()
			.flatMap(point -> point.itineraries().stream())
			.map(RouteBranchAndExpressPatternGoldenTest::singleRide)
			.toList();
		assertThat(westboundProfile).isNotEmpty().allSatisfy(ride -> {
			assertThat(ride.lineId()).isEqualTo(LINE_9);
			assertThat(ride.directionStationId()).isIn(L9_GAEHWA, L9_GIMPO_AIRPORT);
			assertThat(stopIds(ride)).startsWith(L9_EXPRESS_BUS_TERMINAL).endsWith(L9_GIMPO_AIRPORT);
			if ("EXPRESS".equals(ride.servicePattern())) {
				assertThat(stopIds(ride)).containsExactlyElementsOf(L9_EXPRESS_STOPS_GIMPO_TO_EBT.reversed());
			}
		});
		assertThat(westboundProfile).extracting(JourneyRideProjection::servicePattern).contains("EXPRESS");

		List<JourneyRideProjection> eastboundLocalProfile = searchDepartBetween(
			L9_GIMPO_AIRPORT, L9_EXPRESS_BUS_TERMINAL, kst(8, 0, 0), kst(8, 25, 0), 0, true).stream()
			.flatMap(point -> point.itineraries().stream())
			.map(RouteBranchAndExpressPatternGoldenTest::singleRide)
			.toList();
		assertThat(eastboundLocalProfile).isNotEmpty().allSatisfy(ride -> {
			assertThat(ride.servicePattern()).isEqualTo("LOCAL");
			assertThat(ride.directionStationId()).isEqualTo(L9_VHS_MEDICAL_CENTER);
			assertThat(stopIds(ride)).startsWith(L9_GIMPO_AIRPORT).endsWith(L9_EXPRESS_BUS_TERMINAL);
		});

		ReverseTimetableRaptorPlanner.Result eastboundArriveBy = searchArriveBy(
			L9_GIMPO_AIRPORT, L9_EXPRESS_BUS_TERMINAL, LocalTime.of(8, 0), LocalTime.of(8, 55), 0, false);
		assertThat(eastboundArriveBy.outcome()).isEqualTo(ReverseTimetableRaptorPlanner.Outcome.FOUND);
		List<JourneyRideProjection> eastboundArriveRides = eastboundArriveBy.itineraries().stream()
			.map(RouteBranchAndExpressPatternGoldenTest::singleRide).toList();
		assertThat(eastboundArriveRides).isNotEmpty().allSatisfy(ride -> {
			assertThat(ride.directionStationId()).isEqualTo(L9_VHS_MEDICAL_CENTER);
			if ("EXPRESS".equals(ride.servicePattern())) {
				assertThat(stopIds(ride)).containsExactlyElementsOf(L9_EXPRESS_STOPS_GIMPO_TO_EBT);
			}
		});
		assertThat(eastboundArriveRides).extracting(JourneyRideProjection::servicePattern).contains("EXPRESS");

		ReverseTimetableRaptorPlanner.Result eastboundArriveByLocal = searchArriveBy(
			L9_GIMPO_AIRPORT, L9_EXPRESS_BUS_TERMINAL, LocalTime.of(8, 0), LocalTime.of(8, 55), 0, true);
		assertThat(eastboundArriveByLocal.outcome()).isEqualTo(ReverseTimetableRaptorPlanner.Outcome.FOUND);
		assertThat(eastboundArriveByLocal.itineraries()).isNotEmpty().allSatisfy(it ->
			assertThat(singleRide(it).servicePattern()).isEqualTo("LOCAL"));

		ReverseTimetableRaptorPlanner.Result westboundArriveBy = searchArriveBy(
			L9_EXPRESS_BUS_TERMINAL, L9_GIMPO_AIRPORT, LocalTime.of(8, 0), LocalTime.of(8, 55), 0, false);
		assertThat(westboundArriveBy.outcome()).isEqualTo(ReverseTimetableRaptorPlanner.Outcome.FOUND);
		List<JourneyRideProjection> westboundArriveRides = westboundArriveBy.itineraries().stream()
			.map(RouteBranchAndExpressPatternGoldenTest::singleRide).toList();
		assertThat(westboundArriveRides).isNotEmpty().allSatisfy(ride -> {
			assertThat(ride.directionStationId()).isIn(L9_GAEHWA, L9_GIMPO_AIRPORT);
			if ("EXPRESS".equals(ride.servicePattern())) {
				assertThat(stopIds(ride)).containsExactlyElementsOf(L9_EXPRESS_STOPS_GIMPO_TO_EBT.reversed());
			}
		});
		assertThat(westboundArriveRides).extracting(JourneyRideProjection::servicePattern).contains("EXPRESS");

		ReverseTimetableRaptorPlanner.Result westboundArriveByLocal = searchArriveBy(
			L9_EXPRESS_BUS_TERMINAL, L9_GIMPO_AIRPORT, LocalTime.of(8, 0), LocalTime.of(8, 55), 0, true);
		assertThat(westboundArriveByLocal.outcome()).isEqualTo(ReverseTimetableRaptorPlanner.Outcome.FOUND);
		assertThat(westboundArriveByLocal.itineraries()).isNotEmpty().allSatisfy(it ->
			assertThat(singleRide(it).servicePattern()).isEqualTo("LOCAL"));
	}

	@Test
	@DisplayName("1호선 각 분기 역방향 경로·병점 ArriveBy·금천구청 역 시간표가 타 분기와 반대 방향을 섞지 않는다")
	void line1ReverseBranchesByeongjeomArriveByAndGeumcheonTimetableSeparateBranches() {
		JourneyRideProjection incheonToGuro = singleRide(
			searchDepartAt(L1_INCHEON, L1_GURO, kst(8, 0, 0), 0, false).getFirst());
		assertThat(incheonToGuro.tripId()).isEqualTo("kc-s1101-w-f6965463472f");
		assertThat(stopIds(incheonToGuro))
			.hasSize(21)
			.startsWith(L1_INCHEON)
			.endsWith(L1_GUIL, L1_GURO)
			.doesNotContain(L1_GASAN_DIGITAL_COMPLEX, L1_SUWON, L1_GWANGMYEONG, L1_SEODONGTAN, L1_SINCHANG);

		JourneyRideProjection suwonToGuro = singleRide(
			searchDepartAt(L1_SUWON, L1_GURO, kst(8, 0, 0), 0, false).getFirst());
		assertThat(suwonToGuro.tripId()).isEqualTo("kc-s1101-w-4e9b4df0548a");
		assertThat(stopIds(suwonToGuro))
			.hasSize(15)
			.startsWith(L1_SUWON)
			.endsWith(L1_GASAN_DIGITAL_COMPLEX, L1_GURO)
			.doesNotContain(L1_GUIL, L1_INCHEON, L1_GWANGMYEONG, L1_SEODONGTAN, L1_SINCHANG);

		JourneyRideProjection gwangmyeongToYeongdeungpo = singleRide(
			searchDepartAt(L1_GWANGMYEONG, L1_YEONGDEUNGPO, kst(8, 0, 0), 0, false).getFirst());
		assertThat(gwangmyeongToYeongdeungpo.tripId()).isEqualTo("kc-s1101-w-76a3714d62ff");
		assertThat(stopIds(gwangmyeongToYeongdeungpo)).containsExactly(
			L1_GWANGMYEONG, L1_GEUMCHEON_GU_OFFICE, L1_DOKSAN, L1_GASAN_DIGITAL_COMPLEX,
			L1_GURO, L1_SINDORIM, L1_YEONGDEUNGPO);

		JourneyRideProjection seodongtanToGuro = singleRide(
			searchDepartAt(L1_SEODONGTAN, L1_GURO, kst(8, 0, 0), 0, false).getFirst());
		assertThat(seodongtanToGuro.tripId()).isEqualTo("kc-s1101-w-013dc7a5ca58");
		assertThat(stopIds(seodongtanToGuro))
			.hasSize(18)
			.startsWith(L1_SEODONGTAN, L1_BYEONGJEOM)
			.endsWith(L1_GURO)
			.doesNotContain(L1_SEMA, L1_SINCHANG, L1_GUIL, L1_INCHEON, L1_GWANGMYEONG);

		JourneyRideProjection sinchangToGuro = singleRide(
			searchDepartAt(L1_SINCHANG, L1_GURO, kst(8, 0, 0), 0, false).getFirst());
		assertThat(sinchangToGuro.tripId()).isEqualTo("kc-s1101-w-a74d06ac1e94");
		assertThat(stopIds(sinchangToGuro))
			.hasSize(36)
			.startsWith(L1_SINCHANG)
			.containsSubsequence(L1_SEMA, L1_BYEONGJEOM, L1_GURO)
			.endsWith(L1_GURO)
			.doesNotContain(L1_SEODONGTAN, L1_GUIL, L1_INCHEON, L1_GWANGMYEONG);

		ReverseTimetableRaptorPlanner.Result arriveSeodongtan = searchArriveBy(
			L1_GURO, L1_SEODONGTAN, LocalTime.of(8, 0), LocalTime.of(10, 30), 0, false);
		assertThat(arriveSeodongtan.outcome()).isEqualTo(ReverseTimetableRaptorPlanner.Outcome.FOUND);
		assertThat(arriveSeodongtan.itineraries()).isNotEmpty().allSatisfy(it -> {
			JourneyRideProjection ride = singleRide(it);
			assertThat(ride.directionStationId()).isEqualTo(L1_SEODONGTAN);
			assertThat(stopIds(ride))
				.startsWith(L1_GURO)
				.endsWith(L1_BYEONGJEOM, L1_SEODONGTAN)
				.doesNotContain(L1_SEMA, L1_SINCHANG, L1_GUIL, L1_SINDORIM);
		});

		ReverseTimetableRaptorPlanner.Result arriveSinchang = searchArriveBy(
			L1_GURO, L1_SINCHANG, LocalTime.of(8, 0), LocalTime.of(10, 30), 0, false);
		assertThat(arriveSinchang.outcome()).isEqualTo(ReverseTimetableRaptorPlanner.Outcome.FOUND);
		assertThat(arriveSinchang.itineraries()).isNotEmpty().allSatisfy(it -> {
			JourneyRideProjection ride = singleRide(it);
			assertThat(ride.directionStationId()).isEqualTo(L1_SINCHANG);
			assertThat(stopIds(ride))
				.startsWith(L1_GURO)
				.containsSubsequence(L1_BYEONGJEOM, L1_SEMA, L1_SINCHANG)
				.doesNotContain(L1_SEODONGTAN, L1_GUIL, L1_SINDORIM);
		});

		Map<String, DirectionGroup> geumcheonGroups = stationTimetableService.search(new SearchRequest(
			L1_GEUMCHEON_GU_OFFICE, LINE_1, new Selector.ServiceDateSelector(SERVICE_DATE))).directionGroups().stream()
			.collect(Collectors.toMap(DirectionGroup::nextStationId, g -> g));
		assertThat(geumcheonGroups.keySet()).containsExactlyInAnyOrder(L1_DOKSAN, L1_SEOKSU, L1_GWANGMYEONG);
		assertThat(geumcheonGroups.get(L1_DOKSAN).departures())
			.hasSize(131)
			.extracting(Departure::terminalStationId)
			.doesNotContain(L1_GWANGMYEONG, L1_SEODONGTAN, L1_SINCHANG, L1_INCHEON);
		assertThat(geumcheonGroups.get(L1_SEOKSU).departures())
			.hasSize(109)
			.extracting(Departure::terminalStationId)
			.contains(L1_BYEONGJEOM, L1_SEODONGTAN, L1_SINCHANG)
			.doesNotContain(L1_GWANGMYEONG, L1_INCHEON);
		assertThat(geumcheonGroups.get(L1_GWANGMYEONG).departures())
			.hasSize(20)
			.allSatisfy(dep -> assertThat(dep.terminalStationId()).isEqualTo(L1_GWANGMYEONG));
	}

	@Test
	@DisplayName("급행 미정차역 상행 실데이터·하행 출발 미정차 ArriveBy와 통과 행 역방향·excludeExpress=true가 급행을 섞지 않는다")
	void skippedStationsWestboundAndPassThroughReverseAndExcludeExpressNeverMixExpress() {
		// 실데이터 9호선 상행 도착역 미정차: 고속터미널 -> 양천향교
		List<JourneyItinerary> ebtToYangcheon = searchDepartAt(L9_EXPRESS_BUS_TERMINAL, L9_YANGCHEON_HYANGGYO, kst(8, 0, 0), 3, false);
		assertThat(ebtToYangcheon).isNotEmpty().allSatisfy(it -> {
			JourneyRideProjection last = lastRide(it);
			assertThat(last.servicePattern()).isEqualTo("LOCAL");
			assertThat(last.directionStationId()).isNotEqualTo(L9_VHS_MEDICAL_CENTER);
			assertThat(last.toStationId()).isEqualTo(L9_YANGCHEON_HYANGGYO);
		});
		ReverseTimetableRaptorPlanner.Result arriveYangcheonWest = searchArriveBy(
			L9_EXPRESS_BUS_TERMINAL, L9_YANGCHEON_HYANGGYO, LocalTime.of(8, 0), LocalTime.of(9, 0), 0, false);
		assertThat(arriveYangcheonWest.outcome()).isEqualTo(ReverseTimetableRaptorPlanner.Outcome.FOUND);
		assertThat(arriveYangcheonWest.itineraries()).isNotEmpty().allSatisfy(it -> {
			JourneyRideProjection ride = singleRide(it);
			assertThat(ride.servicePattern()).isEqualTo("LOCAL");
			assertThat(ride.directionStationId()).isNotEqualTo(L9_VHS_MEDICAL_CENTER);
		});

		// 실데이터 9호선 상행 출발역 미정차: 양천향교 -> 김포공항
		List<JourneyItinerary> yangcheonToGimpo = searchDepartAt(L9_YANGCHEON_HYANGGYO, L9_GIMPO_AIRPORT, kst(8, 0, 0), 3, false);
		assertThat(yangcheonToGimpo).isNotEmpty().allSatisfy(it -> {
			JourneyRideProjection first = firstRide(it);
			assertThat(first.servicePattern()).isEqualTo("LOCAL");
			assertThat(first.directionStationId()).isNotEqualTo(L9_VHS_MEDICAL_CENTER);
		});
		assertThat(searchDepartBetween(L9_YANGCHEON_HYANGGYO, L9_GIMPO_AIRPORT, kst(8, 0, 0), kst(8, 25, 0), 0, false)
			.stream().flatMap(p -> p.itineraries().stream()).toList())
			.isNotEmpty()
			.allSatisfy(it -> assertThat(firstRide(it).servicePattern()).isEqualTo("LOCAL"));
		ReverseTimetableRaptorPlanner.Result arriveGimpoFromSkipped = searchArriveBy(
			L9_YANGCHEON_HYANGGYO, L9_GIMPO_AIRPORT, LocalTime.of(8, 0), LocalTime.of(8, 40), 0, false);
		assertThat(arriveGimpoFromSkipped.outcome()).isEqualTo(ReverseTimetableRaptorPlanner.Outcome.FOUND);
		assertThat(arriveGimpoFromSkipped.itineraries()).isNotEmpty().allSatisfy(it ->
			assertThat(firstRide(it).servicePattern()).isEqualTo("LOCAL"));

		// 실데이터 9호선 상행 양단 미정차: 샛강 -> 양천향교
		JourneyRideProjection saetgangToYangcheon = singleRide(
			searchDepartAt(L9_SAETGANG, L9_YANGCHEON_HYANGGYO, kst(8, 0, 0), 0, false).getFirst());
		assertThat(saetgangToYangcheon.servicePattern()).isEqualTo("LOCAL");
		assertThat(saetgangToYangcheon.directionStationId()).isEqualTo(L9_GAEHWA);
		assertThat(stopIds(saetgangToYangcheon)).hasSize(11)
			.startsWith(L9_SAETGANG)
			.endsWith(L9_YANGCHEON_HYANGGYO);

		// 실데이터 9호선 하행 출발역 미정차 ArriveBy: 양천향교 -> 고속터미널
		ReverseTimetableRaptorPlanner.Result arriveEbtFromSkipped = searchArriveBy(
			L9_YANGCHEON_HYANGGYO, L9_EXPRESS_BUS_TERMINAL, LocalTime.of(8, 0), LocalTime.of(9, 0), 0, false);
		assertThat(arriveEbtFromSkipped.outcome()).isEqualTo(ReverseTimetableRaptorPlanner.Outcome.FOUND);
		assertThat(arriveEbtFromSkipped.itineraries()).isNotEmpty().allSatisfy(it ->
			assertThat(firstRide(it).servicePattern()).isEqualTo("LOCAL"));

		// 통과 행(pickup=1, dropOff=1) 합성 시간표 반대 방향 및 excludeExpress=true
		LocalDate date = LocalDate.of(2026, 7, 6);
		var cal = new ServiceCalendar("daily", true, true, true, true, true, true, true, date, date, "Asia/Seoul");
		var route = new TransitRoute("r-l9", "line-9", "9", "9호선", "", "Asia/Seoul");
		var trips = List.of(
			new TransitTrip("exp-fwd", "r-l9", "daily", "s-c", "", "SUBWAY", "EXPRESS", "9001", 0),
			new TransitTrip("loc-fwd", "r-l9", "daily", "s-c", "", "SUBWAY", "LOCAL", "9002", 0),
			new TransitTrip("exp-rev", "r-l9", "daily", "s-a", "", "SUBWAY", "EXPRESS", "9003", 0),
			new TransitTrip("loc-rev", "r-l9", "daily", "s-a", "", "SUBWAY", "LOCAL", "9004", 0));
		var stops = List.of(
			new TransitStopTime("exp-fwd", 1, "s-a", "line-9", 28_860, 28_860, 0, 0),
			new TransitStopTime("exp-fwd", 2, "s-skip", "line-9", 28_980, 28_980, 1, 1),
			new TransitStopTime("exp-fwd", 3, "s-c", "line-9", 29_100, 29_100, 0, 0),
			new TransitStopTime("loc-fwd", 1, "s-a", "line-9", 28_920, 28_920, 0, 0),
			new TransitStopTime("loc-fwd", 2, "s-skip", "line-9", 29_160, 29_160, 0, 0),
			new TransitStopTime("loc-fwd", 3, "s-c", "line-9", 29_400, 29_400, 0, 0),
			new TransitStopTime("exp-rev", 1, "s-c", "line-9", 28_860, 28_860, 0, 0),
			new TransitStopTime("exp-rev", 2, "s-skip", "line-9", 28_980, 28_980, 1, 1),
			new TransitStopTime("exp-rev", 3, "s-a", "line-9", 29_100, 29_100, 0, 0),
			new TransitStopTime("loc-rev", 1, "s-c", "line-9", 28_920, 28_920, 0, 0),
			new TransitStopTime("loc-rev", 2, "s-skip", "line-9", 29_160, 29_160, 0, 0),
			new TransitStopTime("loc-rev", 3, "s-a", "line-9", 29_400, 29_400, 0, 0));
		RaptorCompiledTimetable compiled = planner.compile(new RouteTimetable(
			List.of(cal), List.of(), List.of(route), trips, stops, List.of(), List.of(), null, RouteAccessData.empty()));
		Instant anchor = date.atTime(8, 0).toInstant(KST);
		RaptorRealtimeOverlay overlay = planner.compileRealtimeOverlay(compiled, new TimetableRealtimeUpdates(
			"rt-skip-rev-test", true, List.of(
				new TimetableRealtimeUpdate("exp-fwd", -30, 0, false, "snap-2", anchor),
				new TimetableRealtimeUpdate("exp-rev", -30, 0, false, "snap-2", anchor)), null));

		// 반대 방향 도착 미정차 (s-c -> s-skip): DepartAt + DepartBetween + ArriveBy -> loc-rev
		assertThat(planner.journeyItineraries(departAtQuery("s-c", "s-skip", anchor, 0, false), compiled, overlay).itineraries())
			.singleElement().satisfies(it -> assertThat(singleRide(it).tripId()).isEqualTo("loc-rev"));
		assertThat(planner.departureProfile(
			departBetweenQuery("s-c", "s-skip", anchor, anchor.plusSeconds(600), 0, false),
			compiled, overlay, PROFILE_LIMITS,
			new JourneyProfilePruningObservationAccumulator(REQUEST_ID, JourneyRaptorPruningInventoryV1.FORWARD_RANGE_RAPTOR))
			.stream().flatMap(p -> p.itineraries().stream()).toList())
			.isNotEmpty().allSatisfy(it -> assertThat(singleRide(it).tripId()).isEqualTo("loc-rev"));
		assertThat(reversePlanner.arriveBy(
			planner.reverseArriveByQuery(departAtQuery("s-c", "s-skip", anchor, 0, false), date, 28_800, 29_500),
			compiled, compiled.activeServiceDay(date), overlay, PROFILE_LIMITS).itineraries())
			.singleElement().satisfies(it -> assertThat(singleRide(it).tripId()).isEqualTo("loc-rev"));

		// 반대 방향 출발 미정차 (s-skip -> s-a): DepartAt + DepartBetween + ArriveBy -> loc-rev
		assertThat(planner.journeyItineraries(departAtQuery("s-skip", "s-a", anchor, 0, false), compiled, overlay).itineraries())
			.singleElement().satisfies(it -> assertThat(singleRide(it).tripId()).isEqualTo("loc-rev"));
		assertThat(planner.departureProfile(
			departBetweenQuery("s-skip", "s-a", anchor, anchor.plusSeconds(600), 0, false),
			compiled, overlay, PROFILE_LIMITS,
			new JourneyProfilePruningObservationAccumulator(REQUEST_ID, JourneyRaptorPruningInventoryV1.FORWARD_RANGE_RAPTOR))
			.stream().flatMap(p -> p.itineraries().stream()).toList())
			.isNotEmpty().allSatisfy(it -> assertThat(singleRide(it).tripId()).isEqualTo("loc-rev"));
		assertThat(reversePlanner.arriveBy(
			planner.reverseArriveByQuery(departAtQuery("s-skip", "s-a", anchor, 0, false), date, 28_800, 29_500),
			compiled, compiled.activeServiceDay(date), overlay, PROFILE_LIMITS).itineraries())
			.singleElement().satisfies(it -> assertThat(singleRide(it).tripId()).isEqualTo("loc-rev"));

		// 반대 방향 정차 구간 (s-c -> s-a): exp-rev만 선택, 통과역 s-skip 미혼입
		assertThat(planner.journeyItineraries(departAtQuery("s-c", "s-a", anchor, 0, false), compiled, overlay).itineraries())
			.singleElement().satisfies(it -> {
				JourneyRideProjection ride = singleRide(it);
				assertThat(ride.tripId()).isEqualTo("exp-rev");
				assertThat(stopIds(ride)).containsExactly("s-c", "s-a");
			});

		// 정방향 정차 구간 excludeExpress=true (s-a -> s-c): DepartAt + DepartBetween + ArriveBy -> loc-fwd
		assertThat(planner.journeyItineraries(departAtQuery("s-a", "s-c", anchor, 0, true), compiled, overlay).itineraries())
			.singleElement().satisfies(it -> assertThat(singleRide(it).tripId()).isEqualTo("loc-fwd"));
		assertThat(planner.departureProfile(
			departBetweenQuery("s-a", "s-c", anchor, anchor.plusSeconds(600), 0, true),
			compiled, overlay, PROFILE_LIMITS,
			new JourneyProfilePruningObservationAccumulator(REQUEST_ID, JourneyRaptorPruningInventoryV1.FORWARD_RANGE_RAPTOR))
			.stream().flatMap(p -> p.itineraries().stream()).toList())
			.isNotEmpty().allSatisfy(it -> assertThat(singleRide(it).tripId()).isEqualTo("loc-fwd"));
		assertThat(reversePlanner.arriveBy(
			planner.reverseArriveByQuery(departAtQuery("s-a", "s-c", anchor, 0, true), date, 28_800, 29_500),
			compiled, compiled.activeServiceDay(date), overlay, PROFILE_LIMITS).itineraries())
			.singleElement().satisfies(it -> assertThat(singleRide(it).tripId()).isEqualTo("loc-fwd"));
	}

	// =========================================================================
	// Helpers
	// =========================================================================

	private List<JourneyItinerary> searchDepartAt(
		String origin, String destination, Instant readyAt, int maxTransfers, boolean excludeExpress
	) {
		return planner.journeyItineraries(
			departAtQuery(origin, destination, readyAt, maxTransfers, excludeExpress),
			compiledCapital,
			RaptorRealtimeOverlay.empty()).itineraries();
	}

	private List<JourneyDepartureProfilePoint> searchDepartBetween(
		String origin, String destination, Instant earliest, Instant latest, int maxTransfers
	) {
		return searchDepartBetween(origin, destination, earliest, latest, maxTransfers, false);
	}

	private List<JourneyDepartureProfilePoint> searchDepartBetween(
		String origin, String destination, Instant earliest, Instant latest, int maxTransfers, boolean excludeExpress
	) {
		return planner.departureProfile(
			departBetweenQuery(origin, destination, earliest, latest, maxTransfers, excludeExpress),
			compiledCapital,
			RaptorRealtimeOverlay.empty(),
			PROFILE_LIMITS,
			new JourneyProfilePruningObservationAccumulator(REQUEST_ID, JourneyRaptorPruningInventoryV1.FORWARD_RANGE_RAPTOR));
	}

	private ReverseTimetableRaptorPlanner.Result searchArriveBy(
		String origin, String destination, LocalTime earliest, LocalTime deadline, int maxTransfers
	) {
		return searchArriveBy(origin, destination, earliest, deadline, maxTransfers, false);
	}

	private ReverseTimetableRaptorPlanner.Result searchArriveBy(
		String origin, String destination, LocalTime earliest, LocalTime deadline, int maxTransfers, boolean excludeExpress
	) {
		JourneyRaptorQuery base = departAtQuery(origin, destination, kst(earliest.getHour(), earliest.getMinute(), 0),
			maxTransfers, excludeExpress);
		return reversePlanner.arriveBy(
			planner.reverseArriveByQuery(base, SERVICE_DATE, earliest.toSecondOfDay(), deadline.toSecondOfDay()),
			compiledCapital,
			compiledCapital.activeServiceDay(SERVICE_DATE),
			RaptorRealtimeOverlay.empty(),
			PROFILE_LIMITS);
	}

	private static JourneyRaptorQuery departAtQuery(
		String origin, String destination, Instant readyAt, int maxTransfers, boolean excludeExpress
	) {
		return new JourneyRaptorQuery(
			REQUEST_ID,
			origin,
			destination,
			null,
			new JourneyRaptorQuery.DepartAt(readyAt),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			maxTransfers,
			3,
			() -> false,
			Set.of(),
			excludeExpress,
			JourneyRequest.FarePreference.BALANCED,
			false);
	}

	private static JourneyRaptorQuery departBetweenQuery(
		String origin, String destination, Instant earliest, Instant latest, int maxTransfers
	) {
		return departBetweenQuery(origin, destination, earliest, latest, maxTransfers, false);
	}

	private static JourneyRaptorQuery departBetweenQuery(
		String origin, String destination, Instant earliest, Instant latest, int maxTransfers, boolean excludeExpress
	) {
		return new JourneyRaptorQuery(
			REQUEST_ID,
			origin,
			destination,
			null,
			new JourneyRaptorQuery.DepartBetween(earliest, latest),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			maxTransfers,
			3,
			() -> false,
			Set.of(),
			excludeExpress,
			JourneyRequest.FarePreference.BALANCED,
			false);
	}

	private static Instant kst(int hour, int minute, int second) {
		return SERVICE_DATE.atTime(hour, minute, second).toInstant(KST);
	}

	private static List<JourneyRideProjection> rides(JourneyItinerary itinerary) {
		return itinerary.legs().stream()
			.filter(JourneyRideProjection.class::isInstance)
			.map(JourneyRideProjection.class::cast)
			.toList();
	}

	private static JourneyRideProjection singleRide(JourneyItinerary itinerary) {
		List<JourneyRideProjection> list = rides(itinerary);
		assertThat(list).hasSize(1);
		return list.getFirst();
	}

	private static JourneyRideProjection firstRide(JourneyItinerary itinerary) {
		List<JourneyRideProjection> list = rides(itinerary);
		assertThat(list).isNotEmpty();
		return list.getFirst();
	}

	private static JourneyRideProjection lastRide(JourneyItinerary itinerary) {
		List<JourneyRideProjection> list = rides(itinerary);
		assertThat(list).isNotEmpty();
		return list.getLast();
	}

	private static List<String> stopIds(JourneyRideProjection ride) {
		return ride.stops().stream().map(JourneyStopProjection::stationId).toList();
	}
}
