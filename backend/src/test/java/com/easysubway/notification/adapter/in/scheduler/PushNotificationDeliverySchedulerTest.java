package com.easysubway.notification.adapter.in.scheduler;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.notification.application.port.in.DeliverPushNotificationsCommand;
import com.easysubway.notification.application.port.in.PushNotificationDeliveryUseCase;
import com.easysubway.notification.application.port.out.LoadPendingPushNotificationOutboxPort;
import com.easysubway.notification.application.service.PushNotificationDeliveryService;
import com.easysubway.notification.domain.DevicePlatform;
import com.easysubway.notification.domain.PushNotification;
import com.easysubway.notification.domain.PushNotificationDeliveryResult;
import com.easysubway.notification.domain.PushNotificationStatus;
import com.easysubway.notification.domain.PushNotificationType;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Import;

@DisplayName("푸시 알림 자동 발송 스케줄러")
class PushNotificationDeliverySchedulerTest {

	private PendingUserOutbox pendingUserOutbox;
	private RecordingDeliveryUseCase deliveryUseCase;
	private AtomicBoolean deliveryInProgress;
	private PushNotificationDeliveryScheduler scheduler;

	@BeforeEach
	void setUp() {
		pendingUserOutbox = new PendingUserOutbox();
		deliveryUseCase = new RecordingDeliveryUseCase();
		deliveryInProgress = new AtomicBoolean(false);
		scheduler = new PushNotificationDeliveryScheduler(pendingUserOutbox, deliveryUseCase, deliveryInProgress);
	}

	@Test
	@DisplayName("대기 중인 알림이 있는 사용자별로 발송 유스케이스를 호출한다")
	void deliverPendingNotificationsCallsDeliveryUseCaseForPendingUsers() {
		pendingUserOutbox.userIds = List.of("anonymous-user-1", "anonymous-user-2");

		scheduler.deliverPendingNotifications();

		assertThat(deliveryUseCase.deliveredUserIds)
			.containsExactly("anonymous-user-1", "anonymous-user-2");
	}

	@Test
	@DisplayName("이전 실행이 아직 진행 중이면 발송 유스케이스를 호출하지 않는다")
	void deliverPendingNotificationsSkipsWhenPreviousRunIsStillInProgress() {
		deliveryInProgress.set(true);
		pendingUserOutbox.userIds = List.of("anonymous-user-1");

		scheduler.deliverPendingNotifications();

		assertThat(deliveryUseCase.deliveredUserIds).isEmpty();
	}

	@Test
	@DisplayName("실행 완료 후 중복 실행 guard를 해제한다")
	void deliverPendingNotificationsReleasesInProgressGuard() {
		pendingUserOutbox.userIds = List.of("anonymous-user-1");

		scheduler.deliverPendingNotifications();

		assertThat(deliveryInProgress).isFalse();
	}

	@Test
	@DisplayName("한 사용자 발송이 실패해도 다음 사용자 처리를 계속한다")
	void deliverPendingNotificationsContinuesWhenOneUserFails() {
		pendingUserOutbox.userIds = List.of("anonymous-user-1", "anonymous-user-2");
		deliveryUseCase.failedUserId = "anonymous-user-1";

		scheduler.deliverPendingNotifications();

		assertThat(deliveryUseCase.deliveredUserIds)
			.containsExactly("anonymous-user-1", "anonymous-user-2");
	}

	@Test
	@DisplayName("배치 선점을 지원하는 outbox면 userId 목록 조회 없이 선점된 배치를 직접 발송하고 단건 실패를 격리한다")
	void deliverPendingNotificationsUsesClaimedBatchAndSkipsUserIdScan() {
		var first = new PushNotification(
			"push-1", "user-1", DevicePlatform.ANDROID, "token-1",
			PushNotificationType.REPORT_STATUS, "제목1", "본문1",
			PushNotificationStatus.PROCESSING, LocalDateTime.of(2026, 6, 17, 9, 0));
		var second = new PushNotification(
			"push-2", "user-2", DevicePlatform.IOS, "token-2",
			PushNotificationType.DATA_QUALITY, "제목2", "본문2",
			PushNotificationStatus.PROCESSING, LocalDateTime.of(2026, 6, 17, 9, 1));
		var batchOutbox = new BatchClaimOutbox(Optional.of(List.of(first, second)));
		var sentIds = new ArrayList<String>();
		var deliveryService = new PushNotificationDeliveryService(batchOutbox, null, null) {
			@Override
			public PushNotification deliverClaimed(PushNotification notification) {
				sentIds.add(notification.notificationId());
				if ("push-1".equals(notification.notificationId())) {
					throw new IllegalStateException("단건 실패");
				}
				return notification.withStatus(PushNotificationStatus.SENT);
			}
		};
		var batchScheduler = new PushNotificationDeliveryScheduler(batchOutbox, deliveryService, new AtomicBoolean(false));

		batchScheduler.deliverPendingNotifications();

		assertThat(batchOutbox.lastRequestedLimit).isEqualTo(PushNotificationDeliveryScheduler.DEFAULT_BATCH_LIMIT);
		assertThat(batchOutbox.userIdScanCalls).hasValue(0);
		assertThat(sentIds).containsExactly("push-1", "push-2");
	}

	@Test
	@DisplayName("배치 선점 결과가 비어 있으면 userId 목록 조회로 fallback하지 않는다")
	void deliverPendingNotificationsStopsWhenClaimedBatchIsEmpty() {
		var batchOutbox = new BatchClaimOutbox(Optional.of(List.of()));
		var deliveryService = new PushNotificationDeliveryService(batchOutbox, null, null);
		var batchScheduler = new PushNotificationDeliveryScheduler(batchOutbox, deliveryService, new AtomicBoolean(false));

		batchScheduler.deliverPendingNotifications();

		assertThat(batchOutbox.userIdScanCalls).hasValue(0);
	}

	@Test
	@DisplayName("자동 발송 스케줄러는 설정이 꺼져 있으면 빈을 등록하지 않는다")
	void schedulerBeanIsDisabledByDefault() {
		schedulerContextRunner()
			.run(context -> assertThat(context)
				.doesNotHaveBean(PushNotificationDeliveryScheduler.class));
	}

	@Test
	@DisplayName("자동 발송 스케줄러는 설정이 켜져 있으면 빈을 등록한다")
	void schedulerBeanIsEnabledWhenConfigured() {
		schedulerContextRunner()
			.withPropertyValues("easysubway.notifications.push.delivery.enabled=true")
			.run(context -> assertThat(context)
				.hasSingleBean(PushNotificationDeliveryScheduler.class));
	}

	private ApplicationContextRunner schedulerContextRunner() {
		return new ApplicationContextRunner()
			.withBean(LoadPendingPushNotificationOutboxPort.class, PendingUserOutbox::new)
			.withBean(PushNotificationDeliveryUseCase.class, RecordingDeliveryUseCase::new)
			.withUserConfiguration(SchedulerBeanConfiguration.class);
	}

	@TestConfiguration
	@Import(PushNotificationDeliveryScheduler.class)
	static class SchedulerBeanConfiguration {
	}

	private static class BatchClaimOutbox implements LoadPendingPushNotificationOutboxPort {

		private final Optional<List<PushNotification>> batchResult;
		private final AtomicInteger userIdScanCalls = new AtomicInteger();
		private int lastRequestedLimit;

		private BatchClaimOutbox(Optional<List<PushNotification>> batchResult) {
			this.batchResult = batchResult;
		}

		@Override
		public List<PushNotification> loadPendingPushNotifications(String userId) {
			return List.of();
		}

		@Override
		public List<String> loadPendingPushNotificationUserIds() {
			userIdScanCalls.incrementAndGet();
			return List.of("should-not-be-called");
		}

		@Override
		public Optional<List<PushNotification>> claimPendingPushNotificationsBatch(int limit) {
			lastRequestedLimit = limit;
			return batchResult;
		}
	}

	private static class PendingUserOutbox implements LoadPendingPushNotificationOutboxPort {

		private List<String> userIds = List.of();

		@Override
		public List<PushNotification> loadPendingPushNotifications(String userId) {
			return List.of();
		}

		@Override
		public List<String> loadPendingPushNotificationUserIds() {
			return userIds;
		}
	}

	private static class RecordingDeliveryUseCase implements PushNotificationDeliveryUseCase {

		private final List<String> deliveredUserIds = new ArrayList<>();
		private String failedUserId;

		@Override
		public PushNotificationDeliveryResult deliverPending(DeliverPushNotificationsCommand command) {
			deliveredUserIds.add(command.userId());
			if (command.userId().equals(failedUserId)) {
				throw new IllegalStateException("푸시 알림 발송 실패");
			}
			return new PushNotificationDeliveryResult(command.userId(), 0, 0, List.of());
		}
	}
}
