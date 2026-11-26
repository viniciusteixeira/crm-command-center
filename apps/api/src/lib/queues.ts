import { Queue } from 'bullmq';
import { bullConnection } from './redis';

export const QUEUE_NAMES = {
  kpiCheck: 'kpi-check',
  userRiskCheck: 'user-risk-check',
  notification: 'notification',
} as const;

const connection = bullConnection();

export const kpiCheckQueue = new Queue(QUEUE_NAMES.kpiCheck, { connection });
export const userRiskQueue = new Queue(QUEUE_NAMES.userRiskCheck, { connection });
export const notificationQueue = new Queue(QUEUE_NAMES.notification, { connection });

export interface RuleJobData {
  ruleId: string;
  brand?: string;
}

export interface NotificationJobData {
  /** notificacao individual */
  alertId?: string;
  /** notificacao consolidada (mesma execucao da regra) */
  alertIds?: string[];
  ruleId?: string;
  /** quando agrupado por severidade */
  severity?: string;
}

/** (Re)registra o job repetivel de uma regra com sua cadencia (cron). */
export async function scheduleRule(ruleId: string, cron: string, brand?: string): Promise<void> {
  const jobId = `rule:${ruleId}`;
  // remove agendamentos antigos dessa regra antes de recriar
  await unscheduleRule(ruleId);
  await kpiCheckQueue.add(
    'evaluate',
    { ruleId, brand } satisfies RuleJobData,
    {
      repeat: { pattern: cron },
      jobId,
      removeOnComplete: 100,
      removeOnFail: 100,
    },
  );
}

export async function unscheduleRule(ruleId: string): Promise<void> {
  const repeatables = await kpiCheckQueue.getRepeatableJobs();
  for (const r of repeatables) {
    if (r.id === `rule:${ruleId}` || r.name === 'evaluate') {
      if (r.id === `rule:${ruleId}`) await kpiCheckQueue.removeRepeatableByKey(r.key);
    }
  }
}

/** Enfileira execucao imediata (botao "rodar agora"). */
export async function runRuleNow(ruleId: string, brand?: string): Promise<void> {
  await kpiCheckQueue.add('evaluate', { ruleId, brand } satisfies RuleJobData, {
    removeOnComplete: 100,
    removeOnFail: 100,
  });
}
