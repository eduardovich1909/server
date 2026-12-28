-- Closed settlement boundary. A pending intent is not a debit or entitlement.
CREATE TABLE regal_customs_install_intents (
  order_key text PRIMARY KEY CHECK(order_key ~ '^[0-9a-f]{32}$'),
  vehicle_id bigint NOT NULL,
  character_id integer NOT NULL,
  model_key text NOT NULL,
  catalog_version text NOT NULL,
  catalog_digest text NOT NULL,
  before_revision bigint NOT NULL CHECK(before_revision > 0),
  slot_key text NOT NULL CHECK(slot_key ~ '^[a-z][a-z0-9_-]{0,31}$'),
  before_option text NOT NULL CHECK(before_option ~ '^[a-z][a-z0-9_-]{0,31}$'),
  target_option text NOT NULL CHECK(target_option ~ '^[a-z][a-z0-9_-]{0,31}$' AND target_option<>before_option),
  price bigint NOT NULL CHECK(price BETWEEN 1 AND 9007199254740991),
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','paid','cancelled')),
  after_revision bigint,
  balance_after bigint,
  charge_key text REFERENCES regal_cash_ledger(operation_key) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  CHECK((state='pending' AND after_revision IS NULL AND balance_after IS NULL AND charge_key IS NULL AND settled_at IS NULL)
    OR (state='paid' AND after_revision IS NOT NULL AND after_revision=before_revision+1 AND balance_after IS NOT NULL AND balance_after BETWEEN 0 AND 9007199254740991 AND charge_key IS NOT NULL AND charge_key='customs:install:'||order_key AND settled_at IS NOT NULL)
    OR (state='cancelled' AND after_revision IS NOT NULL AND after_revision>=before_revision AND balance_after IS NULL AND charge_key IS NULL AND settled_at IS NOT NULL)),
  FOREIGN KEY(vehicle_id,character_id,model_key) REFERENCES regal_owned_vehicles(id,character_id,model_key) ON DELETE RESTRICT,
  FOREIGN KEY(vehicle_id,before_revision,catalog_version,catalog_digest) REFERENCES regal_customs_observations(vehicle_id,revision,catalog_version,catalog_digest) ON DELETE RESTRICT,
  FOREIGN KEY(vehicle_id,after_revision,catalog_version,catalog_digest) REFERENCES regal_customs_observations(vehicle_id,revision,catalog_version,catalog_digest) ON DELETE RESTRICT
);
-- statement
CREATE UNIQUE INDEX regal_customs_one_pending_character ON regal_customs_install_intents(character_id) WHERE state='pending';
-- statement
CREATE UNIQUE INDEX regal_customs_one_pending_vehicle ON regal_customs_install_intents(vehicle_id) WHERE state='pending';
-- statement
CREATE FUNCTION regal_guard_customs_install_intent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.state<>'pending' THEN
   RAISE EXCEPTION 'Customs settlement must start pending' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='DELETE' THEN
  RAISE EXCEPTION 'Customs settlement history is immutable' USING ERRCODE='23514';
 END IF;
 IF OLD.state<>'pending' OR NEW.state NOT IN ('paid','cancelled')
   OR ROW(NEW.order_key,NEW.vehicle_id,NEW.character_id,NEW.model_key,NEW.catalog_version,NEW.catalog_digest,
     NEW.before_revision,NEW.slot_key,NEW.before_option,NEW.target_option,NEW.price,NEW.created_at)
   IS DISTINCT FROM ROW(OLD.order_key,OLD.vehicle_id,OLD.character_id,OLD.model_key,OLD.catalog_version,OLD.catalog_digest,
     OLD.before_revision,OLD.slot_key,OLD.before_option,OLD.target_option,OLD.price,OLD.created_at) THEN
  RAISE EXCEPTION 'Customs settlement terms are immutable' USING ERRCODE='23514';
 END IF;
 IF NEW.state='paid' AND NOT EXISTS(SELECT 1 FROM regal_cash_ledger l
    WHERE l.operation_key=NEW.charge_key AND l.character_id=NEW.character_id
    AND l.source='vehicle:customs' AND l.delta=-NEW.price AND l.balance_after=NEW.balance_after) THEN
  RAISE EXCEPTION 'Customs settlement requires exact charge' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
-- statement
CREATE TRIGGER regal_customs_install_immutable BEFORE INSERT OR UPDATE OR DELETE ON regal_customs_install_intents
 FOR EACH ROW EXECUTE FUNCTION regal_guard_customs_install_intent();
