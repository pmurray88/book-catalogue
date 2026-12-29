-- People who asked to use the app and are waiting for (or got) the admin's decision.
-- Existing users and people the admin invites don't need a row here to sign in.
CREATE TABLE access_requests (
  email             TEXT PRIMARY KEY COLLATE NOCASE,
  status            TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'declined')),
  requested_at      INTEGER NOT NULL,
  last_requested_at INTEGER NOT NULL,
  request_count     INTEGER NOT NULL DEFAULT 1,
  notified_at       INTEGER,          -- when the admin was emailed about it
  decided_at        INTEGER,
  decided_by        TEXT REFERENCES users(id),
  source            TEXT NOT NULL DEFAULT 'request' CHECK (source IN ('request', 'invite'))
);
CREATE INDEX idx_access_requests_status ON access_requests(status, last_requested_at);
