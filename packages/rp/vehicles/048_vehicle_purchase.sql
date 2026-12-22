CREATE TABLE regal_vehicle_offers (
  model_key text PRIMARY KEY REFERENCES regal_vehicle_catalog(model_key) ON DELETE RESTRICT,
  price bigint NOT NULL CHECK(price BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE regal_vehicle_purchases (
  order_key text PRIMARY KEY CHECK(order_key ~ '^purchase:[a-zA-Z0-9_.:-]{1,87}$'),
  character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE RESTRICT,
  vehicle_id bigint NOT NULL UNIQUE REFERENCES regal_owned_vehicles(id) ON DELETE RESTRICT,
  model_key text NOT NULL REFERENCES regal_vehicle_catalog(model_key) ON DELETE RESTRICT,
  label text NOT NULL CHECK(char_length(label) BETWEEN 1 AND 48),
  price bigint NOT NULL CHECK(price BETWEEN 1 AND 9007199254740991),
  balance_after bigint NOT NULL CHECK(balance_after BETWEEN 0 AND 9007199254740991),
  purchased_at timestamptz NOT NULL DEFAULT now()
);
