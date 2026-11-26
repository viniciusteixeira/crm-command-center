import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DATASOURCE_TYPES } from '@crm/shared';
import { prisma } from '../db/prisma';
import { encryptJson, decryptJson, maskConfig } from '../lib/crypto';
import { runnerFromDataSource } from '../datasources/registry';

const upsertSchema = z.object({
  key: z.string().min(1),
  type: z.enum(DATASOURCE_TYPES),
  name: z.string().min(1),
  config: z.record(z.any()),
  enabled: z.boolean().optional(),
});

export async function dataSourceRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.authenticate);
  app.addHook('preHandler', app.requireAdmin);

  app.get('/datasources', async () => {
    const list = await prisma.dataSource.findMany({ orderBy: { createdAt: 'asc' } });
    return list.map((ds) => ({
      id: ds.id,
      key: ds.key,
      type: ds.type,
      name: ds.name,
      enabled: ds.enabled,
      config: maskConfig(decryptJson(ds.configEnc)),
    }));
  });

  app.post('/datasources', async (req, reply) => {
    const parsed = upsertSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const { config, ...rest } = parsed.data;
    const ds = await prisma.dataSource.create({
      data: { ...rest, configEnc: encryptJson(config) },
    });
    return { id: ds.id };
  });

  app.put('/datasources/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = upsertSchema.partial().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const { config, ...rest } = parsed.data;
    await prisma.dataSource.update({
      where: { id },
      data: { ...rest, ...(config ? { configEnc: encryptJson(config) } : {}) },
    });
    return { ok: true };
  });

  app.delete('/datasources/:id', async (req) => {
    const { id } = req.params as { id: string };
    await prisma.dataSource.delete({ where: { id } });
    return { ok: true };
  });

  app.post('/datasources/:id/test', async (req) => {
    const { id } = req.params as { id: string };
    const ds = await prisma.dataSource.findUnique({ where: { id } });
    if (!ds) return { ok: false, detail: 'nao encontrada' };
    const runner = runnerFromDataSource(ds);
    return runner.testConnection();
  });
}
