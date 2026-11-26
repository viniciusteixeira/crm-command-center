import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Play, Pencil, Plus, Clock, MessageCircle } from 'lucide-react';
import { api } from '../lib/api';
import { Modal, Spinner, Toggle, Field, Select, EmptyState } from '../components/ui';
import { timeAgo } from '../lib/format';
import { BRANDS, type ChannelRoutingEntry } from '@crm/shared';

interface Channel {
  id: string;
  type: string;
  name: string;
  enabled: boolean;
  config?: Record<string, string>;
}

interface Rule {
  id: string;
  key: string;
  name: string;
  alertType: string;
  goldQueryId: string;
  evaluatorType: string;
  schedule: string;
  channelIds: string[];
  brandScope?: string | null;
  severityDefault: string;
  enabled: boolean;
  config: {
    channelRouting?: Record<string, ChannelRoutingEntry>;
    notifyBatchMin?: number;
    notifyGroupBySeverity?: boolean;
    [key: string]: unknown;
  };
  lastRunAt?: string;
  goldQuery?: { name: string };
}

function describeRuleChannels(rule: Rule, channels: Channel[]): string {
  if (rule.channelIds.length === 0) return 'todos os canais ativos';
  return rule.channelIds
    .map((id) => {
      const ch = channels.find((c) => c.id === id);
      if (!ch) return 'canal removido';
      const route = rule.config?.channelRouting?.[id];
      if (ch.type === 'whatsapp' && route?.groupName) return `${ch.name} → ${route.groupName}`;
      if (ch.type === 'telegram' && route?.chatId) return `${ch.name} → chat ${route.chatId}`;
      return ch.name;
    })
    .join(' · ');
}

const CRON_PRESETS = [
  { label: 'A cada 5 min', value: '*/5 * * * *' },
  { label: 'A cada 15 min', value: '*/15 * * * *' },
  { label: 'A cada 30 min', value: '*/30 * * * *' },
  { label: 'A cada hora', value: '0 * * * *' },
  { label: 'A cada 6h', value: '0 */6 * * *' },
  { label: 'Diario 08h', value: '0 8 * * *' },
];

export default function Rules() {
  const qc = useQueryClient();
  const [edit, setEdit] = useState<Rule | null>(null);
  const [creating, setCreating] = useState(false);

  const rules = useQuery({ queryKey: ['rules'], queryFn: async () => (await api.get<Rule[]>('/rules')).data });
  const queries = useQuery({ queryKey: ['queries'], queryFn: async () => (await api.get('/queries')).data });
  const channels = useQuery({ queryKey: ['channels'], queryFn: async () => (await api.get('/channels')).data });

  const toggle = useMutation({
    mutationFn: async (r: Rule) => api.put(`/rules/${r.id}`, { enabled: !r.enabled }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rules'] }),
  });
  const [runMsg, setRunMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = useMutation({
    mutationFn: async (r: Rule) => (await api.post(`/rules/${r.id}/run`, {})).data,
    onSuccess: (data, r) => {
      setRunMsg({
        ok: true,
        text: `${r.name}: ${data.created} alerta(s) criado(s) · ${data.deduped ?? 0} deduplicado(s) · ${data.notified ?? 0} notificacao(oes) · ${data.rows} linha(s) analisadas`,
      });
      qc.invalidateQueries({ queryKey: ['rules'] });
      qc.invalidateQueries({ queryKey: ['alerts'] });
      qc.invalidateQueries({ queryKey: ['alerts-summary'] });
    },
    onError: (e: any, r) =>
      setRunMsg({ ok: false, text: `${r.name}: erro - ${e.response?.data?.error?.toString?.() ?? e.message}` }),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold">Regras de alerta</h1>
          <p className="text-sm text-muted">Defina limiares, cadencia da consulta e os canais de cada alerta.</p>
        </div>
        <button className="btn-primary btn-sm" onClick={() => setCreating(true)}>
          <Plus size={14} /> Nova regra
        </button>
      </div>

      {runMsg && (
        <div className={`card px-4 py-2 text-sm ${runMsg.ok ? 'text-good' : 'text-bad'}`}>{runMsg.text}</div>
      )}

      {rules.isLoading ? (
        <Spinner className="h-5 w-5 text-muted" />
      ) : (rules.data?.length ?? 0) === 0 ? (
        <div className="card">
          <EmptyState title="Sem regras" hint="Crie a primeira regra de alerta." />
        </div>
      ) : (
        <div className="card divide-y divide-border/60">
          {rules.data!.map((r) => (
            <div key={r.id} className="px-4 py-3 flex items-center gap-3">
              <Toggle checked={r.enabled} onChange={() => toggle.mutate(r)} />
              <div className="flex-1 min-w-0">
                <div className="font-medium truncate">{r.name}</div>
                <div className="text-xs text-muted flex items-center gap-2">
                  <span className="font-mono">{r.evaluatorType}</span>
                  <span>· {r.goldQuery?.name}</span>
                  <span className="flex items-center gap-1">
                    <Clock size={11} /> {r.schedule}
                  </span>
                  <span className="truncate max-w-[280px]" title={describeRuleChannels(r, channels.data ?? [])}>
                    · {describeRuleChannels(r, channels.data ?? [])}
                  </span>
                </div>
              </div>
              <span className="text-xs text-muted w-24 text-right">
                {r.lastRunAt ? timeAgo(r.lastRunAt) : 'nunca'}
              </span>
              <button
                className="btn-ghost btn-sm"
                onClick={() => run.mutate(r)}
                disabled={run.isPending}
                title="Rodar agora"
              >
                {run.isPending && run.variables?.id === r.id ? (
                  <Spinner className="h-3.5 w-3.5" />
                ) : (
                  <Play size={14} />
                )}
              </button>
              <button className="btn-ghost btn-sm" onClick={() => setEdit(r)}>
                <Pencil size={14} />
              </button>
            </div>
          ))}
        </div>
      )}

      {(edit || creating) && (
        <RuleEditor
          rule={edit}
          queries={queries.data ?? []}
          channels={channels.data ?? []}
          onClose={() => {
            setEdit(null);
            setCreating(false);
          }}
          onSaved={() => {
            qc.invalidateQueries({ queryKey: ['rules'] });
            setEdit(null);
            setCreating(false);
          }}
        />
      )}
    </div>
  );
}

function RuleEditor({
  rule,
  queries,
  channels,
  onClose,
  onSaved,
}: {
  rule: Rule | null;
  queries: any[];
  channels: Channel[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState(() => {
    const cfg = rule?.config ?? { dedupWindowMin: 60, notifyBatchMin: 2, notifyGroupBySeverity: true };
    const {
      notifyBatchMin = 2,
      notifyGroupBySeverity = true,
      channelRouting = {},
      ...restCfg
    } = cfg as Rule['config'];
    return {
      key: rule?.key ?? '',
      name: rule?.name ?? '',
      alertType: rule?.alertType ?? '',
      goldQueryId: rule?.goldQueryId ?? queries[0]?.id ?? '',
      evaluatorType: rule?.evaluatorType ?? 'topN',
      schedule: rule?.schedule ?? '*/15 * * * *',
      brandScope: rule?.brandScope ?? 'brand_a',
      severityDefault: rule?.severityDefault ?? 'warning',
      channelIds: rule?.channelIds ?? [],
      channelRouting: { ...channelRouting } as Record<string, ChannelRoutingEntry>,
      notifyBatchMin,
      notifyGroupBySeverity: notifyGroupBySeverity !== false,
      config: JSON.stringify(restCfg, null, 2),
    };
  });
  const [error, setError] = useState('');

  const save = useMutation({
    mutationFn: async () => {
      let config: any;
      try {
        config = JSON.parse(form.config);
      } catch {
        throw new Error('Config JSON invalido');
      }
      config.notifyBatchMin = Number(form.notifyBatchMin) || 2;
      config.notifyGroupBySeverity = form.notifyGroupBySeverity;
      const routing: Record<string, ChannelRoutingEntry> = {};
      for (const id of form.channelIds) {
        const entry = form.channelRouting[id];
        if (entry && (entry.groupId || entry.chatId)) routing[id] = { ...entry };
      }
      if (Object.keys(routing).length > 0) config.channelRouting = routing;
      else delete config.channelRouting;
      const body = { ...form, config };
      delete (body as any).notifyBatchMin;
      delete (body as any).notifyGroupBySeverity;
      delete (body as any).channelRouting;
      if (rule) return api.put(`/rules/${rule.id}`, body);
      return api.post('/rules', body);
    },
    onSuccess: onSaved,
    onError: (e: any) => setError(e.message ?? 'erro ao salvar'),
  });

  const toggleChannel = (id: string) =>
    setForm((f) => {
      const on = f.channelIds.includes(id);
      const channelIds = on ? f.channelIds.filter((c) => c !== id) : [...f.channelIds, id];
      const channelRouting = { ...f.channelRouting };
      if (on) delete channelRouting[id];
      return { ...f, channelIds, channelRouting };
    });

  const setChannelRouting = (channelId: string, patch: Partial<ChannelRoutingEntry>) =>
    setForm((f) => ({
      ...f,
      channelRouting: {
        ...f.channelRouting,
        [channelId]: { ...f.channelRouting[channelId], ...patch },
      },
    }));

  return (
    <Modal open onClose={onClose} title={rule ? 'Editar regra' : 'Nova regra'} wide>
      <div className="grid grid-cols-2 gap-x-4">
        <Field label="Key (unica)">
          <input className="input" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} disabled={!!rule} />
        </Field>
        <Field label="Nome">
          <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Tipo de alerta (alertType)">
          <input className="input" value={form.alertType} onChange={(e) => setForm({ ...form, alertType: e.target.value })} />
        </Field>
        <Field label="Query Gold">
          <Select className="w-full" value={form.goldQueryId} onChange={(e) => setForm({ ...form, goldQueryId: e.target.value })}>
            {queries.map((q) => (
              <option key={q.id} value={q.id}>
                {q.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Avaliador">
          <Select className="w-full" value={form.evaluatorType} onChange={(e) => setForm({ ...form, evaluatorType: e.target.value })}>
            <option value="topN">topN</option>
            <option value="threshold">threshold</option>
            <option value="deviation">deviation</option>
          </Select>
        </Field>
        <Field label="Marca (brandScope)">
          <Select className="w-full" value={form.brandScope ?? ''} onChange={(e) => setForm({ ...form, brandScope: e.target.value })}>
            {BRANDS.map((b) => (
              <option key={b.key} value={b.key}>
                {b.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Cadencia (cron)">
          <Select className="w-full mb-1" value={form.schedule} onChange={(e) => setForm({ ...form, schedule: e.target.value })}>
            {CRON_PRESETS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label} ({p.value})
              </option>
            ))}
          </Select>
          <input className="input" value={form.schedule} onChange={(e) => setForm({ ...form, schedule: e.target.value })} />
        </Field>
        <Field label="Severidade default">
          <Select className="w-full" value={form.severityDefault} onChange={(e) => setForm({ ...form, severityDefault: e.target.value })}>
            <option value="info">info</option>
            <option value="warning">warning</option>
            <option value="high">high</option>
            <option value="critical">critical</option>
          </Select>
        </Field>
      </div>

      <Field label="Canais e destinos deste alerta">
        <p className="text-xs text-muted mb-2">
          Selecione onde enviar. Para VIPs, compliance, etc., escolha canais e grupos especificos. Vazio = todos os
          canais ativos.
        </p>
        <RuleChannelPicker
          channels={channels}
          selectedIds={form.channelIds}
          routing={form.channelRouting}
          onToggle={toggleChannel}
          onRoutingChange={setChannelRouting}
        />
      </Field>

      <div className="grid grid-cols-2 gap-x-4 mb-4">
        <Field label="Consolidar notificacoes a partir de">
          <input
            className="input"
            type="number"
            min={1}
            value={form.notifyBatchMin}
            onChange={(e) => setForm({ ...form, notifyBatchMin: Number(e.target.value) })}
          />
          <p className="text-xs text-muted mt-1">
            Ex.: 2 = se criar 2+ alertas na mesma execucao, envia digest em vez de 1 msg por alerta.
          </p>
        </Field>
        <Field label="Agrupar por severidade">
          <label className="flex items-center gap-2 text-sm mt-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.notifyGroupBySeverity}
              onChange={(e) => setForm({ ...form, notifyGroupBySeverity: e.target.checked })}
            />
            Um digest separado por nivel (critico, alta, atencao…)
          </label>
        </Field>
      </div>

      <Field label="Config (JSON) — limiares, severityMap, topN, dedupWindowMin, recommendedAction">
        <textarea
          className="input font-mono text-xs h-40"
          value={form.config}
          onChange={(e) => setForm({ ...form, config: e.target.value })}
        />
      </Field>

      {error && <div className="text-bad text-sm mb-2">{error}</div>}
      <div className="flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose}>
          Cancelar
        </button>
        <button className="btn-primary" onClick={() => save.mutate()} disabled={save.isPending}>
          {save.isPending ? <Spinner className="h-4 w-4" /> : 'Salvar'}
        </button>
      </div>
    </Modal>
  );
}

function RuleChannelPicker({
  channels,
  selectedIds,
  routing,
  onToggle,
  onRoutingChange,
}: {
  channels: Channel[];
  selectedIds: string[];
  routing: Record<string, ChannelRoutingEntry>;
  onToggle: (id: string) => void;
  onRoutingChange: (channelId: string, patch: Partial<ChannelRoutingEntry>) => void;
}) {
  const waGroups = useQuery({
    queryKey: ['wa-groups'],
    queryFn: async () => (await api.get('/whatsapp/groups')).data.groups as { id: string; name: string }[],
  });

  if (channels.length === 0) {
    return <span className="text-xs text-muted">Nenhum canal cadastrado. Crie em Canais primeiro.</span>;
  }

  return (
    <div className="space-y-2 border border-border rounded-lg divide-y divide-border/60">
      {channels.map((c) => {
        const selected = selectedIds.includes(c.id);
        const route = routing[c.id] ?? {};
        const isWaUnofficial = c.type === 'whatsapp' && c.config?.provider !== 'meta';
        const waGroupLabel =
          route.groupName ||
          waGroups.data?.find((g) => g.id === (route.groupId || c.config?.groupId))?.name ||
          (c.config?.groupId ? 'grupo do canal' : 'grupo padrao global');

        return (
          <div key={c.id} className={`px-3 py-2.5 ${selected ? 'bg-brand/5' : ''}`}>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={selected} onChange={() => onToggle(c.id)} />
              <span className="text-sm font-medium">{c.name}</span>
              <span className="text-xs text-muted font-mono">{c.type}</span>
              {!c.enabled && <span className="text-xs text-bad">desabilitado</span>}
            </label>

            {selected && isWaUnofficial && (
              <div className="mt-2 ml-6 flex items-center gap-2">
                <MessageCircle size={14} className="text-good shrink-0" />
                <Select
                  className="flex-1 text-sm"
                  value={route.groupId ?? c.config?.groupId ?? ''}
                  onChange={(e) => {
                    const g = waGroups.data?.find((x) => x.id === e.target.value);
                    onRoutingChange(c.id, { groupId: e.target.value || undefined, groupName: g?.name });
                  }}
                >
                  <option value="">Grupo padrao ({waGroupLabel})</option>
                  {(waGroups.data ?? []).map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}

            {selected && c.type === 'telegram' && (
              <div className="mt-2 ml-6">
                <input
                  className="input text-sm"
                  placeholder={c.config?.chatId ? `Padrao do canal: ${c.config.chatId}` : 'Chat ID do grupo/canal'}
                  value={route.chatId ?? ''}
                  onChange={(e) => onRoutingChange(c.id, { chatId: e.target.value || undefined })}
                />
                <p className="text-xs text-muted mt-1">Deixe vazio para usar o chat configurado no canal.</p>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
