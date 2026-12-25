CREATE TABLE regal_bank_billing_policies (
  version text PRIMARY KEY CHECK(version ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,47}$'),
  time_basis text NOT NULL CHECK(time_basis ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,47}$'),
  standard_fee bigint NOT NULL CHECK(standard_fee BETWEEN 1 AND 9007199254740991),
  premium_fee bigint NOT NULL CHECK(premium_fee BETWEEN 1 AND 9007199254740991),
  luxury_fee bigint NOT NULL CHECK(luxury_fee BETWEEN 1 AND 9007199254740991),
  UNIQUE(version,time_basis)
);
CREATE TABLE regal_bank_card_periods (
  account_number bigint NOT NULL REFERENCES regal_bank_card_openings(account_number) ON DELETE RESTRICT,
  period_id text NOT NULL CHECK(period_id ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,47}$'),
  policy_version text NOT NULL,
  time_basis text NOT NULL,
  start_tick bigint NOT NULL CHECK(start_tick >= 0),
  end_tick bigint NOT NULL CHECK(end_tick > start_tick),
  recorded_tick bigint NOT NULL CHECK(recorded_tick >= start_tick AND recorded_tick < end_tick),
  PRIMARY KEY(account_number,period_id),
  UNIQUE(account_number,start_tick),
  FOREIGN KEY(policy_version,time_basis) REFERENCES regal_bank_billing_policies(version,time_basis) ON DELETE RESTRICT
);
