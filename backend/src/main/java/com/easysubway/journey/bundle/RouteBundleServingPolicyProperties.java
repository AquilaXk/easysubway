package com.easysubway.journey.bundle;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.ConstructorBinding;
import org.springframework.boot.context.properties.bind.DefaultValue;

@ConfigurationProperties(prefix = "easysubway.journey.bundle", ignoreUnknownFields = false)
public record RouteBundleServingPolicyProperties(
	@DefaultValue("48h") Duration softStaleGraceWindow
) {

	@ConstructorBinding
	public RouteBundleServingPolicyProperties {
		if (softStaleGraceWindow == null) {
			softStaleGraceWindow = RouteBundleServingPolicy.DEFAULT_GENERAL_GRACE_WINDOW;
		}
		if (softStaleGraceWindow.isNegative()) {
			throw new IllegalArgumentException("softStaleGraceWindow must not be negative");
		}
	}

	public RouteBundleServingPolicy toPolicy() {
		return RouteBundleServingPolicy.ofGeneralGraceWindow(softStaleGraceWindow);
	}
}
