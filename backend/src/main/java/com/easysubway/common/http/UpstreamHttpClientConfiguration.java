package com.easysubway.common.http;

import java.net.http.HttpClient;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestClient;

/**
 * Exposes the shared JDK {@link HttpClient} and a matching {@link RestClient.Builder} backed by
 * {@link JdkClientHttpRequestFactory} so upstream HTTP adapters reuse connection pools and inherit
 * Spring Boot observation instrumentation.
 */
@Configuration(proxyBeanMethods = false)
public class UpstreamHttpClientConfiguration {

	@Bean
	@ConditionalOnMissingBean(HttpClient.class)
	public HttpClient sharedUpstreamHttpClient() {
		return SharedHttpClients.defaultClient();
	}

	@Bean
	@ConditionalOnMissingBean(name = "upstreamRestClientBuilder")
	public RestClient.Builder upstreamRestClientBuilder(
		HttpClient sharedUpstreamHttpClient,
		RestClient.Builder springRestClientBuilder
	) {
		JdkClientHttpRequestFactory requestFactory = new JdkClientHttpRequestFactory(sharedUpstreamHttpClient);
		requestFactory.setReadTimeout(SharedHttpClients.DEFAULT_CONNECT_TIMEOUT);
		return springRestClientBuilder.clone().requestFactory(requestFactory);
	}
}
