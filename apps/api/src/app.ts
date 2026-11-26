import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import jwt from '@fastify/jwt';
import { env } from './config/env';
import { logger } from './config/logger';
import { authRoutes } from './routes/auth';
import { dataSourceRoutes } from './routes/datasources';
import { queryRoutes } from './routes/queries';
import { ruleRoutes } from './routes/rules';
import { channelRoutes } from './routes/channels';
import { alertRoutes } from './routes/alerts';
import { metricRoutes } from './routes/metrics';
import { jobRoutes } from './routes/jobs';
import { metaRoutes } from './routes/meta';
import { settingsRoutes } from './routes/settings';
import { userRoutes } from './routes/users';
import { whatsappRoutes } from './routes/whatsapp';
import { whatsappWebhookRoutes } from './routes/whatsappWebhook';
import { evolutionRoutes } from './routes/evolution';

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
    requireAdmin: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

export async function buildApp() {
  const app = Fastify({ loggerInstance: logger, bodyLimit: 8 * 1024 * 1024 });

  await app.register(cors, { origin: true, credentials: true });
  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(jwt, { secret: env.JWT_SECRET });

  app.decorate('authenticate', async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      await req.jwtVerify();
    } catch {
      return reply.code(401).send({ error: 'nao autorizado' });
    }
  });

  // Exige papel admin (usar APOS authenticate). Viewer recebe 403.
  app.decorate('requireAdmin', async (req: FastifyRequest, reply: FastifyReply) => {
    const role = (req.user as { role?: string } | undefined)?.role;
    if (role !== 'admin') return reply.code(403).send({ error: 'acesso restrito ao administrador' });
  });

  app.get('/health', async () => ({ status: 'ok', ts: new Date().toISOString() }));

  // rotas (prefixo /api)
  await app.register(
    async (api) => {
      await api.register(metaRoutes);
      await api.register(authRoutes);
      await api.register(dataSourceRoutes);
      await api.register(queryRoutes);
      await api.register(ruleRoutes);
      await api.register(channelRoutes);
      await api.register(alertRoutes);
      await api.register(metricRoutes);
      await api.register(jobRoutes);
      await api.register(settingsRoutes);
      await api.register(userRoutes);
      await api.register(whatsappRoutes);
      await api.register(whatsappWebhookRoutes); // publico (Meta) — plugin proprio c/ raw body
      await api.register(evolutionRoutes);
    },
    { prefix: '/api' },
  );

  return app;
}
