CREATE TABLE regal_bank_managed_usage (
  account_number bigint PRIMARY KEY,
  usage_scope text NOT NULL,
  period_id text NOT NULL,
  start_tick bigint NOT NULL,
  end_tick bigint NOT NULL,
  baseline_count bigint NOT NULL CHECK(baseline_count >= 0),
  baseline_principal numeric NOT NULL CHECK(baseline_principal >= 0 AND baseline_principal = trunc(baseline_principal)),
  closed_tick bigint,
  closed_count bigint,
  closed_principal numeric,
  CHECK((closed_tick IS NULL AND closed_count IS NULL AND closed_principal IS NULL) OR
    (closed_tick IS NOT NULL AND closed_tick = end_tick AND closed_count IS NOT NULL AND closed_count >= baseline_count
     AND closed_principal IS NOT NULL AND closed_principal >= baseline_principal AND closed_principal = trunc(closed_principal))),
  FOREIGN KEY(account_number,usage_scope,period_id,start_tick,end_tick)
    REFERENCES regal_bank_transfer_usage_periods(account_number,usage_scope,period_id,start_tick,end_tick) ON DELETE RESTRICT
);
-- statement
CREATE FUNCTION regal_lock_managed_transfer_sender() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM regal_bank_accounts WHERE account_number=NEW.sender_account FOR UPDATE;
  RETURN NEW;
END;
$$;
-- statement
CREATE TRIGGER regal_managed_transfer_lock BEFORE INSERT ON regal_bank_transfers
  FOR EACH ROW EXECUTE FUNCTION regal_lock_managed_transfer_sender();
-- statement
CREATE FUNCTION regal_check_managed_transfer_mark() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM regal_bank_managed_usage e WHERE e.account_number=NEW.sender_account AND e.closed_tick IS NULL
    AND NOT EXISTS(SELECT 1 FROM regal_bank_transfer_usage_marks m WHERE m.operation_key=NEW.operation_key
      AND m.account_number=e.account_number AND m.usage_scope=e.usage_scope AND m.period_id=e.period_id
      AND m.start_tick=e.start_tick AND m.end_tick=e.end_tick)) THEN
    RAISE EXCEPTION 'Managed transfer usage requires matching atomic mark' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
-- statement
CREATE CONSTRAINT TRIGGER regal_managed_transfer_mark AFTER INSERT ON regal_bank_transfers
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION regal_check_managed_transfer_mark();
-- statement
CREATE FUNCTION regal_guard_managed_transfer_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM regal_bank_managed_usage e WHERE e.account_number=OLD.sender_account) THEN
    RAISE EXCEPTION 'Managed transfer usage receipts are immutable' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
-- statement
CREATE TRIGGER regal_managed_transfer_receipt BEFORE UPDATE OR DELETE ON regal_bank_transfers
  FOR EACH ROW EXECUTE FUNCTION regal_guard_managed_transfer_receipt();
-- statement
CREATE FUNCTION regal_guard_managed_usage_mark() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF EXISTS(SELECT 1 FROM regal_bank_managed_usage e WHERE e.account_number=NEW.account_number AND e.closed_tick IS NOT NULL
      AND e.usage_scope=NEW.usage_scope AND e.period_id=NEW.period_id) THEN
      RAISE EXCEPTION 'Managed transfer usage period closed' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS(SELECT 1 FROM regal_bank_managed_usage e WHERE e.account_number=OLD.account_number
    AND e.usage_scope=OLD.usage_scope AND e.period_id=OLD.period_id) THEN
    RAISE EXCEPTION 'Managed transfer usage marks are immutable' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
-- statement
CREATE TRIGGER regal_managed_usage_mark_guard BEFORE INSERT OR UPDATE OR DELETE ON regal_bank_transfer_usage_marks
  FOR EACH ROW EXECUTE FUNCTION regal_guard_managed_usage_mark();
-- statement
CREATE FUNCTION regal_guard_managed_usage_enrollment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Managed transfer usage enrollment cannot be deleted' USING ERRCODE='23514';
  END IF;
  IF OLD.closed_tick IS NOT NULL OR NEW.closed_tick IS NULL
    OR NEW.account_number IS DISTINCT FROM OLD.account_number OR NEW.usage_scope IS DISTINCT FROM OLD.usage_scope
    OR NEW.period_id IS DISTINCT FROM OLD.period_id OR NEW.start_tick IS DISTINCT FROM OLD.start_tick
    OR NEW.end_tick IS DISTINCT FROM OLD.end_tick OR NEW.baseline_count IS DISTINCT FROM OLD.baseline_count
    OR NEW.baseline_principal IS DISTINCT FROM OLD.baseline_principal THEN
    RAISE EXCEPTION 'Managed transfer usage enrollment is immutable except closure' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
-- statement
CREATE TRIGGER regal_managed_enrollment_guard BEFORE UPDATE OR DELETE ON regal_bank_managed_usage
  FOR EACH ROW EXECUTE FUNCTION regal_guard_managed_usage_enrollment();
-- statement
CREATE FUNCTION regal_guard_managed_usage_period() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM regal_bank_managed_usage e WHERE e.account_number=OLD.account_number
    AND e.usage_scope=OLD.usage_scope AND e.period_id=OLD.period_id) THEN
    RAISE EXCEPTION 'Managed transfer usage window is immutable' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
-- statement
CREATE TRIGGER regal_managed_period_guard BEFORE UPDATE OR DELETE ON regal_bank_transfer_usage_periods
  FOR EACH ROW EXECUTE FUNCTION regal_guard_managed_usage_period();
