# Settlewright user and setup guide

[Back to the project overview](../README.md)

React 19, TypeScript, Node 24 and PostgreSQL. A prebuilt browser client and an explicit offline SQLite option are included. **No actual payments, card details, payout instructions or bank connections.** Use synthetic data. Optional read-only adapters can compare a dedicated Stripe or Razorpay test account with workspace records.

[System architecture](ARCHITECTURE.md) · [Local operations and provider setup](OPERATIONS.md) · [Railway and Resend](../deploy/RAILWAY.md) · [Test results](../VERIFICATION.md)

## Run on Windows

Extract the whole ZIP. Choose one launcher at a time. Both use [http://127.0.0.1:4280](http://127.0.0.1:4280). Node.js 24.14 or newer is required.

| Launcher | How it works |
| --- | --- |
| **Start-Local.cmd** | Runs the prebuilt React app and a local SQLite file. No package installation. Keep the window open. Stop with Ctrl+C. |
| **Start-PostgreSQL.cmd** | Requires Docker Desktop running Linux containers, a recent version of Docker Compose with support for `!override`, and internet on first build. Generates local credentials in .env, launches PostgreSQL 17, daily backups, Mailpit and the app, then opens a browser. Stop with `docker compose down` in this folder. |

### Register and recover an account

With Docker running, open [Settlewright](http://127.0.0.1:4280), choose **Create an account**, enter a synthetic address such as `alex@example.org` and select **Send verification code**. Open the [local test inbox](http://127.0.0.1:8025) from the dialog. Copy the eight digits into Settlewright and set a name and a password of 15–128 characters. The code expires after ten minutes and allows five attempts. Request a replacement after 30 seconds if needed. Mailpit captures all local messages, including resets, so anyone with access to this inbox can read them. Use test data only.

For an address already registered locally, Mailpit receives an account notice with sign-in instructions. A second signup cannot replace the existing account. A request within 30 seconds reuses the last message. During local delivery the form distinguishes acceptance, a recent request, pending mail, and failure. Refresh the inbox if it was left open. Local messages are retained for up to one hour and the service keeps at most 100 messages.

Use **Sign in → Forgot password?** for a verified address. A successful reset ends every session. **Account security** shows verification status and active sessions and lets you change your password or sign out other devices. Existing PostgreSQL users confirm their address at the next password login. Earlier sessions may need to sign in again. If upgrading an existing Compose setup, run `node scripts/setup.mjs` once to add the authentication secret while preserving the database credentials.

For another sign-in check, open **Account security → Set up two-step sign-in**, confirm the password and scan the QR code with an authenticator. Save all eight single-use recovery codes privately. The app displays them once. A password reset leaves two-step sign-in enabled. If configured, **Connect Google** links an existing verified account with the matching Google email. Google, Stripe and Razorpay are off by default.

For public hosting later, use the [Railway and Resend guide](../deploy/RAILWAY.md). Production requires an HTTPS origin, a new secret, PostgreSQL and a verified sending domain. Live mail delivery requires provider credentials. The offline SQLite launcher keeps its original local registration flow with a 12-character minimum and no email delivery.

The desktop footer identifies the active database. The two modes have independent data. Neither imports or changes version 1. The simulation lab uses separate local files in both modes. For macOS or Linux use `node server.ts --local` or run `node scripts/setup.mjs` and `docker compose up --build -d --wait`.

## Try the product

**Quick tour.** Follow the sample payment from invoice to bank deposit. Use the arrows to compare five examples, expand How it works for the calculation, or choose Inspect deposit in demo to investigate that record. Try the demo opens a personal account from For customers or a read-only Northline Studio workspace from For teams. In the personal view, review an unpaid invoice, confirm a simulated payment, and open its receipt for Print / PDF. Use the workspace selector in the sidebar (Menu on mobile) to switch views. The home chart shows payment volume or count for the last 7, 14 or 30 days. Each demo session creates fresh records. Choose Exit demo to leave.

**Finding your way around.** Use the search control or press Ctrl+K (⌘K on Mac) to jump to a page or invoice in the current workspace. Type a name, reference or formatted amount. Use the arrow keys to select a result, Enter to open it and Escape to dismiss the dialog. On mobile, open the menu for workspace switching and account actions. The Home chart defaults to the last 14 days of captures. Switch between payment volume and count.

**Multi-user walkthrough.** For separate sessions use a regular browser window and a private window, or two browser profiles. Normal tabs in one profile share a session cookie.

1. Register with a test email and follow the steps above. Use New workspace and give your business a name. Owners control only the organization they create.
2. Issue an invoice. Copy the single-use link into a private window. Register a second account there and accept the link. You can also paste it into Use a link after signing in. The link contains a bearer secret, so share it privately.
3. In the customer window, confirm a test checkout. Open Get help and submit a refund request. Print the receipt if desired.
4. Refresh the team window. Answer the support message, open the invoice, record a partial test refund, then close the case with a note. The customer sees the refund and case history. Refresh open conversations explicitly. Other pages periodically refresh.
5. In Settlements, select the payment and refund, then record a bank deposit. Enter an amount one paise short to trigger a discrepancy. Click the bank reference to inspect the batch and document or reopen a review. Review notes do not change the original postings.
6. In Team, generate a viewer or analyst invitation. Optionally enter an email to send a link restricted to that verified address. Leave the address blank to share a link manually. You can revoke a pending invite, change a member's role, or remove access. A revoked member loses subsequent API access. Invoice ownership is separate from membership.
7. Open **Reconcile** and run a comparison against workspace records. Filter open checks and record a review note. Use **Reports** for daily totals and CSV exports across 7, 30 or 90 days in Indian Standard Time. The bell shows recent updates with independent read status per account and workspace.
8. From an owner or analyst workspace, open Reliability lab to exercise the previous reconciliation engine and its 13 scenarios. The lab has separate data for each organization. Click the Settlewright logo to return to your personal portal.

Local links point at your computer. Sharing with another device requires deploying the server at a shared, secure URL. No public hosting is configured automatically.

## Permissions

| Capability | Customer | Viewer | Analyst | Owner |
| --- | --- | --- | --- | --- |
| Personal invoices, test checkout, receipts and support | Own only | Own only | Own only | Own only |
| Team invoices, payments, ledger, activity, cases and deposits | No | Read | Read | Read |
| Browse reports and reconciliation checks | No | Yes | Yes | Yes |
| Run reconciliation or review exceptions | No | No | Yes | Yes |
| Issue invoices, refund, resolve cases, manage deposits | No | No | Yes | Yes |
| Open a team's isolated simulation lab | No | No | Yes | Yes |
| Invite members and manage access | No | No | No | Yes |

A registered customer can create their own organization. No registration grants system-wide administration. The sample account cannot create workspaces, redeem real invitations or escalate team access.

## Reconciliation and data model

All money is INR in whole paise internally. Test captures charge an illustrative 2% fee rounded to the nearest paise. A test refund reduces net proceeds without returning the original fee. The expected batch credit is the sum of captured amounts less fees and refunds. A mismatch is always visible. The review state records the operator's investigation independently.

### Compare without posting

In **Reconcile**, choose workspace records or a statement CSV and select **Run reconciliation**. A background worker checks posted invoices, split captures, refunds, fees, duplicate operations and bank credits. Review a result to see its evidence and any suggested amount match. Enter a note to review or reopen an exception. Earlier notes stay in Activity. Filter by status or reference and export every matching check.

Use the sample from **Download sample CSV** for a starting invoice ID. A statement covers the full workspace, so a partial export can produce missing-payment warnings. Use plain unquoted CSV, at most 2 MB and 10,000 data rows. The first field is Gateway, Stripe, Razorpay or Bank. Amounts and fees use decimal rupees. Capture and refund amounts are positive. Bank deposits can be negative. Each source ID should be unique.

```csv
source,id,invoice,reference,kind,amount,fee
Gateway,C1,INV-EXAMPLE,B1,capture,70.00,1.40
Gateway,C2,INV-EXAMPLE,B1,capture,30.00,0.60
Gateway,R1,INV-EXAMPLE,B1,refund,10.00,0
Bank,D1,,B1,deposit,88.00,0
```

### Record deposits

For bank CSV import, select Settlements → Import CSV → Download pending IDs. Use plain CSV with the header below. Each line is one deposit. Use actual pending payment identifiers separated by a vertical bar. Amounts are in rupees with at most two decimal places. Do not use thousands separators or quoted fields. Limit 100 deposits, 200 operations per deposit, 1,000 operations per file, 200 KB total.

```csv
reference,amount,payment_ids
DEP-001,980.00,PAY-EXAMPLE1
DEP-002,720.25,PAY-EXAMPLE2|PAY-EXAMPLE3
```

Choose **Preview deposits** to see expected amounts, reported deposits and differences. Closing the preview leaves all payments pending. **Import and reconcile** rechecks the original file against the latest pending records. A missing, reused or foreign payment aborts the entire file. A monetary difference creates a mismatch for human review. A negative amount can represent a refund batch. Direct integrations can continue to call `POST /api/bankfile`. The new read-only `POST /api/bankpreview` accepts the same JSON fields `org` and `csv` and requires analyst or owner access.

In **Settlements**, search by bank reference or choose **Needs review** to see unresolved differences. Reviewed deposits retain their original amounts and difference. For manual deposits, the confirmation dialog shows the shortfall or excess while you type. The payment and ledger CSV exports are reports. The lab accepts a different three-source format with integer paise in `lab/examples`.

**Ledger** accepts a posting, invoice, deposit reference, account or INR amount. Search treats wildcard characters literally. Payments, Activity and Ledger export all matching rows. Each list page contains up to 25 records.

**Home** requests `GET /api/home?view=Home&tab=Invoices&page=0` with an optional `org`. Activity shows seven records per page. Unpaid and Payments have independent queries. Totals and the 30-day trend cover the full authorized account. Quick search, receipts and linked transactions load on demand. Legacy clients can still use `GET /api/home` without a view and `GET /api/team`.

Known gateway fees must be whole paise, at least zero and below the transaction amount. The statement CSV uses INR with up to two decimal places. Unknown provider fees leave the net amount unknown. Bank entries require a zero fee.

## Server configuration

The standard `npm start` path uses PostgreSQL and fails if DATABASE_URL is absent. It never silently falls back to SQLite. The app uses a connection pool, parameterized SQL and a single checked-out client per transaction. PostgreSQL and offline mode use the same relational schema and service logic. Each database has separate immutable-record triggers. Business data is authorized in the application using memberships, ownership checks and organization-scoped queries, with composite foreign keys as a second line of defense. PostgreSQL row-level security is not enabled.

Compose runs a one-time migration before starting the app. The non-login role `rf_owner` owns the schema, tables and triggers. The runtime account `rf_app` cannot create schema objects or truncate tables. It can only read and append to audit, journal and messages. The database has no published host port. Retain .env privately with your backups. Changing generated passwords after volume initialization does not rotate the database role. Docker's payments volume stores shared data and training stores lab files. Avoid `docker compose down -v` unless you intend to discard all local data.

For an existing PostgreSQL installation, follow the [migration steps](OPERATIONS.md#postgresql-ownership). Install dependencies with `npm ci`, supply DATABASE_URL for rf_app through your shell, then run `npm start`. Host defaults to 127.0.0.1 and port to 4280.

Password login allows up to 12 failures per normalized email in five minutes and 40 per IP per minute. A valid password clears that email's failure counter and releases that request's IP slot. Separate limits protect signup, email and second-factor attempts. Password hashing has a per-process concurrency cap.

| Variable | Use |
| --- | --- |
| DATABASE_URL | PostgreSQL connection URL in server mode |
| HOST, PORT | Listener address and port. Offline mode binds only to loopback. |
| RF_DB | Path for the offline portal database, default data/portal.sqlite |
| RF_DEMO=0, RF_LAB=0 | Disable anonymous sample sessions or the training lab |
| RF_HTTPS=1 | Use Secure host-only cookies. Always enabled in production. |
| NODE_ENV, RF_MAIL_MODE | Production enforces Resend. Private Compose uses Mailpit. Offline mode uses off. |
| RF_AUTH_SECRET | Random secret shared by all replicas in an email-enabled environment. Keep private. |
| RF_PUBLIC_ORIGIN, RF_MAIL_FROM, RESEND_API_KEY | Canonical HTTPS origin, verified sender and sending key for production. |
| RF_TRUST_PROXY, RF_PG_POOL | Trusted edge client-IP handling and database connection budget. See the deployment guide. |
| RF_HOOK_ORG, RF_HOOK_SECRET | Bind the optional capture webhook to exactly one organization. Disabled by default. |
| RF_OPENAI_KEY, RF_MODEL | Optional lab-only assistant. Pass through explicitly when enabled. Never include keys in client code. |

The optional `POST /hooks/capture` accepts signed synthetic captures. Use JSON with fields event, invoice, kind (capture), and amount (integer paise, exact invoice amount). Compute X-Signature as hex HMAC-SHA256 over the exact body using RF_HOOK_SECRET. The server takes organization identity from configuration. Repeated events cannot double-post the same invoice. This endpoint simulates one capture per invoice. The separate lab models multiple captures, late payments and out-of-order delivery.

## Source and verification

- `backend/schema.sql` defines users, sessions, organizations, memberships, link tokens, invoices, payments, journal pairs, settlements, reviews, support threads, delivery records and audit history.
- `backend/db.ts` contains the PostgreSQL and offline SQLite adapters. `backend/service.ts` contains accounting rules and access-scoped actions.
- `backend/auth.ts` and `backend/mail.ts` implement registration, account recovery, attempt limits, session management and retryable delivery.
- `backend/deposits.ts` validates CSV rows and calculates expected amounts for previews and posting.
- `web/` is the React TypeScript client. `public/` is its prebuilt output. Run `npm ci` once and `npm run build` after editing the source. Format with `npm run format` and verify with `npm run format:check`. Docker builds the client from source and installs only server dependencies in the runtime image.
- `lab/` contains the isolated simulation engine, queue worker and operator UI.
- `tests/` includes domain, HTTP, authorization and browser workflows. See [Verification](../VERIFICATION.md).
- Inter, Manrope, React, React DOM, Scheduler, Lucide, QRCode and DijkstraJS licenses are in `licenses/`. The lab icon license is also included.

## Limits before a public deployment

Keep payments simulated and use synthetic data. Passwords use salted scrypt, and sessions expire after eight hours. Invitation links expire in seven days and can be used once. Emailed invitations require the intended verified address. Manual links are bearer credentials. Production disables demo sessions and the local lab. Before broader use, verify real email delivery, configure independent backups and monitoring, test recovery and load under expected conditions, define retention policies and confirm that owner MFA is enforced. Demo records remain in the local database after sign-out.

The portal pages dashboard activity, invoices, payments, support, settlements, audit and ledger rows. Large CSV downloads stream in chunks. The older JSON exports and unfiltered home endpoint remain available for compatibility and can return full histories. There is no automatic migration of earlier sandbox histories.

## Private release testing

See [staging, monitoring and test results](READINESS.md) and the [security review](SECURITY-REVIEW.md). Run `npm run ops:up` for an independent HTTPS deployment with owner MFA, Mailpit and local monitoring. It uses separate credentials and volumes. Use `npm run ops:stop` to pause it. The original app on port 4280 is independent. See the [operations guide](OPERATIONS.md) before upgrading an existing database or backup service.
