package com.easysubway.notification.application.port.out;

import com.easysubway.notification.domain.PushNotification;
import java.util.List;
import java.util.Optional;

public interface LoadPendingPushNotificationOutboxPort {

	List<PushNotification> loadPendingPushNotifications(String userId);

	List<String> loadPendingPushNotificationUserIds();

	default Optional<List<PushNotification>> claimPendingPushNotificationsBatch(int limit) {
		return Optional.empty();
	}
}
