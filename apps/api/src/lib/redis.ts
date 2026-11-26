import { Redis } from 'ioredis';
import { env } from '../config/env';

/** Conexao compartilhada para cache/dedup/lock. */
export const redis = new Redis({
  host: env.REDIS_HOST,
  port: env.REDIS_PORT,
  maxRetriesPerRequest: null,
});

/** BullMQ exige uma conexao com maxRetriesPerRequest=null (mesma config acima). */
export function bullConnection() {
  return { host: env.REDIS_HOST, port: env.REDIS_PORT };
}

/** Lock simples por chave (SET NX EX). Retorna true se adquiriu. */
export async function acquireLock(key: string, ttlSec: number): Promise<boolean> {
  const res = await redis.set(`lock:${key}`, '1', 'EX', ttlSec, 'NX');
  return res === 'OK';
}

export async function releaseLock(key: string): Promise<void> {
  await redis.del(`lock:${key}`);
}

/** Dedup temporario: true se a chave ainda nao existe (deve gerar alerta). */
export async function dedupCheck(dedupKey: string, ttlSec: number): Promise<boolean> {
  const res = await redis.set(`alert:dedup:${dedupKey}`, '1', 'EX', ttlSec, 'NX');
  return res === 'OK';
}
