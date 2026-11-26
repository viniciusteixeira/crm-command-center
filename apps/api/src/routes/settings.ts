import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import nodemailer from 'nodemailer';
import Anthropic from '@anthropic-ai/sdk';
import { getSetting, setSetting, type AnthropicSettings, type SmtpSettings } from '../modules/settings/service';
import { maskConfig } from '../lib/crypto';
import { env } from '../config/env';

export async function settingsRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.authenticate);
  app.addHook('preHandler', app.requireAdmin);

  // Estado atual (mascarado) + de onde vem cada config (painel ou .env)
  app.get('/settings', async () => {
    const smtp = (await getSetting<SmtpSettings>('smtp')) ?? {};
    const anthropic = (await getSetting<AnthropicSettings>('anthropic')) ?? {};
    return {
      smtp: {
        config: maskConfig(smtp as Record<string, unknown>),
        envFallback: { host: env.SMTP_HOST ?? '', fromEmail: env.SMTP_FROM_EMAIL },
      },
      anthropic: {
        config: maskConfig(anthropic as Record<string, unknown>),
        model: anthropic.model || env.CLAUDE_MODEL,
        envKeyPresent: Boolean(env.ANTHROPIC_API_KEY),
      },
    };
  });

  // remove campos mascarados (•••• ) para nao sobrescrever segredos
  function clean(obj: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries(Object.entries(obj).filter(([, v]) => !(typeof v === 'string' && v.includes('••••'))));
  }

  const smtpSchema = z.object({
    host: z.string().optional(),
    port: z.union([z.string(), z.number()]).optional(),
    secure: z.union([z.string(), z.boolean()]).optional(),
    user: z.string().optional(),
    pass: z.string().optional(),
    fromName: z.string().optional(),
    fromEmail: z.string().optional(),
  });

  app.put('/settings/smtp', async (req, reply) => {
    const parsed = smtpSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const current = (await getSetting<SmtpSettings>('smtp')) ?? {};
    await setSetting('smtp', { ...current, ...clean(parsed.data) });
    return { ok: true };
  });

  const anthropicSchema = z.object({ apiKey: z.string().optional(), model: z.string().optional() });
  app.put('/settings/anthropic', async (req, reply) => {
    const parsed = anthropicSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const current = (await getSetting<AnthropicSettings>('anthropic')) ?? {};
    await setSetting('anthropic', { ...current, ...clean(parsed.data) });
    return { ok: true };
  });

  // Testa SMTP enviando um e-mail para o destinatario informado
  app.post('/settings/smtp/test', async (req) => {
    const to = (req.body as { to?: string })?.to;
    if (!to) return { ok: false, detail: 'informe um destinatario (to)' };
    const s = (await getSetting<SmtpSettings>('smtp')) ?? {};
    const host = s.host || env.SMTP_HOST;
    if (!host) return { ok: false, detail: 'SMTP host nao configurado' };
    const port = Number(s.port || env.SMTP_PORT || 587);
    try {
      const transporter = nodemailer.createTransport({
        host,
        port,
        secure: String(s.secure) === 'true' || port === 465,
        auth: s.user ? { user: s.user, pass: s.pass ?? '' } : undefined,
      });
      await transporter.sendMail({
        from: `"${s.fromName || env.SMTP_FROM_NAME}" <${s.fromEmail || env.SMTP_FROM_EMAIL}>`,
        to,
        subject: 'Teste SMTP — CRM Command Center',
        text: 'Funcionou! Seu SMTP esta configurado corretamente.',
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, detail: (err as Error).message };
    }
  });

  // Testa a chave da Claude com uma chamada minima
  app.post('/settings/anthropic/test', async () => {
    const s = (await getSetting<AnthropicSettings>('anthropic')) ?? {};
    const apiKey = s.apiKey || env.ANTHROPIC_API_KEY;
    if (!apiKey) return { ok: false, detail: 'API key nao configurada' };
    try {
      const client = new Anthropic({ apiKey });
      await client.messages.create({
        model: s.model || env.CLAUDE_MODEL,
        max_tokens: 8,
        messages: [{ role: 'user', content: 'ping' }],
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, detail: (err as Error).message };
    }
  });
}
