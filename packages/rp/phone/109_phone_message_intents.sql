CREATE TABLE regal_phone_message_intents (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operation_key text NOT NULL UNIQUE CHECK (operation_key ~ '^message:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  owner_id text NOT NULL REFERENCES regal_character_owners(owner_id),
  character_id integer NOT NULL REFERENCES regal_characters(id),
  sender_phone_id text NOT NULL REFERENCES regal_phone_identities(phone_id),
  recipient_phone_id text NOT NULL REFERENCES regal_phone_identities(phone_id),
  body text NOT NULL CHECK (octet_length(body) BETWEEN 1 AND 2048),
  source text NOT NULL CHECK (source IN ('thread','contact')),
  attempt_token text NOT NULL UNIQUE CHECK (attempt_token ~ '^[0-9a-f]{32}$'),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','settled','released')),
  settled_message_id bigint UNIQUE REFERENCES regal_phone_messages(id),
  CHECK (sender_phone_id<>recipient_phone_id),
  CHECK ((state='settled')=(settled_message_id IS NOT NULL))
);
-- statement
CREATE UNIQUE INDEX regal_phone_message_intent_pending ON regal_phone_message_intents(sender_phone_id) WHERE state='pending';
-- statement
CREATE INDEX regal_phone_message_intent_history ON regal_phone_message_intents(sender_phone_id,recipient_phone_id,id DESC);
-- statement
CREATE FUNCTION regal_guard_phone_message_intent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.state<>'pending' OR NOT EXISTS (
      SELECT 1 FROM regal_phone_identities p JOIN regal_characters ch ON ch.id=p.character_id
      WHERE p.phone_id=NEW.sender_phone_id AND ch.id=NEW.character_id AND ch.owner_id=NEW.owner_id
    ) THEN RAISE EXCEPTION 'Message intent requires issued owner' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Message intent history is immutable' USING ERRCODE='23514'; END IF;
  IF OLD.state<>'pending' OR NEW.state='pending'
    OR NEW.id IS DISTINCT FROM OLD.id OR NEW.operation_key IS DISTINCT FROM OLD.operation_key
    OR NEW.owner_id IS DISTINCT FROM OLD.owner_id OR NEW.character_id IS DISTINCT FROM OLD.character_id
    OR NEW.sender_phone_id IS DISTINCT FROM OLD.sender_phone_id OR NEW.recipient_phone_id IS DISTINCT FROM OLD.recipient_phone_id
    OR NEW.body IS DISTINCT FROM OLD.body OR NEW.source IS DISTINCT FROM OLD.source OR NEW.attempt_token IS DISTINCT FROM OLD.attempt_token
  THEN RAISE EXCEPTION 'Message intent terms are immutable' USING ERRCODE='23514'; END IF;
  IF NEW.state='settled' AND NOT EXISTS (
    SELECT 1 FROM regal_phone_messages m WHERE m.id=NEW.settled_message_id AND m.operation_key=NEW.operation_key
      AND m.sender_phone_id=NEW.sender_phone_id AND m.recipient_phone_id=NEW.recipient_phone_id AND m.body COLLATE "C"=NEW.body
  ) THEN RAISE EXCEPTION 'Message intent requires exact persisted receipt' USING ERRCODE='23514'; END IF;
  IF NEW.state='released' AND EXISTS (SELECT 1 FROM regal_phone_messages m WHERE m.operation_key=NEW.operation_key)
  THEN RAISE EXCEPTION 'Message intent cannot release with a persisted row' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
-- statement
CREATE TRIGGER regal_phone_message_intent_guard BEFORE INSERT OR UPDATE OR DELETE ON regal_phone_message_intents
  FOR EACH ROW EXECUTE FUNCTION regal_guard_phone_message_intent();
