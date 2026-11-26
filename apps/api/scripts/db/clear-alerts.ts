/** Limpa fila de notificacoes (BullMQ), dedup Redis e todos os alertas no Postgres. */
import { Queue } from 'bullmq';
import { prisma } from '../../src/db/prisma';
import { bullConnection, redis } from '../../src/lib/redis';
import { QUEUE_NAMES } from '../../src/lib/queues';

async function main() {
  const q = new Queue(QUEUE_NAMES.notification, { connection: bullConnection() });
  const [waiting, active, delayed] = await Promise.all([
    q.getWaitingCount(),
    q.getActiveCount(),
    q.getDelayedCount(),
  ]);
  await q.obliterate({ force: true });
  await q.close();

  const dedupKeys = await redis.keys('alert:dedup:*');
  if (dedupKeys.length) await redis.del(...dedupKeys);

  const crm = await prisma.crmAction.deleteMany({ where: { alertId: { not: null } } });
  const dedupDb = await prisma.alertDedup.deleteMany();
  const alerts = await prisma.alert.deleteMany();

  console.log(
    JSON.stringify(
      {
        queue: { waiting, active, delayed, status: 'obliterated' },
        redisDedupKeys: dedupKeys.length,
        deleted: { alerts: alerts.count, alertDedup: dedupDb.count, crmActions: crm.count },
      },
      null,
      2,
    ),
  );

  await prisma.$disconnect();
  await redis.quit();
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
