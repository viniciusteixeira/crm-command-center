# CRM Command Center

[![CI](https://github.com/viniciusteixeira/crm-command-center/actions/workflows/ci.yml/badge.svg)](https://github.com/viniciusteixeira/crm-command-center/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%3E%3D20-339933)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![License](https://img.shields.io/badge/license-MIT-blue)

[Leia em português](./README.pt-BR.md)

An operations console that turns **warehouse SQL into prioritised, deduplicated alerts** for a CRM
team in online gambling (iGaming). It watches the data, tells the right people on the right
channel when something looks wrong, and keeps the noise down so the team keeps reading.

> The interface and the seeded rule texts are in Portuguese (pt-BR) because the tool was built for a
> Brazilian operation. Code, comments in docs and this README are in English.

## Screenshots

The data in these screens is fictional: a demo bonus-abuse campaign seeded locally.

| Dashboard | Alerts |
| --- | --- |
| ![Dashboard with alerts by hour](./docs/screenshots/dashboard.png) | ![Alert list with severities and status](./docs/screenshots/alerts.png) |
| **Rules** (editable JSON config) | **Queries** (SQL editor) |
| ![Rule editor](./docs/screenshots/rules.png) | ![Query editor](./docs/screenshots/queries.png) |

**Channels:** one fictional channel per type (Slack, Telegram, e-mail, WhatsApp, webhook), with secrets masked.

![Notification channels](./docs/screenshots/channels.png)

## Table of contents

1. [The problem](#the-problem)
2. [How it works](#how-it-works)
3. [A rule, end to end](#a-rule-end-to-end)
4. [Design decisions](#design-decisions)
5. [Features](#features)
6. [Project layout](#project-layout)
7. [Run it locally](#run-it-locally)
8. [Configuration](#configuration)
9. [Tests and scripts](#tests-and-scripts)
10. [Security notes](#security-notes)
11. [Known limitations and roadmap](#known-limitations-and-roadmap)

## The problem

Three things go wrong in a betting operation, and a daily BI dashboard catches none of them in time:

- **Money moves faster than reports.** Bonus abuse, rapid withdrawals and multi-accounting happen
  in minutes. By D+1 the loss has already been cashed out.
- **Silent drops.** A payment gateway degrades or a CRM journey stops, hourly deposits fall, and
  nobody notices until the day closes.
- **Noise.** Naive scheduled queries repeat the same alert every run, in many chats, with no
  priority. People stop reading them.

This project answers with a small, explicit pipeline: query, evaluate, deduplicate, summarise,
route. Rules and queries are **data you edit in the UI**, so a new alert is a new query plus a new
rule, with no deploy.

## How it works

```mermaid
flowchart LR
  subgraph Scheduling
    S[Scheduler<br/>one cron per rule] --> Q[(BullMQ<br/>kpi-check)]
  end
  Q --> W[Worker]
  W -->|rendered SQL<br/>read-only guard| DS[(Databricks /<br/>BigQuery)]
  DS --> E[Rule engine<br/>deviation / threshold / topN]
  E --> D{Same case<br/>as last time?}
  D -- yes --> X[Drop]
  D -- no --> A[(Alert in Postgres)]
  A --> N[Notification queue]
  N --> C[Claude summary]
  C --> CH[Slack / Telegram /<br/>WhatsApp / e-mail / webhook]
  UI[React app] <-->|JWT| API[Fastify API]
  API <--> PG[(Postgres)]
  API --> Q
```

1. The **scheduler** registers one repeatable BullMQ job per enabled rule, using the rule's own cron.
2. The **worker** renders the query (`{{catalog}}`, `{{start}}`, `{{end}}`), checks that it is read-only,
   runs it on the right data source and caches the result in Redis.
3. The **rule engine** applies one of three evaluators and maps the value to a severity.
4. **Dedup** compares the new case with the last known version. Same case, same version: dropped.
5. New or changed alerts are stored, grouped into one digest per severity and queued.
6. A **notification worker** asks Claude for a short summary and delivers it to the channels chosen
   on the rule.

The three evaluators:

| Evaluator   | Looks at                                  | Typical use                                  |
| ----------- | ----------------------------------------- | -------------------------------------------- |
| `deviation` | one row: current vs. expected value       | hourly deposits below the usual for that hour |
| `threshold` | every row compared to a limit             | withdrawals above a value, per player         |
| `topN`      | the first N rows of an ordered query      | the 20 players burning the most bonus         |

## A rule, end to end

The seeded rule `bonus_abuse` flags players whose incentives today are large compared to what they
deposited. The query (shortened) returns one row per player:

```sql
SELECT h.user_id AS jogador,
       SUM(h.deposit_amount) AS deposito,
       SUM(<all incentive columns>) / NULLIF(SUM(h.deposit_amount), 0) * 100 AS incentivo_dep_pct
FROM {{catalog}}.gold.hourly_users_grouped h
WHERE DATE(h.reference) = CURRENT_DATE()
GROUP BY h.user_id
HAVING SUM(h.deposit_amount) >= 100
ORDER BY incentivo_dep_pct DESC
```

The rule that wraps it is plain JSON stored in Postgres:

```json
{
  "evaluatorType": "topN",
  "schedule": "*/30 * * * *",
  "config": {
    "metric": "incentivo_dep_pct",
    "topN": 20,
    "dedupWindowMin": 1440,
    "severityMap": { "critical": 300, "high": 150, "warning": 80 },
    "recommendedAction": "Review bonus eligibility and rollover; consider limiting promotions."
  }
}
```

Every 30 minutes the engine takes the top 20 rows. A player at 420% of their deposit becomes a
`critical` alert, one at 160% becomes `high`. Run it again an hour later and a player who is still at
the same level is **not** alerted twice; one who got worse is. Positive limits mean "higher is
worse"; negative limits mean "lower is worse", which is how drops are expressed.

More on the schema these queries expect in [docs/rules-and-queries.md](./docs/rules-and-queries.md).

## Design decisions

| Decision | Why | Where |
| -------- | --- | ----- |
| **Rules and queries are rows, not code** | Analysts add or tune an alert without a release. Rule config is validated by a Zod schema shared by API and UI. | `packages/shared`, `modules/rules` |
| **Dedup by case version, not by time window** | A fixed "don't repeat for 1 hour" either hides worsening cases or repeats stable ones. A fingerprint of severity, metric and rounded values only changes when the case does. | `alertCaseVersion`, `modules/alerts/dedup.ts` |
| **One repeatable job per rule** | Each rule has its own cadence and failure isolation, and BullMQ gives retries and visibility for free. | `scheduler.ts`, `workers/kpi.worker.ts` |
| **Read-only SQL guard plus placeholder sanitising** | Users edit SQL from the browser. Only `SELECT`/`WITH` pass, one statement at a time, and placeholder values are restricted to safe characters. Sources should still use read-only credentials. | `lib/sqlGuard.ts` |
| **Secrets encrypted at rest** | Data source and channel credentials are stored with AES-256-GCM and only returned masked. | `lib/crypto.ts` |
| **Digest per severity** | Ten alerts from one run become one message per severity instead of ten pings. | `modules/alerts/notifyEnqueue.ts` |
| **LLM only summarises** | The model gets a small structured payload and writes two lines. It never decides whether something is an alert. | `modules/claude/service.ts` |
| **Monorepo with a shared package** | Types, brand config, severity logic and formatters live once and are used by API and web. | `packages/shared` |

Longer notes in [docs/architecture.md](./docs/architecture.md).

## Features

- **Rule engine** with `deviation`, `threshold` and `topN` evaluators and per-rule severity maps.
- **Case-based dedup** backed by Redis and Postgres.
- **Query workbench**: Monaco editor, live preview, per-query cache TTL and a cost tier label.
- **Data sources**: Databricks SQL and BigQuery, managed from the UI.
- **Channels**: Slack, Telegram, WhatsApp, e-mail and webhook, with per-rule routing to a specific
  group or chat.
- **Dashboards**: alerts by severity and hour, GGR/net drainers, CRM health, media spend and CAC.
- **WhatsApp area**: unofficial pairing by QR code (Baileys), Evolution API with up to 10 numbers and
  round-robin broadcasts, named message templates, send history, group contact export, and an inbox
  for the official Meta Cloud API. See [docs/whatsapp-channels.md](./docs/whatsapp-channels.md).
- **Roles**: `admin` and `viewer`, enforced in the API and reflected in the UI.
- **Job health page** with the last run, duration and error of every rule.

## Project layout

```
apps/
  api/                     Fastify API and BullMQ workers
    prisma/                schema, migrations, seed and seeds/
    scripts/               db/ maintenance and debug/ warehouse helpers
    src/
      server.ts            HTTP entry point
      worker.ts            queue workers + scheduler entry point
      scheduler.ts         one repeatable job per enabled rule
      modules/
        rules/             engine (evaluators), runner, query parameters
        alerts/            dedup and notification batching
        notifications/     dispatch and per-channel notifiers
        claude/            summary generation
        queries/           render + cache + run a query
        whatsapp/          Baileys, Evolution API, Meta Cloud API
      datasources/         Databricks and BigQuery runners
      lib/                 sqlGuard, crypto, queues, redis
      routes/              HTTP routes
    test/                  unit tests (node:test)
  web/                     Vite + React + Tailwind
    src/pages/             Dashboard, Alerts, Rules, Queries, Channels, ...
packages/shared/           types, Zod schemas, severity and formatting helpers
docs/                      architecture, rules and queries, WhatsApp
```

## Run it locally

You need Node 20+ and Docker.

```bash
cp .env.example .env          # then fill the values below
docker compose up -d          # Postgres, Redis and Mailpit
npm install
npm run db:generate           # Prisma client
npm run build -w @crm/shared  # the API and web import the built package
npm run db:deploy             # apply migrations
npm run db:seed               # admin user, sample sources, queries and rules
npm run dev                   # API :3333, worker, web :5175
```

In `.env` set at least:

```bash
APP_SECRET=...        # openssl rand -hex 32
JWT_SECRET=...        # openssl rand -hex 32
ADMIN_PASSWORD=...    # 8+ characters, used only by the seed
```

Then open <http://localhost:5175> and sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`.

The app starts without any warehouse credentials, but the seeded queries need something to run
against. Add a connection under **Fontes de Dados** and use **Testar conexão**. The seed uses
fictional brands and catalogs (`brand_a`, `brand_b`, `demo_*`); adjust them to your own warehouse in
`packages/shared/src/index.ts` and the seed. All seeded rules start **disabled**, so nothing runs
until you turn it on.

## Configuration

Everything lives in `.env.example`. The groups that matter:

- `APP_SECRET` encrypts stored credentials; `JWT_SECRET` signs sessions.
- `POSTGRES_*` and `REDIS_*` match `docker-compose.yml`. `DATABASE_URL` is derived from them.
- `DATABRICKS_*` and the `*_MARKETING` / `*_CRM` BigQuery variables seed the first data sources.
  They can also be created from the UI.
- SMTP, Claude and Evolution API settings are entered in the UI and stored encrypted in Postgres.

## Tests and scripts

```bash
npm test                                  # unit tests: rule engine, SQL guard, severity, dedup fingerprint
npm run build                             # typecheck and build every workspace
npm run dev:api | dev:worker | dev:web    # run one piece
npm run db:studio                         # Prisma Studio
npm run db:clear-alerts -w @crm/api       # wipe alerts, dedup state and the queue
npm run db:rerun-rules -w @crm/api        # reset and run every rule once
```

CI runs install, Prisma generate, build and tests on every push and pull request. Warehouse
inspection helpers are in `apps/api/scripts/debug`.

## Security notes

- `.env`, `credentials/` and the WhatsApp session are git-ignored. Only `.env.example` and
  `credentials/README.md` are tracked.
- Secrets for data sources and channels are encrypted at rest and returned masked by the API.
- User-written SQL is limited to read-only statements. Use read-only credentials on the sources.
- The Meta webhook verifies the `X-Hub-Signature-256` header when an app secret is configured.
- The unofficial WhatsApp channel uses WhatsApp Web through Baileys and can get a number banned. Use
  a dedicated chip and low volumes. The official Meta API is the right path for anything
  customer-facing.

## Known limitations and roadmap

Honest list of what is not done yet:

- Test coverage is focused on the pure logic (engine, guard, shared helpers). The queue workers and
  the notifiers have no automated tests yet.
- The SQL guard is a keyword filter, not a parser. It is a safety net on top of read-only
  credentials, not a replacement for them.
- Official WhatsApp template management and bulk sending through the Meta Cloud API.
- An opt-out list shared by every sending channel.
- Code-splitting for the web bundle (it is a single chunk today).

## License

[MIT](./LICENSE)
