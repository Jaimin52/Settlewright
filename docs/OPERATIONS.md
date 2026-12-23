# Private deployment runbook

## Check local email delivery

The Mailpit UI at [127.0.0.1:8025](http://127.0.0.1:8025) should show **Verify your Settlewright email** for a new signup. After registration the same action generates **Your Settlewright account** with instructions. Use the password reset flow for a verified address. An immediate repeat within 30 seconds reuses the last message. A pending response means the app has yet to confirm delivery. Check the inbox and wait for the retry window before requesting another code.

On Windows, `Verify-Private.cmd` builds the app, saves a separate pre-upgrade archive, applies the database migration, replaces the app container and runs the signup check using Edge if available. Start Docker Desktop first. The launcher waits for the database and inbox and runs the backup in a one-off container. To check an already updated app, run `node scripts/check-inbox.cjs` from this folder with Playwright Chromium installed or set BROWSER_PATH to the browser executable. Each successful run leaves a synthetic test account and local messages. The check uses fixed loopback addresses, verifies the delivery mode, reads only its generated recipient's message, verifies the code, signs in again, and tests repeat signup. For disposable data use `npm run verify:docker` instead.

## Start the private stack

Use the directory containing `compose.yaml`. Docker Desktop should be running Linux containers. Launch `Start-PostgreSQL.cmd` or use these commands.

```sh
node scripts/setup.mjs
docker compose up --build -d --wait
docker compose ps
docker compose exec -T db pg_isready -h 127.0.0.1 -U rf_app
docker compose run --rm --no-deps -T backup verify
```

The [portal](http://127.0.0.1:4280), [database health check](http://127.0.0.1:4280/health) and [test inbox](http://127.0.0.1:8025) are local. Mailpit accepts synthetic addresses, stores up to 100 messages and expires them after one hour. Do not send sensitive data to this inbox. Keep the app running with Docker Desktop. To pause later, use `docker compose stop`. Restart with `docker compose up -d --wait`. Keep the volumes and the private `.env` when upgrading.

## Existing installations

Keep the original .env and data/ops.env files private. Fresh installations default to the settlewright database and separate settlewright and settlewright-ops Compose projects. For an existing deployment, keep its original Compose project name in COMPOSE_PROJECT_NAME and database name in SW_DATABASE in the corresponding private environment file. Check the project and volume names before starting a renamed checkout. Both environments must use distinct project names.

The RF_ configuration keys, restricted PostgreSQL roles and session cookie names are stable compatibility identifiers. Existing authenticator entries still work under their original display label. New enrollments use Settlewright. The new monitoring series and dashboard use the settlewright prefix. Earlier historical data stays in its original series.

## PostgreSQL ownership

Compose uses the `migrate` service on startup. A successful one-shot container exits with code 0. The runtime verifies its permissions before serving requests. PostgreSQL schema changes are serialized and committed together. The [PostgreSQL privilege model](https://www.postgresql.org/docs/17/ddl-priv.html) keeps ownership separate from runtime rights. A [statement trigger](https://www.postgresql.org/docs/17/sql-createtrigger.html) also rejects TRUNCATE on audit, journal and messages.

For an existing private Compose deployment, run these commands in order. Stop if any command fails. The upgrade archive is outside the seven-day rotation. Record its name for recovery and manage retention separately.

```sh
docker compose build app
docker compose up -d --no-recreate --wait db mailpit
docker compose run --rm --no-deps -T backup before-upgrade
docker compose run --rm --no-deps -T migrate
docker compose up -d --no-deps --wait --wait-timeout 90 app
docker compose up -d --no-deps --wait backup
```

If an earlier interactive upgrade pauses at a table listing, press `q` in its terminal to dismiss the pager. Wait for `COMMIT` before starting the app. An app-only build with `--no-deps` skips the migration. The verification launcher and commands above run it explicitly without allocating a terminal.

For standalone PostgreSQL, use a dedicated database owned by a separate administrator. Create the restricted login once with `CREATE ROLE rf_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE`. Set its password interactively with `\password rf_app` in psql. Connect to that database with a deployment administrator that can create roles, transfer objects and switch to rf_owner. From the checkout, run `psql -X -f scripts/migrate.sql` with that connection configured through PostgreSQL client settings. The script uses the public schema, adopts the previous rf_app tables, creates rf_owner if needed and installs the grants. Never grant rf_owner membership to rf_app. Add any new portal tables to the migration's managed table list alongside their schema definitions.

### Reverting schema version 2

The baseline (v1) preserves ownership and financial record guards. The deployment administrator tracks applied versions in `rf_admin.versions`. A database from a newer release is rejected. The second version adds seven indexes. Schedule a maintenance window because index creation and removal may wait for or block writes. Keep a verified backup and the previous application image. For the v2 to v1 rollback, stop traffic and workers first. Run this command once, then run the previous compatible application.

```powershell
docker compose run --rm --no-deps -T migrate psql -X -f /migration/scripts/migrations/rollback-002.sql
```

Applying the standard migration restores v2. Both directions are transactional. An unsuccessful migration leaves the preceding version in place. A future destructive change needs a tested reverse migration or a verified restore. Never revert the baseline security grants.

## Backups and restoration

The upgraded backup service streams [pg_dump](https://www.postgresql.org/docs/17/backup-dump.html) into GnuPG with AES-256. It decrypts and checks the archive listing before replacing a UTC weekday slot in the snapshots volume. The schedule runs at startup and every 24 hours. Health checks require a snapshot younger than 26 hours. Upgrade archives are retained separately until an operator reviews them. Earlier plaintext archives stay untouched. Upgrading doesn't protect old copies retroactively.

Keep the backup_keys volume separate from snapshots. Losing its key makes these encrypted archives unrecoverable. Protect an independent copy of the key, database credentials and RF_AUTH_SECRET outside the machine under separate access controls. The same Docker host can access both volumes. The archive excludes roles, deployment metadata, inbox, environment, SQLite and lab data. Keep independent protected backups before relying on the machine.

Run these steps for the default project after upgrading. Use a fresh database name for each rehearsal. The restore service refuses the live database name and stops on existing destinations. To restore a pre-upgrade file, pass its exact upgrade filename as the argument after the new database name.

```powershell
docker compose run --rm --no-deps -T backup once
if ($LASTEXITCODE) { throw 'Snapshot failed' }
docker compose run --rm --no-deps -T backup verify
if ($LASTEXITCODE) { throw 'Archive verification failed' }
docker compose run --rm --no-deps -T restore rf_restore_check
if ($LASTEXITCODE) { throw 'Restore failed' }
docker compose run --rm --no-deps -T -e PGDATABASE=rf_restore_check migrate
if ($LASTEXITCODE) { throw 'Grant verification failed' }
docker compose exec -T db psql -U postgres -d rf_restore_check -c 'SELECT count(*) FROM payments'
```

The restore uses a single transaction in a separate database. Compare all balances and row counts before considering cutover. The automated drill in `npm run verify:docker` checks every public table in a disposable project. Railway does not run these Compose services. Independent backups, recovery objectives and a tested cutover are still needed for a hosted deployment.

## Monitoring

The [private readiness stack](READINESS.md) provisions Prometheus, Grafana and Loki. Running it creates an independent database and inbox. It does not monitor or migrate the separate app on port 4280.

- `GET /health` checks the database and returns HTTP 503 if the query fails or takes longer than 2.5 seconds. `GET /metrics` requires `Authorization: Bearer <RF_METRICS_TOKEN>`. If the configured secret is shorter than 32 characters the endpoint is disabled. Local setup generates a random value. Keep it out of URLs, browser code, logs and documentation.
- Prometheus gauges include process memory and uptime, queued, running and stale jobs, failed jobs in the past day and pending email counts. Database gauges are shared across replicas. Use their maximum when aggregating. Check sustained queue growth, expired leases and unsuccessful provider responses. Configure a separate scraper and alerts when publishing.
- For an app failure inspect `docker compose logs --tail 50 app`. For missing messages check Mailpit health, the invitation state and delivery attempt warnings. Run `npm run load` for a bounded local test against a temporary server. The default run uses 200 authenticated dashboard and ledger reads at concurrency eight. The Docker check runs this against a disposable PostgreSQL replica. Neither test establishes capacity for write-heavy workloads.

## Optional integrations

These are disabled with blank credentials. Use synthetic data and dedicated test identities. Avoid connecting valuable third-party accounts to a shared test inbox.

| Integration | Configuration and behavior |
| --- | --- |
| Google | Configure a web OAuth client with the exact callback `http://127.0.0.1:4280/auth/google/callback` for private testing or your HTTPS origin plus `/auth/google/callback` for deployment. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET together. Register and verify an account first, then use Account security → Connect Google. Sign in with the linked account later. |
| Stripe | Set RF_GATEWAY_ORG to the workspace ID and STRIPE_TEST_KEY to a dedicated [test key](https://docs.stripe.com/keys) beginning with `sk_test_`. Sync reads [charges](https://docs.stripe.com/api/charges/list) with expanded balance transactions. An absent fee or a different settlement currency leaves the net unknown. |
| Razorpay | Use the same workspace binding and set RAZORPAY_TEST_ID beginning with `rzp_test_` plus RAZORPAY_TEST_SECRET. The adapter reads [payments](https://razorpay.com/docs/api/payments/fetch-all-payments/) in batches of 100. |
| Resend | Use the [Railway deployment guide](../deploy/RAILWAY.md). The private Compose app always routes mail to Mailpit. |

Use the workspace ID returned by the authenticated `/api/home` response under `teams`. Do not reuse test accounts containing other organizations’ records. An enabled adapter imports all captured INR charges in the configured test account, up to 50 pages. For matching, set `invoice_id` and `bank_reference` in Stripe metadata or Razorpay notes. A cumulative refunded amount is attributed to the charge’s reference. Use a CSV for refunds settled separately. Provider pages can change while a fetch is in progress. Confirm results against a fixed export before resolving exceptions. These adapters only read test data. They never create transactions.
