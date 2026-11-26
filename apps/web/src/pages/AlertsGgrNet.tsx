import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createColumnHelper } from '@tanstack/react-table';
import { AlertTriangle, Copy, Download, RefreshCw } from 'lucide-react';
import { clsx } from 'clsx';
import { api } from '../lib/api';
import { useFilters } from '../lib/filters';
import { DataTable } from '../components/DataTable';
import { StatCard } from '../components/StatCard';
import { Spinner } from '../components/ui';
import { money, number, pct } from '../lib/format';

interface Drenador {
  jogador: number | string;
  deposito: number;
  saque: number;
  saq_dep_pct: number;
  incentivo: number;
  net_casa: number;
}

const col = createColumnHelper<Drenador>();

function colored(v: number, invert = false) {
  const good = invert ? v < 0 : v >= 0;
  return clsx('font-medium', good ? 'text-good' : 'text-bad');
}

const TABS = [
  { key: 'drenadores', label: 'Drenadores' },
  { key: 'maiores', label: 'Maiores (0-1)' },
  { key: 'alertas', label: 'Alertas' },
] as const;

export default function AlertsGgrNet() {
  const { brand, period } = useFilters();
  const [tab, setTab] = useState<(typeof TABS)[number]['key']>('drenadores');

  const q = useQuery({
    queryKey: ['drenadores', brand, period],
    queryFn: async () =>
      (await api.get(`/metrics/query/drenadores_ggr_net`, { params: { brand, period } })).data,
  });

  const rows: Drenador[] = useMemo(() => (q.data?.rows ?? []) as Drenador[], [q.data]);

  const view = useMemo(() => {
    if (tab === 'maiores') return [...rows].sort((a, b) => Number(b.deposito) - Number(a.deposito));
    if (tab === 'alertas') return rows.filter((r) => Number(r.net_casa) < 0);
    return rows; // drenadores: ja vem ordenado por net_casa asc
  }, [rows, tab]);

  const totals = useMemo(() => {
    const sum = (k: keyof Drenador) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
    return {
      count: rows.length,
      deposito: sum('deposito'),
      saque: sum('saque'),
      incentivo: sum('incentivo'),
      net: sum('net_casa'),
    };
  }, [rows]);

  const columns = [
    col.accessor('jogador', {
      header: 'Jogador',
      cell: (c) => <span className="font-mono text-soft">{String(c.getValue())}</span>,
    }),
    col.accessor('deposito', {
      header: 'Deposito',
      meta: { align: 'right' },
      cell: (c) => <span className="text-soft">{money(c.getValue())}</span>,
    }),
    col.accessor('saque', {
      header: 'Saque',
      meta: { align: 'right' },
      cell: (c) => <span className="text-bad">{money(c.getValue())}</span>,
    }),
    col.accessor('saq_dep_pct', {
      header: 'Saq/Dep %',
      meta: { align: 'right' },
      cell: (c) => <span className="text-soft">{pct(c.getValue())}</span>,
    }),
    col.accessor('incentivo', {
      header: 'Incentivo',
      meta: { align: 'right' },
      cell: (c) => <span className="text-warn">{money(c.getValue())}</span>,
    }),
    col.accessor('net_casa', {
      header: 'Net casa',
      meta: { align: 'right' },
      cell: (c) => <span className={colored(Number(c.getValue()))}>{money(c.getValue())}</span>,
    }),
  ];

  function copyIds() {
    navigator.clipboard.writeText(view.map((r) => r.jogador).join('\n'));
  }
  function exportCsv() {
    const header = ['jogador', 'deposito', 'saque', 'saq_dep_pct', 'incentivo', 'net_casa'];
    const lines = [header.join(',')].concat(
      view.map((r) => header.map((h) => r[h as keyof Drenador]).join(',')),
    );
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `drenadores_${brand}_${period}.csv`;
    a.click();
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-lg font-semibold flex items-center gap-2">
            <AlertTriangle size={18} className="text-warn" /> Alertas GGR / Net
          </h1>
          <p className="text-sm text-muted">
            Jogadores que mais estao tirando dinheiro da casa no periodo. Clique numa linha para abrir o perfil.
          </p>
        </div>
        <button className="btn-ghost btn-sm" onClick={() => q.refetch()}>
          <RefreshCw size={14} className={q.isFetching ? 'animate-spin' : ''} /> Atualizar
        </button>
      </div>

      {/* tabs */}
      <div className="flex items-center gap-1 border-b border-border">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={clsx(
              'px-3 py-2 text-sm border-b-2 -mb-px transition-colors',
              tab === t.key ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-soft',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* cards resumo */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <StatCard label="Drenadores" value={number(totals.count)} />
        <StatCard label="Deposito inflado" value={money(totals.deposito)} tone="good" />
        <StatCard label="Saque gerado" value={money(totals.saque)} tone="bad" />
        <StatCard label="Incentivo torrado" value={money(totals.incentivo)} tone="warn" />
        <StatCard label="Net casa" value={money(totals.net)} tone={totals.net >= 0 ? 'good' : 'bad'} />
      </div>

      {/* acoes + tabela */}
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted">
          {q.data?.cached ? 'cache' : 'consulta direta'} · {number(view.length)} linhas
        </span>
        <div className="flex gap-2">
          <button className="btn-ghost btn-sm" onClick={copyIds}>
            <Copy size={14} /> Copiar IDs
          </button>
          <button className="btn-ghost btn-sm" onClick={exportCsv}>
            <Download size={14} /> Exportar CSV
          </button>
        </div>
      </div>

      {q.isLoading ? (
        <div className="flex items-center gap-2 text-muted py-10 justify-center">
          <Spinner className="h-5 w-5" /> Consultando Databricks...
        </div>
      ) : q.isError ? (
        <div className="card p-4 text-bad text-sm">
          Erro ao consultar. Confira a query <span className="font-mono">drenadores_ggr_net</span> e a fonte Databricks.
        </div>
      ) : (
        <DataTable columns={columns} data={view} dense />
      )}
    </div>
  );
}
