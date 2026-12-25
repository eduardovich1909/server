ALTER TABLE regal_bank_term_deposits ADD UNIQUE(operation_key,account_number,character_id);
-- statement
CREATE TABLE regal_bank_term_principal_returns (
  operation_key text PRIMARY KEY CHECK(operation_key ~ '^bank:mature:[0-9a-f]{32}$'),
  deposit_key text NOT NULL UNIQUE,
  account_number bigint NOT NULL,
  character_id integer NOT NULL,
  return_tick bigint NOT NULL CHECK(return_tick >= 0),
  principal bigint NOT NULL CHECK(principal BETWEEN 1 AND 9007199254740991),
  interest_estimate numeric NOT NULL CHECK(interest_estimate >= 0 AND interest_estimate=trunc(interest_estimate)),
  bank_after bigint NOT NULL CHECK(bank_after BETWEEN 0 AND 9007199254740991),
  FOREIGN KEY(deposit_key,account_number,character_id)
    REFERENCES regal_bank_term_deposits(operation_key,account_number,character_id) ON DELETE RESTRICT
);
-- statement
CREATE FUNCTION regal_check_term_principal_return() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  d RECORD;
  n numeric;
  den numeric;
  expected numeric;
  rem numeric;
BEGIN
  SELECT * INTO d FROM regal_bank_term_deposits WHERE operation_key=NEW.deposit_key
    AND account_number=NEW.account_number AND character_id=NEW.character_id;
  IF NOT FOUND OR NEW.principal<>d.principal OR NEW.return_tick<d.maturity_tick THEN
    RAISE EXCEPTION 'Term principal return requires exact mature escrow' USING ERRCODE='23514';
  END IF;
  n=d.principal::numeric*d.rate_numerator::numeric;
  den=d.rate_denominator::numeric;
  expected=div(n,den); rem=mod(n,den);
  IF (d.rounding='ceil' AND rem>0) OR (d.rounding='half-up' AND 2*rem>=den) THEN
    expected=expected+1;
  END IF;
  IF NEW.interest_estimate<>expected THEN
    RAISE EXCEPTION 'Term principal return interest evidence mismatch' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
-- statement
CREATE TRIGGER regal_check_term_principal_return BEFORE INSERT ON regal_bank_term_principal_returns
  FOR EACH ROW EXECUTE FUNCTION regal_check_term_principal_return();
-- statement
CREATE TRIGGER regal_guard_term_principal_return BEFORE UPDATE OR DELETE ON regal_bank_term_principal_returns
  FOR EACH ROW EXECUTE FUNCTION regal_guard_term_deposit_history();
