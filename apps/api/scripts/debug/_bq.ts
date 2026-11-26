import { env, resolveFromRoot } from '../../src/config/env';

export type BqSource = 'marketing' | 'crm';

/** Resolve project id and key file for one of the two configured BigQuery sources. */
export function bigQueryConfig(which: string | undefined) {
  const source: BqSource = which === 'marketing' ? 'marketing' : 'crm';
  const projectId = source === 'marketing' ? env.BIGQUERY_PROJECT_MARKETING : env.BIGQUERY_PROJECT_CRM;
  const keyFile =
    source === 'marketing' ? env.GOOGLE_APPLICATION_CREDENTIALS_MARKETING : env.GOOGLE_APPLICATION_CREDENTIALS_CRM;
  if (!projectId || !keyFile) {
    throw new Error(`BigQuery "${source}" nao configurado (BIGQUERY_PROJECT_* e GOOGLE_APPLICATION_CREDENTIALS_*)`);
  }
  return { projectId, keyFilename: resolveFromRoot(keyFile)! };
}
