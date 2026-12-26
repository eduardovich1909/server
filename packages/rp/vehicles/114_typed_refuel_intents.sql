CREATE TABLE regal_typed_refuel_intents (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operation_key text NOT NULL UNIQUE CHECK(operation_key ~ '^typedrefuel:station:[0-9a-f]{32}$'),
  owner_id text NOT NULL REFERENCES regal_character_owners(owner_id) ON DELETE RESTRICT,
  character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE RESTRICT,
  vehicle_id bigint NOT NULL,
  model_key text NOT NULL,
  policy_version text NOT NULL,
  fuel_type text NOT NULL CHECK(fuel_type IN ('Regular','Plus','Premium','Diesel')),
  bind_key text NOT NULL REFERENCES regal_vehicle_fuel(liquid_bind_key) ON DELETE RESTRICT,
  station_id text NOT NULL CHECK(station_id ~ '^[a-z][a-z0-9_.:-]{0,47}$'),
  capacity_ml integer NOT NULL CHECK(capacity_ml>0),
  previous_ml integer NOT NULL CHECK(previous_ml>=0),
  quantity_ml integer NOT NULL CHECK(quantity_ml>0 AND previous_ml::bigint+quantity_ml::bigint<=capacity_ml),
  price_per_litre bigint NOT NULL CHECK(price_per_litre BETWEEN 1 AND 9007199254740991),
  cost bigint NOT NULL CHECK(cost BETWEEN 1 AND 9007199254740991),
  previous_balance bigint NOT NULL CHECK(previous_balance BETWEEN cost AND 9007199254740991),
  attempt_token text NOT NULL UNIQUE CHECK(attempt_token ~ '^[0-9a-f]{32}$'),
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','settled','released')),
  settled_key text UNIQUE REFERENCES regal_typed_refuels(operation_key) ON DELETE RESTRICT,
  CHECK(quantity_ml::numeric*price_per_litre::numeric=cost::numeric*1000),
  CHECK((state='settled' AND settled_key IS NOT NULL AND settled_key=operation_key) OR (state<>'settled' AND settled_key IS NULL)),
  FOREIGN KEY(vehicle_id,capacity_ml) REFERENCES regal_vehicle_fuel(vehicle_id,capacity_ml) ON DELETE RESTRICT,
  FOREIGN KEY(vehicle_id,model_key) REFERENCES regal_owned_vehicles(id,model_key) ON DELETE RESTRICT,
  FOREIGN KEY(policy_version,model_key,fuel_type) REFERENCES regal_vehicle_liquid_policy_types(version,model_key,fuel_type) ON DELETE RESTRICT
);
-- statement
CREATE UNIQUE INDEX regal_typed_refuel_pending_actor ON regal_typed_refuel_intents(character_id) WHERE state='pending';
-- statement
CREATE INDEX regal_typed_refuel_intent_history ON regal_typed_refuel_intents(character_id,id DESC);
-- statement
CREATE FUNCTION regal_guard_typed_refuel_intent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.state<>'pending' OR NOT EXISTS (
      SELECT 1 FROM regal_owned_vehicles v JOIN regal_characters ch ON ch.id=v.character_id
      JOIN regal_vehicle_fuel f ON f.vehicle_id=v.id LEFT JOIN regal_cash_balances b ON b.character_id=ch.id
      WHERE v.id=NEW.vehicle_id AND v.model_key=NEW.model_key AND ch.id=NEW.character_id AND ch.owner_id=NEW.owner_id
        AND f.liquid_bind_key=NEW.bind_key AND f.liquid_model=NEW.model_key AND f.liquid_type=NEW.fuel_type
        AND f.liquid_policy_version=NEW.policy_version AND f.capacity_ml=NEW.capacity_ml AND f.remaining_ml=NEW.previous_ml
        AND COALESCE(b.amount,0)=NEW.previous_balance
    ) THEN RAISE EXCEPTION 'Typed refuel intent requires exact owned tank' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Typed refuel intent history is immutable' USING ERRCODE='23514'; END IF;
  IF OLD.state<>'pending' OR NEW.state='pending' OR
    (to_jsonb(OLD)-'state'-'settled_key') IS DISTINCT FROM (to_jsonb(NEW)-'state'-'settled_key')
  THEN RAISE EXCEPTION 'Typed refuel intent terms are immutable' USING ERRCODE='23514'; END IF;
  IF NEW.state='settled' AND NOT EXISTS (
    SELECT 1 FROM regal_typed_refuels r JOIN regal_cash_ledger l ON l.operation_key=r.operation_key AND l.character_id=r.character_id
    WHERE r.operation_key=NEW.operation_key AND r.applied AND r.vehicle_id=NEW.vehicle_id AND r.character_id=NEW.character_id
      AND r.model_key=NEW.model_key AND r.policy_version=NEW.policy_version AND r.fuel_type=NEW.fuel_type AND r.bind_key=NEW.bind_key
      AND r.station_id=NEW.station_id AND r.capacity_ml=NEW.capacity_ml AND r.previous_ml=NEW.previous_ml AND r.quantity_ml=NEW.quantity_ml
      AND r.price_per_litre=NEW.price_per_litre AND r.cost=NEW.cost AND l.source='vehicle:typed-refuel'
      AND l.delta=-NEW.cost AND l.balance_after=NEW.previous_balance-NEW.cost
  ) THEN RAISE EXCEPTION 'Typed refuel intent requires exact applied receipt' USING ERRCODE='23514'; END IF;
  IF NEW.state='released' AND (EXISTS(SELECT 1 FROM regal_typed_refuels WHERE operation_key=NEW.operation_key) OR
    EXISTS(SELECT 1 FROM regal_cash_ledger WHERE operation_key=NEW.operation_key))
  THEN RAISE EXCEPTION 'Typed refuel intent cannot release linked money or fuel' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
-- statement
CREATE TRIGGER regal_typed_refuel_intent_guard BEFORE INSERT OR UPDATE OR DELETE ON regal_typed_refuel_intents
  FOR EACH ROW EXECUTE FUNCTION regal_guard_typed_refuel_intent();
-- statement
CREATE FUNCTION regal_require_typed_refuel_intent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS(
    SELECT 1 FROM regal_typed_refuel_intents i JOIN regal_cash_ledger l ON l.operation_key=NEW.operation_key AND l.character_id=NEW.character_id
    WHERE i.operation_key=NEW.operation_key AND i.state='pending' AND i.vehicle_id=NEW.vehicle_id AND i.character_id=NEW.character_id
      AND i.model_key=NEW.model_key AND i.policy_version=NEW.policy_version AND i.fuel_type=NEW.fuel_type AND i.bind_key=NEW.bind_key
      AND i.station_id=NEW.station_id AND i.capacity_ml=NEW.capacity_ml AND i.previous_ml=NEW.previous_ml AND i.quantity_ml=NEW.quantity_ml
      AND i.price_per_litre=NEW.price_per_litre AND i.cost=NEW.cost AND l.source='vehicle:typed-refuel'
      AND l.delta=-i.cost AND l.balance_after=i.previous_balance-i.cost
  ) THEN RAISE EXCEPTION 'Typed refuel requires exact pending intent' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
-- statement
CREATE TRIGGER regal_require_typed_refuel_intent BEFORE INSERT ON regal_typed_refuels
  FOR EACH ROW EXECUTE FUNCTION regal_require_typed_refuel_intent();
