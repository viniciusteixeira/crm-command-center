import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Send,
  Plus,
  Pencil,
  CheckCircle2,
  XCircle,
  Mail,
  Slack,
  MessageCircle,
  Webhook,
  QrCode,
  RefreshCw,
  LogOut,
  Upload,
  Square,
  ImagePlus,
  X,
  Save,
  Copy,
} from 'lucide-react';
import { api } from '../lib/api';
import { timeAgo } from '../lib/format';
import { Modal, Spinner, Field, Toggle, Select, EmptyState } from '../components/ui';
import { ManualSendButton } from '../components/ManualSend';

interface Channel {
  id: string;
  type: string;
  name: string;
  enabled: boolean;
  config: Record<string, any>;
}

const FIELDS: Record<string, { key: string; label: string; placeholder?: string }[]> = {
  email: [
    { key: 'host', label: 'SMTP host', placeholder: 'smtp.gmail.com' },
    { key: 'port', label: 'Porta', placeholder: '587' },
    { key: 'secure', label: 'Secure (true/false)', placeholder: 'false' },
    { key: 'user', label: 'Usuario' },
    { key: 'pass', label: 'Senha' },
    { key: 'fromName', label: 'From (nome)', placeholder: 'CRM Command Center' },
    { key: 'fromEmail', label: 'From (email)', placeholder: 'alertas@empresa.com' },
    { key: 'to', label: 'Destinatarios (virgula)', placeholder: 'a@x.com, b@y.com' },
  ],
  slack: [{ key: 'webhookUrl', label: 'Webhook URL', placeholder: 'https://hooks.slack.com/...' }],
  telegram: [
    { key: 'botToken', label: 'Bot token', placeholder: '123456:ABC-DEF...' },
    { key: 'chatId', label: 'Chat ID (grupo/canal)', placeholder: '-1001234567890' },
  ],
  webhook: [
    { key: 'url', label: 'URL', placeholder: 'https://webhook.site/...' },
    { key: 'token', label: 'Token (opcional)' },
  ],
};

const META_FIELDS = [
  { key: 'phoneNumberId', label: 'Phone Number ID (Meta)' },
  { key: 'token', label: 'Token (Meta)' },
  { key: 'to', label: 'Destinatarios (virgula)', placeholder: '5511999999999' },
];

const ICON: Record<string, any> = {
  email: Mail,
  slack: Slack,
  whatsapp: MessageCircle,
  telegram: Send,
  webhook: Webhook,
};

export default function Channels() {
  const qc = useQueryClient();
  const [edit, setEdit] = useState<Channel | null>(null);
  const [creating, setCreating] = useState(false);
  const [testRes, setTestRes] = useState<Record<string, { ok: boolean; detail?: string }>>({});

  const list = useQuery({ queryKey: ['channels'], queryFn: async () => (await api.get<Channel[]>('/channels')).data });
  const test = useMutation({
    mutationFn: async (id: string) => (await api.post(`/channels/${id}/test`)).data,
    onSuccess: (data, id) => setTestRes((p) => ({ ...p, [id]: data })),
  });
  const toggle = useMutation({
    mutationFn: async (c: Channel) => api.put(`/channels/${c.id}`, { enabled: !c.enabled }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['channels'] }),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold">Canais de notificacao</h1>
          <p className="text-sm text-muted">E-mail, Slack, WhatsApp, Telegram e Webhook. Tokens criptografados.</p>
        </div>
        <div className="flex gap-2">
          <ManualSendButton />
          <button className="btn-primary btn-sm" onClick={() => setCreating(true)}>
            <Plus size={14} /> Novo canal
          </button>
        </div>
      </div>

      <WhatsappConnection />

      {list.isLoading ? (
        <Spinner className="h-5 w-5 text-muted" />
      ) : (list.data?.length ?? 0) === 0 ? (
        <div className="card">
          <EmptyState title="Sem canais" hint="Crie um canal para receber alertas." />
        </div>
      ) : (
        <div className="grid md:grid-cols-3 gap-3">
          {list.data!.map((c) => {
            const Icon = ICON[c.type] ?? Send;
            const res = testRes[c.id];
            return (
              <div key={c.id} className="card p-4">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2">
                    <Icon size={18} className="text-info" />
                    <div>
                      <div className="font-medium">{c.name}</div>
                      <div className="text-xs text-muted font-mono">
                        {c.type}
                        {c.type === 'whatsapp' && c.config?.provider ? ` · ${c.config.provider}` : ''}
                      </div>
                    </div>
                  </div>
                  <Toggle checked={c.enabled} onChange={() => toggle.mutate(c)} />
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <button className="btn-ghost btn-sm" onClick={() => setEdit(c)}>
                    <Pencil size={14} /> Editar
                  </button>
                  <button className="btn-ghost btn-sm" onClick={() => test.mutate(c.id)} disabled={test.isPending}>
                    <Send size={14} /> Testar
                  </button>
                  {res &&
                    (res.ok ? (
                      <CheckCircle2 size={16} className="text-good" />
                    ) : (
                      <span className="text-bad text-xs flex items-center gap-1" title={res.detail}>
                        <XCircle size={14} /> {res.detail?.slice(0, 22)}
                      </span>
                    ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {(edit || creating) && (
        <ChannelEditor
          channel={edit}
          onClose={() => {
            setEdit(null);
            setCreating(false);
          }}
          onSaved={() => {
            qc.invalidateQueries({ queryKey: ['channels'] });
            setEdit(null);
            setCreating(false);
          }}
        />
      )}
    </div>
  );
}

/* --------------------- Conexao WhatsApp nao oficial (QR) --------------------- */
function WhatsappConnection() {
  const qc = useQueryClient();
  const status = useQuery({
    queryKey: ['wa-status'],
    queryFn: async () => (await api.get('/whatsapp/status')).data,
    refetchInterval: (q) => (q.state.data?.state === 'connected' ? 15000 : 2500),
  });
  const connect = useMutation({ mutationFn: async () => api.post('/whatsapp/connect'), onSuccess: () => status.refetch() });
  const reset = useMutation({ mutationFn: async () => api.post('/whatsapp/reset'), onSuccess: () => status.refetch() });
  const logout = useMutation({ mutationFn: async () => api.post('/whatsapp/logout'), onSuccess: () => status.refetch() });
  const refresh = useMutation({ mutationFn: async () => api.post('/whatsapp/refresh-groups'), onSuccess: () => status.refetch() });

  const s = status.data;
  const connected = s?.state === 'connected';
  const busy = connect.isPending || reset.isPending;

  const groups = useQuery({
    queryKey: ['wa-groups'],
    queryFn: async () => (await api.get('/whatsapp/groups')).data.groups as { id: string; name: string }[],
    enabled: connected,
  });
  const [group, setGroup] = useState('');
  const saveGroup = useMutation({
    mutationFn: async (groupId: string) => api.post('/whatsapp/group', { groupId }),
    onSuccess: () => {
      status.refetch();
      qc.invalidateQueries({ queryKey: ['channels'] });
    },
  });
  const currentGroup = s?.group?.defaultGroupId ?? '';

  return (
    <div className="card p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <MessageCircle size={18} className="text-good" />
          <div>
            <div className="font-medium text-sm">WhatsApp (nao oficial)</div>
            <div className="text-xs text-muted">
              {connected
                ? `Conectado${s?.me?.id ? ` (${String(s.me.id).split(':')[0]})` : ''} · ${s?.groupsCount ?? 0} grupos`
                : s?.state === 'qr'
                  ? 'Escaneie o QR com o WhatsApp do numero'
                  : s?.state === 'connecting'
                    ? 'Conectando...'
                    : 'Desconectado'}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {s?.state === 'disconnected' && (
            <button className="btn-primary btn-sm" onClick={() => connect.mutate()} disabled={busy}>
              <QrCode size={14} /> Conectar
            </button>
          )}
          {(s?.state === 'connecting' || s?.state === 'qr') && (
            <button className="btn-ghost btn-sm" onClick={() => reset.mutate()} disabled={busy}>
              <RefreshCw size={14} className={busy ? 'animate-spin' : ''} /> Gerar novo QR
            </button>
          )}
          {connected && (
            <>
              <button className="btn-ghost btn-sm" onClick={() => refresh.mutate()} disabled={refresh.isPending}>
                <RefreshCw size={14} className={refresh.isPending ? 'animate-spin' : ''} /> Grupos
              </button>
              <button className="btn-ghost btn-sm" onClick={() => logout.mutate()} disabled={logout.isPending}>
                <LogOut size={14} /> Desconectar
              </button>
            </>
          )}
        </div>
      </div>

      {s?.state === 'qr' && s?.qr && (
        <div className="mt-4 flex flex-col items-center">
          <img src={s.qr} alt="QR WhatsApp" className="h-56 w-56 rounded-lg bg-white p-2" />
          <p className="text-xs text-muted mt-2">WhatsApp → Aparelhos conectados → Conectar um aparelho</p>
        </div>
      )}

      {connected && (
        <div className="mt-4 border-t border-border pt-3">
          <label className="label">Grupo de alertas (o bot envia as mensagens para este grupo)</label>
          <div className="flex items-center gap-2">
            <Select
              className="flex-1"
              value={group || currentGroup}
              onChange={(e) => setGroup(e.target.value)}
            >
              <option value="">Selecione um grupo...</option>
              {(groups.data ?? []).map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </Select>
            <button
              className="btn-primary btn-sm"
              disabled={saveGroup.isPending || !(group || currentGroup)}
              onClick={() => saveGroup.mutate(group || currentGroup)}
            >
              {saveGroup.isPending ? <Spinner className="h-4 w-4" /> : 'Salvar grupo'}
            </button>
          </div>
          {s?.group?.defaultGroupName && (
            <p className="text-xs text-good mt-1.5">Grupo atual: {s.group.defaultGroupName}</p>
          )}
          {(groups.data?.length ?? 0) === 0 && (
            <p className="text-xs text-muted mt-1.5">Nenhum grupo carregado. Clique em "Grupos" acima.</p>
          )}
        </div>
      )}

      {connected && <WhatsappDirectSend />}
      {connected && <WhatsappBroadcast />}
    </div>
  );
}

function fileToImage(file: File): Promise<{ dataUrl: string; mime: string }> {
  if (!file.type.startsWith('image/')) return Promise.reject(new Error('selecione uma imagem'));
  if (file.size > 4 * 1024 * 1024) return Promise.reject(new Error('imagem maior que 4 MB'));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ dataUrl: String(reader.result), mime: file.type });
    reader.onerror = () => reject(new Error('falha ao ler a imagem'));
    reader.readAsDataURL(file);
  });
}

function ImageAttach({
  image,
  onChange,
  disabled,
}: {
  image: { dataUrl: string; mime: string } | null;
  onChange: (v: { dataUrl: string; mime: string } | null) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-start gap-2">
      <label className={`btn-ghost btn-sm ${disabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
        <ImagePlus size={14} /> {image ? 'Trocar imagem' : 'Anexar imagem'}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          className="hidden"
          disabled={disabled}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            try {
              onChange(await fileToImage(f));
            } catch (err) {
              window.alert((err as Error).message);
            }
          }}
        />
      </label>
      {image && (
        <div className="relative">
          <img src={image.dataUrl} alt="Anexo" className="h-16 w-16 rounded-md object-cover border border-border" />
          {!disabled && (
            <button
              type="button"
              className="absolute -top-1 -right-1 rounded-full bg-panel-2 border border-border p-0.5"
              onClick={() => onChange(null)}
            >
              <X size={12} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

type CtaStyle = 'none' | 'button' | 'link';

function WaCtaFields({
  name,
  style,
  label,
  target,
  disabled,
  onStyle,
  onLabel,
  onTarget,
}: {
  name: string;
  style: CtaStyle;
  label: string;
  target: string;
  disabled?: boolean;
  onStyle: (v: CtaStyle) => void;
  onLabel: (v: string) => void;
  onTarget: (v: string) => void;
}) {
  const options: { id: CtaStyle; title: string; hint: string }[] = [
    { id: 'none', title: 'Nenhum', hint: '' },
    { id: 'button', title: 'Botao', hint: 'Envia o texto do botao + o link azul no final da mensagem.' },
    { id: 'link', title: 'Link azul', hint: 'O site ou numero vira um link azul clicavel no texto.' },
  ];
  return (
    <div className="rounded-lg border border-border p-3 space-y-2">
      <div className="text-sm">Chamada para acao</div>
      <div className="flex flex-wrap gap-3">
        {options.map((opt) => (
          <label key={opt.id} className="flex items-center gap-1.5 text-sm cursor-pointer">
            <input
              type="radio"
              name={name}
              checked={style === opt.id}
              disabled={disabled}
              onChange={() => onStyle(opt.id)}
            />
            {opt.title}
          </label>
        ))}
      </div>
      {style !== 'none' && (
        <div className="grid gap-2">
          <input
            className="input"
            placeholder={style === 'button' ? 'Texto do botao (ex.: WhatsApp)' : 'Texto do link (ex.: WhatsApp)'}
            value={label}
            disabled={disabled}
            maxLength={20}
            onChange={(e) => onLabel(e.target.value)}
          />
          <input
            className="input"
            placeholder="Site ou numero (ex.: www.example.com ou 11999999999)"
            value={target}
            disabled={disabled}
            onChange={(e) => onTarget(e.target.value)}
          />
          <p className="text-xs text-muted">{options.find((o) => o.id === style)?.hint}</p>
        </div>
      )}
    </div>
  );
}

function WhatsappDirectSend() {
  const [to, setTo] = useState('');
  const [text, setText] = useState('');
  const [image, setImage] = useState<{ dataUrl: string; mime: string } | null>(null);
  const [ctaStyle, setCtaStyle] = useState<CtaStyle>('none');
  const [btnLabel, setBtnLabel] = useState('WhatsApp');
  const [btnTarget, setBtnTarget] = useState('');
  const [result, setResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const hasCta = ctaStyle !== 'none';

  const send = useMutation({
    mutationFn: async () =>
      (
        await api.post('/whatsapp/send-direct', {
          to,
          text,
          imageBase64: image?.dataUrl,
          imageMime: image?.mime,
          buttonLabel: hasCta ? btnLabel : undefined,
          buttonTarget: hasCta ? btnTarget : undefined,
        })
      ).data,
    onSuccess: () => {
      setResult({ ok: true, msg: hasCta ? 'Mensagem enviada com o link.' : 'Mensagem enviada.' });
      setText('');
      setImage(null);
    },
    onError: (e: any) =>
      setResult({
        ok: false,
        msg:
          e.response?.data?.error?.toString?.() ??
          e.response?.data?.detail ??
          e.response?.data?.message ??
          e.message ??
          'falha ao enviar',
      }),
  });

  return (
    <div className="mt-4 border-t border-border pt-3">
      <label className="label">Enviar mensagem para um numero</label>
      <p className="text-xs text-muted mb-2">
        Sai pelo numero conectado no QR. Use DDD + numero, com ou sem 55 (ex.: 11999999999).
      </p>
      <div className="grid gap-2">
        <input
          className="input"
          placeholder="Numero (ex.: 11999999999)"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        <textarea
          className="input min-h-[88px]"
          placeholder="Texto da mensagem"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <ImageAttach image={image} onChange={setImage} disabled={send.isPending} />
        <WaCtaFields
          name="wa-cta-direct"
          style={ctaStyle}
          label={btnLabel}
          target={btnTarget}
          disabled={send.isPending}
          onStyle={setCtaStyle}
          onLabel={setBtnLabel}
          onTarget={setBtnTarget}
        />
        <div className="flex items-center gap-2">
          <button
            className="btn-primary btn-sm"
            disabled={
              send.isPending ||
              !to.trim() ||
              (!text.trim() && !image && !hasCta) ||
              (hasCta && !btnTarget.trim())
            }
            onClick={() => {
              setResult(null);
              send.mutate();
            }}
          >
            {send.isPending ? <Spinner className="h-4 w-4" /> : <Send size={14} />}
            Enviar
          </button>
          {result && (
            <span className={`text-xs ${result.ok ? 'text-good' : 'text-bad'}`}>{result.msg}</span>
          )}
        </div>
      </div>
    </div>
  );
}

interface BroadcastJob {
  id: string;
  status: 'running' | 'done' | 'cancelled';
  total: number;
  sent: number;
  failed: number;
  skippedAlready?: number;
  delayMinSec: number;
  delayMaxSec: number;
  hasImage?: boolean;
  hasButton?: boolean;
  current?: string;
  items: { to: string; status: string; error?: string }[];
}

const VARIANT_HINTS = [
  'Oi! Tudo bem? Segue o link aqui.',
  'Ola, tudo certo? Te mandei o acesso.',
  'Fala! Deixei o link pra voce.',
  'Oi, tudo bem por ai? Segue o material.',
  'Ola! Mandei o link nesse texto.',
];

function padVariants(arr?: string[]): string[] {
  const next = [...(arr ?? [])].slice(0, 5);
  while (next.length < 5) next.push('');
  return next;
}

type BroadcastTemplate = {
  variants?: string[];
  delayMinSec?: number;
  delayMaxSec?: number;
  ctaStyle?: CtaStyle;
  buttonLabel?: string;
  buttonTarget?: string;
};

function WhatsappBroadcast() {
  const [numbers, setNumbers] = useState('');
  const [variants, setVariants] = useState(['', '', '', '', '']);
  const [delayMin, setDelayMin] = useState(12);
  const [delayMax, setDelayMax] = useState(28);
  const [image, setImage] = useState<{ dataUrl: string; mime: string } | null>(null);
  const [ctaStyle, setCtaStyle] = useState<CtaStyle>('none');
  const [btnLabel, setBtnLabel] = useState('WhatsApp');
  const [btnTarget, setBtnTarget] = useState('');
  const [error, setError] = useState('');
  const [tplMsg, setTplMsg] = useState('');
  const [hydrated, setHydrated] = useState(false);
  const hasCta = ctaStyle !== 'none';

  const jobQ = useQuery({
    queryKey: ['wa-broadcast'],
    queryFn: async () => (await api.get('/whatsapp/broadcast')).data.job as BroadcastJob | null,
    refetchInterval: (q) => (q.state.data?.status === 'running' ? 1500 : 8000),
  });
  const histQ = useQuery({
    queryKey: ['wa-broadcast-history'],
    queryFn: async () =>
      (await api.get('/whatsapp/broadcast-history')).data as {
        totalSent: number;
        sentToday: number;
        sends: { to: string; createdAt: string; preview?: string | null }[];
        jobs: { id: string; status: string; total: number; sent: number; failed: number; skipped: number; startedAt: string }[];
      },
    refetchInterval: (q) => (jobQ.data?.status === 'running' ? 3000 : 15000),
  });
  const tplQ = useQuery({
    queryKey: ['wa-broadcast-tpl'],
    queryFn: async () => (await api.get('/whatsapp/broadcast-template')).data.template as BroadcastTemplate,
  });
  const job = jobQ.data;
  const running = job?.status === 'running';

  useEffect(() => {
    const t = tplQ.data;
    if (!t || hydrated) return;
    if (t.variants?.some((v) => v.trim())) setVariants(padVariants(t.variants));
    if (t.delayMinSec) setDelayMin(t.delayMinSec);
    if (t.delayMaxSec) setDelayMax(t.delayMaxSec);
    if (t.ctaStyle) setCtaStyle(t.ctaStyle);
    if (t.buttonLabel) setBtnLabel(t.buttonLabel);
    if (t.buttonTarget) setBtnTarget(t.buttonTarget);
    setHydrated(true);
  }, [tplQ.data, hydrated]);

  const filledVariants = variants.map((v) => v.trim()).filter(Boolean);
  const distinctVariants = [...new Set(filledVariants)];

  const templateBody = {
    variants,
    delayMinSec: delayMin,
    delayMaxSec: delayMax,
    ctaStyle,
    buttonLabel: btnLabel,
    buttonTarget: btnTarget,
  };

  const saveTpl = useMutation({
    mutationFn: async () => (await api.put('/whatsapp/broadcast-template', templateBody)).data,
    onSuccess: () => {
      setTplMsg('Template salvo.');
      setTimeout(() => setTplMsg(''), 2000);
    },
    onError: () => setError('Nao deu pra salvar o template.'),
  });

  const start = useMutation({
    mutationFn: async () => {
      await api.put('/whatsapp/broadcast-template', templateBody).catch(() => undefined);
      return (
        await api.post('/whatsapp/broadcast', {
          numbers,
          variants: filledVariants,
          delayMinSec: delayMin,
          delayMaxSec: delayMax,
          imageBase64: image?.dataUrl,
          imageMime: image?.mime,
          buttonLabel: hasCta ? btnLabel : undefined,
          buttonTarget: hasCta ? btnTarget : undefined,
        })
      ).data;
    },
    onSuccess: () => {
      setError('');
      jobQ.refetch();
      histQ.refetch();
    },
    onError: (e: any) => setError(e.response?.data?.error?.toString?.() ?? e.message ?? 'falha ao iniciar'),
  });
  const cancel = useMutation({
    mutationFn: async () => (await api.post('/whatsapp/broadcast/cancel')).data,
    onSuccess: () => {
      jobQ.refetch();
      histQ.refetch();
    },
  });

  function loadFile(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result ?? '');
      setNumbers((prev) => (prev.trim() ? `${prev.trim()}\n${raw}` : raw));
    };
    reader.readAsText(file);
  }

  const parsedCount = numbers
    .split(/[\s,;]+/)
    .map((s) => s.replace(/\D/g, ''))
    .filter((s) => s.length >= 8).length;

  const done = (job?.sent ?? 0) + (job?.failed ?? 0);
  const pct = job && job.total > 0 ? Math.round((done / job.total) * 100) : 0;

  return (
    <div className="mt-4 border-t border-border pt-3">
      <label className="label">Disparo em lista</label>
      <p className="text-xs text-muted mb-2">
        Envia um por um pelo numero do QR. Antes de cada mensagem aparece "digitando", no tamanho do
        texto. Entre um numero e outro espera um intervalo aleatorio (padrao 12–28s). Os 5 textos
        ficam salvos no template — nao precisa redigitar. Maximo 200 numeros.
      </p>
      <div className="grid gap-2">
        <div className="flex items-center gap-2">
          <label className="btn-ghost btn-sm cursor-pointer">
            <Upload size={14} /> Subir lista (.txt / .csv)
            <input
              type="file"
              accept=".txt,.csv,text/plain,text/csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) loadFile(f);
                e.target.value = '';
              }}
            />
          </label>
          <span className="text-xs text-muted">{parsedCount} numero(s) na lista</span>
        </div>
        <textarea
          className="input min-h-[88px] font-mono text-xs"
          placeholder={'Um numero por linha, ou separado por virgula\n11999999999\n5511888888888'}
          value={numbers}
          onChange={(e) => setNumbers(e.target.value)}
          disabled={running}
        />
        <div className="grid gap-2">
          {variants.map((value, i) => (
            <textarea
              key={i}
              className="input min-h-[64px] text-sm"
              placeholder={`Variante ${i + 1} — ${VARIANT_HINTS[i]}`}
              value={value}
              disabled={running}
              onChange={(e) =>
                setVariants((prev) => prev.map((v, idx) => (idx === i ? e.target.value : v)))
              }
            />
          ))}
          <p className="text-xs text-muted">
            {distinctVariants.length}/5 textos diferentes preenchidos
            {distinctVariants.length > 0 && distinctVariants.length < 3
              ? ' — minimo 3 para iniciar.'
              : distinctVariants.length >= 3
                ? ' — o envio vai intercalando, sem repetir a mesma na sequencia.'
                : ''}
          </p>
        </div>
        <ImageAttach image={image} onChange={setImage} disabled={running} />
        <WaCtaFields
          name="wa-cta-broadcast"
          style={ctaStyle}
          label={btnLabel}
          target={btnTarget}
          disabled={running}
          onStyle={setCtaStyle}
          onLabel={setBtnLabel}
          onTarget={setBtnTarget}
        />
        <div className="flex items-center gap-3 text-sm">
          <span className="text-xs text-muted">Intervalo (s)</span>
          <input
            className="input w-20"
            type="number"
            min={8}
            max={120}
            value={delayMin}
            disabled={running}
            onChange={(e) => setDelayMin(Number(e.target.value))}
          />
          <span className="text-muted">a</span>
          <input
            className="input w-20"
            type="number"
            min={8}
            max={180}
            value={delayMax}
            disabled={running}
            onChange={(e) => setDelayMax(Number(e.target.value))}
          />
        </div>
        <div className="flex items-center gap-2">
          <button
            className="btn-primary btn-sm"
            disabled={
              running ||
              start.isPending ||
              parsedCount === 0 ||
              (distinctVariants.length < 3 && !image) ||
              (distinctVariants.length > 0 && distinctVariants.length < 3) ||
              (hasCta && !btnTarget.trim())
            }
            onClick={() => start.mutate()}
          >
            {start.isPending ? <Spinner className="h-4 w-4" /> : <Send size={14} />}
            Iniciar disparo
          </button>
          <button
            className="btn-ghost btn-sm"
            disabled={running || saveTpl.isPending}
            onClick={() => saveTpl.mutate()}
          >
            {saveTpl.isPending ? <Spinner className="h-4 w-4" /> : <Save size={14} />}
            Salvar template
          </button>
          {running && (
            <button className="btn-ghost btn-sm" onClick={() => cancel.mutate()} disabled={cancel.isPending}>
              <Square size={14} /> Parar
            </button>
          )}
          {tplMsg && <span className="text-xs text-good">{tplMsg}</span>}
        </div>
        {error && <p className="text-xs text-bad">{error}</p>}
        {job && (
          <div className="rounded-lg border border-border p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span>
                {job.status === 'running' ? 'Enviando' : job.status === 'cancelled' ? 'Interrompido' : 'Concluido'}
                {job.current ? ` · ${job.current}` : ''}
              </span>
              <span className="text-muted">
                {job.sent} ok · {job.failed} erro · {job.total} total · {job.delayMinSec}–{job.delayMaxSec}s
                {job.skippedAlready ? ` · ${job.skippedAlready} ja enviados (pulados)` : ''}
                {job.hasImage ? ' · com imagem' : ''}
                {job.hasButton ? ' · com botao' : ''}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-border overflow-hidden">
              <div className="h-full bg-brand" style={{ width: `${pct}%` }} />
            </div>
            <div className="max-h-32 overflow-auto space-y-0.5">
              {job.items.slice(0, 40).map((it) => (
                <div key={it.to} className="flex justify-between text-[11px] font-mono">
                  <span>{it.to}</span>
                  <span
                    className={
                      it.status === 'sent' ? 'text-good' : it.status === 'error' ? 'text-bad' : 'text-muted'
                    }
                  >
                    {it.status === 'error' ? it.error ?? 'erro' : it.status}
                  </span>
                </div>
              ))}
              {job.items.length > 40 && (
                <div className="text-[11px] text-muted">… e mais {job.items.length - 40}</div>
              )}
            </div>
          </div>
        )}
        {histQ.data && (
          <div className="rounded-lg border border-border p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm">
                Historico · <span className="font-medium">{histQ.data.totalSent}</span> enviados
                {histQ.data.sentToday > 0 ? ` · ${histQ.data.sentToday} hoje` : ''}
              </div>
              {histQ.data.sends.length > 0 && (
                <button
                  className="btn-ghost btn-sm"
                  onClick={() => {
                    const list = histQ.data!.sends.map((s) => s.to).join('\n');
                    navigator.clipboard.writeText(list);
                  }}
                >
                  <Copy size={14} /> Copiar numeros
                </button>
              )}
            </div>
            {histQ.data.sends.length === 0 ? (
              <p className="text-xs text-muted">Nenhum disparo gravado ainda. Os envios passam a ficar salvos daqui pra frente.</p>
            ) : (
              <div className="max-h-40 overflow-auto space-y-0.5">
                {histQ.data.sends.slice(0, 80).map((s, i) => (
                  <div key={`${s.to}-${s.createdAt}-${i}`} className="flex justify-between text-[11px] font-mono gap-2">
                    <span>{s.to}</span>
                    <span className="text-muted shrink-0">{timeAgo(s.createdAt)}</span>
                  </div>
                ))}
                {histQ.data.sends.length > 80 && (
                  <div className="text-[11px] text-muted">… e mais {histQ.data.sends.length - 80}</div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------- Editor de canal ------------------------------- */
function ChannelEditor({ channel, onClose, onSaved }: { channel: Channel | null; onClose: () => void; onSaved: () => void }) {
  const [type, setType] = useState(channel?.type ?? 'webhook');
  const [name, setName] = useState(channel?.name ?? '');
  const [provider, setProvider] = useState<string>(channel?.config?.provider ?? 'unofficial');
  const [config, setConfig] = useState<Record<string, string>>(() => ({ ...(channel?.config ?? {}) }));
  const [error, setError] = useState('');

  const waGroups = useQuery({
    queryKey: ['wa-groups'],
    queryFn: async () => (await api.get('/whatsapp/groups')).data.groups as { id: string; name: string }[],
    enabled: type === 'whatsapp' && provider === 'unofficial',
  });

  function changeType(t: string) {
    setType(t);
    setConfig({});
  }

  const save = useMutation({
    mutationFn: async () => {
      const clean = Object.fromEntries(Object.entries(config).filter(([, v]) => v && !String(v).includes('••••')));
      let finalConfig: Record<string, string> = clean;
      if (type === 'whatsapp') finalConfig = { ...clean, provider };
      const body = { type, name, config: finalConfig };
      return channel ? api.put(`/channels/${channel.id}`, body) : api.post('/channels', body);
    },
    onSuccess: onSaved,
    onError: (e: any) => setError(e.response?.data?.error?.toString?.() ?? e.message),
  });

  const genericFields = type === 'whatsapp' ? [] : FIELDS[type] ?? [];

  return (
    <Modal open onClose={onClose} title={channel ? 'Editar canal' : 'Novo canal'}>
      <div className="grid grid-cols-2 gap-x-4">
        <Field label="Tipo">
          <Select className="w-full" value={type} onChange={(e) => changeType(e.target.value)} disabled={!!channel}>
            <option value="email">E-mail (SMTP)</option>
            <option value="slack">Slack</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="telegram">Telegram</option>
            <option value="webhook">Webhook</option>
          </Select>
        </Field>
        <Field label="Nome">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      </div>

      {type === 'whatsapp' && (
        <>
          <Field label="Provedor">
            <Select className="w-full" value={provider} onChange={(e) => setProvider(e.target.value)}>
              <option value="unofficial">Nao oficial (numero conectado por QR)</option>
              <option value="meta">Meta Cloud API (oficial)</option>
            </Select>
          </Field>
          {provider === 'unofficial' ? (
            <Field label="Grupo de destino">
              <Select
                className="w-full"
                value={config.groupId ?? ''}
                onChange={(e) => setConfig({ ...config, groupId: e.target.value })}
              >
                <option value="">Usar grupo padrao das configs do WhatsApp</option>
                {(waGroups.data ?? []).map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </Select>
              <p className="text-xs text-muted mt-1">
                Deixe no padrao para enviar ao grupo definido no card "WhatsApp (nao oficial)", ou escolha outro grupo so para este canal.
              </p>
            </Field>
          ) : (
            META_FIELDS.map((f) => (
              <Field key={f.key} label={f.label}>
                <input
                  className="input"
                  placeholder={f.placeholder}
                  value={config[f.key] ?? ''}
                  onChange={(e) => setConfig({ ...config, [f.key]: e.target.value })}
                />
              </Field>
            ))
          )}
        </>
      )}

      {genericFields.map((f) => (
        <Field key={f.key} label={f.label}>
          <input
            className="input"
            placeholder={f.placeholder}
            value={config[f.key] ?? ''}
            onChange={(e) => setConfig({ ...config, [f.key]: e.target.value })}
          />
        </Field>
      ))}

      {error && <div className="text-bad text-sm mb-2">{error}</div>}
      <div className="flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose}>
          Cancelar
        </button>
        <button className="btn-primary" onClick={() => save.mutate()} disabled={save.isPending}>
          Salvar
        </button>
      </div>
    </Modal>
  );
}
