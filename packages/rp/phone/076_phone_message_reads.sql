ALTER TABLE regal_phone_messages ADD CONSTRAINT regal_phone_messages_direction_key UNIQUE (id,sender_phone_id,recipient_phone_id);
CREATE TABLE regal_phone_message_reads (
  own_phone_id text NOT NULL,
  peer_phone_id text NOT NULL,
  seen_message_id bigint NOT NULL CHECK (seen_message_id > 0),
  PRIMARY KEY (own_phone_id,peer_phone_id),
  FOREIGN KEY (own_phone_id,peer_phone_id) REFERENCES regal_phone_message_threads(own_phone_id,peer_phone_id),
  FOREIGN KEY (seen_message_id,peer_phone_id,own_phone_id) REFERENCES regal_phone_messages(id,sender_phone_id,recipient_phone_id),
  CHECK (own_phone_id <> peer_phone_id)
);
