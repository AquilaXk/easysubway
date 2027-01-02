package com.easysubway.route.application.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.journey.application.ActiveJourneySnapshotPort.ActiveJourneySnapshot;
import com.easysubway.journey.application.ActiveJourneySnapshotPort.ActiveServingEvidence;
import com.easysubway.journey.application.ActiveJourneySnapshotPort.SnapshotBoundaryReceipt;
import com.easysubway.journey.application.ActiveJourneySnapshotPort.SnapshotMeasurementReceipt;
import com.easysubway.journey.application.JourneyCandidate;
import com.easysubway.journey.application.JourneyProfileRaptorPort;
import com.easysubway.journey.application.JourneyRequest;
import com.easysubway.journey.application.JourneyRequestMeasurement;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("Journey fare source separation: subway distance rule, ITX OD quote, train quote boundary")
class JourneyFareSourceSeparationTest {

	private static final Instant EFFECTIVE = Instant.parse("2026-12-21T00:00:00Z");
	private static final String ITX_SNAPSHOT = "itx-cheongchun-source-timetable-20261220184248623";
	private static final String SUBWAY_SNAPSHOT = "capital-subway-official-fare-rules-2026-12";
	private static final String GANGNAM = "station-gangnam";
	private static final String HONGDAE = "station-0f50a307ac33";
	private static final String SEOUL = "station-2af75c3d707b";
	private static final String YONGSAN = "station-8aa315864466";
	private static final String CHEONGNYANGNI = "station-479f8b2ce0e0";
	private static final String CHUNCHEON = "station-dd14cfb89cbc";
	private static final String LINE_GYEONGUI = "line-6e39be0cb6e2";
	private static final String LINE_9 = "line-f0e747248a31";
	private static final String LINE_3 = "line-41a8c75ec9d8";
	private static final String GYODAE = "station-7dfc6ea6a83c";
	private static final String EXPRESS_BUS_TERMINAL = "station-18a5f1c674d8";
	private static final String SINNONHYEON = "station-7ab006406857";
	private static final String SAPYEONG = "station-3ec4583f2db5";
	private static final String SINBANPO = "station-8b49fca3d8a2";
	private static final String GUBANPO = "station-e9eb3bce0dfa";
	private static final String DONGJAK = "station-e95f8616788c";
	private static final String HEUKSEOK = "station-e814517ade89";
	private static final String NODEUL = "station-2a6b08a0a383";
	private static final String NORYANGJIN = "station-3abacea8104e";
	private static final String SAETGANG = "station-c98162ac99c4";
	private static final String YEOUIDO = "station-b2cbb36a5868";
	private static final String SEOUL_METRO_SNAPSHOT = "seoul-metro-official-od-fares-20260712";

	@Test
	@DisplayName("용산→춘천 ITX 직행은 공식 ITX OD 운임 9,800원을 반환한다")
	void yongsanToChuncheonItxDirectUsesOfficialItxFare() {
		var fare = JourneyRaptorAdapter.calculateFare(
			itinerary(List.of(ride("line-54a7b980b7c3", YONGSAN, CHUNCHEON, List.of(YONGSAN, CHUNCHEON),
				"EXPRESS", "ITX_CHEONGCHUN"))),
			catalog());

		assertThat(fare).isEqualTo(JourneyCandidate.Fare.available(
			9800, 9800, 9800, 9800, 4900, 4900, List.of(ITX_SNAPSHOT)));
	}

	@Test
	@DisplayName("서울역→춘천(지하철+ITX)은 지하철 1,550/1,650원과 ITX 9,800원을 합산한다")
	void seoulToChuncheonSubwayPlusItxSumsSeparateFareSources() {
		var fare = JourneyRaptorAdapter.calculateFare(
			itinerary(List.of(
				ride("line-472a81add377", SEOUL, YONGSAN, List.of(SEOUL, YONGSAN), "LOCAL", "SUBWAY"),
				transfer(),
				ride("line-54a7b980b7c3", YONGSAN, CHUNCHEON, List.of(YONGSAN, CHUNCHEON),
					"EXPRESS", "ITX_CHEONGCHUN"))),
			catalog());

		assertThat(fare).isEqualTo(JourneyCandidate.Fare.available(
			11350, 11450, 10700, 11450, 5450, 5450, List.of(SUBWAY_SNAPSHOT, ITX_SNAPSHOT)));
	}

	@Test
	@DisplayName("강남→홍대 지하철 단독은 거리 21.8km에 대해 수도권 거리비례 1,850/1,950원을 계산한다")
	void gangnamToHongdaeSubwayUsesDistanceProportionalFare() {
		List<String> stops = List.of(
			GANGNAM, "station-7dfc6ea6a83c", "station-1d5371828b62", "station-6dd621ec2644",
			"station-sadang", "station-3c53ef8c3403", "station-8452b0e55dfe", "station-11914f97706a",
			"station-13a12c16a3c0", "station-02c33dbf2195", "station-cc06f88d487f", "station-b6c9b1f02168",
			"station-6a5e08288b46", "station-4b3fd398e5cc", "station-d0aceb7dd41f", "station-83e71295d9e9",
			"station-6b1b2ec1af31", HONGDAE);
		var fare = JourneyRaptorAdapter.calculateFare(
			itinerary(List.of(ride("seoul-2", GANGNAM, HONGDAE, stops, "LOCAL", "SUBWAY"))),
			catalog());

		assertThat(fare).isEqualTo(JourneyCandidate.Fare.available(
			1850, 1950, 1140, 1950, 700, 700, List.of(SUBWAY_SNAPSHOT)));
	}

	@Test
	@DisplayName("9호선 급행 신논현→여의도는 무정차 통과 로컬 역간 공식 거리(10.1km)를 합산해 1,650원을 반환한다")
	void line9ExpressResolvesOfficialLocalEdgeDistances() {
		var fare = JourneyRaptorAdapter.calculateFare(
			itinerary(List.of(ride(
				LINE_9,
				SINNONHYEON,
				YEOUIDO,
				List.of(SINNONHYEON, EXPRESS_BUS_TERMINAL, DONGJAK, NORYANGJIN, YEOUIDO),
				"EXPRESS",
				"SUBWAY"))),
			catalog());

		assertThat(fare).isEqualTo(JourneyCandidate.Fare.available(
			1650, 1750, 980, 1750, 600, 600, List.of(SUBWAY_SNAPSHOT)));
	}

	@Test
	@DisplayName("강남→교대(2호선)→고속터미널(3호선)→여의도(9호선 급행) 복합 환승은 전체 구간 거리를 합산해 운임을 계산한다")
	void transferWithLine9ExpressSumsAllLegDistances() {
		// 강남->교대(800m) + 교대->고속터미널(1,600m) + 고속터미널->여의도(8,400m) = 10,800m -> 1,650원
		var fare = JourneyRaptorAdapter.calculateFare(
			itinerary(List.of(
				ride("seoul-2", GANGNAM, GYODAE, List.of(GANGNAM, GYODAE), "LOCAL", "SUBWAY"),
				transfer(),
				ride(LINE_3, GYODAE, EXPRESS_BUS_TERMINAL, List.of(GYODAE, EXPRESS_BUS_TERMINAL), "LOCAL", "SUBWAY"),
				transfer(),
				ride(LINE_9, EXPRESS_BUS_TERMINAL, YEOUIDO,
					List.of(EXPRESS_BUS_TERMINAL, DONGJAK, NORYANGJIN, YEOUIDO), "EXPRESS", "SUBWAY"))),
			catalog());

		assertThat(fare).isEqualTo(JourneyCandidate.Fare.available(
			1650, 1750, 980, 1750, 600, 600, List.of(SUBWAY_SNAPSHOT)));
	}

	@Test
	@DisplayName("급행이 무정차 통과하는 중간 역이 운임 구역 밖이면 Fail-Closed로 UNAVAILABLE을 반환한다")
	void expressPassingThroughUnmappedZoneIntermediateStationStaysUnavailable() {
		var partialZones = new java.util.LinkedHashMap<SubwayFareTable.StationLineKey, String>();
		for (String station : List.of(SINNONHYEON, EXPRESS_BUS_TERMINAL, SINBANPO, GUBANPO, DONGJAK,
			HEUKSEOK, NODEUL, NORYANGJIN, SAETGANG, YEOUIDO)) {
			partialZones.put(new SubwayFareTable.StationLineKey(station, LINE_9), "capital-integrated");
		}
		// 사평(SAPYEONG) 의도적 누락
		var table = SubwayFareTable.of(
			List.of(new SubwayFareTable.Zone("capital-integrated", SUBWAY_SNAPSHOT)),
			List.of(new SubwayFareTable.Rule("capital-integrated-standard", "capital-integrated",
				1550, 1650, 10000, steps())),
			List.of(
				new SubwayFareTable.Discount("capital-integrated", "YOUTH", 900, 1650),
				new SubwayFareTable.Discount("capital-integrated", "CHILD", 550, 550)),
			partialZones);
		var partialCatalog = new FareCatalog(Map.of(), table, catalog().subwayDistances());
		var fare = JourneyRaptorAdapter.calculateFare(
			itinerary(List.of(ride(
				LINE_9,
				SINNONHYEON,
				YEOUIDO,
				List.of(SINNONHYEON, EXPRESS_BUS_TERMINAL, DONGJAK, NORYANGJIN, YEOUIDO),
				"EXPRESS",
				"SUBWAY"))),
			partialCatalog);

		assertThat(fare).isEqualTo(JourneyCandidate.Fare.unavailable());
	}

	@Test
	@DisplayName("RAPTOR 승차 구간 투영은 ITX serviceClass를 보존해 공식 ITX 운임을 계산한다")
	void raptorProjectionPreservesItxServiceClassForFare() {
		var calendar = new LoadRouteTimetablePort.ServiceCalendar(
			"daily", true, true, true, true, true, true, true,
			LocalDate.of(2026, 1, 1), LocalDate.of(2026, 12, 31), "Asia/Seoul");
		var route = new LoadRouteTimetablePort.TransitRoute(
			"route-itx", "line-54a7b980b7c3", "ITX", "ITX-청춘", "춘천", "Asia/Seoul");
		var trip = new LoadRouteTimetablePort.TransitTrip(
			"trip-itx", "route-itx", "daily", "춘천", "up", "ITX_CHEONGCHUN", "EXPRESS", "2007", 0);
		var stopTimes = List.of(
			new LoadRouteTimetablePort.TransitStopTime(
				"trip-itx", 1, YONGSAN, "line-54a7b980b7c3", 33_000, 33_000, 0, 0),
			new LoadRouteTimetablePort.TransitStopTime(
				"trip-itx", 2, CHUNCHEON, "line-54a7b980b7c3", 37_680, 37_680, 0, 0));
		var timetable = new LoadRouteTimetablePort.RouteTimetable(
			List.of(calendar), List.of(), List.of(route), List.of(trip), stopTimes,
			List.of(), List.of(), null, LoadRouteTimetablePort.RouteAccessData.empty());
		var catalog = catalog();
		var runtime = RaptorRouteBundleRuntimeView.compileWithFareTables(
			"a".repeat(64), 7, timetable, List.of(), catalog.quotes(),
			java.util.Set.of(), Map.of(), java.util.Set.of(YONGSAN, CHUNCHEON), List.of(), List.of(),
			catalog.subwayFareTable(), catalog.subwayDistances());
		var request = new JourneyRequest(
			"01ARZ3NDEKTSV4RRFFQ69G5FAV", YONGSAN, CHUNCHEON,
			new JourneyRequest.Departure.Scheduled(EFFECTIVE),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED, JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD, JourneyRequest.ConstraintMode.NONE, 0, 1, () -> false);
		var snapshot = new ActiveJourneySnapshot(
			"snapshot-1", "bundle-1", "a".repeat(64), "timetable-1", "accessibility-1", 7, runtime,
			EFFECTIVE.plusSeconds(3_600), true, ActiveServingEvidence.unobservable(),
			SnapshotBoundaryReceipt.observed(0, 0), SnapshotMeasurementReceipt.unobservable());
		var candidate = new JourneyRaptorAdapter().plan(
			request, snapshot, EFFECTIVE, null,
			new JourneyRequestMeasurement("01ARZ3NDEKTSV4RRFFQ69G5FAV")).candidates().getFirst();

		assertThat(candidate.fare().status()).isEqualTo(JourneyCandidate.FareStatus.AVAILABLE);
		assertThat(candidate.fare().adultCardWon()).isEqualTo(9800);
		assertThat(candidate.fare().adultCashWon()).isEqualTo(9800);
		assertThat(candidate.fare().sourceSnapshotIds()).containsExactly(ITX_SNAPSHOT);
	}

	@Test
	@DisplayName("구간 거리·역 구역·ITX OD 중 하나라도 원천이 없으면 여정 전체가 UNAVAILABLE이다")
	void missingSourceKeepsFareUnavailableInsteadOfEstimating() {
		var noDistanceCatalog = new FareCatalog(
			catalog().quotes(), catalog().subwayFareTable(), SubwayDistanceTable.empty());
		var gangnamHongdae = itinerary(List.of(ride("seoul-2", GANGNAM, HONGDAE,
			List.of(GANGNAM, HONGDAE), "LOCAL", "SUBWAY")));
		assertThat(JourneyRaptorAdapter.calculateFare(gangnamHongdae, noDistanceCatalog))
			.isEqualTo(JourneyCandidate.Fare.unavailable());

		var noItxQuote = itinerary(List.of(ride("line-54a7b980b7c3", YONGSAN, "station-unknown",
			List.of(YONGSAN, "station-unknown"), "EXPRESS", "ITX_CHEONGCHUN")));
		assertThat(JourneyRaptorAdapter.calculateFare(noItxQuote, catalog()))
			.isEqualTo(JourneyCandidate.Fare.unavailable());

		var unmappedZone = itinerary(List.of(ride("unmapped-line", SEOUL, YONGSAN,
			List.of(SEOUL, YONGSAN), "LOCAL", "SUBWAY")));
		assertThat(JourneyRaptorAdapter.calculateFare(unmappedZone, catalog()))
			.isEqualTo(JourneyCandidate.Fare.unavailable());
	}

	@Test
	@DisplayName("용산→청량리 공유 구간에서 SUBWAY는 ITX OD 운임(3,000원)을 쓰지 않고 지하철 거리비례(1,550원)를 계산하고 ITX는 ITX OD 운임을 쓴다")
	void sharedStationPairSeparatesSubwayFareFromItxOdFareQuote() {
		var subwayYongsanCheongnyangni = itinerary(List.of(
			ride(LINE_GYEONGUI, YONGSAN, CHEONGNYANGNI, List.of(YONGSAN, CHEONGNYANGNI), "LOCAL", "SUBWAY")));
		var itxYongsanCheongnyangni = itinerary(List.of(
			ride("line-54a7b980b7c3", YONGSAN, CHEONGNYANGNI, List.of(YONGSAN, CHEONGNYANGNI),
				"EXPRESS", "ITX_CHEONGCHUN")));
		var itxOnSubwayOnlyQuote = itinerary(List.of(
			ride("line-54a7b980b7c3", GANGNAM, SEOUL, List.of(GANGNAM, SEOUL),
				"EXPRESS", "ITX_CHEONGCHUN")));

		// SUBWAY 구간은 official_od_fare_quotes의 itx-cheongchun-official-od-fares(3,000원)를 매칭하지 않고 거리비례(9.8km -> 1,550/1,650원)를 적용한다.
		assertThat(JourneyRaptorAdapter.calculateFare(subwayYongsanCheongnyangni, catalog()))
			.isEqualTo(JourneyCandidate.Fare.available(
				1550, 1650, 900, 1650, 550, 550, List.of(SUBWAY_SNAPSHOT)));
		// ITX_CHEONGCHUN 구간은 공식 ITX OD 운임 3,000원을 적용한다.
		assertThat(JourneyRaptorAdapter.calculateFare(itxYongsanCheongnyangni, catalog()))
			.isEqualTo(JourneyCandidate.Fare.available(
				3000, 3000, 3000, 3000, 1500, 1500, List.of(ITX_SNAPSHOT)));
		// 서울교통공사 SUBWAY OD 인용만 있는 구간에서 ITX_CHEONGCHUN은 지하철 인용을 오용하지 않고 fail-closed(UNAVAILABLE)이다.
		assertThat(JourneyRaptorAdapter.calculateFare(itxOnSubwayOnlyQuote, catalog()))
			.isEqualTo(JourneyCandidate.Fare.unavailable());

		// 분리 저장된 FareCatalog 조회 경계(null, 비-ITX 오염 방어, quote/itxQuotes)와 runtime 검증
		var itxQuote = new OfficialFareQuote(YONGSAN, CHEONGNYANGNI, OfficialFareQuote.ITX_CHEONGCHUN_SOURCE_ID,
			ITX_SNAPSHOT, "a".repeat(64), 3000, 3000, 3000, 3000, 1500, 1500);
		var subwayQuote = new OfficialFareQuote(YONGSAN, CHEONGNYANGNI, "seoul-metro-official-od-fares",
			SEOUL_METRO_SNAPSHOT, "b".repeat(64), 1550, 1650, 900, 1650, 550, 550);
		var dualCatalog = new FareCatalog(
			Map.of(OfficialFareQuote.fareKey(YONGSAN, CHEONGNYANGNI), subwayQuote),
			Map.of(OfficialFareQuote.fareKey(YONGSAN, CHEONGNYANGNI), itxQuote),
			SubwayFareTable.empty(), SubwayDistanceTable.empty());
		assertThat(dualCatalog.quote(YONGSAN, CHEONGNYANGNI)).isEqualTo(subwayQuote);
		assertThat(dualCatalog.quote(null, CHEONGNYANGNI)).isNull();
		assertThat(dualCatalog.quote(YONGSAN, null)).isNull();
		assertThat(dualCatalog.itxQuotes()).containsEntry(OfficialFareQuote.fareKey(YONGSAN, CHEONGNYANGNI), itxQuote);
		assertThat(catalog().itxQuotes()).isEmpty();
		assertThat(dualCatalog.itxQuote(YONGSAN, CHUNCHEON)).isNull();
		var pollutedItxMap = new FareCatalog(
			Map.of(), Map.of(OfficialFareQuote.fareKey(YONGSAN, CHEONGNYANGNI), subwayQuote),
			SubwayFareTable.empty(), SubwayDistanceTable.empty());
		assertThat(pollutedItxMap.itxQuote(YONGSAN, CHEONGNYANGNI)).isNull();

		var emptyTimetable = new LoadRouteTimetablePort.RouteTimetable(
			List.of(), List.of(), List.of(), List.of(), List.of(), List.of(), List.of(), null,
			LoadRouteTimetablePort.RouteAccessData.empty());
		org.assertj.core.api.Assertions.assertThatThrownBy(() -> RaptorRouteBundleRuntimeView.compileWithFareTables(
			"a".repeat(64), 1, emptyTimetable, List.of(), Map.of(),
			Map.of(OfficialFareQuote.fareKey(CHEONGNYANGNI, YONGSAN), itxQuote),
			java.util.Set.of(), Map.of(), java.util.Set.of(), List.of(), List.of(),
			SubwayFareTable.empty(), SubwayDistanceTable.empty()))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("itxFareQuotes key mismatch");
		org.assertj.core.api.Assertions.assertThatThrownBy(() -> RaptorRouteBundleRuntimeView.compileWithFareTables(
			"a".repeat(64), 1, emptyTimetable, List.of(), Map.of(),
			Map.of(OfficialFareQuote.fareKey(YONGSAN, CHEONGNYANGNI), subwayQuote),
			java.util.Set.of(), Map.of(), java.util.Set.of(), List.of(), List.of(),
			SubwayFareTable.empty(), SubwayDistanceTable.empty()))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("itxFareQuotes source mismatch");
	}

	private static FareCatalog catalog() {
		var rules = SubwayFareTable.of(
			List.of(new SubwayFareTable.Zone("capital-integrated", SUBWAY_SNAPSHOT)),
			List.of(new SubwayFareTable.Rule("capital-integrated-standard", "capital-integrated",
				1550, 1650, 10000, steps())),
			List.of(
				new SubwayFareTable.Discount("capital-integrated", "YOUTH", 900, 1650),
				new SubwayFareTable.Discount("capital-integrated", "CHILD", 550, 550)),
			stationZones(
				SEOUL, "line-472a81add377",
				YONGSAN, "line-472a81add377",
				YONGSAN, LINE_GYEONGUI,
				CHEONGNYANGNI, LINE_GYEONGUI,
				GANGNAM, "seoul-2",
				HONGDAE, "seoul-2",
				"station-7dfc6ea6a83c", "seoul-2",
				"station-1d5371828b62", "seoul-2",
				"station-6dd621ec2644", "seoul-2",
				"station-sadang", "seoul-2",
				"station-3c53ef8c3403", "seoul-2",
				"station-8452b0e55dfe", "seoul-2",
				"station-11914f97706a", "seoul-2",
				"station-13a12c16a3c0", "seoul-2",
				"station-02c33dbf2195", "seoul-2",
				"station-cc06f88d487f", "seoul-2",
				"station-b6c9b1f02168", "seoul-2",
				"station-6a5e08288b46", "seoul-2",
				"station-4b3fd398e5cc", "seoul-2",
				"station-d0aceb7dd41f", "seoul-2",
				"station-83e71295d9e9", "seoul-2",
				"station-6b1b2ec1af31", "seoul-2",
				GYODAE, LINE_3,
				EXPRESS_BUS_TERMINAL, LINE_3,
				SINNONHYEON, LINE_9,
				SAPYEONG, LINE_9,
				EXPRESS_BUS_TERMINAL, LINE_9,
				SINBANPO, LINE_9,
				GUBANPO, LINE_9,
				DONGJAK, LINE_9,
				HEUKSEOK, LINE_9,
				NODEUL, LINE_9,
				NORYANGJIN, LINE_9,
				SAETGANG, LINE_9,
				YEOUIDO, LINE_9
			));
		var gangnamToHongdae = List.of(
			new TestEdge(GANGNAM, "station-7dfc6ea6a83c", 800),
			new TestEdge("station-7dfc6ea6a83c", "station-1d5371828b62", 1200),
			new TestEdge("station-1d5371828b62", "station-6dd621ec2644", 700),
			new TestEdge("station-6dd621ec2644", "station-sadang", 1700),
			new TestEdge("station-sadang", "station-3c53ef8c3403", 1600),
			new TestEdge("station-3c53ef8c3403", "station-8452b0e55dfe", 1700),
			new TestEdge("station-8452b0e55dfe", "station-11914f97706a", 1000),
			new TestEdge("station-11914f97706a", "station-13a12c16a3c0", 1100),
			new TestEdge("station-13a12c16a3c0", "station-02c33dbf2195", 1800),
			new TestEdge("station-02c33dbf2195", "station-cc06f88d487f", 1100),
			new TestEdge("station-cc06f88d487f", "station-b6c9b1f02168", 1100),
			new TestEdge("station-b6c9b1f02168", "station-6a5e08288b46", 1800),
			new TestEdge("station-6a5e08288b46", "station-4b3fd398e5cc", 1100),
			new TestEdge("station-4b3fd398e5cc", "station-d0aceb7dd41f", 1200),
			new TestEdge("station-d0aceb7dd41f", "station-83e71295d9e9", 900),
			new TestEdge("station-83e71295d9e9", "station-6b1b2ec1af31", 1100),
			new TestEdge("station-6b1b2ec1af31", HONGDAE, 2000));
		var distanceBuilder = SubwayDistanceTable.builder()
			.add("line-472a81add377", SEOUL, YONGSAN, 2600)
			.add("line-472a81add377", YONGSAN, SEOUL, 2600)
			.add(LINE_GYEONGUI, YONGSAN, CHEONGNYANGNI, 9800)
			.add(LINE_GYEONGUI, CHEONGNYANGNI, YONGSAN, 9800)
			.add(LINE_3, GYODAE, EXPRESS_BUS_TERMINAL, 1600)
			.add(LINE_9, SINNONHYEON, SAPYEONG, 800)
			.add(LINE_9, SAPYEONG, EXPRESS_BUS_TERMINAL, 900)
			.add(LINE_9, EXPRESS_BUS_TERMINAL, SINBANPO, 1100)
			.add(LINE_9, SINBANPO, GUBANPO, 800)
			.add(LINE_9, GUBANPO, DONGJAK, 700)
			.add(LINE_9, DONGJAK, HEUKSEOK, 1000)
			.add(LINE_9, HEUKSEOK, NODEUL, 1400)
			.add(LINE_9, NODEUL, NORYANGJIN, 1100)
			.add(LINE_9, NORYANGJIN, SAETGANG, 1100)
			.add(LINE_9, SAETGANG, YEOUIDO, 1200);
		for (var edge : gangnamToHongdae) {
			distanceBuilder.add("seoul-2", edge.from(), edge.to(), edge.distanceMeters());
		}
		var quotes = Map.of(
			OfficialFareQuote.fareKey(YONGSAN, CHUNCHEON),
			new OfficialFareQuote(YONGSAN, CHUNCHEON, "itx-cheongchun-official-od-fares",
				ITX_SNAPSHOT, "a".repeat(64), 9800, 9800, 9800, 9800, 4900, 4900),
			OfficialFareQuote.fareKey(YONGSAN, CHEONGNYANGNI),
			new OfficialFareQuote(YONGSAN, CHEONGNYANGNI, "itx-cheongchun-official-od-fares",
				ITX_SNAPSHOT, "a".repeat(64), 3000, 3000, 3000, 3000, 1500, 1500),
			OfficialFareQuote.fareKey(GANGNAM, SEOUL),
			new OfficialFareQuote(GANGNAM, SEOUL, "seoul-metro-official-od-fares",
				SEOUL_METRO_SNAPSHOT, "b".repeat(64), 1550, 1650, 900, 1650, 550, 550));
		return new FareCatalog(quotes, rules, distanceBuilder.build());
	}

	private record TestEdge(String from, String to, int distanceMeters) {
	}

	private static Map<SubwayFareTable.StationLineKey, String> stationZones(
		String... stationLinePairs
	) {
		var zones = new java.util.LinkedHashMap<SubwayFareTable.StationLineKey, String>();
		for (int index = 0; index < stationLinePairs.length; index += 2) {
			zones.put(new SubwayFareTable.StationLineKey(
				stationLinePairs[index], stationLinePairs[index + 1]), "capital-integrated");
		}
		return zones;
	}

	private static List<SubwayFareTable.AdditionalStep> steps() {
		var steps = new ArrayList<SubwayFareTable.AdditionalStep>();
		for (int index = 0; index < 8; index += 1) {
			steps.add(new SubwayFareTable.AdditionalStep(5000, 100, 100, 80, 100, 50, 50));
		}
		steps.add(new SubwayFareTable.AdditionalStep(8000, 100, 100, 80, 100, 50, 50));
		return steps;
	}

	private static RouteTimetableRaptorPlanner.JourneyRideProjection ride(
		String lineId,
		String fromStationId,
		String toStationId,
		List<String> stopStationIds,
		String servicePattern,
		String serviceClass
	) {
		var stops = stopStationIds.stream()
			.map(stationId -> new RouteTimetableRaptorPlanner.JourneyStopProjection(
				stationId, null, null, null, null))
			.toList();
		return new RouteTimetableRaptorPlanner.JourneyRideProjection(
			lineId, "trip-" + lineId, toStationId, fromStationId, toStationId, servicePattern,
			EFFECTIVE, EFFECTIVE.plusSeconds(600), null, null, stops, List.of(), List.of(), List.of(), serviceClass);
	}

	private static RouteTimetableRaptorPlanner.JourneyAccessProjection transfer() {
		return new RouteTimetableRaptorPlanner.JourneyAccessProjection(
			RouteTimetableRaptorPlanner.JourneyAccessKind.TRANSFER,
			YONGSAN, YONGSAN, 120, 100, false, true, "VERIFIED", null, false, null);
	}

	private static RouteTimetableRaptorPlanner.JourneyItinerary itinerary(
		List<RouteTimetableRaptorPlanner.JourneyLegProjection> legs
	) {
		int transfers = (int) legs.stream()
			.filter(RouteTimetableRaptorPlanner.JourneyAccessProjection.class::isInstance).count();
		var connectionSlack = transfers == 0
			? new JourneyProfileRaptorPort.NoTransfer()
			: new JourneyProfileRaptorPort.MinimumTransferSeconds(60);
		return new RouteTimetableRaptorPlanner.JourneyItinerary(
			LocalDate.of(2026, 12, 21), EFFECTIVE, EFFECTIVE.plusSeconds(3600), null, null,
			new JourneyProfileRaptorPort.ItineraryMetrics(transfers, 600, 100, 0, connectionSlack),
			legs);
	}
}
