# Historia E2-S1 — Scaffolding Frontend React 18, Firebase Auth y Layout

**Épica:** E2 — Frontend React 18  
**Estado:** `backlog` (depende de E1-S1)

## Objetivo
Como usuario de un estudio jurídico, necesito iniciar sesión con mi cuenta de Firebase Auth y navegar entre la vista de Leads y la vista de Configuración.

## Criterios de Aceptación (AC)
1. `frontend/` configurado con React 18, Vite 5, TypeScript estricto, React Router 6, TanStack Query 5, Zustand y Tailwind CSS (alineado al stack Mens).
2. `LoginPage` permite iniciar sesión con email/contraseña vía Firebase Auth y guarda sesión activa.
3. Cliente HTTP (`src/lib/api.ts`) adjunta automáticamente `Authorization: Bearer <idToken>` en todas las llamadas al backend.
4. Rutas protegidas redirigen a `/login` si no hay sesión; layout principal ofrece navegación entre `/leads` y `/settings` + botón cerrar sesión.
5. `pnpm --filter @agente/frontend run build` y `typecheck` pasan sin errores.

## Notas Técnicas
- Variables Vite: `VITE_API_BASE_URL`, `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`.
- Prohibido importar o usar el SDK de Firestore en `frontend/`.
