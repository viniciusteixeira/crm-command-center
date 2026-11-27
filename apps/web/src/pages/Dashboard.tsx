import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  XCircle,
  Loader2,
  Activity,
  CalendarClock,
  ArrowRight,
} from 'lucide-react';
import { clsx } from 'clsx';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../lib/api';
import { StatCard } from '../components/StatCard';
import { SeverityBadge } from '../components/SeverityBadge';
import { AlertDetail } from '../components/AlertDetail';
import { Spinner, EmptyState } from '../components/ui';
import { number, timeAgo } from '../lib/format';

interface Summary {
  open: { total: number; critical: number; high: number; warning: number; info: number };
  status: { open: number; ack: number; resolved: number };
  today: { total: number; critical: number };
  rules: { total: number; enabled: number };
  jobs: {
    total: number;
    ok: number;
    error: number;
    running: number;
    list: { jobKey: string; lastStatus?: string; lastRunAt?: string; durationMs?: number; lastError?: string }[];
  };
  hourly: { hour: number; critical: number; high: number; other: number }[];
  recent: {
    id: string;
    severity: string;
    title: string;
    alertType: string;
    brand?: string;
    createdAt: string;
    summaryAi?: string;
    rule?: { name: string };
  }[];
}

export default function Dashboard() {
  const [openId, setOpenId] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['alerts-summary'],
    queryFn: async () => (await api.get<Summary>('/alerts/summary')).data,
    refetchInterval: 15_000,
  });

  const s = q.data;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold">Dashboard</h1>
          <p className="text-sm text-muted">Central de alertas do dia — situacao atual, execucoes e principais problemas.</p>
        </div>
        {q.isFetching && <Spinner className="h-4 w-4 text-muted" />}
      </div>

      {!s ? (
        <div className="flex items-center gap-2 text-muted">
          <Spinner className="h-4 w-4" /> Carregando...
        </div>
      ) : (
        <>
          {/* cards de severidade (abertos) */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <StatCard label="Abertos (dia)" value={number(s.open.total)} icon={<Bell size={14} />} />
            <StatCard label="Criticos" value={number(s.open.critical)} tone="bad" icon={<AlertTriangle size={14} />} />
            <StatCard label="Altos" value={number(s.open.high)} tone="warn" />
            <StatCard label="Atencao" value={number(s.open.warning)} tone="warn" />
            <StatCard label="Total do dia" value={number(s.today.total)} hint={`${s.today.critical} criticos`} icon={<CalendarClock size={14} />} />
            <StatCard label="Resolvidos (dia)" value={number(s.status.resolved)} tone="good" icon={<CheckCircle2 size={14} />} />
          </div>

          {s.today.total > 0 && (
            <div className="card p-4">
              <h2 className="font-medium text-sm mb-3">Alertas por hora</h2>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={s.hourly.map((h) => ({ ...h, label: `${String(h.hour).padStart(2, '0')}h` }))}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#232a33" vertical={false} />
                    <XAxis dataKey="label" stroke="#8b95a3" fontSize={11} tickLine={false} axisLine={false} />
                    <YAxis stroke="#8b95a3" fontSize={11} tickLine={false} axisLine={false} allowDecimals={false} />
                    <Tooltip
                      cursor={{ fill: 'rgba(255,255,255,0.03)' }}
                      contentStyle={{ background: '#14181d', border: '1px solid #232a33', borderRadius: 10 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="critical" name="Critico" stackId="s" fill="#ef4444" />
                    <Bar dataKey="high" name="Alto" stackId="s" fill="#f59e0b" />
                    <Bar dataKey="other" name="Atencao / info" stackId="s" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div className="grid lg:grid-cols-3 gap-4">
            {/* problemas do dia / alertas recentes */}
            <div className="lg:col-span-2 card p-4">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-medium text-sm flex items-center gap-2">
                  <AlertTriangle size={15} className="text-warn" /> Principais problemas do dia
                </h2>
                <Link to="/alertas" className="text-xs text-brand hover:underline flex items-center gap-1">
                  ver todos <ArrowRight size={12} />
                </Link>
              </div>
              {s.recent.length === 0 ? (
                <EmptyState title="Nenhum alerta aberto" hint="Tudo sob controle. Habilite regras para monitorar." />
              ) : (
                <div className="divide-y divide-border/60 -mx-1">
                  {s.recent.map((a) => (
                    <button
                      key={a.id}
                      onClick={() => setOpenId(a.id)}
                      className="w-full text-left flex items-start gap-3 px-1 py-2.5 hover:bg-panel-2/50 rounded"
                    >
                      <SeverityBadge severity={a.severity} />
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium truncate">{a.title}</div>
                        <div className="text-xs text-muted truncate">
                          {a.summaryAi || a.rule?.name || a.alertType}
                        </div>
                      </div>
                      <span className="text-xs text-muted whitespace-nowrap">{timeAgo(a.createdAt)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* queries / jobs rodando */}
            <div className="card p-4">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-medium text-sm flex items-center gap-2">
                  <Activity size={15} className="text-info" /> Queries / Jobs
                </h2>
                <Link to="/jobs" className="text-xs text-brand hover:underline">detalhes</Link>
              </div>
              <div className="flex flex-wrap gap-2 mb-3 text-xs">
                <span className="chip bg-brand/15 text-brand">{s.rules.enabled} regras ativas</span>
                <span className="chip bg-good/15 text-good">{s.jobs.ok} ok</span>
                {s.jobs.running > 0 && <span className="chip bg-info/15 text-info">{s.jobs.running} rodando</span>}
                {s.jobs.error > 0 && <span className="chip bg-bad/15 text-bad">{s.jobs.error} erro</span>}
              </div>
              {s.jobs.list.length === 0 ? (
                <p className="text-xs text-muted">Nenhuma execucao ainda. Ligue uma regra e rode.</p>
              ) : (
                <div className="space-y-1.5 max-h-72 overflow-auto">
                  {s.jobs.list.slice(0, 12).map((j) => (
                    <div key={j.jobKey} className="flex items-center gap-2 text-xs">
                      {j.lastStatus === 'ok' ? (
                        <CheckCircle2 size={14} className="text-good shrink-0" />
                      ) : j.lastStatus === 'error' ? (
                        <XCircle size={14} className="text-bad shrink-0" />
                      ) : (
                        <Loader2 size={14} className="text-muted animate-spin shrink-0" />
                      )}
                      <span className="font-mono truncate flex-1">{j.jobKey.replace('rule:', '')}</span>
                      <span className={clsx('text-muted whitespace-nowrap', j.lastStatus === 'error' && 'text-bad')}>
                        {j.lastRunAt ? timeAgo(j.lastRunAt) : '—'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      <AlertDetail id={openId} onClose={() => setOpenId(null)} onChanged={() => q.refetch()} />
    </div>
  );
}
