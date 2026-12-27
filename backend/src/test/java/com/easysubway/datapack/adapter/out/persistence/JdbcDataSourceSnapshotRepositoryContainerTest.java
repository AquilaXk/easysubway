package com.easysubway.datapack.adapter.out.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.common.persistence.SharedPostgresTestContainer;
import com.easysubway.datapack.domain.DataSourceSnapshot;
import java.time.Instant;
import java.time.LocalDateTime;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@DisplayName("PostgreSQL 데이터팩 source snapshot 저장소")
class JdbcDataSourceSnapshotRepositoryContainerTest {

	@Test
	@DisplayName("후속 snapshot의 structured diff를 JSONB로 저장하고 재생한다")
	void savesStructuredDiffAsPostgresqlJsonb() {
		var dataSource = SharedPostgresTestContainer.migratedDataSource();
		new JdbcTemplate(dataSource).update(
			"DELETE FROM data_source_snapshots WHERE snapshot_id IN ('snapshot-a-2', 'snapshot-a-1')"
		);
		var repository = new JdbcDataSourceSnapshotRepository(dataSource);
		var root = snapshot("snapshot-a-1", null, null, null, 1);
		var child = snapshot(
			"snapshot-a-2",
			root.snapshotId(),
			"CHANGED",
			"{\"status\":\"CHANGED\",\"rowDelta\":1}",
			2
		);

		repository.saveSnapshot(root);
		repository.saveSnapshot(child);
		repository.saveSnapshot(child);

		assertThat(repository.loadSnapshot(child.snapshotId())).contains(child);
	}

	@Test
	@DisplayName("트랜잭션 내부 automation status와 snapshot 반복 저장이 PostgreSQL 25P02 없이 동작한다")
	void updatesAutomationStatusAndSnapshotInsideSinglePostgresTransaction() {
		var dataSource = SharedPostgresTestContainer.migratedDataSource();
		var jdbc = new JdbcTemplate(dataSource);
		jdbc.update("DELETE FROM data_source_snapshots WHERE snapshot_id = 'snapshot-tx-1'");
		jdbc.update("DELETE FROM datapack_automation_status");
		var snapshotRepository = new JdbcDataSourceSnapshotRepository(dataSource);
		var statusRepository = new JdbcAutomationStatusRepository(dataSource);
		var txTemplate = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
		Instant t1 = Instant.parse("2026-07-01T00:00:00Z");
		Instant t2 = Instant.parse("2026-07-01T00:05:00Z");
		var base = snapshot("snapshot-tx-1", null, null, null, 3);
		var snap = new DataSourceSnapshot(
			base.snapshotId(), "source-tx-b", base.provider(), base.retrievedAt(), base.sourceUpdatedAt(),
			base.freshnessBasisAt(), base.providerValidUntil(), base.rowCount(), base.coverageCount(),
			base.rawSha256(), base.rawObjectUri(), base.redactedRequestFingerprint(), base.schemaFingerprint(),
			base.snapshotStatus(), base.schemaStatus(), base.licenseStatus(), base.fetchStatus(),
			base.redistributionAllowed(), base.credentialRedacted(), base.previousSnapshotId(),
			base.diffSummary(), base.diffSummaryJson(), base.freshnessExpiresAt(),
			base.rawRetentionExpiresAt(), base.governancePolicyVersion(), base.governancePolicySha256());

		txTemplate.executeWithoutResult(status -> {
			statusRepository.save("{\"status\":\"ok\",\"step\":1}", t1, t1);
			statusRepository.save("{\"status\":\"ok\",\"step\":2}", t2, t2);
			snapshotRepository.saveSnapshot(snap);
			snapshotRepository.saveSnapshot(snap);
			assertThat(status.isRollbackOnly()).isFalse();
		});

		assertThat(statusRepository.findLatest()).get()
			.extracting(JdbcAutomationStatusRepository.StoredPayload::payloadJson)
			.isEqualTo("{\"status\":\"ok\",\"step\":2}");
		assertThat(snapshotRepository.loadSnapshot("snapshot-tx-1")).contains(snap);
	}

	private DataSourceSnapshot snapshot(
		String snapshotId,
		String previousSnapshotId,
		String diffSummary,
		String diffSummaryJson,
		int day
	) {
		return new DataSourceSnapshot(
			snapshotId,
			"source-a",
			"provider-a",
			LocalDateTime.of(2026, 7, day, 0, 0),
			LocalDateTime.of(2026, 7, day, 0, 0),
			null,
			null,
			day,
			day,
			(day == 1 ? "a" : "d").repeat(64),
			"s3://bucket/" + snapshotId + ".json",
			"b".repeat(64),
			"c".repeat(64),
			"LOCKED",
			"PASS",
			"PASS",
			"SUCCESS",
			true,
			true,
			previousSnapshotId,
			diffSummary,
			diffSummaryJson,
			LocalDateTime.of(2026, 8, day, 0, 0),
			LocalDateTime.of(2026, 10, day, 0, 0),
			"2026-07-15",
			"e".repeat(64)
		);
	}
}
