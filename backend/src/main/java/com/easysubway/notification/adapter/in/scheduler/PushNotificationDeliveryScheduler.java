package com.easysubway.notification.adapter.in.scheduler;

import com.easysubway.notification.application.port.in.DeliverPushNotificationsCommand;
import com.easysubway.notification.application.port.in.PushNotificationDeliveryUseCase;
import com.easysubway.notification.application.port.out.LoadPendingPushNotificationOutboxPort;
import com.easysubway.notification.application.service.PushNotificationDeliveryService;
import com.easysubway.notification.domain.PushNotification;
import com.easysubway.notification.domain.PushNotificationStatus;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(
	prefix = "easysubway.notifications.push.delivery",
	name = "enabled",
	havingValue = "true"
)
public class PushNotificationDeliveryScheduler {

	private static final Logger log = LoggerFactory.getLogger(PushNotificationDeliveryScheduler.class);
	static final int DEFAULT_BATCH_LIMIT = 100;

	private final LoadPendingPushNotificationOutboxPort pendingPushNotificationOutboxPort;
	private final PushNotificationDeliveryUseCase deliveryUseCase;
	private final AtomicBoolean deliveryInProgress;

	@Autowired
	public PushNotificationDeliveryScheduler(
		LoadPendingPushNotificationOutboxPort pendingPushNotificationOutboxPort,
		PushNotificationDeliveryUseCase deliveryUseCase
	) {
		this(pendingPushNotificationOutboxPort, deliveryUseCase, new AtomicBoolean(false));
	}

	PushNotificationDeliveryScheduler(
		LoadPendingPushNotificationOutboxPort pendingPushNotificationOutboxPort,
		PushNotificationDeliveryUseCase deliveryUseCase,
		AtomicBoolean deliveryInProgress
	) {
		this.pendingPushNotificationOutboxPort = pendingPushNotificationOutboxPort;
		this.deliveryUseCase = deliveryUseCase;
		this.deliveryInProgress = deliveryInProgress;
	}

	@Scheduled(
		initialDelayString = "${easysubway.notifications.push.delivery.initial-delay-ms:10000}",
		fixedDelayString = "${easysubway.notifications.push.delivery.fixed-delay-ms:60000}"
	)
	void deliverPendingNotifications() {
		if (!deliveryInProgress.compareAndSet(false, true)) {
			return;
		}
		try {
			if (deliveryUseCase instanceof PushNotificationDeliveryService deliveryService) {
				Optional<List<PushNotification>> claimedBatch =
					pendingPushNotificationOutboxPort.claimPendingPushNotificationsBatch(DEFAULT_BATCH_LIMIT);
				if (claimedBatch.isPresent()) {
					deliverClaimedBatch(deliveryService, claimedBatch.orElseThrow());
					return;
				}
			}
			for (String userId : pendingPushNotificationOutboxPort.loadPendingPushNotificationUserIds()) {
				deliverPendingNotifications(userId);
			}
		} finally {
			deliveryInProgress.set(false);
		}
	}

	private void deliverClaimedBatch(
		PushNotificationDeliveryService deliveryService,
		List<PushNotification> claimedNotifications
	) {
		int sent = 0;
		int failed = 0;
		for (PushNotification notification : claimedNotifications) {
			try {
				PushNotification saved = deliveryService.deliverClaimed(notification);
				if (saved.status() == PushNotificationStatus.SENT) {
					sent++;
				} else {
					failed++;
				}
			} catch (RuntimeException exception) {
				failed++;
				log.warn(
					"Pending push notification delivery failed. notificationId={}, userId={}",
					notification.notificationId(),
					notification.userId(),
					exception
				);
			}
		}
		if (sent > 0 || failed > 0) {
			log.info(
				"Pending push notifications batch delivered. claimed={}, sent={}, failed={}",
				claimedNotifications.size(),
				sent,
				failed
			);
		}
	}

	private void deliverPendingNotifications(String userId) {
		try {
			var result = deliveryUseCase.deliverPending(new DeliverPushNotificationsCommand(userId));
			if (result.processedCount() > 0) {
				log.info(
					"Pending push notifications delivered. userId={}, sent={}, failed={}",
					userId,
					result.sentCount(),
					result.failedCount()
				);
			}
		} catch (RuntimeException exception) {
			log.warn("Pending push notification delivery failed. userId={}", userId, exception);
		}
	}
}
