CREATE TABLE regal_bank_opening_intents (
  operation_key text PRIMARY KEY CHECK(operation_key ~ '^bank:open:[0-9a-f]{32}$'),
  character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE RESTRICT,
  branch_id text NOT NULL CHECK(branch_id ~ '^[a-z][a-z0-9_.:-]{0,47}$'),
  tariff text NOT NULL CHECK(tariff IN ('standard','premium','luxury')),
  policy_version text NOT NULL CHECK(policy_version ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,47}$'),
  initial_fee bigint NOT NULL CHECK(initial_fee BETWEEN 1 AND 9007199254740991),
  attempt_token text NOT NULL UNIQUE CHECK(attempt_token ~ '^[0-9a-f]{32}$'),
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','settled','released')),
  settled_key text REFERENCES regal_bank_card_openings(operation_key) ON DELETE RESTRICT,
  CHECK((state='settled' AND settled_key IS NOT NULL AND settled_key=operation_key)
    OR (state<>'settled' AND settled_key IS NULL))
);
-- statement
CREATE UNIQUE INDEX regal_bank_opening_intent_pending ON regal_bank_opening_intents(character_id) WHERE state='pending';

-- statement
CREATE FUNCTION regal_guard_opening_intent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Opening intent history is immutable' USING ERRCODE='23514'; END IF;
  IF OLD.state<>'pending' OR NEW.state='pending'
    OR NEW.operation_key IS DISTINCT FROM OLD.operation_key OR NEW.character_id IS DISTINCT FROM OLD.character_id
    OR NEW.branch_id IS DISTINCT FROM OLD.branch_id OR NEW.tariff IS DISTINCT FROM OLD.tariff
    OR NEW.policy_version IS DISTINCT FROM OLD.policy_version OR NEW.initial_fee IS DISTINCT FROM OLD.initial_fee
    OR NEW.attempt_token IS DISTINCT FROM OLD.attempt_token THEN
    RAISE EXCEPTION 'Opening intent terms are immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.state='settled' AND NOT EXISTS(
    SELECT 1 FROM regal_bank_card_openings i JOIN regal_bank_accounts a
      ON a.account_number=i.account_number AND a.character_id=i.character_id AND a.opening_key=i.operation_key
    JOIN regal_cash_ledger l ON l.operation_key=i.operation_key AND l.character_id=i.character_id
      AND l.source='bank:open' AND l.delta=-i.initial_fee
    WHERE i.operation_key=NEW.operation_key AND i.character_id=NEW.character_id AND a.branch_id=NEW.branch_id
      AND i.tariff=NEW.tariff AND i.policy_version=NEW.policy_version AND i.initial_fee=NEW.initial_fee
  ) THEN
    RAISE EXCEPTION 'Opening intent settlement requires exact paid receipt' USING ERRCODE='23514';
  END IF;
  IF NEW.state='released' AND (EXISTS(SELECT 1 FROM regal_bank_accounts WHERE opening_key=NEW.operation_key)
    OR EXISTS(SELECT 1 FROM regal_cash_ledger WHERE operation_key=NEW.operation_key)) THEN
    RAISE EXCEPTION 'Opening intent cannot release with linked money or account' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
-- statement
CREATE TRIGGER regal_opening_intent_guard BEFORE UPDATE OR DELETE ON regal_bank_opening_intents
  FOR EACH ROW EXECUTE FUNCTION regal_guard_opening_intent();
