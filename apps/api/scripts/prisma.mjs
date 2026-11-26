// Wrapper do Prisma CLI: monta DATABASE_URL a partir das POSTGRES_* do .env raiz.
import { config } from 'dotenv';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..'); // raiz do monorepo
config({ path: path.join(root, '.env') });

const e = process.env;
if (!e.DATABASE_URL) {
  const user = encodeURIComponent(e.POSTGRES_USER ?? 'postgres');
  const pass = encodeURIComponent(e.POSTGRES_PASSWORD ?? 'postgres');
  const host = e.POSTGRES_HOST ?? 'localhost';
  const port = e.POSTGRES_PORT ?? '5432';
  const db = e.POSTGRES_DB ?? 'crm_command_center';
  process.env.DATABASE_URL = `postgresql://${user}:${pass}@${host}:${port}/${db}?schema=public`;
}

const bin = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'prisma.cmd' : 'prisma');
const r = spawnSync(bin, process.argv.slice(2), { stdio: 'inherit', env: process.env });
process.exit(r.status ?? 1);
