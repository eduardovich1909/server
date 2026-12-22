CREATE TABLE regal_cash_balances (
  character_id integer PRIMARY KEY REFERENCES regal_characters(id) ON DELETE RESTRICT,
  amount bigint NOT NULL CHECK(amount BETWEEN 0 AND 9007199254740991)
);

CREATE TABLE regal_cash_ledger (
  operation_key text PRIMARY KEY CHECK(operation_key ~ '^[a-zA-Z0-9_.:-]{1,96}$'),
  character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE RESTRICT,
  source text NOT NULL CHECK(source ~ '^[a-z][a-z0-9_.:-]{0,47}$'),
  delta bigint NOT NULL CHECK(delta BETWEEN -9007199254740991 AND 9007199254740991 AND delta <> 0),
  balance_after bigint NOT NULL CHECK(balance_after BETWEEN 0 AND 9007199254740991),
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX regal_cash_ledger_by_character ON regal_cash_ledger(character_id,recorded_at,operation_key);
