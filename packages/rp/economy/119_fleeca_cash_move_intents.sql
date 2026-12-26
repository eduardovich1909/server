CREATE TABLE regal_bank_cash_move_intents (
  operation_key text PRIMARY KEY CHECK(operation_key ~ '^bank:cash:[a-zA-Z0-9_.:-]{1,86}$'),
  account_number bigint NOT NULL,
  character_id integer NOT NULL,
  kind text NOT NULL CHECK(kind IN ('deposit','withdraw')),
  amount bigint NOT NULL CHECK(amount BETWEEN 1 AND 9007199254740991),
  terms jsonb NOT NULL CHECK(jsonb_typeof(terms)='object' AND terms ?& ARRAY['fee','operationKey','accountNumber','characterId','kind','amount'] AND
    terms->>'fee'='0' AND terms->>'operationKey'=operation_key AND terms->>'accountNumber'=account_number::text AND
    terms->>'characterId'=character_id::text AND terms->>'kind'=kind AND terms->>'amount'=amount::text),
  attempt_token text NOT NULL CHECK(attempt_token ~ '^[a-f0-9]{32}$'),
  settled_key text UNIQUE REFERENCES regal_bank_ledger(operation_key) ON DELETE RESTRICT,
  CHECK(settled_key IS NULL OR settled_key=operation_key),
  FOREIGN KEY(account_number,character_id) REFERENCES regal_bank_accounts(account_number,character_id) ON DELETE RESTRICT
);
-- statement
CREATE UNIQUE INDEX regal_bank_cash_move_intents_pending ON regal_bank_cash_move_intents(account_number) WHERE settled_key IS NULL;
-- statement
CREATE FUNCTION regal_bank_cash_move_intent_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'cash move intent cannot be deleted'; END IF;
  IF OLD.operation_key IS DISTINCT FROM NEW.operation_key OR OLD.account_number IS DISTINCT FROM NEW.account_number OR
    OLD.character_id IS DISTINCT FROM NEW.character_id OR OLD.kind IS DISTINCT FROM NEW.kind OR
    OLD.amount IS DISTINCT FROM NEW.amount OR OLD.terms IS DISTINCT FROM NEW.terms OR OLD.attempt_token IS DISTINCT FROM NEW.attempt_token OR
    OLD.settled_key IS NOT NULL OR NEW.settled_key IS NULL THEN RAISE EXCEPTION 'cash move intent immutable'; END IF;
  IF NOT EXISTS(SELECT 1 FROM regal_bank_ledger b JOIN regal_cash_ledger l ON l.operation_key=b.operation_key AND l.character_id=b.character_id
    WHERE b.operation_key=NEW.operation_key AND b.account_number=NEW.account_number AND b.character_id=NEW.character_id
      AND b.kind=NEW.kind AND b.amount=NEW.amount AND l.source='bank:'||b.kind
      AND l.delta=CASE WHEN b.kind='deposit' THEN -b.amount ELSE b.amount END) THEN RAISE EXCEPTION 'cash move intent requires exact linked receipt'; END IF;
  RETURN NEW;
END;
$$;
-- statement
CREATE TRIGGER regal_bank_cash_move_intent_transition BEFORE UPDATE OR DELETE ON regal_bank_cash_move_intents
FOR EACH ROW EXECUTE FUNCTION regal_bank_cash_move_intent_transition();
