import { useMutation, useQuery } from '@tanstack/react-query';
import { Bot, ExternalLink } from 'lucide-react';
import { playerBackofficeUrl, metricLabel } from '@crm/shared';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { SeverityBadge, StatusBadge } from './SeverityBadge';
import { Modal, Spinner } from './ui';
import { alertValue, timeAgo } from '../lib/format';

export function AlertDetail({
  id,
  onClose,
  onChanged,
}: {
  id: string | null;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const detail = useQuery({
    queryKey: ['alert', id],
    queryFn: async () => (await api.get(`/alerts/${id}`)).data,
    enabled: !!id,
  });

  const setStatus = useMutation({
    mutationFn: async (status: string) => api.patch(`/alerts/${id}/status`, { status }),
    onSuccess: () => {
      detail.refetch();
      onChanged?.();
    },
  });

  const a = detail.data;
  const payload = a?.payload ?? {};
  const playerId = payload.userId ?? a?.entityId;
  const bkoUrl = playerBackofficeUrl(a?.brand ?? payload.brand, playerId);

  return (
    <Modal open={!!id} onClose={onClose} title={a?.title ?? 'Alerta'} wide>
      {detail.isLoading || !a ? (
        <div className="flex items-center gap-2 text-muted">
          <Spinner className="h-4 w-4" /> Carregando...
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <SeverityBadge severity={a.severity} />
            <StatusBadge status={a.status} />
            <span className="text-xs text-muted">{a.alertType}</span>
          </div>

          {a.summaryAi && (
            <div className="card bg-panel-2 p-3">
              <div className="flex items-center gap-2 text-xs text-muted mb-1">
                <Bot size={14} /> Resumo da IA
              </div>
              <p className="text-sm text-soft leading-relaxed whitespace-pre-line">{a.summaryAi}</p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
            {payload.metric && <Info k="Metrica" v={metricLabel(payload.metric)} />}
            {playerId && (
              <div>
                <span className="text-muted">Jogador: </span>
                <span className="text-soft font-medium">{playerId}</span>
                {bkoUrl && (
                  <a
                    href={bkoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-brand text-xs ml-2 hover:underline"
                  >
                    BKO <ExternalLink size={12} />
                  </a>
                )}
              </div>
            )}
            {payload.currentValue !== undefined && (
              <Info k="Valor atual" v={alertValue(payload.metric, payload.currentValue)} />
            )}
            {payload.expectedValue !== undefined && (
              <Info k="Esperado" v={alertValue(payload.metric, payload.expectedValue)} />
            )}
            {payload.deviationPct !== undefined && <Info k="Desvio %" v={`${payload.deviationPct}%`} />}
            {payload.mainDriver && <Info k="Driver" v={payload.mainDriver} />}
          </div>

          <div>
            <div className="label">Acao recomendada</div>
            <p className="text-sm text-soft">{payload.recommendedAction}</p>
          </div>

          <div>
            <div className="label">Linha do tempo</div>
            <div className="space-y-1">
              {(a.events ?? []).map((e: any) => (
                <div key={e.id} className="text-xs text-muted flex gap-2">
                  <span className="text-soft">{e.type}</span>
                  {e.channel && <span>· {e.channel}</span>}
                  <span className="ml-auto">{timeAgo(e.createdAt)}</span>
                </div>
              ))}
            </div>
          </div>

          {isAdmin && (
            <div className="flex gap-2 pt-2 border-t border-border">
              <button className="btn-ghost btn-sm" disabled={setStatus.isPending} onClick={() => setStatus.mutate('ack')}>
                Reconhecer
              </button>
              <button
                className="btn-primary btn-sm"
                disabled={setStatus.isPending}
                onClick={() => setStatus.mutate('resolved')}
              >
                Resolver
              </button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function Info({ k, v }: { k: string; v: any }) {
  return (
    <div>
      <span className="text-muted">{k}: </span>
      <span className="text-soft font-medium">{String(v)}</span>
    </div>
  );
}
