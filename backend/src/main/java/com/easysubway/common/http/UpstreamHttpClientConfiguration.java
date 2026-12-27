package com.easysubway.common.http;

import java.net.http.HttpClient;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.web.client.RestClientCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.client.JdkClientHttpRequestFactory;

/**
 * Exposes the shared JDK {@link HttpClient} and customizes Spring Boot's auto-configured
 * {@code RestClient.Builder} with {@link JdkClientHttpRequestFactory} so upstream HTTP adapters
 * reuse connection pools and inherit Spring Boot observation instrumentation.
 */
@Configuration(proxyBeanMethods = false)
public class UpstreamHttpClientConfiguration {

	// Disable inferred AutoCloseable.close() because SharedHttpClients.defaultClient() is process-wide
	// and may be shared across Spring context lifecycles (e.g., multiple test ApplicationContexts).
	@Bean(destroyMethod = "")
	@ConditionalOnMissingBean(HttpClient.class)
	public HttpClient sharedUpstreamHttpClient() {
		return SharedHttpClients.defaultClient();
	}

	@Bean
	public RestClientCustomizer upstreamRestClientCustomizer(HttpClient sharedUpstreamHttpClient) {
		return builder -> {
			JdkClientHttpRequestFactory requestFactory = new JdkClientHttpRequestFactory(sharedUpstreamHttpClient);
			requestFactory.setReadTimeout(SharedHttpClients.DEFAULT_CONNECT_TIMEOUT);
			builder.requestFactory(requestFactory);
		};
	}
}
