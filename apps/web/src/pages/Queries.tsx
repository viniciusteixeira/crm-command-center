import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Editor from '@monaco-editor/react';
import { Play, Pencil, Plus, Database } from 'lucide-react';
import { DB_COST_LABELS, type DbCostTier } from '@crm/shared';
import { api } from '../lib/api';
import { useFilters } from '../lib/filters';
import { Modal, Spinner, Field, Select, EmptyState } from '../components/ui';

interface GoldQuery {
  id: string;
  key: string;
  name: string;
  description?: string;
  dataSourceId: string;
  sqlText: string;
  cacheTtlSec: number;
  dbCostTier?: DbCostTier | null;
  enabled: boolean;
  dataSource?: { name: string; type: string };
}

function DbCostBadge({ tier }: { tier?: DbCostTier | null }) {
  if (!tier) return null;
  const cls =
    tier === 'baixo' ? 'bg-good/15 text-good' : tier === 'medio' ? 'bg-warn/15 text-warn' : 'bg-bad/15 text-bad';
  return (
    <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${cls}`} title="Custo estimado no Databricks">
      DB {DB_COST_LABELS[tier]}
    </span>
  );
}

export default function Queries() {
  const qc = useQueryClient();
  const [edit, setEdit] = useState<GoldQuery | null>(null);
  const [creating, setCreating] = useState(false);

  const queries = useQuery({ queryKey: ['queries'], queryFn: async () => (await api.get<GoldQuery[]>('/queries')).data });
  const sources = useQuery({ queryKey: ['datasources'], queryFn: async () => (await api.get('/datasources')).data });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold">Queries Gold</h1>
          <p className="text-sm text-muted">
            SQL editavel com placeholders <span className="font-mono">{'{{catalog}} {{start}} {{end}}'}</span>. Apenas
            SELECT/WITH.
          </p>
        </div>
        <button className="btn-primary btn-sm" onClick={() => setCreating(true)}>
          <Plus size={14} /> Nova query
        </button>
      </div>

      {queries.isLoading ? (
        <Spinner className="h-5 w-5 text-muted" />
      ) : (queries.data?.length ?? 0) === 0 ? (
        <div className="card">
          <EmptyState title="Sem queries" />
        </div>
      ) : (
        <div className="grid md:grid-cols-2 gap-3">
          {queries.data!.map((q) => (
            <div key={q.id} className="card p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="font-medium">{q.name}</div>
                    <DbCostBadge tier={q.dbCostTier} />
                  </div>
                  <div className="text-xs text-muted font-mono">{q.key}</div>
                </div>
                <button className="btn-ghost btn-sm" onClick={() => setEdit(q)}>
                  <Pencil size={14} />
                </button>
              </div>
              {q.description && <p className="text-xs text-muted mt-2 line-clamp-2">{q.description}</p>}
              <div className="text-[11px] text-muted mt-3 flex items-center gap-2">
                <Database size={12} /> {q.dataSource?.name} · cache {q.cacheTtlSec}s
              </div>
            </div>
          ))}
        </div>
      )}

      {(edit || creating) && (
        <QueryEditor
          query={edit}
          sources={sources.data ?? []}
          onClose={() => {
            setEdit(null);
            setCreating(false);
          }}
          onSaved={() => {
            qc.invalidateQueries({ queryKey: ['queries'] });
            setEdit(null);
            setCreating(false);
          }}
        />
      )}
    </div>
  );
}

function QueryEditor({
  query,
  sources,
  onClose,
  onSaved,
}: {
  query: GoldQuery | null;
  sources: any[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { brand } = useFilters();
  const [form, setForm] = useState({
    key: query?.key ?? '',
    name: query?.name ?? '',
    description: query?.description ?? '',
    dataSourceId: query?.dataSourceId ?? sources[0]?.id ?? '',
    sqlText: query?.sqlText ?? 'SELECT 1 AS ok',
    cacheTtlSec: query?.cacheTtlSec ?? 300,
    dbCostTier: (query?.dbCostTier ?? '') as DbCostTier | '',
  });
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<any>(null);

  const save = useMutation({
    mutationFn: async () => {
      const payload = { ...form, dbCostTier: form.dbCostTier || null };
      return query ? api.put(`/queries/${query.id}`, payload) : api.post('/queries', payload);
    },
    onSuccess: onSaved,
    onError: (e: any) => setError(e.response?.data?.error?.toString?.() ?? e.message),
  });

  const runPreview = useMutation({
    mutationFn: async () => {
      if (!query) throw new Error('Salve a query antes de pré-visualizar.');
      return (await api.post(`/queries/${query.id}/preview`, { brand, maxRows: 50 })).data;
    },
    onSuccess: (data) => {
      setError('');
      setPreview(data);
    },
    onError: (e: any) => setError(e.response?.data?.error?.toString?.() ?? e.message),
  });

  return (
    <Modal open onClose={onClose} title={query ? 'Editar query' : 'Nova query'} wide>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-x-4">
        <Field label="Key (unica)">
          <input className="input" value={form.key} disabled={!!query} onChange={(e) => setForm({ ...form, key: e.target.value })} />
        </Field>
        <Field label="Nome">
          <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Fonte de dados">
          <Select className="w-full" value={form.dataSourceId} onChange={(e) => setForm({ ...form, dataSourceId: e.target.value })}>
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Custo DB">
          <Select className="w-full" value={form.dbCostTier} onChange={(e) => setForm({ ...form, dbCostTier: e.target.value as DbCostTier | '' })}>
            <option value="">—</option>
            <option value="baixo">Baixo</option>
            <option value="medio">Médio</option>
            <option value="alto">Alto</option>
          </Select>
        </Field>
      </div>
      <Field label="Descricao">
        <input className="input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
      </Field>
      <Field label="SQL">
        <div className="rounded-lg overflow-hidden border border-border">
          <Editor
            height="260px"
            defaultLanguage="sql"
            theme="vs-dark"
            value={form.sqlText}
            onChange={(v) => setForm({ ...form, sqlText: v ?? '' })}
            options={{ minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false }}
          />
        </div>
      </Field>

      {error && <div className="text-bad text-sm mb-2">{error}</div>}

      <div className="flex justify-between items-center">
        <button className="btn-ghost btn-sm" onClick={() => runPreview.mutate()} disabled={runPreview.isPending}>
          {runPreview.isPending ? <Spinner className="h-4 w-4" /> : <Play size={14} />} Preview ({brand})
        </button>
        <div className="flex gap-2">
          <button className="btn-ghost" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn-primary" onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending ? <Spinner className="h-4 w-4" /> : 'Salvar'}
          </button>
        </div>
      </div>

      {preview && (
        <div className="mt-4 border-t border-border pt-3">
          <div className="text-xs text-muted mb-2">
            {preview.rowCount} linhas · {preview.durationMs}ms {preview.cached ? '· cache' : ''}
          </div>
          <div className="overflow-auto max-h-64 rounded-lg border border-border">
            <table className="w-full text-xs">
              <thead className="bg-panel-2 sticky top-0">
                <tr>
                  {preview.columns.map((c: string) => (
                    <th key={c} className="px-2 py-1.5 text-left text-muted font-medium whitespace-nowrap">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r: any, i: number) => (
                  <tr key={i} className="border-t border-border/60">
                    {preview.columns.map((c: string) => (
                      <td key={c} className="px-2 py-1 whitespace-nowrap tabular-nums text-soft">
                        {String(r[c])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  );
}
