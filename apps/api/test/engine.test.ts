import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AlertRule } from '@prisma/client';
import { evaluateRule } from '../src/modules/rules/engine';
import type { QueryResult } from '../src/datasources/types';

function rule(partial: Partial<AlertRule>): AlertRule {
  return {
    id: 'rule-1',
    key: 'demo',
    name: 'Demo rule',
    alertType: 'demo',
    goldQueryId: 'q-1',
    evaluatorType: 'topN',
    config: {},
    schedule: '*/15 * * * *',
    channelIds: [],
    brandScope: null,
    severityDefault: 'warning',
    enabled: true,
    lastRunAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...partial,
  } as AlertRule;
}

function rows(data: Record<string, unknown>[]): QueryResult {
  return { columns: Object.keys(data[0] ?? {}), rows: data, rowCount: data.length, durationMs: 1 };
}

test('deviation: a large drop against the expected value is critical', () => {
  const r = rule({
    evaluatorType: 'deviation',
    config: { metric: 'deposito_hora', threshold: -10, severityMap: { critical: -50, warning: -20 } },
  });
  const [alert] = evaluateRule(r, rows([{ current_value: 40, expected_value: 100 }]), 'brand_a');
  assert.ok(alert);
  assert.equal(alert.payload.severity, 'critical');
  assert.equal(alert.payload.deviationPct, -60);
  assert.equal(alert.dedupKey, 'demo:brand_a:deposito_hora');
});

test('deviation: a drop smaller than the threshold does not alert', () => {
  const r = rule({ evaluatorType: 'deviation', config: { metric: 'deposito_hora', threshold: -10 } });
  assert.equal(evaluateRule(r, rows([{ current_value: 95, expected_value: 100 }]), 'brand_a').length, 0);
});

test('deviation: an expected value of zero is ignored instead of dividing by zero', () => {
  const r = rule({ evaluatorType: 'deviation', config: { metric: 'deposito_hora' } });
  assert.equal(evaluateRule(r, rows([{ current_value: 0, expected_value: 0 }]), 'brand_a').length, 0);
});

test('threshold: only rows that pass the operator become alerts, one per player', () => {
  const r = rule({
    evaluatorType: 'threshold',
    config: { metric: 'saque', operator: 'gte', threshold: 1000, severityMap: { critical: 5000, high: 2500 } },
  });
  const out = evaluateRule(
    r,
    rows([
      { user_id: 'u1', saque: 6000 },
      { user_id: 'u2', saque: 2600 },
      { user_id: 'u3', saque: 400 },
    ]),
    'brand_a',
  );
  assert.deepEqual(
    out.map((a) => [a.entityId, a.payload.severity]),
    [
      ['u1', 'critical'],
      ['u2', 'high'],
    ],
  );
  assert.equal(out[0]!.dedupKey, 'demo:brand_a:u1');
});

test('topN: only the first N rows are used and severity follows the map', () => {
  const r = rule({
    evaluatorType: 'topN',
    config: { metric: 'incentivo_dep_pct', topN: 2, severityMap: { critical: 300, high: 150, warning: 80 } },
  });
  const out = evaluateRule(
    r,
    rows([
      { jogador: 'a', incentivo_dep_pct: 420 },
      { jogador: 'b', incentivo_dep_pct: 160 },
      { jogador: 'c', incentivo_dep_pct: 90 },
    ]),
    'brand_a',
  );
  assert.equal(out.length, 2);
  assert.deepEqual(
    out.map((a) => a.payload.severity),
    ['critical', 'high'],
  );
});

test('an unknown evaluator type yields no alerts', () => {
  const r = rule({ evaluatorType: 'nope' });
  assert.deepEqual(evaluateRule(r, rows([{ x: 1 }]), 'brand_a'), []);
});
