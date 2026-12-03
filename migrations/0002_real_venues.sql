-- Real concert data (Ticketmaster): venues come from anywhere, so
--  * venue names are no longer unique (many cities have "The Fillmore"); venues are keyed by provider id
--  * venues carry their own coordinates for accurate distance
--  * capacity is optional (Ticketmaster doesn't publish it)
--  * cities are added on the fly, unique by name + state
--
-- D1 enforces foreign keys, so the table is rebuilt under its own name: concerts' references are
-- briefly dangling after the DROP and are satisfied again when the same ids are re-inserted.
PRAGMA defer_foreign_keys = true;

CREATE TABLE venues_backup AS SELECT id, name, city_id, capacity FROM venues;
DROP TABLE venues;
CREATE TABLE venues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  external_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  city_id INTEGER NOT NULL REFERENCES cities(id),
  capacity INTEGER,
  lat REAL,
  lon REAL
);
INSERT INTO venues (id, external_id, name, city_id, capacity)
  SELECT id, 'mock-venue-' || name, name, city_id, capacity FROM venues_backup;
DROP TABLE venues_backup;

CREATE UNIQUE INDEX idx_cities_name_state ON cities(name, state);
