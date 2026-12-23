CREATE TABLE IF NOT EXISTS orders (
 id TEXT PRIMARY KEY, merchant TEXT NOT NULL, provider TEXT NOT NULL,
 amount INTEGER NOT NULL CHECK(amount>0), fee INTEGER NOT NULL CHECK(fee>=0 AND fee<amount),
 expected_refund INTEGER NOT NULL DEFAULT 0 CHECK(expected_refund BETWEEN 0 AND amount),
 internal TEXT NOT NULL CHECK(internal IN ('paid','failed','pending')),
 created INTEGER NOT NULL, batch TEXT, status TEXT NOT NULL DEFAULT 'Pending',
 issue TEXT NOT NULL DEFAULT '', fingerprint TEXT NOT NULL DEFAULT '',
 captured INTEGER NOT NULL DEFAULT 0, refunded INTEGER NOT NULL DEFAULT 0, net INTEGER NOT NULL DEFAULT 0,
 changed INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS newest ON orders(created DESC,id DESC);
CREATE INDEX IF NOT EXISTS cases ON orders(status,created DESC,id DESC);
CREATE INDEX IF NOT EXISTS batches ON orders(batch);
CREATE TABLE IF NOT EXISTS deposits (
 ref TEXT PRIMARY KEY, merchant TEXT NOT NULL, provider TEXT NOT NULL, amount INTEGER NOT NULL,
 received INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS inbox (
 event TEXT PRIMARY KEY, payload TEXT NOT NULL, deliveries INTEGER NOT NULL DEFAULT 1,
 received INTEGER NOT NULL, processed INTEGER
) STRICT;
CREATE TABLE IF NOT EXISTS operations (
 provider TEXT NOT NULL, op TEXT NOT NULL, oid TEXT NOT NULL REFERENCES orders(id),
 kind TEXT NOT NULL CHECK(kind IN ('capture','refund','authorized','failed')),
 amount INTEGER NOT NULL CHECK(amount>0), event TEXT NOT NULL, occurred INTEGER NOT NULL,
 PRIMARY KEY(provider,kind,op)
) STRICT;
CREATE INDEX IF NOT EXISTS op_order ON operations(oid);
-- Each row is one indivisible debit / credit pair, never two separately committed legs.
CREATE TABLE IF NOT EXISTS journal (
 id INTEGER PRIMARY KEY, ref TEXT NOT NULL UNIQUE, oid TEXT REFERENCES orders(id), batch TEXT,
 dr TEXT NOT NULL, cr TEXT NOT NULL CHECK(dr<>cr), amount INTEGER NOT NULL CHECK(amount>0),
 created INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS postings ON journal(oid);
CREATE INDEX IF NOT EXISTS transfers ON journal(batch);
CREATE TRIGGER IF NOT EXISTS immutable_update BEFORE UPDATE ON journal BEGIN SELECT RAISE(ABORT,'immutable journal'); END;
CREATE TRIGGER IF NOT EXISTS immutable_delete BEFORE DELETE ON journal BEGIN SELECT RAISE(ABORT,'immutable journal'); END;
CREATE TABLE IF NOT EXISTS history (
 id INTEGER PRIMARY KEY, oid TEXT, title TEXT NOT NULL, detail TEXT NOT NULL,
 actor TEXT NOT NULL, created INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS timeline ON history(oid,created);
CREATE TABLE IF NOT EXISTS jobs (
 id INTEGER PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'queued',
 attempts INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL, message TEXT NOT NULL DEFAULT '',
 created INTEGER NOT NULL, updated INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS ready ON jobs(state,due);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, val TEXT NOT NULL) STRICT;
PRAGMA user_version=1;
