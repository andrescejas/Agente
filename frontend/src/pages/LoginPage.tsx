import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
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
    <div className="min-h-screen flex items-center justify-center bg-slate-950 px-4">
      <div className="w-full max-w-sm rounded-xl border border-slate-800 bg-slate-900 p-6 space-y-5">
        <div>
          <h1 className="text-xl font-bold text-white">@agente — Panel Jurídico</h1>
          <p className="text-xs text-slate-400 mt-1">
            Ingresá con tu cuenta del estudio para gestionar leads y agenda.
          </p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-500"
              placeholder="abogado@estudio.com"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Contraseña</label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-500"
            />
          </div>

          {error && (
            <p className="text-xs text-rose-400 bg-rose-950/50 border border-rose-800 rounded-md p-2">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 py-2 text-sm font-semibold text-white transition"
          >
            {submitting ? 'Ingresando...' : 'Ingresar'}
          </button>
        </form>

        {isLocalDevAuthEnabled && (
          <div className="pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={() => {
                loginLocalDev();
                navigate('/leads', { replace: true });
              }}
              className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 py-2 text-sm font-semibold text-white transition"
            >
              Entrar en modo local (sin Firebase)
            </button>
            <p className="text-[11px] text-slate-400 mt-1.5 text-center">
              Conecta directo con tu servidor local en localhost:8080
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
