CREATE TABLE regal_phone_identities (
  character_id integer PRIMARY KEY REFERENCES regal_characters(id),
  phone_id text NOT NULL UNIQUE CHECK (
    char_length(phone_id)=42 AND
    phone_id ~ '^phone:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  ),
  issued_at timestamptz NOT NULL DEFAULT now()
);
