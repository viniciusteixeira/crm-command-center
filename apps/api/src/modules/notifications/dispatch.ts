import type { AlertPayload, AlertSeverity, RuleConfig } from '@crm/shared';
import { SEVERITY_ORDER } from '@crm/shared';
import { prisma } from '../../db/prisma';
import { summarizeAlert } from '../claude/service';
import { sendToChannel, type BatchNotifyItem, type NotifyRouting, formatBatchPlayerLines } from './notifiers';
import { logger } from '../../config/logger';

async function resolveChannels(ruleChannelIds: string[]) {
  return ruleChannelIds.length > 0
    ? await prisma.channel.findMany({ where: { id: { in: ruleChannelIds }, enabled: true } })
    : await prisma.channel.findMany({ where: { enabled: true } });
}

function routingForChannel(rule: { config: unknown } | null | undefined, channelId: string): NotifyRouting | undefined {
  const routing = (rule?.config as RuleConfig | undefined)?.channelRouting?.[channelId];
  if (!routing) return undefined;
  const out: NotifyRouting = {};
  if (routing.groupId) out.groupId = routing.groupId;
  if (routing.chatId) out.chatId = routing.chatId;
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Notifica um alerta: gera o resumo (Claude) e envia aos canais.
 * Canais da regra tem prioridade; se a regra nao define canais, usa todos os
 * canais ativos (habilitados).
 */
export async function notifyAlert(alertId: string): Promise<void> {
  const alert = await prisma.alert.findUnique({ where: { id: alertId }, include: { rule: true } });
  if (!alert) return;

  const payload = alert.payload as AlertPayload;
  const summary = alert.summaryAi || (await summarizeAlert(payload));
  if (!alert.summaryAi) await prisma.alert.update({ where: { id: alert.id }, data: { summaryAi: summary } });

  const channels = await resolveChannels(alert.rule?.channelIds ?? []);

  if (channels.length === 0) {
    await prisma.alertEvent.create({
      data: { alertId: alert.id, type: 'notified', detail: { skipped: 'sem canais ativos' } },
    });
    return;
  }

  for (const channel of channels) {
    const res = await sendToChannel(channel, {
      alert: { ...alert, payload },
      summary,
      routing: routingForChannel(alert.rule, channel.id),
    });
    await prisma.alertEvent.create({
      data: {
        alertId: alert.id,
        type: res.ok ? 'notified' : 'error',
        channel: channel.type,
        detail: { channelId: channel.id, detail: res.detail ?? null },
      },
    });
    logger.info({ alert: alert.id, channel: channel.type, ok: res.ok }, 'notificacao enviada');
  }
}

const SEVERITY_PT: Record<string, string> = {
  info: 'informativo',
  warning: 'atencao',
  high: 'alta',
  critical: 'critico',
};

function maxSeverity(severities: string[]): AlertSeverity {
  let best: AlertSeverity = 'info';
  let order = -1;
  for (const s of severities) {
    const o = SEVERITY_ORDER[s as AlertSeverity] ?? 0;
    if (o > order) {
      order = o;
      best = s as AlertSeverity;
    }
  }
  return best;
}

function alertLineItem(title: string, payload: AlertPayload, entityId?: string | null): BatchNotifyItem {
  return {
    title,
    severity: payload.severity,
    userId: payload.userId ?? entityId ?? undefined,
    metric: payload.metric,
    currentValue: payload.currentValue,
  };
}

/**
 * Notificacao consolidada: varios alertas da mesma execucao em um unico envio
 * (opcionalmente filtrados por severidade).
 */
export async function notifyAlertBatch(
  alertIds: string[],
  opts?: { ruleId?: string; severity?: string },
): Promise<void> {
  if (alertIds.length === 0) return;

  const alerts = await prisma.alert.findMany({
    where: { id: { in: alertIds } },
    include: { rule: true },
    orderBy: { createdAt: 'asc' },
  });
  if (alerts.length === 0) return;

  const rule = alerts[0]!.rule;
  const ruleName = rule?.name ?? alerts[0]!.alertType;
  const brand = alerts[0]!.brand;
  const payloads = alerts.map((a) => a.payload as AlertPayload);

  const batchItems: BatchNotifyItem[] = alerts.map((a) =>
    alertLineItem(a.title, a.payload as AlertPayload, a.entityId),
  );

  const summary =
    alerts.length === 1
      ? alerts[0]!.summaryAi || (await summarizeAlert(payloads[0]!))
      : formatBatchPlayerLines(batchItems);

  const representativeSeverity = (opts?.severity ?? maxSeverity(alerts.map((a) => a.severity))) as AlertSeverity;
  const sevPt = SEVERITY_PT[representativeSeverity] ?? representativeSeverity;
  const title = opts?.severity
    ? `${ruleName} — ${alerts.length} alerta(s) (${sevPt})`
    : `${ruleName} — ${alerts.length} alerta(s) consolidado(s)`;

  const channels = await resolveChannels(rule?.channelIds ?? []);

  if (channels.length === 0) {
    for (const alert of alerts) {
      await prisma.alertEvent.create({
        data: { alertId: alert.id, type: 'notified', detail: { skipped: 'sem canais ativos', batched: true } },
      });
    }
    return;
  }

  const representativePayload: AlertPayload = {
    ...payloads[0]!,
    severity: representativeSeverity,
    brand: brand ?? payloads[0]?.brand,
  };

  for (const channel of channels) {
    const res = await sendToChannel(channel, {
      alert: {
        id: alerts[0]!.id,
        alertType: alerts[0]!.alertType,
        severity: representativeSeverity,
        title,
        brand,
        payload: representativePayload,
      },
      summary,
      batchItems,
      routing: routingForChannel(rule, channel.id),
    });

    for (const alert of alerts) {
      await prisma.alertEvent.create({
        data: {
          alertId: alert.id,
          type: res.ok ? 'notified' : 'error',
          channel: channel.type,
          detail: {
            channelId: channel.id,
            batched: true,
            batchSize: alerts.length,
            severity: opts?.severity ?? null,
            detail: res.detail ?? null,
          },
        },
      });
    }
    logger.info(
      { rule: rule?.key, batch: alerts.length, severity: opts?.severity, channel: channel.type, ok: res.ok },
      'notificacao consolidada enviada',
    );
  }
}
