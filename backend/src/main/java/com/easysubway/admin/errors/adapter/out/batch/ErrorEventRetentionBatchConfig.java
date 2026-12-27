package com.easysubway.admin.errors.adapter.out.batch;

import com.easysubway.admin.errors.application.port.out.ErrorEventRepository;
import com.easysubway.common.egov.EgovOperationalProperties;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Properties;
import org.egovframe.rte.bat.support.EgovJobVariableListener;
import org.egovframe.rte.bat.support.EgovStepVariableListener;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.batch.core.Job;
import org.springframework.batch.core.Step;
import org.springframework.batch.core.job.builder.JobBuilder;
import org.springframework.batch.core.repository.JobRepository;
import org.springframework.batch.core.step.builder.StepBuilder;
import org.springframework.batch.repeat.RepeatStatus;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.transaction.PlatformTransactionManager;

/**
 * 오류 이벤트 보존 삭제 Spring Batch Job (eGovFrame 5.0.0 {@code bat-core} 변수 리스너 적용).
 */
@Configuration
class ErrorEventRetentionBatchConfig {

	static final String JOB_NAME = "errorEventRetentionJob";
	static final String STEP_NAME = "purgeErrorEventsOlderThanRetentionStep";
	static final String RETENTION_TARGET_VARIABLE = "retention.target";
	static final String RETENTION_DAYS_VARIABLE = "retention.errorEventDays";
	static final String RETENTION_BATCH_SIZE_VARIABLE = "retention.batchSize";
	static final int RETENTION_DAYS = 90;

	private static final Logger log = LoggerFactory.getLogger(ErrorEventRetentionBatchConfig.class);

	@Bean
	EgovJobVariableListener errorEventRetentionJobVariableListener(
		ObjectProvider<EgovOperationalProperties> operationalPropertiesProvider
	) {
		var listener = new EgovJobVariableListener();
		listener.setPros(retentionBatchVariables(resolveProperties(operationalPropertiesProvider)));
		return listener;
	}

	@Bean
	EgovStepVariableListener errorEventRetentionStepVariableListener(
		ObjectProvider<EgovOperationalProperties> operationalPropertiesProvider
	) {
		var listener = new EgovStepVariableListener();
		listener.setPros(retentionBatchVariables(resolveProperties(operationalPropertiesProvider)));
		return listener;
	}

	@Bean
	Job errorEventRetentionJob(
		JobRepository jobRepository,
		Step purgeErrorEventsOlderThanRetentionStep,
		EgovJobVariableListener errorEventRetentionJobVariableListener
	) {
		return new JobBuilder(JOB_NAME, jobRepository)
			.listener(errorEventRetentionJobVariableListener)
			.start(purgeErrorEventsOlderThanRetentionStep)
			.build();
	}

	@Bean
	Step purgeErrorEventsOlderThanRetentionStep(
		JobRepository jobRepository,
		PlatformTransactionManager transactionManager,
		ErrorEventRepository errorEventRepository,
		EgovStepVariableListener errorEventRetentionStepVariableListener,
		ObjectProvider<EgovOperationalProperties> operationalPropertiesProvider
	) {
		int retentionDays = resolveProperties(operationalPropertiesProvider).retentionErrorEventDays();
		return new StepBuilder(STEP_NAME, jobRepository)
			.listener(errorEventRetentionStepVariableListener)
			.tasklet((contribution, chunkContext) -> {
				Instant cutoff = Clock.systemUTC().instant().minus(retentionDays, ChronoUnit.DAYS);
				int deleted = errorEventRepository.deleteOlderThan(cutoff);
				log.info(
					"error event retention purge completed deletedRows={} cutoff={} retentionDays={}",
					deleted,
					cutoff,
					retentionDays
				);
				contribution.incrementWriteCount(deleted);
				return RepeatStatus.FINISHED;
			}, transactionManager)
			.build();
	}

	private static EgovOperationalProperties resolveProperties(
		ObjectProvider<EgovOperationalProperties> provider
	) {
		return provider == null
			? EgovOperationalProperties.defaults()
			: provider.getIfAvailable(EgovOperationalProperties::defaults);
	}

	private static Properties retentionBatchVariables(EgovOperationalProperties properties) {
		var variables = new Properties();
		variables.setProperty(RETENTION_TARGET_VARIABLE, "ERROR_EVENTS");
		variables.setProperty(RETENTION_DAYS_VARIABLE, Integer.toString(properties.retentionErrorEventDays()));
		variables.setProperty(RETENTION_BATCH_SIZE_VARIABLE, Integer.toString(properties.retentionBatchSize()));
		return variables;
	}
}
