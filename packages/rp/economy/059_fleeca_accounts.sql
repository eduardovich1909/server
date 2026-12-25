CREATE TABLE regal_bank_counter (
  singleton boolean PRIMARY KEY CHECK(singleton),
  last_number bigint NOT NULL CHECK(last_number >= 0)
);

INSERT INTO regal_bank_counter(singleton,last_number) VALUES(true,0);

CREATE TABLE regal_bank_accounts (
  account_number bigint PRIMARY KEY CHECK(account_number > 0),
  character_id integer NOT NULL UNIQUE REFERENCES regal_characters(id) ON DELETE RESTRICT,
  opening_key text NOT NULL UNIQUE CHECK(opening_key ~ '^bank:open:[a-zA-Z0-9_.:-]{1,86}$'),
  branch_id text NOT NULL CHECK(branch_id ~ '^[a-z][a-z0-9_.:-]{0,47}$'),
  balance bigint NOT NULL DEFAULT 0 CHECK(balance BETWEEN 0 AND 9007199254740991),
  opened_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(account_number,character_id)
);

CREATE TABLE regal_bank_ledger (
  operation_key text PRIMARY KEY REFERENCES regal_cash_ledger(operation_key) ON DELETE RESTRICT
    CHECK(operation_key ~ '^bank:cash:[a-zA-Z0-9_.:-]{1,86}$'),
  account_number bigint NOT NULL,
  character_id integer NOT NULL,
  kind text NOT NULL CHECK(kind IN ('deposit','withdraw')),
  amount bigint NOT NULL CHECK(amount BETWEEN 1 AND 9007199254740991),
  bank_after bigint NOT NULL CHECK(bank_after BETWEEN 0 AND 9007199254740991),
  FOREIGN KEY(account_number,character_id) REFERENCES regal_bank_accounts(account_number,character_id) ON DELETE RESTRICT,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX regal_bank_ledger_by_account ON regal_bank_ledger(account_number,recorded_at,operation_key);
