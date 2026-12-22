INSERT INTO regal_inventory_catalog(item_key,label) VALUES('delivery_parcel','Запечатанная посылка');
ALTER TABLE regal_courier_jobs ADD CONSTRAINT regal_courier_job_character UNIQUE(job_id,character_id,delivery_shift_id);
ALTER TABLE regal_inventory_slots ADD COLUMN parcel_job_id text, ADD COLUMN parcel_shift_id text;
ALTER TABLE regal_inventory_slots ADD CONSTRAINT regal_inventory_protected_parcel CHECK((item_key='delivery_parcel' AND parcel_job_id IS NOT NULL AND parcel_shift_id IS NOT NULL AND quantity=1) OR (item_key<>'delivery_parcel' AND parcel_job_id IS NULL AND parcel_shift_id IS NULL));
ALTER TABLE regal_inventory_slots ADD CONSTRAINT regal_inventory_parcel_order FOREIGN KEY(parcel_job_id,character_id,parcel_shift_id) REFERENCES regal_courier_jobs(job_id,character_id,delivery_shift_id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX regal_inventory_one_parcel ON regal_inventory_slots(parcel_job_id) WHERE parcel_job_id IS NOT NULL;
ALTER TABLE regal_backpack_slots ADD CONSTRAINT regal_backpack_no_parcels CHECK(item_key<>'delivery_parcel');
ALTER TABLE regal_ground_items ADD CONSTRAINT regal_ground_no_parcels CHECK(item_key<>'delivery_parcel');
ALTER TABLE regal_inventory_grants ADD CONSTRAINT regal_grants_no_parcels CHECK(item_key<>'delivery_parcel');
