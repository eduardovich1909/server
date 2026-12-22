CREATE TABLE regal_delivery_shifts (
  shift_id text PRIMARY KEY CHECK(shift_id ~ '^[0-9a-f]{32}$'),
  character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE RESTRICT,
  transport text NOT NULL CHECK(transport IN ('walk','scooter','van')),
  state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','ended')),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ended_at timestamptz,
  report_deliveries integer CHECK(report_deliveries >= 0),
  report_earned numeric CHECK(report_earned >= 0),
  report_xp numeric CHECK(report_xp >= 0),
  UNIQUE(shift_id, character_id),
  CHECK(ended_at IS NULL OR ended_at >= started_at),
  CHECK((state='ended' AND ended_at IS NOT NULL AND report_deliveries IS NOT NULL AND report_earned IS NOT NULL AND report_xp IS NOT NULL)
    OR (state='active' AND ended_at IS NULL AND report_deliveries IS NULL AND report_earned IS NULL AND report_xp IS NULL))
);
CREATE UNIQUE INDEX regal_delivery_one_shift ON regal_delivery_shifts(character_id) WHERE state='active';
ALTER TABLE regal_courier_jobs ADD COLUMN delivery_shift_id text, ADD COLUMN delivery_xp integer NOT NULL DEFAULT 0;
ALTER TABLE regal_courier_jobs ADD CONSTRAINT regal_courier_shift_character FOREIGN KEY(delivery_shift_id, character_id) REFERENCES regal_delivery_shifts(shift_id,character_id) ON DELETE RESTRICT;
ALTER TABLE regal_courier_jobs ADD CONSTRAINT regal_courier_shift_xp CHECK((delivery_shift_id IS NULL AND delivery_xp=0) OR (delivery_shift_id IS NOT NULL AND delivery_xp BETWEEN 1 AND 100000));
CREATE INDEX regal_delivery_jobs_by_shift ON regal_courier_jobs(delivery_shift_id,state) WHERE delivery_shift_id IS NOT NULL;
