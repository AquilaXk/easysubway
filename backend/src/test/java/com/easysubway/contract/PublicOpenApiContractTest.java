package com.easysubway.contract;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.easysubway.common.web.ApiResponse;
import com.easysubway.journey.application.JourneyApplicationDeadlineExecutor;
import com.easysubway.journey.application.JourneyProfileDeadlineExecutor;
import com.easysubway.journey.application.JourneyProfileResourcePolicy;
import com.easysubway.journey.application.JourneySessionService;
import com.easysubway.journey.application.StationTimetableSearchService;
import com.easysubway.train.domain.TrainSearchModels;
import com.fasterxml.jackson.databind.BeanDescription;
import com.fasterxml.jackson.databind.JavaType;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.introspect.BeanPropertyDefinition;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.Reader;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.DefaultParameterNameDiscoverer;
import org.springframework.core.MethodParameter;
import org.springframework.core.ParameterNameDiscoverer;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.ValueConstants;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.mvc.method.RequestMappingInfo;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;
import org.yaml.snakeyaml.Yaml;

/**
 * 공개 OpenAPI 계약 파일의 <strong>구조</strong>가 실제 controller와 어긋나면 실패하는 계약 게이트.
 *
 * <p>계약 파일은 저장소 밖의 클라이언트가 요청을 조립하는 정본이므로, 어긋난 채로 남아 있으면
 * 서버가 거부하는 요청이 생성된다. 그 어긋남이 아무 경보 없이 남아 있던 것이 이 게이트를 만든
 * 이유다(이슈 #37).
 *
 * <p><strong>검사하는 것</strong>은 아래 각 테스트의 {@code @DisplayName}이 말하는 범위가 전부다 —
 * endpoint 실재와 소유 경로 완전성, Spring이 강제하는 binding의 required 선언, 유령 parameter
 * 부재, 요청 본문의 유무·required·media type, 성공 응답의 상태 코드·본문 유무·스키마(Java DTO
 * property·enum·sealed oneOf 정합), 실제 MockMvc 응답 JSON payload의 OpenAPI 스키마 검증,
 * security scheme을 참조하는 operation의 401 선언, component 참조.
 *
 * <p><strong>검사하지 않는 것</strong>:
 * <ul>
 *   <li>모든 분기의 오류 응답(4xx·5xx)이 실제로 그 상태로 나오는지, 그리고 실제로 나는 오류 응답이
 *       전부 선언됐는지의 전수 실행 검증.</li>
 *   <li>{@code /api/v3/journeys/profile}의 동적 {@code ObjectNode} 직렬화 스키마는 별도 프로필
 *       매퍼·컨트롤러 테스트에서 검증한다.</li>
 * </ul>
 *
 * <p>새 계약 파일을 게이트에 넣으려면 {@link #SPECS}에 파일 이름과 그 파일이 소유하는 경로
 * 접두사만 추가하면 된다. 검사 규칙은 파일마다 다시 쓰지 않는다.
 */
@SpringBootTest(properties = {
	"easysubway.journey-v3.session-web.enabled=true",
	"easysubway.journey-v3.search-web.enabled=true",
	"easysubway.journey.profile.max-request-bytes=65536"
})
@AutoConfigureMockMvc(addFilters = false)
@DisplayName("공개 OpenAPI 계약과 controller mapping 정합")
class PublicOpenApiContractTest {

	private static final Path CONTRACTS_DIRECTORY = Path.of("..", "contracts", "api");

	/**
	 * 게이트 대상 계약 파일과 그 파일이 소유하는 경로 접두사.
	 *
	 * <p>소유 접두사는 "이 파일이 그 경로 전부를 기술해야 한다"는 뜻이다. 접두사 안의 mapping이
	 * 계약에 없으면 실패하므로, 새 endpoint를 계약에 적지 않고 추가하는 것을 막는다.
	 */
	private static final List<SpecUnderTest> SPECS = List.of(
		new SpecUnderTest("journey-v3.openapi.yaml", List.of("/api/v3/journeys/", "/api/v3/station-timetables/")),
		new SpecUnderTest("realtime-api.openapi.yaml", List.of("/api/v1/realtime/")),
		new SpecUnderTest("report-api.openapi.yaml", List.of("/api/v1/report-uploads", "/api/v1/reports")),
		new SpecUnderTest("train-api.openapi.yaml", List.of("/api/v1/trains/")),
		new SpecUnderTest("station-facility-status-api.openapi.yaml", List.of("/api/v1/stations/"))
	);

	/**
	 * OpenAPI 3.0은 {@code Content-Type}·{@code Accept}·{@code Authorization} header parameter를
	 * 무시하도록 정하고 있다. 이 값들은 각각 requestBody content, responses content,
	 * securitySchemes로 기술해야 하므로 parameter 대조에서 제외한다.
	 */
	private static final Set<String> HEADERS_DESCRIBED_ELSEWHERE = Set.of(
		"content-type",
		"accept",
		"authorization"
	);

	private static final ParameterNameDiscoverer PARAMETER_NAMES = new DefaultParameterNameDiscoverer();
	private static final Set<String> MANUAL_REQUEST_BODY_HANDLERS = Set.of(
		"com.easysubway.journey.adapter.in.web.JourneySearchController#search",
		"com.easysubway.journey.adapter.in.web.JourneyProfileController#profile",
		"com.easysubway.journey.adapter.in.web.JourneySessionController#issue",
		"com.easysubway.journey.adapter.in.web.StationTimetableSearchController#search"
	);

	@MockitoBean
	private JourneySessionService journeySessionService;

	@MockitoBean
	private JourneyApplicationDeadlineExecutor journeyApplicationDeadlineExecutor;

	@MockitoBean
	private JourneyProfileDeadlineExecutor journeyProfileDeadlineExecutor;

	@MockitoBean
	private JourneyProfileResourcePolicy journeyProfileResourcePolicy;

	@MockitoBean
	private StationTimetableSearchService stationTimetableSearchService;

	@Autowired
	@Qualifier("requestMappingHandlerMapping")
	private RequestMappingHandlerMapping handlerMapping;

	@Autowired
	private MockMvc mockMvc;

	@Autowired
	private ObjectMapper objectMapper;

	@Test
	@DisplayName("계약에 선언된 operation은 실재하고, 계약이 소유한 경로에는 선언되지 않은 mapping이 없다")
	void declaredOperationsExistAndOwnedSurfaceIsFullyDeclared() {
		Map<OperationKey, HandlerMethod> handlers = handlers();
		List<String> violations = new ArrayList<>();

		for (SpecUnderTest spec : SPECS) {
			Map<String, Object> document = load(spec);
			Set<OperationKey> declared = new LinkedHashSet<>();
			for (Map.Entry<String, Object> pathEntry : paths(document).entrySet()) {
				for (String httpMethod : operations(pathEntry.getValue()).keySet()) {
					OperationKey key = new OperationKey(httpMethod, pathEntry.getKey());
					declared.add(key);
					if (!handlers.containsKey(key)) {
						violations.add(spec.fileName() + ": " + key + " 를 선언했지만 그런 controller mapping이 없다");
					}
				}
			}
			for (Map.Entry<OperationKey, HandlerMethod> handler : handlers.entrySet()) {
				OperationKey key = handler.getKey();
				if (!spec.owns(key.path()) || declared.contains(key)) {
					continue;
				}
				violations.add(spec.fileName() + ": " + key + " 가 계약에 없다"
					+ " (" + handler.getValue().getShortLogMessage() + ")");
			}
			for (String unmapped : pathsWithoutExplicitHttpMethod()) {
				if (spec.owns(unmapped)) {
					violations.add(spec.fileName() + ": " + unmapped
						+ " mapping이 HTTP method를 지정하지 않아 계약으로 기술할 수 없다");
				}
			}
		}

		assertThat(violations).as("계약 endpoint 정합").isEmpty();
	}

	@Test
	@DisplayName("controller가 요구하는 parameter·요청 본문이 계약에 그대로 선언돼 있다")
	void requestBindingsMatchDeclaredParametersAndBody() {
		Map<OperationKey, HandlerMethod> handlers = handlers();
		List<String> violations = new ArrayList<>();

		for (SpecUnderTest spec : SPECS) {
			forEachOperation(spec, handlers, (key, handler, operation) -> {
				List<Binding> bindings = bindings(handler);
				List<Map<String, Object>> declaredParameters = parameters(operation);

				for (Map<String, Object> parameter : declaredParameters) {
					String in = text(parameter.get("in"));
					String name = text(parameter.get("name"));
					if ("header".equals(in) && HEADERS_DESCRIBED_ELSEWHERE.contains(lower(name))) {
						violations.add(spec.fileName() + ": " + key + " 의 header parameter '" + name
							+ "' 는 OpenAPI가 무시하는 이름이다. requestBody·responses·securitySchemes로 기술한다");
						continue;
					}
					if (bindings.stream().noneMatch(binding -> binding.matches(in, name))) {
						violations.add(spec.fileName() + ": " + key + " 가 " + in + " parameter '" + name
							+ "' 를 선언했지만 controller는 받지 않는다");
					}
				}

				for (Binding binding : bindings) {
					if (!binding.required()) {
						// 선택 parameter의 선언 여부는 계약 저자의 판단으로 둔다. 서버가 거부하는
						// 요청을 만들어 내는 결손은 필수 parameter 누락 쪽이다.
						continue;
					}
					if ("header".equals(binding.in()) && HEADERS_DESCRIBED_ELSEWHERE.contains(lower(binding.name()))) {
						continue;
					}
					boolean declared = declaredParameters.stream()
						.anyMatch(parameter -> binding.matches(text(parameter.get("in")), text(parameter.get("name")))
							&& Boolean.TRUE.equals(parameter.get("required")));
					if (!declared) {
						violations.add(spec.fileName() + ": " + key + " 는 " + binding.in() + " parameter '"
							+ binding.name() + "' 를 반드시 요구하는데 계약에 required로 선언되지 않았다");
					}
				}

				boolean handlerReadsBody = readsRequestBody(handler);
				Object declaredBody = operation.get("requestBody");
				if (handlerReadsBody && declaredBody == null) {
					violations.add(spec.fileName() + ": " + key + " 는 요청 본문을 읽는데 계약에 requestBody가 없다");
				} else if (!handlerReadsBody && declaredBody != null) {
					violations.add(spec.fileName() + ": " + key + " 는 요청 본문을 읽지 않는데 계약에 requestBody가 있다");
				} else if (handlerReadsBody) {
					Map<String, Object> body = asMap(declaredBody);
					if (content(body).isEmpty()) {
						violations.add(spec.fileName() + ": " + key + " 의 requestBody에 media type이 없다");
					}
					if (requiresRequestBody(handler) && !Boolean.TRUE.equals(body.get("required"))) {
						violations.add(spec.fileName() + ": " + key
							+ " 는 요청 본문이 없으면 거부하는데 계약의 requestBody가 required가 아니다");
					}
				}
			}, violations);
		}

		assertThat(violations).as("요청 parameter·본문 정합").isEmpty();
	}

	@Test
	@DisplayName("성공 응답의 상태 코드와 본문 유무가 handler signature와 일치한다")
	void successResponsesMatchHandlerSignature() {
		Map<OperationKey, HandlerMethod> handlers = handlers();
		List<String> violations = new ArrayList<>();

		for (SpecUnderTest spec : SPECS) {
			forEachOperation(spec, handlers, (key, handler, operation) -> {
				String successStatus = successStatus(handler);
				Map<String, Object> responses = responses(operation);
				Object declared = responses.get(successStatus);
				if (declared == null) {
					violations.add(spec.fileName() + ": " + key + " 의 성공 응답 " + successStatus
						+ " 가 계약에 없다 (선언된 상태 코드: " + responses.keySet() + ")");
					return;
				}
				boolean hasBody = handler.getMethod().getReturnType() != void.class;
				boolean declaresContent = !content(asMap(declared)).isEmpty();
				if (hasBody && !declaresContent) {
					violations.add(spec.fileName() + ": " + key + " 는 응답 본문을 반환하는데 "
						+ successStatus + " 응답에 content가 없다");
				}
				if (!hasBody && declaresContent) {
					violations.add(spec.fileName() + ": " + key + " 는 응답 본문이 없는데 "
						+ successStatus + " 응답에 content가 있다");
				}
			}, violations);
		}

		assertThat(violations).as("성공 응답 정합").isEmpty();
	}

	@Test
	@DisplayName("security scheme을 참조하는 operation은 인증 실패 응답 401을 선언한다")
	void securedOperationsDeclareAuthFailureResponse() {
		// 이 저장소의 보호 경로는 httpBasic + 401 entry point를 쓴다. auth scheme을 제공하는
		// operation은 잘못된 자격 증명에 401을 반환하므로, 그 401을 계약이 빠뜨리면 생성
		// 클라이언트가 인증 실패를 모델링하지 못한다. 실제 리뷰에서 GET /reports/{reportId}가
		// 이 누락으로 걸렸다(#47). auth scheme을 선언하지 않는 operation의 filter-level 401
		// (예: 익명 전용 경로에 잘못된 Basic을 실은 경우)까지 전수 대조하는 것은 runtime
		// 검증이 필요해 #48 소관이다.
		Map<OperationKey, HandlerMethod> handlers = handlers();
		List<String> violations = new ArrayList<>();

		for (SpecUnderTest spec : SPECS) {
			forEachOperation(spec, handlers, (key, handler, operation) -> {
				if (!referencesSecurityScheme(operation)) {
					return;
				}
				if (!responses(operation).containsKey("401")) {
					violations.add(spec.fileName() + ": " + key
						+ " 는 security scheme을 참조하는데 인증 실패 응답 401을 선언하지 않았다"
						+ " (선언된 상태 코드: " + responses(operation).keySet() + ")");
				}
			}, violations);
		}

		assertThat(violations).as("security operation 인증 실패 응답").isEmpty();
	}

	@Test
	@DisplayName("계약이 선언한 component는 전부 참조되고, 모든 $ref는 실재하는 component를 가리킨다")
	void componentsAreAllReferencedAndResolvable() {
		List<String> violations = new ArrayList<>();

		for (SpecUnderTest spec : SPECS) {
			Map<String, Object> document = load(spec);
			Set<String> references = new LinkedHashSet<>();
			Set<String> securitySchemeUsages = new LinkedHashSet<>();
			collectReferences(document, references, securitySchemeUsages);

			Map<String, Object> components = asMap(document.get("components"));
			for (Map.Entry<String, Object> section : components.entrySet()) {
				for (String name : asMap(section.getValue()).keySet()) {
					if ("securitySchemes".equals(section.getKey())) {
						if (!securitySchemeUsages.contains(name)) {
							violations.add(spec.fileName() + ": securityScheme '" + name
								+ "' 가 선언만 되고 어떤 operation의 security에도 쓰이지 않는다");
						}
						continue;
					}
					String pointer = "#/components/" + section.getKey() + "/" + name;
					if (!references.contains(pointer)) {
						violations.add(spec.fileName() + ": " + pointer + " 가 선언만 되고 참조되지 않는다");
					}
				}
			}
			for (String reference : references) {
				if (!resolves(components, reference)) {
					violations.add(spec.fileName() + ": " + reference + " 가 실재하지 않는 component를 가리킨다");
				}
			}
		}

		assertThat(violations).as("component 참조 정합").isEmpty();
	}

	@Test
	@DisplayName("성공 응답 OpenAPI 스키마의 properties·required·type·enum·oneOf가 controller Java DTO와 일치한다")
	void successResponseSchemasMatchJavaTypesAndEnums() {
		Map<OperationKey, HandlerMethod> handlers = handlers();
		List<String> violations = new ArrayList<>();

		for (SpecUnderTest spec : SPECS) {
			Map<String, Object> document = load(spec);
			for (Map.Entry<String, Object> pathEntry : paths(document).entrySet()) {
				for (Map.Entry<String, Object> operationEntry : operations(pathEntry.getValue()).entrySet()) {
					OperationKey key = new OperationKey(operationEntry.getKey(), pathEntry.getKey());
					HandlerMethod handler = handlers.get(key);
					if (handler == null || handler.getMethod().getReturnType() == void.class) {
						continue;
					}
					String status = successStatus(handler);
					Map<String, Object> responseObj = asMap(responses(asMap(operationEntry.getValue())).get(status));
					Map<String, Object> jsonMedia = asMap(content(responseObj).get("application/json"));
					Map<String, Object> schema = asMap(jsonMedia.get("schema"));
					if (schema.isEmpty()) {
						continue;
					}
					JavaType bodyType = resolveResponseBodyJavaType(key, handler);
					if (bodyType == null) {
						// Dynamic ObjectNode response (e.g., /api/v3/journeys/profile) is validated via runtime JSON.
						continue;
					}
					validateJavaTypeAgainstSchema(
						spec.fileName() + " " + key + " [" + status + "]",
						bodyType,
						schema,
						document,
						new LinkedHashSet<>(),
						violations
					);
				}
			}
		}

		assertThat(violations).as("OpenAPI 성공 응답 스키마 ↔ Java DTO 정합").isEmpty();
	}

	@Test
	@DisplayName("요청 본문 OpenAPI 스키마의 비-deprecated properties·required·type·enum이 @RequestBody Java DTO와 일치한다")
	void requestBodySchemasMatchJavaTypesAndEnums() {
		Map<OperationKey, HandlerMethod> handlers = handlers();
		List<String> violations = new ArrayList<>();

		for (SpecUnderTest spec : SPECS) {
			Map<String, Object> document = load(spec);
			for (Map.Entry<String, Object> pathEntry : paths(document).entrySet()) {
				for (Map.Entry<String, Object> operationEntry : operations(pathEntry.getValue()).entrySet()) {
					OperationKey key = new OperationKey(operationEntry.getKey(), pathEntry.getKey());
					HandlerMethod handler = handlers.get(key);
					if (handler == null) {
						continue;
					}
					JavaType requestDtoType = resolveRequestBodyJavaType(handler);
					if (requestDtoType == null) {
						continue;
					}
					Map<String, Object> body = resolveRef(asMap(asMap(operationEntry.getValue()).get("requestBody")), document);
					Map<String, Object> jsonMedia = asMap(content(body).get("application/json"));
					Map<String, Object> rawSchema = asMap(jsonMedia.get("schema"));
					if (rawSchema.isEmpty()) {
						continue;
					}
					Map<String, Object> schema = flattenSchema(rawSchema, document);
					Map<String, Object> schemaProperties = asMap(schema.get("properties"));
					BeanDescription description = objectMapper.getDeserializationConfig().introspect(requestDtoType);
					Map<String, JavaType> javaProperties = new LinkedHashMap<>();
					for (BeanPropertyDefinition prop : description.findProperties()) {
						javaProperties.put(prop.getName(), prop.getPrimaryType());
					}
					String context = spec.fileName() + " " + key + " [requestBody]";
					if (schema.get("required") instanceof List<?> requiredList) {
						for (Object req : requiredList) {
							String reqName = String.valueOf(req);
							if (!javaProperties.containsKey(reqName)) {
								violations.add(context + ": OpenAPI required request property '" + reqName
									+ "' does not exist on Java DTO " + requestDtoType.getRawClass().getSimpleName());
							}
						}
					}
					for (Map.Entry<String, Object> propEntry : schemaProperties.entrySet()) {
						Map<String, Object> propSchema = flattenSchema(asMap(propEntry.getValue()), document);
						if (Boolean.TRUE.equals(propSchema.get("deprecated"))) {
							continue;
						}
						JavaType propType = javaProperties.get(propEntry.getKey());
						if (propType == null) {
							violations.add(context + ": OpenAPI request property '" + propEntry.getKey()
								+ "' does not exist on Java DTO " + requestDtoType.getRawClass().getSimpleName());
							continue;
						}
						validateJavaTypeAgainstSchema(
							context + "." + propEntry.getKey(),
							propType,
							propSchema,
							document,
							new LinkedHashSet<>(),
							violations
						);
					}
				}
			}
		}

		assertThat(violations).as("OpenAPI 요청 본문 스키마 ↔ Java DTO 정합").isEmpty();
	}

	@Test
	@DisplayName("모든 공개 계약의 4xx·5xx JSON 오류 응답은 해석 가능한 object 스키마와 required/properties를 선언한다")
	void errorResponseSchemasAreStructurallyDefined() {
		List<String> violations = new ArrayList<>();
		int checkedErrorResponses = 0;

		for (SpecUnderTest spec : SPECS) {
			Map<String, Object> document = load(spec);
			for (Map.Entry<String, Object> pathEntry : paths(document).entrySet()) {
				for (Map.Entry<String, Object> operationEntry : operations(pathEntry.getValue()).entrySet()) {
					OperationKey key = new OperationKey(operationEntry.getKey(), pathEntry.getKey());
					for (Map.Entry<String, Object> respEntry : responses(asMap(operationEntry.getValue())).entrySet()) {
						String status = respEntry.getKey();
						if (!(status.startsWith("4") || status.startsWith("5"))) {
							continue;
						}
						Map<String, Object> response = resolveRef(asMap(respEntry.getValue()), document);
						Map<String, Object> jsonMedia = asMap(content(response).get("application/json"));
						if (jsonMedia.isEmpty()) {
							continue;
						}
						checkedErrorResponses++;
						Map<String, Object> schema = flattenSchema(asMap(jsonMedia.get("schema")), document);
						String context = spec.fileName() + " " + key + " [" + status + "]";
						if (schema.isEmpty()) {
							violations.add(context + ": error response schema is empty or unresolved");
							continue;
						}
						if (!"object".equals(text(schema.get("type")))) {
							violations.add(context + ": error response schema must be type 'object', got '"
								+ text(schema.get("type")) + "'");
						}
						if (asMap(schema.get("properties")).isEmpty()) {
							violations.add(context + ": error response schema has no properties");
						}
						if (!(schema.get("required") instanceof List<?> reqs) || reqs.isEmpty()) {
							violations.add(context + ": error response schema has no required fields");
						}
					}
				}
			}
		}

		assertThat(checkedErrorResponses).as("검사한 4xx·5xx JSON 오류 응답 수").isGreaterThan(0);
		assertThat(violations).as("OpenAPI 4xx·5xx 오류 응답 스키마 구조 정합").isEmpty();
	}

	@Test
	@DisplayName("실제 MockMvc 응답 JSON payload가 OpenAPI 응답 스키마에 부합한다")
	void liveResponsePayloadsConformToOpenApiSchemas() throws Exception {
		when(journeySessionService.issue(anyString(), anyString())).thenReturn(
			new JourneySessionService.IssuedSession(
				"j3s_test_token_0123456789abcdef0123456789",
				"journey:v3",
				Instant.parse("2027-01-02T03:00:00Z"),
				Instant.parse("2027-01-02T03:30:00Z")
			)
		);

		List<String> violations = new ArrayList<>();

		// realtime-api.openapi.yaml: 200 responses and 400 secret-parameter error envelope
		assertPayloadMatchesSchema(
			"realtime-api.openapi.yaml", "get", "/api/v1/realtime/arrivals", 200,
			mockMvc.perform(get("/api/v1/realtime/arrivals")
				.param("stationId", "non-existent-station")
				.param("stationQueryName", "서울역"))
				.andExpect(status().isOk())
				.andReturn(),
			violations
		);
		assertPayloadMatchesSchema(
			"realtime-api.openapi.yaml", "get", "/api/v1/realtime/arrivals", 400,
			mockMvc.perform(get("/api/v1/realtime/arrivals")
				.param("stationId", "station-1")
				.param("stationQueryName", "서울역")
				.param("apiKey", "forbidden"))
				.andExpect(status().isBadRequest())
				.andReturn(),
			violations
		);
		assertPayloadMatchesSchema(
			"realtime-api.openapi.yaml", "get", "/api/v1/realtime/train-positions", 200,
			mockMvc.perform(get("/api/v1/realtime/train-positions")
				.param("lineName", "미지원노선"))
				.andExpect(status().isOk())
				.andReturn(),
			violations
		);
		assertPayloadMatchesSchema(
			"realtime-api.openapi.yaml", "get", "/api/v1/realtime/train-congestion", 200,
			mockMvc.perform(get("/api/v1/realtime/train-congestion")
				.param("lineId", "unsupported-line")
				.param("trainNo", "1001"))
				.andExpect(status().isOk())
				.andReturn(),
			violations
		);

		// station-facility-status-api.openapi.yaml: 404 error envelope
		assertPayloadMatchesSchema(
			"station-facility-status-api.openapi.yaml", "get", "/api/v1/stations/{stationId}/facility-statuses", 404,
			mockMvc.perform(get("/api/v1/stations/{stationId}/facility-statuses", "missing-station-id"))
				.andExpect(status().isNotFound())
				.andReturn(),
			violations
		);

		// train-api.openapi.yaml: 400 and 422 error envelopes
		assertPayloadMatchesSchema(
			"train-api.openapi.yaml", "get", "/api/v1/trains/stations", 400,
			mockMvc.perform(get("/api/v1/trains/stations")
				.param("query", "서울")
				.param("trainType", "UNSUPPORTED_TYPE"))
				.andExpect(status().isBadRequest())
				.andReturn(),
			violations
		);
		assertPayloadMatchesSchema(
			"train-api.openapi.yaml", "get", "/api/v1/trains/search", 400,
			mockMvc.perform(get("/api/v1/trains/search")
				.param("departureStationId", "NAT010000")
				.param("arrivalStationId", "NAT014445")
				.param("departureDate", "not-a-date"))
				.andExpect(status().isBadRequest())
				.andReturn(),
			violations
		);
		assertPayloadMatchesSchema(
			"train-api.openapi.yaml", "get", "/api/v1/trains/search", 422,
			mockMvc.perform(get("/api/v1/trains/search")
				.param("departureStationId", "NAT010000")
				.param("arrivalStationId", "NAT010000")
				.param("departureDate", "2027-01-03"))
				.andExpect(status().isUnprocessableEntity())
				.andReturn(),
			violations
		);

		// report-api.openapi.yaml: 201 upload intent, 400 invalid request, 404 missing report
		assertPayloadMatchesSchema(
			"report-api.openapi.yaml", "post", "/api/v1/report-uploads", 201,
			mockMvc.perform(post("/api/v1/report-uploads")
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{
					  "clientSubmissionId": "openapi-contract-check-1",
					  "photoContentType": "image/jpeg",
					  "photoSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
					  "photoSizeBytes": 1024
					}
					"""))
				.andExpect(status().isCreated())
				.andReturn(),
			violations
		);
		assertPayloadMatchesSchema(
			"report-api.openapi.yaml", "post", "/api/v1/report-uploads", 400,
			mockMvc.perform(post("/api/v1/report-uploads")
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{
					  "clientSubmissionId": "openapi-contract-check-bad",
					  "photoContentType": "image/gif",
					  "photoSha256": "bad",
					  "photoSizeBytes": 0
					}
					"""))
				.andExpect(status().isBadRequest())
				.andReturn(),
			violations
		);
		assertPayloadMatchesSchema(
			"report-api.openapi.yaml", "post", "/api/v1/reports", 400,
			mockMvc.perform(post("/api/v1/reports")
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{
					  "clientSubmissionId": "openapi-contract-report-bad",
					  "stationId": "station-1",
					  "facilityId": "facility-1",
					  "reportType": "BROKEN",
					  "description": "   "
					}
					"""))
				.andExpect(status().isBadRequest())
				.andReturn(),
			violations
		);
		assertPayloadMatchesSchema(
			"report-api.openapi.yaml", "get", "/api/v1/reports/{reportId}", 404,
			mockMvc.perform(get("/api/v1/reports/{reportId}", "missing-report-id"))
				.andExpect(status().isNotFound())
				.andReturn(),
			violations
		);

		// journey-v3.openapi.yaml: 200 session & 400 invalid session/search requests
		assertPayloadMatchesSchema(
			"journey-v3.openapi.yaml", "post", "/api/v3/journeys/session", 200,
			mockMvc.perform(post("/api/v3/journeys/session")
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
					{"integrityToken":"token-value","clientNonce":"nonce-value"}
					"""))
				.andExpect(status().isOk())
				.andReturn(),
			violations
		);
		assertPayloadMatchesSchema(
			"journey-v3.openapi.yaml", "post", "/api/v3/journeys/session", 400,
			mockMvc.perform(post("/api/v3/journeys/session")
				.contentType(MediaType.APPLICATION_JSON)
				.content("{\"unexpected\":1}"))
				.andExpect(status().isBadRequest())
				.andReturn(),
			violations
		);
		assertPayloadMatchesSchema(
			"journey-v3.openapi.yaml", "post", "/api/v3/journeys/search", 401,
			mockMvc.perform(post("/api/v3/journeys/search")
				.contentType(MediaType.APPLICATION_JSON)
				.content("{}"))
				.andExpect(status().isUnauthorized())
				.andReturn(),
			violations
		);

		assertThat(violations).as("실제 응답 JSON payload ↔ OpenAPI 스키마 검증").isEmpty();
	}

	@Test
	@DisplayName("OpenAPI 스키마 검증기는 필수 필드 누락·타입 불일치·미허용 추가 필드·enum 위반·null 위반을 거부한다")
	void openApiSchemaValidatorRejectsViolations() throws Exception {
		Map<String, Object> document = load(new SpecUnderTest("station-facility-status-api.openapi.yaml", List.of()));
		Map<String, Object> schema = responseSchema(document, "get", "/api/v1/stations/{stationId}/facility-statuses", "200");

		JsonNode valid = objectMapper.readTree("""
			{"success":true,"data":{"stationId":"S1","facilities":[{"facilityId":"F1","status":"NORMAL","statusOrigin":"STATIC"}]}}
			""");
		List<String> validViolations = new ArrayList<>();
		validateJsonAgainstSchema("valid", valid, schema, document, validViolations);
		assertThat(validViolations).isEmpty();

		JsonNode missingRequired = objectMapper.readTree("""
			{"success":true,"data":{"stationId":"S1"}}
			""");
		List<String> missingViolations = new ArrayList<>();
		validateJsonAgainstSchema("missing", missingRequired, schema, document, missingViolations);
		assertThat(missingViolations).anyMatch(v -> v.contains("facilities"));

		JsonNode badEnum = objectMapper.readTree("""
			{"success":true,"data":{"stationId":"S1","facilities":[{"facilityId":"F1","status":"BOGUS","statusOrigin":"STATIC"}]}}
			""");
		List<String> enumViolations = new ArrayList<>();
		validateJsonAgainstSchema("badEnum", badEnum, schema, document, enumViolations);
		assertThat(enumViolations).anyMatch(v -> v.contains("enum"));

		JsonNode wrongType = objectMapper.readTree("""
			{"success":"yes","data":{"stationId":"S1","facilities":[]}}
			""");
		List<String> typeViolations = new ArrayList<>();
		validateJsonAgainstSchema("wrongType", wrongType, schema, document, typeViolations);
		assertThat(typeViolations).anyMatch(v -> v.contains("boolean"));

		Map<String, Object> trainDoc = load(new SpecUnderTest("train-api.openapi.yaml", List.of()));
		Map<String, Object> stationSchema = responseSchema(trainDoc, "get", "/api/v1/trains/stations", "200");
		JsonNode extraField = objectMapper.readTree("""
			{"success":true,"data":[{"id":"S1","name":"서울","undeclaredField":123}]}
			""");
		List<String> extraViolations = new ArrayList<>();
		validateJsonAgainstSchema("extra", extraField, stationSchema, trainDoc, extraViolations);
		assertThat(extraViolations).anyMatch(v -> v.contains("undeclaredField"));

		JsonNode nullNonNullable = objectMapper.readTree("""
			{"success":true,"data":{"stationId":null,"facilities":[]}}
			""");
		List<String> nullViolations = new ArrayList<>();
		validateJsonAgainstSchema("nullNonNullable", nullNonNullable, schema, document, nullViolations);
		assertThat(nullViolations).anyMatch(v -> v.contains("nullable"));

		Map<String, Object> reportDoc = load(new SpecUnderTest("report-api.openapi.yaml", List.of()));
		Map<String, Object> reportStatusSchema = responseSchema(reportDoc, "get", "/api/v1/reports/{reportId}", "200");
		JsonNode nullablePermitted = objectMapper.readTree("""
			{
			  "success": true,
			  "data": {
			    "id": "rep-1",
			    "publicReceiptCode": "RC-1",
			    "stationId": "S1",
			    "facilityId": "F1",
			    "reportType": "BROKEN",
			    "description": null,
			    "duplicateOfReportId": null,
			    "status": "SUBMITTED",
			    "createdAt": "2027-01-02T00:00:00Z",
			    "reviewedAt": null
			  }
			}
			""");
		List<String> nullablePermittedViolations = new ArrayList<>();
		validateJsonAgainstSchema("nullablePermitted", nullablePermitted, reportStatusSchema, reportDoc, nullablePermittedViolations);
		assertThat(nullablePermittedViolations).isEmpty();
	}

	private JavaType resolveRequestBodyJavaType(HandlerMethod handler) {
		for (MethodParameter parameter : handler.getMethodParameters()) {
			if (parameter.getParameterAnnotation(RequestBody.class) != null) {
				JavaType type = objectMapper.getTypeFactory().constructType(parameter.getGenericParameterType());
				if (type.getRawClass() == byte[].class || type.getRawClass() == String.class) {
					return null;
				}
				return type;
			}
		}
		return null;
	}

	private void assertPayloadMatchesSchema(
		String specFileName,
		String httpMethod,
		String pathTemplate,
		int statusCode,
		MvcResult result,
		List<String> violations
	) throws Exception {
		Map<String, Object> document = load(new SpecUnderTest(specFileName, List.of()));
		Map<String, Object> schema = responseSchema(document, httpMethod, pathTemplate, String.valueOf(statusCode));
		assertThat(schema).as(specFileName + " " + httpMethod.toUpperCase(Locale.ROOT) + " " + pathTemplate + " " + statusCode + " schema").isNotEmpty();
		String body = result.getResponse().getContentAsString(StandardCharsets.UTF_8);
		JsonNode payload = objectMapper.readTree(body);
		validateJsonAgainstSchema(
			specFileName + " " + httpMethod.toUpperCase(Locale.ROOT) + " " + pathTemplate + " [" + statusCode + "]",
			payload,
			schema,
			document,
			violations
		);
	}

	private Map<String, Object> responseSchema(Map<String, Object> document, String method, String path, String status) {
		Map<String, Object> op = asMap(operations(paths(document).get(path)).get(method));
		Object rawResponse = responses(op).get(status);
		Map<String, Object> response = resolveRef(asMap(rawResponse), document);
		Map<String, Object> jsonMedia = asMap(content(response).get("application/json"));
		return asMap(jsonMedia.get("schema"));
	}

	private JavaType resolveResponseBodyJavaType(OperationKey key, HandlerMethod handler) {
		if ("get".equals(key.httpMethod()) && "/api/v1/trains/stations".equals(key.path())) {
			JavaType stationList = objectMapper.getTypeFactory()
				.constructCollectionType(List.class, TrainSearchModels.Station.class);
			return objectMapper.getTypeFactory().constructParametricType(ApiResponse.class, stationList);
		}
		if ("get".equals(key.httpMethod()) && "/api/v1/trains/search".equals(key.path())) {
			return objectMapper.getTypeFactory()
				.constructParametricType(ApiResponse.class, TrainSearchModels.SearchResult.class);
		}
		Type genericReturnType = handler.getMethod().getGenericReturnType();
		if (genericReturnType instanceof ParameterizedType pt && pt.getRawType() == ResponseEntity.class) {
			genericReturnType = pt.getActualTypeArguments()[0];
		}
		JavaType javaType = objectMapper.getTypeFactory().constructType(genericReturnType);
		if (javaType.isTypeOrSubTypeOf(ObjectNode.class) || javaType.isTypeOrSubTypeOf(JsonNode.class)) {
			return null;
		}
		return javaType;
	}

	private void validateJavaTypeAgainstSchema(
		String context,
		JavaType javaType,
		Map<String, Object> rawSchema,
		Map<String, Object> document,
		Set<String> visited,
		List<String> violations
	) {
		Map<String, Object> schema = flattenSchema(rawSchema, document);
		if (schema.isEmpty()) {
			return;
		}
		Class<?> rawClass = javaType.getRawClass();

		if (schema.get("oneOf") instanceof List<?> variants) {
			Class<?>[] permitted = rawClass.getPermittedSubclasses();
			if (permitted != null && permitted.length > 0) {
				for (Class<?> subtype : permitted) {
					JavaType subJavaType = objectMapper.getTypeFactory().constructType(subtype);
					boolean matchedAny = false;
					for (Object variant : variants) {
						List<String> probe = new ArrayList<>();
						validateJavaTypeAgainstSchema(
							context + " -> " + subtype.getSimpleName(),
							subJavaType,
							asMap(variant),
							document,
							new LinkedHashSet<>(visited),
							probe
						);
						if (probe.isEmpty()) {
							matchedAny = true;
							break;
						}
					}
					if (!matchedAny) {
						violations.add(context + ": sealed subtype " + subtype.getSimpleName()
							+ " does not match any oneOf schema variant");
					}
				}
			}
			return;
		}

		String declaredType = text(schema.get("type"));
		if (rawClass.isEnum()) {
			if (!"string".equals(declaredType)) {
				violations.add(context + ": Java enum " + rawClass.getSimpleName() + " expects OpenAPI type 'string', got '" + declaredType + "'");
			}
			if (schema.get("enum") instanceof List<?> declaredEnum) {
				Set<String> javaConstants = new LinkedHashSet<>();
				for (Object constant : rawClass.getEnumConstants()) {
					javaConstants.add(((Enum<?>) constant).name());
				}
				Set<String> specConstants = new LinkedHashSet<>();
				for (Object item : declaredEnum) {
					specConstants.add(String.valueOf(item));
				}
				if (!javaConstants.equals(specConstants)) {
					violations.add(context + ": enum mismatch for " + rawClass.getSimpleName()
						+ " — Java=" + javaConstants + ", OpenAPI=" + specConstants);
				}
			}
			return;
		}

		if ("array".equals(declaredType)) {
			if (!javaType.isCollectionLikeType() && !javaType.isArrayType()) {
				violations.add(context + ": OpenAPI type 'array' does not match Java type " + rawClass.getSimpleName());
				return;
			}
			Map<String, Object> itemSchema = asMap(schema.get("items"));
			JavaType contentType = javaType.getContentType();
			if (!itemSchema.isEmpty() && contentType != null) {
				validateJavaTypeAgainstSchema(context + "[]", contentType, itemSchema, document, visited, violations);
			}
			return;
		}

		if ("object".equals(declaredType)) {
			if (javaType.isMapLikeType()) {
				return;
			}
			Map<String, Object> schemaProperties = asMap(schema.get("properties"));
			if (schemaProperties.isEmpty()) {
				return;
			}
			String visitKey = javaType.toCanonical() + "::" + schemaProperties.keySet();
			if (!visited.add(visitKey)) {
				return;
			}
			BeanDescription description = objectMapper.getSerializationConfig().introspect(javaType);
			Map<String, JavaType> javaProperties = new LinkedHashMap<>();
			for (BeanPropertyDefinition prop : description.findProperties()) {
				javaProperties.put(prop.getName(), prop.getPrimaryType());
			}
			boolean isApiResponseEnvelope = rawClass == ApiResponse.class;
			for (String schemaProp : schemaProperties.keySet()) {
				if (!javaProperties.containsKey(schemaProp)) {
					violations.add(context + ": OpenAPI property '" + schemaProp
						+ "' does not exist on Java type " + rawClass.getSimpleName()
						+ " (Java properties=" + javaProperties.keySet() + ")");
				}
			}
			if (!isApiResponseEnvelope) {
				for (String javaProp : javaProperties.keySet()) {
					if (!schemaProperties.containsKey(javaProp)) {
						violations.add(context + ": Java property '" + javaProp + "' on "
							+ rawClass.getSimpleName() + " is missing from OpenAPI schema properties "
							+ schemaProperties.keySet());
					}
				}
			}
			if (schema.get("required") instanceof List<?> requiredList) {
				for (Object req : requiredList) {
					String reqName = String.valueOf(req);
					if (!javaProperties.containsKey(reqName)) {
						violations.add(context + ": OpenAPI required property '" + reqName
							+ "' does not exist on Java type " + rawClass.getSimpleName());
					}
				}
			}
			for (Map.Entry<String, Object> propEntry : schemaProperties.entrySet()) {
				JavaType propType = javaProperties.get(propEntry.getKey());
				if (propType != null) {
					validateJavaTypeAgainstSchema(
						context + "." + propEntry.getKey(),
						propType,
						asMap(propEntry.getValue()),
						document,
						visited,
						violations
					);
				}
			}
			return;
		}

		if ("boolean".equals(declaredType) && rawClass != boolean.class && rawClass != Boolean.class) {
			violations.add(context + ": OpenAPI type 'boolean' does not match Java type " + rawClass.getSimpleName());
		} else if ("integer".equals(declaredType)
			&& rawClass != int.class && rawClass != Integer.class
			&& rawClass != long.class && rawClass != Long.class
			&& rawClass != short.class && rawClass != Short.class) {
			violations.add(context + ": OpenAPI type 'integer' does not match Java type " + rawClass.getSimpleName());
		} else if ("number".equals(declaredType)
			&& !Number.class.isAssignableFrom(rawClass)
			&& rawClass != int.class && rawClass != long.class && rawClass != double.class && rawClass != float.class) {
			violations.add(context + ": OpenAPI type 'number' does not match Java type " + rawClass.getSimpleName());
		}
	}

	private void validateJsonAgainstSchema(
		String path,
		JsonNode node,
		Map<String, Object> rawSchema,
		Map<String, Object> document,
		List<String> violations
	) {
		Map<String, Object> schema = flattenSchema(rawSchema, document);
		if (schema.isEmpty()) {
			return;
		}
		if (node == null || node.isNull()) {
			if (!Boolean.TRUE.equals(schema.get("nullable"))) {
				violations.add(path + ": null value is not permitted (nullable is not true)");
			}
			return;
		}
		if (schema.get("oneOf") instanceof List<?> variants) {
			int matched = 0;
			for (Object variant : variants) {
				List<String> probe = new ArrayList<>();
				validateJsonAgainstSchema(path, node, asMap(variant), document, probe);
				if (probe.isEmpty()) {
					matched++;
				}
			}
			if (matched != 1) {
				violations.add(path + ": expected exactly 1 oneOf variant match, got " + matched);
			}
			return;
		}
		if (schema.get("anyOf") instanceof List<?> variants) {
			boolean matched = false;
			for (Object variant : variants) {
				List<String> probe = new ArrayList<>();
				validateJsonAgainstSchema(path, node, asMap(variant), document, probe);
				if (probe.isEmpty()) {
					matched = true;
					break;
				}
			}
			if (!matched) {
				violations.add(path + ": value did not match any anyOf variant");
			}
			return;
		}

		String type = text(schema.get("type"));
		switch (type) {
			case "object" -> {
				if (!node.isObject()) {
					violations.add(path + ": expected object, got " + node.getNodeType());
					return;
				}
				Map<String, Object> props = asMap(schema.get("properties"));
				if (schema.get("required") instanceof List<?> requiredList) {
					for (Object req : requiredList) {
						String key = String.valueOf(req);
						if (!node.has(key)) {
							violations.add(path + ": missing required property '" + key + "'");
						}
					}
				}
				Object additional = schema.get("additionalProperties");
				var fieldIterator = node.fields();
				while (fieldIterator.hasNext()) {
					var entry = fieldIterator.next();
					String key = entry.getKey();
					JsonNode value = entry.getValue();
					if (props.containsKey(key)) {
						validateJsonAgainstSchema(path + "." + key, value, asMap(props.get(key)), document, violations);
					} else if (Boolean.FALSE.equals(additional)) {
						violations.add(path + ": undeclared property '" + key + "' forbidden by additionalProperties: false");
					} else if (additional instanceof Map<?, ?> additionalSchema) {
						validateJsonAgainstSchema(path + "." + key, value, asMap(additionalSchema), document, violations);
					}
				}
			}
			case "array" -> {
				if (!node.isArray()) {
					violations.add(path + ": expected array, got " + node.getNodeType());
					return;
				}
				Map<String, Object> itemSchema = asMap(schema.get("items"));
				if (!itemSchema.isEmpty()) {
					for (int i = 0; i < node.size(); i++) {
						validateJsonAgainstSchema(path + "[" + i + "]", node.get(i), itemSchema, document, violations);
					}
				}
			}
			case "string" -> {
				if (!node.isTextual()) {
					violations.add(path + ": expected string, got " + node.getNodeType());
					return;
				}
				String value = node.textValue();
				if (schema.get("minLength") instanceof Number min && value.length() < min.intValue()) {
					violations.add(path + ": string length " + value.length() + " < minLength " + min);
				}
				if (schema.get("maxLength") instanceof Number max && value.length() > max.intValue()) {
					violations.add(path + ": string length " + value.length() + " > maxLength " + max);
				}
				if (schema.get("pattern") instanceof String pattern && !Pattern.compile(pattern).matcher(value).find()) {
					violations.add(path + ": string '" + value + "' does not match pattern '" + pattern + "'");
				}
			}
			case "boolean" -> {
				if (!node.isBoolean()) {
					violations.add(path + ": expected boolean, got " + node.getNodeType());
					return;
				}
			}
			case "integer" -> {
				if (!node.isIntegralNumber()) {
					violations.add(path + ": expected integer, got " + node.getNodeType());
					return;
				}
				checkNumericBounds(path, node.doubleValue(), schema, violations);
			}
			case "number" -> {
				if (!node.isNumber()) {
					violations.add(path + ": expected number, got " + node.getNodeType());
					return;
				}
				checkNumericBounds(path, node.doubleValue(), schema, violations);
			}
			default -> {
				// Unconstrained schema (e.g., generic envelope data field) accepts any JSON node.
			}
		}

		if (schema.get("enum") instanceof List<?> allowed) {
			Object actualValue = node.isBoolean() ? node.booleanValue()
				: node.isIntegralNumber() ? node.longValue()
				: node.isTextual() ? node.textValue()
				: node.asText();
			boolean matched = allowed.stream().anyMatch(item -> {
				if (item instanceof Number n && actualValue instanceof Number a) {
					return n.longValue() == a.longValue();
				}
				return java.util.Objects.equals(item, actualValue);
			});
			if (!matched) {
				violations.add(path + ": value '" + actualValue + "' is not in allowed enum " + allowed);
			}
		}
	}

	private static void checkNumericBounds(String path, double value, Map<String, Object> schema, List<String> violations) {
		if (schema.get("minimum") instanceof Number min && value < min.doubleValue()) {
			violations.add(path + ": value " + value + " < minimum " + min);
		}
		if (schema.get("maximum") instanceof Number max && value > max.doubleValue()) {
			violations.add(path + ": value " + value + " > maximum " + max);
		}
	}

	@SuppressWarnings("unchecked")
	private Map<String, Object> resolveRef(Map<String, Object> node, Map<String, Object> document) {
		if (node == null || node.isEmpty()) {
			return Map.of();
		}
		Object ref = node.get("$ref");
		if (!(ref instanceof String pointer)) {
			return node;
		}
		String[] segments = pointer.split("/");
		if (segments.length != 4 || !"#".equals(segments[0]) || !"components".equals(segments[1])) {
			return Map.of();
		}
		Map<String, Object> components = asMap(document.get("components"));
		Map<String, Object> target = asMap(asMap(components.get(segments[2])).get(segments[3]));
		return resolveRef(target, document);
	}

	@SuppressWarnings("unchecked")
	private Map<String, Object> flattenSchema(Map<String, Object> rawSchema, Map<String, Object> document) {
		Map<String, Object> resolved = resolveRef(rawSchema, document);
		if (!(resolved.get("allOf") instanceof List<?> parts)) {
			return resolved;
		}
		Map<String, Object> merged = new LinkedHashMap<>();
		Map<String, Object> mergedProps = new LinkedHashMap<>();
		Set<String> mergedRequired = new LinkedHashSet<>();
		for (Object part : parts) {
			Map<String, Object> flatPart = flattenSchema(asMap(part), document);
			for (Map.Entry<String, Object> entry : flatPart.entrySet()) {
				String key = entry.getKey();
				if ("properties".equals(key)) {
					mergedProps.putAll(asMap(entry.getValue()));
				} else if ("required".equals(key) && entry.getValue() instanceof List<?> reqs) {
					reqs.forEach(r -> mergedRequired.add(String.valueOf(r)));
				} else {
					merged.put(key, entry.getValue());
				}
			}
		}
		if (!mergedProps.isEmpty()) {
			merged.put("properties", mergedProps);
		}
		if (!mergedRequired.isEmpty()) {
			merged.put("required", new ArrayList<>(mergedRequired));
		}
		return merged;
	}

	private void forEachOperation(
		SpecUnderTest spec,
		Map<OperationKey, HandlerMethod> handlers,
		OperationCheck check,
		List<String> violations
	) {
		Map<String, Object> document = load(spec);
		for (Map.Entry<String, Object> pathEntry : paths(document).entrySet()) {
			for (Map.Entry<String, Object> operationEntry : operations(pathEntry.getValue()).entrySet()) {
				OperationKey key = new OperationKey(operationEntry.getKey(), pathEntry.getKey());
				HandlerMethod handler = handlers.get(key);
				if (handler == null) {
					// endpoint 실재 여부는 declaredOperationsExistAndOwnedSurfaceIsFullyDeclared가 보고한다.
					continue;
				}
				check.accept(key, handler, asMap(operationEntry.getValue()));
			}
		}
	}

	private Map<OperationKey, HandlerMethod> handlers() {
		Map<OperationKey, HandlerMethod> byKey = new LinkedHashMap<>();
		for (Map.Entry<RequestMappingInfo, HandlerMethod> entry : handlerMapping.getHandlerMethods().entrySet()) {
			HandlerMethod handler = entry.getValue();
			if (!handler.getBeanType().getPackageName().startsWith("com.easysubway")) {
				continue;
			}
			for (String path : entry.getKey().getPatternValues()) {
				for (RequestMethod method : entry.getKey().getMethodsCondition().getMethods()) {
					byKey.put(new OperationKey(lower(method.name()), path), handler);
				}
			}
		}
		return byKey;
	}

	private Set<String> pathsWithoutExplicitHttpMethod() {
		Set<String> paths = new LinkedHashSet<>();
		for (Map.Entry<RequestMappingInfo, HandlerMethod> entry : handlerMapping.getHandlerMethods().entrySet()) {
			if (!entry.getValue().getBeanType().getPackageName().startsWith("com.easysubway")) {
				continue;
			}
			if (entry.getKey().getMethodsCondition().getMethods().isEmpty()) {
				paths.addAll(entry.getKey().getPatternValues());
			}
		}
		return paths;
	}

	private static List<Binding> bindings(HandlerMethod handler) {
		List<Binding> bindings = new ArrayList<>();
		for (MethodParameter parameter : handler.getMethodParameters()) {
			parameter.initParameterNameDiscovery(PARAMETER_NAMES);
			PathVariable pathVariable = parameter.getParameterAnnotation(PathVariable.class);
			if (pathVariable != null) {
				bindings.add(new Binding("path", declaredName(pathVariable.name(), parameter), pathVariable.required()));
				continue;
			}
			RequestParam requestParam = parameter.getParameterAnnotation(RequestParam.class);
			if (requestParam != null) {
				bindings.add(new Binding(
					"query",
					declaredName(requestParam.name(), parameter),
					requestParam.required() && !hasDefaultValue(requestParam.defaultValue())
				));
				continue;
			}
			RequestHeader requestHeader = parameter.getParameterAnnotation(RequestHeader.class);
			if (requestHeader != null) {
				bindings.add(new Binding(
					"header",
					declaredName(requestHeader.name(), parameter),
					requestHeader.required() && !hasDefaultValue(requestHeader.defaultValue())
				));
			}
		}
		return bindings;
	}

	private static boolean readsRequestBody(HandlerMethod handler) {
		return requestBodyAnnotation(handler) != null || readsBodyManually(handler);
	}

	private static boolean requiresRequestBody(HandlerMethod handler) {
		RequestBody requestBody = requestBodyAnnotation(handler);
		return (requestBody != null && requestBody.required()) || readsBodyManually(handler);
	}

	private static boolean readsBodyManually(HandlerMethod handler) {
		return MANUAL_REQUEST_BODY_HANDLERS.contains(
			handler.getBeanType().getName() + "#" + handler.getMethod().getName());
	}

	private static RequestBody requestBodyAnnotation(HandlerMethod handler) {
		for (MethodParameter parameter : handler.getMethodParameters()) {
			RequestBody requestBody = parameter.getParameterAnnotation(RequestBody.class);
			if (requestBody != null) {
				return requestBody;
			}
		}
		return null;
	}

	private static String successStatus(HandlerMethod handler) {
		ResponseStatus responseStatus = AnnotatedElementUtils.findMergedAnnotation(
			handler.getMethod(),
			ResponseStatus.class
		);
		return responseStatus == null
			? "200"
			: String.valueOf(responseStatus.code().value());
	}

	private static String declaredName(String annotated, MethodParameter parameter) {
		if (annotated != null && !annotated.isBlank()) {
			return annotated;
		}
		String discovered = parameter.getParameterName();
		if (discovered == null) {
			throw new IllegalStateException(
				"parameter 이름을 읽지 못했다. javac -parameters 없이 빌드하면 이 게이트는 성립하지 않는다: "
					+ parameter.getExecutable()
			);
		}
		return discovered;
	}

	private static boolean hasDefaultValue(String defaultValue) {
		return !ValueConstants.DEFAULT_NONE.equals(defaultValue);
	}

	private Map<String, Object> load(SpecUnderTest spec) {
		Path path = CONTRACTS_DIRECTORY.resolve(spec.fileName());
		try (Reader reader = Files.newBufferedReader(path, StandardCharsets.UTF_8)) {
			Map<String, Object> document = new Yaml().load(reader);
			assertThat(document).as(spec.fileName() + " 를 읽지 못했다").isNotNull();
			return document;
		} catch (java.io.IOException exception) {
			throw new IllegalStateException("계약 파일을 읽지 못했다: " + path, exception);
		}
	}

	private static Map<String, Object> paths(Map<String, Object> document) {
		return asMap(document.get("paths"));
	}

	/** path item에서 HTTP method key만 남긴다. {@code parameters}·{@code summary} 같은 형제 key는 제외한다. */
	private static Map<String, Object> operations(Object pathItem) {
		Map<String, Object> operations = new LinkedHashMap<>();
		for (Map.Entry<String, Object> entry : asMap(pathItem).entrySet()) {
			if (HTTP_METHODS.contains(lower(entry.getKey()))) {
				operations.put(lower(entry.getKey()), entry.getValue());
			}
		}
		return operations;
	}

	private static final Set<String> HTTP_METHODS = Set.of(
		"get", "put", "post", "delete", "options", "head", "patch", "trace"
	);

	@SuppressWarnings("unchecked")
	private static List<Map<String, Object>> parameters(Map<String, Object> operation) {
		Object parameters = operation.get("parameters");
		if (!(parameters instanceof List<?> list)) {
			return List.of();
		}
		List<Map<String, Object>> declared = new ArrayList<>();
		for (Object parameter : list) {
			if (parameter instanceof Map<?, ?> map) {
				declared.add((Map<String, Object>) map);
			}
		}
		return declared;
	}

	private static Map<String, Object> responses(Map<String, Object> operation) {
		Map<String, Object> responses = new LinkedHashMap<>();
		for (Map.Entry<String, Object> entry : asMap(operation.get("responses")).entrySet()) {
			responses.put(String.valueOf(entry.getKey()), entry.getValue());
		}
		return responses;
	}

	private static Map<String, Object> content(Map<String, Object> holder) {
		return asMap(holder.get("content"));
	}

	/**
	 * operation의 {@code security}에 비어 있지 않은 requirement가 하나라도 있는가.
	 * {@code [{}, {reportOwnerAuth: []}]}는 참(익명 허용 + auth scheme 제공),
	 * {@code []}·미선언은 거짓이다.
	 */
	private static boolean referencesSecurityScheme(Map<String, Object> operation) {
		Object security = operation.get("security");
		if (!(security instanceof List<?> requirements)) {
			return false;
		}
		return requirements.stream().anyMatch(requirement -> requirement instanceof Map<?, ?> map && !map.isEmpty());
	}

	@SuppressWarnings("unchecked")
	private static void collectReferences(Object node, Set<String> references, Set<String> securitySchemeUsages) {
		if (node instanceof Map<?, ?> map) {
			Object reference = map.get("$ref");
			if (reference instanceof String pointer) {
				references.add(pointer);
			}
			Object security = map.get("security");
			if (security instanceof List<?> requirements) {
				for (Object requirement : requirements) {
					if (requirement instanceof Map<?, ?> scheme) {
						scheme.keySet().forEach(key -> securitySchemeUsages.add(String.valueOf(key)));
					}
				}
			}
			for (Map.Entry<?, ?> entry : ((Map<Object, Object>) map).entrySet()) {
				if (!"security".equals(entry.getKey())) {
					collectReferences(entry.getValue(), references, securitySchemeUsages);
				}
			}
			return;
		}
		if (node instanceof Collection<?> collection) {
			collection.forEach(item -> collectReferences(item, references, securitySchemeUsages));
		}
	}

	private static boolean resolves(Map<String, Object> components, String reference) {
		String[] segments = reference.split("/");
		if (segments.length != 4 || !"#".equals(segments[0]) || !"components".equals(segments[1])) {
			return false;
		}
		return asMap(components.get(segments[2])).containsKey(segments[3]);
	}

	@SuppressWarnings("unchecked")
	private static Map<String, Object> asMap(Object node) {
		return node instanceof Map<?, ?> map ? (Map<String, Object>) map : Map.of();
	}

	private static String text(Object value) {
		return value == null ? "" : String.valueOf(value);
	}

	private static String lower(String value) {
		return value.toLowerCase(Locale.ROOT);
	}

	private record SpecUnderTest(String fileName, List<String> ownedPathPrefixes) {

		boolean owns(String path) {
			return ownedPathPrefixes.stream().anyMatch(path::startsWith);
		}
	}

	private record OperationKey(String httpMethod, String path) {

		@Override
		public String toString() {
			return httpMethod.toUpperCase(Locale.ROOT) + " " + path;
		}
	}

	/** header 이름은 HTTP 규칙대로 대소문자를 구분하지 않고 대조한다. */
	private record Binding(String in, String name, boolean required) {

		boolean matches(String otherIn, String otherName) {
			if (!in.equals(otherIn)) {
				return false;
			}
			return "header".equals(in) ? name.equalsIgnoreCase(otherName) : name.equals(otherName);
		}
	}

	@FunctionalInterface
	private interface OperationCheck {

		void accept(OperationKey key, HandlerMethod handler, Map<String, Object> operation);
	}
}
