-- Storage: packages + low-stock threshold.
--   quantity      stays the total amount in `unit` (e.g. 1500 g)
--   package_size  amount of one package in `unit` (500 g); NULL = not tracked in packages
--   min_quantity  low-stock threshold in `unit`; NULL = no threshold
ALTER TABLE storage_item ADD COLUMN package_size REAL CHECK (package_size > 0);
ALTER TABLE storage_item ADD COLUMN min_quantity REAL CHECK (min_quantity >= 0);
