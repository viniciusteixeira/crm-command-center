import { config as loadEnv } from 'dotenv';
import { z } from 'zod';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
/** raiz do monorepo: apps/api/src/config -> ../../../.. */
export const ROOT_DIR = path.resolve(__dirname, '../../../..');

loadEnv({ path: path.join(ROOT_DIR, '.env') });

/** Resolve um caminho relativo da .env contra a raiz do monorepo. */
export function resolveFromRoot(p?: string | null): string | undefined {
  if (!p) return undefined;
  return path.isAbsolute(p) ? p : path.resolve(ROOT_DIR, p);
}

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  API_PORT: z.coerce.number().default(3333),
  APP_SECRET: z.string().min(16, 'APP_SECRET precisa de >=16 chars'),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET precisa de >=16 chars'),

  POSTGRES_HOST: z.string().default('localhost'),
  POSTGRES_PORT: z.coerce.number().default(5432),
  POSTGRES_USER: z.string().default('postgres'),
  POSTGRES_PASSWORD: z.string().default('postgres'),
  POSTGRES_DB: z.string().default('crm_command_center'),

  REDIS_HOST: z.string().default('127.0.0.1'),
  REDIS_PORT: z.coerce.number().default(6379),

  DATABRICKS_SERVER_HOSTNAME: z.string().optional(),
  DATABRICKS_HTTP_PATH: z.string().optional(),
  DATABRICKS_TOKEN: z.string().optional(),

  GOOGLE_APPLICATION_CREDENTIALS_MARKETING: z.string().optional(),
  BIGQUERY_PROJECT_MARKETING: z.string().optional(),
  GOOGLE_APPLICATION_CREDENTIALS_CRM: z.string().optional(),
  BIGQUERY_PROJECT_CRM: z.string().optional(),

  // only read by `npm run db:seed`
  ADMIN_EMAIL: z.string().email().default('admin@example.com'),
  ADMIN_PASSWORD: z.string().min(8, 'ADMIN_PASSWORD precisa de >=8 chars').optional(),

  ANTHROPIC_API_KEY: z.string().optional(),
  CLAUDE_MODEL: z.string().default('claude-opus-4-8'),

  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM_EMAIL: z.string().default('alertas@crm-command-center.local'),
  SMTP_FROM_NAME: z.string().default('CRM Command Center'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // nao logar valores, apenas quais chaves falharam
  const keys = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
  throw new Error(`Variaveis de ambiente invalidas/ausentes: ${keys}`);
}

export const env = parsed.data;

/** Monta a connection string do Postgres a partir das variaveis separadas. */
export function buildDatabaseUrl(): string {
  const { POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_HOST, POSTGRES_PORT, POSTGRES_DB } = env;
  const user = encodeURIComponent(POSTGRES_USER);
  const pass = encodeURIComponent(POSTGRES_PASSWORD);
  return `postgresql://${user}:${pass}@${POSTGRES_HOST}:${POSTGRES_PORT}/${POSTGRES_DB}?schema=public`;
}

// Prisma (client e CLI) leem DATABASE_URL do ambiente — derivamos das POSTGRES_*.
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = buildDatabaseUrl();
}
