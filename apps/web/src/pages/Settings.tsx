import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Mail, Bot, CheckCircle2, XCircle, Save } from 'lucide-react';
import { api } from '../lib/api';
import { Field, Spinner } from '../components/ui';

type TestState = { ok: boolean; detail?: string } | null;

export default function Settings() {
  const cfg = useQuery({ queryKey: ['settings'], queryFn: async () => (await api.get('/settings')).data });

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h1 className="text-lg font-semibold">Configuracoes</h1>
        <p className="text-sm text-muted">
          SMTP (e-mail) e Claude (IA). O que voce salvar aqui tem prioridade sobre o .env. Segredos ficam criptografados.
        </p>
      </div>
      {cfg.isLoading ? (
        <Spinner className="h-5 w-5 text-muted" />
      ) : (
        <>
          <SmtpForm data={cfg.data?.smtp} onSaved={() => cfg.refetch()} />
          <AnthropicForm data={cfg.data?.anthropic} onSaved={() => cfg.refetch()} />
        </>
      )}
    </div>
  );
}

function TestResult({ state }: { state: TestState }) {
  if (!state) return null;
  return state.ok ? (
    <span className="text-good text-xs flex items-center gap-1">
      <CheckCircle2 size={14} /> ok
    </span>
  ) : (
    <span className="text-bad text-xs flex items-center gap-1" title={state.detail}>
      <XCircle size={14} /> {state.detail?.slice(0, 40) || 'falhou'}
    </span>
  );
}

function SmtpForm({ data, onSaved }: { data: any; onSaved: () => void }) {
  const [form, setForm] = useState<Record<string, string>>({});
  const [to, setTo] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<TestState>(null);

  useEffect(() => {
    const c = data?.config ?? {};
    setForm({
      host: c.host ?? '',
      port: c.port ?? '',
      secure: c.secure ?? '',
      user: c.user ?? '',
      pass: c.pass ?? '',
      fromName: c.fromName ?? '',
      fromEmail: c.fromEmail ?? '',
    });
  }, [data]);

  async function save() {
    setSaving(true);
    try {
      await api.put('/settings/smtp', form);
      onSaved();
    } finally {
      setSaving(false);
    }
  }
  async function runTest() {
    setTesting(true);
    setTest(null);
    try {
      setTest((await api.post('/settings/smtp/test', { to })).data);
    } finally {
      setTesting(false);
    }
  }

  const fields: [string, string, string?][] = [
    ['host', 'SMTP host', 'smtp.gmail.com'],
    ['port', 'Porta', '587'],
    ['secure', 'Secure (true/false)', 'false'],
    ['user', 'Usuario'],
    ['pass', 'Senha'],
    ['fromName', 'From (nome)', 'CRM Command Center'],
    ['fromEmail', 'From (email)', 'alertas@empresa.com'],
  ];

  return (
    <div className="card p-5">
      <div className="flex items-center gap-2 mb-4">
        <Mail size={18} className="text-info" />
        <h2 className="font-medium">E-mail (SMTP)</h2>
        {data?.envFallback?.host && (
          <span className="text-xs text-muted ml-auto">fallback .env: {data.envFallback.host}</span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-x-4">
        {fields.map(([k, label, ph]) => (
          <Field key={k} label={label}>
            <input
              className="input"
              placeholder={ph}
              value={form[k] ?? ''}
              onChange={(e) => setForm({ ...form, [k]: e.target.value })}
            />
          </Field>
        ))}
      </div>
      <div className="flex items-center gap-2 mt-2">
        <button className="btn-primary btn-sm" onClick={save} disabled={saving}>
          {saving ? <Spinner className="h-4 w-4" /> : <Save size={14} />} Salvar
        </button>
        <input className="input max-w-xs" placeholder="email para teste" value={to} onChange={(e) => setTo(e.target.value)} />
        <button className="btn-ghost btn-sm" onClick={runTest} disabled={testing || !to}>
          {testing ? <Spinner className="h-4 w-4" /> : 'Enviar teste'}
        </button>
        <TestResult state={test} />
      </div>
    </div>
  );
}

function AnthropicForm({ data, onSaved }: { data: any; onSaved: () => void }) {
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<TestState>(null);

  useEffect(() => {
    setApiKey(data?.config?.apiKey ?? '');
    setModel(data?.model ?? '');
  }, [data]);

  async function save() {
    setSaving(true);
    try {
      const body: Record<string, string> = { model };
      if (apiKey && !apiKey.includes('••••')) body.apiKey = apiKey;
      await api.put('/settings/anthropic', body);
      onSaved();
    } finally {
      setSaving(false);
    }
  }
  async function runTest() {
    setTesting(true);
    setTest(null);
    try {
      setTest((await api.post('/settings/anthropic/test', {})).data);
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="card p-5">
      <div className="flex items-center gap-2 mb-4">
        <Bot size={18} className="text-info" />
        <h2 className="font-medium">Claude (IA)</h2>
        <span className="text-xs text-muted ml-auto">
          {data?.envKeyPresent ? 'chave no .env disponivel (fallback)' : 'sem chave no .env'}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-x-4">
        <Field label="API Key">
          <input className="input" placeholder="sk-ant-..." value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
        </Field>
        <Field label="Modelo">
          <input className="input" placeholder="claude-opus-4-8" value={model} onChange={(e) => setModel(e.target.value)} />
        </Field>
      </div>
      <div className="flex items-center gap-2 mt-2">
        <button className="btn-primary btn-sm" onClick={save} disabled={saving}>
          {saving ? <Spinner className="h-4 w-4" /> : <Save size={14} />} Salvar
        </button>
        <button className="btn-ghost btn-sm" onClick={runTest} disabled={testing}>
          {testing ? <Spinner className="h-4 w-4" /> : 'Testar chave'}
        </button>
        <TestResult state={test} />
      </div>
    </div>
  );
}
