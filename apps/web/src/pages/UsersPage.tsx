import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Pencil, Trash2, Shield, Eye } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Modal, Spinner, Field, Select } from '../components/ui';
import { timeAgo } from '../lib/format';

interface User {
  id: string;
  email: string;
  name: string;
  role: string;
  createdAt: string;
}

export default function UsersPage() {
  const qc = useQueryClient();
  const { user: me } = useAuth();
  const [edit, setEdit] = useState<User | null>(null);
  const [creating, setCreating] = useState(false);

  const list = useQuery({ queryKey: ['users'], queryFn: async () => (await api.get<User[]>('/users')).data });
  const del = useMutation({
    mutationFn: async (id: string) => api.delete(`/users/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
    onError: (e: any) => alert(e.response?.data?.error ?? 'erro ao excluir'),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold">Usuarios</h1>
          <p className="text-sm text-muted">
            <span className="inline-flex items-center gap-1"><Shield size={13} /> admin</span> gerencia tudo ·{' '}
            <span className="inline-flex items-center gap-1"><Eye size={13} /> viewer</span> so visualiza alertas e paineis.
          </p>
        </div>
        <button className="btn-primary btn-sm" onClick={() => setCreating(true)}>
          <Plus size={14} /> Novo usuario
        </button>
      </div>

      {list.isLoading ? (
        <Spinner className="h-5 w-5 text-muted" />
      ) : (
        <div className="card divide-y divide-border/60">
          {list.data!.map((u) => (
            <div key={u.id} className="px-4 py-3 flex items-center gap-3">
              <div className={`h-8 w-8 rounded-full grid place-items-center ${u.role === 'admin' ? 'bg-brand/15 text-brand' : 'bg-panel-2 text-muted'}`}>
                {u.role === 'admin' ? <Shield size={15} /> : <Eye size={15} />}
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-medium truncate">
                  {u.name} {u.id === me?.id && <span className="text-xs text-muted">(voce)</span>}
                </div>
                <div className="text-xs text-muted truncate">{u.email}</div>
              </div>
              <span className={`chip ${u.role === 'admin' ? 'bg-brand/15 text-brand' : 'bg-border text-soft'}`}>{u.role}</span>
              <span className="text-xs text-muted w-20 text-right">{timeAgo(u.createdAt)}</span>
              <button className="btn-ghost btn-sm" onClick={() => setEdit(u)}>
                <Pencil size={14} />
              </button>
              <button
                className="btn-ghost btn-sm"
                disabled={u.id === me?.id}
                onClick={() => confirm(`Excluir ${u.email}?`) && del.mutate(u.id)}
              >
                <Trash2 size={14} className={u.id === me?.id ? 'opacity-30' : 'text-bad'} />
              </button>
            </div>
          ))}
        </div>
      )}

      {(edit || creating) && (
        <UserEditor
          user={edit}
          isSelf={edit?.id === me?.id}
          onClose={() => {
            setEdit(null);
            setCreating(false);
          }}
          onSaved={() => {
            qc.invalidateQueries({ queryKey: ['users'] });
            setEdit(null);
            setCreating(false);
          }}
        />
      )}
    </div>
  );
}

function UserEditor({
  user,
  isSelf,
  onClose,
  onSaved,
}: {
  user: User | null;
  isSelf?: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    email: user?.email ?? '',
    name: user?.name ?? '',
    password: '',
    role: user?.role ?? 'viewer',
  });
  const [error, setError] = useState('');

  const save = useMutation({
    mutationFn: async () => {
      if (user) {
        const body: Record<string, string> = { name: form.name, role: form.role };
        if (form.password) body.password = form.password;
        return api.put(`/users/${user.id}`, body);
      }
      return api.post('/users', form);
    },
    onSuccess: onSaved,
    onError: (e: any) => setError(e.response?.data?.error?.toString?.() ?? e.message),
  });

  return (
    <Modal open onClose={onClose} title={user ? 'Editar usuario' : 'Novo usuario'}>
      <Field label="E-mail">
        <input className="input" value={form.email} disabled={!!user} onChange={(e) => setForm({ ...form, email: e.target.value })} />
      </Field>
      <Field label="Nome">
        <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </Field>
      <Field label={user ? 'Nova senha (deixe vazio p/ manter)' : 'Senha'}>
        <input className="input" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
      </Field>
      <Field label="Papel">
        <Select className="w-full" value={form.role} disabled={isSelf} onChange={(e) => setForm({ ...form, role: e.target.value })}>
          <option value="viewer">viewer (somente leitura)</option>
          <option value="admin">admin (acesso total)</option>
        </Select>
      </Field>
      {isSelf && <p className="text-xs text-muted mb-2">Voce nao pode mudar o proprio papel.</p>}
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
