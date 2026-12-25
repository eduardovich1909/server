CREATE TABLE regal_bank_term_deposit_policies (
  version text PRIMARY KEY CHECK(version ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,47}$'),
  time_basis text NOT NULL CHECK(time_basis ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,47}$'),
  manifest text NOT NULL,
  UNIQUE(version,time_basis)
);
-- statement
CREATE TABLE regal_bank_term_deposits (
  operation_key text PRIMARY KEY CHECK(operation_key ~ '^bank:term:[0-9a-f]{32}$'),
  account_number bigint NOT NULL,
  character_id integer NOT NULL,
  policy_version text NOT NULL,
  time_basis text NOT NULL,
  tier text NOT NULL CHECK(tier IN ('start','growth','capital')),
  principal bigint NOT NULL CHECK(principal BETWEEN 1 AND 9007199254740991),
  start_tick bigint NOT NULL CHECK(start_tick >= 0),
  maturity_tick bigint NOT NULL CHECK(maturity_tick > start_tick),
  duration_ticks bigint NOT NULL CHECK(duration_ticks > 0 AND maturity_tick-start_tick=duration_ticks),
  rate_numerator bigint NOT NULL CHECK(rate_numerator BETWEEN 1 AND 9007199254740991),
  rate_denominator bigint NOT NULL CHECK(rate_denominator BETWEEN 1 AND 9007199254740991),
  rate_basis text NOT NULL CHECK(rate_basis='simple-at-maturity'),
  rounding text NOT NULL CHECK(rounding IN ('floor','ceil','half-up')),
  bank_after bigint NOT NULL CHECK(bank_after BETWEEN 0 AND 9007199254740991),
  FOREIGN KEY(account_number,character_id) REFERENCES regal_bank_accounts(account_number,character_id) ON DELETE RESTRICT,
  FOREIGN KEY(policy_version,time_basis) REFERENCES regal_bank_term_deposit_policies(version,time_basis) ON DELETE RESTRICT
);
-- statement
CREATE INDEX regal_bank_term_deposits_account ON regal_bank_term_deposits(account_number,operation_key);
-- statement
CREATE FUNCTION regal_guard_term_deposit_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Term deposit receipt and policy history are immutable' USING ERRCODE='23514';
END;
$$;
-- statement
CREATE TRIGGER regal_guard_term_deposit_receipt BEFORE UPDATE OR DELETE ON regal_bank_term_deposits
  FOR EACH ROW EXECUTE FUNCTION regal_guard_term_deposit_history();
-- statement
CREATE TRIGGER regal_guard_term_deposit_policy BEFORE UPDATE OR DELETE ON regal_bank_term_deposit_policies
  FOR EACH ROW EXECUTE FUNCTION regal_guard_term_deposit_history();
