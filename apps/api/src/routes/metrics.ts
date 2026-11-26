import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { brandParams, PERIODS, periodToRange, type Period } from '@crm/shared';
import { prisma } from '../db/prisma';
import { runGoldQuery } from '../modules/queries/service';

export async function metricRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.authenticate);

  const schema = z.object({
    brand: z.string().optional(),
    period: z.enum(PERIODS).optional(),
  });

  /** Roda uma GoldQuery por key com brand+periodo. Base do dashboard e da tela GGR/Net. */
  app.get('/metrics/query/:key', async (req, reply) => {
    const { key } = req.params as { key: string };
    const q = schema.parse(req.query ?? {});
    const brand = q.brand ?? 'brand_a';
    const period = (q.period ?? 'today') as Period;
    const { start, end } = periodToRange(period);

    const query = await prisma.goldQuery.findUnique({ where: { key } });
    if (!query) return reply.code(404).send({ error: `query nao encontrada: ${key}` });

    try {
      const result = await runGoldQuery(query, {
        params: { ...brandParams(brand), start, end },
      });
      return result;
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  /**
   * CAC cross-source: spend de midia (BigQuery marketing) / FTD (Databricks gold).
   * Demonstra combinacao de duas fontes distintas em Node.
   */
  app.get('/metrics/cac', async (req, reply) => {
    const q = schema.parse(req.query ?? {});
    const brand = q.brand ?? 'brand_a';
    const period = (q.period ?? '30d') as Period;
    const { start, end } = periodToRange(period);
    const params = { ...brandParams(brand), start, end };

    try {
      const [spendQ, kpiQ] = await Promise.all([
        prisma.goldQuery.findUnique({ where: { key: 'media_spend_channels' } }),
        prisma.goldQuery.findUnique({ where: { key: 'kpi_overview' } }),
      ]);
      if (!spendQ || !kpiQ) return reply.code(404).send({ error: 'queries base ausentes (rode o seed)' });

      const [spendRes, kpiRes] = await Promise.all([
        runGoldQuery(spendQ, { params }),
        runGoldQuery(kpiQ, { params }),
      ]);

      const spend = spendRes.rows.reduce((a, r) => a + (Number(r.spend) || 0), 0);
      const ftd = Number(kpiRes.rows[0]?.ftd_qty) || 0;
      const cac = ftd > 0 ? spend / ftd : null;
      return { brand, period, spend, ftd, cac, note: 'CAC: spend (Meta+Google) / FTD da casa.' };
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });
}
