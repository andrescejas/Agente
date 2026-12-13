# PRD — Piloto V1A `@agente` (Estudios Jurídicos · Argentina)

## 1. Problema y Objetivo
Los estudios jurídicos PYME en Argentina pierden consultas nuevas por demoras de respuesta en WhatsApp y gastan tiempo filtrando casos fuera de su especialidad.
El objetivo del **Piloto V1A** es validar en 30 días con **1 a 3 estudios piloto** (con al menos 20–30 consultas semanales entrantes) si el filtrado automatizado + agendamiento en Google Calendar convierte leads y genera disposición a pagar un abono mensual.

## 2. Alcance del Piloto (In Scope)
- **Canal:** WhatsApp Cloud API directa (Meta) con 1 número dedicado por estudio piloto (onboarding asistido).
- **Motor conversacional:** Máquina de estados determinística (`INTAKE → OFFERING_SLOTS → BOOKED / DISQUALIFIED / HANDOFF_HUMAN`) + Vertex AI Gemini (texto + transcripción de audios de WhatsApp).
- **Compliance Argentina:** aviso de confidencialidad Ley 25.326 en primer turno, disclaimer obligatorio de *no asesoramiento legal*, zona horaria `America/Argentina/Buenos_Aires` (UTC-3).
- **Agendamiento:** Google Calendar API (`freebusy.query` + revalidación anti-colisión + `events.insert`) con modo configurable (`direct` o `pre_booking`) y botones interactivos de WhatsApp.
- **Panel Web mínimo (React 18):** login Firebase Auth, configuración básica del estudio, conexión OAuth de Google Calendar, listado de leads/chats y botón **Pausar/Reanudar bot**.

## 3. Fuera de Alcance en V1A (Out of Scope)
- Telefonía / llamadas perdidas (entra en V1B solo si los pilotos confirman pérdida medible de llamadas de clientes nuevos).
- WhatsApp Coexistence / Meta Tech Provider / Embedded Signup self-service (V2).
- Inbox de chat en tiempo real dentro del panel web (V2).
- Multi-abogado por estudio, facturación automática y otros rubros (veterinarias/inmobiliarias entran en V2 usando el modelo *Data-Driven* ya preparado).

## 4. Criterios de Éxito del Piloto (30 días)
1. **Calidad técnica:** 0 alucinaciones de horarios y 0 respuestas brindando asesoramiento legal.
2. **Conversión:** > 50% de leads que inician el chat completan las preguntas de filtrado.
3. **Validación comercial:** al menos 1 estudio piloto acepta pagar suscripción mensual al finalizar los 30 días.

## 5. Épicas Restantes (Backlog BMAD)
- **E1 — API del Panel:** endpoints autenticados (`GET/PATCH /api/tenant`, `GET /api/conversations`, `POST pause/resume`). *(Completado en V1A)*
- **E2 — Frontend React 18:** Auth + Layout (`E2-S1`), Settings + OAuth Calendar (`E2-S2`), Leads/Chats + Pausar Bot (`E2-S3`). *(Completado en V1A)*
- **E3 — Infraestructura Terraform `dev`:** módulos GCP en `us-central1` (`E3-S1`). *(Desplegado en `agente-dev-517221`)*
- **E4 — Blindaje de Concurrencia Post-Piloto (`E4-S1`):** `slotLock` atómico en Firestore, idempotencia Calendar→WhatsApp y escalado Cloud Run.

## 6. Especificación V2 — Multi-Vertical y Skills Genéricas por Tenant
Para escalar a consultorios médicos (`health_ar`), veterinarias (`vet_ar`), inmobiliarias (`real_estate_ar`) y otros rubros manteniendo **un solo frontend y un solo backend**:

### Etiquetas dinámicas por `verticalId` (sin textos genéricos fríos)
- La UI y las validaciones de `panel.ts` leen las etiquetas y opciones desde el diccionario de la plantilla del tenant (`verticalId`) y `tenant.intakeFields` (ej.: `legal_ar` muestra *"Estudio Jurídico / Áreas legales"*; `health_ar` muestra *"Consultorio / Especialidades médicas"*; `vet_ar` muestra *"Veterinaria / Servicios veterinarios"*).

### 6 Bloques Universales de Configuración ("Skills" en Firestore, nunca archivos en código)
1. **Identidad y Ubicación:** nombre comercial, dirección física, modalidad (presencial / online / a domicilio) y zona de cobertura.
2. **Servicios / Especialidades aceptadas:** lista dinámica editable derivada del `verticalId` (el resto se descarta cortésmente).
3. **Costos, Pagos y Coberturas:** `pricingPolicyMessage` (ya implementado) + medios de pago y obras sociales/prepagas/seguros aceptados.
4. **Reglas de Agenda:** días laborales (incl. sábados), franja horaria, duración del turno, buffer, modo (`pre_booking` / `direct`), selector de calendario destino + calendarios de disponibilidad, y política de cancelación.
5. **Preguntas Frecuentes Acotadas (FAQs):** 5 a 10 pares estructurados `Tema → Respuesta` (ej. documentación a traer, estacionamiento, guardias).
6. **Urgencias y Derivación:** criterios de alerta inmediata al WhatsApp interno y distinción entre `[URGENTE]` y `[DERIVACIÓN]`.

*Invariante de seguridad:* los guardrails profesionales y el aviso de privacidad (Ley 25.326) siguen siendo **no editables** por el tenant y definidos por plantilla de rubro.

## 7. Backlog V1B / V2 — Gestión Humana y Audios en Chats Pausados
Detectado en pruebas reales de V1A cuando un contacto envía audios o mensajes mientras el bot está pausado (`mode: HUMAN` / `HANDOFF_HUMAN`):
1. **Transcripción visible y/o reproductor de audio en el panel:** guardar y mostrar el texto transcripto de cada nota de voz (incluso en chats pausados) en lugar del marcador crudo `[AUDIO:<id>]`.
2. **Respuesta manual desde el panel (`POST /api/conversations/:id/reply`):** permitir al equipo responder directamente desde el panel web sin salir de la pantalla (con ventana de 24 hs de Meta / plantillas aprobadas).
3. **Notificación de mensaje nuevo en chat pausado:** alertar al estudio (badge en panel / mail / plantilla WhatsApp) cuando entra un mensaje nuevo en una conversación tomada por humano, para que ningún audio o mensaje quede sin atender.
4. **Cierre y recordatorio de chats pausados:** filtro/aviso en panel para chats pausados hace >7 días y opción configurable por tenant de auto-reactivación tras inactividad prolongada (ej. 14–30 días) o modelo de múltiples casos/tickets por contacto.
5. **Reprogramación y cancelación autogestionada en Calendar:** permitir que el bot cancele/mueva el evento existente en Google Calendar usando `googleEventId` y ofrezca 3 horarios nuevos por WhatsApp sin pausar el chat ni requerir intervención manual del estudio.
6. **Bloque de contexto/FAQs editable en Configuración + áreas personalizables por tenant:** agregar en `SettingsPage` un campo opcional acotado (máx. 1.500 caracteres, subordinado siempre a los guardrails fijos y a la FSM) para dirección, modalidad presencial/Zoom, coberturas y preguntas frecuentes, más la capacidad de agregar/quitar áreas propias por tenant sincronizadas entre `intakeFields` y `rules`.

## 8. Especificación Vertical Salud Mental — Consultorio Ambulatorio (Caso Referencia V2)
Flujo validado sobre operación real de consultorio ambulatorio de psiquiatría (atención particular por turnos programados, sin urgencias):
1. **Mensaje de bienvenida fijo configurable (`welcomeMessage`):** informa en el primer turno modalidad particular (sin obras sociales), valor de consulta, dirección física, modalidad presencial/virtual y solicita el motivo breve.
2. **Guardrail clínico determinístico (no editable):** prohibición estricta de diagnósticos, indicaciones o ajustes de medicación. Ante señales de crisis, urgencia psiquiátrica o riesgo de autolesión, responde con mensaje fijo de derivación a emergencias (**107 / 911 / 0800-345-1435** y guardia más cercana) sin ofrecer turnos ni prometer llamada inmediata.
3. **Filtros del consultorio:** edad mínima configurable (ej. `>= 11 años`), descarte cortés de carpetas médicas psiquiátricas y servicios no trabajados, más mensaje configurable sin turnos (`noSlotsMessage`) que deriva automáticamente el contacto a colegas de confianza cuando Google Calendar devuelve 0 huecos.
4. **Seña por alias + comprobantes + confirmación en 1 clic:**
   - Pre-reserva en Google Calendar (`[PRE-RESERVA]`) + envío automático de alias, monto y plazo de seña.
   - Soporte de recepción de **imágenes y PDFs** en `whatsapp.ts` (acuse de recibo automático al paciente + visualización/reenvío del comprobante — reutilizable para telegramas/estudios en otros rubros).
   - Botones en panel **`Confirmar seña`** (actualiza evento Calendar a `[CONFIRMADO]` + WhatsApp al paciente) y **`Liberar turno`** (elimina la `[PRE-RESERVA]` en Calendar), usando **plantilla Utility aprobada de Meta** para garantizar entrega incluso pasadas 24 hs.
   - *Regla de seguridad:* nunca confirmar pagos automáticamente por lectura IA de capturas; la validación es siempre contra banco (1 clic manual) o webhook real de pasarela (ej. Mercado Pago en V2+).
