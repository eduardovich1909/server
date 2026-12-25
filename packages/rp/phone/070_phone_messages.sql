CREATE TABLE regal_phone_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operation_key text NOT NULL UNIQUE CHECK (char_length(operation_key)=44 AND operation_key ~ '^message:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  sender_phone_id text NOT NULL REFERENCES regal_phone_identities(phone_id),
  recipient_phone_id text NOT NULL REFERENCES regal_phone_identities(phone_id),
  body text NOT NULL CHECK (octet_length(body) BETWEEN 1 AND 2048),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (sender_phone_id <> recipient_phone_id)
);
CREATE INDEX regal_phone_messages_pair ON regal_phone_messages(sender_phone_id, recipient_phone_id, id DESC);
CREATE TABLE regal_phone_message_threads (
  own_phone_id text NOT NULL REFERENCES regal_phone_identities(phone_id),
  peer_phone_id text NOT NULL REFERENCES regal_phone_identities(phone_id),
  last_message_id bigint NOT NULL REFERENCES regal_phone_messages(id),
  PRIMARY KEY (own_phone_id,peer_phone_id),
  CHECK (own_phone_id <> peer_phone_id)
);
CREATE INDEX regal_phone_message_threads_page ON regal_phone_message_threads(own_phone_id,last_message_id DESC);
