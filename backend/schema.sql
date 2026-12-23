CREATE TABLE IF NOT EXISTS users (
 id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password_hash TEXT NOT NULL,
 created BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
 digest TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES users(id), expires BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS active_sessions ON sessions(person,expires);
CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
CREATE TABLE IF NOT EXISTS verified_emails (
 person TEXT PRIMARY KEY REFERENCES users(id), email TEXT NOT NULL UNIQUE,
 issuer TEXT NOT NULL, verified_at BIGINT NOT NULL
);
-- The nonce identifies a delivery. Only a server with the mail secret can derive its code.
CREATE TABLE IF NOT EXISTS auth_mail (
 email TEXT NOT NULL, purpose TEXT NOT NULL, issuer TEXT NOT NULL, nonce TEXT NOT NULL UNIQUE,
 expires BIGINT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
 next_send BIGINT, sends INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(email,purpose,issuer)
);
CREATE INDEX IF NOT EXISTS auth_due ON auth_mail(next_send) WHERE next_send IS NOT NULL;
CREATE INDEX IF NOT EXISTS auth_expiry ON auth_mail(expires);
CREATE TABLE IF NOT EXISTS second_factors (
 person TEXT PRIMARY KEY REFERENCES users(id), secret TEXT NOT NULL, enabled INTEGER NOT NULL,
 last_step BIGINT NOT NULL, recovery TEXT NOT NULL, created BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS google_accounts (
 subject TEXT PRIMARY KEY, person TEXT NOT NULL UNIQUE REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS login_checks (
 digest TEXT PRIMARY KEY, person TEXT REFERENCES users(id), purpose TEXT NOT NULL,
 expires BIGINT NOT NULL, payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS login_expiry ON login_checks(expires);
CREATE TABLE IF NOT EXISTS auth_limits (
 bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS limit_expiry ON auth_limits(expires);
CREATE TABLE IF NOT EXISTS organizations (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL REFERENCES users(id),
 sample INTEGER NOT NULL DEFAULT 0, created BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
 org TEXT NOT NULL REFERENCES organizations(id), person TEXT NOT NULL REFERENCES users(id),
 access_level TEXT NOT NULL CHECK(access_level IN ('owner','analyst','viewer')),
 PRIMARY KEY(org,person)
);
CREATE INDEX IF NOT EXISTS user_teams ON members(person);
CREATE TABLE IF NOT EXISTS invoices (
 id TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES organizations(id),
 customer TEXT REFERENCES users(id), title TEXT NOT NULL, amount BIGINT NOT NULL CHECK(amount>0),
 due TEXT NOT NULL, created BIGINT NOT NULL, posted BIGINT, returned BIGINT NOT NULL DEFAULT 0,
 CHECK(returned>=0 AND returned<=amount),
 UNIQUE(org,id)
);
CREATE INDEX IF NOT EXISTS customer_history ON invoices(customer,created DESC);
CREATE INDEX IF NOT EXISTS team_history ON invoices(org,created DESC);
CREATE INDEX IF NOT EXISTS invoice_page ON invoices(org,created DESC,id DESC);
CREATE INDEX IF NOT EXISTS customer_page ON invoices(customer,created DESC,id DESC);
CREATE INDEX IF NOT EXISTS org_unpaid ON invoices(org,due,id) WHERE posted IS NULL;
CREATE INDEX IF NOT EXISTS customer_unpaid ON invoices(customer,due,id) WHERE posted IS NULL;
CREATE TABLE IF NOT EXISTS tokens (
 digest TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES organizations(id), invoice TEXT,
 purpose TEXT NOT NULL CHECK(purpose IN ('analyst','viewer','invoice')),
 expires BIGINT NOT NULL, used_by TEXT REFERENCES users(id), expired INTEGER DEFAULT 0,
 FOREIGN KEY(org,invoice) REFERENCES invoices(org,id),
 CHECK((purpose='invoice')=(invoice IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS team_invites ON tokens(org,expires);
CREATE INDEX IF NOT EXISTS invoice_tokens ON tokens(org,invoice);
CREATE TABLE IF NOT EXISTS invite_mail (
 digest TEXT PRIMARY KEY REFERENCES tokens(digest), email TEXT NOT NULL, nonce TEXT NOT NULL,
 issuer TEXT NOT NULL, next_send BIGINT, sends INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS invite_due ON invite_mail(next_send);
CREATE TABLE IF NOT EXISTS batches (
 org TEXT NOT NULL REFERENCES organizations(id), reference TEXT NOT NULL, expected BIGINT NOT NULL,
 received BIGINT NOT NULL, created BIGINT NOT NULL, PRIMARY KEY(org,reference)
);
CREATE TABLE IF NOT EXISTS payments (
 id TEXT PRIMARY KEY, org TEXT NOT NULL, invoice TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('capture','refund')),
 amount BIGINT NOT NULL CHECK(amount>0), fee BIGINT NOT NULL CHECK(fee>=0 AND fee<amount), created BIGINT NOT NULL,
 reference TEXT, operation TEXT NOT NULL, UNIQUE(org,operation),
 FOREIGN KEY(org,invoice) REFERENCES invoices(org,id), FOREIGN KEY(org,reference) REFERENCES batches(org,reference)
);
CREATE INDEX IF NOT EXISTS open_payouts ON payments(org,reference,created DESC);
CREATE INDEX IF NOT EXISTS team_payments ON payments(org,created DESC);
CREATE INDEX IF NOT EXISTS team_deposits ON batches(org,created DESC,reference);
CREATE INDEX IF NOT EXISTS invoice_activity ON payments(invoice);
CREATE TABLE IF NOT EXISTS journal (
 id TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES organizations(id), source TEXT NOT NULL,
 debit TEXT NOT NULL, credit TEXT NOT NULL, amount BIGINT NOT NULL CHECK(amount>0),
 created BIGINT NOT NULL, CHECK(debit<>credit), UNIQUE(org,source)
);
CREATE INDEX IF NOT EXISTS ledger_history ON journal(org,created DESC);
CREATE TABLE IF NOT EXISTS requests (
 id TEXT PRIMARY KEY, org TEXT NOT NULL, invoice TEXT NOT NULL, customer TEXT NOT NULL REFERENCES users(id),
 reason TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('Open','Closed')), created BIGINT NOT NULL,
 FOREIGN KEY(org,invoice) REFERENCES invoices(org,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_case ON requests(invoice) WHERE status='Open';
CREATE INDEX IF NOT EXISTS team_requests ON requests(org,created DESC);
CREATE INDEX IF NOT EXISTS customer_requests ON requests(customer,created DESC);
CREATE TABLE IF NOT EXISTS messages (
 id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES requests(id), author TEXT NOT NULL REFERENCES users(id),
 body TEXT NOT NULL, created BIGINT NOT NULL, sender TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS thread_order ON messages(request_id,created);
CREATE TABLE IF NOT EXISTS audit (
 id TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES organizations(id), actor TEXT NOT NULL REFERENCES users(id),
 action TEXT NOT NULL, detail TEXT NOT NULL, created BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_history ON audit(org,created DESC);
CREATE TABLE IF NOT EXISTS recon_runs (
 id TEXT PRIMARY KEY,org TEXT NOT NULL REFERENCES organizations(id),actor TEXT NOT NULL REFERENCES users(id),
 source TEXT NOT NULL,created BIGINT NOT NULL,stage TEXT NOT NULL,lease BIGINT NOT NULL,attempts INTEGER NOT NULL,
 payload TEXT NOT NULL,summary TEXT NOT NULL,issue TEXT NOT NULL,UNIQUE(org,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS active_run ON recon_runs(org) WHERE stage IN ('Queued','Running');
CREATE INDEX IF NOT EXISTS run_queue ON recon_runs(stage,lease);
CREATE INDEX IF NOT EXISTS run_history ON recon_runs(org,created DESC);
CREATE TABLE IF NOT EXISTS recon_checks (
 org TEXT NOT NULL,run TEXT NOT NULL,idx INTEGER NOT NULL,category TEXT NOT NULL,subject TEXT NOT NULL,
 result TEXT NOT NULL,expected BIGINT,actual BIGINT,confidence INTEGER NOT NULL,detail TEXT NOT NULL,
 note TEXT,reviewer TEXT REFERENCES users(id),version INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(org,run,idx), FOREIGN KEY(org,run) REFERENCES recon_runs(org,id)
);
CREATE INDEX IF NOT EXISTS run_results ON recon_checks(org,run,result);
CREATE TABLE IF NOT EXISTS notification_reads (
 person TEXT NOT NULL REFERENCES users(id), scope TEXT NOT NULL, seen BIGINT NOT NULL,
 PRIMARY KEY(person,scope)
);
CREATE TABLE IF NOT EXISTS deliveries (
 org TEXT NOT NULL REFERENCES organizations(id), event_id TEXT NOT NULL, payload TEXT NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 1, created BIGINT NOT NULL, PRIMARY KEY(org,event_id)
);
CREATE TABLE IF NOT EXISTS reviews (
 org TEXT NOT NULL, reference TEXT NOT NULL, reviewer TEXT NOT NULL REFERENCES users(id),
 note TEXT NOT NULL, reviewed BIGINT NOT NULL, PRIMARY KEY(org,reference),
 FOREIGN KEY(org,reference) REFERENCES batches(org,reference)
);
