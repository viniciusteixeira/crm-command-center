import type { AlertRule } from '@prisma/client';
import { prisma } from '../../db/prisma';
import { logger } from '../../config/logger';
import type { EvaluatedAlert } from '../rules/engine';
import { ruleConfigSchema, alertCaseVersion } from '@crm/shared';
import { enqueueRuleNotifications } from './notifyEnqueue';
import { isSameCaseVersion, loadLastCaseVersions } from './dedup';

/**
 * Persiste os alertas avaliados, respeitando dedup por versao do caso, grava
 * evento "created" e enfileira a notificacao.
 */
export async function persistEvaluatedAlerts(
  rule: AlertRule,
  evaluated: EvaluatedAlert[],
  brand?: string,
  opts?: { skipDedup?: boolean },
): Promise<{ created: number; deduped: number; notified: number }> {
  const config = ruleConfigSchema.parse(rule.config ?? {});
  const windowSec = (config.dedupWindowMin ?? 45) * 60;
  let created = 0;
  let deduped = 0;
  const createdRefs: { id: string; severity: string }[] = [];
  const lastVersions = opts?.skipDedup
    ? new Map<string, string>()
    : await loadLastCaseVersions(rule, brand, evaluated);

  for (const ev of evaluated) {
    if (!opts?.skipDedup && isSameCaseVersion(lastVersions, ev.dedupKey, ev.payload)) {
      deduped++;
      continue;
    }

    const alert = await prisma.alert.create({
      data: {
        alertType: ev.payload.alertType,
        severity: ev.payload.severity,
        ruleId: rule.id,
        status: 'open',
        title: ev.title,
        payload: ev.payload as object,
        dedupKey: ev.dedupKey,
        entityId: ev.entityId,
        brand: brand ?? rule.brandScope,
        events: { create: { type: 'created', detail: { evaluator: rule.evaluatorType } } },
      },
    });

    await prisma.alertDedup.upsert({
      where: { dedupKey: ev.dedupKey },
      create: { dedupKey: ev.dedupKey, alertId: alert.id, expiresAt: new Date(Date.now() + windowSec * 1000) },
      update: { alertId: alert.id, expiresAt: new Date(Date.now() + windowSec * 1000) },
    });

    createdRefs.push({ id: alert.id, severity: alert.severity });
    lastVersions.set(ev.dedupKey, alertCaseVersion(ev.payload));
    created++;
  }

  const notified = await enqueueRuleNotifications(rule, createdRefs, config);

  logger.info({ rule: rule.key, created, deduped, notified }, 'alertas processados');
  return { created, deduped, notified };
}
