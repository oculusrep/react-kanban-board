-- Household inventory: one household, several members (OAuth logins), locations -> containers -> items.

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL,
  -- 'adult' today; 'child' is reserved so kids can get logins later (e.g. read-only or limited rooms).
  role          TEXT NOT NULL DEFAULT 'adult' CHECK (role IN ('adult', 'child')),
  is_admin      INTEGER NOT NULL DEFAULT 0,
  password_hash TEXT NOT NULL,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until  TEXT,
  disabled_at   TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Browser sessions for the web pages. Only a SHA-256 of the cookie value is stored.
CREATE TABLE sessions (
  id_hash    TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX sessions_user ON sessions(user_id);

-- A place in the house: a room plus an optional spot inside it.
-- "Left bedroom" + "closet attic", "Basement utility room" + (none).
CREATE TABLE locations (
  id         TEXT PRIMARY KEY,
  room       TEXT NOT NULL,
  spot       TEXT,
  notes      TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  deleted_at TEXT
);

-- Anything that holds items: box, bin, shelf, drawer, cabinet, bag ... (free text, lowercase).
-- name is the label-maker label for boxes ("International Travel", "Camping").
CREATE TABLE containers (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  type        TEXT NOT NULL DEFAULT 'box',
  location_id TEXT NOT NULL REFERENCES locations(id),
  notes       TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at  TEXT
);
CREATE INDEX containers_location ON containers(location_id);

-- An item is either in a container or loose at a location, never both.
CREATE TABLE items (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  notes        TEXT,
  quantity     INTEGER CHECK (quantity IS NULL OR quantity >= 0),
  container_id TEXT REFERENCES containers(id),
  location_id  TEXT REFERENCES locations(id),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_by   TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- Deletes are soft so history keeps a name to point at.
  deleted_at   TEXT,
  deleted_by   TEXT REFERENCES users(id) ON DELETE SET NULL,
  CHECK ((container_id IS NULL) <> (location_id IS NULL))
);
CREATE INDEX items_container ON items(container_id);
CREATE INDEX items_location ON items(location_id);

-- Optional photos of an item, a container or a location (e.g. where a box sits on the shelf).
CREATE TABLE photos (
  id           TEXT PRIMARY KEY,
  subject_type TEXT NOT NULL CHECK (subject_type IN ('item', 'container', 'location')),
  subject_id   TEXT NOT NULL,
  r2_key       TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL DEFAULT 'image/jpeg',
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_by   TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX photos_subject ON photos(subject_type, subject_id);

-- One-tap photo upload links handed out by add_photo. Only a hash of the token is stored.
CREATE TABLE upload_tokens (
  token_hash   TEXT PRIMARY KEY,
  subject_type TEXT NOT NULL CHECK (subject_type IN ('item', 'container', 'location')),
  subject_id   TEXT NOT NULL,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at   TEXT NOT NULL
);

-- Every add / move / delete / photo, with who and when. Never updated or deleted.
CREATE TABLE history (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  user_id      TEXT,
  user_name    TEXT NOT NULL,
  action       TEXT NOT NULL,        -- add | move | delete | photo
  subject_type TEXT NOT NULL,        -- item | container | location
  subject_id   TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  from_place   TEXT,
  to_place     TEXT,
  via          TEXT                  -- e.g. "Claude", "ChatGPT", "web", "upload link"
);
CREATE INDEX history_subject ON history(subject_type, subject_id, at);
CREATE INDEX history_at ON history(at);
