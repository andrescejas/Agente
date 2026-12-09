# Historia E2-S3 — Pantalla de Leads/Conversaciones y Control Pausar Bot

**Épica:** E2 — Frontend React 18  
**Estado:** `backlog` (depende de E2-S1)

## Objetivo
Como miembro del estudio, necesito ver los leads captados por WhatsApp con sus datos extraídos y su historial, y poder pausar o reanudar el bot en cualquier conversación.

## Criterios de Aceptación (AC)
1. `LeadsPage` lista las conversaciones (`GET /api/conversations`) mostrando teléfono, nombre extraído, área legal, estado FSM (`INTAKE`, `OFFERING_SLOTS`, `BOOKED`, `DISQUALIFIED`, `HANDOFF_HUMAN`) y modo (`BOT` / `HUMAN`).
2. Al seleccionar una conversación se muestran los datos estructurados (`collectedData`), cita agendada (si existe) y el historial de mensajes (`GET /api/conversations/:id/messages`).
3. Botón **"Pausar bot" / "Reanudar bot"** llama a `POST /api/conversations/:id/mode` e invalida la query en TanStack Query.
