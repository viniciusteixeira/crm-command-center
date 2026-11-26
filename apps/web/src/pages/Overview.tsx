import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { TrendingUp, TrendingDown, Wallet, Users, Gift, Target } from 'lucide-react';
import { api } from '../lib/api';
import { useFilters } from '../lib/filters';
import { StatCard } from '../components/StatCard';
import { Spinner } from '../components/ui';
import { money, number } from '../lib/format';

interface QResult {
  columns: string[];
  rows: Record<string, any>[];
}

function useMetric(key: string) {
  const { brand, period } = useFilters();
  return useQuery({
    queryKey: ['metric', key, brand, period],
    queryFn: async () => (await api.get<QResult>(`/metrics/query/${key}`, { params: { brand, period } })).data,
  });
}

export default function Overview() {
  const kpi = useMetric('kpi_overview');
  const daily = useMetric('ggr_daily');
  const row = kpi.data?.rows?.[0] ?? {};

  const series = (daily.data?.rows ?? []).map((r) => ({
    dia: String(r.dia ?? '').slice(5, 10),
    ggr: Number(r.ggr) || 0,
    deposito: Number(r.deposito) || 0,
    saque: Number(r.saque) || 0,
  }));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold">Visao Geral</h1>
        <p className="text-sm text-muted">KPIs financeiros do periodo selecionado.</p>
      </div>

      {kpi.isLoading ? (
        <div className="flex items-center gap-2 text-muted">
          <Spinner className="h-4 w-4" /> Carregando KPIs...
        </div>
      ) : kpi.isError ? (
        <div className="card p-4 text-bad text-sm">
          Erro ao carregar KPIs. Verifique a fonte Databricks em Fontes de Dados.
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          <StatCard label="Deposito" value={money(row.deposito)} icon={<Wallet size={14} />} tone="good" />
          <StatCard label="Saque" value={money(row.saque)} icon={<TrendingDown size={14} />} tone="bad" />
          <StatCard label="GGR total" value={money(row.ggr_total)} icon={<TrendingUp size={14} />} />
          <StatCard
            label="Net deposit"
            value={money(row.net_deposit)}
            tone={Number(row.net_deposit) >= 0 ? 'good' : 'bad'}
            icon={<Target size={14} />}
          />
          <StatCard label="FTD" value={number(row.ftd_qty)} hint={money(row.ftd_amount)} icon={<Users size={14} />} />
          <StatCard label="Incentivo" value={money(row.incentivo)} tone="warn" icon={<Gift size={14} />} />
        </div>
      )}

      <div className="card p-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-medium text-sm">GGR / Deposito / Saque por dia</h2>
          {daily.isLoading && <Spinner className="h-4 w-4 text-muted" />}
        </div>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={series} margin={{ left: 4, right: 8, top: 4 }}>
              <defs>
                <linearGradient id="g1" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#16a34a" stopOpacity={0.5} />
                  <stop offset="100%" stopColor="#16a34a" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#232a33" vertical={false} />
              <XAxis dataKey="dia" stroke="#8b95a3" fontSize={11} tickLine={false} axisLine={false} />
              <YAxis
                stroke="#8b95a3"
                fontSize={11}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v) => `${(v / 1_000_000).toFixed(1)}M`}
              />
              <Tooltip
                contentStyle={{ background: '#14181d', border: '1px solid #232a33', borderRadius: 10 }}
                labelStyle={{ color: '#cdd5df' }}
                formatter={(v: number, n) => [money(v), n]}
              />
              <Area type="monotone" dataKey="ggr" stroke="#16a34a" strokeWidth={2} fill="url(#g1)" />
              <Area type="monotone" dataKey="deposito" stroke="#3b82f6" strokeWidth={1.5} fillOpacity={0} />
              <Area type="monotone" dataKey="saque" stroke="#ef4444" strokeWidth={1.5} fillOpacity={0} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
