import { Worker } from 'bullmq';
import { QUEUE_NAMES, type RuleJobData } from '../lib/queues';
import { bullConnection, acquireLock, releaseLock } from '../lib/redis';
import { prisma } from '../db/prisma';
import { evaluateRuleNow } from '../modules/rules/runner';
import { logger } from '../config/logger';

export async function processRuleJob(data: RuleJobData): Promise<void> {
  const rule = await prisma.alertRule.findUnique({ where: { id: data.ruleId } });
  if (!rule || !rule.enabled) return;

  const jobKey = `rule:${rule.key}`;
  const got = await acquireLock(jobKey, 120);
  if (!got) {
    logger.debug({ rule: rule.key }, 'lock ocupado, pulando');
    return;
  }

  const started = Date.now();
  await prisma.systemJob.upsert({
    where: { jobKey },
    create: { jobKey, lastStatus: 'running', lastRunAt: new Date() },
    update: { lastStatus: 'running', lastRunAt: new Date() },
  });

  try {
    const { created, deduped, rows } = await evaluateRuleNow(rule.id, data.brand ?? rule.brandScope ?? undefined);
    await prisma.systemJob.update({
      where: { jobKey },
      data: { lastStatus: 'ok', lastError: null, durationMs: Date.now() - started },
    });
    logger.info({ rule: rule.key, rows, created, deduped }, 'regra avaliada');
  } catch (err) {
    await prisma.systemJob.update({
      where: { jobKey },
      data: { lastStatus: 'error', lastError: (err as Error).message, durationMs: Date.now() - started },
    });
    logger.error({ rule: rule.key, err: (err as Error).message }, 'erro avaliando regra');
    throw err;
  } finally {
    await releaseLock(jobKey);
  }
}

export function createKpiWorker(): Worker {
  return new Worker<RuleJobData>(
    QUEUE_NAMES.kpiCheck,
    async (job) => processRuleJob(job.data),
    { connection: bullConnection(), concurrency: 4 },
  );
}
