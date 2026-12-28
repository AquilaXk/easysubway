package com.easysubway.journey.adapter.in.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.easysubway.journey.application.JourneyRaptorQuery;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.Test;

class JourneyProfileRequestDecoderTest {

	private static final BooleanSupplier CANCELLED = () -> true;

	@Test
	void decodesDepartBetweenWithCommonFieldsOffsetInstantsAndCallerCancellation() {
		JourneyRaptorQuery query = decode(temporal(
			"{\"kind\":\"DEPART_BETWEEN\",\"earliestReadyAt\":\"2026-09-01T09:00:00+09:00\","
				+ "\"latestReadyAt\":\"2026-09-01T09:05:00+09:00\"}"));

		assertThat(query.requestId()).isEqualTo("01ARZ3NDEKTSV4RRFFQ69G5FAV");
		assertThat(query.originStationId()).isEqualTo("station-a");
		assertThat(query.destinationStationId()).isEqualTo("station-b");
		assertThat(query.timePolicy().name()).isEqualTo("TIMETABLE_REQUIRED");
		assertThat(query.walkingPace().name()).isEqualTo("STANDARD");
		assertThat(query.mobilityProfile().name()).isEqualTo("STEP_FREE");
		assertThat(query.constraintMode().name()).isEqualTo("REQUIRE_STEP_FREE");
		assertThat(query.maxTransfers()).isEqualTo(2);
		assertThat(query.alternativeCount()).isEqualTo(3);
		assertThat(query.cancellationSignal()).isSameAs(CANCELLED);
		assertThat(query.isCancelled()).isTrue();
		assertThat(query.temporalQuery()).isEqualTo(new JourneyRaptorQuery.DepartBetween(
			Instant.parse("2026-09-01T00:00:00Z"), Instant.parse("2026-09-01T00:05:00Z")));
	}

	@Test
	void decodesArriveByWithoutAddingDepartBetweenWholeSecondRules() {
		JourneyRaptorQuery query = decode(temporal(
			"{\"kind\":\"ARRIVE_BY\",\"earliestReadyAt\":\"2026-09-01T09:00:00.500+09:00\","
				+ "\"arrivalDeadline\":\"2026-09-01T09:05:00.250+09:00\"}"));

		assertThat(query.temporalQuery()).isEqualTo(new JourneyRaptorQuery.ArriveBy(
			Instant.parse("2026-09-01T00:00:00.500Z"), Instant.parse("2026-09-01T00:05:00.250Z")));
	}

	@Test
	void decodesLastConnectionServiceDate() {
		JourneyRaptorQuery query = decode(temporal("{\"kind\":\"LAST_CONNECTION\",\"serviceDate\":\"2026-09-01\"}"));

		assertThat(query.temporalQuery()).isEqualTo(
			new JourneyRaptorQuery.LastConnection(LocalDate.of(2026, 9, 1)));
		assertThat(query.excludeLines()).isEmpty();
		assertThat(query.excludeExpress()).isFalse();
		assertThat(query.farePreference()).isEqualTo(com.easysubway.journey.application.JourneyRequest.FarePreference.BALANCED);
		assertThat(query.avoidCrowded()).isFalse();
	}

	@Test
	void decodesOptionalRoutePreferenceAndExclusionFields() {
		String json = temporal("{\"kind\":\"ARRIVE_BY\",\"earliestReadyAt\":\"2026-09-01T09:00:00+09:00\","
			+ "\"arrivalDeadline\":\"2026-09-01T09:30:00+09:00\"}")
			.replace("\"alternativeCount\":3}",
				"\"alternativeCount\":3,\"excludeLines\":[\"line-8604048b6430\",\"shinbundang\"],"
					+ "\"excludeExpress\":true,\"farePreference\":\"LOWEST_FARE\",\"avoidCrowded\":true}");

		JourneyRaptorQuery query = decode(json);
		assertThat(query.excludeLines()).containsExactlyInAnyOrder("line-8604048b6430", "shinbundang");
		assertThat(query.excludeExpress()).isTrue();
		assertThat(query.farePreference()).isEqualTo(
			com.easysubway.journey.application.JourneyRequest.FarePreference.LOWEST_FARE);
		assertThat(query.avoidCrowded()).isTrue();
	}

	@Test
	void rejectsInvalidOptionalRoutePreferenceAndExclusionFields() {
		String base = temporal("{\"kind\":\"LAST_CONNECTION\",\"serviceDate\":\"2026-09-01\"}");
		assertInvalid(base.replace("\"alternativeCount\":3}", "\"alternativeCount\":3,\"excludeLines\":[\"dup\",\"dup\"]}"));
		assertInvalid(base.replace("\"alternativeCount\":3}", "\"alternativeCount\":3,\"excludeLines\":[\" \"]}"));
		assertInvalid(base.replace("\"alternativeCount\":3}", "\"alternativeCount\":3,\"excludeLines\":[123]}"));
		assertInvalid(base.replace("\"alternativeCount\":3}", "\"alternativeCount\":3,\"excludeLines\":\"line-1\"}"));
		assertInvalid(base.replace("\"alternativeCount\":3}", "\"alternativeCount\":3,\"excludeExpress\":\"true\"}"));
		assertInvalid(base.replace("\"alternativeCount\":3}", "\"alternativeCount\":3,\"farePreference\":\"CHEAPEST\"}"));
		assertInvalid(base.replace("\"alternativeCount\":3}", "\"alternativeCount\":3,\"avoidCrowded\":1}"));
		assertInvalid(base.replace("\"alternativeCount\":3}", "\"alternativeCount\":3,\"unknownOption\":true}"));
		assertInvalid("[]");
		assertInvalid(base.replace("\"requestId\":\"01ARZ3NDEKTSV4RRFFQ69G5FAV\"", "\"requestId\":123"));
		assertThatThrownBy(() -> JourneyProfileRequestDecoder.decode(null, CANCELLED))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessage("invalid Journey profile request");
		assertThatThrownBy(() -> JourneyProfileRequestDecoder.decode(new byte[0], CANCELLED))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessage("invalid Journey profile request");
		assertThatThrownBy(() -> JourneyProfileRequestDecoder.decode(base.getBytes(StandardCharsets.UTF_8), null))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessage("invalid Journey profile request");
		StringBuilder tooMany = new StringBuilder();
		var tooManySet = new java.util.HashSet<String>();
		for (int i = 0; i < 33; i += 1) {
			if (i > 0) tooMany.append(',');
			tooMany.append("\"line-").append(i).append('"');
			tooManySet.add("line-" + i);
		}
		assertInvalid(base.replace("\"alternativeCount\":3}", "\"alternativeCount\":3,\"excludeLines\":[" + tooMany + "]}"));
		assertThatThrownBy(() -> new JourneyRaptorQuery(
			"01ARZ3NDEKTSV4RRFFQ69G5FAV", "station-a", "station-b", null,
			new JourneyRaptorQuery.LastConnection(LocalDate.of(2026, 9, 1)),
			com.easysubway.journey.application.JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			com.easysubway.journey.application.JourneyRequest.WalkingPace.STANDARD,
			com.easysubway.journey.application.JourneyRequest.MobilityProfile.STEP_FREE,
			com.easysubway.journey.application.JourneyRequest.ConstraintMode.REQUIRE_STEP_FREE,
			2, 3, CANCELLED, tooManySet, false,
			com.easysubway.journey.application.JourneyRequest.FarePreference.BALANCED, false))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("excludeLines");
	}

	@Test
	void rejectsDuplicateExtraMissingAndTrailingJson() {
		assertInvalid(temporal("{\"kind\":\"LAST_CONNECTION\",\"serviceDate\":\"2026-09-01\"}")
			.replace("\"originStationId\"", "\"requestId\":\"01ARZ3NDEKTSV4RRFFQ69G5FAV\",\"originStationId\""));
		assertInvalid(temporal("{\"kind\":\"LAST_CONNECTION\",\"serviceDate\":\"2026-09-01\",\"extra\":true}"));
		assertInvalid(temporal("{\"kind\":\"LAST_CONNECTION\",\"serviceDate\":\"2026-09-01\"}")
			.replace(",\"alternativeCount\":3", ""));
		assertInvalid(temporal("{\"kind\":\"LAST_CONNECTION\",\"serviceDate\":\"2026-09-01\"}") + " []");
	}

	@Test
	void rejectsWrongTypesOverflowUnsupportedTemporalLocalTimestampsInvalidDatesAndBounds() {
		assertInvalid(temporal("{\"kind\":\"LAST_CONNECTION\",\"serviceDate\":\"2026-09-01\"}")
			.replace("\"maxTransfers\":2", "\"maxTransfers\":\"2\""));
		assertInvalid(temporal("{\"kind\":\"LAST_CONNECTION\",\"serviceDate\":\"2026-09-01\"}")
			.replace("\"maxTransfers\":2", "\"maxTransfers\":2147483648"));
		assertInvalid(temporal("{\"kind\":\"DEPART_AT\",\"readyAt\":\"2026-09-01T09:00:00+09:00\"}"));
		assertInvalid(temporal("{\"kind\":\"DEPART_BETWEEN\",\"earliestReadyAt\":\"2026-09-01T09:00:00\","
			+ "\"latestReadyAt\":\"2026-09-01T09:05:00+09:00\"}"));
		assertInvalid(temporal("{\"kind\":\"LAST_CONNECTION\",\"serviceDate\":\"2026-02-30\"}"));
		assertInvalid(temporal("{\"kind\":\"DEPART_BETWEEN\",\"earliestReadyAt\":\"2026-09-01T09:05:00+09:00\","
			+ "\"latestReadyAt\":\"2026-09-01T09:00:00+09:00\"}"));
		assertInvalid(temporal("{\"kind\":\"LAST_CONNECTION\",\"serviceDate\":\"2026-09-01\"}")
			.replace("\"mobilityProfile\":\"STEP_FREE\"", "\"mobilityProfile\":\"NO_STAIRS\"")
			.replace("\"constraintMode\":\"REQUIRE_STEP_FREE\"", "\"constraintMode\":\"NONE\""));
		assertInvalid(temporal("null"));
		assertInvalid(temporal("{\"kind\":123}"));
	}

	private static JourneyRaptorQuery decode(String json) {
		return JourneyProfileRequestDecoder.decode(json.getBytes(StandardCharsets.UTF_8), CANCELLED);
	}

	private static void assertInvalid(String json) {
		assertThatThrownBy(() -> decode(json)).isInstanceOf(IllegalArgumentException.class)
			.hasMessage("invalid Journey profile request");
	}

	private static String temporal(String temporalQuery) {
		return "{" + "\"requestId\":\"01ARZ3NDEKTSV4RRFFQ69G5FAV\","
			+ "\"originStationId\":\"station-a\",\"destinationStationId\":\"station-b\","
			+ "\"temporalQuery\":" + temporalQuery + ",\"timePolicy\":\"TIMETABLE_REQUIRED\","
			+ "\"walkingPace\":\"STANDARD\",\"mobilityProfile\":\"STEP_FREE\","
			+ "\"constraintMode\":\"REQUIRE_STEP_FREE\",\"maxTransfers\":2,\"alternativeCount\":3}";
	}
}
