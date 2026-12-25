CREATE TABLE regal_bank_transfers (
  operation_key text PRIMARY KEY CHECK(operation_key ~ '^bank:transfer:[a-zA-Z0-9_.:-]{1,86}$'),
  sender_account bigint NOT NULL,
  sender_character integer NOT NULL,
  recipient_account bigint NOT NULL,
  recipient_character integer NOT NULL,
  recipient_name text NOT NULL CHECK(length(recipient_name) BETWEEN 1 AND 128),
  amount bigint NOT NULL CHECK(amount BETWEEN 1 AND 9007199254740991),
  fee bigint NOT NULL CHECK(fee BETWEEN 0 AND 9007199254740991),
  sender_after bigint NOT NULL CHECK(sender_after BETWEEN 0 AND 9007199254740991),
  recipient_after bigint NOT NULL CHECK(recipient_after BETWEEN 0 AND 9007199254740991),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CHECK(sender_account <> recipient_account AND sender_character <> recipient_character),
  CHECK(amount + fee <= 9007199254740991),
  FOREIGN KEY(sender_account,sender_character) REFERENCES regal_bank_accounts(account_number,character_id) ON DELETE RESTRICT,
  FOREIGN KEY(recipient_account,recipient_character) REFERENCES regal_bank_accounts(account_number,character_id) ON DELETE RESTRICT
);

CREATE INDEX regal_bank_transfers_sender ON regal_bank_transfers(sender_account,recorded_at,operation_key);
CREATE INDEX regal_bank_transfers_recipient ON regal_bank_transfers(recipient_account,recorded_at,operation_key);
