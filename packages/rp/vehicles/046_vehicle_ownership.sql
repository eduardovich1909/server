CREATE TABLE regal_vehicle_catalog (
  model_key text PRIMARY KEY CHECK(model_key ~ '^[a-z][a-z0-9_]{0,31}$'),
  label text NOT NULL CHECK(char_length(label) BETWEEN 1 AND 48)
);

INSERT INTO regal_vehicle_catalog(model_key,label)
VALUES ('blista','Blista'),('futo','Futo'),('sultan','Sultan');

CREATE TABLE regal_owned_vehicles (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE RESTRICT,
  model_key text NOT NULL REFERENCES regal_vehicle_catalog(model_key) ON DELETE RESTRICT,
  acquisition_key text NOT NULL UNIQUE CHECK(acquisition_key ~ '^[a-zA-Z0-9_.:-]{1,96}$'),
  acquired_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX regal_owned_vehicles_by_character ON regal_owned_vehicles(character_id,id);
