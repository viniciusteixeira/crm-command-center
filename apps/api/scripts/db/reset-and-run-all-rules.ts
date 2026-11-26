/**
 * Limpa alertas e executa todas as regras com janela a partir do inicio da hora atual.
 * Uso: npm run db:rerun-rules -w @crm/api -- [--enabled-only] [--skip-notify]
 */
import dayjs from 'dayjs';
import { Queue } from 'bullmq';
import { prisma } from '../../src/db/prisma';
import { bullConnection, redis } from '../../src/lib/redis';
import { QUEUE_NAMES } from '../../src/lib/queues';
import { evaluateRuleNow } from '../../src/modules/rules/runner';

const enabledOnly = process.argv.includes('--enabled-only');
const skipNotify = process.argv.includes('--skip-notify');

function windowStart(): Date {
  return dayjs().startOf('hour').toDate();
}

async function clearAlerts() {
  const q = new Queue(QUEUE_NAMES.notification, { connection: bullConnection() });
  await q.obliterate({ force: true });
  await q.close();

  const dedupKeys = await redis.keys('alert:dedup:*');
  if (dedupKeys.length) await redis.del(...dedupKeys);

  const crm = await prisma.crmAction.deleteMany({ where: { alertId: { not: null } } });
  const dedupDb = await prisma.alertDedup.deleteMany();
  const alerts = await prisma.alert.deleteMany();

  return { alerts: alerts.count, alertDedup: dedupDb.count, crmActions: crm.count, redisDedupKeys: dedupKeys.length };
}

async function main() {
  const startAt = windowStart();
  console.log(`Inicio da janela: ${dayjs(startAt).format('YYYY-MM-DD HH:mm:ss')}`);

  const cleared = await clearAlerts();
  console.log('Alertas limpos:', cleared);

  const rules = await prisma.alertRule.findMany({
    where: enabledOnly ? { enabled: true } : undefined,
    orderBy: { key: 'asc' },
    include: { goldQuery: { select: { key: true } } },
  });

  console.log(`Executando ${rules.length} regra(s)${enabledOnly ? ' (somente habilitadas)' : ''}...`);

  const results: {
    key: string;
    ok: boolean;
    created?: number;
    deduped?: number;
    notified?: number;
    rows?: number;
    error?: string;
  }[] = [];

  for (const rule of rules) {
    try {
      const res = await evaluateRuleNow(rule.id, rule.brandScope ?? 'brand_a', {
        skipCache: true,
        skipDedup: true,
        startAt,
      });
      results.push({ key: rule.key, ok: true, ...res });
      console.log(`  OK  ${rule.key}: ${res.created} alerta(s), ${res.rows} linha(s)`);
    } catch (err) {
      const msg = (err as Error).message;
      results.push({ key: rule.key, ok: false, error: msg });
      console.error(`  ERR ${rule.key}: ${msg}`);
    }
  }

  if (skipNotify) {
    const q = new Queue(QUEUE_NAMES.notification, { connection: bullConnection() });
    await q.obliterate({ force: true });
    await q.close();
    console.log('Fila de notificacoes esvaziada (--skip-notify).');
  }

  const ok = results.filter((r) => r.ok);
  const fail = results.filter((r) => !r.ok);
  const totalCreated = ok.reduce((s, r) => s + (r.created ?? 0), 0);

  console.log(
    JSON.stringify(
      {
        startAt: dayjs(startAt).format('YYYY-MM-DD HH:mm:ss'),
        rules: rules.length,
        succeeded: ok.length,
        failed: fail.length,
        totalAlertsCreated: totalCreated,
        failures: fail.map((f) => ({ key: f.key, error: f.error })),
      },
      null,
      2,
    ),
  );

  await prisma.$disconnect();
  await redis.quit();
  process.exit(fail.length > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
