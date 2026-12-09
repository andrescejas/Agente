import crypto from 'node:crypto';
import { createLegalArTenantConfig, type AgentTurnOutput } from '@agente/shared';
import { describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../../config/env.js';
import type { AiGateway } from '../../gateways/ai.gateway.js';
import { InMemoryCalendarGateway } from '../../gateways/calendar.gateway.js';
import { InMemoryTasksGateway } from '../../gateways/tasks.gateway.js';
import { InMemoryWhatsAppGateway } from '../../gateways/whatsapp.gateway.js';
import type { TokenVerifier } from '../../middleware/auth.js';
import { InMemoryAgentStore } from '../../repositories/memory.repository.js';
import { buildServer } from '../../server.js';

const APP_SECRET = 'test-meta-secret';
const PHONE_NUMBER_ID = '1029384756';
const FIXED_NOW = new Date('2026-12-08T08:00:00-03:00'); // Martes 08:00 AR

function signMeta(bodyStr: string): string {
  const hex = crypto.createHmac('sha256', APP_SECRET).update(bodyStr).digest('hex');
  return `sha256=${hex}`;
}

function makeTextPayload(wamid: string, from: string, body: string) {
  return JSON.stringify({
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
                  timestamp: String(Math.floor(FIXED_NOW.getTime() / 1000)),
                  type: 'text',
                  text: { body },
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

function makeButtonPayload(wamid: string, from: string, buttonId: string) {
  return JSON.stringify({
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
                  timestamp: String(Math.floor(FIXED_NOW.getTime() / 1000)),
                  type: 'interactive',
                  interactive: {
                    type: 'button_reply',
                    button_reply: { id: buttonId, title: buttonId },
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

describe('Fase 3: Google Calendar OAuth2, Booking, Anti-Colisión y Alertas', () => {
  function setup(aiResponse: AgentTurnOutput) {
    const env = loadEnv({
      NODE_ENV: 'test',
      SERVICE_ROLE: 'all',
      WHATSAPP_APP_SECRET: APP_SECRET,
      GOOGLE_OAUTH_CLIENT_SECRET: 'oauth-test-secret',
    });

    const store = new InMemoryAgentStore();
    const tenant = createLegalArTenantConfig({
      tenantId: 'estudio_lopez',
      displayName: 'Estudio López',
      acceptedAreas: ['laboral'],
      bookingMode: 'pre_booking',
      urgentAlertContact: '+5491199998888',
    });
    store.seedTenant(tenant, PHONE_NUMBER_ID);

    const tasks = new InMemoryTasksGateway();
    const whatsapp = new InMemoryWhatsAppGateway();
    const calendar = new InMemoryCalendarGateway();
    const ai: AiGateway = { analyzeTurn: vi.fn(async () => aiResponse) };
    const tokenVerifier: TokenVerifier = {
      verifyIdToken: async (token) => {
        if (token === 'valid-jwt') {
          return { uid: 'u1', tenantId: 'estudio_lopez', role: 'admin' };
        }
        throw new Error('bad token');
      },
    };

    const app = buildServer({
      env,
      store,
      tasks,
      ai,
      whatsapp,
      calendar,
      tokenVerifier,
      nowFn: () => FIXED_NOW,
    });

    return { app, store, tasks, whatsapp, calendar };
  }

  it('completa OAuth2 de Google Calendar con state HMAC firmado y rechaza state adulterado', async () => {
    const { app, store } = setup({
      extractedFields: {},
      intent: 'other',
      selectedSlotId: null,
      replyText: 'ok',
    });

    // Sin JWT -> 401
    const unauth = await app.inject({ method: 'GET', url: '/api/calendar/auth-url' });
    expect(unauth.statusCode).toBe(401);

    // Con JWT válido -> obtiene authUrl con state firmado
    const authRes = await app.inject({
      method: 'GET',
      url: '/api/calendar/auth-url',
      headers: { authorization: 'Bearer valid-jwt' },
    });
    expect(authRes.statusCode).toBe(200);
    const { authUrl } = authRes.json() as { authUrl: string };
    const state = new URL(authUrl).searchParams.get('state')!;
    expect(state).toBeTruthy();

    // Callback con state adulterado -> 400
    const tampered = await app.inject({
      method: 'GET',
      url: '/api/calendar/callback?code=abc&state=fake.sig',
    });
    expect(tampered.statusCode).toBe(400);

    // Callback legítimo -> guarda refreshToken del tenant
    const okCb = await app.inject({
      method: 'GET',
      url: `/api/calendar/callback?code=code123&state=${encodeURIComponent(state)}`,
    });
    expect(okCb.statusCode).toBe(200);
    const savedCreds = await store.getCalendarCredentials('estudio_lopez');
    expect(savedCreds?.refreshToken).toBe('mock_refresh_code123');
  });

  it('revalida freebusy anti-colisión antes de crear evento y re-ofrece nuevos slots si el hueco se ocupó', async () => {
    const { app, store, tasks, whatsapp, calendar } = setup({
      extractedFields: {
        practiceArea: 'laboral',
        jurisdiction: 'CABA',
        urgency: 'normal',
        summary: 'Despido',
        fullName: 'Carlos Ruiz',
      },
      intent: 'provide_info',
      selectedSlotId: null,
      replyText: 'ok',
    });

    await store.saveCalendarCredentials('estudio_lopez', {
      refreshToken: 'ref_1',
      calendarId: 'primary',
    });

    // 1. Entra lead y el bot ofrece 3 slots reales desde Calendar (09:00, 09:45, 10:30 AR)
    const msg1 = makeTextPayload('wamid.c1', '5491112345678', 'Me despidieron en CABA, soy Carlos');
    await app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signMeta(msg1) },
      payload: msg1,
    });
    await app.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: tasks.enqueued[0],
    });
    expect(whatsapp.sent[0]?.buttons?.[0]?.id).toBe('slot_1');

    // 2. Race condition: el abogado ocupa manualmente 09:00-09:30 antes de que el lead haga clic
    calendar.busyIntervals.push({
      startIso: '2026-12-08T09:00:00-03:00',
      endIso: '2026-12-08T09:30:00-03:00',
    });

    // 3. Lead toca slot_1 (09:00) -> Worker detecta colisión, NO crea evento y ofrece nuevos slots
    const btn1 = makeButtonPayload('wamid.c2', '5491112345678', 'slot_1');
    await app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signMeta(btn1) },
      payload: btn1,
    });
    const collisionRes = await app.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: tasks.enqueued[1],
    });
    expect(collisionRes.json()).toEqual({
      status: 'processed',
      nextState: 'OFFERING_SLOTS',
      sideEffect: 'NONE',
    });
    expect(calendar.createdEvents).toHaveLength(0);
    expect(whatsapp.sent[1]?.body).toContain('acaba de ocuparse');

    // 4. Lead elige el nuevo slot_1 (09:45, ahora libre) -> crea evento [PRE-RESERVA] + avisa al abogado
    const btn2 = makeButtonPayload('wamid.c3', '5491112345678', 'slot_1');
    await app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signMeta(btn2) },
      payload: btn2,
    });
    const bookedRes = await app.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: tasks.enqueued[2],
    });
    expect(bookedRes.json()).toEqual({
      status: 'processed',
      nextState: 'BOOKED',
      sideEffect: 'CREATE_BOOKING',
    });
    expect(calendar.createdEvents).toHaveLength(1);
    expect(calendar.createdEvents[0]?.summary).toContain('[PRE-RESERVA]');
    expect(store.appointments).toHaveLength(1);
    expect(store.appointments[0]?.status).toBe('PENDING_APPROVAL');
    // Verifica que se envió ficha al abogado (+5491199998888)
    const lawyerAlert = whatsapp.sent.find((m) => m.toE164 === '+5491199998888');
    expect(lawyerAlert?.body).toContain('[PRE-RESERVA]');
    expect(lawyerAlert?.body).toContain('Carlos Ruiz');
  });
});
