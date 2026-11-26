import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { DollarSign, UserPlus, Target } from 'lucide-react';
import { api } from '../lib/api';
import { useFilters } from '../lib/filters';
import { StatCard } from '../components/StatCard';
import { Spinner, EmptyState } from '../components/ui';
import { money, number } from '../lib/format';

export default function Media() {
  const { brand, period } = useFilters();

  const channels = useQuery({
    queryKey: ['media_channels', brand, period],
    queryFn: async () => (await api.get('/metrics/query/media_spend_channels', { params: { brand, period } })).data,
  });
  const cac = useQuery({
    queryKey: ['cac', brand, period],
    queryFn: async () => (await api.get('/metrics/cac', { params: { brand, period } })).data,
  });

  const rows = channels.data?.rows ?? [];

  // pivota (dia, canal, spend) -> { dia, Meta, Google } + totais por canal
  const byDay: Record<string, any> = {};
  const perChannel: Record<string, number> = { Meta: 0, Google: 0 };
  for (const r of rows) {
    const dia = String(r.dia).slice(5, 10);
    const canal = String(r.canal);
    const v = Number(r.spend) || 0;
    byDay[dia] = byDay[dia] ?? { dia, Meta: 0, Google: 0 };
    byDay[dia][canal] = v;
    perChannel[canal] = (perChannel[canal] ?? 0) + v;
  }
  const series = Object.values(byDay);
  const total = perChannel.Meta + perChannel.Google;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold">Midia / Aquisicao</h1>
        <p className="text-sm text-muted">
          Investimento por canal (BigQuery marketing) e CAC cruzado com FTD do Databricks. Canais podem ter lag de dias.
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
        <StatCard label="Spend total" value={money(total)} tone="bad" icon={<DollarSign size={14} />} />
        <StatCard label="Spend Meta" value={money(perChannel.Meta)} tone="neutral" />
        <StatCard label="Spend Google" value={money(perChannel.Google)} tone="neutral" />
        <StatCard label="FTD (casa)" value={number(cac.data?.ftd)} icon={<UserPlus size={14} />} />
        <StatCard
          label="CAC (aprox)"
          value={cac.data?.cac != null ? money(cac.data.cac, true) : '—'}
          tone="warn"
          icon={<Target size={14} />}
          hint="(Meta+Google) / FTD"
        />
      </div>

      <div className="card p-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-medium text-sm">Spend por canal e dia (Meta + Google)</h2>
          {channels.isLoading && <Spinner className="h-4 w-4 text-muted" />}
        </div>
        {!channels.isLoading && series.length === 0 ? (
          <EmptyState title="Sem dados de spend no periodo" hint="Amplie o periodo (canais tem lag de alguns dias)." />
        ) : (
          <div className="h-80">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={series} margin={{ left: 4, right: 8, top: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#232a33" vertical={false} />
                <XAxis dataKey="dia" stroke="#8b95a3" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis stroke="#8b95a3" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} />
                <Tooltip contentStyle={{ background: '#14181d', border: '1px solid #232a33', borderRadius: 10 }} formatter={(v: number, n) => [money(v), n]} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="Meta" stackId="s" fill="#3b82f6" />
                <Bar dataKey="Google" stackId="s" fill="#16a34a" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
}
