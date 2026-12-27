package com.easysubway.common.json;

import com.fasterxml.jackson.core.JsonFactory;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.StreamReadFeature;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectReader;
import com.fasterxml.jackson.databind.ObjectWriter;
import com.fasterxml.jackson.databind.json.JsonMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;

/**
 * Shared Jackson JSON helpers built via immutable {@link JsonMapper#builder()} configuration.
 *
 * <p>Exposes read/write/node operations rather than leaking shared mutable {@link ObjectMapper}
 * instances, keeping call sites safe for Jackson 3 migration and SpotBugs {@code MS_EXPOSE_REP}.
 */
public final class SharedObjectMappers {

	private static final ObjectMapper STANDARD = JsonMapper.builder().build();
	private static final ObjectReader STANDARD_READER = STANDARD.reader();
	private static final ObjectWriter STANDARD_WRITER = STANDARD.writer();

	private static final ObjectMapper STRICT = JsonMapper.builder(
		JsonFactory.builder()
			.enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
			.build()
	)
		.enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
		.build();
	private static final ObjectReader STRICT_READER = STRICT.reader();

	private SharedObjectMappers() {
	}

	public static JsonNode readStrictTree(byte[] bytes) throws IOException {
		return STRICT_READER.readTree(bytes);
	}

	public static JsonNode readStrictTree(String json) throws JsonProcessingException {
		return STRICT_READER.readTree(json);
	}

	public static JsonNode readStandardTree(String json) throws JsonProcessingException {
		return STANDARD_READER.readTree(json);
	}

	public static String writeStandardString(Object value) throws JsonProcessingException {
		return STANDARD_WRITER.writeValueAsString(value);
	}

	public static JsonNode valueToStandardTree(Object value) {
		return STANDARD.valueToTree(value);
	}

	public static ObjectNode createObjectNode() {
		return STANDARD.createObjectNode();
	}

	public static ArrayNode createArrayNode() {
		return STANDARD.createArrayNode();
	}

	/**
	 * Creates a fresh module-registered mapper for non-Spring test/fallback constructors that require
	 * an {@link ObjectMapper} parameter. Production beans inject Spring's configured mapper.
	 */
	public static ObjectMapper newDefaultMapperWithModules() {
		return JsonMapper.builder().findAndAddModules().build();
	}
}
