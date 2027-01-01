package com.easysubway.config.egov;

import com.easysubway.admin.errors.application.port.out.ErrorEventRepository;
import com.easysubway.common.egov.EgovOperationalProperties;
import com.easysubway.common.time.BusinessTime;
import com.easysubway.journey.analytics.JourneySearchRecordStore;
import com.easysubway.report.application.port.out.PurgeFacilityReportPersonalDataPort;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Properties;
import org.egovframe.rte.bat.support.EgovJobVariableListener;
import org.egovframe.rte.bat.support.EgovStepVariableListener;
import org.egovframe.rte.fdl.cmmn.exception.FdlException;
import org.egovframe.rte.fdl.cmmn.trace.LeaveaTrace;
import org.egovframe.rte.fdl.idgnr.EgovIdGnrService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.batch.core.Job;
import org.springframework.batch.core.JobExecution;
import org.springframework.batch.core.JobExecutionListener;
import org.springframework.batch.core.Step;
import org.springframework.batch.core.job.builder.JobBuilder;
import org.springframework.batch.core.repository.JobRepository;
import org.springframework.batch.core.step.builder.StepBuilder;
import org.springframework.batch.repeat.RepeatStatus;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.transaction.PlatformTransactionManager;

/**
 * Standardized eGovFrame 5.1.0 {@code bat-core} retention maintenance Spring Batch job.
 *
 * <p>Wraps error event retention, Journey V3 search record cleanup, and facility report personal
 * data purge into an observable, idempotent Spring Batch job alongside existing schedulers.
 * Seeds operational parameters from {@link EgovOperationalProperties} via
 * {@link EgovJobVariableListener}/{@link EgovStepVariableListener}, assigns a standardized
 * correlation ID via {@code egovUuidGnrService} ({@link EgovIdGnrService}), and emits structured
 * traces via {@link LeaveaTrace}.
 */
@Configuration
public class RetentionMaintenanceEgovBatchConfig {

	public static final String JOB_NAME = "retentionMaintenanceEgovJob";
	public static final String ERROR_EVENTS_STEP_NAME = "retentionErrorEventsStep";
	public static final String SEARCH_RECORDS_STEP_NAME = "retentionSearchRecordsStep";
	public static final String FACILITY_REPORT_PII_STEP_NAME = "retentionFacilityReportPersonalDataStep";

	public static final String VAR_FRAMEWORK = "retention.framework";
	public static final String VAR_BATCH_SIZE = "retention.batchSize";
	public static final String VAR_ERROR_EVENT_DAYS = "retention.errorEventDays";
	public static final String VAR_SEARCH_RECORD_DAYS = "retention.searchRecordDays";
	public static final String VAR_FACILITY_REPORT_PII_DAYS = "retention.facilityReportPersonalDataDays";
	public static final String VAR_CORRELATION_ID = "retention.correlationId";

	private static final String FRAMEWORK_LABEL = "eGovFrame-5.1.0";
	// Matches FacilityReportPersonalDataPurgeScheduler safety margin (7 days).
	private static final Duration FACILITY_REPORT_PURGE_SAFETY_MARGIN = Duration.ofDays(7);
	private static final Logger log = LoggerFactory.getLogger(RetentionMaintenanceEgovBatchConfig.class);

	@Bean
	public EgovJobVariableListener retentionMaintenanceJobVariableListener(
		EgovOperationalProperties operationalProperties
	) {
		var listener = new EgovJobVariableListener();
		listener.setPros(retentionVariables(operationalProperties));
		return listener;
	}

	@Bean
	public EgovStepVariableListener retentionMaintenanceStepVariableListener(
		EgovOperationalProperties operationalProperties
	) {
		var listener = new EgovStepVariableListener();
		listener.setPros(retentionVariables(operationalProperties));
		return listener;
	}

	@Bean
	public JobExecutionListener retentionMaintenanceCorrelationListener(
		@Qualifier("egovUuidGnrService") EgovIdGnrService egovUuidGnrService
	) {
		return new JobExecutionListener() {
			@Override
			public void beforeJob(JobExecution jobExecution) {
				try {
					String correlationId = egovUuidGnrService.getNextStringId();
					jobExecution.getExecutionContext().putString(VAR_CORRELATION_ID, correlationId);
				} catch (FdlException exception) {
					throw new IllegalStateException("보존 배치 correlation ID 생성에 실패했습니다.", exception);
				}
			}
		};
	}

	@Bean(name = JOB_NAME)
	public Job retentionMaintenanceEgovJob(
		JobRepository jobRepository,
		@Qualifier(ERROR_EVENTS_STEP_NAME) Step retentionErrorEventsStep,
		@Qualifier(SEARCH_RECORDS_STEP_NAME) Step retentionSearchRecordsStep,
		@Qualifier(FACILITY_REPORT_PII_STEP_NAME) Step retentionFacilityReportPersonalDataStep,
		@Qualifier("retentionMaintenanceJobVariableListener") EgovJobVariableListener jobVariableListener,
		@Qualifier("retentionMaintenanceCorrelationListener") JobExecutionListener correlationListener
	) {
		return new JobBuilder(JOB_NAME, jobRepository)
			.listener(jobVariableListener)
			.listener(correlationListener)
			.start(retentionErrorEventsStep)
			.next(retentionSearchRecordsStep)
			.next(retentionFacilityReportPersonalDataStep)
			.build();
	}

	@Bean(name = ERROR_EVENTS_STEP_NAME)
	public Step retentionErrorEventsStep(
		JobRepository jobRepository,
		PlatformTransactionManager transactionManager,
		ErrorEventRepository errorEventRepository,
		EgovOperationalProperties operationalProperties,
		@Qualifier("retentionMaintenanceStepVariableListener") EgovStepVariableListener stepVariableListener,
		LeaveaTrace leaveaTrace,
		ObjectProvider<Clock> clockProvider
	) {
		int retentionDays = operationalProperties.retentionErrorEventDays();
		return new StepBuilder(ERROR_EVENTS_STEP_NAME, jobRepository)
			.listener(stepVariableListener)
			.tasklet((contribution, chunkContext) -> {
				Clock clock = clockProvider.getIfAvailable(Clock::systemUTC);
				Instant cutoff = clock.instant().minus(retentionDays, ChronoUnit.DAYS);
				int deleted = errorEventRepository.deleteOlderThan(cutoff);
				contribution.incrementWriteCount(deleted);
				String correlationId = readCorrelationId(chunkContext);
				leaveaTrace.trace(
					"egov.trace.retention.completed",
					new String[] { ERROR_EVENTS_STEP_NAME, Integer.toString(deleted), correlationId },
					RetentionMaintenanceEgovBatchConfig.class
				);
				log.info(
					"egov retention step={} deletedRows={} cutoff={} batchSize={} correlationId={}",
					ERROR_EVENTS_STEP_NAME,
					deleted,
					cutoff,
					operationalProperties.retentionBatchSize(),
					correlationId
				);
				return RepeatStatus.FINISHED;
			}, transactionManager)
			.build();
	}

	@Bean(name = SEARCH_RECORDS_STEP_NAME)
	public Step retentionSearchRecordsStep(
		JobRepository jobRepository,
		PlatformTransactionManager transactionManager,
		JourneySearchRecordStore searchRecordStore,
		EgovOperationalProperties operationalProperties,
		@Qualifier("retentionMaintenanceStepVariableListener") EgovStepVariableListener stepVariableListener,
		LeaveaTrace leaveaTrace,
		ObjectProvider<Clock> clockProvider
	) {
		int retentionDays = operationalProperties.retentionSearchRecordDays();
		return new StepBuilder(SEARCH_RECORDS_STEP_NAME, jobRepository)
			.listener(stepVariableListener)
			.tasklet((contribution, chunkContext) -> {
				Clock clock = clockProvider.getIfAvailable(() -> Clock.system(BusinessTime.ZONE));
				LocalDate cutoff = LocalDate.now(clock.withZone(BusinessTime.ZONE)).minusDays(retentionDays);
				int deleted = searchRecordStore.purgeRecordedBefore(cutoff);
				contribution.incrementWriteCount(deleted);
				String correlationId = readCorrelationId(chunkContext);
				leaveaTrace.trace(
					"egov.trace.retention.completed",
					new String[] { SEARCH_RECORDS_STEP_NAME, Integer.toString(deleted), correlationId },
					RetentionMaintenanceEgovBatchConfig.class
				);
				log.info(
					"egov retention step={} deletedRows={} cutoff={} batchSize={} correlationId={}",
					SEARCH_RECORDS_STEP_NAME,
					deleted,
					cutoff,
					operationalProperties.retentionBatchSize(),
					correlationId
				);
				return RepeatStatus.FINISHED;
			}, transactionManager)
			.build();
	}

	@Bean(name = FACILITY_REPORT_PII_STEP_NAME)
	public Step retentionFacilityReportPersonalDataStep(
		JobRepository jobRepository,
		PlatformTransactionManager transactionManager,
		ObjectProvider<PurgeFacilityReportPersonalDataPort> purgePortProvider,
		EgovOperationalProperties operationalProperties,
		@Qualifier("retentionMaintenanceStepVariableListener") EgovStepVariableListener stepVariableListener,
		LeaveaTrace leaveaTrace,
		ObjectProvider<Clock> clockProvider
	) {
		int retentionDays = operationalProperties.retentionFacilityReportPersonalDataDays();
		return new StepBuilder(FACILITY_REPORT_PII_STEP_NAME, jobRepository)
			.listener(stepVariableListener)
			.tasklet((contribution, chunkContext) -> {
				PurgeFacilityReportPersonalDataPort purgePort = purgePortProvider.getIfAvailable();
				String correlationId = readCorrelationId(chunkContext);
				if (purgePort == null) {
					log.info(
						"egov retention step={} skipped=true reason=purgePortUnavailable correlationId={}",
						FACILITY_REPORT_PII_STEP_NAME,
						correlationId
					);
					return RepeatStatus.FINISHED;
				}
				Clock clock = clockProvider.getIfAvailable(Clock::systemUTC);
				Duration safetyMargin = Duration.ofDays(
					Math.min(FACILITY_REPORT_PURGE_SAFETY_MARGIN.toDays(), retentionDays - 1L)
				);
				LocalDateTime cutoff = LocalDateTime.ofInstant(
					clock.instant()
						.minus(Duration.ofDays(retentionDays))
						.plus(safetyMargin),
					ZoneOffset.UTC
				);
				int purged = purgePort.purgePersonalDataCreatedBefore(cutoff);
				contribution.incrementWriteCount(purged);
				leaveaTrace.trace(
					"egov.trace.retention.completed",
					new String[] { FACILITY_REPORT_PII_STEP_NAME, Integer.toString(purged), correlationId },
					RetentionMaintenanceEgovBatchConfig.class
				);
				log.info(
					"egov retention step={} deletedRows={} cutoff={} batchSize={} correlationId={}",
					FACILITY_REPORT_PII_STEP_NAME,
					purged,
					cutoff,
					operationalProperties.retentionBatchSize(),
					correlationId
				);
				return RepeatStatus.FINISHED;
			}, transactionManager)
			.build();
	}

	private static String readCorrelationId(org.springframework.batch.core.scope.context.ChunkContext chunkContext) {
		Object value = chunkContext.getStepContext().getJobExecutionContext().get(VAR_CORRELATION_ID);
		return value instanceof String id && !id.isBlank() ? id : "unknown";
	}

	private static Properties retentionVariables(EgovOperationalProperties properties) {
		var variables = new Properties();
		variables.setProperty(VAR_FRAMEWORK, FRAMEWORK_LABEL);
		variables.setProperty(VAR_BATCH_SIZE, Integer.toString(properties.retentionBatchSize()));
		variables.setProperty(VAR_ERROR_EVENT_DAYS, Integer.toString(properties.retentionErrorEventDays()));
		variables.setProperty(VAR_SEARCH_RECORD_DAYS, Integer.toString(properties.retentionSearchRecordDays()));
		variables.setProperty(
			VAR_FACILITY_REPORT_PII_DAYS,
			Integer.toString(properties.retentionFacilityReportPersonalDataDays())
		);
		return variables;
	}
}
