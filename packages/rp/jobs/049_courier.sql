CREATE TABLE regal_courier_jobs (
  job_id text PRIMARY KEY CHECK(job_id ~ '^[0-9a-f]{32}$'),
  character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE RESTRICT,
  route_id text NOT NULL CHECK(route_id ~ '^[a-z][a-z0-9_-]{0,31}$'),
  destination jsonb NOT NULL,
  reward bigint NOT NULL CHECK(reward BETWEEN 1 AND 9007199254740991),
  min_seconds integer NOT NULL CHECK(min_seconds BETWEEN 10 AND 3600),
  max_seconds integer NOT NULL CHECK(max_seconds > min_seconds AND max_seconds <= 86400),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','paid','expired')),
  balance_after bigint CHECK(balance_after BETWEEN 0 AND 9007199254740991),
  CHECK((state='paid')=(balance_after IS NOT NULL))
);

CREATE UNIQUE INDEX regal_courier_one_active ON regal_courier_jobs(character_id) WHERE state='active';
