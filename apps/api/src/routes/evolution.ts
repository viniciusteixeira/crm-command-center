import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { maskSecret } from '../lib/crypto';
import {
  getSetting,
  setSetting,
  type EvolutionBroadcastLibrary,
  type NamedBroadcastTemplate,
  type WhatsappBroadcastTemplate,
} from '../modules/settings/service';
import {
  evolutionStatus,
  evolutionConnect,
  evolutionLogout,
  evolutionAddInstance,
  evolutionRemoveInstance,
  evolutionSendToNumber,
  evolutionStartBroadcast,
  evolutionBroadcastStatus,
  evolutionCancelBroadcast,
  evolutionListGroups,
  evolutionExtractGroupContacts,
  getEvolutionConfig,
  setEvolutionConfig,
  instanceNames,
} from '../modules/whatsapp/evolution';
import { decodeWaImage, buildWaCta } from '../modules/whatsapp/manager';

export async function evolutionRoutes(app: FastifyInstance) {
  const admin = { preHandler: [app.authenticate, app.requireAdmin] };

  app.get('/evolution/config', admin, async () => {
    const c = await getEvolutionConfig();
    return {
      config: {
        baseUrl: c.baseUrl ?? '',
        apiKey: maskSecret(c.apiKey),
        instances: instanceNames(c),
      },
      configured: Boolean(c.baseUrl && c.apiKey),
    };
  });

  const configSchema = z.object({
    baseUrl: z.string().optional(),
    apiKey: z.string().optional(),
    instance: z.string().optional(),
  });
  app.put('/evolution/config', admin, async (req, reply) => {
    const parsed = configSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'config invalida' });
    await setEvolutionConfig(parsed.data);
    return { ok: true };
  });

  app.get('/evolution/status', admin, async () => evolutionStatus());
  app.post('/evolution/instances', admin, async (req, reply) => {
    const name = (req.body as { name?: string } | undefined)?.name;
    try {
      return await evolutionAddInstance(name);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });
  app.delete('/evolution/instances/:name', admin, async (req, reply) => {
    const name = (req.params as { name?: string }).name;
    if (!name) return reply.code(400).send({ error: 'nome obrigatorio' });
    try {
      return await evolutionRemoveInstance(name);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });
  app.post('/evolution/connect', admin, async (req, reply) => {
    const instance = (req.body as { instance?: string } | undefined)?.instance;
    try {
      return await evolutionConnect(instance);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });
  app.post('/evolution/logout', admin, async (req) => {
    const instance = (req.body as { instance?: string } | undefined)?.instance;
    await evolutionLogout(instance).catch(() => undefined);
    return { ok: true };
  });

  app.get('/evolution/groups', admin, async (req, reply) => {
    const q = req.query as { instance?: string; refresh?: string };
    try {
      return await evolutionListGroups(q.instance, {
        refresh: q.refresh === '1' || q.refresh === 'true',
      });
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });
  app.post('/evolution/groups/extract', admin, async (req, reply) => {
    const body = (req.body ?? {}) as { groupId?: string; instance?: string };
    if (!body.groupId) return reply.code(400).send({ error: 'informe o grupo' });
    try {
      return await evolutionExtractGroupContacts(body.groupId, body.instance);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  const imageFields = {
    imageBase64: z.string().optional(),
    imageMime: z.string().optional(),
    buttonLabel: z.string().optional(),
    buttonTarget: z.string().optional(),
  };

  const directSchema = z.object({
    to: z.string().min(8),
    text: z.string().optional(),
    instance: z.string().optional(),
    ...imageFields,
  });
  app.post('/evolution/send-direct', admin, async (req, reply) => {
    const parsed = directSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'informe o numero' });
    try {
      const image = decodeWaImage({ base64: parsed.data.imageBase64, mime: parsed.data.imageMime });
      const button = buildWaCta(parsed.data.buttonLabel, parsed.data.buttonTarget);
      const text = parsed.data.text?.trim() ?? '';
      if (!text && !image && !button) return reply.code(400).send({ error: 'informe a mensagem e/ou a imagem' });
      const via = await evolutionSendToNumber(parsed.data.to, text, {
        image,
        button,
        instance: parsed.data.instance,
      });
      return { ok: true, via };
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  const broadcastSchema = z.object({
    numbers: z.string().min(8),
    variants: z.array(z.string()).optional(),
    delayMinSec: z.number().min(8).max(120).optional(),
    delayMaxSec: z.number().min(8).max(180).optional(),
    ...imageFields,
  });
  app.post('/evolution/broadcast', admin, async (req, reply) => {
    const parsed = broadcastSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'informe a lista e as mensagens' });
    try {
      const image = decodeWaImage({ base64: parsed.data.imageBase64, mime: parsed.data.imageMime });
      const button = buildWaCta(parsed.data.buttonLabel, parsed.data.buttonTarget);
      const job = await evolutionStartBroadcast({
        numbers: parsed.data.numbers.split(/\r?\n/),
        texts: parsed.data.variants ?? [],
        delayMinSec: parsed.data.delayMinSec,
        delayMaxSec: parsed.data.delayMaxSec,
        image,
        button,
      });
      return { ok: true, job };
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });
  app.get('/evolution/broadcast', admin, async () => ({ job: evolutionBroadcastStatus() }));
  app.post('/evolution/broadcast/cancel', admin, async () => ({
    ok: true,
    job: evolutionCancelBroadcast(),
  }));

  const templateFields = {
    variants: z.array(z.string()).max(5),
    delayMinSec: z.number().min(8).max(120).optional(),
    delayMaxSec: z.number().min(8).max(180).optional(),
    ctaStyle: z.enum(['none', 'button', 'link']).optional(),
    buttonLabel: z.string().optional(),
    buttonTarget: z.string().optional(),
  };

  async function loadEvoLibrary(): Promise<EvolutionBroadcastLibrary> {
    const raw = await getSetting<EvolutionBroadcastLibrary | WhatsappBroadcastTemplate>('evolution_broadcast');
    if (raw && Array.isArray((raw as EvolutionBroadcastLibrary).templates)) {
      return raw as EvolutionBroadcastLibrary;
    }
    const legacy =
      (raw as WhatsappBroadcastTemplate | null) ??
      (await getSetting<WhatsappBroadcastTemplate>('whatsapp_broadcast'));
    if (legacy && (legacy.variants?.some((v) => v?.trim()) || legacy.buttonTarget)) {
      const migrated: NamedBroadcastTemplate = {
        id: `tpl_${Date.now().toString(36)}`,
        name: 'Padrao',
        updatedAt: new Date().toISOString(),
        ...legacy,
        variants: [...(legacy.variants ?? [])].slice(0, 5),
      };
      while ((migrated.variants?.length ?? 0) < 5) migrated.variants = [...(migrated.variants ?? []), ''];
      const lib: EvolutionBroadcastLibrary = { templates: [migrated], activeId: migrated.id };
      await setSetting('evolution_broadcast', lib);
      return lib;
    }
    return { templates: [] };
  }

  app.get('/evolution/broadcast-templates', admin, async () => {
    const library = await loadEvoLibrary();
    const active = library.templates.find((t) => t.id === library.activeId) ?? library.templates[0] ?? null;
    return { templates: library.templates, activeId: active?.id, template: active };
  });

  /** @deprecated compat — retorna o ativo */
  app.get('/evolution/broadcast-template', admin, async () => {
    const library = await loadEvoLibrary();
    const active = library.templates.find((t) => t.id === library.activeId) ?? library.templates[0] ?? null;
    return { template: active ?? {}, templates: library.templates, activeId: active?.id };
  });

  const upsertSchema = z.object({
    id: z.string().optional(),
    name: z.string().min(1).max(80),
    ...templateFields,
  });
  app.put('/evolution/broadcast-templates', admin, async (req, reply) => {
    const parsed = upsertSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'informe o nome e o conteudo do template' });
    const name = parsed.data.name.trim();
    if (!name) return reply.code(400).send({ error: 'informe o nome do template' });
    const variants = parsed.data.variants.slice(0, 5).map((t) => t.trim());
    while (variants.length < 5) variants.push('');

    const library = await loadEvoLibrary();
    const now = new Date().toISOString();
    const existingIdx = parsed.data.id
      ? library.templates.findIndex((t) => t.id === parsed.data.id)
      : library.templates.findIndex((t) => t.name.toLowerCase() === name.toLowerCase());

    let saved: NamedBroadcastTemplate;
    if (existingIdx >= 0) {
      saved = {
        ...library.templates[existingIdx]!,
        name,
        variants,
        delayMinSec: parsed.data.delayMinSec,
        delayMaxSec: parsed.data.delayMaxSec,
        ctaStyle: parsed.data.ctaStyle,
        buttonLabel: parsed.data.buttonLabel,
        buttonTarget: parsed.data.buttonTarget,
        updatedAt: now,
      };
      library.templates[existingIdx] = saved;
    } else {
      if (library.templates.length >= 30) return reply.code(400).send({ error: 'no maximo 30 templates' });
      saved = {
        id: `tpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        variants,
        delayMinSec: parsed.data.delayMinSec,
        delayMaxSec: parsed.data.delayMaxSec,
        ctaStyle: parsed.data.ctaStyle,
        buttonLabel: parsed.data.buttonLabel,
        buttonTarget: parsed.data.buttonTarget,
        updatedAt: now,
      };
      library.templates.push(saved);
    }
    library.activeId = saved.id;
    await setSetting('evolution_broadcast', library);
    return { ok: true, template: saved, templates: library.templates, activeId: saved.id };
  });

  app.put('/evolution/broadcast-templates/active', admin, async (req, reply) => {
    const id = (req.body as { id?: string } | undefined)?.id;
    if (!id) return reply.code(400).send({ error: 'informe o id do template' });
    const library = await loadEvoLibrary();
    const found = library.templates.find((t) => t.id === id);
    if (!found) return reply.code(404).send({ error: 'template nao encontrado' });
    library.activeId = id;
    await setSetting('evolution_broadcast', library);
    return { ok: true, template: found, templates: library.templates, activeId: id };
  });

  app.delete('/evolution/broadcast-templates/:id', admin, async (req, reply) => {
    const id = (req.params as { id?: string }).id;
    if (!id) return reply.code(400).send({ error: 'id obrigatorio' });
    const library = await loadEvoLibrary();
    const next = library.templates.filter((t) => t.id !== id);
    if (next.length === library.templates.length) return reply.code(404).send({ error: 'template nao encontrado' });
    library.templates = next;
    if (library.activeId === id) library.activeId = next[0]?.id;
    await setSetting('evolution_broadcast', library);
    return { ok: true, templates: library.templates, activeId: library.activeId };
  });

  /** @deprecated compat — salva/atualiza o ativo exigindo nome */
  app.put('/evolution/broadcast-template', admin, async (req, reply) => {
    const parsed = upsertSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'informe o nome e o conteudo do template' });
    const name = parsed.data.name.trim() || 'Padrao';
    const variants = parsed.data.variants.slice(0, 5).map((t) => t.trim());
    while (variants.length < 5) variants.push('');
    const library = await loadEvoLibrary();
    const now = new Date().toISOString();
    const idx = parsed.data.id
      ? library.templates.findIndex((t) => t.id === parsed.data.id)
      : library.templates.findIndex((t) => t.id === library.activeId);
    let saved: NamedBroadcastTemplate;
    if (idx >= 0) {
      saved = { ...library.templates[idx]!, ...parsed.data, name, variants, updatedAt: now };
      library.templates[idx] = saved;
    } else {
      saved = {
        id: `tpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        variants,
        delayMinSec: parsed.data.delayMinSec,
        delayMaxSec: parsed.data.delayMaxSec,
        ctaStyle: parsed.data.ctaStyle,
        buttonLabel: parsed.data.buttonLabel,
        buttonTarget: parsed.data.buttonTarget,
        updatedAt: now,
      };
      library.templates.push(saved);
    }
    library.activeId = saved.id;
    await setSetting('evolution_broadcast', library);
    return { ok: true, template: saved, templates: library.templates, activeId: saved.id };
  });
}
