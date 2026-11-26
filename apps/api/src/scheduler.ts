import { prisma } from './db/prisma';
import { scheduleRule, unscheduleRule, kpiCheckQueue } from './lib/queues';
import { logger } from './config/logger';

/**
 * Sincroniza os repeatable jobs do BullMQ com as regras habilitadas no banco.
 * Cada regra usa sua propria cadencia (cron) — evita sobrecarga das fontes.
 */
export async function syncSchedules(): Promise<void> {
  // limpa todos os repeatables existentes
  const existing = await kpiCheckQueue.getRepeatableJobs();
  for (const r of existing) {
    await kpiCheckQueue.removeRepeatableByKey(r.key);
  }

  const rules = await prisma.alertRule.findMany({ where: { enabled: true } });
  for (const rule of rules) {
    await scheduleRule(rule.id, rule.schedule, rule.brandScope ?? undefined);
    logger.info({ rule: rule.key, cron: rule.schedule }, 'cadencia registrada');
  }
  logger.info({ count: rules.length }, 'schedules sincronizados');
}

export { scheduleRule, unscheduleRule };
