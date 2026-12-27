package com.easysubway.config.persistence;

import com.easysubway.common.persistence.JdbcDatabaseDialect;
import com.easysubway.notification.adapter.out.persistence.JdbcPushNotificationOutboxRepository;
import com.easysubway.transit.application.port.out.LoadTransitMasterPort;
import com.easysubway.transit.application.port.out.MasterDataCapabilityPort;
import com.easysubway.usage.adapter.out.persistence.JdbcUserActivityRepository;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.IntSupplier;
import javax.sql.DataSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.actuate.health.AbstractHealthIndicator;
import org.springframework.boot.actuate.health.Health;
import org.springframework.boot.actuate.health.HealthIndicator;
import org.springframework.boot.actuate.health.Status;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.transaction.support.TransactionTemplate;

@Configuration(proxyBeanMethods = false)
@Profile("prod | staging | release | prod-like")
class ProductionPersistenceReadinessConfiguration {

	private static final Logger log = LoggerFactory.getLogger(ProductionPersistenceReadinessConfiguration.class);
	private static final String READY = "ready";
	private static final String DOWN = "down";
	private static final String EMPTY = "empty";
	private static final String READ_ONLY = "read_only";
	static final Duration ADMIN_LOGIN_AUDIT_RETENTION = Duration.ofDays(180);
	private static final int AUDIT_PURGE_BATCH_SIZE = 1_000;
	private static final int AUDIT_PURGE_MAX_BATCHES = 100;

	@Bean
	HealthIndicator productionReadinessHealthIndicator(
		DataSource dataSource,
		LoadTransitMasterPort loadTransitMasterPort
	) {
		return new AbstractHealthIndicator("Production persistence readiness check failed") {
			@Override
			protected void doHealthCheck(Health.Builder builder) {
				Map<String, Object> details = new LinkedHashMap<>();
				boolean databaseReady = databaseReady(dataSource);
				boolean masterDataReady = masterDataReady(loadTransitMasterPort);
				boolean masterDataWritable = masterDataReady && masterDataWritable(loadTransitMasterPort);

				details.put("database", databaseReady ? READY : DOWN);
				details.put("masterData", masterDataReady ? (masterDataWritable ? READY : READ_ONLY) : EMPTY);

				boolean ready = databaseReady && masterDataReady;
				builder.status(ready ? Status.UP : Status.DOWN).withDetails(details);
			}
		};
	}

	@Bean
	OperationalRetentionPurgeScheduler operationalRetentionPurgeScheduler(
		DataSource dataSource,
		ObjectProvider<JdbcPushNotificationOutboxRepository> pushOutboxProvider,
		ObjectProvider<JdbcUserActivityRepository> userActivityProvider
	) {
		return new OperationalRetentionPurgeScheduler(
			new JdbcTemplate(dataSource),
			pushOutboxProvider.getIfAvailable(),
			userActivityProvider.getIfAvailable(),
			Clock.systemUTC()
		);
	}

	static final class OperationalRetentionPurgeScheduler {

		private final JdbcTemplate jdbcTemplate;
		private final JdbcPushNotificationOutboxRepository pushOutboxRepository;
		private final JdbcUserActivityRepository userActivityRepository;
		private final Clock clock;

		OperationalRetentionPurgeScheduler(
			JdbcTemplate jdbcTemplate,
			JdbcPushNotificationOutboxRepository pushOutboxRepository,
			JdbcUserActivityRepository userActivityRepository,
			Clock clock
		) {
			this.jdbcTemplate = jdbcTemplate;
			this.pushOutboxRepository = pushOutboxRepository;
			this.userActivityRepository = userActivityRepository;
			this.clock = clock;
		}

		@Scheduled(
			cron = "${easysubway.retention.operational.purge.cron:0 35 3 * * *}",
			zone = "UTC"
		)
		void purgeExpiredOperationalTables() {
			LocalDateTime now = LocalDateTime.now(clock);
			if (pushOutboxRepository != null) {
				LocalDateTime outboxCutoff = now.minus(JdbcPushNotificationOutboxRepository.COMPLETED_RETENTION);
				runPurge("push_notification_outbox", () -> pushOutboxRepository.purgeCompletedBefore(outboxCutoff));
			}
			if (userActivityRepository != null) {
				LocalDateTime usageCutoff = now.minus(JdbcUserActivityRepository.EVENT_RETENTION);
				runPurge("api_traffic_events", () -> userActivityRepository.purgeApiTrafficBefore(usageCutoff));
				runPurge("user_activity_events", () -> userActivityRepository.purgeUserActivityBefore(usageCutoff));
			}
			LocalDateTime auditCutoff = now.minus(ADMIN_LOGIN_AUDIT_RETENTION);
			JdbcDatabaseDialect dialect = JdbcDatabaseDialect.detect(jdbcTemplate);
			TransactionTemplate batchTx = JdbcDatabaseDialect.perBatchTransactionTemplate(jdbcTemplate);
			runPurge("admin_login_audits", () -> JdbcDatabaseDialect.purgeAdminLoginAuditsBefore(
				jdbcTemplate, dialect, batchTx, auditCutoff, AUDIT_PURGE_BATCH_SIZE, AUDIT_PURGE_MAX_BATCHES
			));
		}

		private static void runPurge(String table, IntSupplier purge) {
			try {
				int deleted = purge.getAsInt();
				log.info("Operational retention purge completed: table={}, deletedRows={}", table, deleted);
			} catch (RuntimeException exception) {
				log.error("Operational retention purge failed: table={}, cause={}",
					table, exception.getClass().getSimpleName(), exception);
			}
		}
	}

	private boolean databaseReady(DataSource dataSource) {
		try (var connection = dataSource.getConnection()) {
			return connection.isValid(2);
		} catch (SQLException | RuntimeException exception) {
			return false;
		}
	}

	private boolean masterDataReady(LoadTransitMasterPort loadTransitMasterPort) {
		try {
			return !loadTransitMasterPort.loadOperators().isEmpty()
				&& !loadTransitMasterPort.loadLines().isEmpty()
				&& !loadTransitMasterPort.loadStations().isEmpty();
		} catch (RuntimeException exception) {
			return false;
		}
	}

	private boolean masterDataWritable(LoadTransitMasterPort loadTransitMasterPort) {
		if (loadTransitMasterPort instanceof MasterDataCapabilityPort capabilityPort) {
			try {
				return capabilityPort.masterDataCapability().writable();
			} catch (RuntimeException exception) {
				return false;
			}
		}
		return true;
	}
}
