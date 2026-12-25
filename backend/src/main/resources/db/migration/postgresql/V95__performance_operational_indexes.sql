-- Partial index for pending push outbox claim (status = 'PENDING', ORDER BY created_at ASC, notification_id ASC).
CREATE INDEX CONCURRENTLY idx_push_notification_outbox_pending_claim
    ON push_notification_outbox (created_at ASC, notification_id ASC)
    WHERE status = 'PENDING';

-- Partial index for completed push outbox retention purge (status IN ('SENT', 'FAILED') AND created_at < ?).
CREATE INDEX CONCURRENTLY idx_push_notification_outbox_completed_created
    ON push_notification_outbox (created_at ASC)
    WHERE status IN ('SENT', 'FAILED');

-- Partial index for journey fast-path facility outage lookup (WHERE status = 'OUT_OF_SERVICE' ORDER BY facility_id).
CREATE INDEX CONCURRENTLY idx_facility_operational_status_out_of_service
    ON facility_operational_status (facility_id)
    WHERE status = 'OUT_OF_SERVICE';

-- Retention timestamp index for admin_login_audits purge (WHERE occurred_at < ?).
CREATE INDEX CONCURRENTLY idx_admin_login_audits_occurred_at
    ON admin_login_audits (occurred_at ASC);
