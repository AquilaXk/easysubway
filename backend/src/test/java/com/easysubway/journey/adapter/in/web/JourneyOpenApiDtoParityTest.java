package com.easysubway.journey.adapter.in.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.easysubway.common.json.SharedObjectMappers;
import com.easysubway.journey.application.JourneyAlternatives;
import com.easysubway.journey.application.JourneyCandidate;
import com.easysubway.journey.application.JourneyExecutionResult;
import com.easysubway.journey.application.JourneyRequest;
import com.easysubway.journey.application.ServiceDayResolver;
import com.fasterxml.jackson.databind.JsonNode;
import java.io.IOException;
import java.lang.reflect.RecordComponent;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.yaml.snakeyaml.Yaml;

@DisplayName("Journey V3 OpenAPI-to-Java DTO parity gate")
class JourneyOpenApiDtoParityTest {

	private static final Path OPENAPI = Path.of("../contracts/api/journey-v3.openapi.yaml");

	@Test
	@DisplayName("JourneySearchRequest OpenAPI properties and enums match JourneySearchController and JourneyRequest DTOs")
	void journeySearchRequestOpenApiMatchesJavaDtos() throws IOException {
		Map<String, Object> doc = loadOpenApi();
		Map<String, Object> requestSchema = schema(doc, "JourneySearchRequest");

		Set<String> openApiRequired = Set.copyOf(stringList(requestSchema.get("required")));
		Set<String> openApiProperties = map(requestSchema.get("properties")).keySet();

		assertThat(JourneySearchController.REQUIRED_FIELDS)
			.as("JourneySearchController.REQUIRED_FIELDS must equal OpenAPI JourneySearchRequest.required")
			.containsExactlyInAnyOrderElementsOf(openApiRequired);
		assertThat(JourneySearchController.ALLOWED_FIELDS)
			.as("JourneySearchController.ALLOWED_FIELDS must equal OpenAPI JourneySearchRequest.properties")
			.containsExactlyInAnyOrderElementsOf(openApiProperties);

		Set<String> dtoFields = Arrays.stream(JourneyRequest.class.getRecordComponents())
			.map(RecordComponent::getName)
			.filter(name -> !"cancellationSignal".equals(name))
			.collect(Collectors.toSet());
		assertThat(dtoFields)
			.as("JourneyRequest record components (minus internal cancellationSignal) must equal OpenAPI JourneySearchRequest.properties")
			.containsExactlyInAnyOrderElementsOf(openApiProperties);

		assertEnumParity(doc, "TimePolicy", JourneyRequest.TimePolicy.values());
		assertEnumParity(doc, "WalkingPace", JourneyRequest.WalkingPace.values());
		assertEnumParity(doc, "MobilityProfile", JourneyRequest.MobilityProfile.values());
		assertEnumParity(doc, "ConstraintMode", JourneyRequest.ConstraintMode.values());
		assertEnumParity(doc, "FarePreference", JourneyRequest.FarePreference.values());

		Map<String, Object> profileRequestSchema = schema(doc, "JourneyProfileRequest");
		Set<String> profileRequired = Set.copyOf(stringList(profileRequestSchema.get("required")));
		Set<String> profileProperties = map(profileRequestSchema.get("properties")).keySet();
		assertThat(JourneyProfileRequestDecoder.REQUIRED_FIELDS)
			.as("JourneyProfileRequestDecoder.REQUIRED_FIELDS must equal OpenAPI JourneyProfileRequest.required")
			.containsExactlyInAnyOrderElementsOf(profileRequired);
		assertThat(JourneyProfileRequestDecoder.ALLOWED_FIELDS)
			.as("JourneyProfileRequestDecoder.ALLOWED_FIELDS must equal OpenAPI JourneyProfileRequest.properties")
			.containsExactlyInAnyOrderElementsOf(profileProperties);
	}

	@Test
	@DisplayName("JourneyRideLeg OpenAPI properties and serviceClass enum match RideLegResponse and JourneyCandidate.Ride")
	void journeyRideLegOpenApiMatchesJavaDtos() throws IOException {
		Map<String, Object> doc = loadOpenApi();
		Map<String, Object> rideLegSchema = schema(doc, "JourneyRideLeg");
		Map<String, Object> properties = map(rideLegSchema.get("properties"));

		Set<String> responseDtoFields = Arrays.stream(JourneySearchResponseMapper.RideLegResponse.class.getRecordComponents())
			.map(RecordComponent::getName)
			.collect(Collectors.toSet());
		assertThat(responseDtoFields)
			.as("RideLegResponse record components must equal OpenAPI JourneyRideLeg.properties")
			.containsExactlyInAnyOrderElementsOf(properties.keySet());

		List<String> openApiServiceClasses = stringList(map(properties.get("serviceClass")).get("enum"));
		assertThat(JourneyCandidate.Ride.ALLOWED_SERVICE_CLASSES)
			.as("JourneyCandidate.Ride.ALLOWED_SERVICE_CLASSES must equal OpenAPI JourneyRideLeg.serviceClass enum")
			.containsExactlyInAnyOrderElementsOf(openApiServiceClasses);
	}

	@Test
	@DisplayName("JourneySearchResponseMapper serializes explicit serviceClass for SUBWAY and ITX_CHEONGCHUN rides")
	void serializesExplicitServiceClassForSubwayAndItxRides() {
		Instant dep = Instant.parse("2026-09-02T00:00:00Z");
		Instant arr = Instant.parse("2026-09-02T00:15:00Z");
		List<JourneyCandidate.Stop> stops = List.of(
			new JourneyCandidate.Stop("st-a", null, dep, null, null),
			new JourneyCandidate.Stop("st-b", arr, null, null, null)
		);

		JourneyCandidate.Ride subwayRide = new JourneyCandidate.Ride(
			"line-gc", "trip-gc", "st-end", "st-a", "st-b", "LOCAL",
			dep, arr, null, null, stops, List.of(), List.of(), List.of(), "SUBWAY");
		JourneyCandidate.Ride itxRide = new JourneyCandidate.Ride(
			"line-itx", "trip-itx", "st-end", "st-a", "st-b", "EXPRESS",
			dep, arr, null, null, stops, List.of(), List.of(), List.of(), "ITX_CHEONGCHUN");

		assertThatThrownBy(() -> new JourneyCandidate.Ride(
			"line-x", "trip-x", "st-end", "st-a", "st-b", "LOCAL",
			dep, arr, null, null, stops, List.of(), List.of(), List.of(), "KTX"))
			.isInstanceOf(IllegalStateException.class)
			.hasMessageContaining("serviceClass");

		JourneyCandidate subwayCandidate = candidate("j-sub", dep, arr, subwayRide);
		JourneyCandidate itxCandidate = candidate("j-itx", dep, arr, itxRide);

		JsonNode subwayJson = SharedObjectMappers.valueToStandardTree(
			JourneySearchResponseMapper.mapJourney(subwayCandidate, true));
		JsonNode itxJson = SharedObjectMappers.valueToStandardTree(
			JourneySearchResponseMapper.mapJourney(itxCandidate, true));
		assertThat(subwayJson.path("legs").get(0).path("serviceClass").textValue()).isEqualTo("SUBWAY");
		assertThat(itxJson.path("legs").get(0).path("serviceClass").textValue()).isEqualTo("ITX_CHEONGCHUN");
	}

	private static JourneyCandidate candidate(String id, Instant dep, Instant arr, JourneyCandidate.Ride ride) {
		return new JourneyCandidate(
			id, dep, arr, null, null, 900L, 0, 0L,
			JourneyCandidate.TimeSource.TIMETABLE,
			JourneyCandidate.Accessibility.ofStairAccess(false, false),
			JourneyCandidate.Fare.unavailable(),
			List.of(ride),
			List.of(JourneyAlternatives.Category.FASTEST)
		);
	}

	private static void assertEnumParity(Map<String, Object> doc, String schemaName, Enum<?>[] javaValues) {
		List<String> openApiValues = stringList(schema(doc, schemaName).get("enum"));
		List<String> enumNames = Arrays.stream(javaValues).map(Enum::name).toList();
		assertThat(enumNames)
			.as("Java enum for " + schemaName + " must match OpenAPI enum")
			.containsExactlyInAnyOrderElementsOf(openApiValues);
	}

	@SuppressWarnings("unchecked")
	private static Map<String, Object> loadOpenApi() throws IOException {
		return new Yaml().load(Files.readString(OPENAPI));
	}

	@SuppressWarnings("unchecked")
	private static Map<String, Object> schema(Map<String, Object> doc, String name) {
		return map(map(map(doc.get("components")).get("schemas")).get(name));
	}

	@SuppressWarnings("unchecked")
	private static Map<String, Object> map(Object value) {
		assertThat(value).isInstanceOf(Map.class);
		return (Map<String, Object>) value;
	}

	@SuppressWarnings("unchecked")
	private static List<String> stringList(Object value) {
		assertThat(value).isInstanceOf(List.class);
		return ((List<Object>) value).stream().map(String::valueOf).toList();
	}
}
