CREATE TABLE regal_driving_licenses (
  character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE RESTRICT,
  category text NOT NULL CHECK(category IN ('A','B')),
  exam_id text NOT NULL UNIQUE CHECK(exam_id ~ '^[0-9a-f]{32}$'),
  route_id text NOT NULL CHECK(route_id ~ '^[a-z0-9_-]{1,48}$'),
  checkpoints smallint NOT NULL CHECK(checkpoints BETWEEN 3 AND 20),
  elapsed_ms integer NOT NULL CHECK(elapsed_ms BETWEEN 1000 AND 1200000),
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(character_id,category)
);
