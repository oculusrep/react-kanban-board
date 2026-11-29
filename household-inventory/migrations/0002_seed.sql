-- Starting inventory.
INSERT INTO locations (id, room, spot) VALUES
  ('loc-left-bedroom-closet-attic', 'Left bedroom', 'closet attic'),
  ('loc-basement-utility-room', 'Basement utility room', NULL);

INSERT INTO containers (id, name, type, location_id) VALUES
  ('box-international-travel', 'International Travel', 'box', 'loc-left-bedroom-closet-attic'),
  ('box-camping', 'Camping', 'box', 'loc-basement-utility-room');

INSERT INTO items (id, name, container_id) VALUES
  ('item-neck-pillows', 'Neck pillows', 'box-international-travel'),
  ('item-rain-jackets', 'Rain jackets', 'box-camping');

INSERT INTO history (user_name, action, subject_type, subject_id, subject_name, to_place, via) VALUES
  ('seed', 'add', 'location', 'loc-left-bedroom-closet-attic', 'Left bedroom › closet attic', NULL, 'seed'),
  ('seed', 'add', 'location', 'loc-basement-utility-room', 'Basement utility room', NULL, 'seed'),
  ('seed', 'add', 'container', 'box-international-travel', 'International Travel', 'Left bedroom › closet attic', 'seed'),
  ('seed', 'add', 'container', 'box-camping', 'Camping', 'Basement utility room', 'seed'),
  ('seed', 'add', 'item', 'item-neck-pillows', 'Neck pillows', 'International Travel box (Left bedroom › closet attic)', 'seed'),
  ('seed', 'add', 'item', 'item-rain-jackets', 'Rain jackets', 'Camping box (Basement utility room)', 'seed');
