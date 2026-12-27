-- H2 parity index for facility_reports PII retention purge (H2 does not support partial WHERE indexes).
CREATE INDEX idx_facility_reports_privacy_purge
    ON facility_reports (created_at ASC);
