/**
 * Zera alertas, dedup e fila de notificacoes.
 * Marca todas as regras como executadas no inicio da hora atual — proximas
 * execucoes incrementais so consideram eventos a partir desse instante.
 *
 * Uso: npm run db:reset-window -w @crm/api
 */
import dayjs from 'dayjs';
import { Queue } from 'bullmq';
import { prisma } from '../../src/db/prisma';
import { bullConnection, redis } from '../../src/lib/redis';
import { QUEUE_NAMES } from '../../src/lib/queues';

async function main() {
  const hourStart = dayjs().startOf('hour').toDate();
  const hourLabel = dayjs(hourStart).format('YYYY-MM-DD HH:mm:ss');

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
  const rules = await prisma.alertRule.updateMany({ data: { lastRunAt: hourStart } });

  console.log(
    JSON.stringify(
      {
        windowStart: hourLabel,
        deleted: { alerts: alerts.count, alertDedup: dedupDb.count, crmActions: crm.count },
        queue: { waiting, active, delayed, status: 'obliterated' },
        redisDedupKeys: dedupKeys.length,
        rulesLastRunAt: rules.count,
        note: 'Proximas execucoes incrementais usam esta hora como inicio. Nenhuma regra foi rodada agora.',
      },
      null,
      2,
    ),
  );

  await prisma.$disconnect();
  await redis.quit();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
