ALTER TABLE realtime_provider_line_mappings
  ADD COLUMN IF NOT EXISTS line_id_normalized VARCHAR(80)
  GENERATED ALWAYS AS (LOWER(TRIM(line_id)));

ALTER TABLE realtime_provider_station_mappings
  ADD COLUMN IF NOT EXISTS line_id_normalized VARCHAR(80)
  GENERATED ALWAYS AS (LOWER(TRIM(line_id)));

ALTER TABLE realtime_provider_station_mappings
  ADD COLUMN IF NOT EXISTS provider_station_id_normalized VARCHAR(80)
  GENERATED ALWAYS AS (LOWER(TRIM(provider_station_id)));

ALTER TABLE realtime_provider_trip_mappings
  ADD COLUMN IF NOT EXISTS line_id_normalized VARCHAR(80)
  GENERATED ALWAYS AS (LOWER(TRIM(line_id)));
