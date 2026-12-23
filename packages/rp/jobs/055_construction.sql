CREATE TABLE regal_construction_shifts (
 shift_id text PRIMARY KEY CHECK(shift_id ~ '^[0-9a-f]{32}$'),
 character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE RESTRICT,
 office jsonb NOT NULL,
 state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','ended')),
 started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 ended_at timestamptz,
 report_completed integer CHECK(report_completed>=0),
 report_earned numeric CHECK(report_earned>=0),
 report_xp numeric CHECK(report_xp>=0),
 UNIQUE(shift_id,character_id),
 CHECK(ended_at IS NULL OR ended_at>=started_at),
 CHECK((state='active' AND ended_at IS NULL AND report_completed IS NULL AND report_earned IS NULL AND report_xp IS NULL)
 OR (state='ended' AND ended_at IS NOT NULL AND report_completed IS NOT NULL AND report_earned IS NOT NULL AND report_xp IS NOT NULL))
);
CREATE UNIQUE INDEX regal_construction_one_shift ON regal_construction_shifts(character_id) WHERE state='active';
CREATE TABLE regal_construction_tasks (
 task_id text PRIMARY KEY CHECK(task_id ~ '^[0-9a-f]{32}$'),
 shift_id text NOT NULL,
 character_id integer NOT NULL,
 route_id text NOT NULL CHECK(route_id ~ '^[a-z][a-z0-9_-]{0,31}$'),
 material text NOT NULL CHECK(length(material) BETWEEN 1 AND 64),
 pickup jsonb NOT NULL,
 site jsonb NOT NULL,
 reward bigint NOT NULL CHECK(reward BETWEEN 1 AND 1000000),
 xp integer NOT NULL CHECK(xp BETWEEN 1 AND 100000),
 min_carry_seconds integer NOT NULL CHECK(min_carry_seconds BETWEEN 2 AND 300),
 build_seconds integer NOT NULL CHECK(build_seconds BETWEEN 2 AND 12),
 max_seconds integer NOT NULL CHECK(max_seconds>min_carry_seconds+build_seconds AND max_seconds<=3600),
 started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 state text NOT NULL DEFAULT 'carrying' CHECK(state IN ('carrying','paid','expired')),
 paid_at timestamptz,
 balance_after bigint CHECK(balance_after BETWEEN 0 AND 9007199254740991),
 FOREIGN KEY(shift_id,character_id) REFERENCES regal_construction_shifts(shift_id,character_id) ON DELETE RESTRICT,
 CHECK(paid_at IS NULL OR paid_at>=started_at),
 CHECK((state='paid' AND paid_at IS NOT NULL AND balance_after IS NOT NULL) OR (state<>'paid' AND paid_at IS NULL AND balance_after IS NULL))
);
CREATE UNIQUE INDEX regal_construction_one_task ON regal_construction_tasks(character_id) WHERE state='carrying';
CREATE INDEX regal_construction_tasks_by_shift ON regal_construction_tasks(shift_id,state);
