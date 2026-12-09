# Arquitectura — `@agente` (Alineada al Stack Mens)

## 1. Stack y Entornos de Alojamiento
Basado en [infraestructura-referencia-bot.md](../infraestructura-referencia-bot.md), región **`southamerica-east1`**:
- **Frontend (`frontend/`):** React 18 + Vite 5 + React Router 6 + TanStack Query 5 + Zustand + Tailwind CSS → desplegado en **Firebase Hosting** (CDN estático).
- **Backend Público (`agente-api`):** Node 20 + Fastify 5 + Zod + Pino (`SERVICE_ROLE=api`) → **Google Cloud Run** (público). Atiende webhooks Meta (`/webhooks/whatsapp`) y API del Panel (`/api/*`).
- **Backend Privado (`agente-worker`):** misma imagen Docker (`SERVICE_ROLE=worker`) → **Google Cloud Run** (`--no-allow-unauthenticated`). Solo invocable vía **Cloud Tasks** con token OIDC.
- **Base de datos:** **Cloud Firestore (Native Mode)** con subcolecciones `tenants/{tenantId}/...` + índice global `channelRoutes/{channelKey}`. Acceso cliente bloqueado (`firestore.rules`).
- **IA:** **Vertex AI (Gemini)** con contrato ZDR (Zero Data Retention), soporte de audio y validación estricta con Zod.
- **Secretos:** **Google Secret Manager** (`--set-secrets` en Cloud Run).

## 2. Estado Actual Implementado (Fases 1–3)
- `@agente/shared`: contratos Zod (`TenantConfig`, `Conversation`, `Message`, `AgentTurnOutput`, `Appointment`) + plantilla `legal-ar.template.ts`.
- `@agente/backend`:
  - Dominio puro: `domain/rules.ts`, `domain/slots.ts`, `domain/fsm.ts`.
  - Persistencia: `repositories/firestore.repository.ts` + `memory.repository.ts` (idempotencia por `wamid`, `debounceVersion`, lease lock 45s, appointments y calendar creds).
  - Gateways: `whatsapp.gateway.ts` (HMAC `rawBody` + Graph API v21.0), `tasks.gateway.ts` (Cloud Tasks OIDC), `ai.gateway.ts` (Vertex AI), `calendar.gateway.ts` (Google Calendar OAuth2 + `freebusy` + `insert`).
  - Rutas activas: `GET/POST /webhooks/whatsapp`, `POST /internal/tasks/process-turn` (con revalidación anti-colisión y alertas al abogado), `GET /api/calendar/auth-url`, `GET /api/calendar/callback`.

## 3. Reglas Invariantes de Ingeniería
1. **Multitenancy estricto:** en endpoints `/api/*`, `tenantId` se extrae **exclusivamente** de `request.authUser.tenantId` (Firebase Auth custom claims), jamás del body o query.
2. **Orden de despliegue ante cambios en `shared/`:** Backend primero (`agente-api` + `agente-worker`), Frontend segundo.
3. **Verificación obligatoria por historia:** `pnpm build`, `pnpm typecheck` y `pnpm test` en verde antes de cerrar cualquier historia.
