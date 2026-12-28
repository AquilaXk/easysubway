-- H2 compatibility mirror of the PostgreSQL data_collection_runs COMPLETED partial index.
CREATE INDEX IF NOT EXISTS idx_data_collection_runs_completed_partial
    ON data_collection_runs (status, source, completed_at DESC);
