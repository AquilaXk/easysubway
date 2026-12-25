package com.easysubway.realtime.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.easysubway.realtime.domain.TrainCarCongestion;
import com.easysubway.realtime.domain.TrainCongestionLine;
import com.easysubway.realtime.domain.TrainCongestionTrain;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("서울교통공사 실시간 열차 칸별 혼잡도 provider")
class SeoulMetroTrainCongestionProviderTest {

	private static final ObjectMapper JSON = new ObjectMapper();
	private HttpServer server;

	@AfterEach
	void tearDown() {
		if (server != null) {
			server.stop(0);
		}
	}

	@Test
	@DisplayName("4호선 응답을 칸별 등급·혼잡률로 파싱하고 선택 칸이 없으면 4칸만 유지한다")
	void parsesLineFourCarsAndOmitsAbsentOptionalCars() throws Exception {
		AtomicReference<String> path = new AtomicReference<>();
		AtomicReference<String> query = new AtomicReference<>();
		start(payloadOf("""
			{"trainNo":" 416 ","occrDt":"2026-11-05T09:44:30","nowStnNm":"상록수","nextStnNm":"한대앞",
			 "upbdnbCd":"0","inOutSe":"0",
			 "congGradScar1":"1","congRateScar1":"35.50",
			 "congGradScar2":"2","congRateScar2":50,
			 "congGradScar3":"3","congRateScar3":"78.25",
			 "congGradScar4":"4","congRateScar4":"120.00"}
			"""), path, query);
		SeoulMetroTrainCongestionProvider provider = provider("test-key");

		List<TrainCongestionTrain> trains = provider.fetchLine(TrainCongestionLine.LINE_4);

		assertThat(path.get()).isEqualTo("/getLine4");
		assertThat(query.get()).contains("serviceKey=test-key", "dataType=JSON", "pageNo=1", "numOfRows=100");
		assertThat(trains).singleElement().satisfies(train -> {
			assertThat(train.trainNo()).isEqualTo("416");
			assertThat(train.direction()).isEqualTo("상행");
			assertThat(train.currentStationName()).isEqualTo("상록수");
			assertThat(train.nextStationName()).isEqualTo("한대앞");
			assertThat(train.dataUpdatedAt()).isEqualTo(Instant.parse("2026-11-05T00:44:30Z"));
			assertThat(train.cars())
				.extracting(TrainCarCongestion::carNumber, TrainCarCongestion::grade, TrainCarCongestion::ratePercent)
				.containsExactly(
					org.assertj.core.groups.Tuple.tuple(1, "여유", 35.5),
					org.assertj.core.groups.Tuple.tuple(2, "보통", 50.0),
					org.assertj.core.groups.Tuple.tuple(3, "주의", 78.25),
					org.assertj.core.groups.Tuple.tuple(4, "혼잡", 120.0)
				);
		});
	}

	@Test
	@DisplayName("지원 노선 2·5·7호선은 각 오퍼레이션을 호출하고 10칸을 모두 파싱한다")
	void mapsSupportedLinesToOperations() throws Exception {
		List<String> paths = new ArrayList<>();
		server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		server.createContext("/", exchange -> {
			paths.add(exchange.getRequestURI().getPath());
			respond(exchange, 200, payloadOf(singleRowPayload("2016")));
		});
		server.start();
		SeoulMetroTrainCongestionProvider provider = provider("test-key");

		for (TrainCongestionLine line : List.of(
			TrainCongestionLine.LINE_2, TrainCongestionLine.LINE_5, TrainCongestionLine.LINE_7)) {
			List<TrainCongestionTrain> trains = provider.fetchLine(line);
			assertThat(trains).singleElement().satisfies(train -> {
				assertThat(train.direction()).isEqualTo("하행");
				assertThat(train.cars()).hasSize(10);
				assertThat(train.cars().getFirst().grade()).isEqualTo("여유");
				assertThat(train.cars().getLast().grade()).isEqualTo("혼잡");
			});
		}
		assertThat(paths).containsExactly("/getLine2", "/getLine5", "/getLine7");
	}

	@Test
	@DisplayName("여러 페이지 응답을 totalCount까지 이어 붙인다")
	void followsPaginationUntilTotalCount() throws Exception {
		server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		server.createContext("/", exchange -> {
			String query = exchange.getRequestURI().getQuery();
			int pageNo = query.contains("pageNo=2") ? 2 : 1;
			String rows = pageNo == 1 ? singleRowPayload("4016") : singleRowPayload("4017");
			String body = pageNo == 1
				? "{\"response\":{\"header\":{\"resultCode\":\"00\"},\"body\":{\"totalCount\":2,\"items\":{\"item\":[" + rows + "]}}}}"
				: "{\"response\":{\"header\":{\"resultCode\":\"00\"},\"body\":{\"totalCount\":2,\"items\":{\"item\":[" + rows + "]}}}}";
			respond(exchange, 200, body);
		});
		server.start();
		SeoulMetroTrainCongestionProvider provider = provider("test-key");

		List<TrainCongestionTrain> trains = provider.fetchLine(TrainCongestionLine.LINE_4);

		assertThat(trains).extracting(TrainCongestionTrain::trainNo).containsExactly("4016", "4017");
	}

	@Test
	@DisplayName("결과 코드 03은 빈 목록으로, 승인 전 오류 응답은 PROVIDER_UNAVAILABLE로 닫는다")
	void handlesNoDataAndGatewayError() throws Exception {
		AtomicReference<String> responseBody = new AtomicReference<>(
			"{\"response\":{\"header\":{\"resultCode\":\"03\"},\"body\":{\"totalCount\":0,\"items\":\"\"}}}"
		);
		server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		server.createContext("/", exchange -> respond(exchange, 200, responseBody.get()));
		server.start();
		SeoulMetroTrainCongestionProvider provider = provider("test-key");

		assertThat(provider.fetchLine(TrainCongestionLine.LINE_4)).isEmpty();

		responseBody.set("""
			{"OpenAPI_ServiceResponse":{"cmmMsgHeader":{"errMsg":"HTTP_ERROR","returnAuthMsg":"HTTP 오류","returnReasonCode":"04"}}}
			""");
		assertThatThrownBy(() -> provider.fetchLine(TrainCongestionLine.LINE_4))
			.isInstanceOf(RealtimeProviderException.class)
			.hasMessage("PROVIDER_UNAVAILABLE");
	}

	@Test
	@DisplayName("필수 칸·열차번호·갱신시각이 잘못된 모든 행은 추정으로 채우지 않고 원천 불가로 닫는다")
	void dropsMalformedRowsAndFailsWhenAllRowsAreInvalid() throws Exception {
		start(payloadOf("""
			{"trainNo":"416","occrDt":"not-a-time",
			 "congGradScar1":"1","congRateScar1":"10","congGradScar2":"1","congRateScar2":"11",
			 "congGradScar3":"2","congRateScar3":"12","congGradScar4":"2","congRateScar4":"13"}
			"""), new AtomicReference<>(), new AtomicReference<>());
		SeoulMetroTrainCongestionProvider provider = provider("test-key");

		assertThatThrownBy(() -> provider.fetchLine(TrainCongestionLine.LINE_4))
			.isInstanceOf(RealtimeProviderException.class)
			.hasMessage("PROVIDER_UNAVAILABLE");
	}

	@Test
	@DisplayName("인증키가 비어 있으면 제공기관을 호출하지 않고 불가로 닫는다")
	void blankServiceKeyFailsClosedWithoutRequest() throws Exception {
		start(payloadOf(singleRowPayload("4016")), new AtomicReference<>(), new AtomicReference<>());
		SeoulMetroTrainCongestionProvider provider = provider("  ");

		assertThatThrownBy(() -> provider.fetchLine(TrainCongestionLine.LINE_4))
			.isInstanceOf(RealtimeProviderException.class)
			.hasMessage("PROVIDER_UNAVAILABLE");
	}

	@Test
	@DisplayName("1페이지 이후 다중 페이지는 가상 스레드로 병렬 조회하며 페이지 순서를 보존한다")
	void fetchesRemainingPagesInParallelWithVirtualThreads() throws Exception {
		CountDownLatch page2And3Arrived = new CountDownLatch(2);
		server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
		server.createContext("/", exchange -> {
			String query = exchange.getRequestURI().getQuery();
			int pageNo = query.contains("pageNo=3") ? 3 : (query.contains("pageNo=2") ? 2 : 1);
			if (pageNo >= 2) {
				page2And3Arrived.countDown();
				try {
					page2And3Arrived.await(2, TimeUnit.SECONDS);
				} catch (InterruptedException ignored) {
					Thread.currentThread().interrupt();
				}
			}
			String row = singleRowPayload("401" + pageNo);
			respond(exchange, 200,
				"{\"response\":{\"header\":{\"resultCode\":\"00\"},\"body\":{\"totalCount\":3,\"items\":{\"item\":[" + row + "]}}}}");
		});
		server.start();
		SeoulMetroTrainCongestionProvider provider = provider("test-key");

		List<TrainCongestionTrain> trains = provider.fetchLine(TrainCongestionLine.LINE_4);

		assertThat(page2And3Arrived.getCount()).isZero();
		assertThat(trains).extracting(TrainCongestionTrain::trainNo).containsExactly("4011", "4012", "4013");
	}

	@Test
	@DisplayName("전체 조회 마감 시간 초과, HTTP 429, 페이지 상한·불일치 오류를 Fail-Closed로 닫는다")
	void enforcesOverallDeadlineAndPropagatesParallelPageErrors() throws Exception {
		// 1) 전체 마감 시간 초과 -> PROVIDER_TIMEOUT
		server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
		server.createContext("/", exchange -> {
			String query = exchange.getRequestURI().getQuery();
			if (query.contains("pageNo=2")) {
				try {
					Thread.sleep(400);
				} catch (InterruptedException ignored) {
					Thread.currentThread().interrupt();
				}
			}
			respond(exchange, 200,
				"{\"response\":{\"header\":{\"resultCode\":\"00\"},\"body\":{\"totalCount\":2,\"items\":{\"item\":[" + singleRowPayload("4016") + "]}}}}");
		});
		server.start();
		URI baseUri = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/");
		var shortDeadlineProvider = new SeoulMetroTrainCongestionProvider(
			"test-key", baseUri, JSON,
			HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build(),
			Clock.systemUTC(), Duration.ofMillis(120)
		);
		assertThatThrownBy(() -> shortDeadlineProvider.fetchLine(TrainCongestionLine.LINE_4))
			.isInstanceOf(RealtimeProviderException.class)
			.hasMessage("PROVIDER_TIMEOUT");
		tearDown();

		// 2) 페이지 2에서 HTTP 429 -> PROVIDER_QUOTA_EXCEEDED 전파
		server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		server.createContext("/", exchange -> {
			if (exchange.getRequestURI().getQuery().contains("pageNo=2")) {
				respond(exchange, 429, "rate limited");
				return;
			}
			respond(exchange, 200,
				"{\"response\":{\"header\":{\"resultCode\":\"00\"},\"body\":{\"totalCount\":2,\"items\":{\"item\":[" + singleRowPayload("4016") + "]}}}}");
		});
		server.start();
		assertThatThrownBy(() -> provider("test-key").fetchLine(TrainCongestionLine.LINE_4))
			.isInstanceOf(RealtimeProviderException.class)
			.hasMessage("PROVIDER_QUOTA_EXCEEDED");
		tearDown();

		// 3) 페이지 수 상한(MAX_PAGES=10) 초과 -> PROVIDER_UNAVAILABLE
		start("{\"response\":{\"header\":{\"resultCode\":\"00\"},\"body\":{\"totalCount\":11,\"items\":{\"item\":[" + singleRowPayload("4016") + "]}}}}",
			new AtomicReference<>(), new AtomicReference<>());
		assertThatThrownBy(() -> provider("test-key").fetchLine(TrainCongestionLine.LINE_4))
			.isInstanceOf(RealtimeProviderException.class)
			.hasMessage("PROVIDER_UNAVAILABLE");
		tearDown();

		// 4) 2페이지 totalCount 불일치 -> PROVIDER_UNAVAILABLE
		server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		server.createContext("/", exchange -> {
			int reportedTotal = exchange.getRequestURI().getQuery().contains("pageNo=2") ? 3 : 2;
			respond(exchange, 200,
				"{\"response\":{\"header\":{\"resultCode\":\"00\"},\"body\":{\"totalCount\":" + reportedTotal
					+ ",\"items\":{\"item\":[" + singleRowPayload("4016") + "]}}}}");
		});
		server.start();
		assertThatThrownBy(() -> provider("test-key").fetchLine(TrainCongestionLine.LINE_4))
			.isInstanceOf(RealtimeProviderException.class)
			.hasMessage("PROVIDER_UNAVAILABLE");
		tearDown();

		// 5) 2페이지 fetch 시 이미 전체 데드라인이 소진되었으면 PROVIDER_TIMEOUT으로 종료한다.
		server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		var nowRef = new AtomicReference<>(java.time.Instant.parse("2026-11-05T00:00:00Z"));
		server.createContext("/", exchange -> {
			nowRef.set(java.time.Instant.parse("2026-11-05T00:00:05Z"));
			respond(exchange, 200,
				"{\"response\":{\"header\":{\"resultCode\":\"00\"},\"body\":{\"totalCount\":2,\"items\":{\"item\":["
					+ singleRowPayload("4016") + "]}}}}");
		});
		server.start();
		URI expiredBaseUri = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/");
		var expiredClock = new java.time.Clock() {
			@Override
			public java.time.ZoneId getZone() {
				return java.time.ZoneOffset.UTC;
			}

			@Override
			public java.time.Clock withZone(java.time.ZoneId zone) {
				return this;
			}

			@Override
			public java.time.Instant instant() {
				return nowRef.get();
			}
		};
		var expiringProvider = new SeoulMetroTrainCongestionProvider(
			"test-key", expiredBaseUri, JSON,
			HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build(),
			expiredClock,
			Duration.ofSeconds(4)
		);
		assertThatThrownBy(() -> expiringProvider.fetchLine(TrainCongestionLine.LINE_4))
			.isInstanceOf(RealtimeProviderException.class)
			.hasMessage("PROVIDER_TIMEOUT");
		tearDown();

		// 6) HTTP 500, 비정상 JSON, 오류 resultCode, totalCount=0 빈 목록을 결정적으로 처리한다.
		server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		server.createContext("/", exchange -> respond(exchange, 500, "error"));
		server.start();
		assertThatThrownBy(() -> provider("test-key").fetchLine(TrainCongestionLine.LINE_4))
			.isInstanceOf(RealtimeProviderException.class)
			.hasMessage("PROVIDER_UNAVAILABLE");
		tearDown();

		start("not-json", new AtomicReference<>(), new AtomicReference<>());
		assertThatThrownBy(() -> provider("test-key").fetchLine(TrainCongestionLine.LINE_4))
			.isInstanceOf(RealtimeProviderException.class)
			.hasMessage("PROVIDER_UNAVAILABLE");
		tearDown();

		start("{\"response\":{\"header\":{\"resultCode\":\"99\"},\"body\":{\"totalCount\":0}}}",
			new AtomicReference<>(), new AtomicReference<>());
		assertThatThrownBy(() -> provider("test-key").fetchLine(TrainCongestionLine.LINE_4))
			.isInstanceOf(RealtimeProviderException.class)
			.hasMessage("PROVIDER_UNAVAILABLE");
		tearDown();

		start("{\"response\":{\"header\":{\"resultCode\":\"00\"},\"body\":{\"totalCount\":0,\"items\":{\"item\":[]}}}}",
			new AtomicReference<>(), new AtomicReference<>());
		assertThat(provider("test-key").fetchLine(TrainCongestionLine.LINE_4)).isEmpty();
		tearDown();

		start("{\"response\":{\"header\":{\"resultCode\":\"30\"},\"body\":{\"totalCount\":0}}}",
			new AtomicReference<>(), new AtomicReference<>());
		assertThatThrownBy(() -> provider("test-key").fetchLine(TrainCongestionLine.LINE_4))
			.isInstanceOf(RealtimeProviderException.class)
			.hasMessage("PROVIDER_AUTH_REJECTED");
		tearDown();

		start("{\"OpenAPI_ServiceResponse\":{\"cmmMsgHeader\":{\"returnReasonCode\":\"30\"}}}",
			new AtomicReference<>(), new AtomicReference<>());
		assertThatThrownBy(() -> provider("test-key").fetchLine(TrainCongestionLine.LINE_4))
			.isInstanceOf(RealtimeProviderException.class)
			.hasMessage("PROVIDER_AUTH_REJECTED");
		tearDown();

		start("{\"response\":{\"header\":{\"resultCode\":\"00\"}}}",
			new AtomicReference<>(), new AtomicReference<>());
		assertThatThrownBy(() -> provider("test-key").fetchLine(TrainCongestionLine.LINE_4))
			.isInstanceOf(RealtimeProviderException.class)
			.hasMessage("PROVIDER_UNAVAILABLE");
		tearDown();

		start("{\"response\":{\"header\":{\"resultCode\":\"00\"},\"body\":{\"totalCount\":501,\"items\":{\"item\":[" + singleRowPayload("4016") + "]}}}}",
			new AtomicReference<>(), new AtomicReference<>());
		assertThatThrownBy(() -> provider("test-key").fetchLine(TrainCongestionLine.LINE_4))
			.isInstanceOf(RealtimeProviderException.class)
			.hasMessage("PROVIDER_UNAVAILABLE");
	}

	private void start(String responseBody, AtomicReference<String> capturedPath, AtomicReference<String> capturedQuery)
		throws IOException {
		server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		server.createContext("/", exchange -> {
			capturedPath.set(exchange.getRequestURI().getPath());
			capturedQuery.set(exchange.getRequestURI().getQuery());
			respond(exchange, 200, responseBody);
		});
		server.start();
	}

	private SeoulMetroTrainCongestionProvider provider(String serviceKey) {
		URI baseUri = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/");
		return new SeoulMetroTrainCongestionProvider(
			serviceKey,
			baseUri,
			JSON,
			HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build()
		);
	}

	private static void respond(HttpExchange exchange, int status, String body) throws IOException {
		byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
		exchange.getResponseHeaders().set("Content-Type", "application/json");
		exchange.sendResponseHeaders(status, bytes.length);
		try (OutputStream out = exchange.getResponseBody()) {
			out.write(bytes);
		}
	}

	private static String payloadOf(String row) {
		return "{\"response\":{\"header\":{\"resultCode\":\"00\"},\"body\":{\"totalCount\":1,\"items\":{\"item\":[" + row.trim() + "]}}}}";
	}

	private static String singleRowPayload(String trainNo) {
		return """
			{"trainNo":"%s","occrDt":"2026-11-05T09:44:30","upbdnbCd":"1",
			 "congGradScar1":"1","congRateScar1":"10","congGradScar2":"1","congRateScar2":"11",
			 "congGradScar3":"2","congRateScar3":"12","congGradScar4":"2","congRateScar4":"13",
			 "congGradScar5":"3","congRateScar5":"14","congGradScar6":"3","congRateScar6":"15",
			 "congGradScar7":"4","congRateScar7":"16","congGradScar8":"4","congRateScar8":"17",
			 "congGradScar9":"1","congRateScar9":"18","congGradScar10":"4","congRateScar10":"19"}
			""".formatted(trainNo).trim();
	}
}
