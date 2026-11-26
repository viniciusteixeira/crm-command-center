import { NavLink, useLocation } from 'react-router-dom';
import { clsx } from 'clsx';
import {
  LayoutDashboard,
  AlertTriangle,
  Bell,
  SlidersHorizontal,
  Database,
  Code2,
  Send,
  Activity,
  LogOut,
  Zap,
  MessageSquareHeart,
  Megaphone,
  LineChart,
  Settings as SettingsIcon,
  Users,
  Radio,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useAuth } from '../lib/auth';
import { useFilters } from '../lib/filters';
import { VISIBLE_BRANDS, PERIODS, PERIOD_LABELS } from '@crm/shared';

// Telas que usam o filtro de periodo
const PERIOD_ROUTES = ['/visao-geral', '/alertas-ggr-net', '/crm', '/midia'];

const NAV = [
  {
    group: 'Painel de Metas',
    items: [
      { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { to: '/visao-geral', label: 'Visao Geral', icon: LineChart },
    ],
  },
  {
    group: 'Receita',
    items: [
      { to: '/alertas-ggr-net', label: 'Alertas GGR / Net', icon: AlertTriangle },
      { to: '/alertas', label: 'Alertas', icon: Bell },
    ],
  },
  {
    group: 'CRM & Aquisicao',
    items: [
      { to: '/crm', label: 'CRM Analytics', icon: MessageSquareHeart },
      { to: '/midia', label: 'Midia', icon: Megaphone },
    ],
  },
  {
    group: 'Admin',
    adminOnly: true,
    items: [
      { to: '/regras', label: 'Regras', icon: SlidersHorizontal },
      { to: '/queries', label: 'Queries Gold', icon: Code2 },
      { to: '/fontes', label: 'Fontes de Dados', icon: Database },
      { to: '/canais', label: 'Canais', icon: Send },
      { to: '/disparo-evolution', label: 'Disparo Evolution', icon: Radio },
      { to: '/conversas', label: 'Conversas (WA)', icon: MessageSquareHeart },
      { to: '/usuarios', label: 'Usuarios', icon: Users },
      { to: '/configuracoes', label: 'Configuracoes', icon: SettingsIcon },
      { to: '/jobs', label: 'Saude / Jobs', icon: Activity },
    ],
  },
];

function Sidebar() {
  const { logout, user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const nav = NAV.filter((g) => !('adminOnly' in g) || isAdmin);
  return (
    <aside className="w-60 shrink-0 border-r border-border bg-panel flex flex-col h-screen sticky top-0">
      <div className="flex items-center gap-2 px-4 h-14 border-b border-border">
        <div className="h-7 w-7 rounded-lg bg-brand grid place-items-center">
          <Zap size={16} className="text-white" />
        </div>
        <div className="leading-tight">
          <div className="text-sm font-bold">CRM Command</div>
          <div className="text-[10px] text-muted">Center</div>
        </div>
      </div>
      <nav className="flex-1 overflow-y-auto py-3 px-2">
        {nav.map((g) => (
          <div key={g.group} className="mb-4">
            <div className="px-3 mb-1 text-[10px] uppercase tracking-wider text-muted font-semibold">{g.group}</div>
            {g.items.map((it) => (
              <NavLink
                key={it.to}
                to={it.to}
                className={({ isActive }) =>
                  clsx(
                    'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors mb-0.5',
                    isActive ? 'bg-brand/15 text-brand font-medium' : 'text-soft hover:bg-panel-2',
                  )
                }
              >
                <it.icon size={16} />
                {it.label}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      <div className="border-t border-border p-3">
        <div className="flex items-center justify-between">
          <div className="leading-tight overflow-hidden">
            <div className="text-xs font-medium truncate">{user?.name}</div>
            <div className="text-[10px] text-muted truncate">{user?.email}</div>
          </div>
          <button onClick={logout} className="text-muted hover:text-bad" title="Sair">
            <LogOut size={16} />
          </button>
        </div>
      </div>
    </aside>
  );
}


function Topbar() {
  const { brand, setBrand, period, setPeriod } = useFilters();
  const loc = useLocation();
  const title =
    NAV.flatMap((g) => g.items).find((i) => loc.pathname.startsWith(i.to))?.label ?? 'CRM Command Center';
  const showPeriod = PERIOD_ROUTES.some((r) => loc.pathname.startsWith(r));
  const brandLabel = VISIBLE_BRANDS.find((b) => b.key === brand)?.label ?? VISIBLE_BRANDS[0]!.label;
  const multiBrand = VISIBLE_BRANDS.length > 1;

  return (
    <header className="h-14 border-b border-border bg-bg/80 backdrop-blur sticky top-0 z-20 flex items-center justify-between px-5">
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold">{title}</span>
      </div>
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] uppercase text-muted">Brand</span>
          {multiBrand ? (
            <select
              value={brand}
              onChange={(e) => setBrand(e.target.value)}
              className="bg-panel-2 border border-border rounded-lg px-2.5 py-1.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-brand"
            >
              {VISIBLE_BRANDS.map((b) => (
                <option key={b.key} value={b.key}>
                  {b.label}
                </option>
              ))}
            </select>
          ) : (
            <span className="chip bg-panel-2 border border-border text-soft">{brandLabel}</span>
          )}
        </div>
        {showPeriod && (
          <div className="flex items-center rounded-lg border border-border bg-panel-2 p-0.5">
            {PERIODS.map((p) => (
              <button
                key={p}
                onClick={() => setPeriod(p)}
                className={clsx(
                  'px-2.5 py-1 text-xs rounded-md transition-colors',
                  period === p ? 'bg-brand text-white' : 'text-muted hover:text-soft',
                )}
              >
                {PERIOD_LABELS[p]}
              </button>
            ))}
          </div>
        )}
      </div>
    </header>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen bg-bg">
      <Sidebar />
      <div className="flex-1 min-w-0 flex flex-col">
        <Topbar />
        <main className="flex-1 p-5">{children}</main>
      </div>
    </div>
  );
}
