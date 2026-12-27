package com.easysubway.config.egov;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.admin.errors.application.ErrorEventQuery;
import com.easysubway.admin.errors.application.port.out.ErrorEventRepository;
import com.easysubway.admin.errors.domain.ErrorEvent;
import com.easysubway.common.time.BusinessTime;
import com.easysubway.journey.analytics.JourneySearchKind;
import com.easysubway.journey.analytics.JourneySearchOutcome;
import com.easysubway.journey.analytics.JourneySearchRecord;
import com.easysubway.journey.analytics.JourneySearchRecordStore;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.batch.core.BatchStatus;
import org.springframework.batch.core.Job;
import org.springframework.batch.core.JobExecution;
import org.springframework.batch.core.JobParametersBuilder;
import org.springframework.batch.core.StepExecution;
import org.springframework.batch.core.launch.JobLauncher;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.annotation.DirtiesContext;

@SpringBootTest
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@DisplayName("eGovFrame 5.0.0 보존 정리 표준 배치 잡")
class RetentionMaintenanceEgovBatchConfigTest {

	@Autowired
	private JobLauncher jobLauncher;

	@Autowired
	@Qualifier(RetentionMaintenanceEgovBatchConfig.JOB_NAME)
	private Job retentionMaintenanceEgovJob;

	@Autowired
	private ErrorEventRepository errorEventRepository;

	@Autowired
	private JourneySearchRecordStore journeySearchRecordStore;

	@Test
	@DisplayName("보존 배치 잡은 bat-core 변수 시딩·UUID correlation ID·3단계 보존 정리를 수행한다")
	void runsAllRetentionStepsWithEgovListenersAndUuidCorrelation() throws Exception {
		Instant now = Instant.now();
		errorEventRepository.upsertOccurrence(errorEvent("egov-ret-old", "/expired", now.minus(120, ChronoUnit.DAYS)));
		errorEventRepository.upsertOccurrence(errorEvent("egov-ret-new", "/recent", now.minus(5, ChronoUnit.DAYS)));

		LocalDate today = LocalDate.now(BusinessTime.ZONE);
		journeySearchRecordStore.save(new JourneySearchRecord(
			"egov-ret-search-old",
			today.minusDays(120),
			JourneySearchKind.DEPART_AT,
			JourneySearchOutcome.FOUND,
			200,
			null,
			"journey-v3",
			"WHEELCHAIR",
			List.of("ACCESSIBLE"),
			"STAIR_FREE"
		));
		journeySearchRecordStore.save(new JourneySearchRecord(
			"egov-ret-search-new",
			today.minusDays(5),
			JourneySearchKind.DEPART_AT,
			JourneySearchOutcome.FOUND,
			200,
			null,
			"journey-v3",
			"WHEELCHAIR",
			List.of("ACCESSIBLE"),
			"STAIR_FREE"
		));

		JobExecution firstRun = jobLauncher.run(
			retentionMaintenanceEgovJob,
			new JobParametersBuilder()
				.addLong("run.id", System.nanoTime())
				.toJobParameters()
		);

		assertThat(firstRun.getStatus()).isEqualTo(BatchStatus.COMPLETED);
		assertThat(firstRun.getStepExecutions())
			.extracting(StepExecution::getStepName)
			.containsExactly(
				RetentionMaintenanceEgovBatchConfig.ERROR_EVENTS_STEP_NAME,
				RetentionMaintenanceEgovBatchConfig.SEARCH_RECORDS_STEP_NAME,
				RetentionMaintenanceEgovBatchConfig.FACILITY_REPORT_PII_STEP_NAME
			);

		assertThat(firstRun.getExecutionContext().getString(RetentionMaintenanceEgovBatchConfig.VAR_FRAMEWORK))
			.isEqualTo("eGovFrame-5.0.0");
		assertThat(firstRun.getExecutionContext().getString(RetentionMaintenanceEgovBatchConfig.VAR_BATCH_SIZE))
			.isEqualTo("500");
		assertThat(firstRun.getExecutionContext().getString(RetentionMaintenanceEgovBatchConfig.VAR_ERROR_EVENT_DAYS))
			.isEqualTo("90");
		assertThat(firstRun.getExecutionContext().getString(RetentionMaintenanceEgovBatchConfig.VAR_SEARCH_RECORD_DAYS))
			.isEqualTo("90");
		assertThat(firstRun.getExecutionContext().getString(RetentionMaintenanceEgovBatchConfig.VAR_FACILITY_REPORT_PII_DAYS))
			.isEqualTo("365");

		String firstCorrelationId = firstRun.getExecutionContext()
			.getString(RetentionMaintenanceEgovBatchConfig.VAR_CORRELATION_ID);
		assertThat(UUID.fromString(firstCorrelationId)).isNotNull();

		for (StepExecution stepExecution : firstRun.getStepExecutions()) {
			assertThat(stepExecution.getExecutionContext().getString(RetentionMaintenanceEgovBatchConfig.VAR_FRAMEWORK))
				.isEqualTo("eGovFrame-5.0.0");
			assertThat(stepExecution.getExecutionContext().getString(RetentionMaintenanceEgovBatchConfig.VAR_BATCH_SIZE))
				.isEqualTo("500");
		}

		var remainingErrorHashes = errorEventRepository.search(ErrorEventQuery.of(null, null, null, null, 0, 50))
			.items()
			.stream()
			.map(ErrorEvent::stackHash)
			.toList();
		assertThat(remainingErrorHashes).anyMatch(hash -> hash.startsWith("egov-ret-new"));
		assertThat(remainingErrorHashes).noneMatch(hash -> hash.startsWith("egov-ret-old"));

		assertThat(journeySearchRecordStore.aggregate(today.minusDays(130), today.minusDays(100))).isEmpty();
		assertThat(journeySearchRecordStore.aggregate(today.minusDays(10), today)).isNotEmpty();

		JobExecution secondRun = jobLauncher.run(
			retentionMaintenanceEgovJob,
			new JobParametersBuilder()
				.addLong("run.id", System.nanoTime())
				.toJobParameters()
		);
		assertThat(secondRun.getStatus()).isEqualTo(BatchStatus.COMPLETED);
		String secondCorrelationId = secondRun.getExecutionContext()
			.getString(RetentionMaintenanceEgovBatchConfig.VAR_CORRELATION_ID);
		assertThat(secondCorrelationId).isNotEqualTo(firstCorrelationId);
	}

	private static ErrorEvent errorEvent(String stackHash, String pathPattern, Instant at) {
		return new ErrorEvent(
			null,
			at,
			at,
			"INTERNAL_ERROR",
			"SYSTEM",
			500,
			"GET",
			pathPattern,
			"java.lang.IllegalStateException",
			(stackHash + "0".repeat(64)).substring(0, 64),
			"corr-retention",
			1L
		);
	}
}
