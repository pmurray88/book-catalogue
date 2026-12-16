-- Initial schema for the book catalogue.
-- Designed so sharing (memberships, invites) and wishlists (books.list) fit
-- without later structural changes.

CREATE TABLE users (
  id          TEXT PRIMARY KEY,
  email       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name        TEXT,
  created_at  INTEGER NOT NULL
);

-- One-time magic link tokens. Only a SHA-256 hash of the token is stored.
CREATE TABLE login_tokens (
  token_hash  TEXT PRIMARY KEY,
  email       TEXT NOT NULL COLLATE NOCASE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER
);
CREATE INDEX idx_login_tokens_email ON login_tokens(email, created_at);

-- Sessions work as a browser cookie or a Bearer token (for a future iOS app).
-- The id column is a SHA-256 hash of the token the client holds.
CREATE TABLE sessions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  user_agent  TEXT
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE catalogues (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  created_by  TEXT NOT NULL REFERENCES users(id),
  created_at  INTEGER NOT NULL
);

-- Who can see a catalogue and what they can do. Every catalogue has at least one owner.
CREATE TABLE memberships (
  catalogue_id TEXT NOT NULL REFERENCES catalogues(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role         TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (catalogue_id, user_id)
);
CREATE INDEX idx_memberships_user ON memberships(user_id);

-- Pending invitations (R2). Accepted by signing in with the invited email.
CREATE TABLE invites (
  id           TEXT PRIMARY KEY,
  catalogue_id TEXT NOT NULL REFERENCES catalogues(id) ON DELETE CASCADE,
  email        TEXT NOT NULL COLLATE NOCASE,
  role         TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
  invited_by   TEXT NOT NULL REFERENCES users(id),
  created_at   INTEGER NOT NULL,
  accepted_at  INTEGER
);
CREATE INDEX idx_invites_email ON invites(email);

-- Owned books and wishlist items share one table; "Bought" flips list to 'owned'.
CREATE TABLE books (
  id             TEXT PRIMARY KEY,
  catalogue_id   TEXT NOT NULL REFERENCES catalogues(id) ON DELETE CASCADE,
  list           TEXT NOT NULL DEFAULT 'owned' CHECK (list IN ('owned', 'wishlist')),
  isbn13         TEXT,
  isbn10         TEXT,
  title          TEXT NOT NULL,
  authors        TEXT NOT NULL DEFAULT '[]', -- JSON array of names
  publisher      TEXT,
  year           INTEGER,
  cover_key      TEXT,                       -- R2 object key, if the cover is stored
  shop_url       TEXT,                       -- wishlist buy link
  notes          TEXT,
  removed_at     INTEGER,
  removed_reason TEXT CHECK (removed_reason IN ('sold', 'donated', 'lost', 'other')),
  removed_note   TEXT,
  added_by       TEXT NOT NULL REFERENCES users(id),
  added_at       INTEGER NOT NULL,
  updated_by     TEXT REFERENCES users(id),
  updated_at     INTEGER
);
CREATE INDEX idx_books_catalogue ON books(catalogue_id, list, removed_at);
CREATE INDEX idx_books_isbn ON books(catalogue_id, isbn13);
