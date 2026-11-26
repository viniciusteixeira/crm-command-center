# Architecture

## Processes

- **API** (`apps/api/src/server.ts`): Fastify HTTP server. Auth, CRUD for sources, queries,
  rules and channels, alert actions, WhatsApp routes and the public Meta webhook.
- **Worker** (`apps/api/src/worker.ts`): BullMQ workers plus the scheduler. Runs rule
  evaluations (`kpi-check` queue) and notification delivery (`notification` queue).
- **Web** (`apps/web`): single-page app that talks to `/api` through a Vite proxy in dev.

The worker has to be running for alerts to be created on a schedule and for notifications to go
out. The API alone only serves the UI and manual actions.

## Alert pipeline

1. `scheduler.ts` registers one repeatable job per enabled rule, using the rule's cron.
2. The `kpi-check` worker renders the query (placeholders for brand, period, dates), checks it
   with `lib/sqlGuard.ts`, runs it on the data source and caches the result in Redis for
   `cacheTtlSec`.
3. `modules/rules/engine.ts` evaluates the rows with the rule's evaluator and maps the
   resulting value to a severity.
4. `modules/alerts/dedup.ts` builds a stable key (`alertType:brand:entity`) and a fingerprint of
   the case (severity, metric, values, driver). A matching fingerprint is dropped; a changed one
   creates a new version of the alert.
5. Alerts are persisted, then grouped by `notifyEnqueue.ts`. When a run produces at least
   `notifyBatchMin` alerts they go out as a digest, optionally split by severity.
6. The `notification` worker asks Claude for a short summary (small payload only), then
   `modules/notifications` delivers to each channel selected on the rule.

"Run now" in the UI follows the same path but skips the query cache. It still respects dedup.

## Evaluators

- `deviation`: one row with `current_value` and `expected_value`. The deviation percentage is
  compared to the severity map. Used for "this hour vs. the same hour on previous days".
- `threshold`: compares a metric column to a threshold with an operator.
- `topN`: takes the first N rows of an ordered query, one alert per row.

Rule `config` is JSON validated by the Zod schema in `packages/shared`.

## Data model

Prisma models in `apps/api/prisma/schema.prisma`:

- `User`, `AppSetting` (encrypted JSON for SMTP, Claude, WhatsApp settings)
- `DataSource`, `GoldQuery`, `AlertRule`, `Channel`
- `Alert`, `AlertEvent`, `AlertDedup`, `CrmAction`, `SystemJob`
- `WaMessage` (official inbox), `WaBroadcastJob` and `WaBroadcastSend` (send history)

## Security

- Secrets (data source configs, channel configs, app settings) are encrypted with AES-256-GCM
  using `APP_SECRET` (`lib/crypto.ts`). The API returns masked values only.
- SQL from the UI must start with `SELECT` or `WITH`; anything else is rejected before it
  reaches a warehouse.
- Routes that change configuration require the `admin` role. The web app also hides them.
- The Meta webhook is public by design and verifies the `X-Hub-Signature-256` header when an app
  secret is configured.

## Shared package

`packages/shared` holds what both apps need: severity types, the rule config schema, period
helpers, brand definitions and number formatting. After editing it, rebuild with
`npm run build -w @crm/shared` and restart the API.
