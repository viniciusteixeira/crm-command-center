import { BigQuery } from '@google-cloud/bigquery';
import type { BigQueryConfig, DataSourceRunner, QueryResult } from './types';
import { assertReadOnlySql } from '../lib/sqlGuard';

const DEFAULT_MAX_ROWS = 5000;

/** BigQuery devolve DATE/TIMESTAMP/NUMERIC como objetos {value}. Normaliza p/ primitivos. */
function normalizeValue(v: unknown): unknown {
  if (v === null || v === undefined) return v;
  if (typeof v === 'object' && v !== null && 'value' in (v as Record<string, unknown>)) {
    const inner = (v as { value: unknown }).value;
    // NUMERIC vem como string numerica -> converte
    if (typeof inner === 'string' && inner !== '' && !Number.isNaN(Number(inner))) {
      return Number(inner);
    }
    return inner;
  }
  return v;
}

function normalizeRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[k] = normalizeValue(v);
  return out;
}

export function createBigQueryRunner(cfg: BigQueryConfig): DataSourceRunner {
  const client = new BigQuery({
    projectId: cfg.projectId,
    keyFilename: cfg.keyFilename,
  });

  return {
    type: 'bigquery',
    async run(sql, opts): Promise<QueryResult> {
      assertReadOnlySql(sql);
      const maxRows = opts?.maxRows ?? DEFAULT_MAX_ROWS;
      const started = Date.now();
      const response = await client.query({
        query: sql,
        maxResults: maxRows,
        jobTimeoutMs: opts?.timeoutMs ?? 60_000,
      });
      const raw = response[0] as Record<string, unknown>[];
      const plain = raw.map(normalizeRow);
      const columns = plain.length > 0 ? Object.keys(plain[0]!) : [];
      return {
        columns,
        rows: plain,
        rowCount: plain.length,
        durationMs: Date.now() - started,
        truncated: plain.length >= maxRows,
      };
    },
    async testConnection() {
      try {
        const r = await this.run('SELECT 1 AS ok', { maxRows: 1 });
        return { ok: r.rowCount === 1 };
      } catch (err) {
        return { ok: false, detail: (err as Error).message };
      }
    },
  };
}
