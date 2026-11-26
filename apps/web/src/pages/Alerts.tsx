import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Send } from 'lucide-react';
import { api } from '../lib/api';
import { SeverityBadge, StatusBadge } from '../components/SeverityBadge';
import { Spinner, EmptyState, Select } from '../components/ui';
import { AlertDetail } from '../components/AlertDetail';
import { ManualSendButton } from '../components/ManualSend';
import { SendAlertModal } from '../components/SendAlert';
import { useAuth } from '../lib/auth';
import { timeAgo } from '../lib/format';

interface AlertRow {
  id: string;
  alertType: string;
  severity: string;
  status: string;
  title: string;
  brand?: string;
  summaryAi?: string;
  createdAt: string;
  rule?: { name: string };
}

export default function Alerts() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [severity, setSeverity] = useState('');
  const [status, setStatus] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [sendId, setSendId] = useState<string | null>(null);
  const isAdmin = user?.role === 'admin';

  const list = useQuery({
    queryKey: ['alerts', severity, status],
    queryFn: async () =>
      (await api.get<AlertRow[]>('/alerts', { params: { severity: severity || undefined, status: status || undefined } }))
        .data,
    refetchInterval: 15_000,
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold">Alertas</h1>
          <p className="text-sm text-muted">Alertas gerados pelas regras, com resumo da IA.</p>
        </div>
        <div className="flex gap-2">
          {user?.role === 'admin' && <ManualSendButton />}
          <Select value={severity} onChange={(e) => setSeverity(e.target.value)}>
            <option value="">Severidade: todas</option>
            <option value="critical">Critico</option>
            <option value="high">Alta</option>
            <option value="warning">Atencao</option>
            <option value="info">Info</option>
          </Select>
          <Select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Status: todos</option>
            <option value="open">Aberto</option>
            <option value="ack">Reconhecido</option>
            <option value="resolved">Resolvido</option>
          </Select>
        </div>
      </div>

      {list.isLoading ? (
        <div className="flex items-center gap-2 text-muted">
          <Spinner className="h-4 w-4" /> Carregando...
        </div>
      ) : (list.data?.length ?? 0) === 0 ? (
        <div className="card">
          <EmptyState
            title="Nenhum alerta ainda"
            hint="Habilite uma regra e rode o job (ou aguarde a cadencia) para gerar alertas."
          />
        </div>
      ) : (
        <div className="card divide-y divide-border/60">
          {list.data!.map((a) => (
            <div key={a.id} className="px-4 py-3 hover:bg-panel-2/50 flex items-center gap-3">
              <button onClick={() => setOpenId(a.id)} className="flex-1 min-w-0 text-left flex items-center gap-3">
                <SeverityBadge severity={a.severity} />
                <div className="flex-1 min-w-0">
                  <div className="font-medium truncate">{a.title}</div>
                  <div className="text-xs text-muted truncate">
                    {a.rule?.name ?? a.alertType} {a.brand ? `· ${a.brand}` : ''}
                  </div>
                </div>
              </button>
              <StatusBadge status={a.status} />
              <span className="text-xs text-muted flex items-center gap-1 w-24 justify-end">
                <Clock size={12} /> {timeAgo(a.createdAt)}
              </span>
              {isAdmin && (
                <button
                  className="btn-ghost btn-sm shrink-0"
                  title="Enviar para canal"
                  onClick={() => setSendId(a.id)}
                >
                  <Send size={14} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <AlertDetail id={openId} onClose={() => setOpenId(null)} onChanged={() => qc.invalidateQueries({ queryKey: ['alerts'] })} />
      {sendId && <SendAlertModal alertId={sendId} onClose={() => setSendId(null)} />}
    </div>
  );
}
