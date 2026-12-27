package com.easysubway.common.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("SharedPostgresTestContainer URL 유틸리티")
class SharedPostgresTestContainerUrlTest {

	@Test
	@DisplayName("JDBC URL의 query string을 보존하며 데이터베이스 경로 세그먼트만 교체한다")
	void replacesOnlyDatabasePathSegmentPreservingQuery() {
		assertThat(SharedPostgresTestContainer.replaceDatabaseName(
			"jdbc:postgresql://localhost:54321/test?loggerLevel=OFF",
			"test",
			"legacy_flyway_baseline_test"
		)).isEqualTo("jdbc:postgresql://localhost:54321/legacy_flyway_baseline_test?loggerLevel=OFF");

		assertThat(SharedPostgresTestContainer.replaceDatabaseName(
			"jdbc:postgresql://localhost:54321/test",
			"test",
			"realtime_mapping_seed_test"
		)).isEqualTo("jdbc:postgresql://localhost:54321/realtime_mapping_seed_test");
	}

	@Test
	@DisplayName("유효하지 않은 데이터베이스 이름이나 예상 밖의 JDBC URL은 실패한다")
	void rejectsInvalidDatabaseNamesAndUnexpectedUrlFormats() {
		assertThatThrownBy(() -> SharedPostgresTestContainer.isolatedDatabaseUrl("bad-name;DROP"))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> SharedPostgresTestContainer.replaceDatabaseName(
			"jdbc:postgresql://localhost:54321/other",
			"test",
			"target_db"
		)).isInstanceOf(IllegalStateException.class);
	}
}
