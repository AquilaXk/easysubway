package com.easysubway.journey.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.easysubway.journey.application.JourneySessionException.Kind;
import com.easysubway.journey.application.JourneySessionIntegrityPort.ProviderUnavailableException;
import com.easysubway.journey.application.JourneySessionIntegrityPort.Verdict;
import com.easysubway.journey.application.JourneySessionStore.AuthorizationStatus;
import com.easysubway.journey.application.JourneySessionStore.SessionUse;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.UnaryOperator;
import org.apache.logging.log4j.Level;
import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.core.LogEvent;
import org.apache.logging.log4j.core.appender.AbstractAppender;
import org.apache.logging.log4j.core.config.Property;
import org.junit.jupiter.api.Test;

class JourneySessionServiceTest {

	private static final Instant NOW = Instant.parse("2026-08-12T00:00:00Z");
	private static final String NONCE = "AAAAAAAAAAAAAAAAAAAAAA";
	private static final String REQUEST_HASH = "oiyD4z8SIUGWUKR8znsbTQ1Z26WO43JHm3RUZLuwErU";
	private static final String CERTIFICATE_DIGEST = "A".repeat(43);
	private static final String REJECTION_METRIC = "easysubway.journey.session.attestation.rejected";
	private static final int MAX_SEARCHES_PER_SESSION = 50;

	@Test
	void issuesAndAuthorizesOneV3SessionWithExactContractIdentity() {
		Fakes fakes = new Fakes();

		JourneySessionService.IssuedSession issued = fakes.service().issue("integrity-token", NONCE);

		assertThat(JourneySessionService.canonicalRequest(NONCE)).isEqualTo(
			"{\"clientNonce\":\"AAAAAAAAAAAAAAAAAAAAAA\",\"purpose\":\"journey:v3:session\",\"version\":1}"
		);
		assertThat(JourneySessionService.requestHash(NONCE)).isEqualTo(REQUEST_HASH);
		assertThat(fakes.decodeCalls).isEqualTo(1);
		assertThat(fakes.decodedToken).isEqualTo("integrity-token");
		assertThat(fakes.claimCalls).isEqualTo(1);
		assertThat(fakes.savedSession.scope()).isEqualTo("journey:v3");
		assertThat(fakes.savedSession.issuedAt()).isEqualTo(NOW);
		assertThat(fakes.savedSession.expiresAt()).isEqualTo(NOW.plusSeconds(600));
		assertThat(fakes.savedSession.tokenSha256()).matches("^[a-f0-9]{64}$");
		assertThat(fakes.savedNonceSha256).matches("^[a-f0-9]{64}$");
		assertThat(fakes.nonceExpiresAt).isEqualTo(NOW.plusSeconds(120));
		assertThat(issued.scope()).isEqualTo("journey:v3");
		assertThat(issued.issuedAt()).isEqualTo(NOW);
		assertThat(issued.expiresAt()).isEqualTo(NOW.plusSeconds(600));
		assertThat(issued.token()).doesNotContain(fakes.savedSession.tokenSha256());

		fakes.authorization = new SessionUse(
			AuthorizationStatus.VALID, "journey:v3", NOW.plusSeconds(600)
		);
		fakes.service().authorize(issued.token());
		assertThat(fakes.authorizeCalls).isEqualTo(1);
		assertThat(fakes.requiredScope).isEqualTo("journey:v3");
		assertThat(fakes.costUnits).isOne();
		assertThat(fakes.maxCostUnitsPerSession).isEqualTo(MAX_SEARCHES_PER_SESSION);
		assertThat(fakes.authorizedTokenSha256).isEqualTo(fakes.savedSession.tokenSha256());
	}

	@Test
	void delegatesExplicitPositiveAuthorizationCostWithoutChangingPointCost() {
		Fakes fakes = new Fakes();

		fakes.service().authorize("opaque-token", 3);

		assertThat(fakes.authorizeCalls).isEqualTo(1);
		assertThat(fakes.costUnits).isEqualTo(3);
		assertThat(fakes.maxCostUnitsPerSession).isEqualTo(MAX_SEARCHES_PER_SESSION);
		assertThatThrownBy(() -> fakes.service().authorize("opaque-token", 0))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessage("costUnits must be positive");
		assertThatThrownBy(() -> fakes.service().authorize("opaque-token", -1))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessage("costUnits must be positive");
		assertThat(fakes.authorizeCalls).isEqualTo(1);
	}

	@Test
	void rejectsMalformedIssuanceInputBeforeDecoderOrStore() {
		Fakes fakes = new Fakes();

		assertFailure(() -> fakes.service().issue("", NONCE), Kind.INVALID_REQUEST);
		assertFailure(() -> fakes.service().issue("x".repeat(16_385), NONCE), Kind.INVALID_REQUEST);
		assertFailure(() -> fakes.service().issue("integrity-token", "A".repeat(21) + "B"), Kind.INVALID_REQUEST);

		assertThat(fakes.decodeCalls).isZero();
		assertThat(fakes.claimCalls).isZero();
	}

	@Test
	void rejectsEveryClosedVerdictMismatchWithoutSessionMutation() {
		List<UnaryOperator<Verdict>> invalidVerdicts = List.of(
			verdict -> copy(verdict, null, verdict.requestHash(), verdict.requestTimestamp(),
				verdict.appPackageName(), verdict.appRecognitionVerdict(), verdict.certificateSha256Digests(),
				verdict.appLicensingVerdict(), verdict.deviceRecognitionVerdicts()),
			verdict -> copy(verdict, verdict.requestPackageName(), "wrong", verdict.requestTimestamp(),
				verdict.appPackageName(), verdict.appRecognitionVerdict(), verdict.certificateSha256Digests(),
				verdict.appLicensingVerdict(), verdict.deviceRecognitionVerdicts()),
			// 60초 미래 허용 오차를 넘는 timestamp는 거절한다.
			verdict -> copy(verdict, verdict.requestPackageName(), verdict.requestHash(), NOW.plusSeconds(61),
				verdict.appPackageName(), verdict.appRecognitionVerdict(), verdict.certificateSha256Digests(),
				verdict.appLicensingVerdict(), verdict.deviceRecognitionVerdicts()),
			verdict -> copy(verdict, verdict.requestPackageName(), verdict.requestHash(), NOW.minusSeconds(121),
				verdict.appPackageName(), verdict.appRecognitionVerdict(), verdict.certificateSha256Digests(),
				verdict.appLicensingVerdict(), verdict.deviceRecognitionVerdicts()),
			verdict -> copy(verdict, verdict.requestPackageName(), verdict.requestHash(), verdict.requestTimestamp(),
				"other.app", verdict.appRecognitionVerdict(), verdict.certificateSha256Digests(),
				verdict.appLicensingVerdict(), verdict.deviceRecognitionVerdicts()),
			verdict -> copy(verdict, verdict.requestPackageName(), verdict.requestHash(), verdict.requestTimestamp(),
				verdict.appPackageName(), "UNEVALUATED", verdict.certificateSha256Digests(),
				verdict.appLicensingVerdict(), verdict.deviceRecognitionVerdicts()),
			verdict -> copy(verdict, verdict.requestPackageName(), verdict.requestHash(), verdict.requestTimestamp(),
				verdict.appPackageName(), verdict.appRecognitionVerdict(), List.of("wrong"),
				verdict.appLicensingVerdict(), verdict.deviceRecognitionVerdicts()),
			verdict -> copy(verdict, verdict.requestPackageName(), verdict.requestHash(), verdict.requestTimestamp(),
				verdict.appPackageName(), verdict.appRecognitionVerdict(), verdict.certificateSha256Digests(),
				"UNLICENSED", verdict.deviceRecognitionVerdicts()),
			verdict -> copy(verdict, verdict.requestPackageName(), verdict.requestHash(), verdict.requestTimestamp(),
				verdict.appPackageName(), verdict.appRecognitionVerdict(), verdict.certificateSha256Digests(),
				verdict.appLicensingVerdict(), List.of("MEETS_BASIC_INTEGRITY"))
		);

		for (UnaryOperator<Verdict> invalid : invalidVerdicts) {
			Fakes fakes = new Fakes();
			fakes.verdict = invalid.apply(fakes.verdict);
			assertFailure(() -> fakes.service().issue("integrity-token", NONCE), Kind.ATTESTATION_REJECTED);
			assertThat(fakes.claimCalls).isZero();
		}
	}

	@Test
	void rejectsMultiblockMalformedAndOversizedRequestHashesAndAcceptsCanonicalSinglePad() {
		for (String malformedHash : List.of(
			"",
			"A".repeat(85) + "===",
			"A".repeat(44) + "=" + "A".repeat(43),
			"A".repeat(89),
			"A".repeat(88),
			REQUEST_HASH.substring(0, 42) + "+",
			REQUEST_HASH.substring(0, 42) + "/",
			REQUEST_HASH.substring(0, 42) + "~",
			REQUEST_HASH.substring(0, 42) + "\u0080",
			REQUEST_HASH.substring(0, 42) + "=",
			REQUEST_HASH + "A",
			REQUEST_HASH + "=="
		)) {
			assertThat(JourneySessionService.isValidRequestHashFormat(malformedHash))
				.as("malformed requestHash %s", malformedHash)
				.isFalse();
			Fakes fakes = new Fakes();
			fakes.verdict = copy(
				fakes.verdict,
				fakes.verdict.requestPackageName(),
				malformedHash,
				fakes.verdict.requestTimestamp(),
				fakes.verdict.appPackageName(),
				fakes.verdict.appRecognitionVerdict(),
				fakes.verdict.certificateSha256Digests(),
				fakes.verdict.appLicensingVerdict(),
				fakes.verdict.deviceRecognitionVerdicts()
			);
			assertFailure(() -> fakes.service().issue("integrity-token", NONCE), Kind.ATTESTATION_REJECTED);
			assertThat(fakes.claimCalls).isZero();
		}
		assertThat(JourneySessionService.isValidRequestHashFormat(null)).isFalse();
		assertThat(JourneySessionService.isValidRequestHashFormat(REQUEST_HASH)).isTrue();
		assertThat(JourneySessionService.isValidRequestHashFormat(REQUEST_HASH + "=")).isTrue();

		Fakes nullHash = new Fakes();
		nullHash.verdict = copy(
			nullHash.verdict,
			nullHash.verdict.requestPackageName(),
			null,
			nullHash.verdict.requestTimestamp(),
			nullHash.verdict.appPackageName(),
			nullHash.verdict.appRecognitionVerdict(),
			nullHash.verdict.certificateSha256Digests(),
			nullHash.verdict.appLicensingVerdict(),
			nullHash.verdict.deviceRecognitionVerdicts()
		);
		assertFailure(() -> nullHash.service().issue("integrity-token", NONCE), Kind.ATTESTATION_REJECTED);
		assertThat(nullHash.claimCalls).isZero();

		Fakes canonicalSinglePad = new Fakes();
		canonicalSinglePad.verdict = copy(
			canonicalSinglePad.verdict,
			canonicalSinglePad.verdict.requestPackageName(),
			REQUEST_HASH + "=",
			canonicalSinglePad.verdict.requestTimestamp(),
			canonicalSinglePad.verdict.appPackageName(),
			canonicalSinglePad.verdict.appRecognitionVerdict(),
			canonicalSinglePad.verdict.certificateSha256Digests(),
			canonicalSinglePad.verdict.appLicensingVerdict(),
			canonicalSinglePad.verdict.deviceRecognitionVerdicts()
		);
		assertThat(canonicalSinglePad.service().issue("integrity-token", NONCE).scope()).isEqualTo("journey:v3");
		assertThat(canonicalSinglePad.claimCalls).isOne();

		for (String invalidCertDigest : List.of("", "short", "A".repeat(42) + "+", "A".repeat(42) + "B")) {
			assertThatThrownBy(() -> new JourneySessionService(
				token -> validVerdict(),
				new Fakes().store(),
				Clock.fixed(NOW, ZoneOffset.UTC),
				new FixedSecureRandom(),
				invalidCertDigest,
				MAX_SEARCHES_PER_SESSION,
				new SimpleMeterRegistry()
			))
				.isInstanceOf(IllegalArgumentException.class)
				.hasMessage("certificateDigest is invalid");
		}
		assertThatThrownBy(() -> new JourneySessionService(
			token -> validVerdict(),
			new Fakes().store(),
			Clock.fixed(NOW, ZoneOffset.UTC),
			new FixedSecureRandom(),
			null,
			MAX_SEARCHES_PER_SESSION,
			new SimpleMeterRegistry()
		))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessage("certificateDigest is invalid");
	}

	@Test
	void mapsProviderUnavailableAndDuplicateNonceWithoutRetry() {
		Fakes unavailable = new Fakes();
		unavailable.decoderFailure = new ProviderUnavailableException(new IllegalStateException("provider"));
		assertFailure(() -> unavailable.service().issue("integrity-token", NONCE), Kind.ATTESTATION_UNAVAILABLE);
		assertThat(unavailable.decodeCalls).isEqualTo(1);
		assertThat(unavailable.claimCalls).isZero();

		Fakes duplicate = new Fakes();
		duplicate.claimed = false;
		assertFailure(() -> duplicate.service().issue("integrity-token", NONCE), Kind.ATTESTATION_REJECTED);
		assertThat(duplicate.decodeCalls).isEqualTo(1);
		assertThat(duplicate.claimCalls).isEqualTo(1);
		assertThat(duplicate.rejectionCount("nonce_already_claimed")).isEqualTo(1.0);
	}

	@Test
	void mapsDecoderFailureAndMissingVerdictWithStructuredRejectionReasons() {
		Fakes decoderFailure = new Fakes();
		decoderFailure.decoderFailure = new IllegalStateException("decode failed");
		assertFailure(() -> decoderFailure.service().issue("integrity-token", NONCE), Kind.ATTESTATION_REJECTED);
		assertThat(decoderFailure.decodeCalls).isEqualTo(1);
		assertThat(decoderFailure.claimCalls).isZero();
		assertThat(decoderFailure.rejectionCount("verdict_decode_failed")).isEqualTo(1.0);

		Fakes missingVerdict = new Fakes();
		missingVerdict.verdict = null;
		assertFailure(() -> missingVerdict.service().issue("integrity-token", NONCE), Kind.ATTESTATION_REJECTED);
		assertThat(missingVerdict.decodeCalls).isEqualTo(1);
		assertThat(missingVerdict.claimCalls).isZero();
		assertThat(missingVerdict.rejectionCount("verdict_missing")).isEqualTo(1.0);
	}

	@Test
	void rejectsMissingRequestTimestampWithStructuredRejectionReason() {
		Fakes fakes = new Fakes();
		fakes.verdict = withTimestamp(fakes.verdict, null);
		assertFailure(() -> fakes.service().issue("integrity-token", NONCE), Kind.ATTESTATION_REJECTED);
		assertThat(fakes.claimCalls).isZero();
		assertThat(fakes.rejectionCount("request_timestamp_missing")).isEqualTo(1.0);
	}

	@Test
	void allowsFutureClockSkewUpToSixtySecondsAndRejectsBeyondIt() {
		for (long skewSeconds : List.of(30L, 60L)) {
			Fakes fakes = new Fakes();
			fakes.verdict = withTimestamp(fakes.verdict, NOW.plusSeconds(skewSeconds));
			JourneySessionService.IssuedSession issued = fakes.service().issue("integrity-token", NONCE);
			assertThat(issued.scope()).isEqualTo("journey:v3");
			assertThat(fakes.claimCalls).isOne();
			assertThat(fakes.rejectionCount("request_timestamp_too_future")).isZero();
		}

		Fakes tooFuture = new Fakes();
		tooFuture.verdict = withTimestamp(tooFuture.verdict, NOW.plusSeconds(61));
		assertFailure(() -> tooFuture.service().issue("integrity-token", NONCE), Kind.ATTESTATION_REJECTED);
		assertThat(tooFuture.claimCalls).isZero();
		assertThat(tooFuture.rejectionCount("request_timestamp_too_future")).isEqualTo(1.0);
		assertThat(tooFuture.rejectionCount("request_timestamp_too_old")).isZero();
	}

	@Test
	void keepsFreshnessBoundaryAtOneHundredTwentySecondsAndRecordsTooOldReason() {
		Fakes fresh = new Fakes();
		fresh.verdict = withTimestamp(fresh.verdict, NOW.minusSeconds(120));
		assertThat(fresh.service().issue("integrity-token", NONCE).scope()).isEqualTo("journey:v3");
		assertThat(fresh.claimCalls).isOne();

		Fakes stale = new Fakes();
		stale.verdict = withTimestamp(stale.verdict, NOW.minusSeconds(121));
		assertFailure(() -> stale.service().issue("integrity-token", NONCE), Kind.ATTESTATION_REJECTED);
		assertThat(stale.claimCalls).isZero();
		assertThat(stale.rejectionCount("request_timestamp_too_old")).isEqualTo(1.0);
		assertThat(stale.rejectionCount("request_timestamp_too_future")).isZero();
	}

	@Test
	void logsAndCountsRejectionReasonsWithoutTokenOrSensitiveVerdictValues() {
		CapturingAppender appender = new CapturingAppender();
		appender.start();
		org.apache.logging.log4j.core.Logger logger =
			(org.apache.logging.log4j.core.Logger) LogManager.getLogger(JourneySessionService.class);
		// 순수 단위 테스트에는 logging.level 바인딩이 없어 기본 ERROR로 필터링되므로 WARN을 연다.
		org.apache.logging.log4j.core.config.Configurator.setLevel(
			JourneySessionService.class.getName(), Level.WARN);
		logger.addAppender(appender);
		try {
			Fakes tooFuture = new Fakes();
			tooFuture.verdict = withTimestamp(tooFuture.verdict, NOW.plusSeconds(61));
			assertFailure(() -> tooFuture.service().issue("integrity-token", NONCE), Kind.ATTESTATION_REJECTED);

			Fakes tooOld = new Fakes();
			tooOld.verdict = withTimestamp(tooOld.verdict, NOW.minusSeconds(121));
			assertFailure(() -> tooOld.service().issue("integrity-token", NONCE), Kind.ATTESTATION_REJECTED);

			Fakes wrongApp = new Fakes();
			wrongApp.verdict = copy(
				wrongApp.verdict,
				wrongApp.verdict.requestPackageName(),
				wrongApp.verdict.requestHash(),
				wrongApp.verdict.requestTimestamp(),
				"other.app",
				wrongApp.verdict.appRecognitionVerdict(),
				wrongApp.verdict.certificateSha256Digests(),
				wrongApp.verdict.appLicensingVerdict(),
				wrongApp.verdict.deviceRecognitionVerdicts()
			);
			assertFailure(() -> wrongApp.service().issue("integrity-token", NONCE), Kind.ATTESTATION_REJECTED);

			assertThat(tooFuture.rejectionCount("request_timestamp_too_future")).isEqualTo(1.0);
			assertThat(tooOld.rejectionCount("request_timestamp_too_old")).isEqualTo(1.0);
			assertThat(wrongApp.rejectionCount("app_package_mismatch")).isEqualTo(1.0);

			List<String> messages = appender.events().stream()
				.map(event -> event.getMessage().getFormattedMessage())
				.toList();
			assertThat(messages).hasSize(3);
			assertThat(messages).anySatisfy(message -> assertThat(message)
				.contains("Journey session attestation rejected", "reason=request_timestamp_too_future",
					"clockSkewMillis=61000"));
			assertThat(messages).anySatisfy(message -> assertThat(message)
				.contains("Journey session attestation rejected", "reason=request_timestamp_too_old",
					"clockSkewMillis=-121000"));
			assertThat(messages).anySatisfy(message -> assertThat(message)
				.contains("Journey session attestation rejected", "reason=app_package_mismatch"));
			assertThat(messages).allSatisfy(message -> assertThat(message)
				.doesNotContain("integrity-token")
				.doesNotContain(NONCE)
				.doesNotContain(REQUEST_HASH)
				.doesNotContain(CERTIFICATE_DIGEST));
		} finally {
			logger.removeAppender(appender);
			org.apache.logging.log4j.core.config.Configurator.setLevel(
				JourneySessionService.class.getName(), (Level) null);
			appender.stop();
		}
	}

	@Test
	void rejectsMissingExpiredOrWrongScopeAuthorization() {
		List<SessionUse> invalid = List.of(
			new SessionUse(AuthorizationStatus.MISSING, null, null),
			new SessionUse(AuthorizationStatus.EXPIRED, "journey:v3", NOW),
			new SessionUse(AuthorizationStatus.SCOPE_MISMATCH, "route:v2:itx", NOW.plusSeconds(60)),
			new SessionUse(AuthorizationStatus.VALID, "journey:v3", NOW)
		);

		for (SessionUse use : invalid) {
			Fakes fakes = new Fakes();
			fakes.authorization = use;
			assertFailure(() -> fakes.service().authorize("opaque-token"), Kind.SESSION_REQUIRED);
			assertThat(fakes.authorizeCalls).isEqualTo(1);
		}

		Fakes malformed = new Fakes();
		assertFailure(() -> malformed.service().authorize(" "), Kind.SESSION_REQUIRED);
		assertThat(malformed.authorizeCalls).isZero();

		Fakes unavailable = new Fakes();
		unavailable.authorizationFailure = new IllegalStateException("store details");
		assertFailure(() -> unavailable.service().authorize("opaque-token"), Kind.SESSION_REQUIRED);
		assertThat(unavailable.authorizeCalls).isEqualTo(1);

		Fakes absent = new Fakes();
		absent.authorization = null;
		assertFailure(() -> absent.service().authorize("opaque-token"), Kind.SESSION_REQUIRED);
		assertThat(absent.authorizeCalls).isEqualTo(1);
	}

	@Test
	void mapsOnlyConsumedSessionLimitToRateLimitedAndRequiresPositivePolicyBudget() {
		Fakes limited = new Fakes();
		limited.authorization = new SessionUse(
			AuthorizationStatus.LIMITED, "journey:v3", NOW.plusSeconds(600)
		);
		assertFailure(() -> limited.service().authorize("opaque-token"), Kind.RATE_LIMITED);
		assertThat(limited.authorizeCalls).isEqualTo(1);
		assertThat(limited.maxCostUnitsPerSession).isEqualTo(MAX_SEARCHES_PER_SESSION);

		for (int invalidLimit : List.of(0, -1)) {
			assertThatThrownBy(() -> limited.service(invalidLimit))
				.isInstanceOf(IllegalArgumentException.class)
				.hasMessage("maxCostUnitsPerSession must be positive");
		}
	}

	@Test
	void passesTheSuppliedFiniteBudgetWithoutASecondDevelopmentCeiling() {
		Fakes fakes = new Fakes();
		int policyBudget = 73;

		fakes.service(policyBudget).authorize("opaque-token", 3);

		assertThat(fakes.authorizeCalls).isOne();
		assertThat(fakes.costUnits).isEqualTo(3);
		assertThat(fakes.maxCostUnitsPerSession).isEqualTo(policyBudget);
	}

	@Test
	void journeySessionExceptionNormalizesBlankAndPreservesExistingRequestId() {
		String requestId = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
		JourneySessionException base = new JourneySessionException(Kind.RATE_LIMITED);

		assertThat(base.kind()).isEqualTo(Kind.RATE_LIMITED);
		assertThat(base.httpStatus()).isEqualTo(429);
		assertThat(base.machineCode()).isEqualTo("ROUTE_RATE_LIMITED");
		assertThat(base.requestId()).isNull();
		assertThat(base.withRequestId(null).requestId()).isNull();
		assertThat(base.withRequestId("   ").requestId()).isNull();

		JourneySessionException tagged = base.withRequestId(requestId);
		assertThat(tagged.kind()).isEqualTo(Kind.RATE_LIMITED);
		assertThat(tagged.httpStatus()).isEqualTo(429);
		assertThat(tagged.machineCode()).isEqualTo("ROUTE_RATE_LIMITED");
		assertThat(tagged.requestId()).isEqualTo(requestId);
		assertThat(tagged.withRequestId(null).requestId()).isEqualTo(requestId);
		assertThat(tagged.withRequestId("   ").requestId()).isEqualTo(requestId);
		assertThat(tagged.withRequestId(requestId).requestId()).isEqualTo(requestId);
	}

	private static Verdict validVerdict() {
		return new Verdict(
			"com.easysubway.app",
			REQUEST_HASH,
			NOW.minusSeconds(60),
			"com.easysubway.app",
			"PLAY_RECOGNIZED",
			List.of(CERTIFICATE_DIGEST),
			"LICENSED",
			List.of("MEETS_DEVICE_INTEGRITY")
		);
	}

	private static Verdict withTimestamp(Verdict verdict, Instant requestTimestamp) {
		return copy(
			verdict,
			verdict.requestPackageName(),
			verdict.requestHash(),
			requestTimestamp,
			verdict.appPackageName(),
			verdict.appRecognitionVerdict(),
			verdict.certificateSha256Digests(),
			verdict.appLicensingVerdict(),
			verdict.deviceRecognitionVerdicts()
		);
	}

	private static Verdict copy(
		Verdict ignored,
		String requestPackageName,
		String requestHash,
		Instant requestTimestamp,
		String appPackageName,
		String appRecognitionVerdict,
		List<String> certificateSha256Digests,
		String appLicensingVerdict,
		List<String> deviceRecognitionVerdicts
	) {
		return new Verdict(
			requestPackageName,
			requestHash,
			requestTimestamp,
			appPackageName,
			appRecognitionVerdict,
			certificateSha256Digests,
			appLicensingVerdict,
			deviceRecognitionVerdicts
		);
	}

	private static void assertFailure(Runnable action, Kind kind) {
		String expectedMachineCode = switch (kind) {
			case INVALID_REQUEST -> "INVALID_JOURNEY_SESSION_REQUEST";
			case ATTESTATION_REJECTED -> "ROUTE_SESSION_ATTESTATION_REJECTED";
			case ATTESTATION_UNAVAILABLE -> "ROUTE_SESSION_ATTESTATION_UNAVAILABLE";
			case SESSION_REQUIRED -> "ROUTE_SESSION_REQUIRED";
			case RATE_LIMITED -> "ROUTE_RATE_LIMITED";
		};
		int expectedHttpStatus = switch (kind) {
			case INVALID_REQUEST -> 400;
			case ATTESTATION_REJECTED -> 403;
			case ATTESTATION_UNAVAILABLE -> 503;
			case SESSION_REQUIRED -> 401;
			case RATE_LIMITED -> 429;
		};
		assertThatThrownBy(action::run)
			.isInstanceOfSatisfying(JourneySessionException.class, exception -> {
				assertThat(exception.kind()).isEqualTo(kind);
				assertThat(exception.machineCode()).isEqualTo(expectedMachineCode);
				assertThat(exception.httpStatus()).isEqualTo(expectedHttpStatus);
			});
	}

	private static final class Fakes {
		private Verdict verdict = validVerdict();
		private RuntimeException decoderFailure;
		private boolean claimed = true;
		private RuntimeException authorizationFailure;
		private SessionUse authorization = new SessionUse(
			AuthorizationStatus.VALID, "journey:v3", NOW.plusSeconds(600)
		);
		private int decodeCalls;
		private int claimCalls;
		private int authorizeCalls;
		private String decodedToken;
		private String savedNonceSha256;
		private Instant nonceExpiresAt;
		private JourneySessionStore.Session savedSession;
		private String authorizedTokenSha256;
		private String requiredScope;
		private int costUnits;
		private int maxCostUnitsPerSession;
		private final SimpleMeterRegistry meterRegistry = new SimpleMeterRegistry();

		private JourneySessionService service() {
			return service(MAX_SEARCHES_PER_SESSION);
		}

		private JourneySessionService service(int maxSearches) {
			return new JourneySessionService(
				token -> {
					decodeCalls++;
					decodedToken = token;
					if (decoderFailure != null) throw decoderFailure;
					return verdict;
				},
				store(),
				Clock.fixed(NOW, ZoneOffset.UTC),
				new FixedSecureRandom(),
				CERTIFICATE_DIGEST,
				maxSearches,
				meterRegistry
			);
		}

		private double rejectionCount(String reason) {
			var counter = meterRegistry.find(REJECTION_METRIC).tag("reason", reason).counter();
			return counter == null ? 0.0 : counter.count();
		}

		private JourneySessionStore store() {
			return new JourneySessionStore() {
				@Override
				public boolean claimNonceAndSaveSession(
					String nonceSha256,
					Instant expiresAt,
					Instant now,
					Session session
				) {
					claimCalls++;
					savedNonceSha256 = nonceSha256;
					nonceExpiresAt = expiresAt;
					savedSession = session;
					return claimed;
				}

				@Override
				public SessionUse authorizeAndConsume(
					String tokenSha256,
					String scope,
					Instant now,
					int cost,
					int maxCostUnits
				) {
					authorizeCalls++;
					authorizedTokenSha256 = tokenSha256;
					requiredScope = scope;
					costUnits = cost;
					maxCostUnitsPerSession = maxCostUnits;
					if (authorizationFailure != null) throw authorizationFailure;
					return authorization;
				}
			};
		}
	}

	private static final class FixedSecureRandom extends SecureRandom {
		@Override
		public void nextBytes(byte[] bytes) {
			java.util.Arrays.fill(bytes, (byte) 0);
		}
	}

	private static final class CapturingAppender extends AbstractAppender {
		private final List<LogEvent> events = new CopyOnWriteArrayList<>();

		private CapturingAppender() {
			super("journey-session-service-test-appender", null, null, false, Property.EMPTY_ARRAY);
		}

		@Override
		public void append(LogEvent event) {
			events.add(event.toImmutable());
		}

		private List<LogEvent> events() {
			return events;
		}
	}
}
