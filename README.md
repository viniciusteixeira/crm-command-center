# CRM Command Center

[Português](./README.pt-BR.md)

An operations console for a CRM team in online gambling. It runs SQL against the data
warehouse on a schedule, turns the results into alerts (a big withdrawal, a drop in hourly
deposits, a player draining the house), deduplicates them, writes a short summary with
Claude and delivers them to Slack, Telegram, WhatsApp, e-mail or a webhook.

The rules, queries, schedules and channels are rows in Postgres that you edit from the UI.
A new alert is a new query plus a new rule. No deploy needed.

The WhatsApp side grew into its own area: pairing numbers, mass sending through Evolution API
and an inbox for the official Meta Cloud API.

## What is in it

- **Rule engine** with three evaluators: `deviation` (current hour vs. the same hour on earlier
  days), `threshold` and `topN`. Severity comes from a configurable map per rule.
- **Case-based dedup.** An alert repeats only when its value or severity changes, not on every
  run. State lives in Redis and Postgres.
- **Queries as data.** SQL with `{{catalog}}`, `{{start}}`, `{{end}}` placeholders, a Monaco
  editor, live preview, per-query cache TTL and a guard that only accepts `SELECT` / `WITH`.
- **Data sources:** Databricks SQL and BigQuery, with credentials encrypted in the database.
- **Per-rule scheduling.** Every enabled rule becomes a BullMQ repeatable job with its own cron.
- **Notifications:** consolidated digests per severity, delivered to the channels chosen on
  each rule.
- **WhatsApp:**
  - unofficial pairing by QR code (Baileys) for alert groups;
  - Evolution API with up to 10 numbers, round-robin broadcast, named message templates,
    typing simulation, send history and group contact export;
  - official Meta Cloud API inbox and webhook.
- **Dashboards:** alerts by severity, GGR/net drainers, CRM health, media spend and CAC.
- **Roles:** `admin` and `viewer`, enforced in the API and in the UI.

## Architecture

```mermaid
flowchart LR
  Web[React app] -->|JWT| API[Fastify API]
  API --> PG[(Postgres)]
  API --> Redis[(Redis)]
  API --> Queue[BullMQ]
  Queue --> Worker[Workers]
  Worker --> DS[Databricks / BigQuery]
  Worker --> Engine[Rule engine]
  Engine --> Dedup[Dedup]
  Dedup --> Alert[Alert]
  Alert --> AI[Claude summary]
  AI --> Notify[Slack / Telegram / WhatsApp / e-mail / webhook]
```

Monorepo with npm workspaces:

```
apps/api         Fastify, Prisma, BullMQ, workers and the rule engine
apps/web         Vite + React + Tailwind
packages/shared  types, brand config and formatters used by both apps
docs/            architecture notes
```

More detail in [docs/architecture.md](./docs/architecture.md).

## Stack

Node 20, TypeScript, Fastify, Prisma, PostgreSQL, Redis, BullMQ, Zod, Pino, Vite, React,
Tailwind, TanStack Query and Table, Recharts, Monaco, Baileys, `@databricks/sql`,
`@google-cloud/bigquery`, `@anthropic-ai/sdk`.

## Running it locally

You need Node 20+ and Docker.

```bash
cp .env.example .env        # fill APP_SECRET, JWT_SECRET and ADMIN_PASSWORD
docker compose up -d        # Postgres, Redis and Mailpit
npm install
npm run build -w @crm/shared
npm run db:deploy           # apply migrations
npm run db:seed             # admin user, sample sources, queries and rules
npm run dev                 # API :3333, worker, web :5175
```

Open http://localhost:5175 and sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD` from your `.env`.

Without Databricks or BigQuery credentials the app still starts, but the queries have nothing
to run against. Add the connection in **Fontes de Dados** (the UI is in Portuguese) and use
**Testar conexão** to verify it. The seeded queries expect the tables described in
[docs/rules-and-queries.md](./docs/rules-and-queries.md); the brands, catalogs and project
names in the seed are fictional, so adjust them to your warehouse.

## Configuration

Everything is in `.env.example`. The main groups:

- `APP_SECRET` encrypts stored credentials (AES-256-GCM), `JWT_SECRET` signs sessions.
- `POSTGRES_*` and `REDIS_*` for the backing services. `DATABASE_URL` is derived from them.
- `DATABRICKS_*` and the `*_MARKETING` / `*_CRM` BigQuery variables seed the first data sources.
  They can also be created from the UI.
- SMTP, Claude and Evolution settings are entered in the UI and stored encrypted in Postgres.

## Security notes

- `.env`, `credentials/` and the WhatsApp session are git-ignored. Only `.env.example` and
  `credentials/README.md` are tracked.
- Secrets for data sources and channels are encrypted at rest and returned masked by the API.
- User-written SQL is limited to `SELECT` / `WITH`. Use read-only credentials for the sources.
- The unofficial WhatsApp channel uses WhatsApp Web through Baileys. It can get a number
  banned, so use a dedicated chip and keep volumes low. The official Meta API is the safe path
  for anything customer-facing.

## Useful scripts

```bash
npm run dev:api | dev:worker | dev:web   # run one piece
npm run build                            # typecheck and build every workspace
npm run db:studio                        # Prisma Studio
npm run db:clear-alerts -w @crm/api      # wipe alerts, dedup state and the queue
npm run db:rerun-rules -w @crm/api       # reset and run every rule once
```

Debug helpers for inspecting BigQuery and Databricks live in `apps/api/scripts/debug`.

## Roadmap

- Official WhatsApp template management and bulk sending through the Meta Cloud API
- Unit tests for the rule engine and dedup
- Opt-out list shared by all sending channels
- Code-splitting on the web bundle

## License

MIT
