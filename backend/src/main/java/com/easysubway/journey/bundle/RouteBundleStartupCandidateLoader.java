package com.easysubway.journey.bundle;

import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.locks.ReentrantLock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** Loads one exact publication into the cold process-local candidate slot during startup. */
public final class RouteBundleStartupCandidateLoader {

	private static final Logger log = LoggerFactory.getLogger(RouteBundleStartupCandidateLoader.class);
	private static final long COLD_CANDIDATE_GENERATION = 1;
	private static final long EMPTY_REGISTRY_GENERATION = 0;

	private final RouteBundleStartupProperties properties;
	private final RouteBundlePublicationObjectFetcher fetcher;
	private final PublicationAdmission admission;
	private final RouteBundleCandidateAssembler assembler;
	private final RouteBundleActivationRegistry registry;
	private final Clock clock;
	private final ReentrantLock bootstrapLock = new ReentrantLock();
	private final AtomicBoolean bootstrapCompleted = new AtomicBoolean(false);
	private final AtomicReference<String> lastDegradedReason = new AtomicReference<>();

	RouteBundleStartupCandidateLoader(
		RouteBundleStartupProperties properties,
		RouteBundlePublicationObjectFetcher fetcher,
		PublicationAdmission admission,
		RouteBundleCandidateAssembler assembler,
		RouteBundleActivationRegistry registry,
		Clock clock) {
		this.properties = Objects.requireNonNull(properties, "properties");
		this.fetcher = Objects.requireNonNull(fetcher, "fetcher");
		this.admission = Objects.requireNonNull(admission, "admission");
		this.assembler = Objects.requireNonNull(assembler, "assembler");
		this.registry = Objects.requireNonNull(registry, "registry");
		this.clock = Objects.requireNonNull(clock, "clock");
	}

	public RouteBundleActivationRegistry.CandidateSnapshot loadAndStage() {
		return registry.stage(assembleStartupCandidate(), EMPTY_REGISTRY_GENERATION);
	}

	/** Stages the verified startup candidate and immediately activates generation 1 for self-healing restarts. */
	public ActiveRouteBundleSnapshot loadStageAndActivate() {
		var candidate = assembleStartupCandidate();
		try {
			var staged = registry.stage(candidate, EMPTY_REGISTRY_GENERATION);
			return registry.activate(staged.admissionEvidence().manifestSha256(), EMPTY_REGISTRY_GENERATION);
		} catch (RouteBundleActivationException exception) {
			if (exception.reason() == RouteBundleActivationException.Reason.CANDIDATE_ALREADY_STAGED) {
				return registry.activate(candidate.admissionEvidence().manifestSha256(), EMPTY_REGISTRY_GENERATION);
			}
			throw exception;
		}
	}

	/**
	 * Executes configured startup bootstrap. When {@code allowDegradedStartup} is enabled, transient
	 * publication fetch failures or an already-stale startup bundle leave the registry empty (fail-closed
	 * 503 for Journey V3 and station timetables) instead of crashing the JVM into CrashLoopBackOff so
	 * {@code /admin/**}, {@code /api/v1/reports}, and {@code /api/v1/realtime/**} remain reachable.
	 */
	public void bootstrapOnStartup() {
		bootstrapLock.lock();
		try {
			if (bootstrapCompleted.get()) {
				return;
			}
			if (registry.activeIdentityForFreshnessObservation().isPresent()) {
				bootstrapCompleted.set(true);
				lastDegradedReason.set(null);
				return;
			}
			try {
				if (properties.autoActivateOnStartup()) {
					var active = loadStageAndActivate();
					bootstrapCompleted.set(true);
					if (lastDegradedReason.getAndSet(null) != null) {
						log.info(
							"route bundle startup recovery activated bundle {} (seq {}, freshUntil {}); journey search restored",
							active.identity().bundleId(),
							active.identity().releaseSequence(),
							active.identity().freshUntil());
					} else {
						log.info(
							"route bundle startup auto-activated bundle {} (seq {}, freshUntil {})",
							active.identity().bundleId(),
							active.identity().releaseSequence(),
							active.identity().freshUntil());
					}
				} else {
					loadAndStage();
					bootstrapCompleted.set(true);
					lastDegradedReason.set(null);
				}
			} catch (RouteBundlePublicationObjectFetcher.AcquisitionException
				| RouteBundleInspectionException
				| RouteBundleHandoffException
				| RouteBundleActivationException exception) {
				if (!properties.allowDegradedStartup()) {
					throw exception;
				}
				if (exception instanceof RouteBundleActivationException activation) {
					if (!properties.autoActivateOnStartup()
						&& activation.reason() == RouteBundleActivationException.Reason.CANDIDATE_ALREADY_STAGED) {
						bootstrapCompleted.set(true);
						lastDegradedReason.set(null);
						return;
					}
					if (activation.reason() == RouteBundleActivationException.Reason.BUNDLE_STALE) {
						bootstrapCompleted.set(true);
					}
				}
				String reasonKey = exception.getClass().getSimpleName() + ":" + exception.getMessage();
				if (!reasonKey.equals(lastDegradedReason.getAndSet(reasonKey))) {
					log.error(
						"route bundle startup deferred in degraded mode ({}); journey and station timetable search serve 503 while admin/reports/realtime remain online",
						reasonKey);
				}
			}
		} finally {
			bootstrapLock.unlock();
		}
	}

	/** Periodically retries startup bootstrap after a degraded startup until the bundle is loaded. */
	public void retryBootstrapIfPending() {
		if (!properties.allowDegradedStartup() || bootstrapCompleted.get()) {
			return;
		}
		bootstrapOnStartup();
	}

	private VerifiedRouteBundleCandidate assembleStartupCandidate() {
		byte[] descriptorBytes = properties.descriptorBytes();
		String activationRequestIdentity = properties.activationRequestIdentity();
		var fetched = fetcher.fetch(descriptorBytes.clone(), activationRequestIdentity);
		var admitted = admission.admit(
			descriptorBytes.clone(),
			activationRequestIdentity,
			fetched,
			properties.trustedKeys());
		Instant verifiedAt = clock.instant();
		try {
			return assembler.assemble(admitted, COLD_CANDIDATE_GENERATION, verifiedAt);
		} catch (IllegalArgumentException exception) {
			if (RouteBundleCandidateAssembler.OUTSIDE_BUNDLE_WINDOW_MESSAGE.equals(exception.getMessage())) {
				Instant freshUntil = admitted.verifiedDescriptorSignature()
					.descriptor()
					.identity()
					.freshUntilInstant();
				throw new RouteBundleActivationException(
					!verifiedAt.isBefore(freshUntil)
						? RouteBundleActivationException.Reason.BUNDLE_STALE
						: RouteBundleActivationException.Reason.BUNDLE_FUTURE);
			}
			throw exception;
		}
	}

	@FunctionalInterface
	interface PublicationAdmission {
		RouteBundleObjectAdmission.VerifiedPublicationObjectAdmission admit(
			byte[] descriptorBytes,
			String activationRequestIdentity,
			RouteBundlePublicationObjectFetcher.FetchedPublicationObjects fetched,
			List<RouteBundleCurrentKeyVerifier.CurrentKey> trustedKeys);
	}
}
