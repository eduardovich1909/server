CREATE TABLE regal_accounts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  login text NOT NULL UNIQUE CHECK (login ~ '^[a-z0-9_]{3,24}$'),
  platform_id text NOT NULL UNIQUE CHECK (platform_id ~ '^[1-9][0-9]{0,19}$'),
  scheme text NOT NULL CHECK (scheme='scrypt-v1'),
  salt text NOT NULL CHECK (salt ~ '^[a-f0-9]{32}$'),
  verifier text NOT NULL CHECK (verifier ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now()
)
