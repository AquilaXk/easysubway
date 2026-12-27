package com.easysubway.realtime.application;

import com.easysubway.common.error.MdcContextPropagator;
import com.easysubway.common.http.BoundedResponseBody;
import com.easysubway.common.http.SharedHttpClients;
import com.easysubway.realtime.domain.TrainCarCongestion;
import com.easysubway.realtime.domain.TrainCongestionLine;
import com.easysubway.realtime.domain.TrainCongestionTrain;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 공공데이터포털 서울교통공사 실시간 열차 칸별 혼잡도 조회를 호출한다.
 *
 * <p>인증키는 서버 환경 변수에만 두고 요청 URI·예외 메시지·로그에 남기지 않는다. 결과 코드가 정상이
 * 아니거나 응답 형식이 계약과 다르면 일부 값을 추정하지 않고 {@link RealtimeProviderException}으로
 * 닫아 상위 계층이 혼잡도만 숨기게 한다.
 */
@Component
final class SeoulMetroTrainCongestionProvider implements TrainCongestionProvider {

	private static final Logger log = LoggerFactory.getLogger(SeoulMetroTrainCongestionProvider.class);
	private static final URI DEFAULT_BASE_URI = URI.create("https://apis.data.go.kr/B553766/congestion/");
	private static final ZoneId PROVIDER_ZONE = ZoneId.of("Asia/Seoul");
	private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(2);
	// 휴리스틱 상수: 노선 전체 다중 페이지 조회의 총 상한 마감 시간(4초).
	static final Duration OVERALL_FETCH_DEADLINE = Duration.ofSeconds(4);
	private static final int MAX_RESPONSE_BYTES = 1_048_576;
	private static final int PAGE_SIZE = 100;
	private static final int MAX_PAGES = 10;
	private static final int MAX_ROWS = 1_000;
	private static final int MIN_REQUIRED_CARS = 4;
	private static final int MAX_CARS = 10;
	private static final double MAX_RATE_PERCENT = 1_000.0;

	private final String serviceKey;
	private final URI baseUri;
	private final ObjectMapper objectMapper;
	private final HttpClient httpClient;
	private final Clock clock;
	private final Duration overallFetchDeadline;

	@Autowired
	SeoulMetroTrainCongestionProvider(
		@Value("${DATA_GO_KR_SERVICE_KEY:}") String serviceKey,
		ObjectMapper objectMapper
	) {
		this(
			serviceKey,
			DEFAULT_BASE_URI,
			objectMapper,
			SharedHttpClients.forConnectTimeout(REQUEST_TIMEOUT),
			Clock.systemUTC(),
			OVERALL_FETCH_DEADLINE
		);
	}

	SeoulMetroTrainCongestionProvider(
		String serviceKey,
		URI baseUri,
		ObjectMapper objectMapper,
		HttpClient httpClient
	) {
		this(serviceKey, baseUri, objectMapper, httpClient, Clock.systemUTC(), OVERALL_FETCH_DEADLINE);
	}

	SeoulMetroTrainCongestionProvider(
		String serviceKey,
		URI baseUri,
		ObjectMapper objectMapper,
		HttpClient httpClient,
		Clock clock,
		Duration overallFetchDeadline
	) {
		this.serviceKey = decodedServiceKey(serviceKey);
		this.baseUri = Objects.requireNonNull(baseUri, "baseUri");
		this.objectMapper = Objects.requireNonNull(objectMapper, "objectMapper");
		this.httpClient = Objects.requireNonNull(httpClient, "httpClient");
		this.clock = Objects.requireNonNull(clock, "clock");
		this.overallFetchDeadline = Objects.requireNonNull(overallFetchDeadline, "overallFetchDeadline");
	}

	@Override
	public List<TrainCongestionTrain> fetchLine(TrainCongestionLine line) {
		Objects.requireNonNull(line, "line");
		if (serviceKey.isBlank()) {
			throw new RealtimeProviderException("PROVIDER_UNAVAILABLE");
		}
		List<JsonNode> rows = fetchAllRows(line);
		if (rows.isEmpty()) {
			return List.of();
		}
		List<TrainCongestionTrain> trains = new ArrayList<>(rows.size());
		int dropped = 0;
		for (JsonNode row : rows) {
			TrainCongestionTrain parsed = parseTrain(row);
			if (parsed == null) {
				dropped++;
				continue;
			}
			trains.add(parsed);
		}
		if (dropped > 0) {
			log.warn(
				"Realtime train congestion rows dropped for malformed fields. line={}, receivedCount={}, droppedCount={}",
				line.lineId(),
				rows.size(),
				dropped
			);
			if (trains.isEmpty()) {
				throw new RealtimeProviderException("PROVIDER_UNAVAILABLE");
			}
		}
		return List.copyOf(trains);
	}

	private List<JsonNode> fetchAllRows(TrainCongestionLine line) {
		Instant deadline = clock.instant().plus(overallFetchDeadline);
		Page firstPage = fetchPage(line, 1, deadline);
		int totalCount = firstPage.totalCount();
		if (totalCount == 0) {
			return List.of();
		}
		if (totalCount > MAX_ROWS || firstPage.rows().isEmpty()) {
			throw new RealtimeProviderException("PROVIDER_UNAVAILABLE");
		}
		List<JsonNode> rows = new ArrayList<>(Math.min(totalCount, MAX_ROWS));
		rows.addAll(firstPage.rows());
		if (rows.size() >= totalCount) {
			return rows;
		}
		int effectivePageSize = firstPage.rows().size();
		int totalPages = (totalCount + effectivePageSize - 1) / effectivePageSize;
		if (totalPages > MAX_PAGES) {
			throw new RealtimeProviderException("PROVIDER_UNAVAILABLE");
		}
		List<Page> remainingPages = fetchRemainingPagesInParallel(line, totalPages, deadline);
		for (Page page : remainingPages) {
			if (page.totalCount() != totalCount || page.rows().isEmpty()) {
				throw new RealtimeProviderException("PROVIDER_UNAVAILABLE");
			}
			rows.addAll(page.rows());
		}
		if (rows.size() > MAX_ROWS || rows.size() < totalCount) {
			throw new RealtimeProviderException("PROVIDER_UNAVAILABLE");
		}
		return rows;
	}

	private List<Page> fetchRemainingPagesInParallel(
		TrainCongestionLine line,
		int totalPages,
		Instant deadline
	) {
		List<Future<Page>> futures = new ArrayList<>(totalPages - 1);
		try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
			for (int pageNo = 2; pageNo <= totalPages; pageNo++) {
				int targetPage = pageNo;
				futures.add(executor.submit(MdcContextPropagator.wrap(() -> fetchPage(line, targetPage, deadline))));
			}
			List<Page> pages = new ArrayList<>(futures.size());
			for (Future<Page> future : futures) {
				Duration remaining = remainingBudget(deadline);
				try {
					pages.add(future.get(remaining.toMillis(), TimeUnit.MILLISECONDS));
				} catch (TimeoutException exception) {
					cancelAll(futures);
					throw new RealtimeProviderException("PROVIDER_TIMEOUT");
				} catch (ExecutionException exception) {
					cancelAll(futures);
					if (exception.getCause() instanceof RealtimeProviderException providerException) {
						throw providerException;
					}
					throw new RealtimeProviderException("PROVIDER_UNAVAILABLE");
				} catch (InterruptedException exception) {
					cancelAll(futures);
					Thread.currentThread().interrupt();
					throw new RealtimeProviderException("PROVIDER_UNAVAILABLE");
				}
			}
			return pages;
		}
	}

	private static void cancelAll(List<Future<Page>> futures) {
		for (Future<Page> future : futures) {
			future.cancel(true);
		}
	}

	private Duration remainingBudget(Instant deadline) {
		Duration remaining = Duration.between(clock.instant(), deadline);
		if (!remaining.isPositive()) {
			throw new RealtimeProviderException("PROVIDER_TIMEOUT");
		}
		return remaining;
	}

	private Page fetchPage(TrainCongestionLine line, int pageNo, Instant deadline) {
		Duration remainingBeforeRequest = remainingBudget(deadline);
		Duration requestTimeout = remainingBeforeRequest.compareTo(REQUEST_TIMEOUT) < 0
			? remainingBeforeRequest
			: REQUEST_TIMEOUT;
		URI uri = pageUri(line, pageNo);
		HttpRequest request = HttpRequest.newBuilder(uri)
			.timeout(requestTimeout)
			.GET()
			.build();
		try {
			HttpResponse<InputStream> response = httpClient.send(request, HttpResponse.BodyHandlers.ofInputStream());
			try (InputStream body = response.body()) {
				if (response.statusCode() == 429) {
					throw new RealtimeProviderException("PROVIDER_QUOTA_EXCEEDED");
				}
				if (response.statusCode() < 200 || response.statusCode() >= 300) {
					throw new RealtimeProviderException("PROVIDER_UNAVAILABLE");
				}
				Duration remainingForBody = remainingBudget(deadline);
				Duration bodyTimeout = remainingForBody.compareTo(REQUEST_TIMEOUT) < 0
					? remainingForBody
					: REQUEST_TIMEOUT;
				byte[] bytes = BoundedResponseBody.read(
					body,
					MAX_RESPONSE_BYTES,
					bodyTimeout,
					() -> new RealtimeProviderException("PROVIDER_UNAVAILABLE")
				);
				JsonNode payload = objectMapper.readTree(bytes);
				return parsePage(payload);
			}
		} catch (RealtimeProviderException exception) {
			throw exception;
		} catch (HttpTimeoutException exception) {
			throw new RealtimeProviderException("PROVIDER_TIMEOUT");
		} catch (IOException exception) {
			throw new RealtimeProviderException("PROVIDER_UNAVAILABLE");
		} catch (InterruptedException exception) {
			Thread.currentThread().interrupt();
			throw new RealtimeProviderException("PROVIDER_UNAVAILABLE");
		}
	}

	private URI pageUri(TrainCongestionLine line, int pageNo) {
		String base = baseUri.toString();
		if (!base.endsWith("/")) {
			base = base + "/";
		}
		String query = "serviceKey=" + URLEncoder.encode(serviceKey, StandardCharsets.UTF_8)
			+ "&pageNo=" + pageNo
			+ "&numOfRows=" + PAGE_SIZE
			+ "&dataType=JSON";
		return URI.create(base + line.operation() + "?" + query);
	}

	private Page parsePage(JsonNode payload) {
		JsonNode openApiError = payload.path("OpenAPI_ServiceResponse");
		if (openApiError.isObject()) {
			String code = openApiError.path("cmmMsgHeader").path("returnReasonCode").asText("");
			if ("20".equals(code) || "30".equals(code)) {
				throw new RealtimeProviderException("PROVIDER_AUTH_REJECTED");
			}
			throw new RealtimeProviderException("PROVIDER_UNAVAILABLE");
		}
		JsonNode envelope = payload.has("response") && payload.get("response").isObject()
			? payload.get("response")
			: payload;
		String resultCode = envelope.path("header").path("resultCode").asText("");
		if ("03".equals(resultCode)) {
			return new Page(0, List.of());
		}
		if (!"00".equals(resultCode) && !"0".equals(resultCode)) {
			if (resultCode.startsWith("20") || resultCode.startsWith("30")) {
				throw new RealtimeProviderException("PROVIDER_AUTH_REJECTED");
			}
			throw new RealtimeProviderException("PROVIDER_UNAVAILABLE");
		}
		JsonNode body = envelope.path("body");
		if (!body.isObject()) {
			throw new RealtimeProviderException("PROVIDER_UNAVAILABLE");
		}
		Integer totalCount = parseInteger(body.path("totalCount"));
		if (totalCount == null || totalCount < 0) {
			throw new RealtimeProviderException("PROVIDER_UNAVAILABLE");
		}
		JsonNode item = body.path("items").path("item");
		List<JsonNode> rows = new ArrayList<>();
		if (item.isArray()) {
			item.forEach(rows::add);
		} else if (item.isObject()) {
			rows.add(item);
		} else if (!isEmptyNode(item)) {
			throw new RealtimeProviderException("PROVIDER_UNAVAILABLE");
		}
		if (rows.size() > PAGE_SIZE) {
			throw new RealtimeProviderException("PROVIDER_UNAVAILABLE");
		}
		return new Page(totalCount, List.copyOf(rows));
	}

	private static Integer parseInteger(JsonNode node) {
		if (node.isIntegralNumber() && node.canConvertToInt()) {
			return node.intValue();
		}
		if (node.isTextual()) {
			String text = node.textValue().trim();
			if (text.matches("[0-9]+")) {
				try {
					return Integer.parseInt(text);
				} catch (NumberFormatException ignored) {
					return null;
				}
			}
		}
		return null;
	}

	private static boolean isEmptyNode(JsonNode node) {
		return node.isMissingNode()
			|| node.isNull()
			|| (node.isTextual() && node.textValue().isBlank());
	}

	private TrainCongestionTrain parseTrain(JsonNode row) {
		String trainNo = textOrEmpty(row, "trainNo");
		if (trainNo.isEmpty()) {
			return null;
		}
		Instant dataUpdatedAt = parseOccurredAt(textOrEmpty(row, "occrDt"));
		if (dataUpdatedAt == null) {
			return null;
		}
		List<TrainCarCongestion> cars = new ArrayList<>(MAX_CARS);
		for (int car = 1; car <= MAX_CARS; car++) {
			JsonNode gradeNode = row.path("congGradScar" + car);
			JsonNode rateNode = row.path("congRateScar" + car);
			boolean gradeAbsent = isEmptyNode(gradeNode);
			boolean rateAbsent = isEmptyNode(rateNode);
			if (gradeAbsent && rateAbsent) {
				if (car <= MIN_REQUIRED_CARS) {
					return null;
				}
				continue;
			}
			if (gradeAbsent || rateAbsent) {
				return null;
			}
			String grade = normalizeGrade(gradeNode.asText(""));
			Double rate = parseRate(rateNode);
			if (grade == null || rate == null) {
				return null;
			}
			cars.add(new TrainCarCongestion(car, grade, rate));
		}
		if (cars.size() < MIN_REQUIRED_CARS) {
			return null;
		}
		return new TrainCongestionTrain(
			trainNo,
			normalizeDirection(textOrEmpty(row, "upbdnbCd")),
			blankToNull(textOrEmpty(row, "nowStnNm")),
			blankToNull(textOrEmpty(row, "nextStnNm")),
			dataUpdatedAt,
			cars
		);
	}

	private static String normalizeGrade(String raw) {
		return switch (raw == null ? "" : raw.trim()) {
			case "1", "여유" -> "여유";
			case "2", "보통" -> "보통";
			case "3", "주의" -> "주의";
			case "4", "혼잡" -> "혼잡";
			default -> null;
		};
	}

	private static Double parseRate(JsonNode node) {
		double value;
		if (node.isNumber()) {
			value = node.doubleValue();
		} else if (node.isTextual()) {
			String text = node.textValue().trim();
			if (text.isEmpty()) {
				return null;
			}
			try {
				value = Double.parseDouble(text);
			} catch (NumberFormatException exception) {
				return null;
			}
		} else {
			return null;
		}
		if (!Double.isFinite(value) || value < 0 || value > MAX_RATE_PERCENT) {
			return null;
		}
		return value;
	}

	private static String normalizeDirection(String raw) {
		return switch (raw == null ? "" : raw.trim()) {
			case "0" -> "상행";
			case "1" -> "하행";
			default -> null;
		};
	}

	static Instant parseOccurredAt(String raw) {
		if (raw == null || raw.isBlank()) {
			return null;
		}
		String trimmed = raw.trim();
		try {
			if (trimmed.endsWith("Z") || trimmed.matches(".*[+-][0-9]{2}:?[0-9]{2}$")) {
				return OffsetDateTime.parse(trimmed).toInstant();
			}
			return LocalDateTime.parse(trimmed.replace(' ', 'T')).atZone(PROVIDER_ZONE).toInstant();
		} catch (DateTimeParseException exception) {
			return null;
		}
	}

	private static String textOrEmpty(JsonNode row, String field) {
		JsonNode value = row.path(field);
		return value.isTextual() ? value.textValue().trim() : "";
	}

	private static String blankToNull(String value) {
		return value == null || value.isBlank() ? null : value;
	}

	private static String decodedServiceKey(String value) {
		String trimmed = value == null ? "" : value.trim();
		return trimmed.matches(".*%[0-9A-Fa-f]{2}.*") ? URLDecoder.decode(trimmed, StandardCharsets.UTF_8) : trimmed;
	}

	private record Page(int totalCount, List<JsonNode> rows) {
	}
}
