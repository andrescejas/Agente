import { Link, Outlet, useLocation } from 'react-router-dom';
import { useAuthStore } from '../lib/auth';

export function Layout() {
  const { user, logout } = useAuthStore();
  const { pathname } = useLocation();

  const navLink = (to: string, label: string) => {
    const active = pathname.startsWith(to);
    return (
      <Link
        to={to}
        className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${
          active
            ? 'bg-sky-600 text-white'
            : 'text-slate-300 hover:bg-slate-800 hover:text-white'
        }`}
      >
        {label}
      </Link>
    );
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/90 backdrop-blur px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <span className="font-bold text-base tracking-tight text-white">@agente</span>
          <nav className="flex items-center gap-1.5">
            {navLink('/leads', 'Leads y Chats')}
            {navLink('/settings', 'Configuración')}
          </nav>
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-400">
          <span className="hidden sm:inline">{user?.email}</span>
          <button
            onClick={() => void logout()}
            className="px-3 py-1.5 rounded-md border border-slate-700 hover:bg-slate-800 text-slate-200 font-medium"
          >
            Salir
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6">
        <Outlet />
      </main>
    </div>
  );
}
