import { z } from 'zod';

/* ----------------------------- Severidade ----------------------------- */

export const SEVERITIES = ['info', 'warning', 'high', 'critical'] as const;
export type AlertSeverity = (typeof SEVERITIES)[number];

export const SEVERITY_ORDER: Record<AlertSeverity, number> = {
  info: 0,
  warning: 1,
  high: 2,
  critical: 3,
};

/* ------------------------------- Marcas ------------------------------- */
/**
 * Cada marca mapeia para um catalogo do Databricks, para os datasets de midia
 * no BigQuery e para o id da marca na plataforma de CRM. Os valores abaixo sao
 * ficticios: troque pelos da sua operacao.
 */
export const BRANDS = [
  {
    key: 'brand_a',
    label: 'Brand A',
    catalog: 'demo_brand_a',
    fbDataset: 'facebook_ads_brand_a',
    gadsTable: 'google_ads_brand_a.campaign_stats',
    crmBrandId: '1',
    backofficeUrl: 'https://backoffice.example.com/players/{id}',
    hidden: false,
  },
  {
    key: 'brand_b',
    label: 'Brand B',
    catalog: 'demo_brand_b',
    fbDataset: 'facebook_ads_brand_b',
    gadsTable: 'google_ads_brand_b.campaign_stats',
    crmBrandId: '2',
    backofficeUrl: '',
    hidden: false,
  },
] as const;

/** Marcas exibidas no seletor (as marcas com `hidden: true` ficam de fora). */
export const VISIBLE_BRANDS = BRANDS.filter((b) => !b.hidden);
export type BrandKey = (typeof BRANDS)[number]['key'];

export function brandDef(brand: string) {
  return BRANDS.find((b) => b.key === brand) ?? BRANDS[0];
}

export function catalogForBrand(brand: string): string {
  return brandDef(brand).catalog;
}

/** Parametros derivados da marca, injetados em toda query (Databricks + BigQuery). */
export function brandParams(brand: string): Record<string, string> {
  const b = brandDef(brand);
  return {
    catalog: b.catalog,
    brand: b.key,
    fb_dataset: b.fbDataset,
    gads_table: b.gadsTable,
    crm_brand_id: b.crmBrandId,
  };
}

/** URL do backoffice do jogador (quando disponivel para a marca). */
export function playerBackofficeUrl(
  brand: string | undefined | null,
  userId: string | undefined | null,
): string | null {
  if (!userId) return null;
  const template = brandDef(brand ?? BRANDS[0].key).backofficeUrl;
  return template ? template.replace('{id}', encodeURIComponent(userId)) : null;
}

export const DB_COST_TIERS = ['baixo', 'medio', 'alto'] as const;
export type DbCostTier = (typeof DB_COST_TIERS)[number];

export const DB_COST_LABELS: Record<DbCostTier, string> = {
  baixo: 'Baixo',
  medio: 'Médio',
  alto: 'Alto',
};

/* ------------------------------ Periodos ------------------------------ */
export const PERIODS = ['today', '7d', '15d', '30d', 'all'] as const;
export type Period = (typeof PERIODS)[number];

/** Rotulos curtos para a barra superior (H = hoje). */
export const PERIOD_LABELS: Record<Period, string> = {
  today: 'H',
  '7d': '7d',
  '15d': '15d',
  '30d': '30d',
  all: 'All-time',
};

export function periodToDays(period: Period): number | null {
  switch (period) {
    case 'today':
      return 0;
    case '7d':
      return 7;
    case '15d':
      return 15;
    case '30d':
      return 30;
    case 'all':
      return null;
  }
}

/** Converte periodo da UI em intervalo [start, end) para placeholders SQL. */
export function periodToRange(period: Period, now = new Date()): { start: string; end: string } {
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const end = fmt(tomorrow);

  if (period === 'today') return { start: fmt(today), end };
  if (period === 'all') return { start: '2020-01-01', end };

  const days = periodToDays(period)!;
  const start = new Date(today);
  start.setDate(start.getDate() - days);
  return { start: fmt(start), end };
}

/* ------------------------------- Canais ------------------------------- */
export const CHANNEL_TYPES = ['email', 'slack', 'whatsapp', 'telegram', 'webhook'] as const;
export type ChannelType = (typeof CHANNEL_TYPES)[number];

/* --------------------------- Fontes de dados -------------------------- */
export const DATASOURCE_TYPES = ['databricks', 'bigquery'] as const;
export type DataSourceType = (typeof DATASOURCE_TYPES)[number];

/* ------------------------- Avaliadores de regra ----------------------- */
export const EVALUATOR_TYPES = ['deviation', 'threshold', 'topN'] as const;
export type EvaluatorType = (typeof EVALUATOR_TYPES)[number];

export const OPERATORS = ['gt', 'gte', 'lt', 'lte', 'eq'] as const;
export type Operator = (typeof OPERATORS)[number];

/* ------------------------------- Papeis ------------------------------- */
export const ROLES = ['admin', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

/* --------------------------- Status de alerta ------------------------- */
export const ALERT_STATUSES = ['open', 'ack', 'resolved'] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];

/* ----------------------------- AlertPayload --------------------------- */
export const alertPayloadSchema = z.object({
  alertType: z.string(),
  severity: z.enum(SEVERITIES),
  brand: z.string().optional(),
  metric: z.string().optional(),
  userId: z.string().optional(),
  currentValue: z.number().optional(),
  expectedValue: z.number().optional(),
  deviationPct: z.number().optional(),
  projectedClose: z.number().optional(),
  dailyTarget: z.number().optional(),
  mainDriver: z.string().optional(),
  recommendedAction: z.string(),
  metadata: z.record(z.any()).optional(),
});
export type AlertPayload = z.infer<typeof alertPayloadSchema>;

/* ------------------------ Config de regra (json) ---------------------- */
export const ruleConfigSchema = z.object({
  metric: z.string().optional(),
  operator: z.enum(OPERATORS).optional(),
  threshold: z.number().optional(),
  /** mapa severidade -> limite minimo (ex.: { critical: -20, warning: -10 }) */
  severityMap: z.record(z.number()).optional(),
  dedupWindowMin: z.number().int().positive().default(45),
  /** para topN: quantas linhas viram alerta */
  topN: z.number().int().positive().optional(),
  recommendedAction: z.string().optional(),
  /** a partir de quantos alertas na mesma execucao consolida notificacoes nos canais */
  notifyBatchMin: z.number().int().positive().default(2),
  /** se true, envia um digest por severidade (critico, alta, etc.) */
  notifyGroupBySeverity: z.boolean().default(true),
  /** se true, {{start}} = ultima execucao da regra (incremental); senao janela fixa */
  incrementalStart: z.boolean().default(false),
  /** destino por canal (grupo WhatsApp, chat Telegram, etc.) — chave = channelId */
  channelRouting: z
    .record(
      z.object({
        groupId: z.string().optional(),
        groupName: z.string().optional(),
        chatId: z.string().optional(),
      }),
    )
    .optional(),
});
export type RuleConfig = z.infer<typeof ruleConfigSchema>;
export type ChannelRoutingEntry = NonNullable<RuleConfig['channelRouting']>[string];

/** Fingerprint do "caso" — alerta so repete se a versao mudar (valor, severidade, etc.). */
export function alertCaseVersion(
  payload: Pick<
    AlertPayload,
    'severity' | 'metric' | 'currentValue' | 'expectedValue' | 'deviationPct' | 'mainDriver'
  >,
): string {
  const norm = (n?: number | string | null) => {
    const v = typeof n === 'string' ? Number(n) : n;
    if (v === undefined || v === null || !Number.isFinite(v)) return '';
    // reais inteiros — evita falso positivo por ruido decimal do SQL
    return String(Math.round(v));
  };
  return [
    payload.severity,
    payload.metric ?? '',
    norm(payload.currentValue),
    norm(payload.expectedValue),
    norm(payload.deviationPct),
    payload.mainDriver ?? '',
  ].join('|');
}

/* ------------------------------ Helpers ------------------------------- */
export function severityFromMap(
  value: number,
  severityMap: Record<string, number> | undefined,
  fallback: AlertSeverity = 'warning',
): AlertSeverity {
  if (!severityMap) return fallback;
  let chosen: AlertSeverity = fallback;
  let chosenOrder = -1;
  for (const [sev, limit] of Object.entries(severityMap)) {
    if (!SEVERITIES.includes(sev as AlertSeverity)) continue;
    // limite negativo => quanto menor o valor, mais severo (ex.: queda %)
    // limite positivo => quanto maior o valor, mais severo
    const matches = limit < 0 ? value <= limit : value >= limit;
    if (matches) {
      const order = SEVERITY_ORDER[sev as AlertSeverity];
      if (order > chosenOrder) {
        chosenOrder = order;
        chosen = sev as AlertSeverity;
      }
    }
  }
  return chosen;
}

export { formatAlertValue, formatMoneyBRL, metricLabel, METRIC_LABELS, HOURLY_INDICATOR_METRICS, isHourlyIndicatorMetric } from './format.js';
