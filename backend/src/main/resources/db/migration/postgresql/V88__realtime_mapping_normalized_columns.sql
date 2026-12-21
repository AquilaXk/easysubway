ALTER TABLE realtime_provider_line_mappings
  ADD COLUMN line_id_normalized VARCHAR(80)
  GENERATED ALWAYS AS (LOWER(TRIM(line_id))) STORED;

ALTER TABLE realtime_provider_station_mappings
  ADD COLUMN line_id_normalized VARCHAR(80)
  GENERATED ALWAYS AS (LOWER(TRIM(line_id))) STORED;

ALTER TABLE realtime_provider_station_mappings
  ADD COLUMN provider_station_id_normalized VARCHAR(80)
  GENERATED ALWAYS AS (LOWER(TRIM(provider_station_id))) STORED;

ALTER TABLE realtime_provider_trip_mappings
  ADD COLUMN line_id_normalized VARCHAR(80)
  GENERATED ALWAYS AS (LOWER(TRIM(line_id))) STORED;
