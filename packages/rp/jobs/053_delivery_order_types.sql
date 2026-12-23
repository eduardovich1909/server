ALTER TABLE regal_courier_jobs ADD COLUMN delivery_type text;
ALTER TABLE regal_courier_jobs ADD CONSTRAINT regal_courier_delivery_type CHECK(delivery_type IS NULL OR (delivery_shift_id IS NOT NULL AND delivery_type IN ('documents','food','parcel','fragile')));
ALTER TABLE regal_courier_jobs DROP CONSTRAINT regal_courier_jobs_state_check;
ALTER TABLE regal_courier_jobs ADD CONSTRAINT regal_courier_jobs_state_check CHECK(state IN ('active','paid','expired') OR (state='damaged' AND delivery_shift_id IS NOT NULL AND delivery_type IS NOT NULL AND delivery_type='fragile'));
