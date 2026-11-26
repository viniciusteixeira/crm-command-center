import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { CHANNEL_TYPES } from '@crm/shared';
import { prisma } from '../db/prisma';
import { encryptJson, decryptJson, maskConfig } from '../lib/crypto';
import { sendToChannel } from '../modules/notifications/notifiers';

const upsertSchema = z.object({
  type: z.enum(CHANNEL_TYPES),
  name: z.string().min(1),
  config: z.record(z.any()),
  enabled: z.boolean().optional(),
});

export async function channelRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.authenticate);
  app.addHook('preHandler', app.requireAdmin);

  app.get('/channels', async () => {
    const list = await prisma.channel.findMany({ orderBy: { createdAt: 'asc' } });
    return list.map((c) => ({
      id: c.id,
      type: c.type,
      name: c.name,
      enabled: c.enabled,
      config: maskConfig(decryptJson(c.configEnc)),
    }));
  });

  app.post('/channels', async (req, reply) => {
    const parsed = upsertSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const { config, ...rest } = parsed.data;
    const c = await prisma.channel.create({ data: { ...rest, configEnc: encryptJson(config) } });
    return { id: c.id };
  });

  app.put('/channels/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = upsertSchema.partial().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const { config, ...rest } = parsed.data;
    await prisma.channel.update({
      where: { id },
      data: { ...rest, ...(config ? { configEnc: encryptJson(config) } : {}) },
    });
    return { ok: true };
  });

  app.delete('/channels/:id', async (req) => {
    const { id } = req.params as { id: string };
    await prisma.channel.delete({ where: { id } });
    return { ok: true };
  });

  // Testar canal: dispara uma notificacao de exemplo
  app.post('/channels/:id/test', async (req) => {
    const { id } = req.params as { id: string };
    const channel = await prisma.channel.findUnique({ where: { id } });
    if (!channel) return { ok: false, detail: 'canal nao encontrado' };
    return sendToChannel(channel, {
      alert: {
        id: 'test',
        alertType: 'teste_canal',
        severity: 'info',
        title: 'Teste de canal — CRM Command Center',
        brand: null,
        payload: {
          alertType: 'teste_canal',
          severity: 'info',
          recommendedAction: 'Nenhuma — apenas validacao de canal.',
        },
      },
      summary: 'Esta e uma mensagem de teste do CRM Command Center. Se voce recebeu, o canal esta funcionando.',
    });
  });
}
