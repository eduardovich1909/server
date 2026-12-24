ALTER TABLE regal_vehicle_purchases ADD COLUMN dealer_acknowledged_at timestamptz;

CREATE INDEX regal_dealer_pending_receipts ON regal_vehicle_purchases(character_id,purchased_at,vehicle_id)
  WHERE dealer_acknowledged_at IS NULL AND order_key ~ '^purchase:dealer:[0-9a-f]{32}$';
