import crypto from 'node:crypto';
import { env } from '../config/env';

/**
 * Criptografia simetrica AES-256-GCM para secrets de fontes/canais.
 * A chave deriva de APP_SECRET. Formato armazenado: iv.tag.ciphertext (base64).
 */
const KEY = crypto.createHash('sha256').update(env.APP_SECRET).digest(); // 32 bytes

export function encryptJson(value: unknown): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const plaintext = Buffer.from(JSON.stringify(value), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('base64'), tag.toString('base64'), ciphertext.toString('base64')].join('.');
}

export function decryptJson<T = Record<string, unknown>>(payload: string): T {
  const [ivB64, tagB64, dataB64] = payload.split('.');
  if (!ivB64 || !tagB64 || !dataB64) throw new Error('configEnc malformado');
  const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return JSON.parse(plaintext.toString('utf8')) as T;
}

/** Mascara um secret para exibicao (mantem ultimos 4 chars). */
export function maskSecret(value?: string | null): string {
  if (!value) return '';
  const s = String(value);
  if (s.length <= 4) return '••••';
  return `••••${s.slice(-4)}`;
}

/** Mascara recursivamente campos sensiveis de um objeto de config. */
const SENSITIVE = /token|secret|pass|password|key|authorization/i;
export function maskConfig(config: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(config)) {
    if (typeof v === 'string' && SENSITIVE.test(k)) out[k] = maskSecret(v);
    else out[k] = v;
  }
  return out;
}
