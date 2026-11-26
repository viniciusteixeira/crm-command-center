import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, XCircle, Loader2 } from 'lucide-react';
import { api } from '../lib/api';
import { Spinner, EmptyState } from '../components/ui';
import { timeAgo } from '../lib/format';

interface Job {
  id: string;
  jobKey: string;
  lastStatus?: string;
  lastRunAt?: string;
  lastError?: string;
  durationMs?: number;
}

export default function Jobs() {
  const list = useQuery({
    queryKey: ['jobs'],
    queryFn: async () => (await api.get<Job[]>('/jobs')).data,
    refetchInterval: 10_000,
  });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">Saude / Jobs</h1>
        <p className="text-sm text-muted">Execucao e cadencia das regras (BullMQ).</p>
      </div>

      {list.isLoading ? (
        <Spinner className="h-5 w-5 text-muted" />
      ) : (list.data?.length ?? 0) === 0 ? (
        <div className="card">
          <EmptyState title="Nenhum job executado ainda" hint="Habilite uma regra e rode para ver a saude aqui." />
        </div>
      ) : (
        <div className="card divide-y divide-border/60">
          {list.data!.map((j) => (
            <div key={j.id} className="px-4 py-3 flex items-center gap-3">
              {j.lastStatus === 'ok' ? (
                <CheckCircle2 size={18} className="text-good" />
              ) : j.lastStatus === 'error' ? (
                <XCircle size={18} className="text-bad" />
              ) : (
                <Loader2 size={18} className="text-muted animate-spin" />
              )}
              <div className="flex-1 min-w-0">
                <div className="font-mono text-sm truncate">{j.jobKey}</div>
                {j.lastError && <div className="text-xs text-bad truncate">{j.lastError}</div>}
              </div>
              {j.durationMs != null && <span className="text-xs text-muted">{j.durationMs}ms</span>}
              <span className="text-xs text-muted w-24 text-right">{j.lastRunAt ? timeAgo(j.lastRunAt) : '—'}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
