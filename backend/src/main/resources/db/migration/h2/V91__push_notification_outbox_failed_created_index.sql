-- H2 compatibility mirror of the PostgreSQL FAILED-only partial outbox index.
CREATE INDEX IF NOT EXISTS idx_push_notification_outbox_failed_created
    ON push_notification_outbox (status, created_at DESC, notification_id DESC);
