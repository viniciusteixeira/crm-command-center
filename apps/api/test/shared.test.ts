import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertCaseVersion, periodToRange, severityFromMap } from '@crm/shared';

test('severityFromMap: positive limits mean higher is worse', () => {
  const map = { critical: 300, high: 150, warning: 80 };
  assert.equal(severityFromMap(400, map), 'critical');
  assert.equal(severityFromMap(160, map), 'high');
  assert.equal(severityFromMap(90, map), 'warning');
});

test('severityFromMap: negative limits mean lower is worse (drops)', () => {
  const map = { critical: -50, warning: -20 };
  assert.equal(severityFromMap(-60, map), 'critical');
  assert.equal(severityFromMap(-25, map), 'warning');
});

test('severityFromMap: falls back when nothing matches', () => {
  assert.equal(severityFromMap(5, { critical: 100 }, 'info'), 'info');
  assert.equal(severityFromMap(5, undefined, 'high'), 'high');
});

test('alertCaseVersion ignores decimal noise but reacts to severity changes', () => {
  const base = { severity: 'high', metric: 'saque', currentValue: 1000.2 } as const;
  assert.equal(alertCaseVersion(base), alertCaseVersion({ ...base, currentValue: 1000.4 }));
  assert.notEqual(alertCaseVersion(base), alertCaseVersion({ ...base, severity: 'critical' }));
  assert.notEqual(alertCaseVersion(base), alertCaseVersion({ ...base, currentValue: 1500 }));
});

test('periodToRange builds a half-open [start, end) window ending tomorrow', () => {
  const now = new Date(2026, 4, 14, 15, 30);
  const today = periodToRange('today', now);
  const week = periodToRange('7d', now);
  assert.equal(today.end, week.end);
  assert.ok(today.start < today.end);
  assert.ok(week.start < today.start);
});
