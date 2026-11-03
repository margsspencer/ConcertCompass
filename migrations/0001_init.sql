CREATE TABLE cities (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  state TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL
);

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  city_id INTEGER REFERENCES cities(id),
  radius_miles INTEGER NOT NULL DEFAULT 50,
  price_ceiling REAL,
  email_alerts INTEGER NOT NULL DEFAULT 1,
  streaming_provider TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE artists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  genre TEXT
);

-- source: 'manual' | 'spotify' | 'apple'. Imported rows are deleted on unlink.
CREATE TABLE user_artists (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  artist_id INTEGER NOT NULL REFERENCES artists(id),
  source TEXT NOT NULL DEFAULT 'manual',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, artist_id)
);

CREATE TABLE venues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  city_id INTEGER NOT NULL REFERENCES cities(id),
  capacity INTEGER NOT NULL
);

CREATE TABLE concerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  external_id TEXT NOT NULL UNIQUE,
  artist_id INTEGER NOT NULL REFERENCES artists(id),
  venue_id INTEGER NOT NULL REFERENCES venues(id),
  starts_at INTEGER NOT NULL,
  onsale_at INTEGER,                         -- NULL = on-sale date not announced
  status TEXT NOT NULL DEFAULT 'scheduled',  -- scheduled | cancelled | postponed
  price_min REAL,                            -- NULL = price not posted
  ticket_url TEXT NOT NULL
);
CREATE INDEX idx_concerts_artist ON concerts(artist_id);
CREATE INDEX idx_concerts_starts ON concerts(starts_at);

CREATE TABLE saved_concerts (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  concert_id INTEGER NOT NULL REFERENCES concerts(id),
  remind_days INTEGER NOT NULL DEFAULT 7,
  PRIMARY KEY (user_id, concert_id)
);

-- kind: 'onsale' | 'reminder' | 'update'. One per user/concert/kind keeps the engine idempotent.
CREATE TABLE alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  concert_id INTEGER NOT NULL REFERENCES concerts(id),
  kind TEXT NOT NULL,
  distance_miles INTEGER,
  price_note TEXT,
  ticket_url TEXT NOT NULL,
  email_status TEXT NOT NULL,                -- logged | skipped
  link_reported INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, concert_id, kind)
);

INSERT INTO cities (id, name, state, lat, lon) VALUES
 (1,'Winston-Salem','NC',36.0999,-80.2442),
 (2,'Raleigh','NC',35.7796,-78.6382),
 (3,'Charlotte','NC',35.2271,-80.8431),
 (4,'Durham','NC',35.9940,-78.8986),
 (5,'Atlanta','GA',33.7490,-84.3880),
 (6,'Nashville','TN',36.1627,-86.7816),
 (7,'Washington','DC',38.9072,-77.0369),
 (8,'New York','NY',40.7128,-74.0060),
 (9,'Boston','MA',42.3601,-71.0589),
 (10,'Chicago','IL',41.8781,-87.6298),
 (11,'Austin','TX',30.2672,-97.7431),
 (12,'Denver','CO',39.7392,-104.9903),
 (13,'Los Angeles','CA',34.0522,-118.2437),
 (14,'Seattle','WA',47.6062,-122.3321);

CREATE TABLE meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
