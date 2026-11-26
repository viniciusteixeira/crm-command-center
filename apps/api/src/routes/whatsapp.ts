import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { env } from '../config/env';
import {
  waConnect,
  waStatus,
  waGroups,
  waRefreshGroups,
  waLogout,
  waSendToGroup,
  waSendToNumber,
  waStartBroadcast,
  waBroadcastStatus,
  waCancelBroadcast,
  waBroadcastHistory,
  decodeWaImage,
  buildWaCta,
} from '../modules/whatsapp/manager';
import { getSetting, setSetting, type WhatsappSettings, type WhatsappBroadcastTemplate } from '../modules/settings/service';
import { prisma } from '../db/prisma';
import { encryptJson } from '../lib/crypto';
import { maskSecret } from '../lib/crypto';
import {
  getOfficialConfig,
  setOfficialConfig,
  sendOfficialMessage,
  listConversations,
  listMessages,
} from '../modules/whatsapp/official';

export async function whatsappRoutes(app: FastifyInstance) {
  const admin = { preHandler: [app.authenticate, app.requireAdmin] };

  app.post('/whatsapp/connect', admin, async () => waConnect());
  app.post('/whatsapp/reset', admin, async () => waConnect({ fresh: true })); // forca novo QR
  app.get('/whatsapp/status', admin, async () => {
    const group = (await getSetting<WhatsappSettings>('whatsapp')) ?? {};
    return { ...waStatus(), group };
  });
  app.get('/whatsapp/groups', admin, async () => ({ groups: waGroups() }));
  app.post('/whatsapp/refresh-groups', admin, async () => ({ groups: await waRefreshGroups() }));

  // Define o grupo padrao de alertas (o bot envia para este grupo)
  const groupSchema = z.object({ groupId: z.string().min(1) });
  app.post('/whatsapp/group', admin, async (req, reply) => {
    const parsed = groupSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'groupId obrigatorio' });
    const name = waGroups().find((g) => g.id === parsed.data.groupId)?.name;
    await setSetting('whatsapp', { defaultGroupId: parsed.data.groupId, defaultGroupName: name });

    // cria/atualiza um canal WhatsApp pronto para uso (aparece em disparo e regras)
    await prisma.channel.upsert({
      where: { id: 'whatsapp-default' },
      create: {
        id: 'whatsapp-default',
        type: 'whatsapp',
        name: name ? `WhatsApp · ${name}` : 'WhatsApp',
        enabled: true,
        configEnc: encryptJson({ provider: 'unofficial', groupId: parsed.data.groupId }),
      },
      update: {
        name: name ? `WhatsApp · ${name}` : 'WhatsApp',
        enabled: true,
        configEnc: encryptJson({ provider: 'unofficial', groupId: parsed.data.groupId }),
      },
    });

    return { ok: true, defaultGroupId: parsed.data.groupId, defaultGroupName: name };
  });
  app.post('/whatsapp/logout', admin, async () => {
    await waLogout();
    return { ok: true };
  });

  // Envio interno (worker -> API). Protegido por token interno (APP_SECRET).
  app.post('/whatsapp/send', async (req, reply) => {
    if (req.headers['x-internal-token'] !== env.APP_SECRET) {
      return reply.code(401).send({ error: 'nao autorizado' });
    }
    const { groupId, text } = (req.body ?? {}) as { groupId?: string; text?: string };
    if (!groupId || !text) return reply.code(400).send({ error: 'groupId e text obrigatorios' });
    try {
      await waSendToGroup(groupId, text);
      return { ok: true };
    } catch (err) {
      return reply.code(400).send({ ok: false, detail: (err as Error).message });
    }
  });

  const imageFields = {
    imageBase64: z.string().optional(),
    imageMime: z.string().optional(),
    buttonLabel: z.string().optional(),
    buttonTarget: z.string().optional(),
  };
  const directSchema = z.object({
    to: z.string().min(8, 'informe o numero'),
    text: z.string().optional(),
    viaOfficial: z.boolean().optional(),
    ...imageFields,
  });
  app.post('/whatsapp/send-direct', admin, async (req, reply) => {
    const parsed = directSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'informe o numero' });
    try {
      const image = decodeWaImage({ base64: parsed.data.imageBase64, mime: parsed.data.imageMime });
      const button = buildWaCta(parsed.data.buttonLabel, parsed.data.buttonTarget);
      const text = parsed.data.text?.trim() ?? '';
      if (!text && !image && !button) return reply.code(400).send({ error: 'informe a mensagem e/ou a imagem' });
      if (parsed.data.viaOfficial) {
        const res = await sendOfficialMessage(parsed.data.to, text, { image, button });
        if (!res.ok) return reply.code(400).send({ ok: false, error: res.detail });
        return { ok: true, via: 'official' };
      }
      await waSendToNumber(parsed.data.to, text, { image, button });
      return { ok: true, via: 'unofficial' };
    } catch (err) {
      return reply.code(400).send({ ok: false, error: (err as Error).message });
    }
  });

  const broadcastSchema = z.object({
    numbers: z.string().min(8),
    text: z.string().optional(),
    variants: z.array(z.string()).optional(),
    delayMinSec: z.number().min(8).max(120).optional(),
    delayMaxSec: z.number().min(8).max(180).optional(),
    ...imageFields,
  });
  app.post('/whatsapp/broadcast', admin, async (req, reply) => {
    const parsed = broadcastSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'informe a lista de numeros e a mensagem/imagem' });
    const texts = [
      ...(parsed.data.variants ?? []),
      parsed.data.text ?? '',
    ].map((t) => t.trim()).filter(Boolean);
    try {
      const image = decodeWaImage({ base64: parsed.data.imageBase64, mime: parsed.data.imageMime });
      const button = buildWaCta(parsed.data.buttonLabel, parsed.data.buttonTarget);
      const job = await waStartBroadcast({
        numbers: parsed.data.numbers.split(/\r?\n/),
        texts,
        delayMinSec: parsed.data.delayMinSec,
        delayMaxSec: parsed.data.delayMaxSec,
        image,
        button,
      });
      return { ok: true, job };
    } catch (err) {
      return reply.code(400).send({ ok: false, error: (err as Error).message });
    }
  });
  app.get('/whatsapp/broadcast', admin, async () => ({ job: waBroadcastStatus() }));
  app.post('/whatsapp/broadcast/cancel', admin, async () => ({ ok: true, job: waCancelBroadcast() }));
  app.get('/whatsapp/broadcast-history', admin, async () => waBroadcastHistory());

  const templateSchema = z.object({
    variants: z.array(z.string()).max(5),
    delayMinSec: z.number().min(8).max(120).optional(),
    delayMaxSec: z.number().min(8).max(180).optional(),
    ctaStyle: z.enum(['none', 'button', 'link']).optional(),
    buttonLabel: z.string().optional(),
    buttonTarget: z.string().optional(),
  });
  app.get('/whatsapp/broadcast-template', admin, async () => {
    const template = (await getSetting<WhatsappBroadcastTemplate>('whatsapp_broadcast')) ?? {};
    return { template };
  });
  app.put('/whatsapp/broadcast-template', admin, async (req, reply) => {
    const parsed = templateSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'template invalido' });
    const variants = parsed.data.variants.slice(0, 5).map((t) => t.trim());
    while (variants.length < 5) variants.push('');
    await setSetting('whatsapp_broadcast', { ...parsed.data, variants });
    return { ok: true };
  });

  /* ------------------- WhatsApp OFICIAL (Meta) — inbox ------------------- */

  // Config do canal oficial (mascarada) + URL do webhook para colar na Meta
  app.get('/whatsapp/official/config', admin, async (req) => {
    const c = await getOfficialConfig();
    const proto = (req.headers['x-forwarded-proto'] as string) || 'https';
    const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
    return {
      config: {
        phoneNumberId: c.phoneNumberId ?? '',
        token: maskSecret(c.token),
        verifyToken: c.verifyToken ?? '',
        appSecret: maskSecret(c.appSecret),
      },
      webhookUrl: `${proto}://${host}/api/whatsapp/webhook`,
      configured: Boolean(c.phoneNumberId && c.token),
    };
  });

  const officialSchema = z.object({
    phoneNumberId: z.string().optional(),
    token: z.string().optional(),
    verifyToken: z.string().optional(),
    appSecret: z.string().optional(),
  });
  app.put('/whatsapp/official/config', admin, async (req, reply) => {
    const parsed = officialSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    await setOfficialConfig(parsed.data);
    return { ok: true };
  });

  app.get('/whatsapp/official/conversations', admin, async () => ({ conversations: await listConversations() }));

  app.get('/whatsapp/official/messages', admin, async (req, reply) => {
    const contact = (req.query as { contact?: string })?.contact;
    if (!contact) return reply.code(400).send({ error: 'contact obrigatorio' });
    return { messages: await listMessages(contact) };
  });

  const sendSchema = z.object({
    to: z.string().min(5),
    text: z.string().optional(),
    ...imageFields,
  });
  app.post('/whatsapp/official/send', admin, async (req, reply) => {
    const parsed = sendSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'to obrigatorio' });
    const image = decodeWaImage({ base64: parsed.data.imageBase64, mime: parsed.data.imageMime });
    const button = buildWaCta(parsed.data.buttonLabel, parsed.data.buttonTarget);
    const text = parsed.data.text?.trim() ?? '';
    if (!text && !image && !button) return reply.code(400).send({ error: 'informe a mensagem, imagem ou botao' });
    const res = await sendOfficialMessage(parsed.data.to, text, { image, button });
    if (!res.ok) return reply.code(400).send(res);
    return res;
  });
}
