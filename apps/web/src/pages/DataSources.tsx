import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Database, Plug, CheckCircle2, XCircle, Pencil } from 'lucide-react';
import { api } from '../lib/api';
import { Modal, Spinner, Field, Toggle, EmptyState } from '../components/ui';

interface DataSource {
  id: string;
  key: string;
  type: string;
  name: string;
  enabled: boolean;
  config: Record<string, any>;
}

export default function DataSources() {
  const qc = useQueryClient();
  const [edit, setEdit] = useState<DataSource | null>(null);
  const [testResult, setTestResult] = useState<Record<string, { ok: boolean; detail?: string }>>({});

  const list = useQuery({ queryKey: ['datasources'], queryFn: async () => (await api.get<DataSource[]>('/datasources')).data });

  const test = useMutation({
    mutationFn: async (id: string) => (await api.post(`/datasources/${id}/test`)).data,
    onSuccess: (data, id) => setTestResult((p) => ({ ...p, [id]: data })),
  });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">Fontes de Dados</h1>
        <p className="text-sm text-muted">Databricks (Gold) e BigQuery (marketing e CRM DWH). Segredos ficam criptografados.</p>
      </div>

      {list.isLoading ? (
        <Spinner className="h-5 w-5 text-muted" />
      ) : (list.data?.length ?? 0) === 0 ? (
        <div className="card">
          <EmptyState title="Sem fontes" />
        </div>
      ) : (
        <div className="grid md:grid-cols-3 gap-3">
          {list.data!.map((ds) => {
            const res = testResult[ds.id];
            return (
              <div key={ds.id} className="card p-4">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2">
                    <Database size={18} className="text-info" />
                    <div>
                      <div className="font-medium">{ds.name}</div>
                      <div className="text-xs text-muted font-mono">{ds.type}</div>
                    </div>
                  </div>
                  <button className="btn-ghost btn-sm" onClick={() => setEdit(ds)}>
                    <Pencil size={14} />
                  </button>
                </div>

                <div className="mt-3 text-xs text-muted space-y-0.5">
                  {Object.entries(ds.config).map(([k, v]) => (
                    <div key={k} className="truncate">
                      <span className="text-soft">{k}</span>: {String(v)}
                    </div>
                  ))}
                </div>

                <div className="mt-3 flex items-center gap-2">
                  <button className="btn-ghost btn-sm" onClick={() => test.mutate(ds.id)} disabled={test.isPending}>
                    <Plug size={14} /> Testar conexao
                  </button>
                  {res &&
                    (res.ok ? (
                      <span className="text-good text-xs flex items-center gap-1">
                        <CheckCircle2 size={14} /> ok
                      </span>
                    ) : (
                      <span className="text-bad text-xs flex items-center gap-1" title={res.detail}>
                        <XCircle size={14} /> falhou
                      </span>
                    ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {edit && (
        <Editor
          ds={edit}
          onClose={() => setEdit(null)}
          onSaved={() => {
            qc.invalidateQueries({ queryKey: ['datasources'] });
            setEdit(null);
          }}
        />
      )}
    </div>
  );
}

function Editor({ ds, onClose, onSaved }: { ds: DataSource; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(ds.name);
  const [enabled, setEnabled] = useState(ds.enabled);
  const [config, setConfig] = useState(JSON.stringify(ds.config, null, 2));
  const [error, setError] = useState('');

  const save = useMutation({
    mutationFn: async () => {
      let cfg: any = undefined;
      const parsed = JSON.parse(config);
      // so envia campos nao mascarados (evita sobrescrever secret com a mascara)
      cfg = Object.fromEntries(Object.entries(parsed).filter(([, v]) => !String(v).includes('••••')));
      return api.put(`/datasources/${ds.id}`, { name, enabled, ...(Object.keys(cfg).length ? { config: cfg } : {}) });
    },
    onSuccess: onSaved,
    onError: (e: any) => setError(e.message),
  });

  return (
    <Modal open onClose={onClose} title={`Editar ${ds.name}`}>
      <Field label="Nome">
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <div className="flex items-center gap-2 mb-3">
        <Toggle checked={enabled} onChange={setEnabled} />
        <span className="text-sm text-soft">Habilitada</span>
      </div>
      <Field label="Config (campos com •••• nao serao sobrescritos)">
        <textarea className="input font-mono text-xs h-40" value={config} onChange={(e) => setConfig(e.target.value)} />
      </Field>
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
