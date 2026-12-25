CREATE TABLE regal_bank_card_openings (
  operation_key text PRIMARY KEY REFERENCES regal_cash_ledger(operation_key) ON DELETE RESTRICT
    REFERENCES regal_bank_accounts(opening_key) ON DELETE RESTRICT,
  account_number bigint NOT NULL UNIQUE,
  character_id integer NOT NULL UNIQUE,
  tariff text NOT NULL CHECK(tariff IN ('standard','premium','luxury')),
  policy_version text NOT NULL CHECK(policy_version ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,47}$'),
  initial_fee bigint NOT NULL CHECK(initial_fee BETWEEN 1 AND 9007199254740991),
  issued_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(account_number,character_id) REFERENCES regal_bank_accounts(account_number,character_id) ON DELETE RESTRICT
);
