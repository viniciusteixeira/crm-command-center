import { PrismaClient } from '@prisma/client';
import { env } from '../src/config/env';
import { encryptJson } from '../src/lib/crypto';
import { hashPassword } from '../src/modules/auth/service';
import { seedNocAlertas } from './seeds/noc-alerts';

const prisma = new PrismaClient();

/* ---------------------------- SQL das GoldQueries ---------------------------- */

// KPIs globais do periodo (1 linha) — base dos cards do dashboard
const SQL_KPI_OVERVIEW = `
SELECT
  SUM(deposit_amount)                                   AS deposito,
  SUM(withdraw_amount)                                  AS saque,
  SUM(ggr_casino) + SUM(ggr_sports)                     AS ggr_total,
  SUM(ggr_casino)                                       AS ggr_casino,
  SUM(ggr_sports)                                       AS ggr_sports,
  SUM(ftd_qty)                                          AS ftd_qty,
  SUM(ftd_amount)                                       AS ftd_amount,
  SUM(new_users_qty)                                    AS novos_cadastros,
  SUM(active_users_qty)                                 AS usuarios_ativos,
  SUM(deposit_amount) - SUM(withdraw_amount)            AS net_deposit,
  SUM(COALESCE(gamification_real_amount,0) + COALESCE(gamification_bonus_amount,0)
      + COALESCE(cashback_transfer_amount,0) + COALESCE(coupon_bonus_amount,0)) AS incentivo
FROM {{catalog}}.gold.hourly_casino_grouped
WHERE reference >= '{{start}}' AND reference < '{{end}}'
`.trim();

// Drenadores GGR/Net — por jogador (a tela do anexo)
const SQL_DRENADORES = `
SELECT
  user_id AS jogador,
  SUM(deposit_amount)  AS deposito,
  SUM(withdraw_amount) AS saque,
  ROUND(SUM(withdraw_amount) / NULLIF(SUM(deposit_amount),0) * 100, 0) AS saq_dep_pct,
  SUM(COALESCE(gamification_real_amount,0) + COALESCE(gamification_bonus_amount,0)
      + COALESCE(cashback_transfer_amount,0) + COALESCE(coupon_bonus_amount,0)) AS incentivo,
  SUM(deposit_amount) - SUM(withdraw_amount)
    - SUM(COALESCE(gamification_real_amount,0) + COALESCE(gamification_bonus_amount,0)
          + COALESCE(cashback_transfer_amount,0) + COALESCE(coupon_bonus_amount,0)) AS net_casa
FROM {{catalog}}.gold.hourly_users_grouped
WHERE reference >= '{{start}}' AND reference < '{{end}}'
GROUP BY user_id
HAVING SUM(deposit_amount) > 0
ORDER BY net_casa ASC
LIMIT 500
`.trim();

// Serie diaria (GGR/deposito/saque) — grafico do dashboard
const SQL_GGR_DAILY = `
SELECT DATE(reference)                  AS dia,
       SUM(ggr_casino + ggr_sports)     AS ggr,
       SUM(deposit_amount)              AS deposito,
       SUM(withdraw_amount)             AS saque
FROM {{catalog}}.gold.hourly_casino_grouped
WHERE reference >= '{{start}}' AND reference < '{{end}}'
GROUP BY DATE(reference)
ORDER BY dia
`.trim();

// Projecao de GGR na ultima hora FECHADA vs media da mesma hora nos dias anteriores (deviation).
const SQL_DAILY_PROJECTION = `
WITH base AS (
  SELECT reference, ggr_casino + ggr_sports AS ggr, hour(reference) AS h
  FROM {{catalog}}.gold.hourly_casino_grouped
  WHERE reference >= '{{start}}'
),
hora_alvo AS (
  SELECT MAX(reference) AS ref_alvo
  FROM base
  WHERE reference < DATE_TRUNC('hour', CURRENT_TIMESTAMP())
),
ult AS (
  SELECT b.ggr, b.h
  FROM base b
  INNER JOIN hora_alvo ha ON b.reference = ha.ref_alvo
),
media AS (
  SELECT AVG(ggr) AS expected_value
  FROM base
  WHERE h = (SELECT h FROM ult) AND reference < (SELECT reference FROM ult)
)
SELECT ult.ggr                         AS current_value,
       ROUND(media.expected_value, 2)  AS expected_value,
       'ggr'                           AS metric,
       CONCAT(LPAD(CAST(ult.h AS STRING), 2, '0'), 'h') AS main_driver
FROM ult, media
`.trim();

/* ----------------------- SQL F2: CRM (BigQuery) ----------------------- */
const SM = '`crm-demo.crm_dwh';

// Uso de mensageria por dia (volume + falhas)
const SQL_CRM_MSG_DAILY = `
SELECT DATE(fact_date)                                   AS dia,
       COUNT(*)                                          AS enviados,
       COUNTIF(fail_reason_id IS NOT NULL)               AS falhas,
       ROUND(COUNTIF(fail_reason_id IS NOT NULL)/COUNT(*)*100, 2) AS falha_pct
FROM ${SM}.j_communication\`
WHERE fact_date >= TIMESTAMP('{{start}}') AND fact_date < TIMESTAMP('{{end}}')
GROUP BY dia ORDER BY dia
`.trim();

// Top motivos de falha de comunicacao
const SQL_CRM_FAIL_REASONS = `
SELECT r.description                AS motivo,
       COUNT(*)                     AS falhas
FROM ${SM}.j_communication\` c
JOIN ${SM}.dm_com_fail_reason\` r ON r.fail_reason_id = c.fail_reason_id
WHERE c.fact_date >= TIMESTAMP('{{start}}') AND c.fact_date < TIMESTAMP('{{end}}')
  AND c.fail_reason_id IS NOT NULL
GROUP BY motivo ORDER BY falhas DESC LIMIT 20
`.trim();

// Visao geral de churn (1 linha) — cards
const SQL_CRM_CHURN_OVERVIEW = `
SELECT COUNT(*)                              AS usuarios,
       ROUND(AVG(churn_ratio), 3)            AS churn_medio,
       COUNTIF(churn_ratio >= 0.7)           AS alto_risco,
       ROUND(SUM(ltv_current), 2)            AS ltv_total
FROM ${SM}.r_churn_predictions\`
`.trim();

// Depositantes recentes (3-30 dias) ja em alto risco de churn — alvos de reativacao (topN)
const SQL_CRM_REACTIVATION = `
WITH latest AS (
  SELECT user_id, churn_ratio,
         ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY ts DESC) AS rn
  FROM ${SM}.r_churn_predictions\`
)
SELECT u.user_id                                                        AS jogador,
       ROUND(l.churn_ratio, 3)                                          AS churn_ratio,
       DATE(u.acc_last_deposit_date)                                    AS ultimo_deposito,
       DATE_DIFF(CURRENT_DATE(), DATE(u.acc_last_deposit_date), DAY)    AS dias_sem_depositar
FROM latest l
JOIN ${SM}.j_user\` u ON u.user_id = l.user_id
WHERE l.rn = 1 AND l.churn_ratio >= 0.7
  AND u.acc_last_deposit_date IS NOT NULL
  AND DATE_DIFF(CURRENT_DATE(), DATE(u.acc_last_deposit_date), DAY) BETWEEN 3 AND 30
ORDER BY u.acc_last_deposit_date DESC
LIMIT 50
`.trim();

// Mensageria na ultima hora FECHADA vs media da mesma hora nos dias anteriores (deviation).
const SQL_CRM_MSG_PROJECTION = `
WITH base AS (
  SELECT fact_date
  FROM ${SM}.j_communication\`
  WHERE fact_date >= TIMESTAMP('{{start}}')
),
hora_fim AS (
  SELECT TIMESTAMP_TRUNC(CURRENT_TIMESTAMP(), HOUR) AS limite
),
ult AS (
  SELECT COUNT(*) AS current_value,
         EXTRACT(HOUR FROM TIMESTAMP_ADD(hf.limite, INTERVAL -1 HOUR)) AS h
  FROM base b
  CROSS JOIN hora_fim hf
  WHERE b.fact_date >= TIMESTAMP_ADD(hf.limite, INTERVAL -1 HOUR)
    AND b.fact_date < hf.limite
),
media AS (
  SELECT AVG(c) AS expected_value FROM (
    SELECT DATE(fact_date) AS dia, COUNT(*) AS c
    FROM base
    WHERE EXTRACT(HOUR FROM fact_date) = (SELECT h FROM ult)
      AND DATE(fact_date) < CURRENT_DATE()
    GROUP BY dia
  )
)
SELECT ult.current_value,
       ROUND(media.expected_value, 2) AS expected_value,
       'mensageria' AS metric,
       CONCAT(LPAD(CAST(ult.h AS STRING), 2, '0'), 'h') AS main_driver
FROM ult, media
`.trim();

// Falha de entrega na ultima hora FECHADA (threshold — 1 linha).
const SQL_CRM_MSG_HOURLY = `
WITH base AS (
  SELECT fact_date, fail_reason_id
  FROM ${SM}.j_communication\`
  WHERE DATE(fact_date) = CURRENT_DATE()
),
hora_fim AS (
  SELECT TIMESTAMP_TRUNC(CURRENT_TIMESTAMP(), HOUR) AS limite
),
janela AS (
  SELECT b.fail_reason_id,
         EXTRACT(HOUR FROM TIMESTAMP_ADD(hf.limite, INTERVAL -1 HOUR)) AS h
  FROM base b
  CROSS JOIN hora_fim hf
  WHERE b.fact_date >= TIMESTAMP_ADD(hf.limite, INTERVAL -1 HOUR)
    AND b.fact_date < hf.limite
)
SELECT COUNT(*) AS enviados,
       COUNTIF(fail_reason_id IS NOT NULL) AS falhas,
       ROUND(COUNTIF(fail_reason_id IS NOT NULL) / NULLIF(COUNT(*), 0) * 100, 2) AS falha_pct,
       CONCAT(LPAD(CAST(MAX(h) AS STRING), 2, '0'), 'h') AS main_driver
FROM janela
HAVING COUNT(*) > 0
`.trim();

/* ----------------------- SQL F2: Midia (BigQuery marketing) ------------------ */
// Spend Meta por dia (dataset por marca via {{fb_dataset}})
const SQL_MEDIA_SPEND_DAILY = `
SELECT date_start                AS dia,
       ROUND(SUM(spend), 2)      AS spend,
       SUM(clicks)               AS clicks,
       SUM(impressions)          AS impressoes,
       ROUND(SUM(spend)/NULLIF(SUM(clicks),0), 2) AS cpc
FROM \`marketing-demo.{{fb_dataset}}.ads_insights\`
WHERE date_start >= DATE('{{start}}') AND date_start < DATE('{{end}}')
GROUP BY dia ORDER BY dia
`.trim();

/* ----------------------- SQL F3: alertas igaming (Databricks) ----------------------- */
// Grandes saques aprovados recentes
const SQL_BIG_WITHDRAWALS = `
SELECT user_id            AS jogador,
       value/100          AS saque,
       processor_name     AS processador,
       updated_at         AS quando
FROM {{catalog}}.silver.tb_withdraws
WHERE status = 'APPROVED'
  AND updated_at >= TIMESTAMP('{{start}}')
  AND updated_at < TIMESTAMP('{{end}}')
  AND value/100 >= 5000
ORDER BY value DESC LIMIT 100
`.trim();

// Grandes ganhos de cassino (ultimas 24h — tabela gigante, janela curta)
const SQL_BIG_WINS = `
SELECT user_id    AS jogador,
       amount     AS ganho,
       provider   AS provedor,
       created_at AS quando
FROM {{catalog}}.silver.tb_casino_transactions
WHERE type = 'result'
  AND created_at >= TIMESTAMP('{{start}}')
  AND created_at < TIMESTAMP('{{end}}')
  AND amount >= 10000
ORDER BY amount DESC LIMIT 100
`.trim();

// High roller — FTD >= R$10k OU primeiro deposito do mes >= R$10k (silver tb_charges)
const SQL_HIGH_ROLLERS = `
WITH approved AS (
  SELECT c.user_id,
         c.amount / 100.0 AS valor_reais,
         c.updated_at
  FROM {{catalog}}.silver.tb_charges c
  INNER JOIN {{catalog}}.silver.tb_users u ON u.id = c.user_id
  WHERE c.status = 'approved'
    AND COALESCE(u.is_internal, 0) = 0
),
ranked AS (
  SELECT user_id,
         valor_reais,
         updated_at,
         ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY updated_at) AS rn_vida,
         ROW_NUMBER() OVER (PARTITION BY user_id, DATE_TRUNC('month', updated_at) ORDER BY updated_at) AS rn_mes
  FROM approved
),
hits AS (
  SELECT user_id AS jogador,
         valor_reais AS deposito,
         updated_at AS quando,
         CASE WHEN rn_vida = 1 THEN 'ftd' ELSE 'primeiro_mes' END AS tipo
  FROM ranked
  WHERE valor_reais >= 10000
    AND updated_at < TIMESTAMP('{{end}}')
    AND (
      (rn_vida = 1 AND updated_at >= TIMESTAMP('{{start}}'))
      OR (rn_mes = 1 AND DATE(updated_at) >= DATE_TRUNC('month', CURRENT_DATE()))
    )
)
SELECT jogador, deposito, tipo, quando
FROM hits
ORDER BY deposito DESC, quando DESC
LIMIT 100
`.trim();

// Possivel abuso de bonus — incentivo alto frente ao deposito NO DIA (nao acumula 7 dias)
const SQL_BONUS_ABUSE = `
SELECT
  h.user_id AS jogador,
  ROUND(SUM(h.deposit_amount), 2) AS deposito,
  ROUND(SUM(h.withdraw_amount), 2) AS saque,
  ROUND(SUM(
    COALESCE(h.gamification_real_amount,0) + COALESCE(h.gamification_bonus_amount,0)
    + COALESCE(h.cashback_transfer_amount,0) + COALESCE(h.coupon_bonus_amount,0)
    + COALESCE(h.referral_bonus_amount,0) + COALESCE(h.bonus_credit_amount,0)
  ), 2) AS incentivo,
  ROUND(
    SUM(
      COALESCE(h.gamification_real_amount,0) + COALESCE(h.gamification_bonus_amount,0)
      + COALESCE(h.cashback_transfer_amount,0) + COALESCE(h.coupon_bonus_amount,0)
      + COALESCE(h.referral_bonus_amount,0) + COALESCE(h.bonus_credit_amount,0)
    ) / NULLIF(SUM(h.deposit_amount), 0) * 100,
    0
  ) AS incentivo_dep_pct
FROM {{catalog}}.gold.hourly_users_grouped h
JOIN {{catalog}}.silver.tb_users u ON u.id = h.user_id
WHERE DATE(h.reference) = CURRENT_DATE()
  AND COALESCE(u.is_internal, 0) = 0
GROUP BY h.user_id
HAVING SUM(h.deposit_amount) >= 100
  AND SUM(
    COALESCE(h.gamification_real_amount,0) + COALESCE(h.gamification_bonus_amount,0)
    + COALESCE(h.cashback_transfer_amount,0) + COALESCE(h.coupon_bonus_amount,0)
    + COALESCE(h.referral_bonus_amount,0) + COALESCE(h.bonus_credit_amount,0)
  ) >= 50
  AND SUM(
    COALESCE(h.gamification_real_amount,0) + COALESCE(h.gamification_bonus_amount,0)
    + COALESCE(h.cashback_transfer_amount,0) + COALESCE(h.coupon_bonus_amount,0)
    + COALESCE(h.referral_bonus_amount,0) + COALESCE(h.bonus_credit_amount,0)
  ) > 0.8 * SUM(h.deposit_amount)
ORDER BY incentivo_dep_pct DESC
LIMIT 100
`.trim();

/* ----------------------- SQL F4: multicanal + horario + campanha ----------------------- */
// Spend por canal e por dia, por marca (Meta + Google). Datasets via {{fb_dataset}}/{{gads_table}}.
const SQL_MEDIA_CHANNELS = `
SELECT dia, canal, ROUND(SUM(spend), 2) AS spend FROM (
  SELECT date_start AS dia, 'Meta' AS canal, spend
  FROM \`marketing-demo.{{fb_dataset}}.ads_insights\`
  WHERE date_start >= DATE('{{start}}') AND date_start < DATE('{{end}}')
  UNION ALL
  SELECT segments_date, 'Google', metrics_cost_micros/1e6
  FROM \`marketing-demo.{{gads_table}}\`
  WHERE segments_date >= DATE('{{start}}') AND segments_date < DATE('{{end}}')
)
GROUP BY dia, canal ORDER BY dia, canal
`.trim();

// Deposito da ultima hora FECHADA vs media da mesma hora nos dias anteriores (deviation).
// Hora-alvo = maior reference < inicio da hora atual (ex.: as 10:05 compara 9h, nao 8h).
const SQL_DEPOSIT_HOURLY = `
WITH base AS (
  SELECT reference, deposit_amount, hour(reference) AS h
  FROM {{catalog}}.gold.hourly_casino_grouped
  WHERE reference >= '{{start}}'
),
hora_alvo AS (
  SELECT MAX(reference) AS ref_alvo
  FROM base
  WHERE reference < DATE_TRUNC('hour', CURRENT_TIMESTAMP())
),
ult AS (
  SELECT b.reference, b.deposit_amount, b.h
  FROM base b
  INNER JOIN hora_alvo ha ON b.reference = ha.ref_alvo
),
media AS (
  SELECT AVG(deposit_amount) AS expected_value
  FROM base
  WHERE h = (SELECT h FROM ult)
    AND reference < (SELECT reference FROM ult)
)
SELECT ult.deposit_amount               AS current_value,
       ROUND(media.expected_value, 2)   AS expected_value,
       'deposito_hora'                  AS metric,
       CONCAT(LPAD(CAST(ult.h AS STRING), 2, '0'), 'h') AS main_driver
FROM ult, media
`.trim();

async function main() {
  /* ------------------------------- Admin ------------------------------- */
  const adminEmail = env.ADMIN_EMAIL;
  const adminPass = env.ADMIN_PASSWORD;
  if (!adminPass) throw new Error('Defina ADMIN_PASSWORD no .env antes de rodar o seed.');
  await prisma.user.upsert({
    where: { email: adminEmail },
    create: {
      email: adminEmail,
      name: 'Admin',
      role: 'admin',
      passwordHash: await hashPassword(adminPass),
    },
    update: {},
  });

  /* ---------------------------- Fontes de dados ---------------------------- */
  const databricks = await prisma.dataSource.upsert({
    where: { key: 'databricks' },
    create: {
      key: 'databricks',
      type: 'databricks',
      name: 'Databricks (Gold)',
      enabled: Boolean(env.DATABRICKS_SERVER_HOSTNAME),
      configEnc: encryptJson({
        hostname: env.DATABRICKS_SERVER_HOSTNAME ?? '',
        httpPath: env.DATABRICKS_HTTP_PATH ?? '',
        token: env.DATABRICKS_TOKEN ?? '',
      }),
    },
    update: {},
  });

  const marketingSource = await prisma.dataSource.upsert({
    where: { key: 'bigquery_marketing' },
    create: {
      key: 'bigquery_marketing',
      type: 'bigquery',
      name: 'BigQuery Marketing (midia/custos)',
      enabled: Boolean(env.GOOGLE_APPLICATION_CREDENTIALS_MARKETING),
      configEnc: encryptJson({
        projectId: env.BIGQUERY_PROJECT_MARKETING ?? 'marketing-demo',
        keyFilename: env.GOOGLE_APPLICATION_CREDENTIALS_MARKETING ?? '',
      }),
    },
    update: {},
  });

  const crmSource = await prisma.dataSource.upsert({
    where: { key: 'bigquery_crm' },
    create: {
      key: 'bigquery_crm',
      type: 'bigquery',
      name: 'BigQuery CRM DWH (retencao/mensageria)',
      enabled: Boolean(env.GOOGLE_APPLICATION_CREDENTIALS_CRM),
      configEnc: encryptJson({
        projectId: env.BIGQUERY_PROJECT_CRM ?? 'crm-demo',
        keyFilename: env.GOOGLE_APPLICATION_CREDENTIALS_CRM ?? '',
      }),
    },
    update: {},
  });

  /* ----------------------------- GoldQueries ----------------------------- */
  const kpiQuery = await prisma.goldQuery.upsert({
    where: { key: 'kpi_overview' },
    create: {
      key: 'kpi_overview',
      name: 'KPIs do periodo',
      description: 'Agregado de deposito, saque, GGR, FTD, net e incentivo (hourly_casino_grouped).',
      dataSourceId: databricks.id,
      sqlText: SQL_KPI_OVERVIEW,
      cacheTtlSec: 300,
    },
    update: { sqlText: SQL_KPI_OVERVIEW, dataSourceId: databricks.id },
  });

  const drenadoresQuery = await prisma.goldQuery.upsert({
    where: { key: 'drenadores_ggr_net' },
    create: {
      key: 'drenadores_ggr_net',
      name: 'Drenadores GGR/Net',
      description: 'Jogadores por net casa (hourly_users_grouped). Base da tela Alertas GGR/Net.',
      dataSourceId: databricks.id,
      sqlText: SQL_DRENADORES,
      cacheTtlSec: 300,
    },
    update: { sqlText: SQL_DRENADORES, dataSourceId: databricks.id },
  });

  await prisma.goldQuery.upsert({
    where: { key: 'ggr_daily' },
    create: {
      key: 'ggr_daily',
      name: 'Serie diaria GGR/Deposito/Saque',
      description: 'GGR, deposito e saque por dia (hourly_casino_grouped). Grafico do dashboard.',
      dataSourceId: databricks.id,
      sqlText: SQL_GGR_DAILY,
      cacheTtlSec: 300,
    },
    update: { sqlText: SQL_GGR_DAILY, dataSourceId: databricks.id },
  });

  const projectionQuery = await prisma.goldQuery.upsert({
    where: { key: 'daily_projection' },
    create: {
      key: 'daily_projection',
      name: 'GGR na hora vs esperado',
      description: 'GGR da ultima hora fechada vs media da mesma hora nos dias anteriores.',
      dataSourceId: databricks.id,
      sqlText: SQL_DAILY_PROJECTION,
      cacheTtlSec: 600,
    },
    update: { sqlText: SQL_DAILY_PROJECTION, name: 'GGR na hora vs esperado', dataSourceId: databricks.id },
  });

  /* --------------------- GoldQueries F2 (CRM/Midia) --------------------- */
  const qSmMsgDaily = await prisma.goldQuery.upsert({
    where: { key: 'crm_msg_daily' },
    create: {
      key: 'crm_msg_daily',
      name: 'CRM — mensageria por dia',
      description: 'Volume e falhas de comunicacao por dia (j_communication).',
      dataSourceId: crmSource.id,
      sqlText: SQL_CRM_MSG_DAILY,
      cacheTtlSec: 600,
    },
    update: { sqlText: SQL_CRM_MSG_DAILY, dataSourceId: crmSource.id },
  });

  await prisma.goldQuery.upsert({
    where: { key: 'crm_fail_reasons' },
    create: {
      key: 'crm_fail_reasons',
      name: 'CRM — motivos de falha',
      description: 'Top motivos de falha de comunicacao.',
      dataSourceId: crmSource.id,
      sqlText: SQL_CRM_FAIL_REASONS,
      cacheTtlSec: 600,
    },
    update: { sqlText: SQL_CRM_FAIL_REASONS, dataSourceId: crmSource.id },
  });

  await prisma.goldQuery.upsert({
    where: { key: 'crm_churn_overview' },
    create: {
      key: 'crm_churn_overview',
      name: 'CRM — visao de churn',
      description: 'Usuarios, churn medio, alto risco e LTV (r_churn_predictions).',
      dataSourceId: crmSource.id,
      sqlText: SQL_CRM_CHURN_OVERVIEW,
      cacheTtlSec: 1800,
    },
    update: { sqlText: SQL_CRM_CHURN_OVERVIEW, dataSourceId: crmSource.id },
  });

  const qSmReactivation = await prisma.goldQuery.upsert({
    where: { key: 'crm_reactivation_targets' },
    create: {
      key: 'crm_reactivation_targets',
      name: 'CRM — alvos de reativacao',
      description: 'Depositantes recentes (3-30d) ja em alto risco de churn (r_churn_predictions + j_user).',
      dataSourceId: crmSource.id,
      sqlText: SQL_CRM_REACTIVATION,
      cacheTtlSec: 1800,
    },
    update: { sqlText: SQL_CRM_REACTIVATION, dataSourceId: crmSource.id },
  });

  const qSmMsgProj = await prisma.goldQuery.upsert({
    where: { key: 'crm_msg_projection' },
    create: {
      key: 'crm_msg_projection',
      name: 'CRM — mensageria na hora vs esperado',
      description: 'Volume de comunicacoes na ultima hora fechada vs media da mesma hora.',
      dataSourceId: crmSource.id,
      sqlText: SQL_CRM_MSG_PROJECTION,
      cacheTtlSec: 600,
    },
    update: { sqlText: SQL_CRM_MSG_PROJECTION, name: 'CRM — mensageria na hora vs esperado', dataSourceId: crmSource.id },
  });

  const qSmMsgHourly = await prisma.goldQuery.upsert({
    where: { key: 'crm_msg_hourly' },
    create: {
      key: 'crm_msg_hourly',
      name: 'CRM — falhas na hora',
      description: 'Taxa de falha de entrega na ultima hora fechada.',
      dataSourceId: crmSource.id,
      sqlText: SQL_CRM_MSG_HOURLY,
      cacheTtlSec: 600,
    },
    update: { sqlText: SQL_CRM_MSG_HOURLY, dataSourceId: crmSource.id },
  });

  await prisma.goldQuery.upsert({
    where: { key: 'media_spend_daily' },
    create: {
      key: 'media_spend_daily',
      name: 'Midia — spend Meta por dia',
      description: 'Investimento Meta por dia/marca (facebook_ads_*.ads_insights).',
      dataSourceId: marketingSource.id,
      sqlText: SQL_MEDIA_SPEND_DAILY,
      cacheTtlSec: 1800,
    },
    update: { sqlText: SQL_MEDIA_SPEND_DAILY, dataSourceId: marketingSource.id },
  });

  /* --------------------- GoldQueries F3 (igaming Databricks) --------------------- */
  const f3 = [
    { key: 'big_withdrawals', name: 'Grandes saques', desc: 'Saques aprovados >= R$5k (silver tb_withdraws).', sql: SQL_BIG_WITHDRAWALS, ttl: 120 },
    { key: 'big_wins', name: 'Grandes ganhos', desc: 'Ganhos de cassino >= R$10k nas ultimas 24h.', sql: SQL_BIG_WINS, ttl: 120 },
    { key: 'high_rollers', name: 'High rollers', desc: 'FTD >= R$10k ou 1º deposito do mes >= R$10k (silver tb_charges).', sql: SQL_HIGH_ROLLERS, ttl: 600 },
    { key: 'bonus_abuse', name: 'Abuso de bonus', desc: 'Incentivo > 80% do deposito no dia (gold users, somente hoje).', sql: SQL_BONUS_ABUSE, ttl: 600 },
  ];
  const f3q: Record<string, { id: string }> = {};
  for (const q of f3) {
    f3q[q.key] = await prisma.goldQuery.upsert({
      where: { key: q.key },
      create: { key: q.key, name: q.name, description: q.desc, dataSourceId: databricks.id, sqlText: q.sql, cacheTtlSec: q.ttl },
      update: { sqlText: q.sql, dataSourceId: databricks.id },
    });
  }

  /* --------------------- GoldQueries F4 (multicanal/horario) --------------------- */
  await prisma.goldQuery.upsert({
    where: { key: 'media_spend_channels' },
    create: {
      key: 'media_spend_channels',
      name: 'Midia — spend por canal',
      description: 'Spend diario por canal e marca (Meta + Google).',
      dataSourceId: marketingSource.id,
      sqlText: SQL_MEDIA_CHANNELS,
      cacheTtlSec: 1800,
    },
    update: { sqlText: SQL_MEDIA_CHANNELS, dataSourceId: marketingSource.id },
  });

  const qDepHourly = await prisma.goldQuery.upsert({
    where: { key: 'deposit_hourly_projection' },
    create: {
      key: 'deposit_hourly_projection',
      name: 'Deposito horario vs esperado',
      description: 'Deposito da ultima hora vs media da mesma hora (hourly_casino_grouped).',
      dataSourceId: databricks.id,
      sqlText: SQL_DEPOSIT_HOURLY,
      cacheTtlSec: 300,
    },
    update: { sqlText: SQL_DEPOSIT_HOURLY, dataSourceId: databricks.id },
  });

  /* ------------------------------- Regras ------------------------------- */
  await prisma.alertRule.upsert({
    where: { key: 'deposit_below_expected' },
    create: {
      key: 'deposit_below_expected',
      name: 'Deposito abaixo do esperado (hora)',
      alertType: 'deposit_below_expected',
      goldQueryId: qDepHourly.id,
      evaluatorType: 'deviation',
      config: {
        metric: 'deposito_hora',
        threshold: -25,
        dedupWindowMin: 90,
        severityMap: { critical: -50, warning: -25 },
        recommendedAction: 'Checar gateway de pagamento/PIX, campanhas ativas e funil de deposito da hora.',
      },
      schedule: '5 * * * *',
      channelIds: [],
      brandScope: 'brand_a',
      severityDefault: 'warning',
      enabled: false,
    },
    update: {},
  });

  await prisma.alertRule.upsert({
    where: { key: 'campaign_delivery_health' },
    create: {
      key: 'campaign_delivery_health',
      name: 'Saude de campanha: falha de entrega na hora (CRM)',
      alertType: 'campaign_delivery_health',
      goldQueryId: qSmMsgHourly.id,
      evaluatorType: 'threshold',
      config: {
        metric: 'falha_pct',
        operator: 'gte',
        threshold: 5,
        dedupWindowMin: 60,
        severityMap: { critical: 10, high: 7, warning: 5 },
        recommendedAction: 'Investigar providers de e-mail/SMS, listas invalidas e limites de envio.',
      },
      schedule: '0 */2 * * *',
      channelIds: [],
      brandScope: 'brand_a',
      severityDefault: 'warning',
      enabled: false,
    },
    update: {
      name: 'Saude de campanha: falha de entrega na hora (CRM)',
      goldQueryId: qSmMsgHourly.id,
      config: {
        metric: 'falha_pct',
        operator: 'gte',
        threshold: 5,
        dedupWindowMin: 60,
        severityMap: { critical: 10, high: 7, warning: 5 },
        recommendedAction: 'Investigar providers de e-mail/SMS, listas invalidas e limites de envio.',
      },
    },
  });

  const f3rules = [
    { key: 'big_withdrawals', name: 'Grande saque', metric: 'saque', topN: 20, sched: '*/5 * * * *', dedup: 720, incremental: true, sev: { critical: 30000, high: 15000, warning: 5000 }, action: 'Validar KYC/origem dos fundos e padrao de saque antes de aprovar proximos.' },
    { key: 'big_wins', name: 'Grande ganho', metric: 'ganho', topN: 20, sched: '*/5 * * * *', dedup: 720, incremental: true, sev: { critical: 50000, high: 20000, warning: 10000 }, action: 'Acompanhar jogador (retencao/risco); checar provedor e integridade do jogo.' },
    { key: 'high_rollers', name: 'Possivel high roller (FTD / 1º dep. mes)', metric: 'deposito', topN: 15, sched: '*/30 * * * *', dedup: 1440, incremental: true, sev: { critical: 50000, high: 25000, warning: 10000 }, action: 'Acionar VIP: gestao de conta dedicada e oferta personalizada.' },
    { key: 'bonus_abuse', name: 'Possivel abuso de bonus', metric: 'incentivo_dep_pct', topN: 20, sched: '*/30 * * * *', dedup: 1440, incremental: false, sev: { critical: 300, high: 150, warning: 80 }, action: 'Revisar elegibilidade de bonus e rollover; avaliar limitar promocoes ao jogador.' },
  ];
  for (const r of f3rules) {
    await prisma.alertRule.upsert({
      where: { key: r.key },
      create: {
        key: r.key,
        name: r.name,
        alertType: r.key,
        goldQueryId: f3q[r.key]!.id,
        evaluatorType: 'topN',
        config: { metric: r.metric, topN: r.topN, dedupWindowMin: r.dedup, incrementalStart: r.incremental, severityMap: r.sev, recommendedAction: r.action },
        schedule: r.sched,
        channelIds: [],
        brandScope: 'brand_a',
        severityDefault: 'warning',
        enabled: false,
      },
      update: { config: { metric: r.metric, topN: r.topN, dedupWindowMin: r.dedup, incrementalStart: r.incremental, severityMap: r.sev, recommendedAction: r.action } },
    });
  }

  await prisma.alertRule.upsert({
    where: { key: 'drenadores_ggr_net' },
    create: {
      key: 'drenadores_ggr_net',
      name: 'Drenadores GGR/Net',
      alertType: 'drenadores_ggr_net',
      goldQueryId: drenadoresQuery.id,
      evaluatorType: 'topN',
      config: {
        metric: 'net_casa',
        topN: 20,
        dedupWindowMin: 720,
        severityMap: { critical: -5000, high: -1000, warning: -100 },
        recommendedAction: 'Revisar padrao de deposito/saque e incentivo do jogador; avaliar limitar bonus.',
      },
      schedule: '*/15 * * * *',
      channelIds: [],
      brandScope: 'brand_a',
      severityDefault: 'warning',
      enabled: false,
    },
    update: {},
  });

  await prisma.alertRule.upsert({
    where: { key: 'daily_projection_drop' },
    create: {
      key: 'daily_projection_drop',
      name: 'Queda de GGR na hora',
      alertType: 'daily_projection_drop',
      goldQueryId: projectionQuery.id,
      evaluatorType: 'deviation',
      config: {
        metric: 'ggr',
        threshold: -10,
        dedupWindowMin: 60,
        severityMap: { critical: -20, warning: -10 },
        recommendedAction: 'Analisar vertical com maior queda e ativar campanha segmentada.',
      },
      schedule: '0 * * * *',
      channelIds: [],
      brandScope: 'brand_a',
      severityDefault: 'warning',
      enabled: false,
    },
    update: { name: 'Queda de GGR na hora' },
  });

  await prisma.alertRule.upsert({
    where: { key: 'crm_reactivation' },
    create: {
      key: 'crm_reactivation',
      name: 'Reativacao: depositante recente em risco (CRM)',
      alertType: 'crm_reactivation',
      goldQueryId: qSmReactivation.id,
      evaluatorType: 'topN',
      config: {
        metric: 'churn_ratio',
        topN: 15,
        dedupWindowMin: 1440,
        severityMap: { critical: 0.95, high: 0.85, warning: 0.7 },
        recommendedAction: 'Disparar jornada de reativacao com oferta personalizada antes do churn.',
      },
      schedule: '0 9 * * *',
      channelIds: [],
      brandScope: 'brand_a',
      severityDefault: 'high',
      enabled: false,
    },
    update: {},
  });

  await prisma.alertRule.upsert({
    where: { key: 'crm_msg_drop' },
    create: {
      key: 'crm_msg_drop',
      name: 'Queda de mensageria na hora (CRM)',
      alertType: 'crm_msg_drop',
      goldQueryId: qSmMsgProj.id,
      evaluatorType: 'deviation',
      config: {
        metric: 'mensageria',
        threshold: -30,
        dedupWindowMin: 60,
        severityMap: { critical: -60, warning: -30 },
        recommendedAction: 'Verificar automacoes/jornadas paradas, providers de e-mail/SMS e segmentos vazios.',
      },
      schedule: '0 */3 * * *',
      channelIds: [],
      brandScope: 'brand_a',
      severityDefault: 'warning',
      enabled: false,
    },
    update: { name: 'Queda de mensageria na hora (CRM)', config: { metric: 'mensageria', threshold: -30, dedupWindowMin: 60, severityMap: { critical: -60, warning: -30 }, recommendedAction: 'Verificar automacoes/jornadas paradas, providers de e-mail/SMS e segmentos vazios.' } },
  });

  // referencia para evitar warning de variavel nao usada
  void kpiQuery;

  await seedNocAlertas(prisma, databricks.id);

  /* ------------------------------- Canais ------------------------------- */
  await prisma.channel.upsert({
    where: { id: 'seed-webhook' },
    create: {
      id: 'seed-webhook',
      type: 'webhook',
      name: 'Webhook de teste',
      enabled: false,
      configEnc: encryptJson({ url: '' }),
    },
    update: {},
  });

  console.log('Seed concluido. Admin: %s', adminEmail);
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (err) => {
    console.error(err);
    await prisma.$disconnect();
    process.exit(1);
  });
