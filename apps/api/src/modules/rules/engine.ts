import {
  type AlertPayload,
  type AlertSeverity,
  type RuleConfig,
  ruleConfigSchema,
  severityFromMap,
  formatAlertValue,
} from '@crm/shared';
import type { AlertRule } from '@prisma/client';
import type { QueryResult } from '../../datasources/types';

export interface EvaluatedAlert {
  payload: AlertPayload;
  dedupKey: string;
  entityId?: string;
  title: string;
}

function num(v: unknown): number | undefined {
  if (v === null || v === undefined) return undefined;
  const n = typeof v === 'bigint' ? Number(v) : Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function str(v: unknown): string | undefined {
  if (v === null || v === undefined) return undefined;
  return String(v);
}

function caseDedupKey(alertType: string, brand: string | undefined, entity: string): string {
  return `${alertType}:${brand ?? 'brand_a'}:${entity}`;
}

/** Avalia uma regra contra o resultado da query e retorna os alertas disparados. */
export function evaluateRule(
  rule: AlertRule,
  result: QueryResult,
  brand?: string,
): EvaluatedAlert[] {
  const config: RuleConfig = ruleConfigSchema.parse(rule.config ?? {});
  const recommended = config.recommendedAction ?? 'Avaliar e acionar o time de CRM.';

  switch (rule.evaluatorType) {
    case 'deviation':
      return evalDeviation(rule, config, result, brand, recommended);
    case 'threshold':
      return evalThreshold(rule, config, result, brand, recommended);
    case 'topN':
      return evalTopN(rule, config, result, brand, recommended);
    default:
      return [];
  }
}

function evalDeviation(
  rule: AlertRule,
  config: RuleConfig,
  result: QueryResult,
  brand: string | undefined,
  recommended: string,
): EvaluatedAlert[] {
  const row = result.rows[0];
  if (!row) return [];
  const current = num(row.current_value ?? row[config.metric ?? 'current_value']);
  const expected = num(row.expected_value);
  if (current === undefined || expected === undefined || expected === 0) return [];
  const deviationPct = ((current - expected) / Math.abs(expected)) * 100;

  // threshold default: queda <= -10%
  const threshold = config.threshold ?? -10;
  if (deviationPct > threshold) return [];

  const severity = severityFromMap(deviationPct, config.severityMap, rule.severityDefault as AlertSeverity);
  const payload: AlertPayload = {
    alertType: rule.alertType,
    severity,
    brand,
    metric: config.metric,
    currentValue: current,
    expectedValue: expected,
    deviationPct: Number(deviationPct.toFixed(2)),
    projectedClose: num(row.projected_close),
    dailyTarget: num(row.daily_target),
    mainDriver: str(row.main_driver),
    recommendedAction: recommended,
    metadata: { row },
  };
  return [
    {
      payload,
      entityId: undefined,
      dedupKey: caseDedupKey(rule.alertType, brand, config.metric ?? 'metric'),
      title: `${config.metric ?? rule.name}: desvio ${deviationPct.toFixed(1)}%`,
    },
  ];
}

function evalThreshold(
  rule: AlertRule,
  config: RuleConfig,
  result: QueryResult,
  brand: string | undefined,
  recommended: string,
): EvaluatedAlert[] {
  const metric = config.metric ?? 'value';
  const op = config.operator ?? 'gte';
  const threshold = config.threshold ?? 0;

  const passes = (v: number) => {
    switch (op) {
      case 'gt':
        return v > threshold;
      case 'gte':
        return v >= threshold;
      case 'lt':
        return v < threshold;
      case 'lte':
        return v <= threshold;
      case 'eq':
        return v === threshold;
    }
  };

  const out: EvaluatedAlert[] = [];
  for (const row of result.rows) {
    const value = num(row[metric]);
    if (value === undefined || !passes(value)) continue;
    const entityId = str(row.user_id ?? row.userId ?? row.id ?? row.jogador);
    const severity = severityFromMap(value, config.severityMap, rule.severityDefault as AlertSeverity);
    const label = entityId ?? metric;
    out.push({
      payload: {
        alertType: rule.alertType,
        severity,
        brand,
        metric,
        userId: entityId,
        currentValue: value,
        mainDriver: str(row.main_driver),
        recommendedAction: recommended,
        metadata: { row },
      },
      entityId,
      dedupKey: caseDedupKey(rule.alertType, brand, entityId ?? String(label)),
      title: `${rule.name}: ${label} — ${metric}=${formatAlertValue(metric, value)}`,
    });
  }
  return out;
}

function evalTopN(
  rule: AlertRule,
  config: RuleConfig,
  result: QueryResult,
  brand: string | undefined,
  recommended: string,
): EvaluatedAlert[] {
  const topN = config.topN ?? 10;
  const metric = config.metric ?? 'net_casa';
  const rows = result.rows.slice(0, topN);
  const out: EvaluatedAlert[] = [];
  for (const row of rows) {
    const entityId = str(row.user_id ?? row.userId ?? row.id ?? row.jogador);
    const value = num(row[metric]);
    const severity = severityFromMap(value ?? 0, config.severityMap, rule.severityDefault as AlertSeverity);
    const tipo = str(row.tipo);
    const tipoLabel = tipo === 'ftd' ? 'FTD' : tipo === 'primeiro_mes' ? '1º dep. mês' : undefined;
    out.push({
      payload: {
        alertType: rule.alertType,
        severity,
        brand,
        metric,
        userId: entityId,
        currentValue: value,
        mainDriver: tipo ?? str(row.main_driver),
        recommendedAction: recommended,
        metadata: { row },
      },
      entityId,
      dedupKey: caseDedupKey(rule.alertType, brand, entityId ?? 'row'),
      title: `${rule.name}: jogador ${entityId ?? '?'}${tipoLabel ? ` (${tipoLabel})` : ''} — ${metric}=${formatAlertValue(metric, value)}`,
    });
  }
  return out;
}
