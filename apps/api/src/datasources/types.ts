export interface QueryResult {
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  durationMs: number;
  truncated?: boolean;
}

export interface DataSourceRunner {
  type: 'databricks' | 'bigquery';
  /** Executa um SELECT ja renderizado (placeholders resolvidos). */
  run(sql: string, opts?: { maxRows?: number; timeoutMs?: number }): Promise<QueryResult>;
  /** Teste leve de conexao. */
  testConnection(): Promise<{ ok: boolean; detail?: string }>;
}

export interface DatabricksConfig {
  hostname: string;
  httpPath: string;
  token: string;
}

export interface BigQueryConfig {
  projectId: string;
  keyFilename: string; // caminho do service-account (nunca o conteudo)
}
