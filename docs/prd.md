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
- **E1 — API del Panel:** endpoints autenticados (`GET/PATCH /api/tenant`, `GET /api/conversations`, `POST pause/resume`).
- **E2 — Frontend React 18:** Auth + Layout (`E2-S1`), Settings + OAuth Calendar (`E2-S2`), Leads/Chats + Pausar Bot (`E2-S3`).
- **E3 — Infraestructura Terraform `dev`:** módulos GCP en `southamerica-east1` (`E3-S1`).
