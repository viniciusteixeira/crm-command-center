import { logger } from '../../config/logger';
import { prisma } from '../../db/prisma';
import {
  getSetting,
  setSetting,
  type EvolutionGroupsCacheStore,
  type WhatsappEvolutionSettings,
} from '../settings/service';
import {
  buildWaCta,
  decodeWaImage,
  normalizeWaDigits,
  parseWaNumberList,
  splitMessageParts,
  varyWaMessage,
  type WaCtaButton,
  type WaImage,
} from './manager';

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const MAX_INSTANCES = 10;

export function slugInstance(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
}

export function instanceNames(cfg: WhatsappEvolutionSettings): string[] {
  if (Array.isArray(cfg.instances)) {
    return [...new Set(cfg.instances.map((n) => n.trim()).filter(Boolean))].slice(0, MAX_INSTANCES);
  }
  const legacy = cfg.instance?.trim();
  return legacy ? [legacy] : [];
}

function normalizeEvolutionBaseUrl(raw: string): string {
  let url = raw.trim();
  try {
    const u = new URL(url);
    if (u.protocol === 'http:') u.protocol = 'https:';
    u.pathname = u.pathname.replace(/\/manager\/?$/, '/').replace(/\/+$/, '');
    u.hash = '';
    u.search = '';
    return u.toString().replace(/\/+$/, '');
  } catch {
    return url.replace(/\/manager\/?$/, '').replace(/\/+$/, '');
  }
}

function typingDelay(text: string, hasImage?: boolean): number {
  const n = Math.max(hasImage ? 40 : 16, text.trim().length);
  return Math.min(5500, Math.max(1200, n * 38 + Math.random() * 500));
}

export async function getEvolutionConfig(): Promise<WhatsappEvolutionSettings> {
  return (await getSetting<WhatsappEvolutionSettings>('whatsapp_evolution')) ?? {};
}

export async function setEvolutionConfig(patch: WhatsappEvolutionSettings): Promise<void> {
  const cur = await getEvolutionConfig();
  const clean = Object.fromEntries(
    Object.entries(patch).filter(([, v]) => v !== undefined && !(typeof v === 'string' && v.includes('••••'))),
  );
  const next = { ...cur, ...clean };
  if (typeof next.baseUrl === 'string') next.baseUrl = normalizeEvolutionBaseUrl(next.baseUrl);
  if (!Array.isArray(next.instances) && next.instance) {
    next.instances = instanceNames({ instance: next.instance });
  }
  if (Array.isArray(next.instances)) {
    next.instances = [...new Set(next.instances.map(slugInstance).filter(Boolean))].slice(0, MAX_INSTANCES);
    next.instance = next.instances[0] ?? '';
  }
  await setSetting('whatsapp_evolution', next);
}

export function isEvolutionConfigured(cfg: WhatsappEvolutionSettings): boolean {
  return Boolean(cfg.baseUrl && cfg.apiKey);
}

function formatEvoError(body: unknown, status: number): string {
  const b = (body ?? {}) as Record<string, unknown>;
  const resp = b.response as { message?: unknown } | undefined;
  if (Array.isArray(resp?.message)) return resp.message.map(String).join('; ');
  if (typeof resp?.message === 'string') return resp.message;
  if (typeof b.message === 'string') return b.message;
  if (typeof b.error === 'string') return b.error;
  return `HTTP ${status}`;
}

async function evoFetch(
  path: string,
  init?: RequestInit & { timeoutMs?: number },
): Promise<{ ok: boolean; status: number; body: unknown }> {
  const cfg = await getEvolutionConfig();
  if (!isEvolutionConfigured(cfg)) throw new Error('Evolution API nao configurada (URL e API key)');
  const url = `${cfg.baseUrl}${path}`;
  const timeoutMs = init?.timeoutMs;
  const { timeoutMs: _t, ...rest } = init ?? {};
  const ctrl = timeoutMs ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      ...rest,
      signal: ctrl?.signal ?? rest.signal,
      headers: {
        apikey: cfg.apiKey!,
        'content-type': 'application/json',
        ...(rest.headers ?? {}),
      },
    });
    const body = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, body };
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      return { ok: false, status: 408, body: { error: `timeout apos ${timeoutMs}ms` } };
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export type EvolutionSlotState = 'disconnected' | 'connecting' | 'open' | 'close' | 'unknown';

export type EvolutionSlot = {
  name: string;
  state: EvolutionSlotState;
  owner?: string;
  qr?: string | null;
  detail?: string;
};

export type EvolutionStatus = {
  configured: boolean;
  instances: EvolutionSlot[];
  openCount: number;
  /** compat: primeiro slot */
  state: EvolutionSlotState;
  instance?: string;
  qr?: string | null;
  detail?: string;
};

function mapState(raw?: string): EvolutionSlotState {
  const s = (raw ?? '').toLowerCase();
  if (s === 'open') return 'open';
  if (s === 'connecting') return 'connecting';
  if (s === 'close' || s === 'closed') return 'close';
  return raw ? 'unknown' : 'disconnected';
}

async function connectionOf(name: string): Promise<EvolutionSlot> {
  try {
    const { ok, status, body } = await evoFetch(`/instance/connectionState/${encodeURIComponent(name)}`);
    if (!ok) {
      return { name, state: 'disconnected', detail: formatEvoError(body, status) };
    }
    const instance = (body as { instance?: { state?: string; ownerJid?: string; owner?: string } }).instance;
    const owner = instance?.ownerJid || instance?.owner;
    return { name, state: mapState(instance?.state), owner };
  } catch (err) {
    return { name, state: 'disconnected', detail: (err as Error).message };
  }
}

export async function evolutionStatus(): Promise<EvolutionStatus> {
  const cfg = await getEvolutionConfig();
  if (!isEvolutionConfigured(cfg)) {
    return { configured: false, instances: [], openCount: 0, state: 'disconnected' };
  }
  const names = instanceNames(cfg);
  const instances = await Promise.all(names.map(connectionOf));
  const open = instances.filter((i) => i.state === 'open');
  const first = instances[0];
  return {
    configured: true,
    instances,
    openCount: open.length,
    state: first?.state ?? 'disconnected',
    instance: first?.name,
    detail: first?.detail,
  };
}

export async function evolutionAddInstance(rawName?: string): Promise<EvolutionStatus> {
  const cfg = await getEvolutionConfig();
  if (!isEvolutionConfigured(cfg)) throw new Error('Evolution API nao configurada');
  const names = instanceNames(cfg);
  if (names.length >= MAX_INSTANCES) throw new Error(`no maximo ${MAX_INSTANCES} numeros`);
  const base = slugInstance(rawName || '') || `crm-${names.length + 1}`;
  let name = base;
  let n = 2;
  while (names.includes(name)) {
    name = `${base}-${n++}`.slice(0, 32);
  }
  await setEvolutionConfig({ instances: [...names, name] });
  return evolutionStatus();
}

export async function evolutionRemoveInstance(name: string): Promise<EvolutionStatus> {
  const cfg = await getEvolutionConfig();
  const names = instanceNames(cfg).filter((n) => n !== name);
  await evoFetch(`/instance/logout/${encodeURIComponent(name)}`, { method: 'DELETE' }).catch(() => undefined);
  await evoFetch(`/instance/delete/${encodeURIComponent(name)}`, { method: 'DELETE' }).catch(() => undefined);
  await setEvolutionConfig({ instances: names, instance: names[0] });
  return evolutionStatus();
}

export async function evolutionConnect(instanceName?: string): Promise<EvolutionStatus> {
  const cfg = await getEvolutionConfig();
  if (!isEvolutionConfigured(cfg)) throw new Error('Evolution API nao configurada');
  let names = instanceNames(cfg);
  const name = slugInstance(instanceName || names[0] || '');
  if (!name) throw new Error('informe o nome da instancia');
  if (!names.includes(name)) {
    if (names.length >= MAX_INSTANCES) throw new Error(`no maximo ${MAX_INSTANCES} numeros`);
    names = [...names, name];
    await setEvolutionConfig({ instances: names });
  }

  const created = await evoFetch('/instance/create', {
    method: 'POST',
    body: JSON.stringify({
      instanceName: name,
      qrcode: true,
      integration: 'WHATSAPP-BAILEYS',
    }),
  });
  if (!created.ok && created.status !== 403 && created.status !== 409) {
    const msg = formatEvoError(created.body, created.status);
    if (!/already|exist|já existe|ja existe/i.test(msg)) {
      logger.warn({ msg, status: created.status, name }, 'evolution create instancia');
    }
  }

  const conn = await evoFetch(`/instance/connect/${encodeURIComponent(name)}`);
  if (!conn.ok) throw new Error(formatEvoError(conn.body, conn.status));
  const payload = conn.body as { base64?: string; qrcode?: { base64?: string } };
  const qr = payload.base64 || payload.qrcode?.base64 || null;
  const st = await evolutionStatus();
  return {
    ...st,
    qr,
    instance: name,
    instances: st.instances.map((slot) => (slot.name === name ? { ...slot, qr } : slot)),
  };
}

export async function evolutionLogout(instanceName?: string): Promise<void> {
  const cfg = await getEvolutionConfig();
  if (!isEvolutionConfigured(cfg)) throw new Error('Evolution API nao configurada');
  const name = instanceName || instanceNames(cfg)[0];
  if (!name) throw new Error('nenhuma instancia');
  await evoFetch(`/instance/logout/${encodeURIComponent(name)}`, { method: 'DELETE' });
}

export type EvolutionGroup = {
  id: string;
  name: string;
  size?: number;
};

type GroupCacheEntry = {
  groups: EvolutionGroup[];
  updatedAt: string;
  refreshing: boolean;
  error?: string;
  source?: 'cache' | 'chats' | 'live';
};

const groupMemCache = new Map<string, GroupCacheEntry>();
const groupRefreshLocks = new Set<string>();

function asGroupArray(body: unknown): unknown[] {
  if (Array.isArray(body)) return body;
  if (!body || typeof body !== 'object') return [];
  const o = body as Record<string, unknown>;
  for (const key of ['groups', 'data', 'response', 'chats', 'records']) {
    if (Array.isArray(o[key])) return o[key] as unknown[];
  }
  return [];
}

function participantPhone(raw: unknown): string | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    if (raw.includes('@lid') || raw.includes('@g.us')) return null;
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 8) return null;
    try {
      return normalizeWaDigits(digits);
    } catch {
      return null;
    }
  }
  if (typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  const candidates = [p.phoneNumber, p.number, p.jid, p.id, p.participant];
  for (const c of candidates) {
    const phone = participantPhone(c);
    if (phone) return phone;
  }
  return null;
}

function mapGroupRow(row: unknown): EvolutionGroup | null {
  if (!row || typeof row !== 'object') return null;
  const g = row as Record<string, unknown>;
  const id = String(g.id ?? g.groupJid ?? g.jid ?? g.remoteJid ?? '').trim();
  if (!id.includes('@g.us')) return null;
  const name = String(g.subject ?? g.name ?? g.pushName ?? g.notify ?? id).trim() || id;
  const participants = Array.isArray(g.participants) ? g.participants : undefined;
  const size =
    typeof g.size === 'number'
      ? g.size
      : typeof g.participantsCount === 'number'
        ? g.participantsCount
        : participants?.length;
  return { id, name, size };
}

function mergeGroups(base: EvolutionGroup[], extra: EvolutionGroup[]): EvolutionGroup[] {
  const map = new Map<string, EvolutionGroup>();
  for (const g of [...base, ...extra]) {
    const prev = map.get(g.id);
    if (!prev) {
      map.set(g.id, g);
      continue;
    }
    map.set(g.id, {
      id: g.id,
      name: g.name && g.name !== g.id ? g.name : prev.name,
      size: g.size ?? prev.size,
    });
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

async function resolveOpenInstance(preferred?: string): Promise<string> {
  return pickOpenInstance(preferred);
}

async function readPersistedGroups(instance: string): Promise<GroupCacheEntry | null> {
  const store = await getSetting<EvolutionGroupsCacheStore>('evolution_groups_cache');
  const row = store?.byInstance?.[instance];
  if (!row?.groups?.length) return null;
  return {
    groups: row.groups,
    updatedAt: row.updatedAt,
    refreshing: false,
    source: 'cache',
  };
}

async function writePersistedGroups(instance: string, groups: EvolutionGroup[]) {
  const store = (await getSetting<EvolutionGroupsCacheStore>('evolution_groups_cache')) ?? { byInstance: {} };
  store.byInstance = store.byInstance ?? {};
  store.byInstance[instance] = { groups, updatedAt: new Date().toISOString() };
  await setSetting('evolution_groups_cache', store);
}

function publishGroups(
  instance: string,
  groups: EvolutionGroup[],
  patch: Partial<GroupCacheEntry> = {},
): GroupCacheEntry {
  const prev = groupMemCache.get(instance);
  const next: GroupCacheEntry = {
    groups,
    updatedAt: new Date().toISOString(),
    refreshing: Boolean(patch.refreshing ?? prev?.refreshing),
    error: patch.error,
    source: patch.source ?? prev?.source,
  };
  groupMemCache.set(instance, next);
  return next;
}

async function fetchGroupsFromChats(instance: string): Promise<EvolutionGroup[]> {
  const attempts: Array<() => Promise<{ ok: boolean; status: number; body: unknown }>> = [
    () =>
      evoFetch(`/chat/findChats/${encodeURIComponent(instance)}`, {
        method: 'POST',
        body: JSON.stringify({}),
        timeoutMs: 20_000,
      }),
    () => evoFetch(`/chat/findChats/${encodeURIComponent(instance)}`, { timeoutMs: 20_000 }),
  ];
  for (const run of attempts) {
    const res = await run().catch(() => ({ ok: false, status: 0, body: {} }));
    if (!res.ok) continue;
    const groups = asGroupArray(res.body)
      .map(mapGroupRow)
      .filter((g): g is EvolutionGroup => Boolean(g));
    if (groups.length > 0) return mergeGroups([], groups);
  }
  return [];
}

async function fetchGroupsLive(instance: string): Promise<EvolutionGroup[]> {
  const { ok, status, body } = await evoFetch(
    `/group/fetchAllGroups/${encodeURIComponent(instance)}?getParticipants=false`,
    { timeoutMs: 90_000 },
  );
  if (!ok) throw new Error(formatEvoError(body, status));
  return mergeGroups(
    [],
    asGroupArray(body)
      .map(mapGroupRow)
      .filter((g): g is EvolutionGroup => Boolean(g)),
  );
}

async function runGroupRefresh(instance: string) {
  if (groupRefreshLocks.has(instance)) return;
  groupRefreshLocks.add(instance);
  const prev = groupMemCache.get(instance);
  publishGroups(instance, prev?.groups ?? [], { refreshing: true, error: undefined, source: prev?.source });

  try {
    const fromChats = await fetchGroupsFromChats(instance);
    if (fromChats.length > 0) {
      const merged = mergeGroups(prev?.groups ?? [], fromChats);
      publishGroups(instance, merged, { refreshing: true, source: 'chats', error: undefined });
      await writePersistedGroups(instance, merged).catch(() => undefined);
      logger.info({ instance, count: merged.length, via: 'chats' }, 'evolution groups (chats)');
    }

    try {
      const live = await fetchGroupsLive(instance);
      const merged = mergeGroups(groupMemCache.get(instance)?.groups ?? [], live);
      publishGroups(instance, merged, { refreshing: false, source: 'live', error: undefined });
      await writePersistedGroups(instance, merged).catch(() => undefined);
      logger.info({ instance, count: merged.length, via: 'live' }, 'evolution groups (live)');
    } catch (err) {
      const cur = groupMemCache.get(instance);
      if ((cur?.groups.length ?? 0) === 0) throw err;
      publishGroups(instance, cur!.groups, {
        refreshing: false,
        source: cur?.source,
        error: (err as Error).message,
      });
      logger.warn({ instance, err: (err as Error).message }, 'evolution fetchAllGroups falhou; mantendo cache');
    }
  } catch (err) {
    const cur = groupMemCache.get(instance);
    publishGroups(instance, cur?.groups ?? [], {
      refreshing: false,
      source: cur?.source,
      error: (err as Error).message,
    });
    logger.warn({ instance, err: (err as Error).message }, 'evolution groups refresh falhou');
  } finally {
    groupRefreshLocks.delete(instance);
    const cur = groupMemCache.get(instance);
    if (cur) publishGroups(instance, cur.groups, { ...cur, refreshing: false });
  }
}

export async function evolutionListGroups(
  instanceName?: string,
  opts?: { refresh?: boolean },
): Promise<{
  instance: string;
  groups: EvolutionGroup[];
  refreshing: boolean;
  cachedAt?: string;
  source?: string;
  error?: string;
}> {
  const instance = await resolveOpenInstance(instanceName);
  let cached = groupMemCache.get(instance);
  if (!cached) {
    const persisted = await readPersistedGroups(instance);
    if (persisted) {
      cached = publishGroups(instance, persisted.groups, {
        refreshing: false,
        source: 'cache',
      });
      // preserve persisted timestamp
      groupMemCache.set(instance, { ...cached, updatedAt: persisted.updatedAt });
      cached = groupMemCache.get(instance);
    }
  }

  const shouldRefresh =
    opts?.refresh ||
    !cached ||
    cached.groups.length === 0 ||
    groupRefreshLocks.has(instance) ||
    Date.now() - new Date(cached.updatedAt).getTime() > 5 * 60_000;

  if (shouldRefresh) void runGroupRefresh(instance);

  const cur = groupMemCache.get(instance);
  return {
    instance,
    groups: cur?.groups ?? [],
    refreshing: groupRefreshLocks.has(instance) || Boolean(cur?.refreshing),
    cachedAt: cur?.updatedAt,
    source: cur?.source,
    error: cur?.error,
  };
}

export async function evolutionExtractGroupContacts(
  groupJid: string,
  instanceName?: string,
): Promise<{
  instance: string;
  groupId: string;
  groupName: string;
  numbers: string[];
  skipped: number;
}> {
  const jid = groupJid.trim();
  if (!jid.includes('@g.us')) throw new Error('informe o ID do grupo (@g.us)');
  const instance = await resolveOpenInstance(instanceName);

  let groupName =
    groupMemCache.get(instance)?.groups.find((g) => g.id === jid)?.name ||
    (await readPersistedGroups(instance))?.groups.find((g) => g.id === jid)?.name ||
    jid;
  let participants: unknown[] = [];

  const info = await evoFetch(
    `/group/findGroupInfos/${encodeURIComponent(instance)}?groupJid=${encodeURIComponent(jid)}`,
    { timeoutMs: 45_000 },
  );
  if (info.ok && info.body && typeof info.body === 'object') {
    const g = info.body as Record<string, unknown>;
    const nested = (g.data ?? g.group ?? g) as Record<string, unknown>;
    groupName = String(nested.subject ?? nested.name ?? groupName);
    if (Array.isArray(nested.participants)) participants = nested.participants;
  }

  if (participants.length === 0) {
    const parts = await evoFetch(
      `/group/participants/${encodeURIComponent(instance)}?groupJid=${encodeURIComponent(jid)}`,
      { timeoutMs: 45_000 },
    );
    if (parts.ok) {
      const body = parts.body as Record<string, unknown> | unknown[];
      if (Array.isArray(body)) participants = body;
      else if (body && typeof body === 'object') {
        const o = body as Record<string, unknown>;
        if (Array.isArray(o.participants)) participants = o.participants;
        else if (Array.isArray(o.data)) participants = o.data;
      }
    }
  }

  // ultimo recurso: so este grupo via fetchAll (raro; lento)
  if (participants.length === 0) {
    const withParts = await evoFetch(
      `/group/fetchAllGroups/${encodeURIComponent(instance)}?getParticipants=true`,
      { timeoutMs: 60_000 },
    );
    if (withParts.ok) {
      const rows = asGroupArray(withParts.body);
      const match = rows.find((row) => mapGroupRow(row)?.id === jid) as Record<string, unknown> | undefined;
      if (match) {
        groupName = String(match.subject ?? match.name ?? groupName);
        if (Array.isArray(match.participants)) participants = match.participants;
      }
    }
  }

  if (participants.length === 0) {
    throw new Error('nao foi possivel ler os participantes deste grupo');
  }

  const seen = new Set<string>();
  const numbers: string[] = [];
  let skipped = 0;
  for (const p of participants) {
    const phone = participantPhone(p);
    if (!phone) {
      skipped++;
      continue;
    }
    if (seen.has(phone)) continue;
    seen.add(phone);
    numbers.push(phone);
  }
  numbers.sort();
  return { instance, groupId: jid, groupName, numbers, skipped };
}

async function evoSendText(instance: string, to: string, text: string, delayMs: number) {
  const { ok, status, body } = await evoFetch(`/message/sendText/${encodeURIComponent(instance)}`, {
    method: 'POST',
    body: JSON.stringify({ number: to, text, delay: Math.round(delayMs) }),
  });
  if (!ok) throw new Error(formatEvoError(body, status));
}

async function evoSendImage(instance: string, to: string, image: WaImage, caption: string, delayMs: number) {
  const ext = image.mimetype.includes('png') ? 'png' : image.mimetype.includes('webp') ? 'webp' : 'jpg';
  const { ok, status, body } = await evoFetch(`/message/sendMedia/${encodeURIComponent(instance)}`, {
    method: 'POST',
    body: JSON.stringify({
      number: to,
      mediatype: 'image',
      mimetype: image.mimetype,
      caption: caption || undefined,
      media: image.buffer.toString('base64'),
      fileName: `image.${ext}`,
      delay: Math.round(delayMs),
    }),
  });
  if (!ok) throw new Error(formatEvoError(body, status));
}

let roundRobin = 0;
async function pickOpenInstance(preferred?: string): Promise<string> {
  const st = await evolutionStatus();
  const open = st.instances.filter((i) => i.state === 'open').map((i) => i.name);
  if (open.length === 0) throw new Error('nenhum numero Evolution conectado');
  if (preferred && open.includes(preferred)) return preferred;
  const name = open[roundRobin % open.length]!;
  roundRobin++;
  return name;
}

export async function evolutionSendToNumber(
  phone: string,
  text: string,
  opts?: { image?: WaImage; button?: WaCtaButton; instance?: string },
) {
  const instance = await pickOpenInstance(opts?.instance);
  const to = normalizeWaDigits(phone);
  const parts = splitMessageParts(text.trim());
  const buttonLine = opts?.button ? `${opts.button.label}: ${opts.button.url}` : '';
  if (buttonLine) {
    if (parts.length === 0) parts.push(buttonLine);
    else if (Math.random() < 0.45) parts[parts.length - 1] = `${parts[parts.length - 1]}\n\n${buttonLine}`;
    else parts.push(buttonLine);
  }
  if (parts.length === 0 && opts?.image) {
    await evoSendImage(instance, to, opts.image, '', typingDelay('', true));
    return instance;
  }
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    const image = i === 0 ? opts?.image : undefined;
    const wait = typingDelay(part, Boolean(image));
    if (image) await evoSendImage(instance, to, image, part, wait);
    else await evoSendText(instance, to, part, wait);
    if (i < parts.length - 1) await delay(1100 + Math.random() * 2400);
  }
  return instance;
}

type EvoJobItem = {
  to: string;
  status: 'pending' | 'sent' | 'error' | 'skipped';
  error?: string;
  via?: string;
};
export type EvolutionBroadcastJob = {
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
  senders: string[];
  startedAt: string;
  finishedAt?: string;
  current?: string;
  items: EvoJobItem[];
};

const BROADCAST_MAX = 200;
let evoJob: EvolutionBroadcastJob | null = null;
let evoCancel = false;

export function evolutionBroadcastStatus(): EvolutionBroadcastJob | null {
  return evoJob;
}

export function evolutionCancelBroadcast(): EvolutionBroadcastJob | null {
  if (evoJob?.status === 'running') evoCancel = true;
  return evoJob;
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

async function persistJob(job: EvolutionBroadcastJob) {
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
    logger.warn({ err: (err as Error).message, jobId: job.id }, 'evolution persist job falhou');
  }
}

export async function evolutionStartBroadcast(opts: {
  numbers: string[];
  texts: string[];
  delayMinSec?: number;
  delayMaxSec?: number;
  image?: WaImage;
  button?: WaCtaButton;
}): Promise<EvolutionBroadcastJob> {
  const st = await evolutionStatus();
  const senders = st.instances.filter((i) => i.state === 'open').map((i) => i.name);
  if (senders.length === 0) throw new Error('nenhum numero Evolution conectado');
  if (evoJob?.status === 'running') throw new Error('ja existe um disparo Evolution em andamento');

  const texts = [...new Set(opts.texts.map((t) => t.trim()).filter(Boolean))];
  if (texts.length === 0 && !opts.image) throw new Error('informe a mensagem e/ou a imagem');
  if (texts.length > 0 && texts.length < 3) {
    throw new Error('preencha pelo menos 3 textos diferentes (o ideal sao 5)');
  }

  const unique = parseWaNumberList(opts.numbers.join('\n'));
  if (unique.length === 0) throw new Error('nenhum numero valido na lista');
  if (unique.length > BROADCAST_MAX) throw new Error(`no maximo ${BROADCAST_MAX} numeros por disparo`);

  const alreadyRows = await prisma.waBroadcastSend.findMany({
    where: { to: { in: unique }, status: 'sent' },
    distinct: ['to'],
    select: { to: true },
  });
  const already = new Set(alreadyRows.map((r) => r.to));
  const fresh = unique.filter((n) => !already.has(n));
  const skippedAlready = unique.length - fresh.length;
  if (fresh.length === 0) throw new Error(`todos os ${unique.length} numeros desta lista ja receberam disparo`);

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

  const job: EvolutionBroadcastJob = {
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
    senders,
    startedAt: row.startedAt.toISOString(),
    items: ordered.map((to) => ({ to, status: 'pending' })),
  };
  evoJob = job;
  evoCancel = false;
  void runEvoBroadcast(job, texts.length > 0 ? texts : [''], opts.image, opts.button, senders);
  return job;
}

async function runEvoBroadcast(
  job: EvolutionBroadcastJob,
  texts: string[],
  image: WaImage | undefined,
  button: WaCtaButton | undefined,
  senders: string[],
) {
  logger.info({ total: job.total, senders, via: 'evolution' }, 'evolution broadcast iniciado');
  const queues: EvoJobItem[][] = senders.map(() => []);
  for (let i = 0; i < job.items.length; i++) {
    queues[i % senders.length]!.push(job.items[i]!);
  }

  let variantIdx = 0;
  const nextCaption = () => {
    if (texts.length === 0) return '';
    const caption = varyWaMessage(texts[variantIdx % texts.length]!);
    variantIdx++;
    return caption;
  };

  const worker = async (instance: string, queue: EvoJobItem[]) => {
    for (let i = 0; i < queue.length; i++) {
      const item = queue[i]!;
      if (evoCancel) {
        item.status = 'skipped';
        continue;
      }
      job.current = `${instance} → ${item.to}`;
      const caption = nextCaption();
      try {
        const via = await evolutionSendToNumber(item.to, caption, { image, button, instance });
        item.status = 'sent';
        item.via = via;
        job.sent++;
      } catch (err) {
        item.status = 'error';
        item.via = instance;
        item.error = (err as Error).message;
        job.failed++;
        logger.warn({ to: item.to, instance, err: item.error }, 'evolution broadcast item falhou');
      }
      try {
        await prisma.waBroadcastSend.create({
          data: {
            jobId: job.id,
            to: item.to,
            status: item.status,
            error: item.error,
            preview: `${instance}: ${caption}`.slice(0, 180) || null,
          },
        });
      } catch (err) {
        logger.warn({ err: (err as Error).message }, 'evolution persist send falhou');
      }
      await persistJob(job);
      if (evoCancel || i === queue.length - 1) continue;
      await delay((job.delayMinSec + Math.random() * (job.delayMaxSec - job.delayMinSec)) * 1000);
    }
  };

  await Promise.all(senders.map((inst, idx) => worker(inst, queues[idx]!)));
  job.current = undefined;
  job.finishedAt = new Date().toISOString();
  job.status = evoCancel ? 'cancelled' : 'done';
  await persistJob(job);
  logger.info({ sent: job.sent, failed: job.failed, status: job.status }, 'evolution broadcast finalizado');
}
