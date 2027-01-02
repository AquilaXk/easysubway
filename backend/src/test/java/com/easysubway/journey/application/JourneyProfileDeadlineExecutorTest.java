package com.easysubway.journey.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.concurrent.AbstractExecutorService;
import java.util.concurrent.Callable;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.locks.LockSupport;
import org.junit.jupiter.api.Test;

class JourneyProfileDeadlineExecutorTest {
	private static final Instant NOW = Instant.parse("2026-09-01T00:00:00Z");

	@Test
	void marksTheCopiedQueryCancelledBeforeSuppressingLateSuccess() throws InterruptedException {
		var started = new CountDownLatch(1);
		var observedCancelled = new CountDownLatch(1);
		var service = service(raptor((query, snapshot, realtime, limits) -> {
			started.countDown();
			while (!query.isCancelled()) {
				Thread.onSpinWait();
			}
			observedCancelled.countDown();
			return planned(query);
		}));
		try (ExecutorService worker = Executors.newSingleThreadExecutor()) {
			ExecutorService timeoutOnGet = submitExecutor(task -> {
				Future<JourneyProfileExecutionResult> delegate = worker.submit(task);
				try {
					assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
				} catch (InterruptedException exception) {
					Thread.currentThread().interrupt();
					throw new AssertionError("worker did not start", exception);
				}
				return stubFuture(
					(timeout, unit) -> {
						throw new TimeoutException("deadline exceeded");
					},
					delegate::cancel);
			});

			var result = new JourneyProfileDeadlineExecutor(service, timeoutOnGet)
				.execute(query(), JourneyProfileResourcePolicyTest.policy(Duration.ofSeconds(10)));

			assertThat(result).isInstanceOf(JourneyProfileDeadlineExecutor.TimedOut.class);
			assertThat(observedCancelled.await(5, TimeUnit.SECONDS)).isTrue();
		}
	}

	@Test
	void cancelsImmediatelyWhenDeadlineAlreadyElapsedBeforeWaiting() {
		var service = service(raptor((query, snapshot, realtime, limits) -> planned(query)));
		var cancelled = new AtomicBoolean(false);
		ExecutorService slowSubmit = submitExecutor(task -> {
			long until = System.nanoTime() + Duration.ofMillis(1).toNanos();
			while (System.nanoTime() < until) {
				LockSupport.parkNanos(10_000L);
			}
			return stubFuture(
				(timeout, unit) -> {
					throw new AssertionError("future.get must not run when remaining <= 0");
				},
				mayInterrupt -> {
					cancelled.set(mayInterrupt);
					return true;
				});
		});

		var result = new JourneyProfileDeadlineExecutor(service, slowSubmit)
			.execute(query(), JourneyProfileResourcePolicyTest.policy(Duration.ofNanos(1)));

		assertThat(result).isInstanceOf(JourneyProfileDeadlineExecutor.TimedOut.class);
		assertThat(cancelled.get()).isTrue();
	}

	@Test
	void cancelsWhenExecutionCompletesAfterDeadlineElapsed() {
		var service = service(raptor((query, snapshot, realtime, limits) -> planned(query)));
		var cancelled = new AtomicBoolean(false);
		var deadline = Duration.ofMillis(20);
		ExecutorService lateCompleting = submitExecutor(task -> stubFuture(
			(timeout, unit) -> {
				long until = System.nanoTime() + Duration.ofMillis(30).toNanos();
				while (System.nanoTime() < until) {
					LockSupport.parkNanos(1_000_000L);
				}
				return new JourneyProfileExecutionResult.Failure(JourneyProfileExecutionResult.Reason.CANCELLED);
			},
			mayInterrupt -> {
				cancelled.set(mayInterrupt);
				return true;
			}));

		var result = new JourneyProfileDeadlineExecutor(service, lateCompleting)
			.execute(query(), JourneyProfileResourcePolicyTest.policy(deadline));

		assertThat(result).isInstanceOf(JourneyProfileDeadlineExecutor.TimedOut.class);
		assertThat(cancelled.get()).isTrue();
	}

	@Test
	void wrapsRejectedSubmissionAsTaskFailed() {
		var service = service(raptor((query, snapshot, realtime, limits) -> planned(query)));
		var rejection = new RejectedExecutionException("executor saturated");
		ExecutorService rejecting = submitExecutor(task -> {
			throw rejection;
		});

		assertThatThrownBy(() -> new JourneyProfileDeadlineExecutor(service, rejecting)
			.execute(query(), JourneyProfileResourcePolicyTest.policy(Duration.ofSeconds(1))))
			.isInstanceOfSatisfying(JourneyProfileDeadlineExecutor.DeadlineExecutionException.class, exception -> {
				assertThat(exception.reason()).isEqualTo(JourneyProfileDeadlineExecutor.Reason.TASK_FAILED);
				assertThat(exception.getCause()).isSameAs(rejection);
			});
	}

	@Test
	void wrapsExecutionExceptionAsTaskFailed() {
		var failure = new IllegalStateException("planner failure");
		var service = service(raptor((query, snapshot, realtime, limits) -> planned(query)));
		ExecutorService failingFuture = submitExecutor(task -> stubFuture(
			(timeout, unit) -> {
				throw new ExecutionException(failure);
			},
			mayInterrupt -> true));

		assertThatThrownBy(() -> new JourneyProfileDeadlineExecutor(service, failingFuture)
			.execute(query(), JourneyProfileResourcePolicyTest.policy(Duration.ofSeconds(1))))
			.isInstanceOfSatisfying(JourneyProfileDeadlineExecutor.DeadlineExecutionException.class, exception -> {
				assertThat(exception.reason()).isEqualTo(JourneyProfileDeadlineExecutor.Reason.TASK_FAILED);
				assertThat(exception.getCause()).isSameAs(failure);
			});
	}

	@Test
	void wrapsCancellationExceptionAsTaskFailed() {
		var service = service(raptor((query, snapshot, realtime, limits) -> planned(query)));
		var cancellation = new CancellationException("external cancel");
		ExecutorService cancelledFuture = submitExecutor(task -> stubFuture(
			(timeout, unit) -> {
				throw cancellation;
			},
			mayInterrupt -> true));

		assertThatThrownBy(() -> new JourneyProfileDeadlineExecutor(service, cancelledFuture)
			.execute(query(), JourneyProfileResourcePolicyTest.policy(Duration.ofSeconds(1))))
			.isInstanceOfSatisfying(JourneyProfileDeadlineExecutor.DeadlineExecutionException.class, exception -> {
				assertThat(exception.reason()).isEqualTo(JourneyProfileDeadlineExecutor.Reason.TASK_FAILED);
				assertThat(exception.getCause()).isSameAs(cancellation);
			});
	}

	@Test
	void wrapsCallerInterruptionAndRestoresInterruptFlag() {
		var service = service(raptor((query, snapshot, realtime, limits) -> planned(query)));
		var cancelled = new AtomicBoolean(false);
		ExecutorService interruptedGet = submitExecutor(task -> stubFuture(
			(timeout, unit) -> {
				throw new InterruptedException("caller interrupted");
			},
			mayInterrupt -> {
				cancelled.set(mayInterrupt);
				return true;
			}));

		try {
			assertThatThrownBy(() -> new JourneyProfileDeadlineExecutor(service, interruptedGet)
				.execute(query(), JourneyProfileResourcePolicyTest.policy(Duration.ofSeconds(1))))
				.isInstanceOfSatisfying(JourneyProfileDeadlineExecutor.DeadlineExecutionException.class, exception -> {
					assertThat(exception.reason()).isEqualTo(JourneyProfileDeadlineExecutor.Reason.CALLER_INTERRUPTED);
					assertThat(exception.getCause()).isInstanceOf(InterruptedException.class);
				});
			assertThat(cancelled.get()).isTrue();
			assertThat(Thread.currentThread().isInterrupted()).isTrue();
		} finally {
			Thread.interrupted();
		}
	}

	@Test
	void completesWithinTheCallerDeadline() {
		var observedCancelled = new AtomicBoolean(true);
		var service = service(raptor((query, snapshot, realtime, limits) -> {
			observedCancelled.set(query.isCancelled());
			return planned(query);
		}));
		try (ExecutorService executor = Executors.newSingleThreadExecutor()) {
			var result = new JourneyProfileDeadlineExecutor(service, executor)
				.execute(query(), JourneyProfileResourcePolicyTest.policy(Duration.ofSeconds(1)));

			assertThat(result).isInstanceOf(JourneyProfileDeadlineExecutor.Completed.class);
			assertThat(observedCancelled.get()).isFalse();
		}
	}

	@Test
	void returnsCancelledImmediatelyWhenCallerQueryIsAlreadyCancelled() {
		var service = service(raptor((query, snapshot, realtime, limits) -> {
			throw new AssertionError("already-cancelled query must not invoke raptor");
		}));
		var cancelledQuery = new JourneyRaptorQuery("01ARZ3NDEKTSV4RRFFQ69G5FAV", "station-a", "station-b",
			new JourneyRaptorQuery.DepartBetween(Instant.parse("2026-09-01T00:00:00Z"),
				Instant.parse("2026-09-01T00:01:00Z")), JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD, JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE, 0, 1, () -> true);
		try (ExecutorService executor = Executors.newSingleThreadExecutor()) {
			var result = new JourneyProfileDeadlineExecutor(service, executor)
				.execute(cancelledQuery, JourneyProfileResourcePolicyTest.policy(Duration.ofSeconds(1)));

			assertThat(result).isEqualTo(new JourneyProfileDeadlineExecutor.Completed(
				new JourneyProfileExecutionResult.Failure(JourneyProfileExecutionResult.Reason.CANCELLED)));
		}
	}

	@Test
	void cancelsExecutionWhenCallerCancelsMidFlight() {
		var callerCancelled = new AtomicBoolean(false);
		var observedBeforeCancel = new AtomicBoolean(true);
		var observedAfterCancel = new AtomicBoolean(false);
		var service = service(raptor((query, snapshot, realtime, limits) -> {
			observedBeforeCancel.set(query.isCancelled());
			callerCancelled.set(true);
			observedAfterCancel.set(query.isCancelled());
			return planned(query);
		}));
		var cancellableQuery = new JourneyRaptorQuery("01ARZ3NDEKTSV4RRFFQ69G5FAV", "station-a", "station-b",
			new JourneyRaptorQuery.DepartBetween(Instant.parse("2026-09-01T00:00:00Z"),
				Instant.parse("2026-09-01T00:01:00Z")), JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD, JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE, 0, 1, callerCancelled::get);
		try (ExecutorService executor = Executors.newSingleThreadExecutor()) {
			var result = new JourneyProfileDeadlineExecutor(service, executor)
				.execute(cancellableQuery, JourneyProfileResourcePolicyTest.policy(Duration.ofSeconds(1)));

			assertThat(result).isInstanceOf(JourneyProfileDeadlineExecutor.TimedOut.class);
			assertThat(observedBeforeCancel.get()).isFalse();
			assertThat(observedAfterCancel.get()).isTrue();
		}
	}

	@Test
	void preservesFilterAndPreferenceOptionsOnLastConnectionWhenExecuting() {
		var capturedQuery = new AtomicReference<JourneyRaptorQuery>();
		var service = service(raptor((query, snapshot, realtime, limits) -> {
			capturedQuery.set(query);
			var identity = JourneyRaptorPruningInventoryV1.REVERSE_RANGE_RAPTOR;
			var counts = JourneyRaptorPruningInventoryV1.activeRuleIds(identity).stream()
				.collect(java.util.stream.Collectors.toMap(rule -> rule, ignored -> 0L));
			return new JourneyProfileRaptorPort.PlanningResult.Planned(
				new JourneyProfileRaptorPort.LastConnectionPlan(
					(JourneyRaptorQuery.LastConnection) query.temporalQuery(),
					new JourneyProfileRaptorPort.ReversePlan.NotFound(
						JourneyProfileRaptorPort.ReversePlan.Outcome.NO_OD_CONNECTION),
					null),
				new JourneyRaptorPruningInventoryV1.CountSnapshot(query.requestId(), identity, counts),
				new JourneyProfileRaptorPort.PlanningMetrics(0, 0, 0, 0));
		}));
		var filteredQuery = new JourneyRaptorQuery(
			"01ARZ3NDEKTSV4RRFFQ69G5FAV", "station-a", "station-b", null,
			new JourneyRaptorQuery.LastConnection(java.time.LocalDate.of(2026, 9, 1)),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD, JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE, 3, 3, () -> false,
			java.util.Set.of("seoul-2", "line-9"), true,
			JourneyRequest.FarePreference.LOWEST_FARE, true);

		try (ExecutorService executor = Executors.newSingleThreadExecutor()) {
			var deadlineExecutor = new JourneyProfileDeadlineExecutor(service, executor);
			deadlineExecutor.execute(filteredQuery,
				JourneyProfileResourcePolicyTest.policy(Duration.ofSeconds(1)));

			assertThat(capturedQuery.get()).isNotNull();
			assertThat(capturedQuery.get().excludeLines()).containsExactlyInAnyOrder("seoul-2", "line-9");
			assertThat(capturedQuery.get().excludeExpress()).isTrue();
			assertThat(capturedQuery.get().farePreference()).isEqualTo(JourneyRequest.FarePreference.LOWEST_FARE);
			assertThat(capturedQuery.get().avoidCrowded()).isTrue();
		}
	}

	@Test
	void preservesViaStationIdWhenExecuting() {
		var capturedQuery = new AtomicReference<JourneyRaptorQuery>();
		var service = service(raptor((query, snapshot, realtime, limits) -> {
			capturedQuery.set(query);
			return planned(query);
		}));
		var queryWithVia = new JourneyRaptorQuery(
			"01ARZ3NDEKTSV4RRFFQ69G5FAV", "station-a", "station-b", "station-via",
			new JourneyRaptorQuery.DepartBetween(Instant.parse("2026-09-01T00:00:00Z"),
				Instant.parse("2026-09-01T00:01:00Z")), JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD, JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE, 0, 1, () -> false);

		try (ExecutorService executor = Executors.newSingleThreadExecutor()) {
			var deadlineExecutor = new JourneyProfileDeadlineExecutor(service, executor);
			var result = deadlineExecutor.execute(queryWithVia,
				JourneyProfileResourcePolicyTest.policy(Duration.ofSeconds(1)));

			assertThat(result).isInstanceOf(JourneyProfileDeadlineExecutor.Completed.class);
			assertThat(capturedQuery.get()).isNotNull();
			assertThat(capturedQuery.get().viaStationId()).isEqualTo("station-via");
		}
	}

	@Test
	void rejectsAnOverflowingDeadlineFromThePinnedPolicy() {
		var service = service(raptor((query, snapshot, realtime, limits) -> planned(query)));
		try (ExecutorService executor = Executors.newSingleThreadExecutor()) {
			var deadlineExecutor = new JourneyProfileDeadlineExecutor(service, executor);

			assertThatThrownBy(() -> deadlineExecutor.execute(query(),
				JourneyProfileResourcePolicyTest.policy(Duration.ofSeconds(Long.MAX_VALUE))))
				.isInstanceOf(IllegalArgumentException.class);
		}
	}

	private static JourneyProfileApplicationService service(JourneyProfileRaptorPort raptor) {
		return new JourneyProfileApplicationService(
			(query, reference, measurement) -> snapshot(), raptor, Clock.fixed(NOW, ZoneOffset.UTC));
	}

	private static JourneyProfileRaptorPort raptor(Planning planning) {
		return new JourneyProfileRaptorPort() {
			@Override
			public PlanningResult plan(
				JourneyRaptorQuery query,
				ActiveJourneySnapshotPort.ActiveJourneySnapshot snapshot,
				JourneyRealtimePort.RealtimeObservation realtime,
				JourneyProfileResourcePolicy.ProfilePlanningLimits limits
			) {
				return planning.plan(query, snapshot, realtime, limits);
			}

			@Override
			public LastConnectionPreparation prepareLastConnection(
				JourneyRaptorQuery query,
				ActiveJourneySnapshotPort.ActiveJourneySnapshot snapshot,
				JourneyProfileResourcePolicy.ProfilePlanningLimits limits
			) {
				throw new AssertionError("last-connection preparation is not expected by this fixture");
			}
		};
	}

	@FunctionalInterface
	private interface Planning {
		JourneyProfileRaptorPort.PlanningResult plan(
			JourneyRaptorQuery query,
			ActiveJourneySnapshotPort.ActiveJourneySnapshot snapshot,
			JourneyRealtimePort.RealtimeObservation realtime,
			JourneyProfileResourcePolicy.ProfilePlanningLimits limits
		);
	}

	private static JourneyProfileRaptorPort.PlanningResult.Planned planned(JourneyRaptorQuery query) {
		var identity = JourneyRaptorPruningInventoryV1.FORWARD_RANGE_RAPTOR;
		var counts = JourneyRaptorPruningInventoryV1.activeRuleIds(identity).stream()
			.collect(java.util.stream.Collectors.toMap(rule -> rule, ignored -> 0L));
		return new JourneyProfileRaptorPort.PlanningResult.Planned(
			new JourneyProfileRaptorPort.DepartureWindowPlan(
				(JourneyRaptorQuery.DepartBetween) query.temporalQuery(), List.of()),
			new JourneyRaptorPruningInventoryV1.CountSnapshot(query.requestId(), identity, counts),
			new JourneyProfileRaptorPort.PlanningMetrics(0, 0, 0, 0));
	}

	private static JourneyRaptorQuery query() {
		return new JourneyRaptorQuery("01ARZ3NDEKTSV4RRFFQ69G5FAV", "station-a", "station-b",
			new JourneyRaptorQuery.DepartBetween(Instant.parse("2026-09-01T00:00:00Z"),
				Instant.parse("2026-09-01T00:01:00Z")), JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD, JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE, 0, 1, () -> false);
	}

	private static ActiveJourneySnapshotPort.ActiveJourneySnapshot snapshot() {
		JourneyRaptorRuntimeView runtime = new JourneyRaptorRuntimeView() {
			@Override public String routeBundleSha256() { return "a".repeat(64); }
			@Override public long generation() { return 1; }
		};
		return new ActiveJourneySnapshotPort.ActiveJourneySnapshot("snapshot", "bundle", "a".repeat(64),
			"timetable", "accessibility", 1, runtime, Instant.parse("2026-09-02T00:00:00Z"), true,
			ActiveJourneySnapshotPort.ActiveServingEvidence.unobservable(),
			ActiveJourneySnapshotPort.SnapshotBoundaryReceipt.observed(0, 0));
	}

	@FunctionalInterface
	private interface SubmitHandler {
		Future<JourneyProfileExecutionResult> submit(Callable<JourneyProfileExecutionResult> task);
	}

	@FunctionalInterface
	private interface TimedGetHandler {
		JourneyProfileExecutionResult get(long timeout, TimeUnit unit)
			throws InterruptedException, ExecutionException, TimeoutException;
	}

	@FunctionalInterface
	private interface CancelHandler {
		boolean cancel(boolean mayInterruptIfRunning);
	}

	private static ExecutorService submitExecutor(SubmitHandler handler) {
		return new AbstractExecutorService() {
			@Override
			@SuppressWarnings("unchecked")
			public <T> Future<T> submit(Callable<T> task) {
				return (Future<T>) handler.submit((Callable<JourneyProfileExecutionResult>) task);
			}

			@Override public void shutdown() {}
			@Override public List<Runnable> shutdownNow() { return List.of(); }
			@Override public boolean isShutdown() { return false; }
			@Override public boolean isTerminated() { return false; }
			@Override public boolean awaitTermination(long timeout, TimeUnit unit) { return true; }
			@Override public void execute(Runnable command) { throw new UnsupportedOperationException("unused"); }
		};
	}

	private static Future<JourneyProfileExecutionResult> stubFuture(
		TimedGetHandler timedGet,
		CancelHandler cancelHandler
	) {
		return new Future<>() {
			@Override public boolean cancel(boolean mayInterruptIfRunning) {
				return cancelHandler.cancel(mayInterruptIfRunning);
			}
			@Override public boolean isCancelled() { return false; }
			@Override public boolean isDone() { return false; }
			@Override public JourneyProfileExecutionResult get() {
				throw new UnsupportedOperationException("unused");
			}
			@Override public JourneyProfileExecutionResult get(long timeout, TimeUnit unit)
				throws InterruptedException, ExecutionException, TimeoutException {
				return timedGet.get(timeout, unit);
			}
		};
	}
}
