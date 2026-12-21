CREATE INDEX IF NOT EXISTS idx_facility_reports_user_created ON facility_reports (user_id, created_at DESC, report_id ASC);
CREATE INDEX IF NOT EXISTS idx_facility_reports_station_created ON facility_reports (station_id, created_at DESC, report_id ASC);
CREATE INDEX IF NOT EXISTS idx_push_notification_outbox_created ON push_notification_outbox (created_at DESC, notification_id DESC);
CREATE INDEX IF NOT EXISTS idx_route_feedbacks_rating_created ON route_feedbacks (rating, created_at DESC, feedback_id);
CREATE INDEX IF NOT EXISTS idx_admin_incidents_opened ON admin_incidents (opened_at DESC, incident_id DESC);
CREATE INDEX IF NOT EXISTS idx_data_collection_runs_completed ON data_collection_runs (source, status, completed_at DESC, run_id DESC);
CREATE INDEX IF NOT EXISTS idx_user_activity_events_user_occurred ON user_activity_events (user_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_error_events_category_occurred ON error_events (category, last_occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_service_notice_unpublished_published ON service_notice (unpublished_at, published_at DESC, expires_at);
