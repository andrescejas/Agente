# Historia E4-S3: Recordatorios Automáticos Pre-Cita por WhatsApp (V2)

**Prioridad:** V2 (alto impacto para reducir ausentismo / *no-shows* y habilitar confirmación o cancelación anticipada junto con `E4-S2`).

## Problema
En V1, una vez agendada o pre-reservada una reunión, el cliente no recibe recordatorios automáticos previos por WhatsApp. En consultas iniciales agendadas con varios días de anticipación, la tasa de ausencia sin recordatorio suele ser elevada.

## Solución Recomendada (V2)
Enviar recordatorios automáticos configurables antes de `slot.startIso` (ej. **24 horas antes** y opcionalmente **2 horas antes**), integrados con `E4-S2` (confirmar asistencia o cancelar/reprogramar):

1. **Cumplimiento con Meta WhatsApp Cloud API (ventana de 24 hs):**
   - Si pasaron más de 24 horas desde el último mensaje entrante del cliente, Meta **no permite** texto libre de sesión.
   - Debe usarse una **WhatsApp Template Message** aprobada por Meta Business (categoría `UTILITY`), con variables para nombre, fecha/hora y estudio, y botones rápidos (*"Confirmar asistencia"* / *"Necesito reprogramar"*).
2. **Programación confiable:**
   - Al crear o confirmar un `appointment`, encolar una tarea en **Cloud Tasks** (con `scheduleTime`) o ejecutar un barrido periódico con **Cloud Scheduler** sobre `appointments` activos próximos que aún no tengan `reminder24hSent` / `reminder2hSent`.
   - Antes de enviar, re-verificar que el `appointment.status !== 'CANCELLED'` y que el `slot.startIso` siga vigente.
3. **Configuración por tenant:**
   - Permitir activar/desactivar recordatorios desde `SettingsPage.tsx` (ej. `reminderHoursBefore: 24 | null`).

## Alcance Técnico
1. **Esquema (`appointment.schema.ts`, `tenant.schema.ts`):**
   - Campos de idempotencia en `Appointment`: `reminderSentAtIso` (o flags por ventana) para evitar envíos duplicados ante reintentos.
2. **Gateway de WhatsApp (`whatsapp.gateway.ts`):**
   - Agregar `sendTemplateMessage(phoneNumberId, to, templateName, languageCode, components)`.
3. **Endpoint interno / Scheduler (`worker.ts`):**
   - Handler idempotente para disparar recordatorios pendientes y registrar evento en `auditLogs` (`REMINDER_SENT`).

## Criterios de Aceptación
- Un turno agendado para dentro de 48 horas recibe exactamente **1** recordatorio 24 horas antes mediante `template` aprobado de Meta.
- Si el turno fue cancelado antes de la ventana de recordatorio, no se envía ningún mensaje.
- Si el cliente pulsa *"Necesito reprogramar"* desde el recordatorio, entra directamente en el flujo de `E4-S2` sin volver a cargar sus datos.
