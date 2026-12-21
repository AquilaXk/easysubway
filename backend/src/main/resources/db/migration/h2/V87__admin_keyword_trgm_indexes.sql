-- H2 compatibility mirrors of the PostgreSQL pg_trgm GIN indexes.
CREATE INDEX IF NOT EXISTS idx_facility_reports_description_trgm ON facility_reports (description);
CREATE INDEX IF NOT EXISTS idx_push_notification_outbox_title_trgm ON push_notification_outbox (title);
CREATE INDEX IF NOT EXISTS idx_push_notification_outbox_body_trgm ON push_notification_outbox (body);
CREATE INDEX IF NOT EXISTS idx_admin_audit_events_target_id_trgm ON admin_audit_events (target_id);
CREATE INDEX IF NOT EXISTS idx_admin_audit_events_target_type_trgm ON admin_audit_events (target_type);
CREATE INDEX IF NOT EXISTS idx_data_source_snapshots_snapshot_id_trgm ON data_source_snapshots (snapshot_id);
CREATE INDEX IF NOT EXISTS idx_data_source_snapshots_source_id_trgm ON data_source_snapshots (source_id);
CREATE INDEX IF NOT EXISTS idx_data_source_snapshots_provider_trgm ON data_source_snapshots (provider);
CREATE INDEX IF NOT EXISTS idx_data_source_snapshots_snapshot_status_trgm ON data_source_snapshots (snapshot_status);
CREATE INDEX IF NOT EXISTS idx_data_source_snapshots_schema_status_trgm ON data_source_snapshots (schema_status);
CREATE INDEX IF NOT EXISTS idx_data_source_snapshots_license_status_trgm ON data_source_snapshots (license_status);
CREATE INDEX IF NOT EXISTS idx_data_source_snapshots_fetch_status_trgm ON data_source_snapshots (fetch_status);
CREATE INDEX IF NOT EXISTS idx_data_source_snapshots_diff_summary_trgm ON data_source_snapshots (diff_summary);
