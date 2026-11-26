import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Send, CheckCircle2, XCircle } from 'lucide-react';
import { clsx } from 'clsx';
import { api } from '../lib/api';
import { Modal, Spinner, Field, Select } from './ui';

interface Channel {
  id: string;
  type: string;
  name: string;
  enabled: boolean;
}
interface SendResult {
  channelId: string;
  type: string;
  ok: boolean;
  detail?: string;
}

/** Botao + modal de disparo manual de alerta para canais selecionados. */
export function ManualSendButton({ preselect }: { preselect?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn-ghost btn-sm" onClick={() => setOpen(true)}>
        <Send size={14} /> Disparo manual
      </button>
      {open && <ManualSendModal preselect={preselect} onClose={() => setOpen(false)} />}
    </>
  );
}

function ManualSendModal({ preselect, onClose }: { preselect?: string; onClose: () => void }) {
  const channels = useQuery({ queryKey: ['channels'], queryFn: async () => (await api.get<Channel[]>('/channels')).data });
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [severity, setSeverity] = useState('info');
  const [selected, setSelected] = useState<string[]>(preselect ? [preselect] : []);
  const [results, setResults] = useState<SendResult[] | null>(null);
  const [error, setError] = useState('');

  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const send = useMutation({
    mutationFn: async () =>
      (await api.post('/alerts/manual', { title, message, severity, channelIds: selected })).data,
    onSuccess: (data) => {
      setResults(data.results);
      setError('');
    },
    onError: (e: any) => setError(e.response?.data?.error?.toString?.() ?? e.message),
  });

  const canSend = title.trim() && message.trim() && selected.length > 0 && !send.isPending;

  return (
    <Modal open onClose={onClose} title="Disparo manual de alerta">
      <Field label="Titulo">
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ex.: Aviso operacional" />
      </Field>
      <Field label="Mensagem">
        <textarea className="input h-24" value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Texto que sera enviado aos canais" />
      </Field>
      <Field label="Severidade">
        <Select className="w-full" value={severity} onChange={(e) => setSeverity(e.target.value)}>
          <option value="info">info</option>
          <option value="warning">warning</option>
          <option value="high">high</option>
          <option value="critical">critical</option>
        </Select>
      </Field>
      <Field label="Canais de destino">
        {channels.isLoading ? (
          <Spinner className="h-4 w-4 text-muted" />
        ) : (channels.data?.length ?? 0) === 0 ? (
          <p className="text-xs text-muted">Nenhum canal cadastrado. Crie um canal primeiro.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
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
      </Field>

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
        <button className="btn-primary" onClick={() => send.mutate()} disabled={!canSend}>
          {send.isPending ? <Spinner className="h-4 w-4" /> : <Send size={14} />} Disparar
        </button>
      </div>
    </Modal>
  );
}
