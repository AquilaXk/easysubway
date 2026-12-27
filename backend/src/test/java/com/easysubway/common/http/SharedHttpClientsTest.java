package com.easysubway.common.http;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.net.http.HttpClient;
import java.time.Duration;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.web.client.RestClient;

@DisplayName("SharedHttpClients and UpstreamHttpClientConfiguration")
class SharedHttpClientsTest {

	@Test
	@DisplayName("same connectTimeout and redirect policy returns the same shared HttpClient instance")
	void reusesSharedClientPerProfile() {
		HttpClient first = SharedHttpClients.forConnectTimeout(Duration.ofSeconds(10));
		HttpClient second = SharedHttpClients.forConnectTimeout(Duration.ofSeconds(10), HttpClient.Redirect.NEVER);
		HttpClient normalRedirect = SharedHttpClients.forConnectTimeout(Duration.ofSeconds(10), HttpClient.Redirect.NORMAL);

		assertThat(first).isSameAs(second);
		assertThat(first).isSameAs(SharedHttpClients.defaultClient());
		assertThat(first.connectTimeout()).contains(Duration.ofSeconds(10));
		assertThat(first.followRedirects()).isEqualTo(HttpClient.Redirect.NEVER);
		assertThat(normalRedirect).isNotSameAs(first);
		assertThat(normalRedirect.followRedirects()).isEqualTo(HttpClient.Redirect.NORMAL);
	}

	@Test
	@DisplayName("rejects non-positive connect timeouts fail-closed")
	void rejectsNonPositiveTimeout() {
		assertThatThrownBy(() -> SharedHttpClients.forConnectTimeout(Duration.ZERO))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> SharedHttpClients.forConnectTimeout(Duration.ofSeconds(-1)))
			.isInstanceOf(IllegalArgumentException.class);
	}

	@Test
	@DisplayName("configuration customizes RestClient.Builder with the shared HttpClient")
	void configurationProvidesRestClientCustomizer() {
		var config = new UpstreamHttpClientConfiguration();
		HttpClient client = config.sharedUpstreamHttpClient();
		RestClient.Builder builder = RestClient.builder();
		config.upstreamRestClientCustomizer(client).customize(builder);

		assertThat(client).isSameAs(SharedHttpClients.defaultClient());
		assertThat(builder.build()).isNotNull();
	}

	@Test
	@DisplayName("closing a Spring context does not terminate the process-wide shared HttpClient")
	void closingSpringContextDoesNotTerminateSharedHttpClient() {
		HttpClient bean;
		try (var context = new AnnotationConfigApplicationContext(UpstreamHttpClientConfiguration.class)) {
			bean = context.getBean(HttpClient.class);
			assertThat(bean).isSameAs(SharedHttpClients.defaultClient());
		}
		assertThat(bean.isTerminated()).isFalse();
	}
}
