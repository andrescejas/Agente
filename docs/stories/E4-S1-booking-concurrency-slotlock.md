# Historia E4-S1: Blindaje de Concurrencia en Reservas (`slotLock` Atómico) y Resiliencia Post-Piloto

**Prioridad:** P0 post-piloto (obligatorio antes de habilitar campañas de anuncios masivos o escalar >5 estudios).

## Problema
En `V1A` (piloto de 3 estudios en modo `pre_booking`), la revalidación `freebusy` en `worker.ts` cubre colisiones separadas por >1 segundo, pero deja 3 ventanas de riesgo bajo alta concurrencia:
1. **Race condition TOCTOU (<400 ms):** dos leads que pulsan el mismo botón de horario en el mismo instante pueden ver `busyNow = []` antes de que finalice `calendar.createEvent()` del primero.
2. **Inconsistencia Calendar OK / WhatsApp falla:** `commitTurnResult` ocurre tras `whatsapp.sendText`; si Meta falla justo después de `events.insert`, el reintento de Cloud Tasks puede interpretar el propio evento como ocupado.
3. **Colisión Humano vs Bot:** si el abogado pausa el bot mientras Vertex AI está generando la respuesta (~2 s), el worker aún envía esa última respuesta.

## Alcance Técnico
1. **Lock atómico de slot en Firestore:**
   - Crear `tenants/{tenantId}/slotLocks/{startIsoNormalized}` mediante `tx.create(...)` **antes** de llamar a `calendar.createEvent()`.
   - Si Firestore devuelve `ALREADY_EXISTS`, abortar booking y re-ofrecer nuevos slots.
   - Si `calendar.createEvent()` falla por error transitorio, liberar `slotLock` en el `catch`.
2. **Idempotencia de confirmación tras `createEvent`:**
   - Persistir `appointment` + `googleEventId` y estado `BOOKED` antes del envío a Meta, o guardar `outboundSent` para evitar re-crear el evento en reintentos de Cloud Tasks.
3. **Re-validación de `mode` pre-envío:**
   - Verificar `conversation.mode === 'BOT'` inmediatamente antes de llamar a `whatsapp.sendText` / `sendInteractiveButtons`.
4. **Escalado para producción (>10 estudios):**
   - Subir `max_instance_count` en Cloud Run (`10–20`) y evaluar caché corto (15–30 s) de `freebusy` solo para *lectura* de opciones (nunca para confirmar).
   - Evaluar selector de calendario secundario + checkboxes de disponibilidad en `SettingsPage.tsx`.

## Criterios de Aceptación
- Test de concurrencia con 20 llamadas simultáneas al mismo `slot_1`: exactamente **1** crea el evento en Calendar y **19** reciben re-oferta de nuevos horarios.
- Test de fallo simulado en `whatsapp.sendText` tras `calendar.createEvent`: en el reintento NO se duplica el evento ni se informa falso conflicto al cliente.
