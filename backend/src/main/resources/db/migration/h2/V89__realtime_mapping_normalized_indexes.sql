-- H2 compatibility mirrors of the PostgreSQL pg_trgm GIN indexes.
CREATE INDEX IF NOT EXISTS idx_rp_line_mapping_line_norm ON realtime_provider_line_mappings (line_id_normalized);
CREATE INDEX IF NOT EXISTS idx_rp_station_mapping_line_norm ON realtime_provider_station_mappings (line_id_normalized);
CREATE INDEX IF NOT EXISTS idx_rp_station_mapping_station_norm ON realtime_provider_station_mappings (provider_station_id_normalized);
CREATE INDEX IF NOT EXISTS idx_rp_trip_mapping_line_norm ON realtime_provider_trip_mappings (line_id_normalized);
