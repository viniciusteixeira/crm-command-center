import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { Shell } from './components/Shell';
import { Spinner } from './components/ui';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Overview from './pages/Overview';
import Settings from './pages/Settings';
import AlertsGgrNet from './pages/AlertsGgrNet';
import Alerts from './pages/Alerts';
import CrmAnalytics from './pages/CrmAnalytics';
import Media from './pages/Media';
import Rules from './pages/Rules';
import Queries from './pages/Queries';
import DataSources from './pages/DataSources';
import Channels from './pages/Channels';
import WhatsappInbox from './pages/WhatsappInbox';
import EvolutionDispatch from './pages/EvolutionDispatch';
import Jobs from './pages/Jobs';
import UsersPage from './pages/UsersPage';

function Protected({ children, adminOnly }: { children: React.ReactNode; adminOnly?: boolean }) {
  const { user, loading } = useAuth();
  if (loading)
    return (
      <div className="min-h-screen grid place-items-center text-muted">
        <Spinner className="h-6 w-6" />
      </div>
    );
  if (!user) return <Navigate to="/login" replace />;
  if (adminOnly && user.role !== 'admin') return <Navigate to="/dashboard" replace />;
  return <Shell>{children}</Shell>;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/" element={<Navigate to="/dashboard" replace />} />
      <Route path="/dashboard" element={<Protected><Dashboard /></Protected>} />
      <Route path="/visao-geral" element={<Protected><Overview /></Protected>} />
      <Route path="/configuracoes" element={<Protected adminOnly><Settings /></Protected>} />
      <Route path="/alertas-ggr-net" element={<Protected><AlertsGgrNet /></Protected>} />
      <Route path="/alertas" element={<Protected><Alerts /></Protected>} />
      <Route path="/crm" element={<Protected><CrmAnalytics /></Protected>} />
      <Route path="/midia" element={<Protected><Media /></Protected>} />
      <Route path="/regras" element={<Protected adminOnly><Rules /></Protected>} />
      <Route path="/queries" element={<Protected adminOnly><Queries /></Protected>} />
      <Route path="/fontes" element={<Protected adminOnly><DataSources /></Protected>} />
      <Route path="/canais" element={<Protected adminOnly><Channels /></Protected>} />
      <Route path="/conversas" element={<Protected adminOnly><WhatsappInbox /></Protected>} />
      <Route path="/disparo-evolution" element={<Protected adminOnly><EvolutionDispatch /></Protected>} />
      <Route path="/usuarios" element={<Protected adminOnly><UsersPage /></Protected>} />
      <Route path="/jobs" element={<Protected adminOnly><Jobs /></Protected>} />
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}
