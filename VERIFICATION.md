# Settlewright verification and architecture

## Local results

The Settlewright regression suite checks the page title, header brand, ledger download filename, authenticator issuer and Mailpit subject lines. The outage drill checks for HTTP 503 while PostgreSQL is stopped, followed by HTTP 200 and the original totals after recovery.

**Dashboard and access controls.** TypeScript, the client build, formatting and 99 local tests passed. The PostgreSQL suite passed 30 tests with the restricted runtime role. The isolated upgrade test installs the schema, simulates previous ownership, reruns the migration, and checks permission denial and trigger rejection separately on journal, audit and messages. The [operations guide](docs/OPERATIONS.md) covers the private upgrade and signup check.

The Windows development environment used Node 24.21.0, npm 11.19.0, Docker Engine 29.10.2 and Compose 5.8.1. The Linux runtime uses Node 24 Alpine as user `node`. PostgreSQL 17.12 used a dedicated volume, and the non-login role `rf_owner` owns the 24 portal tables after migration.

| Check | Result |
| --- | --- |
| Original SQLite baseline | 69 passed before edits |
| TypeScript and client build | Passed, including type checks for lab workers and TypeScript tests |
| Local suite | 99 passed, including fee boundaries, login buckets, lab errors, page totals and export parity |
| PostgreSQL | 30 portal tests passed, including snapshot consistency and production configuration checks |
| Browser | Ten workspace pages passed at 320, 390, 1024 and 1440 pixels in the disposable Docker stack. Two replicas shared PostgreSQL and a private Mailpit inbox. |
| Recovery | Rolled version 2 back and reapplied it. Decrypted a fresh snapshot, restored to a new database, reapplied permissions and matched counts and content fingerprints across all 24 public tables. |
| Local read test | 200 authenticated dashboard and ledger reads passed at concurrency 8 in the disposable stack. Median latency was 24 ms, p95 was 48 ms and the maximum was 84 ms. |
| npm audit | Zero known vulnerabilities for the tested lockfile. |

**Earlier private upgrade.** The ownership migration committed in the existing private PostgreSQL database. A metadata check confirmed all 24 tables belong to rf_owner, no table allows rf_app to truncate it, and the three TRUNCATE triggers are enabled. The local Mailpit test found the verification message after 205 ms. The recipient appeared in an already-open inbox and after refresh. Verification, a fresh sign-in and the repeat signup notice passed with a single synthetic account.

**Identity and delivery.** The disposable Docker suite runs the private launcher’s two-tab signup test against its own app and inbox ports, then runs the cross-replica browser workflows. Playwright created accounts using actual messages captured in Mailpit, changed a password, signed out another session, reset a forgotten password and attempted code reuse. A verification submitted simultaneously to two replicas succeeded once. A production-mode test used an isolated PostgreSQL fixture and checked host and origin handling, secure cookie flags, HSTS and disabled demo and lab access. Resend's HTTP request format and failure handling were tested with a stub. No live email was sent and no cloud deployment was performed.

The two portal runs share most of their tests. The lab uses SQLite under both configurations. Tests used temporary paths or a disposable Compose project. The six original SQLite files and sidecars retained their initial SHA-256 hashes.

**New workflows.** The two-replica test confirmed a wrong recipient cannot consume an emailed invitation, an authenticator can be enrolled from the mobile layout, a recovery code works only once and a pending login can be completed on a different replica. An identity test exercised Google PKCE generation, state expiry by consumption, subject linking, email mismatch and unverified claims locally. The real Google callback token exchange and live Resend, Stripe and Razorpay services remain untested. Local provider fixtures cover Stripe pagination, test keys, currency handling and unknown fees.

The browser also ran a workspace comparison, checked a CSV statement, reviewed an exception, downloaded filtered checks and a daily report, and marked notifications read. Tests include two competing review submissions, a stale worker lease, a 10,000-row input, a reset with two-step sign-in enabled and replay prevention. The Docker test authenticated the metrics endpoint and checked that anonymous requests are denied.

**Accounting and concurrency.** Fifty simultaneous checkout requests produced one capture and one fee posting. A signed provider delivery racing checkout also produced just one capture. A duplicate event did not repost it. Two CSV files claiming the same payments in reverse order produced one committed file and one conflict. Preview cancellation, invalid rows, stale payments, one-paise differences and review history were checked. The snapshot test committed a change on another connection and verified it became visible only after ending the original read.

**UI checks.** Browser tests exercise the public walkthrough and its link to the matching demo deposit, activity filters, 7, 14 and 30-day chart periods, workspace switching, search shortcuts and the mobile menu. The width checks cover 320 through 1440 pixels. The Docker suite compares JavaScript, CSS, the logo and fonts with the offline build. Mobile widths are tested in a browser, without physical devices.

**Browser coverage.** Playwright exercised the demo, narrow layouts, registration, team creation, invoice claims, checkout, support, replies, partial refunds, manual deposit variance, review, deposit filtering, CSV cancellation and confirmation, ledger search and downloaded CSV contents, viewer permissions and lab exception resolution. Local runs used Chromium and Edge. The lab's optional external explanation service used a stub in its unit test. No live model calls, real payment providers or remote CI runs were required.

## Reproduce

Use Node 24.14 or later and run the following in the directory containing package.json. On Windows, use npm.cmd and npx.cmd if PowerShell restricts scripts.

```sh
npm ci
npm run check
npm run build
npm test
npm run load
npx playwright install --only-shell chromium
npm run browser
npm run verify:docker
npm run verify:readiness
npm run audit:deps
npm run scan:image
```

An installed Chromium browser can also be selected with `BROWSER_PATH`. The prebuilt offline server works without installed packages. The full test suite uses the locked dependencies. Development, type checks and browser tests use the locked dependencies.

The Docker check requires Linux containers and Compose with support for [the override tag](https://docs.docker.com/reference/compose-file/merge/#replace-value). It rebuilds the offline client, starts a separate randomly named project with temporary credentials and loopback ports, checks health and compares both JS and CSS files. It runs portal tests with the application role and drives the built app in the browser. Cleanup targets only this generated test project. A forced process termination may leave a project named `sw-test-…` visible in `docker compose ls -a`. The regular app keeps PostgreSQL private to its Docker network.

For an independent PostgreSQL installation, set `RF_TEST_PG=1` and `DATABASE_URL` in a test shell and run `npm test` and `npm run browser`. Use a disposable database. These commands create data and install triggers. Unset both variables before switching back to offline testing.

## Architecture findings and changes

| Finding | Change and reference |
| --- | --- |
| Registration relied on an unverified address. | The mail-enabled flow creates accounts only after an expiring, single-use code. Reset responses are generic and new passwords invalidate old sessions. See [OWASP password recovery](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html) and [authentication guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html). |
| A refresh could combine invoices, payments and deposits from different commits. | The team snapshot uses one request and a read-only repeatable-read transaction on a single checked-out client. Writes keep their existing isolation level. See [PostgreSQL isolation](https://www.postgresql.org/docs/17/transaction-iso.html) and [node-postgres transactions](https://node-postgres.com/features/transactions). |
| Competing batch assignments could acquire rows in different orders. | Preview runs without locks. Confirmation validates the original file again, locks pending records in ID order and conditionally assigns every payment inside one transaction. See [PostgreSQL locking](https://www.postgresql.org/docs/17/explicit-locking.html). |
| Each refresh transferred all journal entries, even when the ledger was closed. | The new endpoint filters and pages 25 entries at a time, using a deterministic timestamp and ID sort. The UI ignores superseded search responses. See [React effect cleanup](https://react.dev/reference/react/useEffect). |
| Discrepancy counts included reviews already completed. | The UI separates open and reviewed differences and announces preview and filter results. See [W3C status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) and [modal dialog guidance](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/). |
| The previous image installed its own pg dependency and copied a prebuilt client. CI only checked Compose syntax. | Local and container builds now share the lockfile and compiler configuration. CI starts the stack and runs browser tests. See [npm ci](https://docs.npmjs.com/cli/v11/commands/npm-ci/), [multi-stage builds](https://docs.docker.com/build/building/multi-stage/) and [Compose readiness](https://docs.docker.com/compose/how-tos/startup-order/). |

See [private readiness drills](docs/READINESS.md) for HTTPS, monitoring, failure recovery, image scans and 100,000-transaction tests.

## Remaining limits

The legacy home and team APIs retain full histories for compatibility. The current interface pages activity, invoices, payments, support and ledger entries. Settlement lists use independent 25-row pages. The portal streams large exports while the compatibility JSON exports can still consume substantial memory. Offset paging is consistent within a request, but new postings may shift subsequent pages. Growth would justify cursor pagination, incremental dashboard summaries. Lab databases and workers are local to each instance. Production request limits, sessions and email delivery claims are shared through PostgreSQL. In-process password hash concurrency limits protect individual instances. See [architecture diagrams](docs/ARCHITECTURE.md) and the [operations guide](docs/OPERATIONS.md) for the queue, recovery and provider boundaries. A public deployment would also need the identity, operational and data-retention controls in the [README](README.md). These checks establish functional behavior on synthetic data and give no throughput guarantee.
