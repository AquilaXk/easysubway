package com.easysubway.realtime.adapter.out.persistence;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("실시간 매핑 시드 카탈로그")
class RealtimeMappingSeedCatalogTest {

	@Test
	@DisplayName("주석과 빈 줄을 건너뛰고 앞뒤 공백을 정리해 노선·역 시드를 읽는다")
	void parsesLinesAndStationsIgnoringCommentsAndBlanks() throws Exception {
		var catalog = RealtimeMappingSeedCatalog.parse(input("""
			# 수도권 시드
			\s
			 provider-line \t line-1 \t 1호선 \t TRUE \t FALSE\s
			provider-line\t1001\tstation-a\tline-1\t강남\tfalse\tTRUE
			"""));

		assertThat(catalog.lines()).containsExactly(
			new RealtimeMappingSeedCatalog.LineSeed("provider-line", "line-1", "1호선", true, false)
		);
		assertThat(catalog.stations()).containsExactly(
			new RealtimeMappingSeedCatalog.StationSeed(
				"provider-line", "1001", "station-a", "line-1", "강남", false, true
			)
		);
	}

	@Test
	@DisplayName("중복 노선 매핑 시드는 거부한다")
	void rejectsDuplicateLineSeed() {
		String seed = "provider-line\tline-1\t1호선\ttrue\tfalse\n"
			+ "provider-line\tline-1\t1호선\ttrue\tfalse\n";

		assertThatThrownBy(() -> RealtimeMappingSeedCatalog.parse(input(seed)))
			.isInstanceOf(IllegalStateException.class)
			.hasMessageContaining("중복 실시간 노선 매핑 시드");
	}

	@Test
	@DisplayName("중복 역 매핑 시드는 거부한다")
	void rejectsDuplicateStationSeed() {
		String seed = "provider-line\tline-1\t1호선\ttrue\tfalse\n"
			+ "provider-line\t1001\tstation-a\tline-1\t강남\ttrue\tfalse\n"
			+ "provider-line\t1001\tstation-b\tline-1\t역삼\ttrue\tfalse\n";

		assertThatThrownBy(() -> RealtimeMappingSeedCatalog.parse(input(seed)))
			.isInstanceOf(IllegalStateException.class)
			.hasMessageContaining("중복 실시간 역 매핑 시드");
	}

	@Test
	@DisplayName("열 수가 5도 7도 아닌 행은 거부한다")
	void rejectsInvalidColumnCount() {
		assertThatThrownBy(() -> RealtimeMappingSeedCatalog.parse(input("a\tb\tc\n")))
			.isInstanceOf(IllegalStateException.class)
			.hasMessageContaining("열 수가 올바르지 않습니다");
	}

	@Test
	@DisplayName("노선 또는 역 시드가 비어 있으면 거부한다")
	void rejectsMissingLineOrStationSeeds() {
		assertThatThrownBy(() -> RealtimeMappingSeedCatalog.parse(input("provider-line\tline-1\t1호선\ttrue\tfalse\n")))
			.isInstanceOf(IllegalStateException.class)
			.hasMessageContaining("비어 있습니다");
		assertThatThrownBy(() -> RealtimeMappingSeedCatalog.parse(input(
			"provider-line\t1001\tstation-a\tline-1\t강남\ttrue\tfalse\n"
		)))
			.isInstanceOf(IllegalStateException.class)
			.hasMessageContaining("비어 있습니다");
	}

	@Test
	@DisplayName("빈 필수 값이 있는 시드는 거부한다")
	void rejectsEmptyRequiredField() {
		assertThatThrownBy(() -> RealtimeMappingSeedCatalog.parse(input(
			"provider-line\tline-1\t \ttrue\tfalse\n"
		)))
			.isInstanceOf(IllegalStateException.class)
			.hasMessageContaining("빈 값");
	}

	@Test
	@DisplayName("true/false가 아닌 시드 값은 거부한다")
	void rejectsInvalidBoolean() {
		assertThatThrownBy(() -> RealtimeMappingSeedCatalog.parse(input(
			"provider-line\tline-1\t1호선\tmaybe\tfalse\n"
		)))
			.isInstanceOf(IllegalStateException.class)
			.hasMessageContaining("불리언 값이 올바르지 않습니다");
	}

	@Test
	@DisplayName("없는 시드 자원 경로는 찾을 수 없다는 오류를 낸다")
	void reportsMissingSeedResource() {
		assertThatThrownBy(() -> RealtimeMappingSeedCatalog.loadResource("/realtime/absent-seed-test.b64"))
			.isInstanceOf(IllegalStateException.class)
			.hasMessageContaining("찾을 수 없습니다");
	}

	@Test
	@DisplayName("손상된 시드 자원은 읽지 못했다는 오류로 감싼다")
	void reportsUnreadableSeedResource() {
		assertThatThrownBy(() -> RealtimeMappingSeedCatalog.loadResource("/realtime/invalid-seed-test.b64"))
			.isInstanceOf(IllegalStateException.class)
			.hasMessageContaining("읽지 못했습니다")
			.hasCauseInstanceOf(IllegalArgumentException.class);
	}

	private static InputStream input(String content) {
		return new ByteArrayInputStream(content.getBytes(UTF_8));
	}
}
