import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ROLES } from '@crm/shared';
import { prisma } from '../db/prisma';
import { hashPassword } from '../modules/auth/service';

export async function userRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.authenticate);
  app.addHook('preHandler', app.requireAdmin);

  app.get('/users', async () => {
    return prisma.user.findMany({
      orderBy: { createdAt: 'asc' },
      select: { id: true, email: true, name: true, role: true, createdAt: true },
    });
  });

  const createSchema = z.object({
    email: z.string().email(),
    name: z.string().min(1),
    password: z.string().min(6, 'senha precisa de >=6 caracteres'),
    role: z.enum(ROLES).default('viewer'),
  });

  app.post('/users', async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const email = parsed.data.email.toLowerCase();
    const exists = await prisma.user.findUnique({ where: { email } });
    if (exists) return reply.code(409).send({ error: 'e-mail ja cadastrado' });
    const user = await prisma.user.create({
      data: {
        email,
        name: parsed.data.name,
        role: parsed.data.role,
        passwordHash: await hashPassword(parsed.data.password),
      },
    });
    return { id: user.id };
  });

  const updateSchema = z.object({
    name: z.string().min(1).optional(),
    role: z.enum(ROLES).optional(),
    password: z.string().min(6).optional(),
  });

  app.put('/users/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const meId = (req.user as { sub: string }).sub;

    // nao permitir rebaixar a si mesmo (evita ficar sem admin por engano)
    if (id === meId && parsed.data.role && parsed.data.role !== 'admin') {
      return reply.code(400).send({ error: 'voce nao pode mudar o proprio papel' });
    }

    const data: { name?: string; role?: string; passwordHash?: string } = {};
    if (parsed.data.name) data.name = parsed.data.name;
    if (parsed.data.role) data.role = parsed.data.role;
    if (parsed.data.password) data.passwordHash = await hashPassword(parsed.data.password);
    await prisma.user.update({ where: { id }, data });
    return { ok: true };
  });

  app.delete('/users/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const meId = (req.user as { sub: string }).sub;
    if (id === meId) return reply.code(400).send({ error: 'voce nao pode excluir a si mesmo' });
    // nao permitir excluir o ultimo admin
    const target = await prisma.user.findUnique({ where: { id } });
    if (target?.role === 'admin') {
      const admins = await prisma.user.count({ where: { role: 'admin' } });
      if (admins <= 1) return reply.code(400).send({ error: 'nao e possivel excluir o ultimo admin' });
    }
    await prisma.user.delete({ where: { id } });
    return { ok: true };
  });
}
