ALTER TABLE regal_bank_transfers ADD UNIQUE(operation_key,sender_account);
CREATE TABLE regal_bank_transfer_usage_periods (
  account_number bigint NOT NULL REFERENCES regal_bank_accounts(account_number) ON DELETE RESTRICT,
  usage_scope text NOT NULL CHECK(usage_scope ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,47}$'),
  period_id text NOT NULL CHECK(period_id ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,47}$'),
  policy_version text NOT NULL CHECK(policy_version ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,47}$'),
  time_basis text NOT NULL CHECK(time_basis ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,47}$'),
  start_tick bigint NOT NULL CHECK(start_tick >= 0),
  end_tick bigint NOT NULL CHECK(end_tick > start_tick),
  PRIMARY KEY(account_number,usage_scope,period_id),
  UNIQUE(account_number,usage_scope,start_tick),
  UNIQUE(account_number,usage_scope,period_id,start_tick,end_tick)
);
CREATE TABLE regal_bank_transfer_usage_marks (
  operation_key text PRIMARY KEY,
  account_number bigint NOT NULL,
  usage_scope text NOT NULL,
  period_id text NOT NULL,
  start_tick bigint NOT NULL,
  end_tick bigint NOT NULL,
  observed_tick bigint NOT NULL CHECK(observed_tick >= start_tick AND observed_tick < end_tick),
  FOREIGN KEY(operation_key,account_number) REFERENCES regal_bank_transfers(operation_key,sender_account) ON DELETE RESTRICT,
  FOREIGN KEY(account_number,usage_scope,period_id,start_tick,end_tick)
    REFERENCES regal_bank_transfer_usage_periods(account_number,usage_scope,period_id,start_tick,end_tick) ON DELETE RESTRICT
);
CREATE INDEX regal_bank_transfer_usage_period_marks ON regal_bank_transfer_usage_marks(account_number,usage_scope,period_id,observed_tick);
