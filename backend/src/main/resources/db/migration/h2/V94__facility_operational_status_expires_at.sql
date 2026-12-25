-- H2 compatibility mirror of V94 facility_operational_status.expires_at column.
ALTER TABLE facility_operational_status
    ADD COLUMN expires_at TIMESTAMP WITH TIME ZONE;
