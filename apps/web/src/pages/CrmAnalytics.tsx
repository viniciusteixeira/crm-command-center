import { useQuery } from '@tanstack/react-query';
import { createColumnHelper } from '@tanstack/react-table';
import { AreaChart, Area, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Users, TrendingDown, AlertTriangle, MailWarning } from 'lucide-react';
import { api } from '../lib/api';
import { useFilters } from '../lib/filters';
import { StatCard } from '../components/StatCard';
import { DataTable } from '../components/DataTable';
import { Spinner } from '../components/ui';
import { number, pct } from '../lib/format';

function useMetric(key: string, period?: string) {
  const { brand, period: p } = useFilters();
  return useQuery({
    queryKey: ['metric', key, brand, period ?? p],
    queryFn: async () => (await api.get(`/metrics/query/${key}`, { params: { brand, period: period ?? p } })).data,
  });
}

const colR = createColumnHelper<any>();
const colF = createColumnHelper<any>();

export default function CrmAnalytics() {
  const churn = useMetric('crm_churn_overview', '30d');
  const msg = useMetric('crm_msg_daily');
  const fails = useMetric('crm_fail_reasons');
  const react = useMetric('crm_reactivation_targets', '30d');

  const c = churn.data?.rows?.[0] ?? {};
  const series = (msg.data?.rows ?? []).map((r: any) => ({
    dia: String(r.dia).slice(5, 10),
    enviados: Number(r.enviados) || 0,
    falhas: Number(r.falhas) || 0,
    falha_pct: Number(r.falha_pct) || 0,
  }));

  const reactCols = [
    colR.accessor('jogador', { header: 'Jogador', cell: (x) => <span className="font-mono text-soft">{String(x.getValue())}</span> }),
    colR.accessor('churn_ratio', {
      header: 'Churn',
      meta: { align: 'right' },
      cell: (x) => <span className="text-bad font-medium">{(Number(x.getValue()) * 100).toFixed(0)}%</span>,
    }),
    colR.accessor('ultimo_deposito', { header: 'Ultimo deposito', meta: { align: 'right' }, cell: (x) => <span className="text-soft">{String(x.getValue())}</span> }),
    colR.accessor('dias_sem_depositar', { header: 'Dias s/ depositar', meta: { align: 'right' }, cell: (x) => <span className="text-warn">{String(x.getValue())}</span> }),
  ];
  const failCols = [
    colF.accessor('motivo', { header: 'Motivo da falha', cell: (x) => <span className="text-soft">{String(x.getValue())}</span> }),
    colF.accessor('falhas', { header: 'Falhas', meta: { align: 'right' }, cell: (x) => <span className="text-bad">{number(x.getValue())}</span> }),
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold">CRM Analytics</h1>
        <p className="text-sm text-muted">Uso de mensageria, falhas de entrega e risco de churn.</p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard label="Usuarios (churn)" value={number(c.usuarios)} icon={<Users size={14} />} />
        <StatCard label="Churn medio" value={pct(Number(c.churn_medio) * 100, 1)} tone="bad" icon={<TrendingDown size={14} />} />
        <StatCard label="Alto risco (>=70%)" value={number(c.alto_risco)} tone="warn" icon={<AlertTriangle size={14} />} />
        <StatCard label="Falha mensageria (7d)" value={pct(series.length ? series[series.length - 1].falha_pct : 0, 1)} tone="warn" icon={<MailWarning size={14} />} />
      </div>

      <div className="card p-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-medium text-sm">Mensageria por dia (enviados x falhas)</h2>
          {msg.isLoading && <Spinner className="h-4 w-4 text-muted" />}
        </div>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={series} margin={{ left: 4, right: 8, top: 4 }}>
              <defs>
                <linearGradient id="sg" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#3b82f6" stopOpacity={0.45} />
                  <stop offset="100%" stopColor="#3b82f6" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#232a33" vertical={false} />
              <XAxis dataKey="dia" stroke="#8b95a3" fontSize={11} tickLine={false} axisLine={false} />
              <YAxis stroke="#8b95a3" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => `${(v / 1_000_000).toFixed(1)}M`} />
              <Tooltip contentStyle={{ background: '#14181d', border: '1px solid #232a33', borderRadius: 10 }} formatter={(v: number, n) => [number(v), n]} />
              <Area type="monotone" dataKey="enviados" stroke="#3b82f6" strokeWidth={2} fill="url(#sg)" />
              <Area type="monotone" dataKey="falhas" stroke="#ef4444" strokeWidth={1.5} fillOpacity={0} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <div>
          <h2 className="font-medium text-sm mb-2">Alvos de reativacao (depositou 3-30d, churn alto)</h2>
          {react.isLoading ? <Spinner className="h-5 w-5 text-muted" /> : <DataTable columns={reactCols} data={react.data?.rows ?? []} dense />}
        </div>
        <div>
          <h2 className="font-medium text-sm mb-2">Top motivos de falha de comunicacao</h2>
          {fails.isLoading ? <Spinner className="h-5 w-5 text-muted" /> : <DataTable columns={failCols} data={fails.data?.rows ?? []} dense />}
        </div>
      </div>
    </div>
  );
}
