import type { FastifyInstance } from 'fastify';
import { getOfficialConfig, verifySignature, ingestWebhook } from '../modules/whatsapp/official';

/**
 * Webhook PUBLICO do WhatsApp oficial (Meta Cloud API). SEM autenticacao — a Meta
 * chama estes endpoints. GET verifica (hub.*); POST recebe mensagens/status.
 * Registrado como plugin proprio para ter um content-type parser que guarda o raw
 * body (necessario para validar a assinatura X-Hub-Signature-256).
 */
export async function whatsappWebhookRoutes(app: FastifyInstance) {
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    (req as unknown as { rawBody?: string }).rawBody = typeof body === 'string' ? body : String(body);
    try {
      done(null, body ? JSON.parse(body as string) : {});
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  // Verificacao do webhook (Meta -> hub.mode/hub.verify_token/hub.challenge)
  app.get('/whatsapp/webhook', async (req, reply) => {
    const q = req.query as Record<string, string>;
    const cfg = await getOfficialConfig();
    if (q['hub.mode'] === 'subscribe' && cfg.verifyToken && q['hub.verify_token'] === cfg.verifyToken) {
      return reply.code(200).type('text/plain').send(q['hub.challenge'] ?? '');
    }
    return reply.code(403).send('forbidden');
  });

  // Recebimento de eventos (mensagens recebidas + status de entrega)
  app.post('/whatsapp/webhook', async (req, reply) => {
    const cfg = await getOfficialConfig();
    const sig = req.headers['x-hub-signature-256'] as string | undefined;
    const raw = (req as unknown as { rawBody?: string }).rawBody ?? '';
    if (!verifySignature(cfg.appSecret, sig, raw)) {
      return reply.code(401).send('bad signature');
    }
    try {
      await ingestWebhook(req.body);
    } catch (err) {
      req.log.error({ err: (err as Error).message }, 'erro no webhook whatsapp');
    }
    // sempre 200 para a Meta nao reenviar
    return reply.code(200).send('ok');
  });
}
