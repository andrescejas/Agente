# Historia E1-S1 — Endpoints Autenticados del Panel (`/api/tenant` y `/api/conversations`)

**Épica:** E1 — API del Panel  
**Estado:** `ready-for-dev`

## Objetivo
Como abogado/administrador de un estudio jurídico autenticado en el panel, necesito leer y actualizar la configuración de mi estudio, consultar mis leads/conversaciones y pausar o reanudar el bot manualmente.

## Criterios de Aceptación (AC)
1. Todos los endpoints bajo `/api/*` validan Bearer JWT vía `createRequireTenantAuth` y responden `401` si falta o es inválido.
2. `GET /api/tenant` devuelve la configuración (`TenantConfig`) y estado de conexión de Google Calendar (`calendarConnected: boolean`) del `tenantId` del token.
3. `PATCH /api/tenant` permite actualizar únicamente campos editables por el cliente (`displayName`, `tone`, `bookingMode`, `handoffDelaySec`, `urgentAlertContact`, `businessHours`, y áreas aceptadas en la regla `accepted_practice_areas`), validado con Zod. Nunca permite alterar `tenantId`, `verticalId`, `professionalDisclaimer` ni `privacyNotice`.
4. `GET /api/conversations` lista las conversaciones del `tenantId` ordenadas por `updatedAtIso` descendente.
5. `GET /api/conversations/:conversationId/messages` devuelve el historial de mensajes ordenado cronológicamente (solo si pertenece al `tenantId`).
6. `POST /api/conversations/:conversationId/mode` permite cambiar `mode` entre `'HUMAN'` (pausar bot) y `'BOT'` (reanudar bot), registrando un evento en `auditLogs`.

## Notas Técnicas
- Extender `AgentStore` (`store.interface.ts`, `firestore.repository.ts`, `memory.repository.ts`) con `updateTenantConfig`, `listConversations`, `listMessages` y `setConversationMode`.
- Crear `backend/src/routes/api/panel.ts` y registrarlo en `backend/src/server.ts` cuando `SERVICE_ROLE` es `api` o `all`.
- Agregar tests de integración en `backend/src/routes/__tests__/panel-api.test.ts` (incluyendo verificación de aislamiento: un tenant no puede leer ni pausar conversaciones de otro).

## Verificación
- `pnpm build && pnpm typecheck && pnpm test` en verde.
