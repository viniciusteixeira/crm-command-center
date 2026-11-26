# Rules and queries

## Placeholders

Query text is plain SQL with placeholders filled in by `renderSql`:

- `{{catalog}}`: Databricks catalog of the selected brand
- `{{start}}`, `{{end}}`: period as `[start, end)`, from the UI filter or from the rule
- `{{fb_dataset}}`: Meta Ads dataset of the brand (BigQuery)
- `{{gads_table}}`: Google Ads table of the brand (BigQuery)
- `{{crm_brand_id}}`: brand id in the CRM platform

Brands are defined in `packages/shared/src/index.ts`. The values in the repo are fictional
(`brand_a`, `brand_b`); replace them with your own.

For transactional queries a rule can set `incrementalStart: true`. Then `{{start}}` is the rule's
last run (or the current instant on the first run of the day) so each run only sees new events.

## Expected warehouse schema

The seed queries assume the following tables. They are a contract, not a dump of any real
warehouse; map them to your own with views or edit the SQL from the UI.

Databricks, under `{{catalog}}`:

- `gold.hourly_casino_grouped`: totals per hour (deposits, withdrawals, GGR casino and sports,
  FTD, new and active users, incentive columns)
- `gold.hourly_users_grouped`: the same per player and hour
- `silver.tb_charges`: deposits. `amount` in cents, `status` lowercase (`approved`)
- `silver.tb_withdraws`: withdrawals. `value` in cents, `status` uppercase (`APPROVED`)
- `silver.tb_casino_transactions`: bets and results. `amount` in currency units
- `silver.tb_users`: registration data, `ftd_date`, `ftd_value`, `is_internal`
- `silver.tb_restricted_players`: players on a regulatory or self-exclusion list

BigQuery, marketing project: `{{fb_dataset}}.ads_insights` and the Google Ads table.

BigQuery, CRM project: `j_communication`, `r_churn_predictions`, `j_user`, `dm_com_fail_reason`.

Mind the units: some tables store cents and some store currency units, and status strings
differ in case. The seed queries already account for it.

## Rule config

```json
{
  "metric": "saque",
  "operator": "gte",
  "threshold": 0,
  "severityMap": { "critical": 50000, "high": 25000, "warning": 10000 },
  "topN": 20,
  "dedupWindowMin": 720,
  "recommendedAction": "Short action text shown in the alert",
  "notifyBatchMin": 2,
  "notifyGroupBySeverity": true
}
```

In `severityMap`, positive limits mean "higher is worse" and negative limits mean "lower is
worse" (for example a drop of -25%).

## Columns the engine expects

- `deviation`: `current_value`, `expected_value`; optional `metric`, `main_driver`
- `threshold`: the metric column; plus `jogador` / `user_id` when alerting per player
- `topN`: the metric column and `jogador` / `user_id`; optional `tipo` for the alert label

## Adding a query and a rule

1. Write the SQL with placeholders and check units and status casing.
2. Add it from **Queries Gold** in the UI, or as a constant plus an upsert in
   `apps/api/prisma/seed.ts` and `prisma/seeds/noc-alerts.ts`.
3. Create an `AlertRule` pointing at it: evaluator, config, cron and channels.
4. Use Preview, then Run now, and run it twice to confirm dedup holds on the second run.

## Seeded rules

All rules are created disabled so nothing fires before you review them.

- Hourly deposit below expected, GGR drop in the hour, GGR/net drainers
- Large withdrawals, large casino wins, high rollers, bonus abuse
- CRM: delivery failure rate, messaging volume drop, reactivation targets
- NOC set in `prisma/seeds/noc-alerts.ts` (anomalous volume per document, third-party PIX
  withdrawals, restricted players depositing, frequency drop and others)
