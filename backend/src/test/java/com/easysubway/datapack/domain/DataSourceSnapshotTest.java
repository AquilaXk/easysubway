package com.easysubway.datapack.domain;

import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDateTime;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("DataSourceSnapshot 도메인 검증")
class DataSourceSnapshotTest {

	private static final LocalDateTime NOW = LocalDateTime.of(2026, 7, 1, 9, 0);
	private static final String HEX64 = "a".repeat(64);

	@Test
	@DisplayName("필수 retrievedAt 누락과 음수 rowCount/coverageCount를 거부한다")
	void rejectsNullRetrievedAtAndNegativeCounts() {
		assertThatThrownBy(() -> snapshot(null, 0, 0))
			.isInstanceOf(InvalidDataSourceSnapshotException.class)
			.hasMessage("retrievedAt is required.");
		assertThatThrownBy(() -> snapshot(NOW, -1, 0))
			.isInstanceOf(InvalidDataSourceSnapshotException.class)
			.hasMessage("rowCount must be zero or positive.");
		assertThatThrownBy(() -> snapshot(NOW, 0, -1))
			.isInstanceOf(InvalidDataSourceSnapshotException.class)
			.hasMessage("coverageCount must be zero or positive.");
	}

	private static DataSourceSnapshot snapshot(LocalDateTime retrievedAt, int rowCount, int coverageCount) {
		return new DataSourceSnapshot(
			"snap-1",
			"source-1",
			"provider-1",
			retrievedAt,
			NOW,
			NOW,
			NOW.plusDays(1),
			rowCount,
			coverageCount,
			HEX64,
			"s3://bucket/snap-1.json",
			HEX64,
			HEX64,
			"LOCKED",
			"PASS",
			"PASS",
			"SUCCESS",
			true,
			true,
			null,
			null,
			null,
			NOW.plusDays(7),
			NOW.plusDays(30),
			"2026-07-01",
			HEX64
		);
	}
}
