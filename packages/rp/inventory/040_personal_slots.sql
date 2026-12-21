CREATE TABLE regal_inventory_catalog (
  item_key text PRIMARY KEY CHECK (char_length(item_key) BETWEEN 1 AND 48),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 64)
);
INSERT INTO regal_inventory_catalog(item_key,label) VALUES
  ('water','Вода'),('bandage','Бинт'),('toolkit','Набор инструментов');
CREATE TABLE regal_inventory_slots (
  character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE CASCADE,
  slot smallint NOT NULL CHECK (slot BETWEEN 1 AND 100),
  item_key text NOT NULL REFERENCES regal_inventory_catalog(item_key),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 9999),
  PRIMARY KEY (character_id,slot)
);
