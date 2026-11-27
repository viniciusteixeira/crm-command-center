import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ALERT_STATUSES, SEVERITIES, type AlertPayload } from '@crm/shared';
import { prisma } from '../db/prisma';
import { sendToChannel } from '../modules/notifications/notifiers';

export async function alertRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.authenticate);

  const listSchema = z.object({
    status: z.enum(ALERT_STATUSES).optional(),
    severity: z.enum(SEVERITIES).optional(),
    alertType: z.string().optional(),
    brand: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(500).optional(),
  });

  // Resumo para o Dashboard (foco em alertas)
  app.get('/alerts/summary', async () => {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    // Dashboard considera apenas alertas do dia atual
    const today = { createdAt: { gte: startOfDay } };
    const [openBySeverity, byStatus, todayTotal, todayCritical, recent, rules, jobs, todayRows] = await Promise.all([
      prisma.alert.groupBy({ by: ['severity'], where: { ...today, status: 'open' }, _count: { _all: true } }),
      prisma.alert.groupBy({ by: ['status'], where: today, _count: { _all: true } }),
      prisma.alert.count({ where: today }),
      prisma.alert.count({ where: { ...today, severity: 'critical' } }),
      prisma.alert.findMany({
        where: { ...today, status: 'open' },
        orderBy: { createdAt: 'desc' },
        take: 8,
        include: { rule: { select: { name: true } } },
      }),
      prisma.alertRule.findMany({ select: { enabled: true, severityDefault: true } }),
      prisma.systemJob.findMany({ orderBy: { updatedAt: 'desc' }, take: 30 }),
      prisma.alert.findMany({ where: today, select: { createdAt: true, severity: true } }),
    ]);

    const currentHour = new Date().getHours();
    const hourly = Array.from({ length: currentHour + 1 }, (_, hour) => ({ hour, critical: 0, high: 0, other: 0 }));
    for (const row of todayRows) {
      const bucket = hourly[row.createdAt.getHours()];
      if (!bucket) continue;
      if (row.severity === 'critical') bucket.critical++;
      else if (row.severity === 'high') bucket.high++;
      else bucket.other++;
    }

    const sevCount = (s: string) => openBySeverity.find((r) => r.severity === s)?._count._all ?? 0;
    const statusCount = (s: string) => byStatus.find((r) => r.status === s)?._count._all ?? 0;

    return {
      open: {
        total: openBySeverity.reduce((a, r) => a + r._count._all, 0),
        critical: sevCount('critical'),
        high: sevCount('high'),
        warning: sevCount('warning'),
        info: sevCount('info'),
      },
      status: { open: statusCount('open'), ack: statusCount('ack'), resolved: statusCount('resolved') },
      today: { total: todayTotal, critical: todayCritical },
      rules: { total: rules.length, enabled: rules.filter((r) => r.enabled).length },
      jobs: {
        total: jobs.length,
        ok: jobs.filter((j) => j.lastStatus === 'ok').length,
        error: jobs.filter((j) => j.lastStatus === 'error').length,
        running: jobs.filter((j) => j.lastStatus === 'running').length,
        list: jobs.map((j) => ({
          jobKey: j.jobKey,
          lastStatus: j.lastStatus,
          lastRunAt: j.lastRunAt,
          durationMs: j.durationMs,
          lastError: j.lastError,
        })),
      },
      hourly,
      recent,
    };
  });

  app.get('/alerts', async (req) => {
    const q = listSchema.parse(req.query ?? {});
    return prisma.alert.findMany({
      where: {
        status: q.status,
        severity: q.severity,
        alertType: q.alertType,
        brand: q.brand,
      },
      orderBy: { createdAt: 'desc' },
      take: q.limit ?? 100,
      include: { rule: { select: { key: true, name: true } } },
    });
  });

  app.get('/alerts/:id', async (req) => {
    const { id } = req.params as { id: string };
    return prisma.alert.findUnique({
      where: { id },
      include: { events: { orderBy: { createdAt: 'asc' } }, rule: true, actions: true },
    });
  });

  const statusSchema = z.object({ status: z.enum(ALERT_STATUSES) });
  app.patch('/alerts/:id/status', { preHandler: [app.requireAdmin] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = statusSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'status invalido' });
    const data: { status: string; resolvedAt?: Date } = { status: parsed.data.status };
    if (parsed.data.status === 'resolved') data.resolvedAt = new Date();
    const alert = await prisma.alert.update({ where: { id }, data });
    await prisma.alertEvent.create({ data: { alertId: id, type: parsed.data.status } });
    return alert;
  });

  // Disparo manual: cria um alerta e envia para os canais escolhidos
  const manualSchema = z.object({
    title: z.string().min(1),
    message: z.string().min(1),
    severity: z.enum(SEVERITIES).default('info'),
    channelIds: z.array(z.string()).min(1, 'selecione ao menos um canal'),
  });

  app.post('/alerts/manual', { preHandler: [app.requireAdmin] }, async (req, reply) => {
    const parsed = manualSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const { title, message, severity, channelIds } = parsed.data;

    const payload: AlertPayload = { alertType: 'manual', severity, recommendedAction: message };
    const channels = await prisma.channel.findMany({ where: { id: { in: channelIds } } });
    if (channels.length === 0) return reply.code(400).send({ error: 'nenhum canal valido' });

    const alert = await prisma.alert.create({
      data: {
        alertType: 'manual',
        severity,
        status: 'open',
        title,
        payload: payload as object,
        summaryAi: message,
        dedupKey: `manual:${Date.now()}`,
        events: { create: { type: 'created', detail: { manual: true } } },
      },
    });

    const results: { channelId: string; type: string; ok: boolean; detail?: string }[] = [];
    for (const ch of channels) {
      const r = await sendToChannel(ch, { alert: { ...alert, payload }, summary: message });
      await prisma.alertEvent.create({
        data: {
          alertId: alert.id,
          type: r.ok ? 'notified' : 'error',
          channel: ch.type,
          detail: { channelId: ch.id, detail: r.detail ?? null },
        },
      });
      results.push({ channelId: ch.id, type: ch.type, ok: r.ok, detail: r.detail });
    }
    return { alertId: alert.id, results };
  });

  // Reenvio manual de um alerta existente para canais escolhidos
  const sendSchema = z.object({ channelIds: z.array(z.string()).min(1, 'selecione ao menos um canal') });
  app.post('/alerts/:id/send', { preHandler: [app.requireAdmin] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = sendSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const alert = await prisma.alert.findUnique({ where: { id } });
    if (!alert) return reply.code(404).send({ error: 'alerta nao encontrado' });

    const payload = alert.payload as AlertPayload;
    const summary = alert.summaryAi || payload.recommendedAction || alert.title;
    const channels = await prisma.channel.findMany({ where: { id: { in: parsed.data.channelIds } } });
    if (channels.length === 0) return reply.code(400).send({ error: 'nenhum canal valido' });

    const results: { channelId: string; type: string; ok: boolean; detail?: string }[] = [];
    for (const ch of channels) {
      const r = await sendToChannel(ch, { alert: { ...alert, payload }, summary });
      await prisma.alertEvent.create({
        data: {
          alertId: alert.id,
          type: r.ok ? 'notified' : 'error',
          channel: ch.type,
          detail: { channelId: ch.id, detail: r.detail ?? null, manual: true },
        },
      });
      results.push({ channelId: ch.id, type: ch.type, ok: r.ok, detail: r.detail });
    }
    return { results };
  });

  const actionSchema = z.object({ actionType: z.string().min(1), notes: z.string().optional() });
  app.post('/alerts/:id/actions', { preHandler: [app.requireAdmin] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = actionSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'payload invalido' });
    const userId = (req.user as { sub: string }).sub;
    const action = await prisma.crmAction.create({
      data: { alertId: id, userId, actionType: parsed.data.actionType, notes: parsed.data.notes },
    });
    return action;
  });
}
