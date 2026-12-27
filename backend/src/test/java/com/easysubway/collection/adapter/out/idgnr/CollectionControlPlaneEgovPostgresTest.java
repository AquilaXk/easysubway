package com.easysubway.collection.adapter.out.idgnr;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.collection.application.port.out.GenerateCollectionRunIdPort;
import com.easysubway.common.persistence.SharedPostgresTestContainer;
import javax.sql.DataSource;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;

@DisplayName("PostgreSQL 수집 run ID control-plane 발번")
class CollectionControlPlaneEgovPostgresTest {

	@Test
	@DisplayName("fdl-idgnr는 운영 migration의 ids 행에서 연속 run ID를 발급한다")
	void issuesIncrementingIdsFromMigratedPostgresqlTable() {
		var dataSource = SharedPostgresTestContainer.migratedDataSource();
		new JdbcTemplate(dataSource).update(
			"UPDATE ids SET next_id = 1 WHERE table_name = 'DATA_COLLECTION_RUN'"
		);

		try (var context = new AnnotationConfigApplicationContext()) {
			context.registerBean(DataSource.class, () -> dataSource);
			context.register(CollectionControlPlaneEgovConfig.class);
			context.refresh();
			var generator = context.getBean(GenerateCollectionRunIdPort.class);

			String first = generator.nextCollectionRunId();
			String second = generator.nextCollectionRunId();

			assertThat(first).isEqualTo("collection-1");
			assertThat(second).isEqualTo("collection-2");
		}
	}
}
