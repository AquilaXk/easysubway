package com.easysubway.common.json;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("SharedObjectMappers")
class SharedObjectMappersTest {

	@Test
	@DisplayName("strict reader rejects duplicate keys and trailing tokens")
	void strictReaderRejectsDuplicateKeysAndTrailingTokens() throws IOException {
		JsonNode valid = SharedObjectMappers.readStrictTree("{\"a\":1}".getBytes(StandardCharsets.UTF_8));
		assertThat(valid.get("a").asInt()).isEqualTo(1);
		assertThat(SharedObjectMappers.readStrictTree("{\"b\":2}").get("b").asInt()).isEqualTo(2);

		assertThatThrownBy(() -> SharedObjectMappers.readStrictTree("{\"a\":1,\"a\":2}".getBytes(StandardCharsets.UTF_8)))
			.isInstanceOf(IOException.class);
		assertThatThrownBy(() -> SharedObjectMappers.readStrictTree("{\"a\":1} trailing"))
			.isInstanceOf(IOException.class);
	}

	@Test
	@DisplayName("standard helpers serialize, parse, and create JSON tree nodes")
	void standardHelpersRoundTripJson() throws IOException {
		ObjectNode obj = SharedObjectMappers.createObjectNode();
		ArrayNode arr = SharedObjectMappers.createArrayNode();
		arr.add("x");
		obj.set("items", arr);

		String json = SharedObjectMappers.writeStandardString(obj);
		assertThat(json).isEqualTo("{\"items\":[\"x\"]}");
		assertThat(SharedObjectMappers.readStandardTree(json).get("items").get(0).asText()).isEqualTo("x");
		assertThat(SharedObjectMappers.valueToStandardTree(Map.of("k", "v")).get("k").asText()).isEqualTo("v");
	}

	@Test
	@DisplayName("newDefaultMapperWithModules supports Java time serialization")
	void newDefaultMapperWithModulesSupportsJavaTime() throws IOException {
		ObjectMapper mapper = SharedObjectMappers.newDefaultMapperWithModules();
		Instant now = Instant.parse("2026-12-27T00:00:00Z");
		String encoded = mapper.writeValueAsString(now);
		assertThat(mapper.readValue(encoded, Instant.class)).isEqualTo(now);
	}
}
