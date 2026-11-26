import type { PrismaClient } from '@prisma/client';
import type { Prisma } from '@prisma/client';

type DbCost = 'baixo' | 'medio' | 'alto';

interface NocQuery {
  key: string;
  name: string;
  description: string;
  sql: string;
  cacheTtlSec: number;
  dbCostTier: DbCost;
}

interface NocRule {
  key: string;
  name: string;
  queryKey: string;
  evaluatorType: 'topN' | 'threshold' | 'deviation';
  schedule: string;
  severityDefault: string;
  config: Prisma.InputJsonValue;
}

const SQL_PASSTHROUGH = `
WITH primeiro_dep_hoje AS (
  SELECT user_id, MIN(updated_at) AS primeiro_dep_em
  FROM {{catalog}}.silver.tb_charges
  WHERE status = 'approved' AND DATE(updated_at) = CURRENT_DATE()
  GROUP BY user_id
),
saldo_antes_dep AS (
  SELECT
    p.user_id,
    COALESCE(SUM(
      CASE
        WHEN t.type = 'credit' THEN
          CASE WHEN LOWER(t.src) IN ('cashback_transfer', 'gamefication_event') THEN t.amount / 100.0 ELSE t.amount END
        WHEN t.type = 'debit' THEN
          -CASE WHEN LOWER(t.src) IN ('cashback_transfer', 'gamefication_event') THEN t.amount / 100.0 ELSE t.amount END
        ELSE 0
      END
    ), 0) AS saldo_antes_dep
  FROM primeiro_dep_hoje p
  LEFT JOIN {{catalog}}.silver.tb_transactions t
    ON t.user_id = p.user_id
    AND LOWER(t.status) = 'approved'
    AND COALESCE(t.is_bonus, false) = false
    AND t.created_at < p.primeiro_dep_em
    AND t.created_at >= DATEADD(DAY, -90, p.primeiro_dep_em)
  GROUP BY p.user_id
),
kpi_hoje AS (
  SELECT
    h.user_id,
    SUM(h.deposit_amount) AS deposito,
    SUM(h.withdraw_amount) AS saque,
    SUM(
      COALESCE(h.gamification_real_amount,0) + COALESCE(h.gamification_bonus_amount,0)
      + COALESCE(h.cashback_transfer_amount,0) + COALESCE(h.coupon_bonus_amount,0)
      + COALESCE(h.referral_bonus_amount,0) + COALESCE(h.bonus_credit_amount,0)
    ) AS incentivo,
    SUM(
      COALESCE(h.casino_real_debit_amount,0) + COALESCE(h.casino_bonus_debit_amount,0)
      + COALESCE(h.sports_real_debit_amount,0) + COALESCE(h.sports_bonus_debit_amount,0)
    ) AS turnover_total
  FROM {{catalog}}.gold.hourly_users_grouped h
  WHERE DATE(h.reference) = CURRENT_DATE()
  GROUP BY h.user_id
)
SELECT
  k.user_id AS jogador,
  ROUND(k.deposito, 2) AS deposito,
  ROUND(k.saque, 2) AS saque,
  ROUND(k.incentivo, 2) AS incentivo,
  ROUND(COALESCE(s.saldo_antes_dep, 0), 2) AS saldo_antes_dep,
  ROUND(k.saque / NULLIF(k.deposito, 0) * 100, 1) AS saq_dep_pct,
  ROUND(k.saque - k.deposito - COALESCE(s.saldo_antes_dep, 0), 2) AS saque_excedente,
  ROUND(k.turnover_total, 2) AS turnover_total
FROM kpi_hoje k
JOIN saldo_antes_dep s ON s.user_id = k.user_id
JOIN primeiro_dep_hoje pd ON pd.user_id = k.user_id
JOIN {{catalog}}.silver.tb_users u ON u.id = k.user_id
WHERE COALESCE(u.is_internal, 0) = 0
  AND k.deposito >= 200
  AND k.incentivo > 0
  AND k.saque > k.deposito
  AND k.turnover_total = 0
  AND k.saque / NULLIF(k.deposito, 0) >= 0.85
  AND (k.saque - k.deposito) > COALESCE(s.saldo_antes_dep, 0)
ORDER BY saque_excedente DESC
LIMIT 200
`.trim();

const SQL_BONUS_PASSTHROUGH = SQL_PASSTHROUGH;

const SQL_FAST_CASHOUT = `
WITH deps AS (
  SELECT user_id, MAX(updated_at) AS ultimo_dep
  FROM {{catalog}}.silver.tb_charges
  WHERE status = 'approved' AND DATE(updated_at) = CURRENT_DATE()
  GROUP BY user_id
),
saqs AS (
  SELECT user_id, MIN(created_at) AS primeiro_saq, SUM(value)/100 AS saque_total
  FROM {{catalog}}.silver.tb_withdraws
  WHERE UPPER(status) IN ('APPROVED','PENDING') AND DATE(created_at) = CURRENT_DATE()
  GROUP BY user_id
)
SELECT
  d.user_id AS jogador,
  UNIX_TIMESTAMP(s.primeiro_saq) - UNIX_TIMESTAMP(d.ultimo_dep) AS diff_sec,
  s.saque_total AS saque,
  d.ultimo_dep AS dep_em,
  s.primeiro_saq AS saq_em
FROM deps d
JOIN saqs s ON s.user_id = d.user_id
WHERE s.primeiro_saq > d.ultimo_dep
  AND UNIX_TIMESTAMP(s.primeiro_saq) - UNIX_TIMESTAMP(d.ultimo_dep) < 60
ORDER BY diff_sec ASC
LIMIT 100
`.trim();

const SQL_HIGH_VOLUME_CPF = `
SELECT
  d.number AS jogador,
  COUNT(DISTINCT c.user_id) AS contas,
  ROUND(SUM(c.amount)/100, 2) AS volume_dep,
  COUNT(*) AS qtd_dep
FROM {{catalog}}.silver.tb_charges c
JOIN {{catalog}}.silver.tb_user_documents d ON d.user_id = c.user_id AND d.type = 'cpf'
JOIN {{catalog}}.silver.tb_users u ON u.id = c.user_id
WHERE c.status = 'approved'
  AND DATE(c.updated_at) = CURRENT_DATE()
  AND COALESCE(u.is_internal, 0) = 0
GROUP BY d.number
HAVING SUM(c.amount)/100 >= 50000
ORDER BY volume_dep DESC
LIMIT 100
`.trim();

const SQL_MULTI_ACCOUNT_IP = `
WITH sess_today AS (
  SELECT DISTINCT user_id, ip_address
  FROM {{catalog}}.silver.tb_session_data
  WHERE DATE(created_at) = CURRENT_DATE()
    AND ip_address IS NOT NULL AND ip_address != ''
),
deps_today AS (
  SELECT DISTINCT user_id
  FROM {{catalog}}.silver.tb_charges
  WHERE status = 'approved' AND DATE(updated_at) = CURRENT_DATE()
)
SELECT
  s.ip_address AS jogador,
  COUNT(DISTINCT s.user_id) AS contas,
  SUM(CASE WHEN d.user_id IS NOT NULL THEN 1 ELSE 0 END) AS contas_com_dep,
  ROUND(SUM(c.amount)/100, 2) AS deposito_total
FROM sess_today s
LEFT JOIN deps_today d ON d.user_id = s.user_id
LEFT JOIN {{catalog}}.silver.tb_charges c
  ON c.user_id = s.user_id AND c.status = 'approved' AND DATE(c.updated_at) = CURRENT_DATE()
JOIN {{catalog}}.silver.tb_users u ON u.id = s.user_id
WHERE COALESCE(u.is_internal, 0) = 0
GROUP BY s.ip_address
HAVING COUNT(DISTINCT s.user_id) >= 3
  AND SUM(CASE WHEN d.user_id IS NOT NULL THEN 1 ELSE 0 END) >= 2
ORDER BY contas DESC
LIMIT 50
`.trim();

const SQL_PIX_TRIANGULATION = `
SELECT
  w.user_id AS jogador,
  w.value/100 AS saque,
  w.updated_at AS quando,
  pk.key_type AS tipo_chave,
  pk.key_value AS chave_destino,
  doc.number AS cpf_usuario
FROM {{catalog}}.silver.tb_withdraws w
JOIN {{catalog}}.silver.tb_pix_keys pk ON pk.id = w.pix_key_id
LEFT JOIN {{catalog}}.silver.tb_user_documents doc ON doc.user_id = w.user_id AND doc.type = 'cpf'
JOIN {{catalog}}.silver.tb_users u ON u.id = w.user_id
WHERE UPPER(w.status) IN ('APPROVED','PENDING')
  AND DATE(w.created_at) >= DATEADD(DAY, -1, CURRENT_DATE())
  AND COALESCE(u.is_internal, 0) = 0
  AND pk.key_type != 'cpf'
ORDER BY saque DESC
LIMIT 100
`.trim();

const SQL_FREESPIN_CASHOUT = `
WITH freespin_ganho AS (
  SELECT user_id, SUM(amount) AS ganho_freespin
  FROM {{catalog}}.silver.tb_casino_transactions
  WHERE is_freespin = 1 AND type = 'result' AND DATE(created_at) = CURRENT_DATE()
  GROUP BY user_id
),
dep_hoje AS (
  SELECT DISTINCT user_id
  FROM {{catalog}}.silver.tb_charges
  WHERE status = 'approved' AND DATE(updated_at) = CURRENT_DATE()
),
saq_hoje AS (
  SELECT user_id, SUM(value)/100 AS saque_total
  FROM {{catalog}}.silver.tb_withdraws
  WHERE UPPER(status) IN ('APPROVED','PENDING') AND DATE(created_at) = CURRENT_DATE()
  GROUP BY user_id
)
SELECT
  fg.user_id AS jogador,
  ROUND(fg.ganho_freespin, 2) AS ganho_freespin,
  ROUND(s.saque_total, 2) AS saque,
  ROUND(s.saque_total / NULLIF(fg.ganho_freespin,0)*100,1) AS saq_ganho_pct
FROM freespin_ganho fg
JOIN saq_hoje s ON s.user_id = fg.user_id
LEFT JOIN dep_hoje d ON d.user_id = fg.user_id
JOIN {{catalog}}.silver.tb_users u ON u.id = fg.user_id
WHERE d.user_id IS NULL
  AND COALESCE(u.is_internal, 0) = 0
  AND s.saque_total >= 30
ORDER BY saque DESC
LIMIT 200
`.trim();

const SQL_FREESPIN_SERIAL = `
WITH freespin_dias AS (
  SELECT ct.user_id, DATE(ct.created_at) AS dia, SUM(ct.amount) AS ganho_fs
  FROM {{catalog}}.silver.tb_casino_transactions ct
  WHERE ct.is_freespin = 1 AND ct.type = 'result'
    AND DATE(ct.created_at) >= DATE_TRUNC('MONTH', CURRENT_DATE())
  GROUP BY ct.user_id, DATE(ct.created_at)
),
saq_dias AS (
  SELECT user_id, DATE(created_at) AS dia
  FROM {{catalog}}.silver.tb_withdraws
  WHERE UPPER(status) IN ('APPROVED','PENDING')
    AND DATE(created_at) >= DATE_TRUNC('MONTH', CURRENT_DATE())
  GROUP BY user_id, DATE(created_at)
),
dep_dias AS (
  SELECT user_id, DATE(updated_at) AS dia
  FROM {{catalog}}.silver.tb_charges
  WHERE status = 'approved' AND DATE(updated_at) >= DATE_TRUNC('MONTH', CURRENT_DATE())
  GROUP BY user_id, DATE(updated_at)
)
SELECT
  f.user_id AS jogador,
  COUNT(DISTINCT f.dia) AS dias_abuso,
  ROUND(SUM(f.ganho_fs), 2) AS ganho_fs_total
FROM freespin_dias f
LEFT JOIN dep_dias d ON d.user_id = f.user_id AND d.dia = f.dia
JOIN saq_dias s ON s.user_id = f.user_id AND s.dia = f.dia
JOIN {{catalog}}.silver.tb_users u ON u.id = f.user_id
WHERE d.dia IS NULL AND COALESCE(u.is_internal, 0) = 0
GROUP BY f.user_id
HAVING COUNT(DISTINCT f.dia) >= 2
ORDER BY dias_abuso DESC, ganho_fs_total DESC
LIMIT 100
`.trim();

const SQL_FREEBET_LOW_ODDS = `
SELECT
  st.user_id AS jogador,
  ROUND(st.freebet_amount/100, 2) AS freebet_valor,
  st.odds AS odds,
  ROUND(st.stake_amount/100, 2) AS stake,
  st.created_at AS quando
FROM {{catalog}}.silver.tb_sports_transactions st
JOIN {{catalog}}.silver.tb_users u ON u.id = st.user_id
WHERE st.is_freebet = 1
  AND st.type = 'reserve_debit'
  AND st.status NOT IN ('discarded')
  AND st.odds IS NOT NULL
  AND st.odds < 1.15
  AND DATE(st.created_at) = CURRENT_DATE()
  AND COALESCE(u.is_internal, 0) = 0
ORDER BY odds ASC, freebet_valor DESC
LIMIT 100
`.trim();

const SQL_HIGH_RTP = `
WITH aposta_jogo AS (
  SELECT
    ct.user_id,
    g.name AS jogo,
    COALESCE(g.rtp, 0) AS rtp,
    SUM(CASE WHEN ct.type='bet' THEN ct.amount ELSE 0 END) AS turnover,
    SUM(CASE WHEN ct.type='result' THEN ct.amount ELSE 0 END) AS win
  FROM {{catalog}}.silver.tb_casino_transactions ct
  JOIN {{catalog}}.silver.tb_casino_games g ON g.id = ct.game_id
  JOIN {{catalog}}.silver.tb_users u ON u.id = ct.user_id
  WHERE DATE(ct.created_at) >= DATEADD(DAY, -7, CURRENT_DATE())
    AND COALESCE(u.is_internal, 0) = 0
  GROUP BY ct.user_id, g.name, g.rtp
)
SELECT
  user_id AS jogador,
  ROUND(SUM(CASE WHEN rtp >= 97 THEN turnover ELSE 0 END) / NULLIF(SUM(turnover),0)*100, 1) AS volume_rtp_alto_pct,
  ROUND(SUM(win) - SUM(turnover), 2) AS ggr,
  ROUND(SUM(turnover), 2) AS turnover_total
FROM aposta_jogo
GROUP BY user_id
HAVING SUM(turnover) >= 500
  AND SUM(CASE WHEN rtp >= 97 THEN turnover ELSE 0 END)/NULLIF(SUM(turnover),0) >= 0.80
  AND SUM(win) - SUM(turnover) < -50
ORDER BY ggr ASC
LIMIT 100
`.trim();

const SQL_PROVIDER_GGR_NEG = `
SELECT
  ct.provider AS jogador,
  ROUND(SUM(CASE WHEN ct.type='result' THEN ct.amount ELSE 0 END)
      - SUM(CASE WHEN ct.type='bet' THEN ct.amount ELSE 0 END), 2) AS ggr_provedor,
  COUNT(DISTINCT ct.user_id) AS usuarios_unicos,
  ROUND(SUM(CASE WHEN ct.type='bet' THEN ct.amount ELSE 0 END), 2) AS turnover
FROM {{catalog}}.silver.tb_casino_transactions ct
JOIN {{catalog}}.silver.tb_users u ON u.id = ct.user_id
WHERE DATE(ct.created_at) = CURRENT_DATE()
  AND ct.type IN ('bet','result')
  AND COALESCE(u.is_internal, 0) = 0
GROUP BY ct.provider
HAVING SUM(CASE WHEN ct.type='result' THEN ct.amount ELSE 0 END)
     - SUM(CASE WHEN ct.type='bet' THEN ct.amount ELSE 0 END) < -2000
ORDER BY ggr_provedor ASC
`.trim();

const SQL_NEW_ACCOUNT_HIGH_DEP = `
SELECT
  c.user_id AS jogador,
  ROUND(SUM(c.amount)/100, 2) AS deposito,
  u.created_at AS conta_criada,
  MIN(c.updated_at) AS primeiro_dep,
  ROUND((UNIX_TIMESTAMP(MIN(c.updated_at)) - UNIX_TIMESTAMP(u.created_at))/3600, 1) AS horas_ate_dep
FROM {{catalog}}.silver.tb_charges c
JOIN {{catalog}}.silver.tb_users u ON u.id = c.user_id
WHERE c.status = 'approved'
  AND COALESCE(u.is_internal, 0) = 0
  AND u.created_at >= DATEADD(DAY, -1, CURRENT_DATE())
  AND DATE(c.updated_at) >= DATEADD(DAY, -1, CURRENT_DATE())
GROUP BY c.user_id, u.created_at
HAVING SUM(c.amount)/100 >= 10000
ORDER BY deposito DESC
LIMIT 100
`.trim();

const SQL_NO_KYC_HIGH_WITHDRAWAL = `
WITH kyc_ok AS (
  SELECT DISTINCT user_id FROM {{catalog}}.silver.tb_user_kycs WHERE status = 1
),
saques_user AS (
  SELECT user_id, SUM(value)/100 AS saque_total
  FROM {{catalog}}.silver.tb_withdraws
  WHERE UPPER(status) = 'APPROVED'
  GROUP BY user_id
)
SELECT
  s.user_id AS jogador,
  ROUND(s.saque_total, 2) AS saque_total
FROM saques_user s
JOIN {{catalog}}.silver.tb_users u ON u.id = s.user_id
JOIN {{catalog}}.silver.tb_users_info ui ON ui.user_id = s.user_id
LEFT JOIN kyc_ok k ON k.user_id = s.user_id
WHERE k.user_id IS NULL
  AND COALESCE(u.is_internal, 0) = 0
  AND ui.status = 1
  AND s.saque_total >= 20000
ORDER BY saque_total DESC
LIMIT 100
`.trim();

const SQL_RESTRICTED_DEPOSIT = `
SELECT
  c.user_id AS jogador,
  ROUND(c.amount/100, 2) AS deposito,
  c.updated_at AS quando,
  doc.number AS cpf
FROM {{catalog}}.silver.tb_charges c
JOIN {{catalog}}.silver.tb_user_documents doc ON doc.user_id = c.user_id AND doc.type = 'cpf'
JOIN {{catalog}}.silver.tb_restricted_players imp ON imp.cpf = doc.number AND imp.restricted = true
JOIN {{catalog}}.silver.tb_users u ON u.id = c.user_id
WHERE c.status = 'approved'
  AND DATE(c.updated_at) = CURRENT_DATE()
  AND COALESCE(u.is_internal, 0) = 0
ORDER BY c.updated_at DESC
LIMIT 100
`.trim();

const SQL_HOLD_MARGIN = `
WITH base AS (
  SELECT reference,
    ggr_casino + ggr_sports AS ggr_total,
    COALESCE(casino_real_debit_amount,0) + COALESCE(casino_bonus_debit_amount,0)
      + COALESCE(sports_real_debit_amount,0) + COALESCE(sports_bonus_debit_amount,0) AS turnover_total,
    hour(reference) AS h
  FROM {{catalog}}.gold.hourly_casino_grouped
  WHERE DATE(reference) = CURRENT_DATE()
),
hora_alvo AS (
  SELECT MAX(reference) AS ref_alvo
  FROM base
  WHERE reference < DATE_TRUNC('hour', CURRENT_TIMESTAMP())
),
ult AS (
  SELECT b.ggr_total, b.turnover_total, b.h
  FROM base b
  INNER JOIN hora_alvo ha ON b.reference = ha.ref_alvo
),
meta AS (SELECT 17.0 AS expected_value)
SELECT
  ROUND(ult.ggr_total / NULLIF(ult.turnover_total,0) * 100, 2) AS current_value,
  meta.expected_value,
  'hold_margin_pct' AS metric,
  CONCAT(LPAD(CAST(ult.h AS STRING), 2, '0'), 'h') AS main_driver
FROM ult, meta
`.trim();

const SQL_FTD_CONVERSION = `
WITH base AS (
  SELECT reference, ftd_qty, new_users_qty, hour(reference) AS h
  FROM {{catalog}}.gold.hourly_casino_grouped
  WHERE reference >= '{{start}}'
),
hora_alvo AS (
  SELECT MAX(reference) AS ref_alvo
  FROM base
  WHERE reference < DATE_TRUNC('hour', CURRENT_TIMESTAMP())
),
ult AS (
  SELECT b.ftd_qty, b.new_users_qty, b.h
  FROM base b
  INNER JOIN hora_alvo ha ON b.reference = ha.ref_alvo
),
media AS (
  SELECT AVG(ftd_qty / NULLIF(new_users_qty, 0) * 100) AS expected_value
  FROM base
  WHERE h = (SELECT h FROM ult) AND reference < (SELECT reference FROM ult)
    AND new_users_qty > 0
)
SELECT
  ROUND(ult.ftd_qty / NULLIF(ult.new_users_qty, 0) * 100, 2) AS current_value,
  ROUND(media.expected_value, 2) AS expected_value,
  'conversao_ftd_pct' AS metric,
  CONCAT(LPAD(CAST(ult.h AS STRING), 2, '0'), 'h · ',
    CAST(ult.ftd_qty AS STRING), ' FTDs / ', CAST(ult.new_users_qty AS STRING), ' cadastros') AS main_driver
FROM ult, media
`.trim();

const SQL_SPORTS_GGR_NEG = `
WITH base AS (
  SELECT reference, ggr_sports, ggr_casino, hour(reference) AS h
  FROM {{catalog}}.gold.hourly_casino_grouped
  WHERE DATE(reference) = CURRENT_DATE()
),
hora_alvo AS (
  SELECT MAX(reference) AS ref_alvo
  FROM base
  WHERE reference < DATE_TRUNC('hour', CURRENT_TIMESTAMP())
),
ult AS (
  SELECT b.ggr_sports, b.ggr_casino, b.h
  FROM base b
  INNER JOIN hora_alvo ha ON b.reference = ha.ref_alvo
)
SELECT ult.ggr_sports,
       0 AS expected_value,
       'ggr_sports' AS metric,
       CONCAT(LPAD(CAST(ult.h AS STRING), 2, '0'), 'h') AS main_driver
FROM ult
WHERE ult.ggr_sports < 0
`.trim();

const SQL_VIP_CHURN = `
WITH ltv_total AS (
  SELECT user_id, SUM(deposit_amount) AS ltv
  FROM {{catalog}}.gold.hourly_users_grouped
  GROUP BY user_id
),
top_vip AS (
  SELECT user_id FROM ltv_total
  WHERE ltv >= (SELECT PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY ltv) FROM ltv_total)
),
ultimo_dep AS (
  SELECT user_id, MAX(DATE(updated_at)) AS ultimo_deposito
  FROM {{catalog}}.silver.tb_charges
  WHERE status = 'approved'
  GROUP BY user_id
)
SELECT
  v.user_id AS jogador,
  ROUND(l.ltv, 2) AS ltv_total,
  d.ultimo_deposito,
  DATEDIFF(CURRENT_DATE(), d.ultimo_deposito) AS dias_inativo
FROM top_vip v
JOIN ltv_total l ON l.user_id = v.user_id
JOIN ultimo_dep d ON d.user_id = v.user_id
JOIN {{catalog}}.silver.tb_users u ON u.id = v.user_id
WHERE COALESCE(u.is_internal, 0) = 0
  AND DATEDIFF(CURRENT_DATE(), d.ultimo_deposito) >= 30
ORDER BY ltv_total DESC
LIMIT 100
`.trim();

const SQL_FREQUENCY_DROP = `
WITH atividade AS (
  SELECT
    user_id,
    MAX(DATE(reference)) AS ultimo_dia_ativo,
    COUNT(DISTINCT DATE(reference)) AS dias_ativos_30d,
    SUM(deposit_amount) AS ltv_30d,
    SUM(ggr_casino+ggr_sports) AS ggr_30d
  FROM {{catalog}}.gold.hourly_users_grouped
  WHERE reference >= DATEADD(DAY, -30, CURRENT_DATE())
  GROUP BY user_id
)
SELECT
  a.user_id AS jogador,
  a.ultimo_dia_ativo,
  DATEDIFF(CURRENT_DATE(), a.ultimo_dia_ativo) AS dias_sem_atividade,
  a.dias_ativos_30d,
  ROUND(a.ltv_30d, 2) AS ltv_30d,
  ROUND(a.ggr_30d, 2) AS ggr_30d
FROM atividade a
JOIN {{catalog}}.silver.tb_users u ON u.id = a.user_id
WHERE COALESCE(u.is_internal, 0) = 0
  AND a.dias_ativos_30d >= 10
  AND DATEDIFF(CURRENT_DATE(), a.ultimo_dia_ativo) >= 5
  AND a.ltv_30d >= 200
ORDER BY ltv_30d DESC
LIMIT 200
`.trim();

const NOC_QUERIES: NocQuery[] = [
  { key: 'passthrough_users', name: 'Passthrough — dep/saque sem jogar', description: 'Depósito do dia, bônus > 0, saque > depósito, turnover zero, sacou ≥85%. Desconta saldo real antes do 1º depósito (anti falso positivo).', sql: SQL_PASSTHROUGH, cacheTtlSec: 1200, dbCostTier: 'medio' },
  { key: 'bonus_passthrough_zero_turnover', name: 'Bônus → saque sem jogar', description: 'Alias da query passthrough_users (mesmos critérios).', sql: SQL_BONUS_PASSTHROUGH, cacheTtlSec: 900, dbCostTier: 'medio' },
  { key: 'fast_cashout_users', name: 'Velocidade de saque suspeita', description: 'Saque em ate 1 min apos deposito no mesmo dia.', sql: SQL_FAST_CASHOUT, cacheTtlSec: 300, dbCostTier: 'medio' },
  { key: 'high_volume_cpf', name: 'Volume diário anômalo por CPF', description: 'CPF com ≥R$50k em depósitos no dia.', sql: SQL_HIGH_VOLUME_CPF, cacheTtlSec: 1800, dbCostTier: 'medio' },
  { key: 'multi_account_ip', name: 'Múltiplas contas no mesmo IP', description: 'IP com ≥3 contas depositando no dia.', sql: SQL_MULTI_ACCOUNT_IP, cacheTtlSec: 3600, dbCostTier: 'alto' },
  { key: 'pix_triangulation', name: 'Saque PIX para terceiro', description: 'Chave PIX de destino diferente do CPF do usuário.', sql: SQL_PIX_TRIANGULATION, cacheTtlSec: 1800, dbCostTier: 'medio' },
  { key: 'freespin_cashout_no_deposit', name: 'Freespin → saque sem depósito', description: 'Ganho de freespin sacado sem depósito no dia.', sql: SQL_FREESPIN_CASHOUT, cacheTtlSec: 600, dbCostTier: 'medio' },
  { key: 'freespin_serial_abusers', name: 'Freespin serial (reincidência)', description: 'Abuso de freespin em ≥2 dias no mês sem depósito.', sql: SQL_FREESPIN_SERIAL, cacheTtlSec: 3600, dbCostTier: 'alto' },
  { key: 'freebet_low_odds', name: 'Freebet em odds <1.15', description: 'Burla de rollover via freebet em odds baixas.', sql: SQL_FREEBET_LOW_ODDS, cacheTtlSec: 1800, dbCostTier: 'medio' },
  { key: 'high_rtp_concentration', name: 'Concentração em jogos RTP alto', description: '≥80% do volume em jogos RTP≥97% (7 dias).', sql: SQL_HIGH_RTP, cacheTtlSec: 3600, dbCostTier: 'alto' },
  { key: 'provider_ggr_negative', name: 'GGR negativo por provedor', description: 'Provedor com GGR negativo no dia (<-R$2k).', sql: SQL_PROVIDER_GGR_NEG, cacheTtlSec: 3600, dbCostTier: 'alto' },
  { key: 'new_account_high_deposit', name: 'Conta nova com depósito alto', description: 'Conta <24h com depósito ≥R$10k.', sql: SQL_NEW_ACCOUNT_HIGH_DEP, cacheTtlSec: 900, dbCostTier: 'baixo' },
  { key: 'no_kyc_high_withdrawal', name: 'Sem KYC + saque elevado', description: 'Sem KYC aprovado e saques acumulados ≥R$20k.', sql: SQL_NO_KYC_HIGH_WITHDRAWAL, cacheTtlSec: 1800, dbCostTier: 'medio' },
  { key: 'restricted_deposit_alert', name: 'Jogador restrito depositando', description: 'Jogador em lista de restricao (autoexclusao/regulatoria) com depósito aprovado hoje.', sql: SQL_RESTRICTED_DEPOSIT, cacheTtlSec: 600, dbCostTier: 'medio' },
  { key: 'hold_margin_daily', name: 'Hold margin na hora', description: 'Margem GGR/turnover na última hora fechada vs meta 17%.', sql: SQL_HOLD_MARGIN, cacheTtlSec: 3600, dbCostTier: 'baixo' },
  { key: 'ftd_conversion_rate', name: 'Conversão FTD na hora', description: 'FTD/cadastro na última hora fechada vs média histórica da mesma hora.', sql: SQL_FTD_CONVERSION, cacheTtlSec: 3600, dbCostTier: 'baixo' },
  { key: 'sports_ggr_negative', name: 'GGR sports negativo na hora', description: 'Sportsbook com GGR negativo na última hora fechada (não acumulado do dia).', sql: SQL_SPORTS_GGR_NEG, cacheTtlSec: 1800, dbCostTier: 'baixo' },
  { key: 'vip_churn_risk', name: 'VIP em risco de churn', description: 'Top 5% LTV com ≥30 dias sem depositar.', sql: SQL_VIP_CHURN, cacheTtlSec: 43200, dbCostTier: 'medio' },
  { key: 'frequency_drop_alert', name: 'Queda de frequência de jogo', description: 'Jogador ativo parou há ≥5 dias (30d).', sql: SQL_FREQUENCY_DROP, cacheTtlSec: 43200, dbCostTier: 'baixo' },
];

const NOC_RULES: NocRule[] = [
  { key: 'passthrough_users', name: 'Passthrough — lavagem', queryKey: 'passthrough_users', evaluatorType: 'topN', schedule: '*/30 * * * *', severityDefault: 'critical', config: { metric: 'saque_excedente', topN: 200, dedupWindowMin: 720, severityMap: { critical: 5000, high: 1000, warning: 200 }, recommendedAction: 'Bloquear saques, escalar Compliance, iniciar revisão KYC/PLD', notifyBatchMin: 2, notifyGroupBySeverity: true } },
  { key: 'bonus_passthrough_zero_turnover', name: 'Bônus sacado sem jogar', queryKey: 'bonus_passthrough_zero_turnover', evaluatorType: 'topN', schedule: '*/15 * * * *', severityDefault: 'critical', config: { metric: 'saque_excedente', topN: 200, dedupWindowMin: 1440, severityMap: { critical: 5000, high: 1000, warning: 200 }, recommendedAction: 'Bloquear saques pendentes, revisar origem do bônus, escalar Compliance/PLD e avaliar blacklist de promoções', notifyBatchMin: 1 } },
  { key: 'fast_cashout_users', name: 'Saque rápido pós-depósito', queryKey: 'fast_cashout_users', evaluatorType: 'topN', schedule: '*/10 * * * *', severityDefault: 'critical', config: { metric: 'diff_sec', topN: 100, dedupWindowMin: 1440, severityMap: { critical: 0, high: 20, warning: 45 }, recommendedAction: 'Suspender saque pendente, notificar Compliance', notifyBatchMin: 1 } },
  { key: 'high_volume_cpf', name: 'Volume anômalo por CPF', queryKey: 'high_volume_cpf', evaluatorType: 'topN', schedule: '0 * * * *', severityDefault: 'critical', config: { metric: 'volume_dep', topN: 100, dedupWindowMin: 1440, severityMap: { critical: 100000, high: 50000, warning: 30000 }, recommendedAction: 'Bloquear depósitos, acionar Compliance para PLD', notifyBatchMin: 1 } },
  { key: 'multi_account_ip', name: 'Multi-conta no mesmo IP', queryKey: 'multi_account_ip', evaluatorType: 'topN', schedule: '0 */2 * * *', severityDefault: 'high', config: { metric: 'contas', topN: 50, dedupWindowMin: 1440, severityMap: { critical: 5, high: 3, warning: 2 }, recommendedAction: 'Revisar contas do IP, bloquear sessões suspeitas, acionar Risco', notifyBatchMin: 2 } },
  { key: 'pix_triangulation', name: 'Triangulação PIX', queryKey: 'pix_triangulation', evaluatorType: 'topN', schedule: '0 * * * *', severityDefault: 'high', config: { metric: 'saque', topN: 100, dedupWindowMin: 1440, severityMap: { critical: 5000, high: 500, warning: 200 }, recommendedAction: 'Suspender saque, confirmar identidade do beneficiário, notificar Compliance', notifyBatchMin: 1 } },
  { key: 'freespin_cashout_no_deposit', name: 'Freespin sacado sem depósito', queryKey: 'freespin_cashout_no_deposit', evaluatorType: 'topN', schedule: '*/15 * * * *', severityDefault: 'critical', config: { metric: 'saque', topN: 200, dedupWindowMin: 1440, severityMap: { critical: 100, high: 30, warning: 10 }, recommendedAction: 'Bloquear saque pendente, remover freespins restantes, blacklist promoções', notifyBatchMin: 5, notifyGroupBySeverity: true } },
  { key: 'freespin_serial_abusers', name: 'Freespin serial', queryKey: 'freespin_serial_abusers', evaluatorType: 'topN', schedule: '0 8 * * *', severityDefault: 'high', config: { metric: 'dias_abuso', topN: 100, dedupWindowMin: 1440, severityMap: { critical: 5, high: 3, warning: 2 }, recommendedAction: 'Remover elegibilidade freespin, revisar histórico de bônus', notifyBatchMin: 3 } },
  { key: 'freebet_low_odds', name: 'Freebet odds baixas', queryKey: 'freebet_low_odds', evaluatorType: 'topN', schedule: '0 * * * *', severityDefault: 'warning', config: { metric: 'odds', topN: 100, dedupWindowMin: 1440, severityMap: { critical: 1.01, high: 1.05, warning: 1.15 }, recommendedAction: 'Cancelar freebet com odds inválidas, atualizar regras de rollover', notifyBatchMin: 3 } },
  { key: 'high_rtp_concentration', name: 'Concentração RTP alto', queryKey: 'high_rtp_concentration', evaluatorType: 'topN', schedule: '0 */4 * * *', severityDefault: 'high', config: { metric: 'volume_rtp_alto_pct', topN: 100, dedupWindowMin: 1440, severityMap: { critical: 95, high: 80, warning: 60 }, recommendedAction: 'Remover jogos RTP>97 da elegibilidade de bônus, notificar Produto', notifyBatchMin: 5 } },
  { key: 'provider_ggr_negative', name: 'GGR negativo por provedor', queryKey: 'provider_ggr_negative', evaluatorType: 'threshold', schedule: '0 */2 * * *', severityDefault: 'critical', config: { metric: 'ggr_provedor', operator: 'lte', threshold: -2000, dedupWindowMin: 120, severityMap: { critical: -10000, high: -2000, warning: -500 }, recommendedAction: 'Revisar jogos do provedor, desabilitar RTP>97 temporariamente', notifyBatchMin: 1 } },
  { key: 'new_account_high_deposit', name: 'Conta nova — depósito alto', queryKey: 'new_account_high_deposit', evaluatorType: 'topN', schedule: '*/30 * * * *', severityDefault: 'high', config: { metric: 'deposito', topN: 100, dedupWindowMin: 10080, severityMap: { critical: 50000, high: 10000, warning: 5000 }, recommendedAction: 'Solicitar KYC reforçado, bloquear saques até validação, notificar Compliance', notifyBatchMin: 1 } },
  { key: 'no_kyc_high_withdrawal', name: 'Sem KYC — saque elevado', queryKey: 'no_kyc_high_withdrawal', evaluatorType: 'topN', schedule: '0 * * * *', severityDefault: 'critical', config: { metric: 'saque_total', topN: 100, dedupWindowMin: 60, severityMap: { critical: 50000, high: 20000, warning: 10000 }, recommendedAction: 'Bloquear saques, solicitar KYC obrigatório, notificar Compliance/Regulatório', notifyBatchMin: 1 } },
  { key: 'restricted_deposit_alert', name: 'Jogador restrito depositou', queryKey: 'restricted_deposit_alert', evaluatorType: 'threshold', schedule: '*/20 * * * *', severityDefault: 'critical', config: { metric: 'deposito', operator: 'gte', threshold: 0, dedupWindowMin: 1440, severityMap: { critical: 0, high: 0, warning: 0 }, recommendedAction: 'Bloquear conta, estornar depósito, notificar Compliance e Regulatório, gerar relatório PLD', notifyBatchMin: 1 } },
  { key: 'hold_margin_daily', name: 'Hold margin na hora', queryKey: 'hold_margin_daily', evaluatorType: 'deviation', schedule: '0 */2 * * *', severityDefault: 'critical', config: { metric: 'hold_margin_pct', threshold: -25, dedupWindowMin: 60, severityMap: { critical: -50, high: -35, warning: -20 }, recommendedAction: 'Verificar mix de jogos, pausar provedores GGR negativo, escalar Produto', notifyBatchMin: 1 } },
  { key: 'ftd_conversion_rate', name: 'Conversão FTD na hora', queryKey: 'ftd_conversion_rate', evaluatorType: 'deviation', schedule: '0 */2 * * *', severityDefault: 'warning', config: { metric: 'conversao_ftd_pct', threshold: -25, dedupWindowMin: 60, severityMap: { critical: -40, high: -30, warning: -20 }, recommendedAction: 'Revisar funil de onboarding, verificar qualidade do tráfego', notifyBatchMin: 1 } },
  { key: 'sports_ggr_negative', name: 'GGR sports negativo na hora', queryKey: 'sports_ggr_negative', evaluatorType: 'threshold', schedule: '0 * * * *', severityDefault: 'high', config: { metric: 'ggr_sports', operator: 'lte', threshold: 0, dedupWindowMin: 60, severityMap: { critical: -15000, high: -5000, warning: -1000 }, recommendedAction: 'Verificar eventos em aberto da hora, revisar freebets, avaliar suspender mercados', notifyBatchMin: 1 } },
  { key: 'vip_churn_risk', name: 'VIP em risco de churn', queryKey: 'vip_churn_risk', evaluatorType: 'topN', schedule: '0 9 * * *', severityDefault: 'high', config: { metric: 'dias_inativo', topN: 100, dedupWindowMin: 10080, severityMap: { critical: 80, high: 60, warning: 30 }, recommendedAction: 'Acionar Rafael/Maria para contato VIP personalizado via WhatsApp', notifyBatchMin: 3 } },
  { key: 'frequency_drop_alert', name: 'Queda de frequência', queryKey: 'frequency_drop_alert', evaluatorType: 'topN', schedule: '0 10 * * *', severityDefault: 'warning', config: { metric: 'dias_sem_atividade', topN: 200, dedupWindowMin: 4320, severityMap: { critical: 14, high: 10, warning: 5 }, recommendedAction: 'Disparar campanha de reengajamento personalizada na plataforma de CRM', notifyBatchMin: 10, notifyGroupBySeverity: true } },
];

export async function seedNocAlertas(prisma: PrismaClient, databricksId: string) {
  const qIds: Record<string, string> = {};

  for (const q of NOC_QUERIES) {
    const row = await prisma.goldQuery.upsert({
      where: { key: q.key },
      create: {
        key: q.key,
        name: q.name,
        description: q.description,
        dataSourceId: databricksId,
        sqlText: q.sql,
        cacheTtlSec: q.cacheTtlSec,
        dbCostTier: q.dbCostTier,
      },
      update: {
        name: q.name,
        description: q.description,
        sqlText: q.sql,
        cacheTtlSec: q.cacheTtlSec,
        dbCostTier: q.dbCostTier,
        dataSourceId: databricksId,
      },
    });
    qIds[q.key] = row.id;
  }

  for (const r of NOC_RULES) {
    await prisma.alertRule.upsert({
      where: { key: r.key },
      create: {
        key: r.key,
        name: r.name,
        alertType: r.key,
        goldQueryId: qIds[r.queryKey]!,
        evaluatorType: r.evaluatorType,
        config: r.config,
        schedule: r.schedule,
        channelIds: [],
        brandScope: 'brand_a',
        severityDefault: r.severityDefault,
        enabled: false,
      },
      update: {
        name: r.name,
        goldQueryId: qIds[r.queryKey]!,
        evaluatorType: r.evaluatorType,
        config: r.config,
        schedule: r.schedule,
      },
    });
  }
}
