import crypto from 'node:crypto';
import { prisma } from '../../db/prisma';
import { logger } from '../../config/logger';
import { getSetting, setSetting, type WhatsappOfficialSettings } from '../settings/service';

const GRAPH = 'https://graph.facebook.com/v21.0';

type GraphError = {
  message?: string;
  code?: number;
  error_data?: { details?: string };
};

type GraphMessageBody = {
  messages?: { id: string }[];
  error?: GraphError;
};

export type OfficialMedia = { buffer: Buffer; mimetype: string };
export type OfficialButton = { label: string; url: string };
export type OfficialSendOpts = { image?: OfficialMedia; button?: OfficialButton };

export async function getOfficialConfig(): Promise<WhatsappOfficialSettings> {
  return (await getSetting<WhatsappOfficialSettings>('whatsapp_official')) ?? {};
}

export async function setOfficialConfig(patch: WhatsappOfficialSettings): Promise<void> {
  const cur = await getOfficialConfig();
  // nao sobrescreve com valores mascarados
  const clean = Object.fromEntries(
    Object.entries(patch).filter(([, v]) => v !== undefined && !(typeof v === 'string' && v.includes('••••'))),
  );
  await setSetting('whatsapp_official', { ...cur, ...clean });
}

/** Verifica a assinatura X-Hub-Signature-256 (se appSecret estiver configurado). */
export function verifySignature(appSecret: string | undefined, signature: string | undefined, rawBody: string): boolean {
  if (!appSecret) return true; // sem segredo configurado, aceita (dev)
  if (!signature) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  } catch {
    return false;
  }
}

function toOfficialWaId(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 8) throw new Error('numero invalido');
  return digits.length <= 11 ? `55${digits}` : digits;
}

function formatGraphError(err?: GraphError, status?: number): string {
  const code = err?.code;
  if (code === 131047) {
    return 'Fora da janela de 24h: o destinatario precisa ter escrito para o numero oficial, ou use um template aprovado.';
  }
  if (code === 131026) return 'Numero nao existe no WhatsApp ou recusou a mensagem.';
  if (code === 133010) return 'Numero oficial nao registrado na Cloud API.';
  const detail = err?.error_data?.details || err?.message;
  if (detail) return detail;
  return status ? `HTTP ${status}` : 'falha ao enviar pelo WhatsApp oficial';
}

async function graphSend(
  cfg: WhatsappOfficialSettings,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; id?: string; detail?: string; raw: object }> {
  const res = await fetch(`${GRAPH}/${cfg.phoneNumberId}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.token}` },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      ...payload,
    }),
  });
  const body = ((await res.json().catch(() => ({}))) ?? {}) as GraphMessageBody;
  if (!res.ok) return { ok: false, detail: formatGraphError(body.error, res.status), raw: body };
  return { ok: true, id: body.messages?.[0]?.id, raw: body };
}

async function uploadOfficialMedia(cfg: WhatsappOfficialSettings, image: OfficialMedia): Promise<string> {
  const ext = image.mimetype.includes('png')
    ? 'png'
    : image.mimetype.includes('webp')
      ? 'webp'
      : image.mimetype.includes('gif')
        ? 'gif'
        : 'jpg';
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', image.mimetype);
  form.append('file', new Blob([new Uint8Array(image.buffer)], { type: image.mimetype }), `image.${ext}`);
  const res = await fetch(`${GRAPH}/${cfg.phoneNumberId}/media`, {
    method: 'POST',
    headers: { authorization: `Bearer ${cfg.token}` },
    body: form,
  });
  const body = ((await res.json().catch(() => ({}))) ?? {}) as { id?: string; error?: GraphError };
  if (!res.ok || !body.id) throw new Error(formatGraphError(body.error, res.status) || 'falha ao subir imagem na Meta');
  return body.id;
}

async function persistOutbound(input: {
  waId?: string;
  contact: string;
  fromNumber?: string;
  type: string;
  body: string;
  raw: object;
}) {
  await prisma.waMessage.create({
    data: {
      waId: input.waId,
      direction: 'out',
      contact: input.contact,
      toNumber: input.contact,
      fromNumber: input.fromNumber ?? null,
      type: input.type,
      body: input.body,
      status: 'sent',
      raw: input.raw,
    },
  });
}

/** Envia texto, imagem e/ou botao CTA oficial (cta_url) pela Cloud API. */
export async function sendOfficialMessage(
  to: string,
  text: string,
  opts?: OfficialSendOpts,
): Promise<{ ok: boolean; detail?: string }> {
  const cfg = await getOfficialConfig();
  if (!cfg.phoneNumberId || !cfg.token) return { ok: false, detail: 'WhatsApp oficial nao configurado (Conversas → Configuracao)' };
  let contact: string;
  try {
    contact = toOfficialWaId(to);
  } catch {
    return { ok: false, detail: 'numero invalido' };
  }

  const caption = text.trim();
  const button = opts?.button;
  const image = opts?.image;

  try {
    let mediaId: string | undefined;
    if (image) mediaId = await uploadOfficialMedia(cfg, image);

    let payload: Record<string, unknown>;
    let type = 'text';
    let bodyText = caption;

    if (button) {
      type = 'interactive';
      bodyText = caption || button.label;
      payload = {
        to: contact,
        type: 'interactive',
        interactive: {
          type: 'cta_url',
          ...(mediaId ? { header: { type: 'image', image: { id: mediaId } } } : {}),
          body: { text: bodyText.slice(0, 1024) },
          action: {
            name: 'cta_url',
            parameters: {
              display_text: button.label.slice(0, 20),
              url: button.url,
            },
          },
        },
      };
    } else if (mediaId) {
      type = 'image';
      payload = {
        to: contact,
        type: 'image',
        image: { id: mediaId, caption: caption || undefined },
      };
    } else {
      if (!caption) return { ok: false, detail: 'informe a mensagem' };
      payload = {
        to: contact,
        type: 'text',
        text: { body: caption, preview_url: true },
      };
    }

    const sent = await graphSend(cfg, payload);
    if (!sent.ok) return { ok: false, detail: sent.detail };
    await persistOutbound({
      waId: sent.id,
      contact,
      fromNumber: cfg.phoneNumberId,
      type,
      body: button ? `${bodyText}\n[${button.label}] ${button.url}` : bodyText,
      raw: sent.raw,
    });
    logger.info({ contact, type, id: sent.id }, 'wa oficial enviado');
    return { ok: true };
  } catch (err) {
    return { ok: false, detail: (err as Error).message };
  }
}

/** Processa o payload do webhook da Meta: mensagens recebidas e status de entrega. */
export async function ingestWebhook(payload: any): Promise<{ received: number }> {
  let received = 0;
  const entries = payload?.entry ?? [];
  for (const entry of entries) {
    for (const change of entry?.changes ?? []) {
      const value = change?.value ?? {};
      const contactsById: Record<string, string> = {};
      for (const c of value.contacts ?? []) {
        if (c?.wa_id) contactsById[c.wa_id] = c?.profile?.name ?? '';
      }
      // mensagens recebidas
      for (const m of value.messages ?? []) {
        const from = m.from as string;
        const text = m.text?.body ?? m.button?.text ?? m[m.type]?.caption ?? `[${m.type}]`;
        try {
          await prisma.waMessage.create({
            data: {
              waId: m.id,
              direction: 'in',
              contact: from,
              contactName: contactsById[from] || null,
              fromNumber: from,
              toNumber: value.metadata?.phone_number_id ?? null,
              type: m.type ?? 'text',
              body: text,
              raw: m as object,
              timestamp: m.timestamp ? new Date(Number(m.timestamp) * 1000) : new Date(),
            },
          });
          received++;
        } catch (e) {
          // duplicada (waId unique) — ignora
          logger.debug({ err: (e as Error).message }, 'wa msg duplicada/ignorada');
        }
      }
      // status de entrega (para mensagens out)
      for (const s of value.statuses ?? []) {
        if (s.id && s.status) {
          await prisma.waMessage.updateMany({ where: { waId: s.id }, data: { status: s.status } });
        }
      }
    }
  }
  return { received };
}

export interface Conversation {
  contact: string;
  contactName: string | null;
  lastBody: string | null;
  lastAt: Date;
  count: number;
}

/** Lista conversas (agrupadas por contato) com a ultima mensagem. */
export async function listConversations(limit = 50): Promise<Conversation[]> {
  const rows = await prisma.waMessage.findMany({ orderBy: { timestamp: 'desc' }, take: 500 });
  const map = new Map<string, Conversation>();
  for (const m of rows) {
    const c = map.get(m.contact);
    if (!c) {
      map.set(m.contact, {
        contact: m.contact,
        contactName: m.contactName,
        lastBody: m.body,
        lastAt: m.timestamp,
        count: 1,
      });
    } else {
      c.count++;
      if (!c.contactName && m.contactName) c.contactName = m.contactName;
    }
  }
  return [...map.values()].slice(0, limit);
}

export async function listMessages(contact: string, limit = 200) {
  return prisma.waMessage.findMany({
    where: { contact },
    orderBy: { timestamp: 'asc' },
    take: limit,
  });
}
