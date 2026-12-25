CREATE TABLE regal_typed_refuels (
  operation_key text PRIMARY KEY REFERENCES regal_cash_ledger(operation_key) ON DELETE RESTRICT
    CHECK(operation_key ~ '^typedrefuel:[a-zA-Z0-9_.:-]{1,84}$'),
  vehicle_id bigint NOT NULL,
  character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE RESTRICT,
  model_key text NOT NULL,
  policy_version text NOT NULL,
  fuel_type text NOT NULL,
  bind_key text NOT NULL REFERENCES regal_vehicle_fuel(liquid_bind_key) ON DELETE RESTRICT,
  station_id text NOT NULL CHECK(station_id ~ '^[a-z][a-z0-9_.:-]{0,47}$'),
  capacity_ml integer NOT NULL CHECK(capacity_ml>0),
  previous_ml integer NOT NULL CHECK(previous_ml>=0),
  quantity_ml integer NOT NULL CHECK(quantity_ml>0),
  remaining_ml integer NOT NULL CHECK(remaining_ml<=capacity_ml AND remaining_ml::bigint=previous_ml::bigint+quantity_ml::bigint),
  price_per_litre bigint NOT NULL CHECK(price_per_litre BETWEEN 1 AND 9007199254740991),
  cost bigint NOT NULL CHECK(cost BETWEEN 1 AND 9007199254740991),
  applied boolean NOT NULL DEFAULT false,
  CHECK(quantity_ml::numeric*price_per_litre::numeric=cost::numeric*1000),
  FOREIGN KEY(vehicle_id,capacity_ml) REFERENCES regal_vehicle_fuel(vehicle_id,capacity_ml) ON DELETE RESTRICT,
  FOREIGN KEY(vehicle_id,model_key) REFERENCES regal_owned_vehicles(id,model_key) ON DELETE RESTRICT,
  FOREIGN KEY(policy_version,model_key,fuel_type) REFERENCES regal_vehicle_liquid_policy_types(version,model_key,fuel_type) ON DELETE RESTRICT
);
-- statement
ALTER TABLE regal_vehicle_fuel ADD COLUMN liquid_last_refuel_key text REFERENCES regal_typed_refuels(operation_key) ON DELETE RESTRICT;
-- statement
CREATE OR REPLACE FUNCTION regal_guard_typed_liquid() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE used_key text;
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
       OR NEW.initial_ml IS DISTINCT FROM OLD.initial_ml THEN
      RAISE EXCEPTION 'Typed liquid reassignment is not enabled' USING ERRCODE='23514';
    END IF;
    IF NEW.remaining_ml > OLD.remaining_ml THEN
      IF NEW.liquid_last_refuel_key IS NULL OR NEW.liquid_last_refuel_key IS NOT DISTINCT FROM OLD.liquid_last_refuel_key THEN
        RAISE EXCEPTION 'Typed liquid increase requires an unused exact receipt' USING ERRCODE='23514';
      END IF;
      UPDATE regal_typed_refuels r SET applied=true
      WHERE r.operation_key=NEW.liquid_last_refuel_key AND NOT r.applied
        AND r.vehicle_id=OLD.vehicle_id AND r.bind_key=OLD.liquid_bind_key
        AND r.model_key=OLD.liquid_model AND r.policy_version=OLD.liquid_policy_version AND r.fuel_type=OLD.liquid_type
        AND r.capacity_ml=OLD.capacity_ml AND r.previous_ml=OLD.remaining_ml AND r.remaining_ml=NEW.remaining_ml
        AND EXISTS (SELECT 1 FROM regal_owned_vehicles v JOIN regal_cash_ledger l ON l.character_id=v.character_id
          WHERE v.id=OLD.vehicle_id AND r.character_id=v.character_id AND l.operation_key=r.operation_key
            AND l.source='vehicle:typed-refuel' AND l.delta=-r.cost)
      RETURNING r.operation_key INTO used_key;
      IF used_key IS NULL THEN
        RAISE EXCEPTION 'Typed liquid increase requires an unused exact receipt' USING ERRCODE='23514';
      END IF;
    ELSIF NEW.liquid_last_refuel_key IS DISTINCT FROM OLD.liquid_last_refuel_key THEN
      RAISE EXCEPTION 'Typed receipt pointer cannot change without increase' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.liquid_type IS NOT NULL THEN
    IF OLD.remaining_ml <> 0 OR NEW.remaining_ml <> 0 OR NEW.liquid_bind_mode <> 'empty'
       OR NEW.capacity_ml IS DISTINCT FROM OLD.capacity_ml OR NEW.initial_ml IS DISTINCT FROM OLD.initial_ml
       OR NEW.liquid_last_refuel_key IS NOT NULL THEN
      RAISE EXCEPTION 'Unknown nonempty liquid cannot be assigned a type' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.liquid_last_refuel_key IS NOT NULL THEN
    RAISE EXCEPTION 'Untyped liquid cannot bind typed receipt' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
-- statement
CREATE FUNCTION regal_guard_typed_refuel_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.applied THEN
      RAISE EXCEPTION 'Typed receipt must start unapplied' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Typed receipt cannot be deleted' USING ERRCODE='23514';
  END IF;
  IF OLD.applied OR NOT NEW.applied OR pg_trigger_depth() < 2
     OR (to_jsonb(OLD)-'applied') IS DISTINCT FROM (to_jsonb(NEW)-'applied') THEN
    RAISE EXCEPTION 'Typed receipt can only be applied by tank guard' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
-- statement
CREATE TRIGGER regal_typed_refuel_receipt_guard BEFORE INSERT OR UPDATE OR DELETE ON regal_typed_refuels
  FOR EACH ROW EXECUTE FUNCTION regal_guard_typed_refuel_receipt();
