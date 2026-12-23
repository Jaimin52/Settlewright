# Settlewright

[![CI](https://github.com/Jaimin52/Settlewright/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/Jaimin52/Settlewright/actions/workflows/verify.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-20232A?style=flat-square&logo=react&logoColor=61DAFB)
![Node.js](https://img.shields.io/badge/Node.js-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?style=flat-square&logo=docker&logoColor=white)

Settlewright helps a finance team answer a simple question. **Did the bank deposit match what customers paid, after fees and refunds?** It compares invoices, payment records and bank deposits, flags differences and preserves the evidence behind each review.

Built with React, TypeScript, Node.js and PostgreSQL. The offline demo uses SQLite. All payments are simulated in INR.

[User guide](docs/GUIDE.md) · [Architecture and database](docs/ARCHITECTURE.md) · [Test results](VERIFICATION.md) · [Performance and recovery](docs/READINESS.md) · [Security review](docs/SECURITY-REVIEW.md)

![Northline Studio dashboard with payment activity and a ₹25 deposit discrepancy](docs/images/workspace.png)

## Try the demo

Install Node.js 24.14 or newer and extract the project. The compiled client is included. No account, dependency installation or external API keys are needed for this walkthrough.

On Windows, double-click **Start-Local.cmd**. On macOS or Linux, run the following from the project directory.

```sh
node server.ts --local
```

Open [the local app](http://127.0.0.1:4280). Stop the server with Ctrl+C. If another app already uses port 4280, set `PORT` to an available port and start with the Node command above.

### Investigate a short deposit

1. Choose **Try the demo**. Switch from the personal account to **Northline Studio** using the workspace selector.
2. The overview flags **DEP-2004**. Open **Settlements** and choose **Needs review** to isolate the discrepancy.
3. Open **DEP-2004** and follow the linked **Weekend workshop** transaction back to its invoice.

| Customer payment | Processing fee | Expected payout | Bank deposit | Difference |
| ---: | ---: | ---: | ---: | ---: |
| ₹1,250 | ₹25 | ₹1,225 | ₹1,200 | **−₹25** |

The fee already reduced the expected payout. The remaining ₹25 shortfall needs investigation. Recording a review preserves the original amounts.

![The Needs review filter isolates the bank deposit that is ₹25 short](docs/images/settlements.png)

The team demo is read-only. To create invoices, import a CSV or review exceptions, follow the [two-account walkthrough](docs/GUIDE.md#try-the-product). Use [PostgreSQL and Mailpit](docs/GUIDE.md#register-and-recover-an-account) to test email verification locally.

## Engineering decisions

| Problem | How Settlewright handles it |
| --- | --- |
| Checkout and gateway notifications may arrive together | [Posting logic](backend/postings.ts) uses transactions and unique operation identifiers to prevent double posting. Amounts use integer paise. |
| Several businesses share one database | [Access checks](backend/security.ts) enforce workspace roles. [Composite foreign keys](backend/schema.sql) keep payments tied to invoices and deposits in the same workspace. |
| An amount can match the wrong deposit | [Matching rules](backend/matching.ts) distinguish reference matches from suggestions based on amount alone. Uncertain matches stay open for review. |
| A worker may stop midway through a run | [Reconciliation workers](backend/reconciliation.ts) claim jobs with expiring leases. An interrupted job can be reclaimed, and a stale attempt cannot overwrite the result. |
| Exporting an entire ledger may exhaust memory | [CSV downloads](backend/csv.ts) stream batches of 500 rows from a consistent database snapshot. |

## What the tests demonstrate

The [local benchmark](docs/READINESS.md#throughput-and-query-changes) used **100,000 synthetic payments** and **208,000 journal entries**. The first 100-user run produced ten failed reads. After removing redundant SQL joins and increasing PostgreSQL shared memory, all 600 reads at that load passed. The 95th-percentile latency fell from 6.18 s to 1.79 s.

The benchmark measures short, authenticated read workloads on one machine. The [recovery tests](VERIFICATION.md) separately cover competing writes, database outages, interrupted jobs and encrypted backup restoration across 24 tables.

## Run the checks

```sh
npm ci
npm run check
npm run build
npm test
npx playwright install chromium
npm run browser
```

For the PostgreSQL and monitoring suites, start Docker with Linux containers and run `npm run verify:docker` followed by `npm run verify:readiness`. Each suite creates its own temporary project. The [operations guide](docs/OPERATIONS.md) covers migrations and recovery.

## Deployment scope

The [private HTTPS setup](docs/READINESS.md) includes owner MFA, Mailpit, Grafana, Prometheus and Loki. [Railway and Resend configuration](deploy/RAILWAY.md) is included for later deployment. External delivery and live provider integrations have not been verified. Use synthetic data only.
