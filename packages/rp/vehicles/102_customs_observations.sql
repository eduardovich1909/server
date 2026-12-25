-- Historical verified observations only. Not installed-state write authority,
-- payment proof, entitlement, or a live vehicle projection.
ALTER TABLE regal_owned_vehicles ADD CONSTRAINT regal_customs_owned_scope UNIQUE(id,character_id,model_key);
-- statement
CREATE TABLE regal_customs_observation_catalogs (
  version text PRIMARY KEY CHECK(version ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$'),
  digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
  UNIQUE(version,digest)
);
-- statement
CREATE TABLE regal_customs_observations (
  vehicle_id bigint NOT NULL,
  character_id integer NOT NULL,
  model_key text NOT NULL,
  revision bigint NOT NULL CHECK(revision > 0),
  previous_revision bigint,
  catalog_version text NOT NULL,
  catalog_digest text NOT NULL,
  observation_key text NOT NULL UNIQUE CHECK(observation_key ~ '^[0-9a-f]{32}$'),
  native_revision text NOT NULL CHECK(native_revision ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$'),
  parts jsonb NOT NULL CHECK(jsonb_typeof(parts)='array' AND jsonb_array_length(parts) BETWEEN 1 AND 32),
  observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(vehicle_id,revision),
  UNIQUE(vehicle_id,revision,catalog_version,catalog_digest),
  UNIQUE(vehicle_id,native_revision),
  CHECK((revision=1 AND previous_revision IS NULL) OR (revision>1 AND previous_revision IS NOT NULL AND previous_revision=revision-1)),
  FOREIGN KEY(vehicle_id,character_id,model_key) REFERENCES regal_owned_vehicles(id,character_id,model_key) ON DELETE RESTRICT,
  FOREIGN KEY(catalog_version,catalog_digest) REFERENCES regal_customs_observation_catalogs(version,digest) ON DELETE RESTRICT,
  FOREIGN KEY(vehicle_id,previous_revision,catalog_version,catalog_digest) REFERENCES regal_customs_observations(vehicle_id,revision,catalog_version,catalog_digest) ON DELETE RESTRICT
);
-- statement
CREATE FUNCTION regal_guard_customs_observation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Customs observation history is immutable' USING ERRCODE='23514';
END;
$$;
-- statement
CREATE TRIGGER regal_customs_catalog_immutable BEFORE UPDATE OR DELETE ON regal_customs_observation_catalogs
  FOR EACH ROW EXECUTE FUNCTION regal_guard_customs_observation();
-- statement
CREATE TRIGGER regal_customs_observation_immutable BEFORE UPDATE OR DELETE ON regal_customs_observations
  FOR EACH ROW EXECUTE FUNCTION regal_guard_customs_observation();
