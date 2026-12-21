package com.easysubway.route.application.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.journey.application.JourneyProfileResourcePolicy;
import com.easysubway.profile.domain.MobilityType;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteAccessData;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteTimetable;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.ServiceCalendar;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitRoute;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitStopTime;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitTrip;
import com.easysubway.route.domain.ConstraintMode;
import com.easysubway.route.domain.ProfileWalkTimeCalculator.MobilityPreset;
import java.lang.reflect.Method;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("ReverseRaptorWindowedSearch activeBits 워드 경계 회귀 검증")
class ReverseRaptorWindowedSearchBitSetTest {

	private static final LocalDate SERVICE_DATE = LocalDate.of(2026, 7, 1);
	private static final int PROFILE_BIT = RouteTimetableRaptorPlanner.profileBit(
		MobilityType.SENIOR, ConstraintMode.ALLOW_WITH_WARNINGS);

	@Test
	@DisplayName("markActive·clearActive·isCurrent는 0·63·64·워드 경계와 배열 확장에서 독립 비트를 유지한다")
	void activeBitsTracksWordBoundariesAndGrowth() throws Exception {
		ReverseRaptorWindowedSearch search = newSearch();
		Method markActive = ReverseRaptorWindowedSearch.class.getDeclaredMethod("markActive", int.class);
		Method clearActive = ReverseRaptorWindowedSearch.class.getDeclaredMethod("clearActive", int.class);
		Method isCurrent = ReverseRaptorWindowedSearch.class.getDeclaredMethod("isCurrent", int.class);
		markActive.setAccessible(true);
		clearActive.setAccessible(true);
		isCurrent.setAccessible(true);

		int[] probes = {0, 1, 62, 63, 64, 65, 127, 128, 1023, 1024, 1025, 2047, 2048};
		for (int probe : probes) {
			assertThat((boolean) isCurrent.invoke(search, probe)).isFalse();
		}
		assertThat((boolean) isCurrent.invoke(search, Integer.MAX_VALUE)).isFalse();

		markActive.invoke(search, 0);
		markActive.invoke(search, 63);
		markActive.invoke(search, 64);
		assertThat((boolean) isCurrent.invoke(search, 0)).isTrue();
		assertThat((boolean) isCurrent.invoke(search, 63)).isTrue();
		assertThat((boolean) isCurrent.invoke(search, 64)).isTrue();
		assertThat((boolean) isCurrent.invoke(search, 1)).isFalse();
		assertThat((boolean) isCurrent.invoke(search, 62)).isFalse();
		assertThat((boolean) isCurrent.invoke(search, 65)).isFalse();

		markActive.invoke(search, 127);
		markActive.invoke(search, 128);
		markActive.invoke(search, 1023);
		assertThat((boolean) isCurrent.invoke(search, 1023)).isTrue();
		assertThat((boolean) isCurrent.invoke(search, 1024)).isFalse();

		// 초기 16워드(1024비트) 밖의 라벨은 배열을 두 배(32워드)로 늘린다.
		markActive.invoke(search, 1024);
		markActive.invoke(search, 2047);
		assertThat((boolean) isCurrent.invoke(search, 1023)).isTrue();
		assertThat((boolean) isCurrent.invoke(search, 1024)).isTrue();
		assertThat((boolean) isCurrent.invoke(search, 2047)).isTrue();
		assertThat((boolean) isCurrent.invoke(search, 2048)).isFalse();

		clearActive.invoke(search, 0);
		clearActive.invoke(search, 63);
		clearActive.invoke(search, 64);
		assertThat((boolean) isCurrent.invoke(search, 0)).isFalse();
		assertThat((boolean) isCurrent.invoke(search, 63)).isFalse();
		assertThat((boolean) isCurrent.invoke(search, 64)).isFalse();
		assertThat((boolean) isCurrent.invoke(search, 127)).isTrue();
		assertThat((boolean) isCurrent.invoke(search, 128)).isTrue();
		assertThat((boolean) isCurrent.invoke(search, 1023)).isTrue();
		assertThat((boolean) isCurrent.invoke(search, 1024)).isTrue();
		assertThat((boolean) isCurrent.invoke(search, 2047)).isTrue();
	}

	private static ReverseRaptorWindowedSearch newSearch() {
		var calendar = new ServiceCalendar(
			"daily", true, true, true, true, true, true, true,
			SERVICE_DATE, SERVICE_DATE, "Asia/Seoul");
		var route = new TransitRoute("route-direct", "route-direct", "route-direct", "route-direct", "terminal", "Asia/Seoul");
		var trip = new TransitTrip("direct", "route-direct", "daily", "terminal", "0", "LOCAL", 0);
		var stops = List.of(
			new TransitStopTime("direct", 1, "station-a", "line-a", 32_400, 32_400, 0, 0),
			new TransitStopTime("direct", 2, "station-b", "line-a", 33_000, 33_000, 0, 0));
		var timetable = new RouteTimetable(
			List.of(calendar), List.of(), List.of(route), List.of(trip), stops,
			List.of(), List.of(), null, RouteAccessData.empty());
		RaptorCompiledTimetable compiled = new RouteTimetableRaptorPlanner().compile(timetable);
		var query = new ReverseTimetableRaptorPlanner.Query(
			"station-a", "station-b", SERVICE_DATE, 0, 33_000, 0, PROFILE_BIT, 30,
			MobilityPreset.SLOW, 3_600, false, () -> false);
		var limits = new JourneyProfileResourcePolicy.ProfilePlanningLimits(100_000L, 32, 32, 32);
		var tracker = new ReverseRaptorTripIndex.ReverseLimitTracker(limits, null);
		var trips = ReverseRaptorTripIndex.ReverseTrips.of(
			SERVICE_DATE, SERVICE_DATE, SERVICE_DATE,
			ignored -> compiled.activeServiceDay(SERVICE_DATE),
			ignored -> RaptorRealtimeOverlay.empty(),
			tracker, () -> false);
		return new ReverseRaptorWindowedSearch(
			query, compiled, trips, tracker,
			compiled.stationIndex("station-a"), compiled.stationIndex("station-b"));
	}
}
