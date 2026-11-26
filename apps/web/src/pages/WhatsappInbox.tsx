import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageCircle, Send, Save, Copy, Settings2, CheckCircle2 } from 'lucide-react';
import { clsx } from 'clsx';
import { api } from '../lib/api';
import { Spinner, Field } from '../components/ui';
import { timeAgo } from '../lib/format';

interface Conversation {
  contact: string;
  contactName: string | null;
  lastBody: string | null;
  lastAt: string;
  count: number;
}
interface WaMsg {
  id: string;
  direction: 'in' | 'out';
  body: string | null;
  status: string | null;
  timestamp: string;
}

export default function WhatsappInbox() {
  const [active, setActive] = useState<string | null>(null);
  const [showConfig, setShowConfig] = useState(false);

  const cfg = useQuery({ queryKey: ['wa-official-cfg'], queryFn: async () => (await api.get('/whatsapp/official/config')).data });
  const convs = useQuery({
    queryKey: ['wa-conversations'],
    queryFn: async () => (await api.get('/whatsapp/official/conversations')).data.conversations as Conversation[],
    refetchInterval: 10000,
  });

  const configured = cfg.data?.configured;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold flex items-center gap-2">
            <MessageCircle size={18} className="text-good" /> Conversas — WhatsApp Oficial
          </h1>
          <p className="text-sm text-muted">Mensagens recebidas via Meta Cloud API (webhook) e respostas.</p>
        </div>
        <button className="btn-ghost btn-sm" onClick={() => setShowConfig((v) => !v)}>
          <Settings2 size={14} /> Configuração
        </button>
      </div>

      {(showConfig || !configured) && <OfficialConfig data={cfg.data} onSaved={() => cfg.refetch()} />}

      {configured && (
        <div className="grid grid-cols-1 md:grid-cols-[300px_1fr] gap-3" style={{ minHeight: 480 }}>
          {/* conversas */}
          <div className="card overflow-hidden flex flex-col">
            <div className="px-3 py-2 border-b border-border text-xs text-muted">
              {convs.data?.length ?? 0} conversa(s)
            </div>
            <div className="flex-1 overflow-auto divide-y divide-border/60">
              {convs.isLoading ? (
                <div className="p-4"><Spinner className="h-4 w-4 text-muted" /></div>
              ) : (convs.data?.length ?? 0) === 0 ? (
                <div className="p-4 text-xs text-muted">Nenhuma conversa ainda. Elas aparecem quando alguém enviar mensagem para o número.</div>
              ) : (
                convs.data!.map((c) => (
                  <button
                    key={c.contact}
                    onClick={() => setActive(c.contact)}
                    className={clsx('w-full text-left px-3 py-2.5 hover:bg-panel-2/50', active === c.contact && 'bg-panel-2')}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-sm truncate">{c.contactName || c.contact}</span>
                      <span className="text-[10px] text-muted">{timeAgo(c.lastAt)}</span>
                    </div>
                    <div className="text-xs text-muted truncate">{c.lastBody}</div>
                  </button>
                ))
              )}
            </div>
          </div>

          {/* thread */}
          {active ? (
            <Thread contact={active} />
          ) : (
            <div className="card grid place-items-center text-muted text-sm">Selecione uma conversa</div>
          )}
        </div>
      )}
    </div>
  );
}

function Thread({ contact }: { contact: string }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const msgs = useQuery({
    queryKey: ['wa-messages', contact],
    queryFn: async () => (await api.get('/whatsapp/official/messages', { params: { contact } })).data.messages as WaMsg[],
    refetchInterval: 8000,
  });
  const send = useMutation({
    mutationFn: async () => (await api.post('/whatsapp/official/send', { to: contact, text })).data,
    onSuccess: () => {
      setText('');
      qc.invalidateQueries({ queryKey: ['wa-messages', contact] });
      qc.invalidateQueries({ queryKey: ['wa-conversations'] });
    },
    onError: (e: any) => alert(e.response?.data?.detail ?? 'falha ao enviar'),
  });

  return (
    <div className="card flex flex-col overflow-hidden">
      <div className="px-4 py-2 border-b border-border text-sm font-medium">{contact}</div>
      <div className="flex-1 overflow-auto p-4 space-y-2">
        {msgs.isLoading ? (
          <Spinner className="h-4 w-4 text-muted" />
        ) : (
          (msgs.data ?? []).map((m) => (
            <div key={m.id} className={clsx('flex', m.direction === 'out' ? 'justify-end' : 'justify-start')}>
              <div
                className={clsx(
                  'max-w-[75%] rounded-lg px-3 py-1.5 text-sm',
                  m.direction === 'out' ? 'bg-brand/20 text-ink' : 'bg-panel-2 text-soft',
                )}
              >
                <div className="whitespace-pre-wrap break-words">{m.body}</div>
                <div className="text-[10px] text-muted mt-0.5 text-right">
                  {timeAgo(m.timestamp)}
                  {m.direction === 'out' && m.status ? ` · ${m.status}` : ''}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
      <div className="border-t border-border p-2 flex gap-2">
        <input
          className="input flex-1"
          placeholder="Escreva uma mensagem..."
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && text.trim() && send.mutate()}
        />
        <button className="btn-primary btn-sm" disabled={!text.trim() || send.isPending} onClick={() => send.mutate()}>
          {send.isPending ? <Spinner className="h-4 w-4" /> : <Send size={14} />}
        </button>
      </div>
      <p className="px-3 pb-2 text-[10px] text-muted">
        Obs.: pela Meta, respostas fora da janela de 24h exigem template aprovado.
      </p>
    </div>
  );
}

function OfficialConfig({ data, onSaved }: { data: any; onSaved: () => void }) {
  const [form, setForm] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState(false);
  const save = useMutation({
    mutationFn: async () => {
      const clean = Object.fromEntries(Object.entries(form).filter(([, v]) => v && !v.includes('••••')));
      return api.put('/whatsapp/official/config', clean);
    },
    onSuccess: onSaved,
  });
  const c = data?.config ?? {};
  const fields: [string, string, string?][] = [
    ['phoneNumberId', 'Phone Number ID', 'ID do número (Meta)'],
    ['token', 'Access Token', 'token permanente do app'],
    ['verifyToken', 'Verify Token', 'qualquer string (a mesma na Meta)'],
    ['appSecret', 'App Secret', 'para validar a assinatura (opcional)'],
  ];

  return (
    <div className="card p-4 space-y-3">
      <div className="flex items-center gap-2">
        <Settings2 size={16} className="text-info" />
        <h2 className="font-medium text-sm">Configuração do WhatsApp Oficial (Meta)</h2>
      </div>
      <div className="grid grid-cols-2 gap-x-4">
        {fields.map(([k, label, ph]) => (
          <Field key={k} label={label}>
            <input
              className="input"
              placeholder={ph}
              value={form[k] ?? c[k] ?? ''}
              onChange={(e) => setForm({ ...form, [k]: e.target.value })}
            />
          </Field>
        ))}
      </div>
      <div>
        <label className="label">Webhook URL (cole na Meta → Callback URL)</label>
        <div className="flex gap-2">
          <input className="input flex-1 font-mono text-xs" readOnly value={data?.webhookUrl ?? ''} />
          <button
            className="btn-ghost btn-sm"
            onClick={() => {
              navigator.clipboard.writeText(data?.webhookUrl ?? '');
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? <CheckCircle2 size={14} className="text-good" /> : <Copy size={14} />}
          </button>
        </div>
        <p className="text-[11px] text-muted mt-1">
          O "Verify Token" acima deve ser o mesmo cadastrado na Meta. Em dev local, exponha a API com um túnel
          (ex.: ngrok) para a Meta alcançar este webhook.
        </p>
      </div>
      <button className="btn-primary btn-sm" disabled={save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? <Spinner className="h-4 w-4" /> : <Save size={14} />} Salvar
      </button>
    </div>
  );
}
