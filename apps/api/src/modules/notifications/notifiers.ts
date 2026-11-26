import nodemailer from 'nodemailer';
import type { Alert, Channel } from '@prisma/client';
import type { AlertPayload, ChannelType } from '@crm/shared';
import { formatAlertValue, metricLabel, isHourlyIndicatorMetric } from '@crm/shared';
import { decryptJson } from '../../lib/crypto';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { getSetting, type SmtpSettings, type WhatsappSettings } from '../settings/service';

export interface NotifyRouting {
  groupId?: string;
  chatId?: string;
}

export interface NotifyInput {
  alert: Pick<Alert, 'id' | 'alertType' | 'severity' | 'title' | 'brand'> & { payload: AlertPayload };
  summary: string;
  /** Itens do digest consolidado (quando varios alertas num unico envio). */
  batchItems?: BatchNotifyItem[];
  /** Sobrescreve grupo/chat definido no canal (roteamento por regra). */
  routing?: NotifyRouting;
}

export interface BatchNotifyItem {
  title: string;
  severity: string;
  userId?: string;
  metric?: string;
  currentValue?: number;
}

/** Lista estruturada para canais — um jogador por linha. */
export function formatBatchPlayerLines(items: BatchNotifyItem[], max = 25): string {
  if (items.length === 0) return '';
  const lines = items.slice(0, max).map((it) => {
    const id = it.userId ?? '—';
    const val = it.currentValue !== undefined ? formatAlertValue(it.metric, it.currentValue) : '—';
    return `${id}  ${metricLabel(it.metric)}: ${val}`;
  });
  const extra = items.length > max ? `\n... e mais ${items.length - max}` : '';
  return lines.join('\n') + extra;
}

function alertHeader(title: string, severity: string): string {
  const sev = SEVERITY_PT[severity] ?? severity;
  if (new RegExp(`\\(${sev}\\)`, 'i').test(title)) return title;
  const name = title.includes(':') ? title.split(':')[0]!.trim() : title;
  return `${name} (${sev})`;
}

function formatBodyFromBatchItem(item: BatchNotifyItem): string {
  const lines: string[] = [];
  if (item.userId) lines.push(`Jogador: ${item.userId}`);
  if (item.currentValue !== undefined) {
    lines.push(`${metricLabel(item.metric)}: ${formatAlertValue(item.metric, item.currentValue)}`);
  } else if (item.metric) {
    lines.push(`Metrica: ${metricLabel(item.metric)}`);
  }
  return lines.join('\n');
}

function resolveMessageBody(input: NotifyInput): string {
  const fromPayload = formatSingleAlertBody(input.alert.payload);
  if (fromPayload.trim()) return fromPayload;
  const item = input.batchItems?.[0];
  if (item) {
    const fromItem = formatBodyFromBatchItem(item);
    if (fromItem.trim()) return fromItem;
  }
  return '';
}

/** Corpo estruturado de um alerta — uma informacao por linha. */
export function formatSingleAlertBody(p: AlertPayload): string {
  const lines: string[] = [];
  if (p.userId) lines.push(`Jogador: ${p.userId}`);
  // usa o rotulo amigavel da metrica como nome do valor (ex.: "Net da casa: R$ ...")
  if (p.currentValue !== undefined) lines.push(`${metricLabel(p.metric)}: ${formatAlertValue(p.metric, p.currentValue)}`);
  else if (p.metric) lines.push(`Metrica: ${metricLabel(p.metric)}`);
  if (p.expectedValue !== undefined) lines.push(`Esperado: ${formatAlertValue(p.metric, p.expectedValue)}`);
  if (p.deviationPct !== undefined) lines.push(`Desvio: ${formatAlertValue('deviation_pct', p.deviationPct)}`);
  if (p.mainDriver) {
    const driverLabel = isHourlyIndicatorMetric(p.metric) ? 'Hora analisada' : 'Driver';
    lines.push(`${driverLabel}: ${p.mainDriver}`);
  }
  return lines.join('\n');
}

export interface NotifyResult {
  ok: boolean;
  channel: ChannelType;
  detail?: string;
}

const SEVERITY_EMOJI: Record<string, string> = {
  info: 'ℹ️',
  warning: '⚠️',
  high: '🔶',
  critical: '🚨',
};

const SEVERITY_PT: Record<string, string> = {
  info: 'informativo',
  warning: 'atencao',
  high: 'alta',
  critical: 'critico',
};

// Aberturas variadas (primeira linha). Rotacionadas por contador para que
// envios consecutivos nunca comecem igual.
const OPENERS: Array<(brand: string) => string> = [
  (b) => `Atualizacao de CRM${b}`,
  (b) => `Monitoramento${b}`,
  (b) => `Ponto de atencao${b}`,
  (b) => `Status da operacao${b}`,
  (b) => `Aviso${b}`,
  (b) => `Resumo do alerta${b}`,
  (b) => `Observacao do painel${b}`,
  (b) => `Sinal detectado${b}`,
  (b) => `Novidade no monitoramento${b}`,
  (b) => `Acompanhamento${b}`,
];

let sendSeq = 0;

const SLACK_TELEGRAM_DIVIDER = [
  '---------------------------------- ## ----------------------------------------',
].join('\n');

/**
 * Texto da notificacao com abertura rotativa. Canais usam formato estruturado
 * (uma info por linha) — nunca o resumo corrido da IA.
 */
function plainText(input: NotifyInput): string {
  const { alert, batchItems } = input;
  const brand = alert.brand ? ` (${alert.brand})` : '';

  const seq = sendSeq++;
  const opener = OPENERS[seq % OPENERS.length]!(brand);

  if (batchItems && batchItems.length > 1) {
    const list = formatBatchPlayerLines(batchItems);
    return list ? `${opener}\n${alert.title}\n\n${list}` : `${opener}\n${alert.title}`;
  }

  if (batchItems && batchItems.length === 1) {
    const body = resolveMessageBody(input);
    return body ? `${opener}\n${alert.title}\n\n${body}` : `${opener}\n${alert.title}`;
  }

  const header = alertHeader(alert.title, alert.severity);
  const body = resolveMessageBody(input);
  return body ? `${opener}\n${header}\n\n${body}` : `${opener}\n${header}`;
}

/** Texto final por canal — Slack/Telegram recebem divisor visual antes da mensagem. */
function messageText(input: NotifyInput, channel: ChannelType): string {
  const text = plainText(input);
  if (channel === 'slack' || channel === 'telegram') {
    return `${SLACK_TELEGRAM_DIVIDER}\n${text}`;
  }
  return text;
}

function htmlBody(input: NotifyInput): string {
  const { alert, batchItems } = input;
  const isBatch = batchItems && batchItems.length > 1;
  const emoji = SEVERITY_EMOJI[alert.severity] ?? '•';
  const p = alert.payload;
  const header = alertHeader(alert.title, alert.severity);
  const rows: string[] = [];
  const push = (k: string, v: unknown) => {
    if (v !== undefined && v !== null && v !== '')
      rows.push(`<tr><td style="padding:4px 12px 4px 0;color:#8b95a3">${k}</td><td style="padding:4px 0;color:#e6eaf0;font-weight:600">${v}</td></tr>`);
  };
  push('Tipo', alert.alertType);
  push('Marca', alert.brand);
  if (!isBatch) {
    push('Jogador', p.userId);
    push('Metrica', p.metric ? metricLabel(p.metric) : undefined);
    if (p.currentValue !== undefined) push('Valor', formatAlertValue(p.metric, p.currentValue));
    if (p.expectedValue !== undefined) push('Esperado', formatAlertValue(p.metric, p.expectedValue));
    if (p.deviationPct !== undefined) push('Desvio', formatAlertValue('deviation_pct', p.deviationPct));
    push('Driver', p.mainDriver);
  }
  const details = isBatch
    ? batchTable(batchItems!)
    : `<table style="font-size:13px;border-collapse:collapse">${rows.join('')}</table>`;
  return `
  <div style="font-family:Inter,Arial,sans-serif;background:#0b0e11;padding:24px;color:#e6eaf0">
    <div style="max-width:560px;margin:auto;background:#14181d;border:1px solid #232a33;border-radius:14px;overflow:hidden">
      <div style="padding:16px 20px;border-bottom:1px solid #232a33;font-size:16px;font-weight:700">
        ${emoji} ${header}
      </div>
      <div style="padding:20px">
        ${details}
      </div>
    </div>
  </div>`;
}

function batchTable(items: BatchNotifyItem[]): string {
  const max = 25;
  const rows = items.slice(0, max).map((it) => {
    const id = it.userId ?? '—';
    const val = it.currentValue !== undefined ? formatAlertValue(it.metric, it.currentValue) : '—';
    const metric = metricLabel(it.metric);
    return `<tr><td style="padding:4px 8px;color:#e6eaf0;font-family:monospace">${id}</td><td style="padding:4px 8px;color:#8b95a3">${metric}</td><td style="padding:4px 8px;color:#e6eaf0;font-weight:600">${val}</td></tr>`;
  });
  const extra =
    items.length > max
      ? `<tr><td colspan="3" style="padding:8px;color:#8b95a3;font-size:12px">... e mais ${items.length - max}</td></tr>`
      : '';
  return `<table style="font-size:13px;border-collapse:collapse;width:100%">
    <thead><tr><th style="text-align:left;padding:4px 8px;color:#8b95a3">Jogador</th><th style="text-align:left;padding:4px 8px;color:#8b95a3">Metrica</th><th style="text-align:left;padding:4px 8px;color:#8b95a3">Valor</th></tr></thead>
    <tbody>${rows.join('')}${extra}</tbody></table>`;
}

async function sendEmail(channel: Channel, input: NotifyInput): Promise<NotifyResult> {
  const cfg = decryptJson<Record<string, string>>(channel.configEnc);
  // prioridade: config do canal -> Configuracoes (painel) -> .env
  const s = (await getSetting<SmtpSettings>('smtp')) ?? {};
  const host = cfg.host || s.host || env.SMTP_HOST;
  const port = Number(cfg.port || s.port || env.SMTP_PORT || 1025);
  const user = cfg.user || s.user || env.SMTP_USER;
  const pass = cfg.pass || s.pass || env.SMTP_PASS;
  const fromName = cfg.fromName || s.fromName || env.SMTP_FROM_NAME;
  const fromEmail = cfg.fromEmail || s.fromEmail || env.SMTP_FROM_EMAIL;
  const to = (cfg.to || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!host) return { ok: false, channel: 'email', detail: 'SMTP host nao configurado' };
  if (to.length === 0) return { ok: false, channel: 'email', detail: 'sem destinatarios (campo "to")' };

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: String(cfg.secure || s.secure) === 'true' || port === 465,
    auth: user ? { user, pass: pass ?? '' } : undefined,
  });
  await transporter.sendMail({
    from: `"${fromName}" <${fromEmail}>`,
    to,
    subject: `[${input.alert.severity.toUpperCase()}] ${input.alert.title}`,
    text: plainText(input),
    html: htmlBody(input),
  });
  return { ok: true, channel: 'email' };
}

async function sendSlack(channel: Channel, input: NotifyInput): Promise<NotifyResult> {
  const cfg = decryptJson<Record<string, string>>(channel.configEnc);
  if (!cfg.webhookUrl) return { ok: false, channel: 'slack', detail: 'webhookUrl ausente' };
  const res = await fetch(cfg.webhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: messageText(input, 'slack') }),
  });
  return { ok: res.ok, channel: 'slack', detail: res.ok ? undefined : `HTTP ${res.status}` };
}

async function sendWhatsapp(channel: Channel, input: NotifyInput): Promise<NotifyResult> {
  const cfg = decryptJson<Record<string, string>>(channel.configEnc);
  const to = (cfg.to || '').split(',').map((s) => s.trim()).filter(Boolean);

  // Nao oficial (Baileys): envia para um grupo conectado ao numero, via API interna.
  if (cfg.provider === 'unofficial') {
    // regra > canal > grupo padrao global do WhatsApp
    let groupId = input.routing?.groupId || cfg.groupId;
    if (!groupId) {
      const wa = (await getSetting<WhatsappSettings>('whatsapp')) ?? {};
      groupId = wa.defaultGroupId;
    }
    if (!groupId) return { ok: false, channel: 'whatsapp', detail: 'grupo nao selecionado (defina nas configs do WhatsApp)' };
    const res = await fetch(`http://127.0.0.1:${env.API_PORT}/api/whatsapp/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-token': env.APP_SECRET },
      body: JSON.stringify({ groupId, text: plainText(input) }),
    });
    const body = (await res.json().catch(() => ({}))) as { detail?: string };
    return { ok: res.ok, channel: 'whatsapp', detail: res.ok ? undefined : body.detail || `HTTP ${res.status}` };
  }

  // Provedor generico via apiUrl
  if (cfg.provider === 'generic' && cfg.apiUrl) {
    const res = await fetch(cfg.apiUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}) },
      body: JSON.stringify({ to, message: plainText(input) }),
    });
    return { ok: res.ok, channel: 'whatsapp', detail: res.ok ? undefined : `HTTP ${res.status}` };
  }
  if (!cfg.phoneNumberId || !cfg.token) return { ok: false, channel: 'whatsapp', detail: 'phoneNumberId/token ausente' };
  if (to.length === 0) return { ok: false, channel: 'whatsapp', detail: 'sem destinatarios' };
  let okAll = true;
  let lastDetail: string | undefined;
  for (const number of to) {
    const res = await fetch(`https://graph.facebook.com/v21.0/${cfg.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.token}` },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: number,
        type: 'text',
        text: { body: plainText(input) },
      }),
    });
    if (!res.ok) {
      okAll = false;
      lastDetail = `HTTP ${res.status}`;
    }
  }
  return { ok: okAll, channel: 'whatsapp', detail: lastDetail };
}

async function sendTelegram(channel: Channel, input: NotifyInput): Promise<NotifyResult> {
  const cfg = decryptJson<Record<string, string>>(channel.configEnc);
  const chatId = input.routing?.chatId || cfg.chatId;
  if (!cfg.botToken || !chatId) return { ok: false, channel: 'telegram', detail: 'botToken/chatId ausente' };
  const res = await fetch(`https://api.telegram.org/bot${cfg.botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text: messageText(input, 'telegram') }),
  });
  const body = (await res.json().catch(() => ({}))) as { description?: string };
  return { ok: res.ok, channel: 'telegram', detail: res.ok ? undefined : body.description || `HTTP ${res.status}` };
}

async function sendWebhook(channel: Channel, input: NotifyInput): Promise<NotifyResult> {
  const cfg = decryptJson<Record<string, string>>(channel.configEnc);
  if (!cfg.url) return { ok: false, channel: 'webhook', detail: 'url ausente' };
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}) },
    body: JSON.stringify({
      type: input.alert.alertType,
      severity: input.alert.severity,
      title: input.alert.title,
      brand: input.alert.brand,
      summary: input.summary,
      payload: input.alert.payload,
    }),
  });
  return { ok: res.ok, channel: 'webhook', detail: res.ok ? undefined : `HTTP ${res.status}` };
}

export async function sendToChannel(channel: Channel, input: NotifyInput): Promise<NotifyResult> {
  try {
    switch (channel.type as ChannelType) {
      case 'email':
        return await sendEmail(channel, input);
      case 'slack':
        return await sendSlack(channel, input);
      case 'whatsapp':
        return await sendWhatsapp(channel, input);
      case 'telegram':
        return await sendTelegram(channel, input);
      case 'webhook':
        return await sendWebhook(channel, input);
      default:
        return { ok: false, channel: channel.type as ChannelType, detail: 'tipo desconhecido' };
    }
  } catch (err) {
    logger.error({ channel: channel.type, err: (err as Error).message }, 'falha ao notificar');
    return { ok: false, channel: channel.type as ChannelType, detail: (err as Error).message };
  }
}
