CREATE TABLE regal_bank_transfer_intents (
  operation_key text PRIMARY KEY CHECK(operation_key ~ '^bank:transfer:[a-zA-Z0-9_.:-]{1,86}$'),
  sender_account bigint NOT NULL,
  sender_character integer NOT NULL,
  recipient_account bigint NOT NULL,
  recipient_character integer NOT NULL,
  terms jsonb NOT NULL CHECK(jsonb_typeof(terms)='object'),
  attempt_token text NOT NULL CHECK(attempt_token ~ '^[a-f0-9]{32}$'),
  state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','attempting','settled')),
  settled_key text UNIQUE REFERENCES regal_bank_transfers(operation_key) ON DELETE RESTRICT,
  CHECK((state='settled' AND settled_key IS NOT NULL AND settled_key=operation_key) OR (state<>'settled' AND settled_key IS NULL)),
  CHECK(sender_account<>recipient_account AND sender_character<>recipient_character),
  FOREIGN KEY(sender_account,sender_character) REFERENCES regal_bank_accounts(account_number,character_id) ON DELETE RESTRICT,
  FOREIGN KEY(recipient_account,recipient_character) REFERENCES regal_bank_accounts(account_number,character_id) ON DELETE RESTRICT
);
-- statement
CREATE UNIQUE INDEX regal_bank_transfer_intents_pending ON regal_bank_transfer_intents(sender_account) WHERE state<>'settled';
-- statement
CREATE FUNCTION regal_bank_transfer_intent_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'transfer intent cannot be deleted';
  END IF;
  IF NEW.operation_key IS DISTINCT FROM OLD.operation_key OR
     NEW.sender_account IS DISTINCT FROM OLD.sender_account OR
     NEW.sender_character IS DISTINCT FROM OLD.sender_character OR
     NEW.recipient_account IS DISTINCT FROM OLD.recipient_account OR
     NEW.recipient_character IS DISTINCT FROM OLD.recipient_character OR
     NEW.terms IS DISTINCT FROM OLD.terms OR NEW.attempt_token IS DISTINCT FROM OLD.attempt_token THEN
    RAISE EXCEPTION 'transfer intent terms are immutable';
  END IF;
  IF NOT ((OLD.state='reserved' AND NEW.state='attempting') OR
          (OLD.state='attempting' AND NEW.state='settled')) THEN
    RAISE EXCEPTION 'invalid transfer intent transition';
  END IF;
  IF NEW.state='settled' AND NOT EXISTS (
    SELECT 1 FROM regal_bank_transfers r WHERE r.operation_key=NEW.operation_key
      AND r.sender_account=NEW.sender_account AND r.sender_character=NEW.sender_character
      AND r.recipient_account=NEW.recipient_account AND r.recipient_character=NEW.recipient_character
      AND r.amount::text=NEW.terms->'request'->>'amount' AND r.fee::text=NEW.terms->'request'->>'fee'
  ) THEN
    RAISE EXCEPTION 'transfer intent requires exact receipt';
  END IF;
  RETURN NEW;
END;
$$;
-- statement
CREATE TRIGGER regal_bank_transfer_intent_transition BEFORE UPDATE OR DELETE ON regal_bank_transfer_intents
FOR EACH ROW EXECUTE FUNCTION regal_bank_transfer_intent_transition();
