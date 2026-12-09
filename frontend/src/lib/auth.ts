import { initializeApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from 'firebase/auth';
import { create } from 'zustand';

const hasRealFirebaseKey =
  Boolean(import.meta.env.VITE_FIREBASE_API_KEY) &&
  import.meta.env.VITE_FIREBASE_API_KEY !== 'tu-firebase-api-key';

/** Solo habilitado en Vite dev local cuando todavía no se cargó Firebase */
export const isLocalDevAuthEnabled = import.meta.env.DEV && !hasRealFirebaseKey;

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY ?? 'demo-key',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ?? 'demo.firebaseapp.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID ?? 'agente-dev',
};

const app = initializeApp(firebaseConfig);
export const firebaseAuth = getAuth(app);

interface AuthState {
  user: User | null;
  localDevMode: boolean;
  loading: boolean;
  error: string | null;
  init: () => () => void;
  login: (email: string, password: string) => Promise<void>;
  loginLocalDev: () => void;
  logout: () => Promise<void>;
  getIdToken: () => Promise<string>;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  localDevMode: false,
  loading: true,
  error: null,

  init: () => {
    return onAuthStateChanged(firebaseAuth, (user) => {
      if (get().localDevMode) return;
      set({ user, loading: false, error: null });
    });
  },

  login: async (email: string, password: string) => {
    set({ error: null });
    try {
      const cred = await signInWithEmailAndPassword(firebaseAuth, email, password);
      set({ user: cred.user, localDevMode: false, loading: false, error: null });
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : 'No se pudo iniciar sesión.',
      });
      throw err;
    }
  },

  loginLocalDev: () => {
    if (!isLocalDevAuthEnabled) return;
    set({
      user: { email: 'piloto@estudiolopez.local', uid: 'dev-admin' } as User,
      localDevMode: true,
      loading: false,
      error: null,
    });
  },

  logout: async () => {
    if (get().localDevMode) {
      set({ user: null, localDevMode: false });
      return;
    }
    await signOut(firebaseAuth);
    set({ user: null });
  },

  getIdToken: async () => {
    if (get().localDevMode) return 'dev-local-token';
    const user = get().user;
    if (!user) throw new Error('Sesión no iniciada');
    return user.getIdToken();
  },
}));
