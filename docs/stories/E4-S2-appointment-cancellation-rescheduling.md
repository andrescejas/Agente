# Historia E4-S2: Cancelación y Reprogramación Self-Service de Turnos Agendados (V2)

**Prioridad:** V2 (mejora operativa post-piloto para reducir gestión manual de cancelaciones/reprogramaciones sin perder control del estudio).

## Problema
En V1, cuando un cliente con turno agendado (`BOOKED`) pide cancelar, reprogramar o indica que se equivocó de horario, el sistema deriva la conversación a `HANDOFF_HUMAN` para que el estudio gestione manualmente el cambio y borre/mueva el evento en Google Calendar. Esto evita errores, pero suma carga operativa al estudio y mantiene ocupado el hueco en `freebusy` hasta que un humano intervenga.

## Solución Recomendada (V2)
Permitir cancelación y reprogramación automática **solo sobre turnos futuros activos** del propio teléfono (`contactPhoneE164`) en Firestore (`tenants/{tenantId}/appointments`), con confirmación explícita previa, ventana mínima de anticipación y notificación obligatoria al estudio:

1. **Fuente de verdad segura:**
   - Consultar `tenants/{tenantId}/appointments` filtrando por `contactPhoneE164`, `status != 'CANCELLED'` y `slot.startIso > ahora` (ordenados por `slot.startIso ASC`).
   - **Nunca** buscar eventos en Google Calendar por nombre de persona (riesgo de privacidad/homónimos).
2. **Flujo según cantidad de turnos futuros:**
   - **0 turnos futuros:** informar al cliente que no tiene citas próximas activas y ofrecer iniciar una nueva consulta.
   - **1 turno futuro:** pedir confirmación explícita mostrando día y hora (*"Tenés reservado el Lun 21/12 - 15:00 hs. ¿Confirmás cancelarlo?"*) y preguntar si desea elegir otro horario.
   - **2 o más turnos futuros:** listar hasta 3 opciones próximas con botones interactivos de WhatsApp para que el cliente elija cuál cancelar/reprogramar (sin asumir "el último" a ciegas).
3. **Reglas de resguardo operativo:**
   - **Ventana mínima de anticipación** (ej. 2–4 horas antes de `slot.startIso`): si falta menos tiempo, no auto-cancelar y derivar a `HANDOFF_HUMAN` con alerta al estudio.
   - **Tope de reprogramaciones** por consulta (ej. máximo 2 cambios automáticos; al 3.º derivar a humano).
   - **Aviso obligatorio al estudio:** enviar alerta `[CANCELACIÓN]` / `[REPROGRAMACIÓN]` a `urgentAlertContact` cada vez que se cancele o mueva un turno existente.
4. **Reprogramación sin fricción:**
   - Si tras cancelar el turno el cliente quiere otro horario, pasar directo a `OFFERING_SLOTS` reutilizando `collectedData` del `appointment` cancelado (sin volver a pedir nombre, área, localidad ni motivo).

## Alcance Técnico
1. **Repositorios (`firestore.repository.ts`, `memory.repository.ts`):**
   - `listFutureAppointmentsByPhone(tenantId, contactPhoneE164, fromIso)` (requiere índice compuesto en Firestore sobre `contactPhoneE164`, `status`, `slot.startIso`).
   - `updateAppointmentStatus(tenantId, appointmentId, 'CANCELLED')` y limpieza de `bookedSlot` en la conversación.
2. **Calendar Gateway (`calendar.gateway.ts`):**
   - Agregar `deleteEvent(credentials, calendarId, googleEventId)` usando el scope `calendar.events` ya existente.
   - Agregar `patchEvent` para marcar eventos con `[REPROGRAMAR]` en Google Calendar cuando un pedido de cambio/cancelación derive a `HANDOFF_HUMAN` (ventana mínima o múltiples turnos).
   - Tratar respuestas `404` / `410` de Google Calendar como éxito idempotente (evento ya eliminado manualmente). Ante errores transitorios de red, no marcar el turno como liberado sin reintento/alerta.
3. **FSM y Worker (`fsm.ts`, `worker.ts`, `conversation.schema.ts`):**
   - Nuevo estado para selección/confirmación de cancelación (ej. `MANAGING_BOOKING`), independiente de que la conversación previa estuviera en `CLOSED` o `BOOKED`.
   - Auditoría en `auditLogs` (`APPOINTMENT_CANCELLED`, `APPOINTMENT_RESCHEDULED`).

## Criterios de Aceptación
- Un cliente con 1 turno futuro > N horas confirma la cancelación por WhatsApp: el evento se elimina de Google Calendar, el `appointment` queda `CANCELLED` en Firestore, el horario vuelve a quedar libre en `freebusy`, se notifica al `urgentAlertContact` y el bot ofrece nuevos horarios conservando `collectedData`.
- Un cliente con 2 turnos futuros ve la lista de sus turnos próximos y solo se cancela el que seleccionó explícitamente.
- Si el evento en Google Calendar ya había sido borrado manualmente (`404`/`410`), la cancelación en Firestore finaliza sin error.
- Si faltan menos de N horas para el turno o se supera el tope de reprogramaciones, el caso deriva a `HANDOFF_HUMAN` sin auto-cancelar.
