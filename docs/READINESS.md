# Private release report

All checks below ran locally using synthetic financial records. This release keeps the regular private app separate from the HTTPS staging deployment. It creates no external hosting, mail account, subscription or paid resource.

## Open the private environment

| Service | Address | Access |
| --- | --- | --- |
| HTTPS staging | [localhost on port 4443](https://localhost:4443/) | Separate database. Register with a synthetic address and enroll an authenticator before creating a workspace. |
| Staging inbox | [Mailpit on port 8026](http://127.0.0.1:8026/) | Read signup and reset codes here. Only local users should have access. |
| Monitoring | [Grafana on port 3300](http://127.0.0.1:3300/d/settlewright) | User `admin`. The initial password is the RF_GRAFANA_PASSWORD entry in the private file `data/ops.env`. |
| Private app and inbox | [App on port 4280](http://127.0.0.1:4280/) and [Mailpit on port 8025](http://127.0.0.1:8025/) | Existing accounts and data remain here. This stack uses a separate database from HTTPS staging. |

Use Node 24.14 or newer, current Docker Compose with override support, Linux containers and a Chromium browser. From this directory, run `npm ci`, `npx playwright install chromium`, then `npm run ops:up`. Check services with `node scripts/ops.mjs status` and pause staging with `npm run ops:stop`. Starting again reuses credentials and volumes. Never commit or share the data directory. The generated credentials and staging certificate belong to this installation.

Caddy issues a local certificate. Browsers may warn because the issuer is private. No OS or browser trust settings are changed. The following command checks TLS against the exported public CA on Windows. Use a dedicated test browser profile if you choose to trust this CA. Do not disable certificate verification globally.

```powershell
curl.exe --cacert data/staging-root.crt https://localhost:4443/health
```

The staging app uses Mailpit with HTTPS, secure cookies, proxy host and origin checks, mandatory owner MFA and disabled demo and lab features. The separate production configuration requires Resend. Port 4280 serves the regular private deployment. See [migration, rollback and encrypted restore](OPERATIONS.md) before upgrading that project.

## Local results

The tables combine the reference benchmark with subsequent regression checks. These timings are individual observations on a local machine.

| Check | Observed outcome |
| --- | --- |
| Standard suite | Formatting, TypeScript, production client build, 99 local tests, 30 PostgreSQL checks and offline and two-replica browser workflows passed. The suites overlap. |
| Signup and MFA | The two-tab Mailpit check found the message after 228 ms. The account verified and signed in again. HTTPS enrollment, recovery login and owner restrictions passed. |
| Migration and recovery | Rolled back v2, applied it again, checked grants and protected records. A new encrypted snapshot was decrypted and restored to a new database. After reapplying the migration, counts and row fingerprints matched all 24 public tables. |
| Large workspace | 100,000 invoices and captures, 208,000 journal rows, 8,000 deposits and 20,000 pending payments. Independent pages, cross-page selection, filters, report totals, invalid parameters and a download of 100,000 payments plus the CSV header passed. |
| Recovery under interruption | Stopped the disposable app during a claimed job. After the 90-second lease expired the next attempt completed, with one completion audit record. Stopping PostgreSQL failed the health check. Restarting it restored access through the same session with correct counts and balances. |
| Monitoring | Verified a live database metric, six Prometheus alert rules, Loki log ingestion, eight Grafana panels and both Grafana data connections. |
| Software scans | npm audit reported zero known findings. Trivy reported zero findings for the final app image. Trivy warned its end-of-life list lacked Alpine 3.25. The scan does not establish OS support status. |

### Throughput and query changes

Each synthetic viewer made six authenticated API reads in the [k6 per-user scenario](https://grafana.com/docs/k6/latest/using-k6/scenarios/executors/per-vu-iterations/). The mix covers two dashboard tabs, payments, ledger, invoices and settlements. The test requires the exact request count, zero failed requests and correct page lengths and counts. k6 talks to the app over the isolated Docker network. TLS and interactive workflows are exercised separately.

| Concurrent viewers | Successful checks | Median | 95th percentile | Slowest |
| ---: | ---: | ---: | ---: | ---: |
| 10 | 60 / 60 | 156 ms | 293 ms | 325 ms |
| 50 | 300 / 300 | 864 ms | 1.09 s | 1.20 s |
| 100 | 600 / 600 | 1.52 s | 1.79 s | 1.97 s |

The first 100-viewer trial produced ten database space errors and 6.18 s at the 95th percentile. The Compose database now has 256 MiB of shared memory. Workspace payment queries skip redundant invoice joins when an existing composite foreign key already enforces that relationship. Customer queries and searches still use the needed joins. The final EXPLAIN ANALYZE comparison for a scoped payment count and sum measured 115.455 ms with the join and 24.001 ms without it. PostgreSQL used rf_ledger_page for the latest 25 entries. Times vary with hardware, cache and other work. This short read test makes no sustained capacity or write throughput guarantee.

## Reproduce and monitor

- `npm run verify:docker` creates a random project for two replicas, Mailpit, PostgreSQL permissions, migration reversal, browser workflows and full restore verification.
- `npm run verify:readiness` creates a second random project for the 100,000-row fixture, MFA, HTTPS, k6, monitoring and interruption tests. Both commands remove their own temporary containers and volumes afterward. Avoid running the load drill alongside another benchmark.
- `npm run audit:deps` checks npm advisories. `npm run scan:image` saves a local image for scanning without sharing the Docker socket. The report is in `data/security/trivy.json`. The script fails on high or critical findings with a published fix. Image and advisory downloads require internet access. The workflow in .github/workflows/verify.yml defines the checks for future CI. It was not run on a hosted runner.
- [Prometheus](https://prometheus.io/docs/prometheus/latest/configuration/configuration/) scrapes every five seconds with a private token. It retains up to seven days or 512 MB of data. [Loki](https://grafana.com/docs/loki/latest/setup/install/docker/) is internal with a seven-day retention policy. Check Docker disk space for logs, PostgreSQL and snapshots. The monitoring services share this machine.
- Inspect Grafana for availability, latency, errors, database contention, worker queue, pending email, memory and request logs. The alert rules cover downtime, stale work, pending codes, server errors, lost logs and lock waits. No external notifications are configured.

## Public launch boundary

Keep using synthetic data. The legacy full history endpoints remain for API compatibility. Large offset queries, deep searches and full-workspace aggregates can become expensive. Evaluate longer mixed read/write loads before setting a service objective. Database backups and keys remain on one host. External delivery, independent disaster recovery, secret rotation and incident notification need operator validation. See the [security review](SECURITY-REVIEW.md) and [Railway package](../deploy/RAILWAY.md).
