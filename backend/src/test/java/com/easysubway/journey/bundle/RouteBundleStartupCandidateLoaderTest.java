package com.easysubway.journey.bundle;

import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

@DisplayName("Route bundle startup candidate loader")
class RouteBundleStartupCandidateLoaderTest {

	private static final byte[] DESCRIPTOR = "{}".getBytes(StandardCharsets.UTF_8);
	private static final String ACTIVATION_ID = "sha256:" + "e".repeat(64);
	private static final Instant NOW = Instant.parse("2026-08-13T00:00:00Z");
	private static final String PUBLIC_KEY_PEM = """
		-----BEGIN PUBLIC KEY-----
		MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAtfRwZiXfeTubXwMUsnZ5
		e1exey2YoolJVU5LsmAaOuF/3umllVeK37fLxxRZdqLd6mwvbDKPZJv1mDklRtjK
		tMJAwfZ69oH3dTD/CSYtBN2mO/KPet6Ui4gLZua4MZy5HqMdNCVDj6Z4QwQptdR6
		AXqhwjj/fBFQCc/ONmWGCoZ76FGlxCbpbobhaJ/gWzjwAE8M20jalUewh9Yh/xHd
		hmc5+ufKoZ/OFwOGlyLP1N06k4yxQa49jJTM30w7N8KyyyBRXS1Sz2Ubmwf8EFZA
		FdCGzzwpSjEVrLth3kGrx8XgpddzBqIRmSH3s+WqpN+mXPbp2EYhaVlc0oHwSb5X
		sQIDAQAB
		-----END PUBLIC KEY-----""";
	private static final String NEXT_PUBLIC_KEY_PEM = """
		-----BEGIN PUBLIC KEY-----
		MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA0zmSgGBKMdUDlRBxxj+K
		jX+cDPXbvKEq7ax/WwTHthf4Bf+eF3MC8/wBSFF5bDRYVYx6QnH0pi+zgZGB9qLG
		YJ1yv9v8q65wXL5MAzHJ47BqdeE/Sl10HNLLVleSKhMpTs4FD9beTF60zwa370sM
		lGGuxyCALaGzFudlATQgqkKh9lubB6+Sae94rGwW+mRYILuRMZ5QGpsrGLdx94ED
		tEjDSshXKy7sBbXfwjxQaJunf9+IujRWfMf/KMib4AQ3bQN1XGPaNuG7quc+ikcL
		kRDg51f/sDHgKYxJeKsKkM6Ip4jwE9AMLeaNrJ50dvjUpPyahBEPJPeIyC/nYSOs
		NQIDAQAB
		-----END PUBLIC KEY-----""";

	@Test
	@DisplayName("exact v2 chain을 generation 1 candidate stage까지 한 번 실행한다")
	void fetchesAdmitsAssemblesAndStagesOneColdCandidate() {
		var properties = properties();
		var fetcher = mock(RouteBundlePublicationObjectFetcher.class);
		var fetched = mock(RouteBundlePublicationObjectFetcher.FetchedPublicationObjects.class);
		var admissionFunction = mock(RouteBundleStartupCandidateLoader.PublicationAdmission.class);
		var admission = mock(RouteBundleObjectAdmission.VerifiedPublicationObjectAdmission.class);
		var assembler = mock(RouteBundleCandidateAssembler.class);
		var candidate = mock(VerifiedRouteBundleCandidate.class);
		var registry = mock(RouteBundleActivationRegistry.class);
		var snapshot = mock(RouteBundleActivationRegistry.CandidateSnapshot.class);
		when(fetcher.fetch(DESCRIPTOR, ACTIVATION_ID)).thenReturn(fetched);
		when(admissionFunction.admit(any(), anyString(), any(), any())).thenReturn(admission);
		when(assembler.assemble(admission, 1, NOW)).thenReturn(candidate);
		when(registry.stage(candidate, 0)).thenReturn(snapshot);
		var loader = new RouteBundleStartupCandidateLoader(
			properties, fetcher, admissionFunction, assembler, registry, Clock.fixed(NOW, ZoneOffset.UTC));

		assertSame(snapshot, loader.loadAndStage());

		var descriptor = ArgumentCaptor.forClass(byte[].class);
		@SuppressWarnings("unchecked")
		ArgumentCaptor<List<RouteBundleCurrentKeyVerifier.CurrentKey>> trustedKeys =
			ArgumentCaptor.forClass((Class) List.class);
		verify(admissionFunction).admit(
			descriptor.capture(),
			org.mockito.ArgumentMatchers.eq(ACTIVATION_ID),
			org.mockito.ArgumentMatchers.same(fetched),
			trustedKeys.capture());
		org.junit.jupiter.api.Assertions.assertArrayEquals(DESCRIPTOR, descriptor.getValue());
		org.junit.jupiter.api.Assertions.assertEquals(
			List.of(new RouteBundleCurrentKeyVerifier.CurrentKey("launch-2026", PUBLIC_KEY_PEM)),
			trustedKeys.getValue());
		verify(registry, never()).activate(anyString(), anyLong());

		var order = inOrder(fetcher, admissionFunction, assembler, registry);
		order.verify(fetcher).fetch(DESCRIPTOR, ACTIVATION_ID);
		order.verify(admissionFunction).admit(any(), anyString(), any(), any());
		order.verify(assembler).assemble(admission, 1, NOW);
		order.verify(registry).stage(candidate, 0);
	}

	@Test
	@DisplayName("차기 서명 키가 설정되면 primary·next trustedKeys 리스트를 admission으로 전달한다")
	void passesPrimaryAndNextTrustedKeysToPublicationAdmission() {
		var properties = new RouteBundleStartupProperties(
			Base64.getEncoder().encodeToString(DESCRIPTOR),
			ACTIVATION_ID,
			"https://objects.example.com",
			"launch-2026",
			PUBLIC_KEY_PEM,
			"launch-2027",
			NEXT_PUBLIC_KEY_PEM);
		var fetcher = mock(RouteBundlePublicationObjectFetcher.class);
		var fetched = mock(RouteBundlePublicationObjectFetcher.FetchedPublicationObjects.class);
		var admissionFunction = mock(RouteBundleStartupCandidateLoader.PublicationAdmission.class);
		var admission = mock(RouteBundleObjectAdmission.VerifiedPublicationObjectAdmission.class);
		var assembler = mock(RouteBundleCandidateAssembler.class);
		var candidate = mock(VerifiedRouteBundleCandidate.class);
		var registry = mock(RouteBundleActivationRegistry.class);
		var snapshot = mock(RouteBundleActivationRegistry.CandidateSnapshot.class);
		when(fetcher.fetch(DESCRIPTOR, ACTIVATION_ID)).thenReturn(fetched);
		when(admissionFunction.admit(any(), anyString(), any(), any())).thenReturn(admission);
		when(assembler.assemble(admission, 1, NOW)).thenReturn(candidate);
		when(registry.stage(candidate, 0)).thenReturn(snapshot);
		var loader = new RouteBundleStartupCandidateLoader(
			properties, fetcher, admissionFunction, assembler, registry, Clock.fixed(NOW, ZoneOffset.UTC));

		assertSame(snapshot, loader.loadAndStage());

		@SuppressWarnings("unchecked")
		ArgumentCaptor<List<RouteBundleCurrentKeyVerifier.CurrentKey>> trustedKeys =
			ArgumentCaptor.forClass((Class) List.class);
		verify(admissionFunction).admit(
			any(),
			org.mockito.ArgumentMatchers.eq(ACTIVATION_ID),
			org.mockito.ArgumentMatchers.same(fetched),
			trustedKeys.capture());
		org.junit.jupiter.api.Assertions.assertEquals(
			List.of(
				new RouteBundleCurrentKeyVerifier.CurrentKey("launch-2026", PUBLIC_KEY_PEM),
				new RouteBundleCurrentKeyVerifier.CurrentKey("launch-2027", NEXT_PUBLIC_KEY_PEM)),
			trustedKeys.getValue());
	}

	@Test
	@DisplayName("actual cold registry에는 generation 1 candidate만 남고 active는 unavailable이다")
	void stagesOnlyOneCandidateInActualColdRegistry() {
		var fetched = mock(RouteBundlePublicationObjectFetcher.FetchedPublicationObjects.class);
		var verified = mock(RouteBundleObjectAdmission.VerifiedPublicationObjectAdmission.class);
		var identity = mock(RouteBundleIdentity.class);
		when(identity.activeFromInstant()).thenReturn(NOW.minusSeconds(60));
		when(identity.freshUntilInstant()).thenReturn(NOW.plusSeconds(600));
		var evidence = mock(RouteBundleAdmissionEvidence.class);
		var runtime = mock(RouteBundleRuntimeView.class);
		var candidate = new VerifiedRouteBundleCandidate(
			identity, evidence, RouteBundleServingEvidence.unobservable(), runtime, NOW);
		var assembler = mock(RouteBundleCandidateAssembler.class);
		when(assembler.assemble(verified, 1, NOW)).thenReturn(candidate);
		var registry = new RouteBundleActivationRegistry(Clock.fixed(NOW, ZoneOffset.UTC));

		var snapshot = loader(
			successfulFetcher(fetched), successfulAdmission(verified), assembler, registry).loadAndStage();

		assertSame(identity, snapshot.identity());
		org.junit.jupiter.api.Assertions.assertEquals(1, snapshot.generation());
		org.junit.jupiter.api.Assertions.assertEquals(1, registry.candidateSnapshot().generation());
		var unavailable = assertThrows(RouteBundleActivationException.class, registry::activeSnapshot);
		org.junit.jupiter.api.Assertions.assertEquals(
			RouteBundleActivationException.Reason.BUNDLE_UNAVAILABLE, unavailable.reason());
	}

	@Test
	@DisplayName("fetch 실패는 admission·assemble·stage 없이 전파된다")
	void fetchFailureStopsBeforeAdmission() {
		var fetcher = mock(RouteBundlePublicationObjectFetcher.class);
		var admission = mock(RouteBundleStartupCandidateLoader.PublicationAdmission.class);
		var assembler = mock(RouteBundleCandidateAssembler.class);
		var registry = mock(RouteBundleActivationRegistry.class);
		var failure = new IllegalStateException("fetch failed");
		when(fetcher.fetch(DESCRIPTOR, ACTIVATION_ID)).thenThrow(failure);

		var loader = loader(fetcher, admission, assembler, registry);

		assertSame(failure, assertThrows(IllegalStateException.class, loader::loadAndStage));
		verifyNoInteractions(admission, assembler, registry);
	}

	@Test
	@DisplayName("admission·assemble·stage 실패는 later call과 activation 없이 전파된다")
	void downstreamFailuresStopWithoutActivation() {
		var fetched = mock(RouteBundlePublicationObjectFetcher.FetchedPublicationObjects.class);
		var verified = mock(RouteBundleObjectAdmission.VerifiedPublicationObjectAdmission.class);
		var candidate = mock(VerifiedRouteBundleCandidate.class);

		var admissionFailure = new IllegalStateException("admission failed");
		var admissionFetcher = successfulFetcher(fetched);
		var failingAdmission = mock(RouteBundleStartupCandidateLoader.PublicationAdmission.class);
		var admissionAssembler = mock(RouteBundleCandidateAssembler.class);
		var admissionRegistry = mock(RouteBundleActivationRegistry.class);
		when(failingAdmission.admit(any(), anyString(), any(), any())).thenThrow(admissionFailure);
		assertSame(admissionFailure, assertThrows(IllegalStateException.class,
			loader(admissionFetcher, failingAdmission, admissionAssembler, admissionRegistry)::loadAndStage));
		verifyNoInteractions(admissionAssembler, admissionRegistry);

		var assembleFailure = new IllegalStateException("assemble failed");
		var assembleFetcher = successfulFetcher(fetched);
		var successfulAdmission = successfulAdmission(verified);
		var failingAssembler = mock(RouteBundleCandidateAssembler.class);
		var assembleRegistry = mock(RouteBundleActivationRegistry.class);
		when(failingAssembler.assemble(verified, 1, NOW)).thenThrow(assembleFailure);
		assertSame(assembleFailure, assertThrows(IllegalStateException.class,
			loader(assembleFetcher, successfulAdmission, failingAssembler, assembleRegistry)::loadAndStage));
		verifyNoInteractions(assembleRegistry);

		var stageFailure = new IllegalStateException("stage failed");
		var stageFetcher = successfulFetcher(fetched);
		var stageAdmission = successfulAdmission(verified);
		var successfulAssembler = mock(RouteBundleCandidateAssembler.class);
		var failingRegistry = mock(RouteBundleActivationRegistry.class);
		when(successfulAssembler.assemble(verified, 1, NOW)).thenReturn(candidate);
		when(failingRegistry.stage(candidate, 0)).thenThrow(stageFailure);
		assertSame(stageFailure, assertThrows(IllegalStateException.class,
			loader(stageFetcher, stageAdmission, successfulAssembler, failingRegistry)::loadAndStage));
		verify(failingRegistry, never()).activate(anyString(), anyLong());
	}

	@Test
	@DisplayName("autoActivateOnStartup이 true면 기동 시 generation 1을 stage 직후 자동 활성화한다")
	void autoActivateOnStartupStagesAndActivatesGenerationOne() {
		var fetched = mock(RouteBundlePublicationObjectFetcher.FetchedPublicationObjects.class);
		var verified = mock(RouteBundleObjectAdmission.VerifiedPublicationObjectAdmission.class);
		var identity = mock(RouteBundleIdentity.class);
		when(identity.bundleId()).thenReturn("bundle-20261213");
		when(identity.releaseSequence()).thenReturn(198L);
		when(identity.freshUntil()).thenReturn("2026-08-13T00:10:00Z");
		when(identity.activeFromInstant()).thenReturn(NOW.minusSeconds(60));
		when(identity.freshUntilInstant()).thenReturn(NOW.plusSeconds(600));
		var evidence = mock(RouteBundleAdmissionEvidence.class);
		when(evidence.manifestSha256()).thenReturn("a".repeat(64));
		var runtime = mock(RouteBundleRuntimeView.class);
		var candidate = new VerifiedRouteBundleCandidate(
			identity, evidence, RouteBundleServingEvidence.unobservable(), runtime, NOW);
		var assembler = mock(RouteBundleCandidateAssembler.class);
		when(assembler.assemble(verified, 1, NOW)).thenReturn(candidate);
		var registry = new RouteBundleActivationRegistry(Clock.fixed(NOW, ZoneOffset.UTC));
		var props = new RouteBundleStartupProperties(
			Base64.getEncoder().encodeToString(DESCRIPTOR),
			ACTIVATION_ID,
			"https://objects.example.com",
			"launch-2026",
			PUBLIC_KEY_PEM,
			null,
			null,
			true,
			true);

		var loader = new RouteBundleStartupCandidateLoader(
			props, successfulFetcher(fetched), successfulAdmission(verified), assembler, registry,
			Clock.fixed(NOW, ZoneOffset.UTC));

		loader.bootstrapOnStartup();

		var active = registry.activeSnapshot();
		assertSame(identity, active.identity());
		org.junit.jupiter.api.Assertions.assertEquals(1, active.generation());
		// 이미 완료된 뒤 재호출·주기 재시도는 추가 fetch 없이 멱등 반환한다.
		loader.bootstrapOnStartup();
		loader.retryBootstrapIfPending();
	}

	@Test
	@DisplayName("allowDegradedStartup이 true면 만료 번들·OCI 일시 장애에서도 기동을 중단하지 않고 복구 시 자동 활성화한다")
	void allowDegradedStartupSurvivesStaleAndTransientFetchFailureThenRecovers() {
		var fetcher = mock(RouteBundlePublicationObjectFetcher.class);
		var fetched = mock(RouteBundlePublicationObjectFetcher.FetchedPublicationObjects.class);
		var verified = mock(RouteBundleObjectAdmission.VerifiedPublicationObjectAdmission.class);
		var identity = mock(RouteBundleIdentity.class);
		when(identity.bundleId()).thenReturn("bundle-20261213");
		when(identity.releaseSequence()).thenReturn(198L);
		when(identity.freshUntil()).thenReturn("2026-08-13T00:10:00Z");
		when(identity.activeFromInstant()).thenReturn(NOW.minusSeconds(60));
		when(identity.freshUntilInstant()).thenReturn(NOW.plusSeconds(600));
		var evidence = mock(RouteBundleAdmissionEvidence.class);
		when(evidence.manifestSha256()).thenReturn("b".repeat(64));
		var runtime = mock(RouteBundleRuntimeView.class);
		var candidate = new VerifiedRouteBundleCandidate(
			identity, evidence, RouteBundleServingEvidence.unobservable(), runtime, NOW);
		var assembler = mock(RouteBundleCandidateAssembler.class);
		when(assembler.assemble(verified, 1, NOW)).thenReturn(candidate);
		var registry = new RouteBundleActivationRegistry(Clock.fixed(NOW, ZoneOffset.UTC));
		var props = new RouteBundleStartupProperties(
			Base64.getEncoder().encodeToString(DESCRIPTOR),
			ACTIVATION_ID,
			"https://objects.example.com",
			"launch-2026",
			PUBLIC_KEY_PEM,
			null,
			null,
			true,
			true);

		var transientOutage = assertThrows(
			RouteBundlePublicationObjectFetcher.AcquisitionException.class,
			() -> new RouteBundlePublicationObjectFetcher("http://objects.example.com"));
		when(fetcher.fetch(DESCRIPTOR, ACTIVATION_ID))
			.thenThrow(transientOutage)
			.thenThrow(transientOutage)
			.thenReturn(fetched);

		var loader = new RouteBundleStartupCandidateLoader(
			props, fetcher, successfulAdmission(verified), assembler, registry, Clock.fixed(NOW, ZoneOffset.UTC));

		// 1차 기동 실패: 예외를 던지지 않고 active는 비어 Fail-Closed 503 상태를 유지한다.
		loader.bootstrapOnStartup();
		var unavailable = assertThrows(RouteBundleActivationException.class, registry::activeSnapshot);
		org.junit.jupiter.api.Assertions.assertEquals(
			RouteBundleActivationException.Reason.BUNDLE_UNAVAILABLE, unavailable.reason());

		// 2차 재시도도 실패: 동일 사유로 계속 degraded 유지.
		loader.retryBootstrapIfPending();
		assertThrows(RouteBundleActivationException.class, registry::activeSnapshot);

		// 3차 재시도 성공: OCI 복구 후 자동으로 stage + activate 완료.
		loader.retryBootstrapIfPending();
		assertSame(identity, registry.activeSnapshot().identity());
	}

	@Test
	@DisplayName("allowDegradedStartup이 true여도 만료 번들(BUNDLE_STALE)은 예외를 삼키되 Fail-Closed 비활성 상태를 유지한다")
	void allowDegradedStartupKeepsStaleBundleInactiveFailClosed() {
		var fetched = mock(RouteBundlePublicationObjectFetcher.FetchedPublicationObjects.class);
		var verified = mock(RouteBundleObjectAdmission.VerifiedPublicationObjectAdmission.class);
		var identity = mock(RouteBundleIdentity.class);
		when(identity.activeFromInstant()).thenReturn(NOW.minusSeconds(600));
		when(identity.freshUntilInstant()).thenReturn(NOW.minusSeconds(1));
		var evidence = mock(RouteBundleAdmissionEvidence.class);
		var runtime = mock(RouteBundleRuntimeView.class);
		var staleCandidate = new VerifiedRouteBundleCandidate(
			identity, evidence, RouteBundleServingEvidence.unobservable(), runtime, NOW);
		var assembler = mock(RouteBundleCandidateAssembler.class);
		when(assembler.assemble(verified, 1, NOW)).thenReturn(staleCandidate);
		var registry = new RouteBundleActivationRegistry(Clock.fixed(NOW, ZoneOffset.UTC));
		var props = new RouteBundleStartupProperties(
			Base64.getEncoder().encodeToString(DESCRIPTOR),
			ACTIVATION_ID,
			"https://objects.example.com",
			"launch-2026",
			PUBLIC_KEY_PEM,
			null,
			null,
			true,
			true);

		var loader = new RouteBundleStartupCandidateLoader(
			props, successfulFetcher(fetched), successfulAdmission(verified), assembler, registry,
			Clock.fixed(NOW, ZoneOffset.UTC));

		loader.bootstrapOnStartup();

		var unavailable = assertThrows(RouteBundleActivationException.class, registry::activeSnapshot);
		org.junit.jupiter.api.Assertions.assertEquals(
			RouteBundleActivationException.Reason.BUNDLE_UNAVAILABLE, unavailable.reason());
	}

	@Test
	@DisplayName("allowDegradedStartup이 false면 bootstrapOnStartup도 실패를 그대로 전파한다")
	void bootstrapOnStartupPropagatesFailureWhenDegradedDisabled() {
		var fetcher = mock(RouteBundlePublicationObjectFetcher.class);
		var admission = mock(RouteBundleStartupCandidateLoader.PublicationAdmission.class);
		var assembler = mock(RouteBundleCandidateAssembler.class);
		var registry = mock(RouteBundleActivationRegistry.class);
		var failure = assertThrows(
			RouteBundlePublicationObjectFetcher.AcquisitionException.class,
			() -> new RouteBundlePublicationObjectFetcher("http://objects.example.com"));
		when(fetcher.fetch(DESCRIPTOR, ACTIVATION_ID)).thenThrow(failure);

		var loader = loader(fetcher, admission, assembler, registry);

		assertSame(failure, assertThrows(
			RouteBundlePublicationObjectFetcher.AcquisitionException.class, loader::bootstrapOnStartup));
		loader.retryBootstrapIfPending();
		verifyNoInteractions(admission, assembler);
		verify(registry, never()).stage(any(), anyLong());
		verify(registry, never()).activate(anyString(), anyLong());
	}

	@Test
	@DisplayName("allowDegradedStartup 단독 활성화 시 stage만 수행하고 이미 활성화된 상태는 재시도 없이 종료한다")
	void degradedOnlyStagesAndSkipsRetryWhenAlreadyActiveOrStaged() {
		var fetched = mock(RouteBundlePublicationObjectFetcher.FetchedPublicationObjects.class);
		var verified = mock(RouteBundleObjectAdmission.VerifiedPublicationObjectAdmission.class);
		var identity = mock(RouteBundleIdentity.class);
		when(identity.activeFromInstant()).thenReturn(NOW.minusSeconds(60));
		when(identity.freshUntilInstant()).thenReturn(NOW.plusSeconds(600));
		var evidence = mock(RouteBundleAdmissionEvidence.class);
		when(evidence.manifestSha256()).thenReturn("c".repeat(64));
		var runtime = mock(RouteBundleRuntimeView.class);
		var candidate = new VerifiedRouteBundleCandidate(
			identity, evidence, RouteBundleServingEvidence.unobservable(), runtime, NOW);
		var assembler = mock(RouteBundleCandidateAssembler.class);
		when(assembler.assemble(verified, 1, NOW)).thenReturn(candidate);
		var props = new RouteBundleStartupProperties(
			Base64.getEncoder().encodeToString(DESCRIPTOR),
			ACTIVATION_ID,
			"https://objects.example.com",
			"launch-2026",
			PUBLIC_KEY_PEM,
			null,
			null,
			false,
			true);

		var registry = new RouteBundleActivationRegistry(Clock.fixed(NOW, ZoneOffset.UTC));
		var loader = new RouteBundleStartupCandidateLoader(
			props, successfulFetcher(fetched), successfulAdmission(verified), assembler, registry,
			Clock.fixed(NOW, ZoneOffset.UTC));
		loader.bootstrapOnStartup();
		org.junit.jupiter.api.Assertions.assertEquals(1, registry.candidateSnapshot().generation());

		// 이미 candidate가 stage된 레지스트리에서 다시 bootstrap하면 CANDIDATE_ALREADY_STAGED를 완료로 처리한다.
		var secondLoader = new RouteBundleStartupCandidateLoader(
			props, successfulFetcher(fetched), successfulAdmission(verified), assembler, registry,
			Clock.fixed(NOW, ZoneOffset.UTC));
		secondLoader.bootstrapOnStartup();

		// 이미 active가 있는 레지스트리에서는 fetcher 호출 없이 즉시 완료 처리한다.
		registry.activate("c".repeat(64), 0);
		var unusedFetcher = mock(RouteBundlePublicationObjectFetcher.class);
		var thirdLoader = new RouteBundleStartupCandidateLoader(
			props, unusedFetcher,
			mock(RouteBundleStartupCandidateLoader.PublicationAdmission.class),
			mock(RouteBundleCandidateAssembler.class), registry, Clock.fixed(NOW, ZoneOffset.UTC));
		thirdLoader.retryBootstrapIfPending();
		verifyNoInteractions(unusedFetcher);

		// autoActivateOnStartup=false, allowDegradedStartup=true에서 BUNDLE_STALE이면 비활성 degraded를 유지한다.
		var staleIdentity = mock(RouteBundleIdentity.class);
		when(staleIdentity.activeFromInstant()).thenReturn(NOW.minusSeconds(600));
		when(staleIdentity.freshUntilInstant()).thenReturn(NOW.minusSeconds(1));
		var staleCandidate = new VerifiedRouteBundleCandidate(
			staleIdentity, evidence, RouteBundleServingEvidence.unobservable(), runtime, NOW);
		var staleAssembler = mock(RouteBundleCandidateAssembler.class);
		when(staleAssembler.assemble(verified, 1, NOW)).thenReturn(staleCandidate);
		var staleRegistry = new RouteBundleActivationRegistry(Clock.fixed(NOW, ZoneOffset.UTC));
		var staleStageOnlyLoader = new RouteBundleStartupCandidateLoader(
			props, successfulFetcher(fetched), successfulAdmission(verified), staleAssembler, staleRegistry,
			Clock.fixed(NOW, ZoneOffset.UTC));
		staleStageOnlyLoader.bootstrapOnStartup();
		assertThrows(RouteBundleActivationException.class, staleRegistry::candidateSnapshot);

		// autoActivateOnStartup=false, allowDegradedStartup=true에서 AcquisitionException도 degraded로 삼킨다.
		var failingFetcher = mock(RouteBundlePublicationObjectFetcher.class);
		var acquisitionFailure = assertThrows(
			RouteBundlePublicationObjectFetcher.AcquisitionException.class,
			() -> new RouteBundlePublicationObjectFetcher("http://objects.example.com"));
		when(failingFetcher.fetch(DESCRIPTOR, ACTIVATION_ID)).thenThrow(acquisitionFailure);
		var fetchFailLoader = new RouteBundleStartupCandidateLoader(
			props, failingFetcher, successfulAdmission(verified), assembler,
			new RouteBundleActivationRegistry(Clock.fixed(NOW, ZoneOffset.UTC)), Clock.fixed(NOW, ZoneOffset.UTC));
		fetchFailLoader.bootstrapOnStartup();
	}

	@Test
	@DisplayName("autoActivateOnStartup=true일 때 이미 stage된 동일 후보가 있으면 건너뛰지 않고 즉시 활성화한다")
	void autoActivateOnStartupActivatesAlreadyStagedMatchingCandidate() {
		var fetched = mock(RouteBundlePublicationObjectFetcher.FetchedPublicationObjects.class);
		var verified = mock(RouteBundleObjectAdmission.VerifiedPublicationObjectAdmission.class);
		var identity = mock(RouteBundleIdentity.class);
		when(identity.bundleId()).thenReturn("bundle-20261213");
		when(identity.releaseSequence()).thenReturn(198L);
		when(identity.freshUntil()).thenReturn("2026-08-13T00:10:00Z");
		when(identity.activeFromInstant()).thenReturn(NOW.minusSeconds(60));
		when(identity.freshUntilInstant()).thenReturn(NOW.plusSeconds(600));
		var evidence = mock(RouteBundleAdmissionEvidence.class);
		when(evidence.manifestSha256()).thenReturn("d".repeat(64));
		var runtime = mock(RouteBundleRuntimeView.class);
		var candidate = new VerifiedRouteBundleCandidate(
			identity, evidence, RouteBundleServingEvidence.unobservable(), runtime, NOW);
		var assembler = mock(RouteBundleCandidateAssembler.class);
		when(assembler.assemble(verified, 1, NOW)).thenReturn(candidate);

		var registry = new RouteBundleActivationRegistry(Clock.fixed(NOW, ZoneOffset.UTC));
		registry.stage(candidate, 0);

		var props = new RouteBundleStartupProperties(
			Base64.getEncoder().encodeToString(DESCRIPTOR),
			ACTIVATION_ID,
			"https://objects.example.com",
			"launch-2026",
			PUBLIC_KEY_PEM,
			null,
			null,
			true,
			true);
		var loader = new RouteBundleStartupCandidateLoader(
			props, successfulFetcher(fetched), successfulAdmission(verified), assembler, registry,
			Clock.fixed(NOW, ZoneOffset.UTC));

		loader.bootstrapOnStartup();

		assertSame(identity, registry.activeSnapshot().identity());
		org.junit.jupiter.api.Assertions.assertEquals(1, registry.activeSnapshot().generation());
	}

	@Test
	@DisplayName("실제 assembler의 만료·미래 창 밖 예외는 degraded에서 각각 영구 중단·재시도로 처리하고, 비창구 IllegalArgumentException은 전파한다")
	void allowDegradedStartupHandlesAssemblerWindowAndPropagatesNonWindowIllegalArgumentException() {
		var fetched = mock(RouteBundlePublicationObjectFetcher.FetchedPublicationObjects.class);
		var degradedProps = new RouteBundleStartupProperties(
			Base64.getEncoder().encodeToString(DESCRIPTOR),
			ACTIVATION_ID,
			"https://objects.example.com",
			"launch-2026",
			PUBLIC_KEY_PEM,
			null,
			null,
			true,
			true);
		var realAssembler = new RouteBundleCandidateAssembler(input -> mock(RouteBundleRuntimeView.class));

		// 1) 이미 만료된 시작 번들(now >= freshUntil): allowDegradedStartup=true면 1회만 조회 후 영구 degraded(재시도 fetch 없음)
		var expiredAdmission = admittedWithWindow(NOW.minusSeconds(3600), NOW.minusSeconds(1));
		var expiredFetcher = successfulFetcher(fetched);
		var expiredRegistry = new RouteBundleActivationRegistry(Clock.fixed(NOW, ZoneOffset.UTC));
		var degradedExpiredLoader = new RouteBundleStartupCandidateLoader(
			degradedProps, expiredFetcher, successfulAdmission(expiredAdmission), realAssembler, expiredRegistry,
			Clock.fixed(NOW, ZoneOffset.UTC));

		degradedExpiredLoader.bootstrapOnStartup();
		degradedExpiredLoader.retryBootstrapIfPending();
		verify(expiredFetcher, times(1)).fetch(DESCRIPTOR, ACTIVATION_ID);
		var unavailable = assertThrows(RouteBundleActivationException.class, expiredRegistry::activeSnapshot);
		org.junit.jupiter.api.Assertions.assertEquals(
			RouteBundleActivationException.Reason.BUNDLE_UNAVAILABLE, unavailable.reason());

		// allowDegradedStartup=false: 동일 만료 번들은 BUNDLE_STALE로 Fail-Closed 전파한다.
		var strictLoader = loader(
			successfulFetcher(fetched), successfulAdmission(expiredAdmission), realAssembler,
			new RouteBundleActivationRegistry(Clock.fixed(NOW, ZoneOffset.UTC)));
		var staleThrown = assertThrows(RouteBundleActivationException.class, strictLoader::bootstrapOnStartup);
		org.junit.jupiter.api.Assertions.assertEquals(
			RouteBundleActivationException.Reason.BUNDLE_STALE, staleThrown.reason());

		// 2) 미래 시작 번들(now < activeFrom): allowDegradedStartup=true면 degraded 기동 후 주기 재시도를 계속한다.
		var futureAdmission = admittedWithWindow(NOW.plusSeconds(600), NOW.plusSeconds(3600));
		var futureFetcher = successfulFetcher(fetched);
		var futureRegistry = new RouteBundleActivationRegistry(Clock.fixed(NOW, ZoneOffset.UTC));
		var degradedFutureLoader = new RouteBundleStartupCandidateLoader(
			degradedProps, futureFetcher, successfulAdmission(futureAdmission), realAssembler, futureRegistry,
			Clock.fixed(NOW, ZoneOffset.UTC));

		degradedFutureLoader.bootstrapOnStartup();
		degradedFutureLoader.retryBootstrapIfPending();
		verify(futureFetcher, times(2)).fetch(DESCRIPTOR, ACTIVATION_ID);
		assertThrows(RouteBundleActivationException.class, futureRegistry::activeSnapshot);

		// 3) 창 밖 오류가 아닌 IllegalArgumentException(무결성 불일치 등)은 allowDegradedStartup=true여도 삼키지 않고 전파한다.
		var mismatchAssembler = mock(RouteBundleCandidateAssembler.class);
		when(mismatchAssembler.assemble(expiredAdmission, 1, NOW))
			.thenThrow(new IllegalArgumentException("route-bundle candidate identity mismatch"));
		var integrityLoader = new RouteBundleStartupCandidateLoader(
			degradedProps, successfulFetcher(fetched), successfulAdmission(expiredAdmission), mismatchAssembler,
			new RouteBundleActivationRegistry(Clock.fixed(NOW, ZoneOffset.UTC)), Clock.fixed(NOW, ZoneOffset.UTC));
		var integrityThrown = assertThrows(IllegalArgumentException.class, integrityLoader::bootstrapOnStartup);
		org.junit.jupiter.api.Assertions.assertEquals(
			"route-bundle candidate identity mismatch", integrityThrown.getMessage());
	}

	private static RouteBundleObjectAdmission.VerifiedPublicationObjectAdmission admittedWithWindow(
		Instant activeFrom,
		Instant freshUntil) {
		var verified = mock(RouteBundleObjectAdmission.VerifiedPublicationObjectAdmission.class);
		var descriptorSignature = mock(RouteBundleCurrentKeyVerifier.VerifiedPublicationDescriptorSignature.class);
		var descriptor = mock(RouteBundlePublicationDescriptor.class);
		var release = mock(RouteBundlePublicationDescriptor.ReleaseEvidence.class);
		var identity = mock(RouteBundleIdentity.class);
		var evidence = mock(RouteBundleAdmissionEvidence.class);
		when(verified.verifiedDescriptorSignature()).thenReturn(descriptorSignature);
		when(descriptorSignature.descriptor()).thenReturn(descriptor);
		when(descriptor.identity()).thenReturn(identity);
		when(descriptor.admissionEvidence()).thenReturn(evidence);
		when(descriptor.descriptorSha256()).thenReturn("a".repeat(64));
		when(descriptor.release()).thenReturn(release);
		when(release.publicationReceiptSha256()).thenReturn("b".repeat(64));
		when(descriptor.objects()).thenReturn(List.of(
			new RouteBundlePublicationDescriptor.PublishedObject("payload/accessibility.sqlite.zst", "k1", 1, "1".repeat(64)),
			new RouteBundlePublicationDescriptor.PublishedObject("payload/fare.sqlite.zst", "k2", 1, "2".repeat(64)),
			new RouteBundlePublicationDescriptor.PublishedObject("payload/timetable.sqlite.zst", "k3", 1, "3".repeat(64)),
			new RouteBundlePublicationDescriptor.PublishedObject("payload/topology.sqlite.zst", "k4", 1, "4".repeat(64))));
		when(identity.activeFromInstant()).thenReturn(activeFrom);
		when(identity.freshUntilInstant()).thenReturn(freshUntil);
		return verified;
	}

	private static RouteBundleStartupCandidateLoader loader(
		RouteBundlePublicationObjectFetcher fetcher,
		RouteBundleStartupCandidateLoader.PublicationAdmission admission,
		RouteBundleCandidateAssembler assembler,
		RouteBundleActivationRegistry registry) {
		return new RouteBundleStartupCandidateLoader(
			properties(), fetcher, admission, assembler, registry, Clock.fixed(NOW, ZoneOffset.UTC));
	}

	private static RouteBundlePublicationObjectFetcher successfulFetcher(
		RouteBundlePublicationObjectFetcher.FetchedPublicationObjects fetched) {
		var fetcher = mock(RouteBundlePublicationObjectFetcher.class);
		when(fetcher.fetch(DESCRIPTOR, ACTIVATION_ID)).thenReturn(fetched);
		return fetcher;
	}

	private static RouteBundleStartupCandidateLoader.PublicationAdmission successfulAdmission(
		RouteBundleObjectAdmission.VerifiedPublicationObjectAdmission verified) {
		var admission = mock(RouteBundleStartupCandidateLoader.PublicationAdmission.class);
		when(admission.admit(any(), anyString(), any(), any())).thenReturn(verified);
		return admission;
	}

	private static RouteBundleStartupProperties properties() {
		return new RouteBundleStartupProperties(
			Base64.getEncoder().encodeToString(DESCRIPTOR),
			ACTIVATION_ID,
			"https://objects.example.com",
			"launch-2026",
			PUBLIC_KEY_PEM);
	}
}
