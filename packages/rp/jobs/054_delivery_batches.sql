CREATE TABLE regal_delivery_batches (
  batch_id text PRIMARY KEY CHECK(batch_id ~ '^[0-9a-f]{32}$'),
  character_id integer NOT NULL,
  shift_id text NOT NULL,
  size integer NOT NULL CHECK(size BETWEEN 3 AND 5),
  state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','closed')),
  FOREIGN KEY(shift_id,character_id) REFERENCES regal_delivery_shifts(shift_id,character_id) ON DELETE RESTRICT,
  UNIQUE(batch_id,character_id,shift_id,size)
);
CREATE UNIQUE INDEX regal_delivery_one_batch ON regal_delivery_batches(character_id) WHERE state='active';
ALTER TABLE regal_courier_jobs ADD COLUMN batch_id text, ADD COLUMN batch_size integer, ADD COLUMN batch_ordinal integer;
ALTER TABLE regal_courier_jobs ADD CONSTRAINT regal_courier_batch_membership CHECK(
  (batch_id IS NULL AND batch_size IS NULL AND batch_ordinal IS NULL) OR
  (batch_id IS NOT NULL AND batch_size IS NOT NULL AND batch_ordinal IS NOT NULL AND delivery_shift_id IS NOT NULL
    AND delivery_type IS NOT NULL AND delivery_type='parcel' AND batch_ordinal BETWEEN 1 AND batch_size AND batch_size BETWEEN 3 AND 5)
);
ALTER TABLE regal_courier_jobs ADD CONSTRAINT regal_courier_batch_character FOREIGN KEY(batch_id,character_id,delivery_shift_id,batch_size) REFERENCES regal_delivery_batches(batch_id,character_id,shift_id,size) ON DELETE RESTRICT;
ALTER TABLE regal_courier_jobs ADD CONSTRAINT regal_courier_batch_ordinal UNIQUE(batch_id,batch_ordinal);
DROP INDEX regal_courier_one_active;
CREATE UNIQUE INDEX regal_courier_one_active ON regal_courier_jobs(character_id) WHERE state='active' AND batch_id IS NULL;
