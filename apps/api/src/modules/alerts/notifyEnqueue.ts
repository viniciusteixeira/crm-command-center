import type { AlertRule } from '@prisma/client';
import { SEVERITY_ORDER, type AlertSeverity, type RuleConfig } from '@crm/shared';
import { notificationQueue } from '../../lib/queues';

interface CreatedAlertRef {
  id: string;
  severity: string;
}

/** Enfileira notificacao individual ou consolidada conforme config da regra. */
export async function enqueueRuleNotifications(
  rule: AlertRule,
  created: CreatedAlertRef[],
  config: RuleConfig,
): Promise<number> {
  if (created.length === 0) return 0;

  const batchMin = config.notifyBatchMin ?? 2;
  const jobOpts = { removeOnComplete: 200, removeOnFail: 200 };

  // Um unico alerta sempre via notify individual (payload completo no DB).
  if (created.length === 1) {
    await notificationQueue.add('notify', { alertId: created[0]!.id }, jobOpts);
    return 1;
  }

  if (created.length < batchMin) {
    for (const a of created) {
      await notificationQueue.add('notify', { alertId: a.id }, jobOpts);
    }
    return created.length;
  }

  const groupBySeverity = config.notifyGroupBySeverity !== false;
  if (!groupBySeverity) {
    await notificationQueue.add(
      'notify-batch',
      { alertIds: created.map((a) => a.id), ruleId: rule.id },
      jobOpts,
    );
    return 1;
  }

  const groups = new Map<string, string[]>();
  for (const a of created) {
    const list = groups.get(a.severity) ?? [];
    list.push(a.id);
    groups.set(a.severity, list);
  }

  const ordered = [...groups.entries()].sort(
    (a, b) => (SEVERITY_ORDER[b[0] as AlertSeverity] ?? 0) - (SEVERITY_ORDER[a[0] as AlertSeverity] ?? 0),
  );

  for (const [severity, alertIds] of ordered) {
    await notificationQueue.add('notify-batch', { alertIds, ruleId: rule.id, severity }, jobOpts);
  }
  return ordered.length;
}
