CREATE TABLE regal_character_owners (
  owner_id text PRIMARY KEY
);
CREATE TABLE regal_characters (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id text NOT NULL REFERENCES regal_character_owners(owner_id),
  slot smallint NOT NULL CHECK (slot BETWEEN 1 AND 2),
  first_name text NOT NULL CHECK (char_length(first_name) BETWEEN 2 AND 24),
  last_name text NOT NULL CHECK (char_length(last_name) BETWEEN 2 AND 24),
  name_key text NOT NULL,
  create_request text NOT NULL CHECK (char_length(create_request) BETWEEN 1 AND 64),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, slot),
  UNIQUE (owner_id, create_request),
  CONSTRAINT regal_character_name_unique UNIQUE (name_key)
);
