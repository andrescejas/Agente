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
        className={`px-3 py-1.5 rounded-[var(--r-md)] text-sm font-semibold transition whitespace-nowrap ${
          active
            ? 'bg-white/15 text-[var(--c-header-ink)]'
            : 'text-[var(--c-header-muted)] hover:bg-[var(--c-header-hover)] hover:text-[var(--c-header-ink)]'
        }`}
      >
        {label}
      </Link>
    );
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--c-canvas)] text-[var(--c-ink)]">
      <header className="sticky top-0 z-20 bg-[var(--c-header)] text-[var(--c-header-ink)] shadow-[var(--shadow-sm)] px-4 sm:px-6 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 sm:gap-5 min-w-0">
            <Link to="/leads" className="flex items-center gap-2 shrink-0">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--r-sm)] bg-[var(--c-accent)] text-white text-xs font-bold border border-white/20">
                @
              </span>
              <span className="font-bold text-base tracking-tight text-[var(--c-header-ink)]">
                agente
              </span>
            </Link>
            <nav className="flex items-center gap-1" aria-label="Navegación principal">
              {navLink('/leads', 'Consultas')}
              {navLink('/settings', 'Configuración')}
            </nav>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {user?.email && (
              <span className="hidden md:inline text-xs font-medium text-[var(--c-header-muted)]">
                {user.email}
              </span>
            )}
            <button
              type="button"
              onClick={() => void logout()}
              className="px-3 py-1.5 rounded-[var(--r-md)] border border-white/30 bg-white/10 hover:bg-white/20 text-xs font-semibold text-white transition"
            >
              Salir
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-6">
        <Outlet />
      </main>
    </div>
  );
}
