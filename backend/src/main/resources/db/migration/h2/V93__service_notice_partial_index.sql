-- H2 compatibility mirror of the PostgreSQL service_notice unpublished_at IS NULL partial index.
DROP INDEX IF EXISTS idx_service_notice_unpublished_published;
CREATE INDEX IF NOT EXISTS idx_service_notice_unpublished_published_partial
    ON service_notice (unpublished_at, published_at DESC, expires_at);
