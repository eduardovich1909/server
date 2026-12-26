-- Explicit energy-only storage. No native capacity, unit, price or location defaults.
LOCK TABLE regal_vehicle_fuel IN SHARE ROW EXCLUSIVE MODE;
-- statement
CREATE TABLE regal_vehicle_storage_kinds (
  vehicle_id bigint PRIMARY KEY REFERENCES regal_owned_vehicles(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK(kind IN ('liquid-ml','energy'))
);
-- statement
INSERT INTO regal_vehicle_storage_kinds(vehicle_id,kind) SELECT vehicle_id,'liquid-ml' FROM regal_vehicle_fuel;
-- statement
ALTER TABLE regal_owned_vehicles ADD CONSTRAINT regal_electro_owned_scope UNIQUE(id,character_id,model_key);
-- statement
CREATE TABLE regal_electro_policies (
  version text PRIMARY KEY CHECK(version ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$'),
  digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
  manifest text NOT NULL,
  UNIQUE(version,digest)
);
-- statement
CREATE TABLE regal_electro_models (
  version text NOT NULL REFERENCES regal_electro_policies(version),
  model_key text NOT NULL REFERENCES regal_vehicle_catalog(model_key),
  unit text NOT NULL,
  tariff_unit text NOT NULL,
  units_per_tariff_unit integer NOT NULL CHECK(units_per_tariff_unit>0),
  capacity_units integer NOT NULL CHECK(capacity_units>0),
  PRIMARY KEY(version,model_key),
  UNIQUE(version,model_key,unit,tariff_unit,units_per_tariff_unit,capacity_units)
);
-- statement
CREATE TABLE regal_vehicle_energy_storage (
  vehicle_id bigint PRIMARY KEY,
  character_id integer NOT NULL,
  model_key text NOT NULL,
  policy_version text NOT NULL,
  policy_digest text NOT NULL,
  unit text NOT NULL,
  tariff_unit text NOT NULL,
  units_per_tariff_unit integer NOT NULL CHECK(units_per_tariff_unit>0),
  capacity_units integer NOT NULL CHECK(capacity_units>0),
  initial_units integer NOT NULL CHECK(initial_units BETWEEN 0 AND capacity_units),
  native_revision text NOT NULL CHECK(native_revision ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$'),
  FOREIGN KEY(vehicle_id,character_id,model_key) REFERENCES regal_owned_vehicles(id,character_id,model_key) ON DELETE RESTRICT,
  FOREIGN KEY(policy_version,policy_digest) REFERENCES regal_electro_policies(version,digest),
  FOREIGN KEY(policy_version,model_key,unit,tariff_unit,units_per_tariff_unit,capacity_units)
    REFERENCES regal_electro_models(version,model_key,unit,tariff_unit,units_per_tariff_unit,capacity_units)
);
-- statement
CREATE FUNCTION regal_guard_storage_kind() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO regal_vehicle_storage_kinds(vehicle_id,kind) VALUES(NEW.vehicle_id,TG_ARGV[0])
    ON CONFLICT(vehicle_id) DO NOTHING;
  IF NOT EXISTS(SELECT 1 FROM regal_vehicle_storage_kinds WHERE vehicle_id=NEW.vehicle_id AND kind=TG_ARGV[0]) THEN
    RAISE EXCEPTION 'Vehicle storage kind conflict' USING ERRCODE='23514', CONSTRAINT='regal_storage_kind_conflict';
  END IF;
  RETURN NEW;
END;
$$;
-- statement
CREATE TRIGGER regal_liquid_storage_kind BEFORE INSERT OR UPDATE OF vehicle_id ON regal_vehicle_fuel
  FOR EACH ROW EXECUTE FUNCTION regal_guard_storage_kind('liquid-ml');
-- statement
CREATE TRIGGER regal_energy_storage_kind BEFORE INSERT ON regal_vehicle_energy_storage
  FOR EACH ROW EXECUTE FUNCTION regal_guard_storage_kind('energy');
-- statement
CREATE FUNCTION regal_guard_electro_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Energy/storage policy history is immutable' USING ERRCODE='23514';
END;
$$;
-- statement
CREATE TRIGGER regal_storage_kind_immutable BEFORE UPDATE OR DELETE ON regal_vehicle_storage_kinds
  FOR EACH ROW EXECUTE FUNCTION regal_guard_electro_immutable();
-- statement
CREATE TRIGGER regal_electro_policy_immutable BEFORE UPDATE OR DELETE ON regal_electro_policies
  FOR EACH ROW EXECUTE FUNCTION regal_guard_electro_immutable();
-- statement
CREATE TRIGGER regal_electro_model_immutable BEFORE UPDATE OR DELETE ON regal_electro_models
  FOR EACH ROW EXECUTE FUNCTION regal_guard_electro_immutable();
-- statement
CREATE TRIGGER regal_energy_storage_immutable BEFORE UPDATE OR DELETE ON regal_vehicle_energy_storage
  FOR EACH ROW EXECUTE FUNCTION regal_guard_electro_immutable();
