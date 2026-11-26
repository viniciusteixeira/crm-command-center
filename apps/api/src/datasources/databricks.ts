import { DBSQLClient, DBSQLLogger, LogLevel } from '@databricks/sql';
import type { DataSourceRunner, DatabricksConfig, QueryResult } from './types';
import { assertReadOnlySql } from '../lib/sqlGuard';

const DEFAULT_MAX_ROWS = 5000;
const quietLogger = new DBSQLLogger({ level: LogLevel.error });

export function createDatabricksRunner(cfg: DatabricksConfig): DataSourceRunner {
  async function withSession<T>(fn: (session: any) => Promise<T>): Promise<T> {
    const client = new DBSQLClient({ logger: quietLogger });
    await client.connect({
      host: cfg.hostname,
      path: cfg.httpPath,
      token: cfg.token,
    });
    try {
      const session = await client.openSession();
      try {
        return await fn(session);
      } finally {
        await session.close();
      }
    } finally {
      await client.close();
    }
  }

  return {
    type: 'databricks',
    async run(sql, opts): Promise<QueryResult> {
      assertReadOnlySql(sql);
      const maxRows = opts?.maxRows ?? DEFAULT_MAX_ROWS;
      const started = Date.now();
      return withSession(async (session) => {
        const op = await session.executeStatement(sql, { runAsync: true, maxRows });
        const rows = (await op.fetchAll()) as Record<string, unknown>[];
        await op.close();
        const columns = rows.length > 0 ? Object.keys(rows[0]!) : [];
        return {
          columns,
          rows,
          rowCount: rows.length,
          durationMs: Date.now() - started,
          truncated: rows.length >= maxRows,
        };
      });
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
