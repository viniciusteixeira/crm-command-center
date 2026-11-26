import crypto from 'node:crypto';
import type { GoldQuery } from '@prisma/client';
import { prisma } from '../../db/prisma';
import { redis } from '../../lib/redis';
import { getRunnerById } from '../../datasources/registry';
import { renderSql } from '../../lib/sqlGuard';
import type { QueryResult } from '../../datasources/types';
import { logger } from '../../config/logger';

function cacheKey(query: GoldQuery, params: Record<string, string | number>): string {
  const hash = crypto
    .createHash('sha1')
    .update(query.id + '|' + JSON.stringify(params))
    .digest('hex')
    .slice(0, 16);
  return `query:cache:${query.key}:${hash}`;
}

export interface RunQueryOptions {
  params?: Record<string, string | number>;
  useCache?: boolean;
  maxRows?: number;
}

/** Executa uma GoldQuery (render + cache + run na fonte correta). */
export async function runGoldQuery(
  query: GoldQuery,
  opts: RunQueryOptions = {},
): Promise<QueryResult & { cached: boolean }> {
  const defaults = (query.defaultParams as Record<string, string | number>) ?? {};
  const params = { ...defaults, ...(opts.params ?? {}) };
  const sql = renderSql(query.sqlText, params);

  const useCache = opts.useCache ?? true;
  const key = cacheKey(query, params);

  if (useCache && query.cacheTtlSec > 0) {
    const hit = await redis.get(key);
    if (hit) {
      const parsed = JSON.parse(hit) as QueryResult;
      return { ...parsed, cached: true };
    }
  }

  const runner = await getRunnerById(query.dataSourceId);
  const result = await runner.run(sql, { maxRows: opts.maxRows });
  logger.debug({ query: query.key, rows: result.rowCount, ms: result.durationMs }, 'gold query executada');

  if (useCache && query.cacheTtlSec > 0) {
    await redis.set(key, JSON.stringify(result), 'EX', query.cacheTtlSec);
  }
  return { ...result, cached: false };
}

export async function runGoldQueryByKey(
  queryKey: string,
  opts: RunQueryOptions = {},
): Promise<QueryResult & { cached: boolean }> {
  const query = await prisma.goldQuery.findUnique({ where: { key: queryKey } });
  if (!query) throw new Error(`GoldQuery nao encontrada: ${queryKey}`);
  return runGoldQuery(query, opts);
}
