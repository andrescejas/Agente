# Historia E2-S2 — Pantalla de Configuración del Estudio y Conexión Google Calendar

**Épica:** E2 — Frontend React 18  
**Estado:** `backlog` (depende de E2-S1)

## Objetivo
Como administrador del estudio, necesito editar mi tono, áreas legales aceptadas, horarios, modo de agenda y conectar mi cuenta de Google Calendar desde el panel web.

## Criterios de Aceptación (AC)
1. `SettingsPage` carga `GET /api/tenant` vía TanStack Query y muestra el estado actual (`calendarConnected`).
2. Permite editar con controles simples (checkboxes para `LEGAL_PRACTICE_AREAS_AR`, select de `bookingMode`, inputs de horarios y `urgentAlertContact`) y guardar vía `PATCH /api/tenant` con feedback visual de éxito/error.
3. Botón **"Conectar Google Calendar"** llama a `GET /api/calendar/auth-url` y redirige al flujo OAuth2 de Google.
4. No expone edición de prompts crudos ni guardrails legales.
