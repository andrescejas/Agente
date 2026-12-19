# Historia E4-S4: Confirmación y Rechazo de Pre-Reservas desde el Panel (V2)

**Prioridad:** V2 (cierra el circuito operativo del modo `tentative` / pre-reserva sin obligar al abogado a salir del panel ni editar Google Calendar a mano).

## Problema
En V1, cuando `bookingMode === 'tentative'`, el bot informa al cliente *"El estudio te confirmará la cita a la brevedad"* y crea el evento `[PRE-RESERVA]` en Google Calendar con `status: 'PENDING_APPROVAL'`. Sin embargo, la confirmación real al cliente debe hacerse manualmente por fuera del panel.

## Solución Recomendada (V2)
Agregar acciones directas sobre citas `PENDING_APPROVAL` en la vista de detalle del lead / agenda del Panel del Estudio:

1. **Botón "Confirmar cita":**
   - Actualiza `appointment.status` a `'CONFIRMED'` en Firestore.
   - Actualiza el evento en Google Calendar (`events.patch`) quitando el prefijo `[PRE-RESERVA]` del título.
   - Envía confirmación automática al cliente por WhatsApp (texto libre si está dentro de las 24 hs del último mensaje entrante, o `template` aprobado de Meta si ya venció la ventana).
2. **Botón "Rechazar / Proponer otro horario":**
   - Marca la pre-reserva como `'CANCELLED'` y elimina el evento en Google Calendar (`E4-S2`).
   - Envía aviso al cliente por WhatsApp y, si está dentro de ventana o inicia flujo, ofrece nuevos horarios disponibles (`OFFERING_SLOTS`) manteniendo `collectedData`.

## Alcance Técnico
1. **API del Panel (`panel.ts`):**
   - `POST /api/panel/appointments/:appointmentId/confirm`
   - `POST /api/panel/appointments/:appointmentId/reject` (con motivo opcional).
2. **Calendar Gateway (`calendar.gateway.ts`):**
   - Agregar `updateEventSummary` / `patchEvent` además de `deleteEvent`.
3. **Frontend (`LeadsPage.tsx`):**
   - Mostrar estado de la cita (`Pendiente de confirmación` / `Confirmada` / `Cancelada`) y botones de acción rápida en el detalle del lead.

## Criterios de Aceptación
- Al pulsar *"Confirmar cita"* en el panel, el evento en Google Calendar pierde `[PRE-RESERVA]`, el estado pasa a `CONFIRMED` y el cliente recibe la confirmación en WhatsApp.
- Al pulsar *"Rechazar"* en el panel, el evento se elimina de Google Calendar, el hueco vuelve a estar disponible en `freebusy` y el cliente recibe el aviso.
- Toda acción queda registrada en `auditLogs` con el usuario autenticado del estudio.
