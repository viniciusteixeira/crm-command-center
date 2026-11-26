import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { EVALUATOR_TYPES, SEVERITIES } from '@crm/shared';
import { prisma } from '../db/prisma';
import { scheduleRule, unscheduleRule } from '../scheduler';
import { evaluateRuleNow } from '../modules/rules/runner';

const upsertSchema = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  alertType: z.string().min(1),
  goldQueryId: z.string().min(1),
  evaluatorType: z.enum(EVALUATOR_TYPES),
  config: z.record(z.any()).optional(),
  schedule: z.string().min(1).optional(),
  channelIds: z.array(z.string()).optional(),
  brandScope: z.string().nullable().optional(),
  severityDefault: z.enum(SEVERITIES).optional(),
  enabled: z.boolean().optional(),
});

async function applySchedule(ruleId: string) {
  const rule = await prisma.alertRule.findUnique({ where: { id: ruleId } });
  if (!rule) return;
  if (rule.enabled) await scheduleRule(rule.id, rule.schedule, rule.brandScope ?? undefined);
  else await unscheduleRule(rule.id);
}

export async function ruleRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.authenticate);
  app.addHook('preHandler', app.requireAdmin);

  app.get('/rules', async () => {
    return prisma.alertRule.findMany({
      orderBy: { createdAt: 'asc' },
      include: { goldQuery: { select: { key: true, name: true } } },
    });
  });

  app.get('/rules/:id', async (req) => {
    const { id } = req.params as { id: string };
    return prisma.alertRule.findUnique({ where: { id }, include: { goldQuery: true } });
  });

  app.post('/rules', async (req, reply) => {
    const parsed = upsertSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const rule = await prisma.alertRule.create({ data: parsed.data });
    await applySchedule(rule.id);
    return { id: rule.id };
  });

  app.put('/rules/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = upsertSchema.partial().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    await prisma.alertRule.update({ where: { id }, data: parsed.data });
    await applySchedule(id);
    return { ok: true };
  });

  app.delete('/rules/:id', async (req) => {
    const { id } = req.params as { id: string };
    await unscheduleRule(id);
    await prisma.alertRule.delete({ where: { id } });
    return { ok: true };
  });

  // rodar agora (sincrono): roda mesmo com a regra desabilitada; ignora cache da query
  app.post('/rules/:id/run', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { brand?: string };
    const rule = await prisma.alertRule.findUnique({ where: { id } });
    if (!rule) return reply.code(404).send({ error: 'regra nao encontrada' });

    const jobKey = `rule:${rule.key}`;
    const started = Date.now();
    await prisma.systemJob.upsert({
      where: { jobKey },
      create: { jobKey, lastStatus: 'running', lastRunAt: new Date() },
      update: { lastStatus: 'running', lastRunAt: new Date() },
    });
    try {
      const res = await evaluateRuleNow(id, body.brand, { skipCache: true });
      await prisma.systemJob.update({
        where: { jobKey },
        data: { lastStatus: 'ok', lastError: null, durationMs: Date.now() - started },
      });
      return { ok: true, ...res };
    } catch (err) {
      await prisma.systemJob.update({
        where: { jobKey },
        data: { lastStatus: 'error', lastError: (err as Error).message, durationMs: Date.now() - started },
      });
      return reply.code(400).send({ error: (err as Error).message });
    }
  });
}
