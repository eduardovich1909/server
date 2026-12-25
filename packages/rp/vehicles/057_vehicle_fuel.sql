CREATE TABLE regal_vehicle_fuel (
  vehicle_id bigint PRIMARY KEY REFERENCES regal_owned_vehicles(id) ON DELETE RESTRICT,
  capacity_ml integer NOT NULL CHECK(capacity_ml > 0),
  initial_ml integer NOT NULL CHECK(initial_ml BETWEEN 0 AND capacity_ml),
  remaining_ml integer NOT NULL CHECK(remaining_ml BETWEEN 0 AND capacity_ml),
  UNIQUE(vehicle_id, capacity_ml)
);

CREATE TABLE regal_vehicle_fuel_consumption (
  operation_key text PRIMARY KEY CHECK(operation_key ~ '^fuel:[a-zA-Z0-9_.:-]{1,91}$'),
  vehicle_id bigint NOT NULL,
  character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE RESTRICT,
  capacity_ml integer NOT NULL CHECK(capacity_ml > 0),
  requested_ml integer NOT NULL CHECK(requested_ml > 0),
  consumed_ml integer NOT NULL CHECK(consumed_ml BETWEEN 0 AND requested_ml),
  remaining_ml integer NOT NULL CHECK(remaining_ml BETWEEN 0 AND capacity_ml),
  CHECK(consumed_ml <= capacity_ml - remaining_ml),
  CHECK(consumed_ml = requested_ml OR remaining_ml = 0),
  FOREIGN KEY(vehicle_id, capacity_ml) REFERENCES regal_vehicle_fuel(vehicle_id, capacity_ml) ON DELETE RESTRICT,
  consumed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX regal_fuel_consumption_by_vehicle ON regal_vehicle_fuel_consumption(vehicle_id);
