import { createLegalArTenantConfig } from '@agente/shared';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../config/env.js';
import type { AiGateway } from '../../gateways/ai.gateway.js';
import { InMemoryTasksGateway } from '../../gateways/tasks.gateway.js';
import { InMemoryWhatsAppGateway } from '../../gateways/whatsapp.gateway.js';
import type { TokenVerifier } from '../../middleware/auth.js';
import { InMemoryAgentStore } from '../../repositories/memory.repository.js';
import { buildServer } from '../../server.js';

describe('API del Panel (E1-S1: Auth, Settings, Conversaciones, Pausar Bot y Aislamiento)', () => {
  function setup() {
    const env = loadEnv({ NODE_ENV: 'test', SERVICE_ROLE: 'api' });
    const store = new InMemoryAgentStore();

    store.seedTenant(
      createLegalArTenantConfig({
        tenantId: 'estudio_a',
        displayName: 'Estudio A',
        acceptedAreas: ['laboral'],
      }),
      'phone_a',
    );
    store.seedTenant(
      createLegalArTenantConfig({
        tenantId: 'estudio_b',
        displayName: 'Estudio B',
        acceptedAreas: ['familia'],
      }),
      'phone_b',
    );

    const tokenVerifier: TokenVerifier = {
      verifyIdToken: async (token) => {
        if (token === 'jwt-a') return { uid: 'ua', tenantId: 'estudio_a', role: 'admin' };
        if (token === 'jwt-b') return { uid: 'ub', tenantId: 'estudio_b', role: 'admin' };
        throw new Error('invalid');
      },
    };

    const ai: AiGateway = {
      analyzeTurn: async () => ({
        extractedFields: {},
        intent: 'other',
        selectedSlotId: null,
        replyText: 'ok',
      }),
    };

    const app = buildServer({
      env,
      store,
      tasks: new InMemoryTasksGateway(),
      ai,
      whatsapp: new InMemoryWhatsAppGateway(),
      tokenVerifier,
    });

    return { app, store };
  }

  it('rechaza sin JWT (401) y permite leer/actualizar solo campos permitidos del tenant', async () => {
    const { app } = setup();

    const noAuth = await app.inject({ method: 'GET', url: '/api/tenant' });
    expect(noAuth.statusCode).toBe(401);

    const getRes = await app.inject({
      method: 'GET',
      url: '/api/tenant',
      headers: { authorization: 'Bearer jwt-a' },
    });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.json().calendarConnected).toBe(false);
    expect(getRes.json().tenant.displayName).toBe('Estudio A');

    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/tenant',
      headers: { authorization: 'Bearer jwt-a' },
      payload: {
        displayName: 'Estudio A Renovado',
        bookingMode: 'direct',
        acceptedAreas: ['laboral', 'sucesiones'],
      },
    });
    expect(patchRes.statusCode).toBe(200);
    const updated = patchRes.json().tenant;
    expect(updated.displayName).toBe('Estudio A Renovado');
    expect(updated.bookingMode).toBe('direct');
    const areaRule = updated.rules.find((r: { id: string }) => r.id === 'accepted_practice_areas');
    expect(areaRule.value).toEqual(['laboral', 'sucesiones']);
  });

  it('garantiza aislamiento multitenant y permite pausar/reanudar el bot con auditLog', async () => {
    const { app, store } = setup();
    const nowIso = '2026-12-09T01:00:00-03:00';

    await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_a',
      conversationId: 'wa_5491111111111',
      contactPhoneE164: '+5491111111111',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.a1',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Consulta confidencial Estudio A',
        processed: false,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    // Estudio B intenta leer mensajes de Estudio A -> 404 (aislamiento estricto)
    const crossRead = await app.inject({
      method: 'GET',
      url: '/api/conversations/wa_5491111111111/messages',
      headers: { authorization: 'Bearer jwt-b' },
    });
    expect(crossRead.statusCode).toBe(404);

    // Estudio B intenta pausar bot de Estudio A -> 404
    const crossPause = await app.inject({
      method: 'POST',
      url: '/api/conversations/wa_5491111111111/mode',
      headers: { authorization: 'Bearer jwt-b' },
      payload: { mode: 'HUMAN' },
    });
    expect(crossPause.statusCode).toBe(404);

    // Estudio A lista sus conversaciones y pausa el bot -> 200
    const listA = await app.inject({
      method: 'GET',
      url: '/api/conversations',
      headers: { authorization: 'Bearer jwt-a' },
    });
    expect(listA.statusCode).toBe(200);
    expect(listA.json().conversations).toHaveLength(1);

    const pauseA = await app.inject({
      method: 'POST',
      url: '/api/conversations/wa_5491111111111/mode',
      headers: { authorization: 'Bearer jwt-a' },
      payload: { mode: 'HUMAN' },
    });
    expect(pauseA.statusCode).toBe(200);
    expect(pauseA.json().conversation.mode).toBe('HUMAN');
    expect(store.auditLogs.some((l) => l.type === 'BOT_PAUSED_BY_USER')).toBe(true);
  });

  it('permite reiniciar consulta limpiando datos del caso y mensajes pendientes (con aislamiento multitenant) y expira sesiones tras 72h', async () => {
    const { app, store } = setup();
    const t0 = '2026-12-09T10:00:00-03:00';

    await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_a',
      conversationId: 'wa_5492222222222',
      contactPhoneE164: '+5492222222222',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.r1',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Caso penal urgente',
        processed: false,
        createdAtIso: t0,
      },
      nowIso: t0,
    });

    const conv = await store.getConversation('estudio_a', 'wa_5492222222222');
    await store.commitTurnResult({
      tenantId: 'estudio_a',
      conversationId: 'wa_5492222222222',
      nextConversation: {
        ...conv!,
        mode: 'HUMAN',
        fsmState: 'HANDOFF_HUMAN',
        collectedData: {
          fullName: 'Andres',
          practiceArea: 'penal',
          urgency: 'alta',
          summary: 'Detención de un familiar',
        },
        updatedAtIso: t0,
      },
      processedMessageIds: ['wamid.r1'],
      outboundMessage: {
        messageId: 'wamid.out1',
        direction: 'OUT',
        sender: 'BOT',
        type: 'TEXT',
        content: 'Derivado urgente',
        processed: true,
        createdAtIso: t0,
      },
      auditEvent: { type: 'FSM_HANDOFF_HUMAN', detail: {}, createdAtIso: t0 },
    });

    // Llega un audio mientras el bot estaba pausado (queda processed: false)
    await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_a',
      conversationId: 'wa_5492222222222',
      contactPhoneE164: '+5492222222222',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.r2',
        direction: 'IN',
        sender: 'LEAD',
        type: 'AUDIO',
        content: '[AUDIO:999]',
        processed: false,
        createdAtIso: '2026-12-09T10:05:00-03:00',
      },
      nowIso: '2026-12-09T10:05:00-03:00',
    });

    // Estudio B intenta reiniciar la consulta de Estudio A -> 404
    const crossReset = await app.inject({
      method: 'POST',
      url: '/api/conversations/wa_5492222222222/reset',
      headers: { authorization: 'Bearer jwt-b' },
    });
    expect(crossReset.statusCode).toBe(404);

    // Estudio A reinicia la consulta -> limpia caso, conserva fullName y marca pendientes como procesados
    const resetRes = await app.inject({
      method: 'POST',
      url: '/api/conversations/wa_5492222222222/reset',
      headers: { authorization: 'Bearer jwt-a' },
    });
    expect(resetRes.statusCode).toBe(200);
    const resetConv = resetRes.json().conversation;
    expect(resetConv.mode).toBe('BOT');
    expect(resetConv.fsmState).toBe('INTAKE');
    expect(resetConv.collectedData).toEqual({ fullName: 'Andres' });
    expect(resetConv.offeredSlots).toEqual([]);
    expect(store.auditLogs.some((l) => l.type === 'CONVERSATION_RESET_BY_USER')).toBe(true);

    const msgs = await store.listMessages('estudio_a', 'wa_5492222222222');
    expect(msgs.every((m) => m.processed === true)).toBe(true);

    // Vencimiento automático tras 72h de inactividad en INTAKE
    await store.commitTurnResult({
      tenantId: 'estudio_a',
      conversationId: 'wa_5492222222222',
      nextConversation: {
        ...resetConv,
        mode: 'BOT',
        fsmState: 'INTAKE',
        collectedData: { fullName: 'Andres', practiceArea: 'familia', summary: 'Divorcio viejo' },
        updatedAtIso: '2026-12-09T10:10:00-03:00',
      },
      processedMessageIds: [],
      outboundMessage: {
        messageId: 'wamid.out2',
        direction: 'OUT',
        sender: 'BOT',
        type: 'TEXT',
        content: '¿En qué localidad?',
        processed: true,
        createdAtIso: '2026-12-09T10:10:00-03:00',
      },
      auditEvent: { type: 'FSM_INTAKE', detail: {}, createdAtIso: '2026-12-09T10:10:00-03:00' },
    });

    const after73h = '2026-12-12T11:10:00-03:00';
    const expiredResult = await store.saveInboundMessageIdempotent({
      tenantId: 'estudio_a',
      conversationId: 'wa_5492222222222',
      contactPhoneE164: '+5492222222222',
      initialMode: 'BOT',
      message: {
        messageId: 'wamid.r3',
        direction: 'IN',
        sender: 'LEAD',
        type: 'TEXT',
        content: 'Hola, tengo otra consulta',
        processed: false,
        createdAtIso: after73h,
      },
      nowIso: after73h,
    });
    expect(expiredResult.conversation.fsmState).toBe('INTAKE');
    expect(expiredResult.conversation.collectedData).toEqual({ fullName: 'Andres' });
  });
});
