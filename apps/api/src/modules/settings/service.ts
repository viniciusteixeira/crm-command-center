import { prisma } from '../../db/prisma';
import { encryptJson, decryptJson } from '../../lib/crypto';

export type SettingKey =
  | 'smtp'
  | 'anthropic'
  | 'whatsapp'
  | 'whatsapp_official'
  | 'whatsapp_broadcast'
  | 'whatsapp_evolution'
  | 'evolution_broadcast'
  | 'evolution_groups_cache';

export interface EvolutionGroupsCacheStore {
  byInstance: Record<
    string,
    {
      groups: { id: string; name: string; size?: number }[];
      updatedAt: string;
    }
  >;
}

export interface WhatsappOfficialSettings {
  phoneNumberId?: string;
  token?: string;
  verifyToken?: string;
  appSecret?: string;
}

export interface WhatsappSettings {
  defaultGroupId?: string;
  defaultGroupName?: string;
}

export interface WhatsappBroadcastTemplate {
  variants?: string[];
  delayMinSec?: number;
  delayMaxSec?: number;
  ctaStyle?: 'none' | 'button' | 'link';
  buttonLabel?: string;
  buttonTarget?: string;
}

export interface NamedBroadcastTemplate extends WhatsappBroadcastTemplate {
  id: string;
  name: string;
  updatedAt?: string;
}

export interface EvolutionBroadcastLibrary {
  templates: NamedBroadcastTemplate[];
  activeId?: string;
}

export interface WhatsappEvolutionSettings {
  baseUrl?: string;
  apiKey?: string;
  /** @deprecated use instances */
  instance?: string;
  instances?: string[];
}

export interface SmtpSettings {
  host?: string;
  port?: number | string;
  secure?: boolean | string;
  user?: string;
  pass?: string;
  fromName?: string;
  fromEmail?: string;
}

export interface AnthropicSettings {
  apiKey?: string;
  model?: string;
}

export async function getSetting<T = Record<string, unknown>>(key: SettingKey): Promise<T | null> {
  const row = await prisma.appSetting.findUnique({ where: { key } });
  if (!row) return null;
  try {
    return decryptJson<T>(row.valueEnc);
  } catch {
    return null;
  }
}

export async function setSetting(key: SettingKey, value: unknown): Promise<void> {
  await prisma.appSetting.upsert({
    where: { key },
    create: { key, valueEnc: encryptJson(value) },
    update: { valueEnc: encryptJson(value) },
  });
}
