import Anthropic from '@anthropic-ai/sdk';
import type { AlertPayload } from '@crm/shared';
import { formatAlertValue } from '@crm/shared';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { getSetting, type AnthropicSettings } from '../settings/service';

/** Resolve a config da Claude: painel (DB) tem prioridade sobre .env. */
async function resolveClient(): Promise<{ client: Anthropic; model: string } | null> {
  const s = (await getSetting<AnthropicSettings>('anthropic')) ?? {};
  const apiKey = s.apiKey || env.ANTHROPIC_API_KEY;
  const model = s.model || env.CLAUDE_MODEL;
  if (!apiKey) return null;
  return { client: new Anthropic({ apiKey }), model };
}

/** Monta o payload pequeno enviado a Claude (sem PII alem do necessario). */
function smallPayload(p: AlertPayload): Record<string, unknown> {
  return {
    type: p.alertType,
    severity: p.severity,
    brand: p.brand,
    metric: p.metric,
    current: p.currentValue,
    expected: p.expectedValue,
    deviation_pct: p.deviationPct,
    projected_close: p.projectedClose,
    target: p.dailyTarget,
    main_driver: p.mainDriver,
    user_id: p.userId,
  };
}

function fallbackSummary(p: AlertPayload): string {
  const lines: string[] = [`Alerta ${p.severity.toUpperCase()} (${p.alertType})`];
  if (p.userId) lines.push(`Jogador: ${p.userId}`);
  if (p.metric) lines.push(`Metrica: ${p.metric}`);
  if (p.currentValue !== undefined) lines.push(`Valor: ${formatAlertValue(p.metric, p.currentValue)}`);
  if (p.deviationPct !== undefined) lines.push(`Desvio: ${p.deviationPct}%`);
  if (p.mainDriver) lines.push(`Driver: ${p.mainDriver}`);
  return lines.join('\n');
}

/** Gera um resumo curto em pt-BR. Cai no fallback se nao houver API key. */
export async function summarizeAlert(payload: AlertPayload): Promise<string> {
  const resolved = await resolveClient();
  if (!resolved) return fallbackSummary(payload);
  try {
    const msg = await resolved.client.messages.create({
      model: resolved.model,
      max_tokens: 220,
      system:
        'Voce e um analista de CRM de iGaming. Resuma o alerta em 1-2 frases objetivas em portugues do Brasil, ' +
        'destacando o risco/oportunidade. Nao inclua acao recomendada (fica apenas no painel). Sem rodeios, sem markdown.',
      messages: [{ role: 'user', content: JSON.stringify(smallPayload(payload)) }],
    });
    const text = msg.content
      .filter((c): c is Anthropic.TextBlock => c.type === 'text')
      .map((c) => c.text)
      .join(' ')
      .trim();
    return text || fallbackSummary(payload);
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'falha ao resumir com Claude, usando fallback');
    return fallbackSummary(payload);
  }
}

function fallbackBatchSummary(ruleName: string, items: AlertPayload[], severity?: string): string {
  const sevLabel = severity ? ` (${severity.toUpperCase()})` : '';
  const lines = items.slice(0, 25).map((p) => {
    const who = p.userId ?? '—';
    const metric = p.metric ?? 'valor';
    const val = p.currentValue !== undefined ? formatAlertValue(p.metric, p.currentValue) : '—';
    return `${who}  ${metric}: ${val}`;
  });
  const extra = items.length > 25 ? `\n... e mais ${items.length - 25}` : '';
  return `${items.length} alerta(s) em ${ruleName}${sevLabel}:\n${lines.join('\n')}${extra}`;
}

/** Resumo consolidado de varios alertas da mesma execucao (1 chamada Claude). */
export async function summarizeAlertBatch(
  ruleName: string,
  items: AlertPayload[],
  severity?: string,
): Promise<string> {
  if (items.length === 0) return '';
  if (items.length === 1) return summarizeAlert(items[0]!);

  const resolved = await resolveClient();
  if (!resolved) return fallbackBatchSummary(ruleName, items, severity);

  try {
    const msg = await resolved.client.messages.create({
      model: resolved.model,
      max_tokens: 400,
      system:
        'Voce e um analista de CRM de iGaming. Resuma o lote de alertas em 2-4 frases objetivas em portugues do Brasil, ' +
        'destacando padroes e riscos principais. Nao inclua acao recomendada. Sem markdown, sem listar todos os IDs.',
      messages: [
        {
          role: 'user',
          content: JSON.stringify({
            rule: ruleName,
            severity_group: severity ?? null,
            count: items.length,
            alerts: items.slice(0, 15).map(smallPayload),
          }),
        },
      ],
    });
    const text = msg.content
      .filter((c): c is Anthropic.TextBlock => c.type === 'text')
      .map((c) => c.text)
      .join(' ')
      .trim();
    return text || fallbackBatchSummary(ruleName, items, severity);
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'falha ao resumir lote com Claude, usando fallback');
    return fallbackBatchSummary(ruleName, items, severity);
  }
}
