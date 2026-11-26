import { Worker } from 'bullmq';
import { QUEUE_NAMES, type NotificationJobData } from '../lib/queues';
import { bullConnection } from '../lib/redis';
import { notifyAlert, notifyAlertBatch } from '../modules/notifications/dispatch';

export async function processNotificationJob(data: NotificationJobData): Promise<void> {
  if (data.alertIds?.length) {
    await notifyAlertBatch(data.alertIds, { ruleId: data.ruleId, severity: data.severity });
    return;
  }
  if (data.alertId) await notifyAlert(data.alertId);
}

export function createNotificationWorker(): Worker {
  return new Worker<NotificationJobData>(
    QUEUE_NAMES.notification,
    async (job) => processNotificationJob(job.data),
    { connection: bullConnection(), concurrency: 8 },
  );
}
