package com.easysubway.common.http;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

/**
 * Process-wide registry of immutable, thread-safe JDK {@link HttpClient} instances keyed by
 * connect timeout and redirect policy so upstream adapters share connection pools and selector
 * threads instead of constructing isolated ad-hoc clients.
 */
public final class SharedHttpClients {

	public static final Duration DEFAULT_CONNECT_TIMEOUT = Duration.ofSeconds(10);

	private static final ConcurrentMap<ClientProfile, HttpClient> CLIENTS = new ConcurrentHashMap<>();

	private SharedHttpClients() {
	}

	public static HttpClient defaultClient() {
		return forConnectTimeout(DEFAULT_CONNECT_TIMEOUT, HttpClient.Redirect.NEVER);
	}

	public static HttpClient forConnectTimeout(Duration connectTimeout) {
		return forConnectTimeout(connectTimeout, HttpClient.Redirect.NEVER);
	}

	public static HttpClient forConnectTimeout(Duration connectTimeout, HttpClient.Redirect redirectPolicy) {
		Objects.requireNonNull(connectTimeout, "connectTimeout");
		Objects.requireNonNull(redirectPolicy, "redirectPolicy");
		if (connectTimeout.isZero() || connectTimeout.isNegative()) {
			throw new IllegalArgumentException("connectTimeout must be positive");
		}
		return CLIENTS.computeIfAbsent(
			new ClientProfile(connectTimeout, redirectPolicy),
			profile -> HttpClient.newBuilder()
				.connectTimeout(profile.connectTimeout())
				.followRedirects(profile.redirectPolicy())
				.build()
		);
	}

	private record ClientProfile(Duration connectTimeout, HttpClient.Redirect redirectPolicy) {
	}
}
