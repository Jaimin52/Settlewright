# Settlewright on Railway with Resend

## Current deployment

Run `Start-PostgreSQL.cmd` on Windows to use the private Docker environment. The [app](http://127.0.0.1:4280) and [Mailpit inbox](http://127.0.0.1:8025) listen on loopback. PostgreSQL has no published port. Mailpit captures all messages on this machine, including reset codes. Anyone who can reach the inbox can read them. Use synthetic addresses and credentials. Keep this inbox private.

The production image and [Railway configuration](../railway.json) are prepared for a separate environment. No cloud project, public domain, email subscription, DNS changes or paid resources were created. The project still simulates all payments.

## When you choose to publish

1. Create a dedicated Railway project and a PostgreSQL service. Use a fresh database. Run the [PostgreSQL migration](../docs/OPERATIONS.md#postgresql-ownership) using an independent administration connection from the source checkout. Confirm the provider supports creation of a non-login owner, role switching and schema ownership changes. Run this step before deploying each schema change. For a managed database, follow the provider's connection and TLS requirements. [Railway PostgreSQL variables](https://docs.railway.com/databases/postgresql)
2. In Resend, verify a domain you control, publish the required DNS records, then issue a sending-only API key scoped to that domain. Use a sender on the verified domain. [Resend domain setup](https://resend.com/docs/dashboard/domains/introduction)
3. Add an app service from the directory containing `Dockerfile`, `package.json` and `railway.json`. A sanitized source archive may be extracted first and placed in a private repository. The Dockerfile builds the client and runs Node as a non-root user. The app reads Railway's assigned port. Leave the start command unset. Docker Compose, the local inbox and the lab volume are local-only. [Railway configuration](https://docs.railway.com/config-as-code/reference)
4. Choose one Railway or custom HTTPS domain. Set the service variables described below, using [the template](railway.env.example). Keep secrets in Railway's variable manager. Enable `RF_REQUIRE_OWNER_MFA=1` on every replica, review the [owner enrollment policy](../docs/SECURITY-REVIEW.md) and test account recovery first. Use separate values for staging and production. The image fails startup if required production settings are missing.
5. Deploy, wait for `/health` to return HTTP 200 and verify the exact public origin. Check that demo access is disabled. Use a mailbox you control to register and reset a test password. Check Resend delivery status, code expiry, rejected reuse and session invalidation in another browser. These external checks remain pending until a provider is configured.

## App service variables

| Name | Value |
| --- | --- |
| NODE_ENV | `production` |
| DATABASE_URL | Private connection URL for rf_app. Keep administrator credentials in the migration environment only. |
| RF_PUBLIC_ORIGIN | Exact canonical origin, such as `https://settlewright.example.org`, without a path or trailing slash. Only this host is accepted outside health checks. |
| RF_AUTH_SECRET | Generate 32 random bytes using `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` in a private terminal. Share the value only with replicas of this environment. Preserve this secret across redeployments. Rotation invalidates sessions and pending codes and requires a migration plan for enrolled authenticator secrets. |
| RF_MAIL_MODE | `resend` |
| RESEND_API_KEY | Restricted Resend sending key |
| RF_MAIL_FROM | Plain sender address, such as `accounts@example.org` |
| RF_TRUST_PROXY | Set to `1` only behind an edge that sets and protects X-Real-IP. [Railway request headers](https://docs.railway.com/networking/public-networking/specs-and-limits) |
| RF_PG_POOL | Start at 5 per instance. Budget for simultaneous old and new replicas during a rollout. |
| RF_DEMO and RF_LAB | Set both to `0`. Production enforces this even if the flags are omitted. |

Optional provider and monitoring settings are listed in [the operations guide](../docs/OPERATIONS.md). Use a separate Google web client for the exact production callback. Never copy a personal test account’s complete payment history into a shared workspace. Require synthetic INR data only.

Do not use the local .env for a public service. Store the API key and authentication secret separately from the source tree. Do not publish the local SQLite data, inbox, Docker volumes or database credentials.

## Operations

- The app is stateless for production sessions, verification codes, delivery leases and request limits. These records live in PostgreSQL. Multiple instances can serve the same session without sticky routing. Start with one instance and add replicas based on measured demand. The automated Docker check uses two.
- Provision memory for up to three concurrent password hashes per instance in addition to Node and the database pool. Start with at least 1 GiB for the app, then measure real usage. Test the target concurrency and dataset before setting capacity claims.
- Monitor failed health checks, 429 and 5xx responses, delivery failures, queue age, pool utilization and application memory. A successful health check verifies database reachability. It cannot establish external email delivery.
- Mail delivery uses a 30-second claim lease, up to four attempts and [Resend idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys). An unavailable provider does not disable email verification. Check provider status and request a fresh code after recovery.
- Enable automatic backups and test a restore to a separate database before inviting external users. Deploy schema changes compatibly across releases and retain the previous app image for rollback. Rehearse failover and restore before relying on the service.
- Before handling any sensitive information, review MFA enforcement, data retention, privacy, incident response and external review. Keep the sandbox strictly for simulated payments.
