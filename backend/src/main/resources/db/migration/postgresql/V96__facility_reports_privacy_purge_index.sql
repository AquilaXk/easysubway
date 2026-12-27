-- Partial index for batched facility_reports PII retention purge (created_at < ? WHERE user_id <> 'deleted-user').
CREATE INDEX CONCURRENTLY idx_facility_reports_privacy_purge
    ON facility_reports (created_at ASC)
    WHERE user_id <> 'deleted-user';
