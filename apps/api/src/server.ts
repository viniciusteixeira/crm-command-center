import { buildApp } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { waAutoStart } from './modules/whatsapp/manager';

async function main() {
  const app = await buildApp();
  await app.listen({ port: env.API_PORT, host: '0.0.0.0' });
  logger.info(`API ouvindo em http://localhost:${env.API_PORT}`);
  // reconecta WhatsApp se houver sessao salva
  waAutoStart().catch(() => {});
}

main().catch((err) => {
  logger.error({ err: err.message }, 'falha ao iniciar API');
  process.exit(1);
});
