-- H2 compatibility mirror of V95 performance operational indexes (without PG-only CONCURRENTLY/WHERE).
CREATE INDEX IF NOT EXISTS idx_push_notification_outbox_pending_claim
    ON push_notification_outbox (status, created_at ASC, notification_id ASC);

CREATE INDEX IF NOT EXISTS idx_push_notification_outbox_completed_created
    ON push_notification_outbox (status, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_facility_operational_status_out_of_service
    ON facility_operational_status (status, facility_id);

CREATE INDEX IF NOT EXISTS idx_admin_login_audits_occurred_at
    ON admin_login_audits (occurred_at ASC);
