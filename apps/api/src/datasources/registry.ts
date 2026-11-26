import type { DataSource } from '@prisma/client';
import { prisma } from '../db/prisma';
import { decryptJson } from '../lib/crypto';
import { resolveFromRoot } from '../config/env';
import { createDatabricksRunner } from './databricks';
import { createBigQueryRunner } from './bigquery';
import type { BigQueryConfig, DatabricksConfig, DataSourceRunner } from './types';

/** Constroi um runner a partir de um registro DataSource (descriptografa config). */
export function runnerFromDataSource(ds: DataSource): DataSourceRunner {
  const config = decryptJson<Record<string, string>>(ds.configEnc);
  if (ds.type === 'databricks') {
    const cfg: DatabricksConfig = {
      hostname: config.hostname!,
      httpPath: config.httpPath!,
      token: config.token!,
    };
    return createDatabricksRunner(cfg);
  }
  if (ds.type === 'bigquery') {
    const cfg: BigQueryConfig = {
      projectId: config.projectId!,
      keyFilename: resolveFromRoot(config.keyFilename)!,
    };
    return createBigQueryRunner(cfg);
  }
  throw new Error(`Tipo de fonte desconhecido: ${ds.type}`);
}

export async function getRunnerById(dataSourceId: string): Promise<DataSourceRunner> {
  const ds = await prisma.dataSource.findUnique({ where: { id: dataSourceId } });
  if (!ds) throw new Error('Fonte de dados nao encontrada');
  if (!ds.enabled) throw new Error('Fonte de dados desabilitada');
  return runnerFromDataSource(ds);
}
