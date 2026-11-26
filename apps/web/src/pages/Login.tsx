import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Zap } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { Spinner } from '../components/ui';

export default function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await login(email, password);
      nav('/dashboard');
    } catch {
      setError('Credenciais invalidas.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen grid place-items-center bg-bg px-4">
      <div className="w-full max-w-sm">
        <div className="flex items-center justify-center gap-2 mb-6">
          <div className="h-9 w-9 rounded-xl bg-brand grid place-items-center">
            <Zap size={20} className="text-white" />
          </div>
          <div>
            <div className="font-bold">CRM Command Center</div>
            <div className="text-xs text-muted">Alertas inteligentes de iGaming</div>
          </div>
        </div>
        <form onSubmit={submit} className="card p-6">
          <h1 className="text-lg font-semibold mb-4">Entrar</h1>
          <div className="mb-3">
            <label className="label">E-mail</label>
            <input className="input" value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="username" required />
          </div>
          <div className="mb-4">
            <label className="label">Senha</label>
            <input
              className="input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              type="password"
              autoComplete="current-password"
              required
            />
          </div>
          {error && <div className="text-bad text-sm mb-3">{error}</div>}
          <button className="btn-primary w-full" disabled={loading}>
            {loading ? <Spinner className="h-4 w-4" /> : 'Entrar'}
          </button>
        </form>
      </div>
    </div>
  );
}
