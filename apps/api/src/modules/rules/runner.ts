import dayjs from 'dayjs';
import { brandParams } from '@crm/shared';
import { prisma } from '../../db/prisma';
import { runGoldQuery } from '../queries/service';
import { evaluateRule } from './engine';
import { persistEvaluatedAlerts } from '../alerts/service';
import { ruleRunParams } from './params';

/** Parametros padrao injetados nas queries (marca + janela de datas). Usado fora de regras. */
export function standardParams(brand: string | undefined, lookbackDays = 7): Record<string, string> {
  return {
    ...brandParams(brand ?? 'brand_a'),
    start: dayjs().subtract(lookbackDays, 'day').format('YYYY-MM-DD'),
    end: dayjs().add(1, 'day').format('YYYY-MM-DD'),
  };
}

/**
 * Avalia uma regra agora (consulta + engine + persiste alertas).
 * `skipCache` ignora cache da query; dedup por versao do caso sempre ativo
 * (exceto com `skipDedup: true` para debug).
 */
export async function evaluateRuleNow(
  ruleId: string,
  brand?: string,
  opts?: {
    skipCache?: boolean;
    skipDedup?: boolean;
    /** @deprecated use skipCache */ force?: boolean;
    /** Inicio fixo da janela (ex.: hoje 09:00) — sobrescreve lookback padrao */
    startAt?: Date;
    runAt?: Date;
  },
): Promise<{ created: number; deduped: number; notified: number; rows: number }> {
  const rule = await prisma.alertRule.findUnique({ where: { id: ruleId }, include: { goldQuery: true } });
  if (!rule) throw new Error('regra nao encontrada');

  const skipCache = opts?.skipCache ?? opts?.force ?? false;
  const b = brand ?? rule.brandScope ?? 'brand_a';
  const runAt = opts?.runAt ?? new Date();
  const params = ruleRunParams(rule, b, runAt, opts?.startAt ? { startAt: opts.startAt } : undefined);
  const result = await runGoldQuery(rule.goldQuery, { params, useCache: !skipCache });
  const evaluated = evaluateRule(rule, result, b);
  const { created, deduped, notified } = await persistEvaluatedAlerts(rule, evaluated, b, {
    skipDedup: opts?.skipDedup,
  });

  await prisma.alertRule.update({ where: { id: rule.id }, data: { lastRunAt: new Date() } });
  return { created, deduped, notified, rows: result.rowCount };
}
