import crypto from 'node:crypto';
import { createLegalArTenantConfig, type AgentTurnOutput, type OfferedSlot } from '@agente/shared';
import { describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../../config/env.js';
import type { AiGateway } from '../../gateways/ai.gateway.js';
import { InMemoryCalendarGateway } from '../../gateways/calendar.gateway.js';
import { InMemoryTasksGateway } from '../../gateways/tasks.gateway.js';
import { InMemoryWhatsAppGateway } from '../../gateways/whatsapp.gateway.js';
import { InMemoryAgentStore } from '../../repositories/memory.repository.js';
import { buildServer } from '../../server.js';

const APP_SECRET = 'test-meta-secret';
const VERIFY_TOKEN = 'test-verify-token';
const PHONE_NUMBER_ID = '1029384756';

function signPayload(bodyStr: string): string {
  const hex = crypto.createHmac('sha256', APP_SECRET).update(bodyStr).digest('hex');
  return `sha256=${hex}`;
}

function makeMetaTextPayload(wamid: string, from: string, body: string) {
  return {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: PHONE_NUMBER_ID },
              messages: [
                {
                  id: wamid,
                  from,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: 'text',
                  text: { body },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

function makeMetaButtonPayload(wamid: string, from: string, buttonId: string, title: string) {
  return {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: PHONE_NUMBER_ID },
              messages: [
                {
                  id: wamid,
                  from,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: 'interactive',
                  interactive: {
                    type: 'button_reply',
                    button_reply: { id: buttonId, title },
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

describe('WhatsApp Webhook + OIDC Worker (Integración)', () => {
  const sampleSlots: OfferedSlot[] = [
    {
      slotId: 'slot_1',
      label: 'Mié 09/12 10:00',
      startIso: '2026-12-09T10:00:00-03:00',
      endIso: '2026-12-09T10:30:00-03:00',
    },
  ];

  function setup(aiResponse: AgentTurnOutput) {
    const env = loadEnv({
      NODE_ENV: 'test',
      SERVICE_ROLE: 'all',
      WHATSAPP_APP_SECRET: APP_SECRET,
      WHATSAPP_VERIFY_TOKEN: VERIFY_TOKEN,
    });
    const store = new InMemoryAgentStore();
    const tenant = createLegalArTenantConfig({
      tenantId: 'estudio_lopez',
      displayName: 'Estudio López',
      acceptedAreas: ['laboral'],
    });
    store.seedTenant(tenant, PHONE_NUMBER_ID);

    const tasks = new InMemoryTasksGateway();
    const whatsapp = new InMemoryWhatsAppGateway();
    const analyzeTurn = vi.fn(async () => aiResponse);
    const ai: AiGateway = { analyzeTurn };

    const getAvailableSlots = vi.fn(async () => sampleSlots);
    const app = buildServer({
      env,
      store,
      tasks,
      ai,
      whatsapp,
      getAvailableSlots,
    });

    return { app, store, tasks, whatsapp, analyzeTurn, getAvailableSlots };
  }

  it('valida el challenge GET /webhooks/whatsapp y rechaza token inválido', async () => {
    const { app } = setup({
      extractedFields: {},
      intent: 'other',
      selectedSlotId: null,
      replyText: 'Hola',
    });

    const okRes = await app.inject({
      method: 'GET',
      url: `/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=abc123`,
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.body).toBe('abc123');

    const badRes = await app.inject({
      method: 'GET',
      url: '/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc123',
    });
    expect(badRes.statusCode).toBe(403);
  });

  it('rechaza POST /webhooks/whatsapp con firma HMAC inválida', async () => {
    const { app } = setup({
      extractedFields: {},
      intent: 'other',
      selectedSlotId: null,
      replyText: 'Hola',
    });

    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': 'sha256=invalida',
      },
      payload: JSON.stringify(makeMetaTextPayload('wamid.1', '5491112345678', 'Hola')),
    });

    expect(res.statusCode).toBe(401);
  });

  it('soporta idempotencia por wamid, debounce de ráfagas y confirmación por botón sin llamar al LLM', async () => {
    const { app, tasks, whatsapp, analyzeTurn } = setup({
      extractedFields: {
        practiceArea: 'laboral',
        jurisdiction: 'CABA',
        urgency: 'normal',
        summary: 'Despido sin causa',
        fullName: 'María Gómez',
      },
      intent: 'provide_info',
      selectedSlotId: null,
      replyText: 'Gracias.',
    });

    // Mensaje 1
    const body1 = JSON.stringify(makeMetaTextPayload('wamid.1', '5491112345678', 'Hola, me despidieron'));
    const r1 = await app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signPayload(body1) },
      payload: body1,
    });
    expect(r1.statusCode).toBe(200);

    // Reintento duplicado del mismo wamid.1 -> debe ignorarse (no encola nueva tarea)
    const r1Dup = await app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signPayload(body1) },
      payload: body1,
    });
    expect(r1Dup.statusCode).toBe(200);
    expect(tasks.enqueued).toHaveLength(1);

    // Mensaje 2 en ráfaga -> incrementa debounceVersion a 2
    const body2 = JSON.stringify(
      makeMetaTextPayload('wamid.2', '5491112345678', 'Fue en CABA, soy María Gómez'),
    );
    await app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signPayload(body2) },
      payload: body2,
    });
    expect(tasks.enqueued).toHaveLength(2);
    expect(tasks.enqueued[1]?.expectedDebounceVersion).toBe(2);

    // Worker recibe tarea obsoleta (v1) -> skipped
    const staleRes = await app.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: tasks.enqueued[0],
    });
    expect(staleRes.statusCode).toBe(200);
    expect(staleRes.json()).toEqual({ status: 'skipped', reason: 'STALE_VERSION' });
    expect(analyzeTurn).toHaveBeenCalledTimes(0);

    // Worker recibe tarea vigente (v2) -> procesa ambos mensajes en 1 llamada y ofrece botones
    const liveRes = await app.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: tasks.enqueued[1],
    });
    expect(liveRes.statusCode).toBe(200);
    expect(liveRes.json()).toEqual({
      status: 'processed',
      nextState: 'OFFERING_SLOTS',
      sideEffect: 'NONE',
    });
    expect(analyzeTurn).toHaveBeenCalledTimes(1);
    expect(whatsapp.sent).toHaveLength(1);
    expect(whatsapp.sent[0]?.buttons?.[0]?.id).toBe('slot_1');

    // Usuario toca botón slot_1 -> Worker confirma BOOKED sin llamar de nuevo a Vertex AI
    const btnBody = JSON.stringify(
      makeMetaButtonPayload('wamid.3', '5491112345678', 'slot_1', 'Mié 09/12 10:00'),
    );
    await app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signPayload(btnBody) },
      payload: btnBody,
    });
    const lastTask = tasks.enqueued[tasks.enqueued.length - 1];
    const bookRes = await app.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: lastTask,
    });
    expect(bookRes.statusCode).toBe(200);
    expect(bookRes.json()).toEqual({
      status: 'processed',
      nextState: 'BOOKED',
      sideEffect: 'CREATE_BOOKING',
    });
    expect(analyzeTurn).toHaveBeenCalledTimes(1); // Atajo determinístico: 0 llamadas extra al LLM
  });

  it('reabre automáticamente una conversación CLOSED ante una nueva consulta sin pisar conversaciones HUMAN', async () => {
    const { store } = setup({
      extractedFields: {},
      intent: 'other',
      selectedSlotId: null,
      replyText: 'ok',
    });

    const nowIso = '2026-12-09T08:00:00-03:00';
    await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491155555555',
      contactPhoneE164: '+5491155555555',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.r1',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Consulta comercial',
        processed: true,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    // Simular cierre por descarte
    const closedConv = store.conversations.get('estudio_lopez::wa_5491155555555')!;
    store.conversations.set('estudio_lopez::wa_5491155555555', {
      ...closedConv,
      mode: 'CLOSED',
      fsmState: 'DISQUALIFIED',
      collectedData: { fullName: 'Andrés Cejas', practiceArea: 'comercial' },
    });

    // Llega una nueva consulta del mismo número -> debe reabrir en BOT + INTAKE conservando fullName
    const reopened = await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491155555555',
      contactPhoneE164: '+5491155555555',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.r2',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Ahora consulto por un divorcio',
        processed: false,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    expect(reopened.conversation.mode).toBe('BOT');
    expect(reopened.conversation.fsmState).toBe('INTAKE');
    expect(reopened.conversation.collectedData).toEqual({ fullName: 'Andrés Cejas' });
  });

  it('responde cordialmente a "gracias" tras BOOKED sin reabrir consulta ni llamar al LLM', async () => {
    const { app, store, whatsapp, analyzeTurn } = setup({
      extractedFields: {},
      intent: 'other',
      selectedSlotId: null,
      replyText: 'no debería usarse',
    });

    const nowIso = '2026-12-09T08:05:00-03:00';
    await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491166666666',
      contactPhoneE164: '+5491166666666',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.g1',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Consulta inicial',
        processed: true,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const bookedConv = store.conversations.get('estudio_lopez::wa_5491166666666')!;
    store.conversations.set('estudio_lopez::wa_5491166666666', {
      ...bookedConv,
      mode: 'CLOSED',
      fsmState: 'BOOKED',
      collectedData: { fullName: 'Andrés Cejas' },
    });

    const saved = await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491166666666',
      contactPhoneE164: '+5491166666666',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.g2',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'gracias',
        processed: false,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const res = await app.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: {
        tenantId: 'estudio_lopez',
        conversationId: 'wa_5491166666666',
        phoneNumberId: PHONE_NUMBER_ID,
        expectedDebounceVersion: saved.conversation.debounceVersion,
      },
    });

    expect(res.statusCode).toBe(200);
    expect(analyzeTurn).toHaveBeenCalledTimes(0);
    expect(whatsapp.sent[0]?.body).toContain('De nada');
    const after = store.conversations.get('estudio_lopez::wa_5491166666666')!;
    expect(after.mode).toBe('CLOSED');
    expect(after.fsmState).toBe('BOOKED');
    expect(after.collectedData.fullName).toBe('Andrés Cejas');
  });

  it('no reabre INTAKE si el usuario toca un botón viejo tras BOOKED', async () => {
    const { app, store, whatsapp, analyzeTurn } = setup({
      extractedFields: {},
      intent: 'other',
      selectedSlotId: null,
      replyText: 'no debería usarse',
    });

    const nowIso = '2026-12-09T16:00:00-03:00';
    await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491177777777',
      contactPhoneE164: '+5491177777777',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.b1',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Consulta inicial',
        processed: true,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const bookedConv = store.conversations.get('estudio_lopez::wa_5491177777777')!;
    store.conversations.set('estudio_lopez::wa_5491177777777', {
      ...bookedConv,
      mode: 'CLOSED',
      fsmState: 'BOOKED',
      collectedData: { fullName: 'Andrés Cejas' },
    });

    const saved = await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491177777777',
      contactPhoneE164: '+5491177777777',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.b2',
        direction: 'IN',
        sender: 'LEAD',
        type: 'INTERACTIVE',
        content: '[BUTTON:slot_2] Mié 09/12 17:15',
        processed: false,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const res = await app.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: {
        tenantId: 'estudio_lopez',
        conversationId: 'wa_5491177777777',
        phoneNumberId: PHONE_NUMBER_ID,
        expectedDebounceVersion: saved.conversation.debounceVersion,
      },
    });

    expect(res.statusCode).toBe(200);
    expect(analyzeTurn).toHaveBeenCalledTimes(0);
    expect(whatsapp.sent[0]?.body).toContain('ya no está activo');
    expect(store.conversations.get('estudio_lopez::wa_5491177777777')?.fsmState).toBe('BOOKED');
  });

  it('deriva a HANDOFF_HUMAN sin repetir preguntas si el cliente pide reprogramar tras BOOKED', async () => {
    const { app, store, whatsapp, analyzeTurn } = setup({
      extractedFields: {},
      intent: 'other',
      selectedSlotId: null,
      replyText: 'no debería usarse',
    });

    const nowIso = '2026-12-09T16:05:00-03:00';
    await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491188888888',
      contactPhoneE164: '+5491188888888',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.rc1',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Consulta inicial',
        processed: true,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const bookedConv = store.conversations.get('estudio_lopez::wa_5491188888888')!;
    store.conversations.set('estudio_lopez::wa_5491188888888', {
      ...bookedConv,
      mode: 'CLOSED',
      fsmState: 'BOOKED',
      collectedData: { fullName: 'Andrés Cejas', practiceArea: 'familia' },
      bookedSlot: sampleSlots[0]!,
    });

    const saved = await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491188888888',
      contactPhoneE164: '+5491188888888',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.rc2',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Perdón, al final no puedo ese día, quiero cambiar el horario',
        processed: false,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const res = await app.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: {
        tenantId: 'estudio_lopez',
        conversationId: 'wa_5491188888888',
        phoneNumberId: PHONE_NUMBER_ID,
        expectedDebounceVersion: saved.conversation.debounceVersion,
      },
    });

    expect(res.statusCode).toBe(200);
    expect(analyzeTurn).toHaveBeenCalledTimes(0);
    expect(whatsapp.sent[0]?.body).toContain('reprogramar o cancelar');
    expect(whatsapp.sent[0]?.body).toContain('Andrés');
    const after = store.conversations.get('estudio_lopez::wa_5491188888888')!;
    expect(after.mode).toBe('HUMAN');
    expect(after.fsmState).toBe('HANDOFF_HUMAN');
    expect(after.collectedData.fullName).toBe('Andrés Cejas');
  });

  it('evita lost update: preserva debounceVersion si llega un mensaje nuevo mientras corre Gemini', async () => {
    const { store } = setup({
      extractedFields: {},
      intent: 'provide_info',
      selectedSlotId: null,
      replyText: 'ok',
    });

    const nowIso = '2026-12-09T16:25:00-03:00';
    // 1. Entra mensaje 1 ("Andrés Cejas") -> debounceVersion = 1
    const s1 = await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491199990000',
      contactPhoneE164: '+5491199990000',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.lu1',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Andrés Cejas',
        processed: false,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    // 2. Worker adquiere lock con foto vieja (debounceVersion = 1)
    const lock1 = await store.acquireProcessingLock({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491199990000',
      expectedDebounceVersion: s1.conversation.debounceVersion,
      leaseSeconds: 45,
      nowIso,
    });
    expect(lock1.acquired).toBe(true);
    if (!lock1.acquired) return;

    // 3. Mientras Gemini corre, entra mensaje 2 ("Motivo divorcio") -> debounceVersion sube a 2
    const s2 = await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491199990000',
      contactPhoneE164: '+5491199990000',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.lu2',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Motivo divorcio',
        processed: false,
        createdAtIso: nowIso,
      },
      nowIso,
    });
    expect(s2.conversation.debounceVersion).toBe(2);

    // 4. Worker commitea resultado del turno 1 (cuya foto tenía debounceVersion = 1)
    await store.commitTurnResult({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491199990000',
      nextConversation: {
        ...lock1.conversation,
        collectedData: { fullName: 'Andrés Cejas' },
      },
      processedMessageIds: ['wamid.lu1'],
      outboundMessage: {
        messageId: 'out.lu1',
        direction: 'OUT',
        sender: 'BOT',
        type: 'TEXT',
        content: 'Mucho gusto, Andrés.',
        processed: true,
        createdAtIso: nowIso,
      },
      auditEvent: { type: 'FSM_INTAKE', detail: {}, createdAtIso: nowIso },
    });

    // 5. La tarea del mensaje 2 (expectedDebounceVersion = 2) DEBE adquirir lock y procesar "Motivo divorcio"
    const lock2 = await store.acquireProcessingLock({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491199990000',
      expectedDebounceVersion: 2,
      leaseSeconds: 45,
      nowIso,
    });
    expect(lock2.acquired).toBe(true);
    if (lock2.acquired) {
      expect(lock2.pendingMessages.map((m) => m.content)).toEqual(['Motivo divorcio']);
    }
  });

  it('no consulta Google Calendar en turnos incompletos o urgentes, y sí lo consulta cuando el lead califica', async () => {
    // 1. Turno incompleto ("Hola") -> 0 llamadas a Calendar
    const ctx1 = setup({
      extractedFields: { fullName: 'Andrés' },
      intent: 'greeting',
      selectedSlotId: null,
      replyText: '¡Hola Andrés! ¿En qué área legal podemos ayudarte?',
    });
    const nowIso = '2026-12-12T10:00:00-03:00';
    const s1 = await ctx1.store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491100001111',
      contactPhoneE164: '+5491100001111',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.cal1',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Hola',
        processed: false,
        createdAtIso: nowIso,
      },
      nowIso,
    });
    const res1 = await ctx1.app.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: {
        tenantId: 'estudio_lopez',
        conversationId: 'wa_5491100001111',
        phoneNumberId: PHONE_NUMBER_ID,
        expectedDebounceVersion: s1.conversation.debounceVersion,
      },
    });
    expect(res1.statusCode).toBe(200);
    expect(res1.json().nextState).toBe('INTAKE');
    expect(ctx1.getAvailableSlots).toHaveBeenCalledTimes(0);

    // 2. Turno urgente -> 0 llamadas a Calendar
    const ctx2 = setup({
      extractedFields: {
        fullName: 'Andrés',
        practiceArea: 'laboral',
        urgency: 'alta',
        summary: 'Despido con intimación vence hoy',
        jurisdiction: 'Córdoba',
      },
      intent: 'provide_info',
      selectedSlotId: null,
      replyText: 'ok',
    });
    const s2 = await ctx2.store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491100002222',
      contactPhoneE164: '+5491100002222',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.cal2',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Urgente me vence el plazo hoy',
        processed: false,
        createdAtIso: nowIso,
      },
      nowIso,
    });
    const res2 = await ctx2.app.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: {
        tenantId: 'estudio_lopez',
        conversationId: 'wa_5491100002222',
        phoneNumberId: PHONE_NUMBER_ID,
        expectedDebounceVersion: s2.conversation.debounceVersion,
      },
    });
    expect(res2.statusCode).toBe(200);
    expect(res2.json().nextState).toBe('HANDOFF_HUMAN');
    expect(ctx2.getAvailableSlots).toHaveBeenCalledTimes(0);

    // 3. Lead completo y calificado -> exactamente 1 llamada a Calendar y pasa a OFFERING_SLOTS
    const ctx3 = setup({
      extractedFields: {
        fullName: 'Andrés',
        practiceArea: 'laboral',
        urgency: 'normal',
        summary: 'Despido sin causa hace 2 semanas',
        jurisdiction: 'Córdoba Capital',
      },
      intent: 'provide_info',
      selectedSlotId: null,
      replyText: 'ok',
    });
    const s3 = await ctx3.store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491100003333',
      contactPhoneE164: '+5491100003333',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.cal3',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Soy Andrés, me despidieron sin causa en Córdoba Capital, no es urgente',
        processed: false,
        createdAtIso: nowIso,
      },
      nowIso,
    });
    const res3 = await ctx3.app.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: {
        tenantId: 'estudio_lopez',
        conversationId: 'wa_5491100003333',
        phoneNumberId: PHONE_NUMBER_ID,
        expectedDebounceVersion: s3.conversation.debounceVersion,
      },
    });
    expect(res3.statusCode).toBe(200);
    expect(res3.json().nextState).toBe('OFFERING_SLOTS');
    expect(ctx3.getAvailableSlots).toHaveBeenCalledTimes(1);
  });

  it('deriva a HANDOFF_HUMAN si tras BOOKED el cliente dice "Perdón me equivoqué"', async () => {
    const { app, store, whatsapp, analyzeTurn } = setup({
      extractedFields: {},
      intent: 'off_topic',
      selectedSlotId: null,
      replyText: 'no debería usarse',
    });

    const nowIso = '2026-12-19T08:41:00-03:00';
    await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491199990001',
      contactPhoneE164: '+5491199990001',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.err1',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Consulta inicial',
        processed: true,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const bookedConv = store.conversations.get('estudio_lopez::wa_5491199990001')!;
    store.conversations.set('estudio_lopez::wa_5491199990001', {
      ...bookedConv,
      mode: 'CLOSED',
      fsmState: 'BOOKED',
      collectedData: { fullName: 'Andrés Cejas', practiceArea: 'laboral' },
      bookedSlot: sampleSlots[0]!,
    });

    const saved = await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491199990001',
      contactPhoneE164: '+5491199990001',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.err2',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Perdón me equivoqué',
        processed: false,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const res = await app.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: {
        tenantId: 'estudio_lopez',
        conversationId: 'wa_5491199990001',
        phoneNumberId: PHONE_NUMBER_ID,
        expectedDebounceVersion: saved.conversation.debounceVersion,
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().nextState).toBe('HANDOFF_HUMAN');
    expect(analyzeTurn).toHaveBeenCalledTimes(0);
    expect(whatsapp.sent[0]?.body).toContain('reprogramar o cancelar');
  });

  it('responde cordialmente a "Gracias" tras CANCELLED sin llamar al LLM', async () => {
    const { app, store, whatsapp, analyzeTurn } = setup({
      extractedFields: {},
      intent: 'off_topic',
      selectedSlotId: null,
      replyText: 'no debería usarse',
    });

    const nowIso = '2026-12-19T08:42:00-03:00';
    await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491199990002',
      contactPhoneE164: '+5491199990002',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.can1',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Necesito cancelar',
        processed: true,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const conv = store.conversations.get('estudio_lopez::wa_5491199990002')!;
    store.conversations.set('estudio_lopez::wa_5491199990002', {
      ...conv,
      mode: 'CLOSED',
      fsmState: 'CANCELLED',
      collectedData: { fullName: 'Andrés Cejas' },
    });

    const saved = await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491199990002',
      contactPhoneE164: '+5491199990002',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.can2',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Gracias',
        processed: false,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const res = await app.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: {
        tenantId: 'estudio_lopez',
        conversationId: 'wa_5491199990002',
        phoneNumberId: PHONE_NUMBER_ID,
        expectedDebounceVersion: saved.conversation.debounceVersion,
      },
    });

    expect(res.statusCode).toBe(200);
    expect(analyzeTurn).toHaveBeenCalledTimes(0);
    expect(whatsapp.sent[0]?.body).toContain('De nada, Andrés');
    expect(store.conversations.get('estudio_lopez::wa_5491199990002')?.fsmState).toBe('CANCELLED');
  });

  it('ofrece nuevos horarios sin llamar al LLM si en OFFERING_SLOTS el cliente escribe "Otros"', async () => {
    const { app, store, whatsapp, analyzeTurn, getAvailableSlots } = setup({
      extractedFields: {},
      intent: 'other',
      selectedSlotId: null,
      replyText: 'no debería usarse',
    });

    const nextSlots: OfferedSlot[] = [
      {
        slotId: 'slot_4',
        label: 'Mar 15/12 - 10:00',
        startIso: '2026-12-15T10:00:00-03:00',
        endIso: '2026-12-15T10:30:00-03:00',
      },
    ];
    getAvailableSlots.mockResolvedValueOnce(nextSlots);

    const nowIso = '2026-12-19T17:15:00-03:00';
    await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491199990003',
      contactPhoneE164: '+5491199990003',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.oth1',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Consulta laboral',
        processed: true,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const conv = store.conversations.get('estudio_lopez::wa_5491199990003')!;
    store.conversations.set('estudio_lopez::wa_5491199990003', {
      ...conv,
      mode: 'BOT',
      fsmState: 'OFFERING_SLOTS',
      offeredSlots: sampleSlots,
      collectedData: { fullName: 'Andrés Cejas', practiceArea: 'laboral' },
    });

    const saved = await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491199990003',
      contactPhoneE164: '+5491199990003',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.oth2',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Otros',
        processed: false,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const res = await app.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: {
        tenantId: 'estudio_lopez',
        conversationId: 'wa_5491199990003',
        phoneNumberId: PHONE_NUMBER_ID,
        expectedDebounceVersion: saved.conversation.debounceVersion,
      },
    });

    expect(res.statusCode).toBe(200);
    expect(analyzeTurn).toHaveBeenCalledTimes(0);
    expect(whatsapp.sent[0]?.body).toContain('otros horarios disponibles');
    expect(store.conversations.get('estudio_lopez::wa_5491199990003')?.offeredSlots).toEqual(nextSlots);
  });

  it('deriva a HANDOFF_HUMAN si tras BOOKED llega una nota de voz pidiendo cancelar', async () => {
    const { app, store, whatsapp, analyzeTurn } = setup({
      extractedFields: {},
      intent: 'cancel_or_exit',
      selectedSlotId: null,
      replyText: 'no debería usarse',
    });

    const nowIso = '2026-12-19T17:24:00-03:00';
    await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491199990004',
      contactPhoneE164: '+5491199990004',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.aud1',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Consulta laboral',
        processed: true,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const conv = store.conversations.get('estudio_lopez::wa_5491199990004')!;
    store.conversations.set('estudio_lopez::wa_5491199990004', {
      ...conv,
      mode: 'CLOSED',
      fsmState: 'BOOKED',
      collectedData: { fullName: 'Andrés Cejas', practiceArea: 'laboral' },
      bookedSlot: sampleSlots[0]!,
    });

    const saved = await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491199990004',
      contactPhoneE164: '+5491199990004',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.aud2',
        direction: 'IN',
        sender: 'LEAD',
        type: 'AUDIO',
        content: '[AUDIO:media_cancel_1]',
        processed: false,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const res = await app.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: {
        tenantId: 'estudio_lopez',
        conversationId: 'wa_5491199990004',
        phoneNumberId: PHONE_NUMBER_ID,
        expectedDebounceVersion: saved.conversation.debounceVersion,
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().nextState).toBe('HANDOFF_HUMAN');
    expect(analyzeTurn).toHaveBeenCalledTimes(1);
    expect(whatsapp.sent[0]?.body).toContain('reprogramar o cancelar');
  });

  it('responde cordialmente si tras CANCELLED llega una nota de voz de despedida', async () => {
    const { app, store, whatsapp } = setup({
      extractedFields: {},
      intent: 'cancel_or_exit',
      selectedSlotId: null,
      replyText: 'no debería usarse',
    });

    const nowIso = '2026-12-19T17:25:00-03:00';
    await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491199990005',
      contactPhoneE164: '+5491199990005',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.aud3',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Cancelar',
        processed: true,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const conv = store.conversations.get('estudio_lopez::wa_5491199990005')!;
    store.conversations.set('estudio_lopez::wa_5491199990005', {
      ...conv,
      mode: 'CLOSED',
      fsmState: 'CANCELLED',
      collectedData: { fullName: 'Andrés Cejas' },
    });

    const saved = await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491199990005',
      contactPhoneE164: '+5491199990005',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.aud4',
        direction: 'IN',
        sender: 'LEAD',
        type: 'AUDIO',
        content: '[AUDIO:media_bye_1]',
        processed: false,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const res = await app.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: {
        tenantId: 'estudio_lopez',
        conversationId: 'wa_5491199990005',
        phoneNumberId: PHONE_NUMBER_ID,
        expectedDebounceVersion: saved.conversation.debounceVersion,
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().nextState).toBe('CANCELLED');
    expect(whatsapp.sent[0]?.body).toContain('De nada, Andrés');
  });

  it('deriva a HANDOFF_HUMAN si en BOOKED un audio pide más horarios aunque el LLM devuelva provide_info prometiendo horarios', async () => {
    const { app, store, whatsapp } = setup({
      extractedFields: {},
      intent: 'provide_info',
      selectedSlotId: null,
      replyText: 'Entendido, Carlos. Enseguida le muestro otros horarios disponibles para que podamos coordinar la consulta.',
    });

    const nowIso = '2026-12-19T17:44:00-03:00';
    await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491199990006',
      contactPhoneE164: '+5491199990006',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.aud5',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Consulta laboral',
        processed: true,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const conv = store.conversations.get('estudio_lopez::wa_5491199990006')!;
    store.conversations.set('estudio_lopez::wa_5491199990006', {
      ...conv,
      mode: 'CLOSED',
      fsmState: 'BOOKED',
      collectedData: { fullName: 'Carlos Carranza', practiceArea: 'laboral' },
      bookedSlot: sampleSlots[0]!,
    });

    const saved = await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491199990006',
      contactPhoneE164: '+5491199990006',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.aud6',
        direction: 'IN',
        sender: 'LEAD',
        type: 'AUDIO',
        content: '[AUDIO:media_resched_1]',
        processed: false,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const res = await app.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: {
        tenantId: 'estudio_lopez',
        conversationId: 'wa_5491199990006',
        phoneNumberId: PHONE_NUMBER_ID,
        expectedDebounceVersion: saved.conversation.debounceVersion,
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().nextState).toBe('HANDOFF_HUMAN');
    expect(whatsapp.sent[0]?.body).toContain('reprogramar o cancelar');
  });

  it('deriva a HANDOFF_HUMAN sin devolver 500 si Google Calendar falla con invalid_grant al consultar horarios', async () => {
    const nowIso = '2026-12-27T09:19:00-03:00';
    const env = loadEnv({
      NODE_ENV: 'test',
      SERVICE_ROLE: 'all',
      WHATSAPP_APP_SECRET: APP_SECRET,
      WHATSAPP_VERIFY_TOKEN: VERIFY_TOKEN,
    });
    const store = new InMemoryAgentStore();
    const tenant = createLegalArTenantConfig({
      tenantId: 'estudio_lopez',
      displayName: 'Estudio López',
      acceptedAreas: ['laboral', 'familia'],
    });
    store.seedTenant(tenant, PHONE_NUMBER_ID);
    await store.saveCalendarCredentials('estudio_lopez', {
      refreshToken: 'expired_token',
      calendarId: 'primary',
    });

    const tasks = new InMemoryTasksGateway();
    const whatsapp = new InMemoryWhatsAppGateway();
    const calendar = new InMemoryCalendarGateway();
    vi.spyOn(calendar, 'getBusyIntervals').mockRejectedValueOnce(new Error('invalid_grant'));

    const ai: AiGateway = {
      analyzeTurn: vi.fn(async () => ({
        extractedFields: {
          fullName: 'Romina',
          practiceArea: 'familia',
          urgency: 'normal',
          summary: 'Divorcio',
          jurisdiction: 'Córdoba',
        },
        intent: 'provide_info' as const,
        selectedSlotId: null,
        replyText: 'ok',
      })),
    };

    const realCalApp = buildServer({ env, store, tasks, ai, whatsapp, calendar });

    const savedReal = await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_lopez',
      conversationId: 'wa_5491199990008',
      contactPhoneE164: '+5491199990008',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.calerr2',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Soy Romina de Córdoba, divorcio, normal',
        processed: false,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const res = await realCalApp.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: {
        tenantId: 'estudio_lopez',
        conversationId: 'wa_5491199990008',
        phoneNumberId: PHONE_NUMBER_ID,
        expectedDebounceVersion: savedReal.conversation.debounceVersion,
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().nextState).toBe('HANDOFF_HUMAN');
    expect(whatsapp.sent[0]?.body).toContain('derivamos tu ficha al estudio');
  });
});
