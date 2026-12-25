CREATE TABLE regal_vehicle_liquid_policies (
  version text PRIMARY KEY CHECK(version ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$'),
  manifest text NOT NULL
);
-- statement
CREATE TABLE regal_vehicle_liquid_policy_types (
  version text NOT NULL REFERENCES regal_vehicle_liquid_policies(version) ON DELETE RESTRICT,
  model_key text NOT NULL REFERENCES regal_vehicle_catalog(model_key) ON DELETE RESTRICT,
  fuel_type text NOT NULL CHECK(fuel_type IN ('Regular','Plus','Premium','Diesel')),
  PRIMARY KEY(version,model_key,fuel_type)
);
-- statement
ALTER TABLE regal_owned_vehicles ADD CONSTRAINT regal_owned_vehicle_model_unique UNIQUE(id,model_key);
-- statement
ALTER TABLE regal_vehicle_fuel ADD COLUMN liquid_type text,
  ADD COLUMN liquid_policy_version text,
  ADD COLUMN liquid_model text,
  ADD COLUMN liquid_bind_key text,
  ADD COLUMN liquid_bind_mode text,
  ADD CONSTRAINT regal_liquid_bind_key_unique UNIQUE(liquid_bind_key),
  ADD CONSTRAINT regal_liquid_bind_shape CHECK(
    (liquid_type IS NULL AND liquid_policy_version IS NULL AND liquid_model IS NULL AND liquid_bind_key IS NULL AND liquid_bind_mode IS NULL)
    OR (liquid_type IS NOT NULL AND liquid_policy_version IS NOT NULL AND liquid_model IS NOT NULL AND liquid_bind_key IS NOT NULL AND liquid_bind_mode IS NOT NULL
      AND liquid_type IN ('Regular','Plus','Premium','Diesel')
      AND liquid_bind_mode IN ('new','empty')
      AND liquid_bind_key ~ '^fueltype:[a-zA-Z0-9_.:-]{1,87}$')
  ),
  ADD CONSTRAINT regal_liquid_policy_type_fk FOREIGN KEY(liquid_policy_version,liquid_model,liquid_type)
    REFERENCES regal_vehicle_liquid_policy_types(version,model_key,fuel_type) ON DELETE RESTRICT,
  ADD CONSTRAINT regal_liquid_owned_model_fk FOREIGN KEY(vehicle_id,liquid_model)
    REFERENCES regal_owned_vehicles(id,model_key) ON DELETE RESTRICT;
-- statement
CREATE FUNCTION regal_guard_typed_liquid() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.liquid_type IS NOT NULL THEN
      RAISE EXCEPTION 'Typed liquid deletion is not enabled' USING ERRCODE='23514';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.liquid_type IS NOT NULL THEN
    IF NEW.liquid_type IS DISTINCT FROM OLD.liquid_type
       OR NEW.liquid_policy_version IS DISTINCT FROM OLD.liquid_policy_version
       OR NEW.liquid_model IS DISTINCT FROM OLD.liquid_model
       OR NEW.liquid_bind_key IS DISTINCT FROM OLD.liquid_bind_key
       OR NEW.liquid_bind_mode IS DISTINCT FROM OLD.liquid_bind_mode
       OR NEW.capacity_ml IS DISTINCT FROM OLD.capacity_ml
       OR NEW.initial_ml IS DISTINCT FROM OLD.initial_ml
       OR NEW.remaining_ml > OLD.remaining_ml THEN
      RAISE EXCEPTION 'Typed liquid increase or reassignment is not enabled' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.liquid_type IS NOT NULL THEN
    IF OLD.remaining_ml <> 0 OR NEW.remaining_ml <> 0 OR NEW.liquid_bind_mode <> 'empty'
       OR NEW.capacity_ml IS DISTINCT FROM OLD.capacity_ml OR NEW.initial_ml IS DISTINCT FROM OLD.initial_ml THEN
      RAISE EXCEPTION 'Unknown nonempty liquid cannot be assigned a type' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
-- statement
CREATE TRIGGER regal_typed_liquid_guard BEFORE UPDATE OR DELETE ON regal_vehicle_fuel
  FOR EACH ROW EXECUTE FUNCTION regal_guard_typed_liquid();
