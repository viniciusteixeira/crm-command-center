import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Copy,
  Download,
  ImagePlus,
  LogOut,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  Save,
  Send,
  Settings2,
  Square,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { Field, Spinner } from '../components/ui';

type CtaStyle = 'none' | 'button' | 'link';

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

export default function EvolutionDispatch() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold flex items-center gap-2">
          <Radio size={18} className="text-good" /> Disparo Evolution
        </h1>
        <p className="text-sm text-muted">
          Ate 10 numeros na Evolution. O disparo em lista e dividido entre os que estiverem
          conectados. O Baileys interno continua em Canais.
        </p>
      </div>
      <EvolutionConfig />
      <EvolutionConnection />
      <EvolutionGroupExtract />
      <EvolutionDirectSend />
      <EvolutionBroadcast />
    </div>
  );
}

function EvolutionConfig() {
  const [form, setForm] = useState<Record<string, string>>({});
  const cfg = useQuery({
    queryKey: ['evo-cfg'],
    queryFn: async () => (await api.get('/evolution/config')).data,
  });
  const save = useMutation({
    mutationFn: async () => {
      const clean = Object.fromEntries(Object.entries(form).filter(([, v]) => v && !v.includes('••••')));
      return api.put('/evolution/config', clean);
    },
    onSuccess: () => cfg.refetch(),
  });
  const c = cfg.data?.config ?? {};
  const fields: [string, string, string][] = [
    ['baseUrl', 'URL da Evolution', 'https://sua-evolution.hstgr.cloud'],
    ['apiKey', 'API Key', 'chave global da Evolution'],
  ];

  return (
    <div className="card p-4 space-y-3">
      <div className="flex items-center gap-2">
        <Settings2 size={16} className="text-info" />
        <h2 className="font-medium text-sm">1. Configuracao</h2>
      </div>
      <p className="text-xs text-muted">
        Suba a Evolution API (Docker ou VPS), cole URL e API key. Depois adicione ate 10
        instancias e conecte cada numero pelo QR.
      </p>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4">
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
      <button className="btn-primary btn-sm" disabled={save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? <Spinner className="h-4 w-4" /> : <Save size={14} />} Salvar
      </button>
    </div>
  );
}

type EvoSlot = {
  name: string;
  state: string;
  owner?: string;
  qr?: string | null;
  detail?: string;
};

function EvolutionConnection() {
  const [qrs, setQrs] = useState<Record<string, string>>({});
  const [newName, setNewName] = useState('');
  const status = useQuery({
    queryKey: ['evo-status'],
    queryFn: async () =>
      (await api.get('/evolution/status')).data as {
        configured: boolean;
        openCount: number;
        instances: EvoSlot[];
      },
    refetchInterval: (q) => ((q.state.data?.openCount ?? 0) > 0 ? 10000 : 2500),
  });
  const connect = useMutation({
    mutationFn: async (instance: string) => (await api.post('/evolution/connect', { instance })).data as { qr?: string; instances?: EvoSlot[] },
    onSuccess: (data, instance) => {
      status.refetch();
      const slotQr = data?.qr || data?.instances?.find((s) => s.name === instance)?.qr;
      if (slotQr) setQrs((prev) => ({ ...prev, [instance]: slotQr }));
    },
  });
  const logout = useMutation({
    mutationFn: async (instance: string) => api.post('/evolution/logout', { instance }),
    onSuccess: (_d, instance) => {
      setQrs((prev) => {
        const next = { ...prev };
        delete next[instance];
        return next;
      });
      status.refetch();
    },
  });
  const add = useMutation({
    mutationFn: async () => (await api.post('/evolution/instances', { name: newName || undefined })).data,
    onSuccess: () => {
      setNewName('');
      status.refetch();
    },
  });
  const remove = useMutation({
    mutationFn: async (instance: string) => api.delete(`/evolution/instances/${encodeURIComponent(instance)}`),
    onSuccess: () => status.refetch(),
  });

  const s = status.data;
  const slots = s?.instances ?? [];
  const canAdd = (s?.configured ?? false) && slots.length < 10;

  useEffect(() => {
    for (const slot of slots) {
      if (slot.state === 'open') {
        setQrs((prev) => {
          if (!prev[slot.name]) return prev;
          const next = { ...prev };
          delete next[slot.name];
          return next;
        });
      }
    }
  }, [slots]);

  return (
    <div className="card p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="font-medium text-sm">2. Numeros (ate 10)</h2>
          <p className="text-xs text-muted">
            {s?.configured
              ? `${s.openCount} conectado(s) · ${slots.length}/10 slot(s)`
              : 'Salve a URL e a API key acima primeiro.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            className="input w-36"
            placeholder="crm-2"
            value={newName}
            disabled={!canAdd || add.isPending}
            onChange={(e) => setNewName(e.target.value)}
          />
          <button className="btn-primary btn-sm" disabled={!canAdd || add.isPending} onClick={() => add.mutate()}>
            {add.isPending ? <Spinner className="h-4 w-4" /> : <Plus size={14} />} Adicionar
          </button>
        </div>
      </div>
      {slots.length === 0 && s?.configured && (
        <p className="text-xs text-muted">Clique em Adicionar para criar o primeiro numero (ex.: crm-1).</p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {slots.map((slot) => {
          const open = slot.state === 'open';
          const qr = qrs[slot.name];
          return (
            <div key={slot.name} className="rounded-lg border border-border p-3 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-medium text-sm">{slot.name}</div>
                  <div className="text-xs text-muted">
                    {open ? `Conectado${slot.owner ? ` · ${slot.owner.split('@')[0]}` : ''}` : slot.detail || slot.state}
                  </div>
                </div>
                <div className="flex gap-1">
                  {!open && (
                    <button
                      className="btn-primary btn-sm"
                      disabled={connect.isPending}
                      onClick={() => connect.mutate(slot.name)}
                    >
                      {connect.isPending ? <Spinner className="h-4 w-4" /> : <QrCode size={14} />}
                      QR
                    </button>
                  )}
                  {open && (
                    <button className="btn-ghost btn-sm" disabled={logout.isPending} onClick={() => logout.mutate(slot.name)}>
                      <LogOut size={14} />
                    </button>
                  )}
                  <button className="btn-ghost btn-sm" disabled={remove.isPending} onClick={() => remove.mutate(slot.name)}>
                    <X size={14} />
                  </button>
                </div>
              </div>
              {qr && !open && (
                <div className="flex flex-col items-center">
                  <img
                    src={qr.startsWith('data:') ? qr : `data:image/png;base64,${qr}`}
                    alt={`QR ${slot.name}`}
                    className="h-44 w-44 rounded-lg bg-white p-2"
                  />
                  <p className="text-[10px] text-muted mt-1">WhatsApp → Aparelhos conectados</p>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {(connect.isError || add.isError) && (
        <p className="text-xs text-bad">
          {(connect.error as any)?.response?.data?.error ??
            (add.error as any)?.response?.data?.error ??
            'falha'}
        </p>
      )}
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
            <button type="button" className="absolute -top-1 -right-1 rounded-full bg-panel-2 border border-border p-0.5" onClick={() => onChange(null)}>
              <X size={12} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function CtaFields({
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
  return (
    <div className="rounded-lg border border-border p-3 space-y-2">
      <div className="text-sm">Chamada para acao</div>
      <div className="flex flex-wrap gap-3">
        {(['none', 'button', 'link'] as CtaStyle[]).map((id) => (
          <label key={id} className="flex items-center gap-1.5 text-sm cursor-pointer">
            <input type="radio" name={name} checked={style === id} disabled={disabled} onChange={() => onStyle(id)} />
            {id === 'none' ? 'Nenhum' : id === 'button' ? 'Botao' : 'Link azul'}
          </label>
        ))}
      </div>
      {style !== 'none' && (
        <div className="grid gap-2">
          <input className="input" placeholder="Texto (ex.: WhatsApp)" value={label} disabled={disabled} maxLength={20} onChange={(e) => onLabel(e.target.value)} />
          <input className="input" placeholder="Site ou numero" value={target} disabled={disabled} onChange={(e) => onTarget(e.target.value)} />
          <p className="text-xs text-muted">Vira link azul no texto. O botao nativo da Meta nao entra neste canal.</p>
        </div>
      )}
    </div>
  );
}

function EvolutionGroupExtract() {
  const [instance, setInstance] = useState('');
  const [groupId, setGroupId] = useState('');
  const [manualJid, setManualJid] = useState('');
  const [numbersText, setNumbersText] = useState('');
  const [meta, setMeta] = useState<{ groupName?: string; skipped?: number; count?: number } | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const status = useQuery({
    queryKey: ['evo-status'],
    queryFn: async () =>
      (await api.get('/evolution/status')).data as { instances: EvoSlot[]; openCount: number },
  });
  const openSlots = (status.data?.instances ?? []).filter((s) => s.state === 'open');
  const effectiveInstance = instance || openSlots[0]?.name || '';

  const groupsQ = useQuery({
    queryKey: ['evo-groups', effectiveInstance],
    queryFn: async () =>
      (
        await api.get('/evolution/groups', {
          params: {
            ...(effectiveInstance ? { instance: effectiveInstance } : {}),
          },
        })
      ).data as {
        instance: string;
        groups: { id: string; name: string; size?: number }[];
        refreshing?: boolean;
        cachedAt?: string;
        source?: string;
        error?: string;
      },
    enabled: Boolean(effectiveInstance),
    refetchInterval: (q) => (q.state.data?.refreshing ? 2000 : false),
  });

  const refreshGroups = useMutation({
    mutationFn: async () =>
      (
        await api.get('/evolution/groups', {
          params: {
            ...(effectiveInstance ? { instance: effectiveInstance } : {}),
            refresh: '1',
          },
        })
      ).data,
    onSuccess: () => groupsQ.refetch(),
  });

  const extract = useMutation({
    mutationFn: async () => {
      const target = groupId || manualJid.trim();
      if (!target) throw new Error('selecione ou informe o grupo');
      return (
        await api.post('/evolution/groups/extract', {
          groupId: target,
          instance: effectiveInstance || undefined,
        })
      ).data as {
        groupName: string;
        numbers: string[];
        skipped: number;
      };
    },
    onSuccess: (data) => {
      setError('');
      setNumbersText(data.numbers.join('\n'));
      setMeta({ groupName: data.groupName, skipped: data.skipped, count: data.numbers.length });
    },
    onError: (e: any) => {
      setMeta(null);
      setNumbersText('');
      setError(e.response?.data?.error ?? e.message ?? 'falha ao extrair');
    },
  });

  const groups = groupsQ.data?.groups ?? [];
  const refreshing = Boolean(groupsQ.data?.refreshing || refreshGroups.isPending);
  const count = numbersText.split(/\n/).map((s) => s.trim()).filter(Boolean).length;
  const canExtract = Boolean(groupId || manualJid.trim().includes('@g.us'));

  return (
    <div className="card p-4 space-y-3">
      <div className="flex items-center gap-2">
        <Users size={16} className="text-info" />
        <h2 className="font-medium text-sm">3. Extrair contatos de grupo</h2>
      </div>
      <p className="text-xs text-muted">
        Mostra os grupos ja mapeados na hora e continua carregando o restante em segundo plano.
        Contatos so com @lid (sem numero) sao ignorados.
      </p>
      {openSlots.length === 0 ? (
        <p className="text-xs text-muted">Conecte pelo menos um numero na secao 2.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {openSlots.length > 1 && (
              <select
                className="input w-full sm:w-48"
                value={effectiveInstance}
                onChange={(e) => {
                  setInstance(e.target.value);
                  setGroupId('');
                  setNumbersText('');
                  setMeta(null);
                }}
              >
                {openSlots.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
            <select
              className="input flex-1 min-w-[220px]"
              value={groupId}
              disabled={groups.length === 0 && refreshing}
              onChange={(e) => {
                setGroupId(e.target.value);
                if (e.target.value) setManualJid('');
                setNumbersText('');
                setMeta(null);
              }}
            >
              <option value="">
                {groups.length === 0
                  ? refreshing
                    ? 'Carregando grupos…'
                    : 'Nenhum grupo ainda'
                  : `Selecione o grupo (${groups.length})`}
              </option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                  {typeof g.size === 'number' ? ` (${g.size})` : ''}
                </option>
              ))}
            </select>
            <button
              className="btn-ghost btn-sm"
              disabled={!effectiveInstance || refreshing}
              onClick={() => refreshGroups.mutate()}
            >
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} /> Atualizar
            </button>
            <button
              className="btn-primary btn-sm"
              disabled={!canExtract || extract.isPending}
              onClick={() => extract.mutate()}
            >
              {extract.isPending ? <Spinner className="h-4 w-4" /> : <Users size={14} />} Extrair
            </button>
          </div>
          <input
            className="input font-mono text-xs"
            placeholder="Ou cole o ID do grupo (ex.: 120363...@g.us)"
            value={manualJid}
            onChange={(e) => {
              setManualJid(e.target.value);
              if (e.target.value.trim()) setGroupId('');
            }}
          />
          <p className="text-xs text-muted">
            {refreshing
              ? `Carregando mais grupos… ${groups.length} ja mapeado(s)${
                  groupsQ.data?.source ? ` · via ${groupsQ.data.source}` : ''
                }`
              : groups.length > 0
                ? `${groups.length} grupo(s)${groupsQ.data?.source ? ` · ${groupsQ.data.source}` : ''}${
                    groupsQ.data?.cachedAt
                      ? ` · ${new Date(groupsQ.data.cachedAt).toLocaleString('pt-BR')}`
                      : ''
                  }`
                : 'Nenhum grupo mapeado ainda. Clique em Atualizar.'}
          </p>
          {groupsQ.isError && (
            <p className="text-xs text-bad">
              {(groupsQ.error as any)?.response?.data?.error ?? 'falha ao listar grupos'}
            </p>
          )}
          {groupsQ.data?.error && !refreshing && (
            <p className="text-xs text-bad">Atualizacao parcial: {groupsQ.data.error}</p>
          )}
          {error && <p className="text-xs text-bad">{error}</p>}
          {numbersText && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <span>
                  {meta?.groupName ? `${meta.groupName} · ` : ''}
                  {count} numero(s)
                  {meta?.skipped ? ` · ${meta.skipped} ignorado(s)` : ''}
                </span>
                <button
                  className="btn-ghost btn-sm"
                  onClick={async () => {
                    await navigator.clipboard.writeText(numbersText);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                >
                  <Copy size={14} /> {copied ? 'Copiado' : 'Copiar'}
                </button>
                <button
                  className="btn-ghost btn-sm"
                  onClick={() => {
                    const blob = new Blob([numbersText], { type: 'text/plain;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `grupo-${(meta?.groupName || 'contatos').replace(/[^\w\-]+/g, '_').slice(0, 40)}.txt`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                >
                  <Download size={14} /> Baixar .txt
                </button>
                <button
                  className="btn-primary btn-sm"
                  onClick={() => {
                    window.dispatchEvent(new CustomEvent('evo-fill-numbers', { detail: numbersText }));
                  }}
                >
                  Usar no disparo
                </button>
              </div>
              <textarea className="input min-h-[100px] font-mono text-xs" value={numbersText} readOnly />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function EvolutionDirectSend() {
  const [to, setTo] = useState('');
  const [text, setText] = useState('');
  const [instance, setInstance] = useState('');
  const [image, setImage] = useState<{ dataUrl: string; mime: string } | null>(null);
  const [ctaStyle, setCtaStyle] = useState<CtaStyle>('none');
  const [btnLabel, setBtnLabel] = useState('WhatsApp');
  const [btnTarget, setBtnTarget] = useState('');
  const [result, setResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const hasCta = ctaStyle !== 'none';
  const status = useQuery({
    queryKey: ['evo-status'],
    queryFn: async () =>
      (await api.get('/evolution/status')).data as { instances: EvoSlot[]; openCount: number },
  });
  const openSlots = (status.data?.instances ?? []).filter((s) => s.state === 'open');
  const send = useMutation({
    mutationFn: async () =>
      (
        await api.post('/evolution/send-direct', {
          to,
          text,
          instance: instance || undefined,
          imageBase64: image?.dataUrl,
          imageMime: image?.mime,
          buttonLabel: hasCta ? btnLabel : undefined,
          buttonTarget: hasCta ? btnTarget : undefined,
        })
      ).data as { ok: boolean; via?: string },
    onSuccess: (data) => {
      setResult({ ok: true, msg: data.via ? `Enviada por ${data.via}.` : 'Enviada pela Evolution.' });
      setText('');
      setImage(null);
    },
    onError: (e: any) => setResult({ ok: false, msg: e.response?.data?.error ?? e.message ?? 'falha' }),
  });

  return (
    <div className="card p-4 space-y-2">
      <h2 className="font-medium text-sm">4. Enviar para um numero</h2>
      {openSlots.length > 1 && (
        <select className="input" value={instance} onChange={(e) => setInstance(e.target.value)}>
          <option value="">Qualquer conectado</option>
          {openSlots.map((s) => (
            <option key={s.name} value={s.name}>
              {s.name}
              {s.owner ? ` · ${s.owner.split('@')[0]}` : ''}
            </option>
          ))}
        </select>
      )}
      <input className="input" placeholder="Numero (ex.: 11999999999)" value={to} onChange={(e) => setTo(e.target.value)} />
      <textarea className="input min-h-[88px]" placeholder="Texto da mensagem" value={text} onChange={(e) => setText(e.target.value)} />
      <ImageAttach image={image} onChange={setImage} disabled={send.isPending} />
      <CtaFields name="evo-cta-direct" style={ctaStyle} label={btnLabel} target={btnTarget} disabled={send.isPending} onStyle={setCtaStyle} onLabel={setBtnLabel} onTarget={setBtnTarget} />
      <div className="flex items-center gap-2">
        <button
          className="btn-primary btn-sm"
          disabled={send.isPending || !to.trim() || (!text.trim() && !image && !hasCta) || (hasCta && !btnTarget.trim())}
          onClick={() => {
            setResult(null);
            send.mutate();
          }}
        >
          {send.isPending ? <Spinner className="h-4 w-4" /> : <Send size={14} />} Enviar
        </button>
        {result && <span className={`text-xs ${result.ok ? 'text-good' : 'text-bad'}`}>{result.msg}</span>}
      </div>
    </div>
  );
}

type EvoNamedTemplate = {
  id: string;
  name: string;
  variants?: string[];
  delayMinSec?: number;
  delayMaxSec?: number;
  ctaStyle?: CtaStyle;
  buttonLabel?: string;
  buttonTarget?: string;
};

function applyTemplateFields(
  t: Partial<EvoNamedTemplate>,
  setters: {
    setVariants: (v: string[]) => void;
    setDelayMin: (n: number) => void;
    setDelayMax: (n: number) => void;
    setCtaStyle: (v: CtaStyle) => void;
    setBtnLabel: (v: string) => void;
    setBtnTarget: (v: string) => void;
  },
) {
  setters.setVariants(padVariants(t.variants));
  setters.setDelayMin(t.delayMinSec ?? 12);
  setters.setDelayMax(t.delayMaxSec ?? 28);
  setters.setCtaStyle(t.ctaStyle ?? 'none');
  setters.setBtnLabel(t.buttonLabel ?? 'WhatsApp');
  setters.setBtnTarget(t.buttonTarget ?? '');
}

function EvolutionBroadcast() {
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
  const [tplName, setTplName] = useState('');
  const [selectedId, setSelectedId] = useState<string>('');
  const [hydrated, setHydrated] = useState(false);
  const hasCta = ctaStyle !== 'none';

  const jobQ = useQuery({
    queryKey: ['evo-broadcast'],
    queryFn: async () => (await api.get('/evolution/broadcast')).data.job as null | {
      status: string;
      total: number;
      sent: number;
      failed: number;
      skippedAlready?: number;
      delayMinSec: number;
      delayMaxSec: number;
      senders?: string[];
      current?: string;
      items: { to: string; status: string; error?: string; via?: string }[];
    },
    refetchInterval: (q) => (q.state.data?.status === 'running' ? 1500 : 8000),
  });
  const tplQ = useQuery({
    queryKey: ['evo-broadcast-tpl'],
    queryFn: async () =>
      (await api.get('/evolution/broadcast-templates')).data as {
        templates: EvoNamedTemplate[];
        activeId?: string;
        template?: EvoNamedTemplate | null;
      },
  });
  const job = jobQ.data;
  const running = job?.status === 'running';
  const templates = tplQ.data?.templates ?? [];

  const fieldSetters = {
    setVariants,
    setDelayMin,
    setDelayMax,
    setCtaStyle,
    setBtnLabel,
    setBtnTarget,
  };

  useEffect(() => {
    if (!tplQ.data || hydrated) return;
    const active =
      tplQ.data.templates.find((t) => t.id === tplQ.data.activeId) ??
      tplQ.data.template ??
      tplQ.data.templates[0];
    if (active) {
      setSelectedId(active.id);
      setTplName(active.name);
      applyTemplateFields(active, fieldSetters);
    }
    setHydrated(true);
  }, [tplQ.data, hydrated]);

  useEffect(() => {
    const onFill = (ev: Event) => {
      const detail = (ev as CustomEvent<string>).detail;
      if (!detail) return;
      setNumbers((prev) => (prev.trim() ? `${prev.trim()}\n${detail}` : detail));
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    };
    window.addEventListener('evo-fill-numbers', onFill);
    return () => window.removeEventListener('evo-fill-numbers', onFill);
  }, []);

  const selectTemplate = (id: string) => {
    if (!id) {
      setSelectedId('');
      setTplName('');
      applyTemplateFields({}, fieldSetters);
      return;
    }
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    setSelectedId(t.id);
    setTplName(t.name);
    applyTemplateFields(t, fieldSetters);
    void api.put('/evolution/broadcast-templates/active', { id: t.id }).catch(() => undefined);
  };

  const filled = variants.map((v) => v.trim()).filter(Boolean);
  const distinct = [...new Set(filled)];
  const parsedCount = numbers.split(/[\s,;]+/).map((s) => s.replace(/\D/g, '')).filter((s) => s.length >= 8).length;
  const templateBody = {
    id: selectedId || undefined,
    name: tplName.trim(),
    variants,
    delayMinSec: delayMin,
    delayMaxSec: delayMax,
    ctaStyle,
    buttonLabel: btnLabel,
    buttonTarget: btnTarget,
  };

  const saveTpl = useMutation({
    mutationFn: async () => (await api.put('/evolution/broadcast-templates', templateBody)).data as {
      template: EvoNamedTemplate;
      templates: EvoNamedTemplate[];
    },
    onSuccess: (data) => {
      setSelectedId(data.template.id);
      setTplName(data.template.name);
      setTplMsg(`Template "${data.template.name}" salvo.`);
      setTimeout(() => setTplMsg(''), 2500);
      tplQ.refetch();
    },
    onError: (e: any) => setError(e.response?.data?.error ?? e.message ?? 'falha ao salvar'),
  });
  const deleteTpl = useMutation({
    mutationFn: async () => {
      if (!selectedId) throw new Error('nenhum template selecionado');
      return (await api.delete(`/evolution/broadcast-templates/${encodeURIComponent(selectedId)}`)).data as {
        templates: EvoNamedTemplate[];
        activeId?: string;
      };
    },
    onSuccess: (data) => {
      const next = data.templates.find((t) => t.id === data.activeId) ?? data.templates[0];
      if (next) {
        setSelectedId(next.id);
        setTplName(next.name);
        applyTemplateFields(next, fieldSetters);
      } else {
        setSelectedId('');
        setTplName('');
        applyTemplateFields({}, fieldSetters);
      }
      setTplMsg('Template removido.');
      setTimeout(() => setTplMsg(''), 2000);
      tplQ.refetch();
    },
    onError: (e: any) => setError(e.response?.data?.error ?? e.message ?? 'falha ao remover'),
  });
  const start = useMutation({
    mutationFn: async () =>
      (
        await api.post('/evolution/broadcast', {
          numbers,
          variants: filled,
          delayMinSec: delayMin,
          delayMaxSec: delayMax,
          imageBase64: image?.dataUrl,
          imageMime: image?.mime,
          buttonLabel: hasCta ? btnLabel : undefined,
          buttonTarget: hasCta ? btnTarget : undefined,
        })
      ).data,
    onSuccess: () => {
      setError('');
      jobQ.refetch();
    },
    onError: (e: any) => setError(e.response?.data?.error ?? e.message ?? 'falha'),
  });
  const cancel = useMutation({
    mutationFn: async () => (await api.post('/evolution/broadcast/cancel')).data,
    onSuccess: () => jobQ.refetch(),
  });

  const done = (job?.sent ?? 0) + (job?.failed ?? 0);
  const pct = job && job.total > 0 ? Math.round((done / job.total) * 100) : 0;

  return (
    <div className="card p-4 space-y-2">
      <h2 className="font-medium text-sm">5. Disparo em lista (Evolution)</h2>
      <p className="text-xs text-muted">
        A lista e dividida entre os numeros conectados (round-robin em paralelo). Cada um
        espera o intervalo (12–28s). Com 10 numeros, 200 destinos caem para cerca de 1/10 do tempo.
        Historico compartilhado: ja enviados sao pulados. Maximo 200.
      </p>

      <div className="rounded-lg border border-border p-3 space-y-2">
        <div className="text-sm font-medium">Templates</div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="input w-full sm:w-56"
            value={selectedId}
            disabled={running}
            onChange={(e) => selectTemplate(e.target.value)}
          >
            <option value="">Novo template…</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <input
            className="input flex-1 min-w-[160px]"
            placeholder="Nome do template (ex.: Campanha VIP)"
            value={tplName}
            disabled={running}
            maxLength={80}
            onChange={(e) => setTplName(e.target.value)}
          />
          <button
            className="btn-ghost btn-sm"
            disabled={running || saveTpl.isPending || !tplName.trim()}
            onClick={() => {
              setError('');
              saveTpl.mutate();
            }}
          >
            {saveTpl.isPending ? <Spinner className="h-4 w-4" /> : <Save size={14} />}{' '}
            {selectedId ? 'Atualizar' : 'Salvar'}
          </button>
          {selectedId && (
            <button
              className="btn-ghost btn-sm"
              disabled={running || deleteTpl.isPending}
              onClick={() => {
                if (!window.confirm(`Remover o template "${tplName}"?`)) return;
                setError('');
                deleteTpl.mutate();
              }}
            >
              <X size={14} /> Remover
            </button>
          )}
        </div>
        {tplMsg && <p className="text-xs text-good">{tplMsg}</p>}
      </div>

      <div className="flex items-center gap-2">
        <label className="btn-ghost btn-sm cursor-pointer">
          <Upload size={14} /> Subir lista
          <input
            type="file"
            accept=".txt,.csv,text/plain,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const reader = new FileReader();
              reader.onload = () => {
                const raw = String(reader.result ?? '');
                setNumbers((prev) => (prev.trim() ? `${prev.trim()}\n${raw}` : raw));
              };
              reader.readAsText(f);
              e.target.value = '';
            }}
          />
        </label>
        <span className="text-xs text-muted">{parsedCount} numero(s)</span>
      </div>
      <textarea
        className="input min-h-[88px] font-mono text-xs"
        placeholder={'Um numero por linha\n11999999999'}
        value={numbers}
        onChange={(e) => setNumbers(e.target.value)}
        disabled={running}
      />
      {variants.map((value, i) => (
        <textarea
          key={i}
          className="input min-h-[64px] text-sm"
          placeholder={`Variante ${i + 1} — ${VARIANT_HINTS[i]}`}
          value={value}
          disabled={running}
          onChange={(e) => setVariants((prev) => prev.map((v, idx) => (idx === i ? e.target.value : v)))}
        />
      ))}
      <p className="text-xs text-muted">{distinct.length}/5 textos diferentes</p>
      <ImageAttach image={image} onChange={setImage} disabled={running} />
      <CtaFields
        name="evo-cta-broadcast"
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
        <input className="input w-20" type="number" min={8} max={120} value={delayMin} disabled={running} onChange={(e) => setDelayMin(Number(e.target.value))} />
        <span className="text-muted">a</span>
        <input className="input w-20" type="number" min={8} max={180} value={delayMax} disabled={running} onChange={(e) => setDelayMax(Number(e.target.value))} />
      </div>
      <div className="flex items-center gap-2">
        <button
          className="btn-primary btn-sm"
          disabled={running || start.isPending || parsedCount === 0 || distinct.length < 3 || (hasCta && !btnTarget.trim())}
          onClick={() => start.mutate()}
        >
          {start.isPending ? <Spinner className="h-4 w-4" /> : <Send size={14} />} Iniciar disparo
        </button>
        {running && (
          <button className="btn-ghost btn-sm" onClick={() => cancel.mutate()} disabled={cancel.isPending}>
            <Square size={14} /> Parar
          </button>
        )}
      </div>
      {error && <p className="text-xs text-bad">{error}</p>}
      {job && (
        <div className="rounded-lg border border-border p-3 space-y-2">
          <div className="flex justify-between text-xs">
            <span>
              {job.status === 'running' ? 'Enviando' : job.status === 'cancelled' ? 'Interrompido' : 'Concluido'}
              {job.senders?.length ? ` · ${job.senders.length} numero(s)` : ''}
              {job.current ? ` · ${job.current}` : ''}
            </span>
            <span className="text-muted">
              {job.sent} ok · {job.failed} erro · {job.total} total
              {job.skippedAlready ? ` · ${job.skippedAlready} pulados` : ''}
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-border overflow-hidden">
            <div className="h-full bg-brand" style={{ width: `${pct}%` }} />
          </div>
          <div className="max-h-32 overflow-auto space-y-0.5">
            {(job.items ?? []).slice(0, 40).map((it) => (
              <div key={it.to} className="flex justify-between text-[11px] font-mono">
                <span>{it.to}</span>
                <span className={it.status === 'sent' ? 'text-good' : it.status === 'error' ? 'text-bad' : 'text-muted'}>
                  {it.via ? `${it.via} · ` : ''}
                  {it.status === 'error' ? it.error ?? 'erro' : it.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
