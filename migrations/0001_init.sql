CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  f_token_hash TEXT NOT NULL UNIQUE,          -- freelancer's private link, stored only as a hash
  c_token TEXT NOT NULL UNIQUE,               -- client's private link, shown again to the freelancer
  title TEXT NOT NULL,
  request_text TEXT NOT NULL,                 -- the client's message, never changed after creation
  sorted_by TEXT NOT NULL DEFAULT 'none',     -- none | ai | rules | demo
  stage TEXT NOT NULL DEFAULT 'draft',        -- draft | shared | agreed | in_progress | delivered | accepted
  draft TEXT NOT NULL DEFAULT '[]',
  rev INTEGER NOT NULL DEFAULT 0,
  current_version INTEGER NOT NULL DEFAULT 0,
  agreed_version INTEGER,
  is_demo INTEGER NOT NULL DEFAULT 0,
  delete_requested_by TEXT,
  created_at TEXT NOT NULL
);
CREATE TRIGGER request_text_is_final BEFORE UPDATE OF request_text ON orders
  WHEN NEW.request_text IS NOT OLD.request_text
  BEGIN SELECT RAISE(ABORT, 'The original message cannot be changed'); END;

CREATE TABLE versions (
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  n INTEGER NOT NULL,
  title TEXT NOT NULL,
  points TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  made_by TEXT NOT NULL,                      -- freelancer | client (client answers also make a version)
  created_at TEXT NOT NULL,
  freelancer_agreed_at TEXT,
  client_agreed_at TEXT,
  locked_at TEXT,
  PRIMARY KEY (order_id, n)
);
CREATE TRIGGER locked_versions_are_final BEFORE UPDATE ON versions
  WHEN OLD.locked_at IS NOT NULL
  BEGIN SELECT RAISE(ABORT, 'An agreed version cannot be changed'); END;
CREATE TRIGGER version_text_is_final BEFORE UPDATE OF points, title, fingerprint ON versions
  BEGIN SELECT RAISE(ABORT, 'A shared version cannot be edited'); END;

CREATE TABLE answers (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  point_id TEXT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX answers_order ON answers(order_id);

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  who TEXT NOT NULL,
  what TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX events_order ON events(order_id);

CREATE TABLE handovers (                      -- samples and deliveries the client checks
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                         -- sample | delivery
  link TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  result TEXT,                                -- approved | changes
  reply TEXT NOT NULL DEFAULT '',
  items TEXT NOT NULL DEFAULT '[]',
  replied_at TEXT
);
CREATE INDEX handovers_order ON handovers(order_id);

CREATE TABLE extras (                         -- later client requests checked against the agreed brief
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  suggestion TEXT NOT NULL,                   -- in | extra | unsure
  point_id TEXT,
  reason TEXT NOT NULL DEFAULT '',
  checked_by TEXT NOT NULL,                   -- ai | rules
  decision TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX extras_order ON extras(order_id);

CREATE TABLE hits (
  k TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
