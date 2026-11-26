import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Send, CheckCircle2, XCircle } from 'lucide-react';
import { clsx } from 'clsx';
import { api } from '../lib/api';
import { Modal, Spinner } from './ui';

interface Channel {
  id: string;
  type: string;
  name: string;
}
interface SendResult {
  channelId: string;
  type: string;
  ok: boolean;
  detail?: string;
}

/** Modal que envia um alerta EXISTENTE para canais selecionados. */
export function SendAlertModal({ alertId, onClose }: { alertId: string; onClose: () => void }) {
  const channels = useQuery({ queryKey: ['channels'], queryFn: async () => (await api.get<Channel[]>('/channels')).data });
  const [selected, setSelected] = useState<string[]>([]);
  const [results, setResults] = useState<SendResult[] | null>(null);
  const [error, setError] = useState('');

  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const send = useMutation({
    mutationFn: async () => (await api.post(`/alerts/${alertId}/send`, { channelIds: selected })).data,
    onSuccess: (data) => {
      setResults(data.results);
      setError('');
    },
    onError: (e: any) => setError(e.response?.data?.error?.toString?.() ?? e.message),
  });

  return (
    <Modal open onClose={onClose} title="Enviar alerta para canais">
      {channels.isLoading ? (
        <Spinner className="h-4 w-4 text-muted" />
      ) : (channels.data?.length ?? 0) === 0 ? (
        <p className="text-xs text-muted">Nenhum canal cadastrado.</p>
      ) : (
        <div className="flex flex-wrap gap-2 mb-3">
          {channels.data!.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => toggle(c.id)}
              className={clsx(
                'chip border',
                selected.includes(c.id) ? 'border-brand bg-brand/15 text-brand' : 'border-border text-muted',
              )}
            >
              {c.type} · {c.name}
            </button>
          ))}
        </div>
      )}

      {results && (
        <div className="mb-3 space-y-1">
          {results.map((r) => (
            <div key={r.channelId} className="flex items-center gap-2 text-xs">
              {r.ok ? <CheckCircle2 size={14} className="text-good" /> : <XCircle size={14} className="text-bad" />}
              <span className="font-mono">{r.type}</span>
              {!r.ok && <span className="text-bad">{r.detail}</span>}
            </div>
          ))}
        </div>
      )}
      {error && <div className="text-bad text-sm mb-2">{error}</div>}

      <div className="flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose}>
          {results ? 'Fechar' : 'Cancelar'}
        </button>
        <button className="btn-primary" onClick={() => send.mutate()} disabled={selected.length === 0 || send.isPending}>
          {send.isPending ? <Spinner className="h-4 w-4" /> : <Send size={14} />} Enviar
        </button>
      </div>
    </Modal>
  );
}
