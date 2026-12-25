-- P2-06: Optional expiry timestamp for ADMIN_VERIFIED facility operational overrides.
-- Pure additive nullable column; NULL means non-expiring for backward compatibility.
ALTER TABLE facility_operational_status
    ADD COLUMN expires_at TIMESTAMPTZ;
