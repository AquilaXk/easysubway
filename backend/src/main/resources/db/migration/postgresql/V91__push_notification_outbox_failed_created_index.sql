-- 최신 실패 푸시 알림 조회(status = 'FAILED', created_at DESC, notification_id DESC)용 부분 인덱스.
-- 기존 idx_push_notification_outbox_created는 상태 필터 없이 전체 행을 훑으므로 FAILED 행만 색인한다.
CREATE INDEX CONCURRENTLY idx_push_notification_outbox_failed_created
    ON push_notification_outbox (created_at DESC, notification_id DESC)
    WHERE status = 'FAILED';
