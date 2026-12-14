import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, ErrorBanner, Input } from '../components/ui';
import { isLocalDevAuthEnabled, useAuthStore } from '../lib/auth';

export function LoginPage() {
  const navigate = useNavigate();
  const { login, loginLocalDev, error } = useAuthStore();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      navigate('/leads', { replace: true });
    } catch {
      // El error queda en el store
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--c-canvas)] px-4 py-8">
      <div className="w-full max-w-sm rounded-[var(--r-lg)] border border-[var(--c-line)] bg-[var(--c-surface)] p-6 sm:p-7 shadow-[var(--shadow-sm)] space-y-5">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--r-md)] bg-[var(--c-accent)] text-white text-sm font-bold">
              @
            </span>
            <span className="text-base font-bold tracking-tight text-[var(--c-ink)]">agente</span>
          </div>
          <h1 className="text-xl font-bold text-[var(--c-ink)] pt-1">Panel del Estudio</h1>
          <p className="text-xs text-[var(--c-ink-3)]">
            Ingresá con tu cuenta para gestionar consultas, citas y configuración.
          </p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <label
              htmlFor="login-email"
              className="block text-xs font-semibold text-[var(--c-ink-2)] mb-1.5"
            >
              Correo electrónico
            </label>
            <Input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="abogado@estudio.com"
            />
          </div>
          <div>
            <label
              htmlFor="login-password"
              className="block text-xs font-semibold text-[var(--c-ink-2)] mb-1.5"
            >
              Contraseña
            </label>
            <Input
              id="login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
            />
          </div>

          {error && (
            <ErrorBanner message="No pudimos iniciar sesión. Verificá tu correo y contraseña e intentá nuevamente." />
          )}

          <Button type="submit" disabled={submitting} className="w-full">
            {submitting ? 'Ingresando...' : 'Ingresar'}
          </Button>
        </form>

        {isLocalDevAuthEnabled && (
          <div className="pt-4 border-t border-[var(--c-line)] space-y-1.5">
            <Button
              variant="secondary"
              className="w-full"
              onClick={() => {
                loginLocalDev();
                navigate('/leads', { replace: true });
              }}
            >
              Entrar en modo local (sin Firebase)
            </Button>
            <p className="text-xs text-[var(--c-ink-3)] text-center">
              Conecta directo con el servidor local en localhost:8080
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
