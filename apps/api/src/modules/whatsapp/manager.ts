import { existsSync } from 'node:fs';
import { rm, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import {
  makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  proto,
  type WASocket,
  type WAMessage,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import { pino } from 'pino';
import { resolveFromRoot } from '../../config/env';
import { logger } from '../../config/logger';
import { prisma } from '../../db/prisma';

/**
 * Conexao WhatsApp nao oficial (WhatsApp Web via Baileys). Roda no processo da API.
 * Login por QR; envia alertas para um grupo conectado ao numero. Sessao persistida
 * em credentials/wa-session (gitignored). Numero unico por instalacao.
 */
const SESSION_DIR = resolveFromRoot('./credentials/wa-session')!;
const waLog = pino({ level: 'silent' });

type WaState = 'disconnected' | 'connecting' | 'qr' | 'connected';

let sock: WASocket | null = null;
let state: WaState = 'disconnected';
let qrDataUrl: string | null = null;
let me: { id?: string; name?: string } | null = null;
let groups: { id: string; name: string }[] = [];
let reconnectTries = 0;
const MAX_RECONNECTS = 5;

/** Sem getMessage o celular mostra "Waiting for this message". */
const sentMessages = new Map<string, proto.IMessage>();
const MAX_STORED_MSGS = 400;

function rememberMessage(msg?: WAMessage | null) {
  const jid = msg?.key?.remoteJid;
  const id = msg?.key?.id;
  if (!jid || !id || !msg.message) return;
  sentMessages.set(`${jid}:${id}`, msg.message);
  if (sentMessages.size > MAX_STORED_MSGS) {
    const oldest = sentMessages.keys().next().value;
    if (oldest) sentMessages.delete(oldest);
  }
}

function makeRetryCache() {
  const data = new Map<string, unknown>();
  return {
    get: <T,>(key: string) => data.get(key) as T | undefined,
    set: <T,>(key: string, value: T) => {
      data.set(key, value);
    },
    del: (key: string) => {
      data.delete(key);
    },
    flushAll: () => data.clear(),
  };
}

async function clearSession() {
  await rm(SESSION_DIR, { recursive: true, force: true });
}

export function waStatus() {
  return { state, connected: state === 'connected', qr: qrDataUrl, me, groupsCount: groups.length };
}

export function waGroups() {
  return groups;
}

export async function waRefreshGroups() {
  if (!sock || state !== 'connected') return groups;
  const all = await sock.groupFetchAllParticipating();
  groups = Object.values(all)
    .map((g: { id: string; subject: string }) => ({ id: g.id, name: g.subject }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return groups;
}

export async function waConnect(opts?: { fresh?: boolean }) {
  // "fresh" forca novo QR: derruba socket e apaga a sessao salva
  if (opts?.fresh) {
    try {
      sock?.end(undefined);
    } catch {
      /* ignore */
    }
    sock = null;
    state = 'disconnected';
    await clearSession();
  }
  if (sock && state !== 'disconnected') return waStatus();
  const { state: authState, saveCreds } = await useMultiFileAuthState(SESSION_DIR);
  state = 'connecting';
  qrDataUrl = null;

  let version: [number, number, number] | undefined;
  try {
    version = (await fetchLatestBaileysVersion()).version;
  } catch {
    version = undefined;
  }

  sock = makeWASocket({
    auth: authState,
    logger: waLog,
    browser: ['Chrome', 'Desktop', '1.0'],
    markOnlineOnConnect: false,
    syncFullHistory: false,
    msgRetryCounterCache: makeRetryCache(),
    getMessage: async (key) => {
      if (!key.remoteJid || !key.id) return undefined;
      return sentMessages.get(`${key.remoteJid}:${key.id}`);
    },
    ...(version ? { version } : {}),
  });

  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('messages.upsert', ({ messages }) => {
    for (const m of messages) rememberMessage(m);
  });
  sock.ev.on('connection.update', async (u) => {
    const { connection, lastDisconnect, qr } = u;
    if (qr) {
      qrDataUrl = await QRCode.toDataURL(qr);
      state = 'qr';
    }
    if (connection === 'open') {
      state = 'connected';
      qrDataUrl = null;
      reconnectTries = 0;
      me = { id: sock?.user?.id, name: sock?.user?.name };
      logger.info({ me: me?.id }, 'whatsapp conectado');
      try {
        await waRefreshGroups();
      } catch (e) {
        logger.warn({ err: (e as Error).message }, 'falha ao listar grupos wa');
      }
    }
    if (connection === 'close') {
      const code = (lastDisconnect?.error as { output?: { statusCode?: number } })?.output?.statusCode;
      sock = null;
      // sessao invalida/expirada -> limpa e gera QR novo (nao fica em loop)
      const invalid =
        code === DisconnectReason.loggedOut ||
        code === DisconnectReason.badSession ||
        code === 401 ||
        code === DisconnectReason.connectionReplaced;
      if (invalid) {
        groups = [];
        me = null;
        logger.warn({ code }, 'sessao whatsapp invalida — gerando novo QR');
        await clearSession();
        state = 'connecting';
        setTimeout(() => waConnect().catch(() => {}), 1000);
      } else if (reconnectTries < MAX_RECONNECTS) {
        reconnectTries++;
        state = 'connecting';
        setTimeout(() => waConnect().catch(() => {}), 2500);
      } else {
        state = 'disconnected';
        logger.warn({ code }, 'whatsapp: limite de reconexoes atingido');
      }
    }
  });

  return waStatus();
}

/* ----------------------- Envio humanizado + throttle ----------------------- */
const MIN_GAP_MS = 4000;
const LINE_GAP_MIN = 700;
const LINE_GAP_RND = 800;
const PART_GAP_MIN = 1100;
const PART_GAP_RND = 2400;
const TYPING_MIN_MS = 1400;
const TYPING_MAX_MS = 7000;
const TYPING_MS_PER_CHAR = 38;

function typingMsFor(text: string, hasImage?: boolean): number {
  const n = Math.max(hasImage ? 40 : 16, text.trim().length);
  const jitter = Math.random() * 600;
  return Math.min(TYPING_MAX_MS, Math.max(TYPING_MIN_MS, n * TYPING_MS_PER_CHAR + jitter));
}

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

let sendChain: Promise<void> = Promise.resolve();
let lastSentAt = 0;

export type WaImage = { buffer: Buffer; mimetype: string };

const IMAGE_MAX_BYTES = 4 * 1024 * 1024;
const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export function decodeWaImage(input?: { base64?: string; mime?: string }): WaImage | undefined {
  if (!input?.base64) return undefined;
  let mime = input.mime;
  let b64 = input.base64.trim();
  const dataUrl = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(b64);
  if (dataUrl) {
    mime = dataUrl[1];
    b64 = dataUrl[2]!;
  }
  if (!mime || !IMAGE_MIMES.has(mime)) throw new Error('imagem deve ser jpeg, png, webp ou gif');
  const buffer = Buffer.from(b64, 'base64');
  if (buffer.length < 32) throw new Error('imagem invalida');
  if (buffer.length > IMAGE_MAX_BYTES) throw new Error('imagem maior que 4 MB');
  return { buffer, mimetype: mime };
}

export type WaCtaButton = { label: string; url: string };

function looksLikeWebUrl(value: string): boolean {
  if (/^https?:\/\//i.test(value)) return true;
  if (/^www\./i.test(value)) return true;
  return /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}([/:?#].*)?$/i.test(value);
}

export function buildWaCta(label?: string, target?: string): WaCtaButton | undefined {
  const raw = target?.trim();
  if (!raw) return undefined;
  const url = looksLikeWebUrl(raw)
    ? /^https?:\/\//i.test(raw)
      ? raw
      : `https://${raw}`
    : `https://wa.me/${normalizeWaDigits(raw)}`;
  const display = (label?.trim() || 'WhatsApp').slice(0, 20);
  return { label: display, url };
}

type DeliverOpts = { splitLines?: boolean; image?: WaImage; button?: WaCtaButton };

function withButtonLink(caption: string, button?: WaCtaButton): string {
  if (!button) return caption;
  const line = `${button.label}: ${button.url}`;
  return caption ? `${caption}\n\n${line}` : line;
}

function insideUrl(text: string, idx: number): boolean {
  const http = text.lastIndexOf('http', idx);
  if (http < 0) return false;
  return !/\s/.test(text.slice(http, idx));
}

function cutPoints(text: string): number[] {
  const points: number[] = [];
  const re = /[.!?…]\s+|\n+|;\s+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const idx = m.index + m[0].length;
    if (idx < 18 || idx > text.length - 18) continue;
    if (insideUrl(text, idx)) continue;
    points.push(idx);
  }
  return points;
}

function splitByWords(text: string, parts: number): string[] {
  const words = text.split(/(\s+)/);
  const chars = text.length;
  const out: string[] = [];
  let buf = '';
  let target = 1;
  for (const w of words) {
    buf += w;
    if (target < parts && buf.length >= (chars * target) / parts - 8) {
      const piece = buf.trim();
      if (piece) out.push(piece);
      buf = '';
      target++;
    }
  }
  const last = buf.trim();
  if (last) out.push(last);
  return out.length > 0 ? out : [text];
}

/** Quebra em 2 ou 3 bolhas, com corte diferente a cada envio. */
export function splitMessageParts(text: string): string[] {
  const t = text.replace(/\r\n/g, '\n').trim();
  if (!t) return [];
  if (t.length < 36) return [t];

  const want = t.length > 200 ? (Math.random() < 0.55 ? 3 : 2) : Math.random() < 0.38 ? 3 : 2;
  const points = cutPoints(t);
  if (points.length === 0) return splitByWords(t, want);

  const picks = shuffle(points).slice(0, want - 1).sort((a, b) => a - b);
  if (picks.length === 0) return splitByWords(t, want);

  const parts: string[] = [];
  let prev = 0;
  for (const p of picks) {
    const piece = t.slice(prev, p).trim();
    if (piece) parts.push(piece);
    prev = p;
  }
  const tail = t.slice(prev).trim();
  if (tail) parts.push(tail);
  return parts.length > 0 ? parts : [t];
}

function imageExt(mime: string) {
  if (mime.includes('png')) return 'png';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('gif')) return 'gif';
  return 'jpg';
}

async function sendClassic(jid: string, caption: string, image?: WaImage) {
  if (!sock) throw new Error('WhatsApp nao conectado');

  let sent: WAMessage | undefined;
  if (image) {
    const file = path.join(
      tmpdir(),
      `wa-send-${Date.now()}-${Math.random().toString(16).slice(2)}.${imageExt(image.mimetype)}`,
    );
    await writeFile(file, image.buffer);
    try {
      sent = await sock.sendMessage(jid, {
        image: { url: file },
        caption: caption || undefined,
      });
    } finally {
      await unlink(file).catch(() => {});
    }
  } else if (caption) {
    sent = await sock.sendMessage(jid, { text: caption });
  }

  if (!sent?.key?.id) throw new Error('WhatsApp nao confirmou o envio');
  rememberMessage(sent);
  logger.info({ jid, id: sent.key.id, hasImage: Boolean(image) }, 'wa mensagem enviada');
}

async function typeThenSend(jid: string, caption: string, image?: WaImage) {
  if (!sock) throw new Error('WhatsApp nao conectado');
  try {
    await sock.sendPresenceUpdate('composing', jid);
  } catch {
    /* presence e best-effort */
  }
  await delay(typingMsFor(caption, Boolean(image)));
  try {
    await sock.sendPresenceUpdate('paused', jid);
  } catch {
    /* ignore */
  }
  await delay(200 + Math.random() * 700);
  await sendClassic(jid, caption, image);
  lastSentAt = Date.now();
}

async function deliver(jid: string, text: string, opts?: DeliverOpts) {
  if (!sock || state !== 'connected') throw new Error('WhatsApp nao conectado');

  const since = Date.now() - lastSentAt;
  if (since < MIN_GAP_MS) await delay(MIN_GAP_MS - since);

  const isGroup = jid.endsWith('@g.us');
  if (isGroup && !opts?.image) {
    const caption = withButtonLink(text.trim(), opts?.button);
    const lines = caption.split('\n').map((l) => l.trim()).filter(Boolean);
    const parts = lines.length > 0 ? lines : [caption || text];
    for (let i = 0; i < parts.length; i++) {
      await typeThenSend(jid, parts[i]!);
      if (i < parts.length - 1) await delay(LINE_GAP_MIN + Math.random() * LINE_GAP_RND);
    }
    return;
  }

  const body = text.trim();
  const parts = splitMessageParts(body);
  const buttonLine = opts?.button ? `${opts.button.label}: ${opts.button.url}` : '';
  if (buttonLine) {
    if (parts.length === 0) parts.push(buttonLine);
    else if (Math.random() < 0.45) parts[parts.length - 1] = `${parts[parts.length - 1]}\n\n${buttonLine}`;
    else parts.push(buttonLine);
  }
  if (parts.length === 0 && opts?.image) {
    await typeThenSend(jid, '', opts.image);
    return;
  }

  for (let i = 0; i < parts.length; i++) {
    const image = i === 0 ? opts?.image : undefined;
    await typeThenSend(jid, parts[i]!, image);
    if (i < parts.length - 1) await delay(PART_GAP_MIN + Math.random() * PART_GAP_RND);
  }
}

function enqueueSend(jid: string, text: string, opts?: DeliverOpts): Promise<void> {
  const task = sendChain.then(() => deliver(jid, text, opts));
  sendChain = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

/** Enfileira o envio: serializa (um por vez), espaca e simula digitacao. */
export function waSendToGroup(groupId: string, text: string): Promise<void> {
  return enqueueSend(groupId, text);
}

/** Converte telefone (com ou sem +55) para JID individual do WhatsApp. */
export function toWaNumberJid(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 8) throw new Error('numero invalido');
  const withCc = digits.length <= 11 ? `55${digits}` : digits;
  return `${withCc}@s.whatsapp.net`;
}

/** Envia texto (e opcionalmente imagem) para um numero individual (DM). */
export function waSendToNumber(phone: string, text: string, opts?: DeliverOpts): Promise<void> {
  return enqueueSend(toWaNumberJid(phone), text, opts);
}

export function normalizeWaDigits(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 8) throw new Error('numero invalido');
  return digits.length <= 11 ? `55${digits}` : digits;
}

export function parseWaNumberList(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const token = part.trim();
    if (!token) continue;
    try {
      const digits = normalizeWaDigits(token);
      if (seen.has(digits)) continue;
      seen.add(digits);
      out.push(digits);
    } catch {
      /* ignora token invalido */
    }
  }
  return out;
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Variacao leve: pontuacao / quebra, sem mudar o sentido. */
export function varyWaMessage(text: string): string {
  let t = text.trim();
  const roll = Math.random();
  if (roll < 0.22 && !/[.!?…]$/.test(t)) t += '.';
  else if (roll < 0.4 && /\.$/.test(t)) t = t.slice(0, -1);
  else if (roll < 0.55 && !t.endsWith('!')) t += '!';
  else if (roll < 0.7) t += '\n';
  else if (roll < 0.82) t = t.replace(/\n{2,}/g, '\n');
  else if (roll < 0.92) t = t.replace(/,/g, ', ');
  return t.replace(/ {2,}/g, ' ').trimEnd();
}

export type BroadcastItem = {
  to: string;
  status: 'pending' | 'sent' | 'error' | 'skipped';
  error?: string;
};

export type BroadcastJob = {
  id: string;
  status: 'running' | 'done' | 'cancelled';
  total: number;
  sent: number;
  failed: number;
  skippedAlready: number;
  delayMinSec: number;
  delayMaxSec: number;
  hasImage: boolean;
  hasButton: boolean;
  startedAt: string;
  finishedAt?: string;
  current?: string;
  items: BroadcastItem[];
};

const BROADCAST_MAX = 200;
let broadcastJob: BroadcastJob | null = null;
let broadcastCancel = false;

export function waBroadcastStatus(): BroadcastJob | null {
  return broadcastJob;
}

export function waCancelBroadcast(): BroadcastJob | null {
  if (broadcastJob?.status === 'running') {
    broadcastCancel = true;
  }
  return broadcastJob;
}

async function numbersAlreadySent(digits: string[]): Promise<Set<string>> {
  if (digits.length === 0) return new Set();
  const rows = await prisma.waBroadcastSend.findMany({
    where: { to: { in: digits }, status: 'sent' },
    distinct: ['to'],
    select: { to: true },
  });
  return new Set(rows.map((r) => r.to));
}

async function persistJob(job: BroadcastJob) {
  try {
    await prisma.waBroadcastJob.update({
      where: { id: job.id },
      data: {
        sent: job.sent,
        failed: job.failed,
        status: job.status,
        finishedAt: job.finishedAt ? new Date(job.finishedAt) : null,
      },
    });
  } catch (err) {
    logger.warn({ err: (err as Error).message, jobId: job.id }, 'wa broadcast persist job falhou');
  }
}

async function persistSend(jobId: string, item: BroadcastItem, preview?: string) {
  try {
    await prisma.waBroadcastSend.create({
      data: {
        jobId,
        to: item.to,
        status: item.status === 'pending' ? 'error' : item.status,
        error: item.error,
        preview: preview?.slice(0, 180) || null,
      },
    });
  } catch (err) {
    logger.warn({ err: (err as Error).message, to: item.to }, 'wa broadcast persist send falhou');
  }
}

export async function waStartBroadcast(opts: {
  numbers: string[];
  texts: string[];
  delayMinSec?: number;
  delayMaxSec?: number;
  image?: WaImage;
  button?: WaCtaButton;
}): Promise<BroadcastJob> {
  if (state !== 'connected') throw new Error('WhatsApp nao conectado');
  if (broadcastJob?.status === 'running') throw new Error('ja existe um disparo em andamento');

  const texts = [...new Set(opts.texts.map((t) => t.trim()).filter(Boolean))];
  if (texts.length === 0 && !opts.image) throw new Error('informe a mensagem e/ou a imagem antes do disparo');
  if (texts.length > 0 && texts.length < 3) {
    throw new Error('preencha pelo menos 3 textos diferentes (o ideal sao 5) para nao repetir a mesma mensagem');
  }

  const unique = parseWaNumberList(opts.numbers.join('\n'));
  if (unique.length === 0) throw new Error('nenhum numero valido na lista');
  if (unique.length > BROADCAST_MAX) {
    throw new Error(`no maximo ${BROADCAST_MAX} numeros por disparo`);
  }

  const already = await numbersAlreadySent(unique);
  const fresh = unique.filter((n) => !already.has(n));
  const skippedAlready = unique.length - fresh.length;
  if (fresh.length === 0) {
    throw new Error(`todos os ${unique.length} numeros desta lista ja receberam disparo`);
  }

  const delayMinSec = Math.max(8, Math.min(120, Math.round(opts.delayMinSec ?? 12)));
  const delayMaxSec = Math.max(delayMinSec, Math.min(180, Math.round(opts.delayMaxSec ?? 28)));
  const ordered = shuffle(fresh);

  const row = await prisma.waBroadcastJob.create({
    data: {
      status: 'running',
      total: ordered.length,
      skipped: skippedAlready,
      delayMinSec,
      delayMaxSec,
      hasImage: Boolean(opts.image),
      hasButton: Boolean(opts.button),
    },
  });

  const job: BroadcastJob = {
    id: row.id,
    status: 'running',
    total: ordered.length,
    sent: 0,
    failed: 0,
    skippedAlready,
    delayMinSec,
    delayMaxSec,
    hasImage: Boolean(opts.image),
    hasButton: Boolean(opts.button),
    startedAt: row.startedAt.toISOString(),
    items: ordered.map((to) => ({ to, status: 'pending' })),
  };
  broadcastJob = job;
  broadcastCancel = false;
  void runBroadcast(job, texts.length > 0 ? texts : [''], opts.image, opts.button);
  return job;
}

async function runBroadcast(job: BroadcastJob, texts: string[], image?: WaImage, button?: WaCtaButton) {
  logger.info({ total: job.total, delay: `${job.delayMinSec}-${job.delayMaxSec}s`, variants: texts.length }, 'wa broadcast iniciado');
  let cycle = shuffle(texts);
  let cycleIdx = 0;
  for (let i = 0; i < job.items.length; i++) {
    const item = job.items[i]!;
    if (broadcastCancel) {
      item.status = 'skipped';
      continue;
    }
    job.current = item.to;
    if (cycle.length > 0 && cycleIdx >= cycle.length) {
      cycle = shuffle(texts);
      cycleIdx = 0;
    }
    const caption = cycle.length > 0 ? varyWaMessage(cycle[cycleIdx++]!) : '';
    try {
      await waSendToNumber(item.to, caption, { image, button });
      item.status = 'sent';
      job.sent++;
    } catch (err) {
      item.status = 'error';
      item.error = (err as Error).message;
      job.failed++;
      logger.warn({ to: item.to, err: item.error }, 'wa broadcast item falhou');
    }
    await persistSend(job.id, item, caption);
    await persistJob(job);
    if (broadcastCancel || i === job.items.length - 1) continue;
    const waitMs = (job.delayMinSec + Math.random() * (job.delayMaxSec - job.delayMinSec)) * 1000;
    await delay(waitMs);
  }
  job.current = undefined;
  job.finishedAt = new Date().toISOString();
  job.status = broadcastCancel ? 'cancelled' : 'done';
  await persistJob(job);
  logger.info({ sent: job.sent, failed: job.failed, status: job.status }, 'wa broadcast finalizado');
}

export async function waBroadcastHistory(limit = 400) {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const [totalSent, sentToday, sends, jobs] = await Promise.all([
    prisma.waBroadcastSend.count({ where: { status: 'sent' } }),
    prisma.waBroadcastSend.count({ where: { status: 'sent', createdAt: { gte: startOfToday } } }),
    prisma.waBroadcastSend.findMany({
      where: { status: 'sent' },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: { to: true, createdAt: true, jobId: true, preview: true },
    }),
    prisma.waBroadcastJob.findMany({
      orderBy: { startedAt: 'desc' },
      take: 20,
      select: {
        id: true,
        status: true,
        total: true,
        sent: true,
        failed: true,
        skipped: true,
        startedAt: true,
        finishedAt: true,
      },
    }),
  ]);
  return { totalSent, sentToday, sends, jobs };
}

export async function waLogout() {
  try {
    await sock?.logout();
  } catch {
    /* ignore */
  }
  sock = null;
  state = 'disconnected';
  qrDataUrl = null;
  me = null;
  groups = [];
  sentMessages.clear();
  await rm(SESSION_DIR, { recursive: true, force: true });
}

/** No boot da API: se ja existe sessao salva, reconecta automaticamente. */
export async function waAutoStart() {
  if (existsSync(path.join(SESSION_DIR, 'creds.json'))) {
    waConnect().catch((e) => logger.warn({ err: (e as Error).message }, 'wa autostart falhou'));
  }
}
