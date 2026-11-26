import './config/env';
import { createKpiWorker } from './workers/kpi.worker';
import { createNotificationWorker } from './workers/notification.worker';
import { syncSchedules } from './scheduler';
import { logger } from './config/logger';

async function main() {
  const kpiWorker = createKpiWorker();
  const notificationWorker = createNotificationWorker();

  kpiWorker.on('failed', (job, err) => logger.error({ job: job?.id, err: err.message }, 'kpi job falhou'));
  notificationWorker.on('failed', (job, err) =>
    logger.error({ job: job?.id, err: err.message }, 'notification job falhou'),
  );

  await syncSchedules();
  logger.info('workers iniciados (kpi-check + notification)');

  const shutdown = async () => {
    logger.info('encerrando workers...');
    await Promise.allSettled([kpiWorker.close(), notificationWorker.close()]);
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  logger.error({ err: err.message }, 'falha ao iniciar workers');
  process.exit(1);
});
