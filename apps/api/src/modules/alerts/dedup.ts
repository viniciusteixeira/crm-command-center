import type { AlertPayload } from '@crm/shared';
import { alertCaseVersion } from '@crm/shared';
import type { AlertRule } from '@prisma/client';
import { prisma } from '../../db/prisma';
import type { EvaluatedAlert } from '../rules/engine';

function payloadFromDb(raw: unknown): AlertPayload {
  return raw as AlertPayload;
}

/**
 * Carrega a ultima versao conhecida de cada caso.
 * Busca por dedupKey estavel e, em fallback, por alertType + entityId + brand
 * (cobre alertas antigos com chave legada ou brand inconsistente).
 */
export async function loadLastCaseVersions(
  rule: Pick<AlertRule, 'alertType' | 'brandScope'>,
  brand: string | undefined,
  evaluated: EvaluatedAlert[],
): Promise<Map<string, string>> {
  if (evaluated.length === 0) return new Map();

  const resolvedBrand = brand ?? rule.brandScope ?? 'brand_a';
  const dedupKeys = [...new Set(evaluated.map((e) => e.dedupKey))];
  const entityIds = [...new Set(evaluated.map((e) => e.entityId).filter(Boolean))] as string[];

  const rows = await prisma.alert.findMany({
    where: {
      alertType: rule.alertType,
      OR: [
        { dedupKey: { in: dedupKeys } },
        ...(entityIds.length ? [{ entityId: { in: entityIds }, brand: resolvedBrand }] : []),
      ],
    },
    orderBy: { createdAt: 'desc' },
    select: { dedupKey: true, entityId: true, payload: true },
  });

  const byDedupKey = new Map<string, string>();
  const byEntityId = new Map<string, string>();

  for (const row of rows) {
    const version = alertCaseVersion(payloadFromDb(row.payload));
    if (!byDedupKey.has(row.dedupKey)) byDedupKey.set(row.dedupKey, version);
    if (row.entityId && !byEntityId.has(row.entityId)) byEntityId.set(row.entityId, version);
  }

  const result = new Map<string, string>();
  for (const ev of evaluated) {
    const version =
      byDedupKey.get(ev.dedupKey) ?? (ev.entityId ? byEntityId.get(ev.entityId) : undefined);
    if (version !== undefined) result.set(ev.dedupKey, version);
  }
  return result;
}

/** Mesmo caso + mesma versao (valor/severidade/etc.) => nao gera alerta de novo. */
export function isSameCaseVersion(
  lastVersions: Map<string, string>,
  dedupKey: string,
  payload: AlertPayload,
): boolean {
  const last = lastVersions.get(dedupKey);
  if (last === undefined) return false;
  return last === alertCaseVersion(payload);
}
