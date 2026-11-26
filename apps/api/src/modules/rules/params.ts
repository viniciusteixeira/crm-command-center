import dayjs from 'dayjs';
import { brandParams, ruleConfigSchema } from '@crm/shared';
import type { AlertRule } from '@prisma/client';

const TS = 'YYYY-MM-DD HH:mm:ss';

/**
 * Inicio incremental para queries de evento:
 * - ja rodou hoje → continua do lastRunAt
 * - nao rodou hoje (ou nunca) → usa o instante desta execucao
 */
export function incrementalStartAt(lastRunAt: Date | null, runAt: Date): dayjs.Dayjs {
  const run = dayjs(runAt);
  const startOfDay = run.startOf('day');
  if (lastRunAt && !dayjs(lastRunAt).isBefore(startOfDay)) {
    return dayjs(lastRunAt);
  }
  return run;
}

/** Parametros injetados ao rodar uma regra (marca + janela temporal). */
export function ruleRunParams(
  rule: AlertRule,
  brand: string,
  runAt: Date,
  opts?: { startAt?: Date },
): Record<string, string> {
  const config = ruleConfigSchema.parse(rule.config ?? {});
  const bp = brandParams(brand);
  const end = dayjs(runAt).add(1, 'minute');

  if (opts?.startAt) {
    return { ...bp, start: dayjs(opts.startAt).format(TS), end: end.format(TS) };
  }

  if (config.incrementalStart) {
    const start = incrementalStartAt(rule.lastRunAt, runAt);
    return { ...bp, start: start.format(TS), end: end.format(TS) };
  }

  return {
    ...bp,
    start: dayjs(runAt).subtract(7, 'day').format('YYYY-MM-DD'),
    end: dayjs(runAt).add(1, 'day').format('YYYY-MM-DD'),
  };
}
