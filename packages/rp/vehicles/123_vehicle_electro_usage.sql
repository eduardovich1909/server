-- Append-only accepted consumption observations. No charging/increase path.
CREATE TABLE regal_vehicle_energy_usage (
  vehicle_id bigint NOT NULL REFERENCES regal_vehicle_energy_storage(vehicle_id) ON DELETE RESTRICT,
  revision integer NOT NULL CHECK(revision>0),
  previous_revision integer NOT NULL CHECK(previous_revision>=0 AND previous_revision=revision-1),
  native_revision text NOT NULL CHECK(native_revision ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$'),
  previous_units integer NOT NULL CHECK(previous_units>=0),
  remaining_units integer NOT NULL CHECK(remaining_units>=0 AND remaining_units<=previous_units),
  consumed_units integer NOT NULL CHECK(consumed_units>=0 AND consumed_units=previous_units-remaining_units),
  PRIMARY KEY(vehicle_id,revision),
  UNIQUE(vehicle_id,native_revision)
);
-- statement
CREATE FUNCTION regal_guard_energy_usage_append() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  base_revision text;
  base_units integer;
  observed_revision integer;
  observed_units integer;
BEGIN
  SELECT native_revision,initial_units INTO STRICT base_revision,base_units
    FROM regal_vehicle_energy_storage WHERE vehicle_id=NEW.vehicle_id FOR UPDATE;
  SELECT revision,remaining_units INTO observed_revision,observed_units FROM regal_vehicle_energy_usage
    WHERE vehicle_id=NEW.vehicle_id ORDER BY revision DESC LIMIT 1;
  IF NEW.native_revision=base_revision OR NEW.previous_revision<>COALESCE(observed_revision,0)
    OR NEW.previous_units<>COALESCE(observed_units,base_units) THEN
    RAISE EXCEPTION 'Energy usage chain mismatch' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
-- statement
CREATE TRIGGER regal_energy_usage_append BEFORE INSERT ON regal_vehicle_energy_usage
  FOR EACH ROW EXECUTE FUNCTION regal_guard_energy_usage_append();
-- statement
CREATE TRIGGER regal_energy_usage_immutable BEFORE UPDATE OR DELETE ON regal_vehicle_energy_usage
  FOR EACH ROW EXECUTE FUNCTION regal_guard_electro_immutable();
