import type { FastifyInstance } from 'fastify';
import { prisma } from '../db/prisma';
import { evaluateRuleNow } from '../modules/rules/runner';

export async function jobRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.authenticate);
  app.addHook('preHandler', app.requireAdmin);

  // saude/cadencia dos jobs
  app.get('/jobs', async () => {
    return prisma.systemJob.findMany({ orderBy: { updatedAt: 'desc' } });
  });

  // rodar uma regra por key (atalho usado na verificacao)
  app.post('/jobs/:key/run', async (req, reply) => {
    const { key } = req.params as { key: string };
    const rule = await prisma.alertRule.findUnique({ where: { key } });
    if (!rule) return reply.code(404).send({ error: 'regra nao encontrada' });
    const body = (req.body ?? {}) as { brand?: string };
    const res = await evaluateRuleNow(rule.id, body.brand, { skipCache: true });
    return { ok: true, ruleId: rule.id, ...res };
  });
}
