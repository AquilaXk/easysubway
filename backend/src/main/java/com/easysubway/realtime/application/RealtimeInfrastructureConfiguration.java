package com.easysubway.realtime.application;

import com.easysubway.common.error.MdcContextPropagator;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;

@Configuration
public class RealtimeInfrastructureConfiguration {

	@Bean("realtimeArchiveExecutor")
	ThreadPoolTaskExecutor realtimeArchiveExecutor() {
		ThreadPoolTaskExecutor executor = new ThreadPoolTaskExecutor();
		executor.setCorePoolSize(1);
		executor.setMaxPoolSize(1);
		executor.setQueueCapacity(1_024);
		executor.setThreadNamePrefix("realtime-archive-");
		executor.setTaskDecorator(MdcContextPropagator.taskDecorator());
		executor.setWaitForTasksToCompleteOnShutdown(true);
		executor.setAwaitTerminationSeconds(5);
		return executor;
	}
}
