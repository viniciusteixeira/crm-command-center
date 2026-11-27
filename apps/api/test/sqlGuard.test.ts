import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertReadOnlySql, renderSql } from '../src/lib/sqlGuard';

test('accepts SELECT and WITH queries, including leading comments', () => {
  assert.doesNotThrow(() => assertReadOnlySql('SELECT 1'));
  assert.doesNotThrow(() => assertReadOnlySql('-- note\nWITH t AS (SELECT 1) SELECT * FROM t'));
  assert.doesNotThrow(() => assertReadOnlySql('SELECT 1;'));
});

test('rejects writes and DDL', () => {
  for (const sql of ['UPDATE t SET a = 1', 'DELETE FROM t', 'DROP TABLE t', 'SELECT 1 FROM t WHERE x IN (SELECT 1); DROP TABLE t']) {
    assert.throws(() => assertReadOnlySql(sql), /./, sql);
  }
});

test('rejects multiple statements and empty input', () => {
  assert.throws(() => assertReadOnlySql('SELECT 1; SELECT 2'), /Multiplas/);
  assert.throws(() => assertReadOnlySql('   -- only a comment'), /vazio/);
});

test('a forbidden keyword hidden behind a comment is still caught in the real statement', () => {
  assert.throws(() => assertReadOnlySql('/* select */ DELETE FROM t'));
});

test('renderSql fills placeholders', () => {
  const sql = renderSql('SELECT * FROM {{catalog}}.gold.t WHERE d >= \'{{start}}\'', {
    catalog: 'demo_brand_a',
    start: '2026-01-01',
  });
  assert.equal(sql, "SELECT * FROM demo_brand_a.gold.t WHERE d >= '2026-01-01'");
});

test('renderSql fails on a missing placeholder', () => {
  assert.throws(() => renderSql('SELECT {{nope}}', {}), /Placeholder sem valor/);
});

test('renderSql refuses values that could break out of the query', () => {
  assert.throws(() => renderSql('SELECT * FROM {{catalog}}.t', { catalog: 'x; DROP TABLE t' }), /invalido/);
  assert.throws(() => renderSql("SELECT '{{start}}'", { start: "2026-01-01' OR '1'='1" }), /invalido/);
});
