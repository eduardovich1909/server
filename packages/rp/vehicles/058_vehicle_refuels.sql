CREATE TABLE regal_vehicle_refuels (
  operation_key text PRIMARY KEY REFERENCES regal_cash_ledger(operation_key) ON DELETE RESTRICT
    CHECK(operation_key ~ '^refuel:[a-zA-Z0-9_.:-]{1,89}$'),
  vehicle_id bigint NOT NULL,
  character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE RESTRICT,
  station_id text NOT NULL CHECK(station_id ~ '^[a-z][a-z0-9_.:-]{0,47}$'),
  capacity_ml integer NOT NULL CHECK(capacity_ml > 0),
  quantity_ml integer NOT NULL CHECK(quantity_ml > 0),
  remaining_ml integer NOT NULL CHECK(remaining_ml BETWEEN quantity_ml AND capacity_ml),
  price_per_litre bigint NOT NULL CHECK(price_per_litre BETWEEN 1 AND 9007199254740991),
  cost bigint NOT NULL CHECK(cost BETWEEN 1 AND 9007199254740991),
  CHECK(quantity_ml::numeric * price_per_litre::numeric = cost::numeric * 1000),
  FOREIGN KEY(vehicle_id, capacity_ml) REFERENCES regal_vehicle_fuel(vehicle_id, capacity_ml) ON DELETE RESTRICT,
  refueled_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX regal_refuels_by_vehicle ON regal_vehicle_refuels(vehicle_id);
