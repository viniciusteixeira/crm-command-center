import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import dayjs from 'dayjs';
import { brandParams, DB_COST_TIERS } from '@crm/shared';
import { prisma } from '../db/prisma';
import { runGoldQuery } from '../modules/queries/service';
import { assertReadOnlySql } from '../lib/sqlGuard';

const upsertSchema = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  dataSourceId: z.string().min(1),
  sqlText: z.string().min(1),
  defaultParams: z.record(z.any()).optional(),
  cacheTtlSec: z.number().int().min(0).optional(),
  dbCostTier: z.enum(DB_COST_TIERS).optional().nullable(),
  enabled: z.boolean().optional(),
});

export async function queryRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.authenticate);
  app.addHook('preHandler', app.requireAdmin);

  app.get('/queries', async () => {
    return prisma.goldQuery.findMany({
      orderBy: { createdAt: 'asc' },
      include: { dataSource: { select: { key: true, type: true, name: true } } },
    });
  });

  app.get('/queries/:id', async (req) => {
    const { id } = req.params as { id: string };
    return prisma.goldQuery.findUnique({ where: { id }, include: { dataSource: true } });
  });

  app.post('/queries', async (req, reply) => {
    const parsed = upsertSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    try {
      assertReadOnlySql(parsed.data.sqlText);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
    const q = await prisma.goldQuery.create({ data: parsed.data });
    return { id: q.id };
  });

  app.put('/queries/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = upsertSchema.partial().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    if (parsed.data.sqlText) {
      try {
        assertReadOnlySql(parsed.data.sqlText);
      } catch (err) {
        return reply.code(400).send({ error: (err as Error).message });
      }
    }
    await prisma.goldQuery.update({ where: { id }, data: parsed.data });
    return { ok: true };
  });

  app.delete('/queries/:id', async (req) => {
    const { id } = req.params as { id: string };
    await prisma.goldQuery.delete({ where: { id } });
    return { ok: true };
  });

  // Preview: roda a query com brand/periodo, sem cache, limitado
  const previewSchema = z.object({
    brand: z.string().optional(),
    start: z.string().optional(),
    end: z.string().optional(),
    params: z.record(z.union([z.string(), z.number()])).optional(),
    maxRows: z.number().int().min(1).max(2000).optional(),
  });

  app.post('/queries/:id/preview', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = previewSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const query = await prisma.goldQuery.findUnique({ where: { id } });
    if (!query) return reply.code(404).send({ error: 'query nao encontrada' });

    const brand = parsed.data.brand ?? 'brand_a';
    const params: Record<string, string | number> = {
      ...brandParams(brand),
      start: parsed.data.start ?? dayjs().subtract(7, 'day').format('YYYY-MM-DD'),
      end: parsed.data.end ?? dayjs().add(1, 'day').format('YYYY-MM-DD'),
      ...(parsed.data.params ?? {}),
    };
    try {
      const result = await runGoldQuery(query, { params, useCache: false, maxRows: parsed.data.maxRows ?? 200 });
      return result;
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });
}
