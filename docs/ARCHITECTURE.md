# Settlewright architecture

The private deployment is a Docker Compose project. The app and development inbox bind to loopback. No database or backup port is published. The packaged Railway image runs the same app with PostgreSQL, HTTPS and Resend. Production disables demo data and the local lab.

```mermaid
flowchart LR
  B[React browser] -->|JSON and HttpOnly cookie| N[Node app replicas]
  B -->|private test inbox| P[Mailpit]
  N --> A[Identity and workspace checks]
  A --> S[Billing, support and reconciliation]
  A --> D[(PostgreSQL)]
  S --> D
  D -->|leased jobs| Q[Reconciliation worker]
  Q -->|checks and audit| D
  Q -.->|optional INR test reads| T[Stripe or Razorpay]
  D -->|leased mail| M[Delivery worker]
  M --> P
  M -.->|production only| R[Resend]
  N -.->|optional direct sign-in| G[Google OAuth]
  D -->|daily encrypted pg_dump| V[(Local snapshots)]
```

## Request boundaries

- The prebuilt offline launcher binds to loopback and opens SQLite. Registration there is local. The Docker stack verifies an email code in Mailpit. A private inbox verifies the mechanics only. Anyone with access to the machine can retrieve these codes.
- A mail-enabled session expires in eight hours. Shared PostgreSQL counters enforce authentication limits. Passwords use scrypt, and each process accepts at most three expensive credential operations at a time. Portal writes check membership or personal ownership. Owners alone manage invitations. Membership is checked again for reconciliation jobs.
- Registration, activation and password recovery use an expiring outbox. Delivery workers claim a database lease and retry with the same provider idempotency key. An emailed invitation also checks the recipient’s verified address and issuer when redeemed. A failed claim rolls back. Unaddressed private links continue to grant access to the first eligible claimant.
- Optional authenticator enrollment requires the password plus confirmation of a code. AES-GCM protects the enrollment secret. The app stores digests of eight recovery codes and rejects previously used time steps. A pending sign-in expires in five minutes. A password reset revokes sessions and pending tickets while preserving the enrolled factor. Preserve the authentication secret separately from the database. Losing both the authenticator and recovery codes locks the user out. See [OWASP multi-factor authentication guidance](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html).
- Google connections are explicit. An existing verified user confirms their password and chooses their matching Google account. The callback checks state against a browser cookie and a single-use database entry, exchanges an authorization code using PKCE and validates the ID token with the Google library. Subsequent login uses the linked subject, verified email and any required second step. See [Google’s authorization flow](https://developers.google.com/identity/protocols/oauth2/web-server) and [ID token validation](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token).

## Core database relationships

This diagram covers the main workspace and reconciliation tables. The [schema](../backend/schema.sql) also defines identity, delivery, support and notification records.

```mermaid
erDiagram
  USERS ||--o{ ORGANIZATIONS : owns
  USERS ||--o{ MEMBERS : joins
  ORGANIZATIONS ||--o{ MEMBERS : grants
  ORGANIZATIONS ||--o{ INVOICES : issues
  USERS o|--o{ INVOICES : claims
  INVOICES ||--o{ PAYMENTS : records
  ORGANIZATIONS ||--o{ BATCHES : receives
  BATCHES o|--o{ PAYMENTS : settles
  BATCHES ||--o| REVIEWS : has
  ORGANIZATIONS ||--o{ JOURNAL : posts
  ORGANIZATIONS ||--o{ AUDIT : logs
  ORGANIZATIONS ||--o{ RECON_RUNS : queues
  RECON_RUNS ||--o{ RECON_CHECKS : produces
```

A payment belongs to one invoice and can await assignment to a deposit. The payment's organization is part of both foreign keys. The pair `(org, reference)` identifies a deposit, so two workspaces can use the same bank reference independently. A review records an investigation without modifying the original deposit amounts. The journal stores postings and the audit table records user actions.

## Reconciliation lifecycle

```mermaid
sequenceDiagram
  participant U as Owner or analyst
  participant A as API
  participant D as Database
  participant W as Worker
  U->>A: Choose workspace, CSV or test provider
  A->>D: Check role and queue one active run per workspace
  A-->>U: Accepted with run ID
  W->>D: Lease run and read consistent invoice snapshot
  W->>W: Normalize, deduplicate and calculate checks
  W->>D: Commit checks and audit atomically, clear upload
  U->>A: Filter open checks and export CSV
  U->>A: Submit note with current version
  A->>D: Update only if still current and append audit event
```

A worker runs once per app process. Processing uses a separate Node worker thread for parsing and matching. A 90-second lease renews every 25 seconds. Another process can reclaim interrupted work. A stale attempt cannot replace a completed attempt. The system stops retrying after three interrupted attempts. A provider or validation error produces a failed run that the operator can inspect and retry. Raw CSV content is held in the database until processing ends. It can also occur in a backup taken during processing.

Checks compare gross captures and refunds separately and group net proceeds by bank reference. Duplicated source IDs count once. Missing fees keep net values unknown. Reference and amount agreement scores 100. A single candidate by amount scores 65 and stays open. Conflicting evidence scores 60 and missing evidence scores 0. These deterministic scores do not express a probability. A reconciliation never posts money or changes an invoice. Analysts post actual sandbox deposits separately through Settlements.

## Scale and limitations

- Node replicas share sessions, attempts, deliveries, runs, reviews and notification markers through PostgreSQL. Use the same secret and provider configuration across replicas. Keep the sum of all connection pools below the database limit with headroom for rollouts, migrations and backups.
- Home uses one read snapshot for totals, daily capture amounts and counts, up to three upcoming invoices, the latest unresolved deposit discrepancy and seven activity rows. Payments and invoice activity use timestamp and ID ordering. Unpaid activity uses due date and ID. Search and receipts have separate scoped endpoints.
- Invoices, Payments, Support, Activity and Ledger return up to 25 rows per page. Reports return up to 180 days of daily totals in IST. Settlements pages deposits and pending payments independently. Selection is capped at 200, and the server validates the batch again when posted. Notifications show the latest 15 events. The run selector shows the latest 50 runs. The download endpoint streams 500 rows at a time within a consistent read snapshot. Legacy JSON exports still materialize the result.
- The deployment administrator runs `scripts/migrate.sql`. Application replicas check permissions on startup. The non-login role rf_owner owns the tables. The runtime role can insert and read journal entries, audit events and messages. Those tables have both row guards and statement-level TRUNCATE guards.
- Priorities for a larger installation include cursor pagination, incrementally maintained daily aggregates, expiring older runs under an approved retention policy and separating compute workers from HTTP replicas. The [staging deployment](READINESS.md) exercises local monitoring, encrypted snapshots and failure recovery. Review tenant isolation, off-host recovery and secret rotation before introducing sensitive information.
- The simulation lab stores separate SQLite files per workspace. Its local state is excluded from the PostgreSQL archive. The private lab is available for training on one app instance. Its files are independent across instances without a shared local volume.

See [Verification](../VERIFICATION.md), the [operations guide](OPERATIONS.md) and [Railway setup](../deploy/RAILWAY.md).
