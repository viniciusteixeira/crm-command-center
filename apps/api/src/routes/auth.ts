import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { verifyCredentials } from '../modules/auth/service';
import { prisma } from '../db/prisma';

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function authRoutes(app: FastifyInstance) {
  app.post('/auth/login', async (req, reply) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'payload invalido' });
    const user = await verifyCredentials(parsed.data.email, parsed.data.password);
    if (!user) return reply.code(401).send({ error: 'credenciais invalidas' });
    const token = app.jwt.sign({ sub: user.id, email: user.email, name: user.name, role: user.role });
    return { token, user: { id: user.id, email: user.email, name: user.name, role: user.role } };
  });

  app.get('/auth/me', { preHandler: [app.authenticate] }, async (req) => {
    const sub = (req.user as { sub: string }).sub;
    const user = await prisma.user.findUnique({ where: { id: sub } });
    if (!user) return { user: null };
    return { user: { id: user.id, email: user.email, name: user.name, role: user.role } };
  });
}
