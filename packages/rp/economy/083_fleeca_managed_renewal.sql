ALTER TABLE regal_bank_managed_usage DROP CONSTRAINT regal_bank_managed_usage_pkey,
  ADD COLUMN predecessor_period_id text,
  ADD PRIMARY KEY(account_number,usage_scope,period_id),
  ADD CONSTRAINT regal_managed_predecessor_fk FOREIGN KEY(account_number,usage_scope,predecessor_period_id)
    REFERENCES regal_bank_managed_usage(account_number,usage_scope,period_id) ON DELETE RESTRICT,
  ADD CONSTRAINT regal_managed_predecessor_distinct CHECK(predecessor_period_id IS NULL OR predecessor_period_id <> period_id);
-- statement
CREATE UNIQUE INDEX regal_managed_single_active ON regal_bank_managed_usage(account_number) WHERE closed_tick IS NULL;
-- statement
CREATE UNIQUE INDEX regal_managed_single_root ON regal_bank_managed_usage(account_number) WHERE predecessor_period_id IS NULL;
-- statement
CREATE UNIQUE INDEX regal_managed_single_successor ON regal_bank_managed_usage(account_number,usage_scope,predecessor_period_id) WHERE predecessor_period_id IS NOT NULL;
-- statement
CREATE FUNCTION regal_check_managed_renewal_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  prior RECORD;
  next_basis text;
  count_now bigint;
  principal_now numeric;
  prior_marks_count bigint;
  prior_marks_principal numeric;
BEGIN
  PERFORM 1 FROM regal_bank_accounts WHERE account_number=NEW.account_number FOR UPDATE;
  SELECT e.*, p.time_basis INTO prior FROM regal_bank_managed_usage e
    JOIN regal_bank_transfer_usage_periods p USING(account_number,usage_scope,period_id,start_tick,end_tick)
    WHERE e.account_number=NEW.account_number ORDER BY e.start_tick DESC LIMIT 1;
  IF FOUND THEN
    SELECT p.time_basis INTO next_basis FROM regal_bank_transfer_usage_periods p
      WHERE p.account_number=NEW.account_number AND p.usage_scope=NEW.usage_scope AND p.period_id=NEW.period_id;
    IF NEW.predecessor_period_id IS DISTINCT FROM prior.period_id OR NEW.usage_scope IS DISTINCT FROM prior.usage_scope
      OR prior.closed_tick IS NULL OR NEW.start_tick IS DISTINCT FROM prior.end_tick
      OR next_basis IS DISTINCT FROM prior.time_basis THEN
      RAISE EXCEPTION 'Managed usage renewal requires exact closed predecessor and adjacent same-basis window' USING ERRCODE='23514';
    END IF;
    SELECT count(*),COALESCE(sum(r.amount),0) INTO prior_marks_count,prior_marks_principal
      FROM regal_bank_transfer_usage_marks m JOIN regal_bank_transfers r
      ON r.operation_key=m.operation_key AND r.sender_account=m.account_number
      WHERE m.account_number=prior.account_number AND m.usage_scope=prior.usage_scope AND m.period_id=prior.period_id;
    IF prior.closed_count-prior.baseline_count<>prior_marks_count OR prior.closed_principal-prior.baseline_principal<>prior_marks_principal THEN
      RAISE EXCEPTION 'Managed usage renewal predecessor coverage mismatch' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.predecessor_period_id IS NOT NULL THEN
    RAISE EXCEPTION 'Managed usage renewal predecessor missing' USING ERRCODE='23514';
  END IF;
  IF NEW.closed_tick IS NOT NULL OR EXISTS(SELECT 1 FROM regal_bank_transfer_usage_marks m
    WHERE m.account_number=NEW.account_number AND m.usage_scope=NEW.usage_scope AND m.period_id=NEW.period_id) THEN
    RAISE EXCEPTION 'Managed usage renewal cannot adopt historical marks' USING ERRCODE='23514';
  END IF;
  SELECT count(*),COALESCE(sum(amount),0) INTO count_now,principal_now FROM regal_bank_transfers WHERE sender_account=NEW.account_number;
  IF NEW.baseline_count IS DISTINCT FROM count_now OR NEW.baseline_principal IS DISTINCT FROM principal_now THEN
    RAISE EXCEPTION 'Managed usage renewal baseline mismatch' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
-- statement
CREATE TRIGGER regal_managed_renewal_insert_guard BEFORE INSERT ON regal_bank_managed_usage
  FOR EACH ROW EXECUTE FUNCTION regal_check_managed_renewal_insert();
-- statement
CREATE OR REPLACE FUNCTION regal_guard_managed_usage_enrollment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Managed transfer usage enrollment cannot be deleted' USING ERRCODE='23514';
  END IF;
  IF OLD.closed_tick IS NOT NULL OR NEW.closed_tick IS NULL
    OR NEW.account_number IS DISTINCT FROM OLD.account_number OR NEW.usage_scope IS DISTINCT FROM OLD.usage_scope
    OR NEW.period_id IS DISTINCT FROM OLD.period_id OR NEW.start_tick IS DISTINCT FROM OLD.start_tick
    OR NEW.end_tick IS DISTINCT FROM OLD.end_tick OR NEW.baseline_count IS DISTINCT FROM OLD.baseline_count
    OR NEW.baseline_principal IS DISTINCT FROM OLD.baseline_principal OR NEW.predecessor_period_id IS DISTINCT FROM OLD.predecessor_period_id THEN
    RAISE EXCEPTION 'Managed transfer usage enrollment is immutable except closure' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
