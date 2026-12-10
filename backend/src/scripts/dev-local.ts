import { createLegalArTenantConfig } from '@agente/shared';
import { z } from 'zod';
import { loadEnv } from '../config/env.js';
import type { AiGateway } from '../gateways/ai.gateway.js';
import {
  GoogleCalendarGateway,
  InMemoryCalendarGateway,
  type CalendarGateway,
} from '../gateways/calendar.gateway.js';
import { GeminiApiKeyGateway, OfflineDemoAiGateway } from '../gateways/gemini-apikey.gateway.js';
import { LocalTimerTasksGateway } from '../gateways/tasks.gateway.js';
import {
  InMemoryWhatsAppGateway,
  MetaWhatsAppGateway,
  type WhatsAppGateway,
} from '../gateways/whatsapp.gateway.js';
import { InMemoryAgentStore } from '../repositories/memory.repository.js';
import { buildServer } from '../server.js';

const SimulateBodySchema = z.object({
  from: z.string().default('+5491112345678'),
  text: z.string().optional(),
  buttonId: z.string().optional(),
});

async function main() {
  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'development',
    SERVICE_ROLE: 'all',
  });

  const phoneNumberId = process.env.PILOT_PHONE_NUMBER_ID ?? 'local_test_phone';
  const store = new InMemoryAgentStore();
  const tenant = createLegalArTenantConfig({
    tenantId: 'estudio_piloto_1',
    displayName: 'Estudio López Piloto',
    acceptedAreas: ['laboral', 'familia', 'sucesiones'],
    bookingMode: 'pre_booking',
    handoffDelaySec: 0,
    urgentAlertContact: process.env.PILOT_URGENT_CONTACT || undefined,
  });
  tenant.debounceSec = Number(process.env.LOCAL_DEBOUNCE_SEC ?? 3);
  store.seedTenant(tenant, phoneNumberId);
  const useRealCalendar = Boolean(env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET);
  const calendar: CalendarGateway = useRealCalendar
    ? new GoogleCalendarGateway({
        clientId: env.GOOGLE_OAUTH_CLIENT_ID,
        clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET,
        redirectUri: env.GOOGLE_OAUTH_REDIRECT_URI,
      })
    : new InMemoryCalendarGateway();

  if (!useRealCalendar) {
    await store.saveCalendarCredentials(tenant.tenantId, {
      refreshToken: 'local_mock_refresh',
      calendarId: 'primary',
    });
  }

  const geminiApiKey = process.env.GEMINI_API_KEY;
  const ai: AiGateway = geminiApiKey
    ? new GeminiApiKeyGateway(geminiApiKey, process.env.GEMINI_MODEL ?? 'gemini-2.5-flash-lite')
    : new OfflineDemoAiGateway();

  const useRealMeta = Boolean(env.WHATSAPP_ACCESS_TOKEN);
  const mockWa = new InMemoryWhatsAppGateway();
  const whatsapp: WhatsAppGateway = useRealMeta
    ? new MetaWhatsAppGateway(env.WHATSAPP_ACCESS_TOKEN, env.WHATSAPP_GRAPH_VERSION)
    : mockWa;

  let appRef: ReturnType<typeof buildServer>;

  const runLocalTask = async (payload: Parameters<LocalTimerTasksGateway['enqueueTurnTask']>[0], attempt = 1) => {
    const res = await appRef.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload,
    });
    if (res.statusCode === 429 && attempt < 5) {
      // Simula el backoff automático de Cloud Tasks cuando el lock está ocupado
      setTimeout(() => {
        void runLocalTask(payload, attempt + 1);
      }, 3000);
      return;
    }
    if (!useRealMeta && res.statusCode === 200) {
      const latest = mockWa.sent[mockWa.sent.length - 1];
      if (latest) {
        console.log(`\n[BOT -> ${latest.toE164}]: ${latest.body}`);
        if (latest.buttons) {
          console.log(
            '  Botones:',
            latest.buttons.map((b) => `[${b.id}] ${b.title}`).join(' | '),
          );
        }
      }
    }
  };

  const tasks = new LocalTimerTasksGateway((payload) => runLocalTask(payload, 1));

  appRef = buildServer({
    env,
    store,
    tasks,
    ai,
    whatsapp,
    calendar,
    tokenVerifier: {
      verifyIdToken: async (token) => {
        if (token === 'dev-local-token') {
          return { uid: 'dev-admin', tenantId: tenant.tenantId, role: 'admin' };
        }
        throw new Error('Token local inválido');
      },
    },
  });

  // Endpoint para reiniciar una conversación de prueba en local
  appRef.post('/dev/reset', async (request, reply) => {
    const body = (request.body ?? {}) as { from?: string };
    const from = body.from ?? '+5491112345678';
    const convId = `wa_${from.replace(/^\+/, '')}`;
    const key = `${tenant.tenantId}::${convId}`;
    store.conversations.delete(key);
    store.messages.delete(key);
    return reply.code(200).send({ ok: true });
  });

  // Simulador visual tipo WhatsApp en http://localhost:8080 (solo dev:local)
  appRef.get('/', async (_request, reply) => {
    const aiLabel = geminiApiKey ? 'Gemini real (API Key)' : 'Simulador Offline (sin GEMINI_API_KEY)';
    const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>@agente — Simulador Local WhatsApp</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    body { margin: 0; background: #0f172a; color: #e2e8f0; height: 100vh; display: flex; flex-direction: column; }
    header { padding: 12px 20px; background: #1e293b; border-bottom: 1px solid #334155; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; }
    .badge { font-size: 12px; padding: 4px 10px; border-radius: 999px; background: #0f172a; border: 1px solid #334155; color: #94a3b8; }
    .main { flex: 1; display: grid; grid-template-columns: 1.5fr 1fr; min-height: 0; }
    @media (max-width: 820px) { .main { grid-template-columns: 1fr; } }
    .chat-col { display: flex; flex-direction: column; border-right: 1px solid #334155; min-height: 0; }
    .quick { padding: 8px 14px; background: #1e293b; border-bottom: 1px solid #334155; display: flex; flex-wrap: wrap; gap: 6px; }
    .quick button { background: #0f172a; color: #cbd5e1; border: 1px solid #475569; border-radius: 6px; padding: 5px 9px; font-size: 12px; cursor: pointer; }
    .quick button:hover { border-color: #38bdf8; color: #fff; }
    .messages { flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 10px; background: #0b141a; }
    .msg { max-width: 82%; padding: 10px 13px; border-radius: 10px; font-size: 14px; line-height: 1.4; white-space: pre-wrap; }
    .msg.user { align-self: flex-end; background: #005c4b; color: #e9edef; }
    .msg.bot { align-self: flex-start; background: #202c33; color: #e9edef; }
    .msg.alert { align-self: center; background: #451a03; border: 1px solid #d97706; color: #fde68a; font-size: 12px; max-width: 95%; }
    .btns { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .btns button { background: #0ea5e9; color: #082f49; border: none; border-radius: 6px; padding: 7px 11px; font-weight: 600; font-size: 12px; cursor: pointer; }
    .btns button:hover { background: #38bdf8; }
    form { display: flex; gap: 8px; padding: 12px; background: #1e293b; border-top: 1px solid #334155; }
    input { flex: 1; padding: 10px 12px; border-radius: 8px; border: 1px solid #475569; background: #0f172a; color: #fff; font-size: 14px; }
    button.send { background: #22c55e; color: #052e16; border: none; border-radius: 8px; padding: 0 18px; font-weight: 700; cursor: pointer; }
    button.reset { background: #ef4444; color: #fff; border: none; border-radius: 6px; padding: 5px 10px; font-size: 12px; font-weight: 600; cursor: pointer; }
    .inspector { padding: 16px; overflow-y: auto; background: #0f172a; display: flex; flex-direction: column; gap: 14px; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 8px; padding: 12px; }
    .card h3 { margin: 0 0 8px 0; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: #94a3b8; }
    pre { margin: 0; font-size: 12px; color: #a5f3fc; overflow-x: auto; white-space: pre-wrap; }
    .state-pill { display: inline-block; padding: 4px 10px; border-radius: 6px; font-weight: 700; font-size: 13px; background: #1d4ed8; color: #fff; }
  </style>
</head>
<body>
  <header>
    <div>
      <strong>@agente — Simulador Local</strong>
      <span class="badge">${tenant.displayName} (Áreas: laboral, familia, sucesiones)</span>
    </div>
    <div style="display:flex;gap:8px;align-items:center;">
      <span class="badge">IA: ${aiLabel}</span>
      <button class="reset" onclick="resetChat()">Reiniciar chat</button>
    </div>
  </header>

  <div class="main">
    <div class="chat-col">
      <div class="quick">
        <button onclick="sendText('Hola, soy Juan Pérez, me despidieron sin causa en CABA, no es urgente')">Caso laboral completo</button>
        <button onclick="sendText('Hola, tuve un problema penal')">Descarte (Penal)</button>
        <button onclick="sendText('Urgente, me despidieron hoy y vence un plazo judicial en CABA, soy Ana')">Urgencia laboral</button>
        <button onclick="sendText('Me despidieron, ¿cuánto me corresponde de indemnización?')">Pedir consejo legal</button>
      </div>
      <div id="messages" class="messages">
        <div class="msg bot">Hola 👋 Escribí un mensaje o tocá un escenario rápido arriba para probar el flujo del bot.</div>
      </div>
      <form onsubmit="onSubmit(event)">
        <input id="input" placeholder="Escribí como cliente de WhatsApp..." autocomplete="off" />
        <button class="send" type="submit">Enviar</button>
      </form>
    </div>

    <div class="inspector">
      <div class="card">
        <h3>Estado Máquina de Estados (FSM)</h3>
        <span id="fsm-state" class="state-pill">INTAKE</span>
      </div>
      <div class="card">
        <h3>Datos extraídos (collectedData)</h3>
        <pre id="collected">{}</pre>
      </div>
      <div class="card">
        <h3>Citas creadas (Calendar)</h3>
        <pre id="appointments">[]</pre>
      </div>
    </div>
  </div>

  <script>
    const FROM = '+5491112345678';
    const msgBox = document.getElementById('messages');
    const input = document.getElementById('input');

    function addBubble(cls, text, buttons) {
      const div = document.createElement('div');
      div.className = 'msg ' + cls;
      div.textContent = text;
      if (buttons && buttons.length) {
        const wrap = document.createElement('div');
        wrap.className = 'btns';
        buttons.forEach(b => {
          const btn = document.createElement('button');
          btn.textContent = b.title;
          btn.onclick = () => sendButton(b.id, b.title);
          wrap.appendChild(btn);
        });
        div.appendChild(wrap);
      }
      msgBox.appendChild(div);
      msgBox.scrollTop = msgBox.scrollHeight;
    }

    async function callApi(payload) {
      const typing = document.createElement('div');
      typing.className = 'msg bot';
      typing.textContent = '⏳ Pensando...';
      msgBox.appendChild(typing);
      msgBox.scrollTop = msgBox.scrollHeight;

      try {
        const res = await fetch('/dev/simulate-message', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: FROM, ...payload })
        });
        const json = await res.json();
        typing.remove();

        if (json.worker && json.worker.statusCode >= 400) {
          addBubble('alert', '⚠️ Error del Worker: ' + (json.worker.message || 'Error interno'));
        }
        for (const m of json.outbound || []) {
          if (m.toE164 === FROM) {
            addBubble('bot', m.body, m.buttons);
          } else {
            addBubble('alert', '📲 ALERTA AL ABOGADO (' + m.toE164 + '):\\n' + m.body);
          }
        }
        document.getElementById('fsm-state').textContent = json.state || 'INTAKE';
        document.getElementById('collected').textContent = JSON.stringify(json.collectedData || {}, null, 2);
        document.getElementById('appointments').textContent = JSON.stringify(json.appointments || [], null, 2);
      } catch (err) {
        typing.remove();
        addBubble('alert', '⚠️ Error de red: ' + err);
      }
    }

    function sendText(text) {
      addBubble('user', text);
      callApi({ text });
    }

    function sendButton(id, title) {
      addBubble('user', '🔘 ' + title);
      callApi({ buttonId: id });
    }

    function onSubmit(e) {
      e.preventDefault();
      const val = input.value.trim();
      if (!val) return;
      input.value = '';
      sendText(val);
    }

    async function resetChat() {
      await fetch('/dev/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: FROM })
      });
      msgBox.innerHTML = '<div class="msg bot">Chat reiniciado. Escribí o elegí un escenario rápido arriba.</div>';
      document.getElementById('fsm-state').textContent = 'INTAKE';
      document.getElementById('collected').textContent = '{}';
    }
  </script>
</body>
</html>`;
    return reply.code(200).type('text/html; charset=utf-8').send(html);
  });

  // Endpoint auxiliar solo para el CLI local (dev:chat)
  appRef.post('/dev/simulate-message', async (request, reply) => {
    const parsed = SimulateBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues });
    }
    const { from, text, buttonId } = parsed.data;
    const convId = `wa_${from.replace(/^\+/, '')}`;
    const nowIso = new Date().toISOString();
    const wamid = `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    const saved = await store.saveInboundMessageIdempotent({
      tenantId: tenant.tenantId,
      conversationId: convId,
      contactPhoneE164: from,
      initialMode: 'BOT',
      message: {
        messageId: wamid,
        direction: 'IN',
        sender: 'LEAD',
        type: buttonId ? 'INTERACTIVE' : 'TEXT',
        content: buttonId ? `[BUTTON:${buttonId}] ${buttonId}` : (text ?? ''),
        processed: false,
        createdAtIso: nowIso,
      },
      nowIso,
    });

    const beforeCount = mockWa.sent.length;
    const workerRes = await appRef.inject({
      method: 'POST',
      url: '/internal/tasks/process-turn',
      payload: {
        tenantId: tenant.tenantId,
        conversationId: convId,
        phoneNumberId,
        expectedDebounceVersion: saved.conversation.debounceVersion,
      },
    });

    const newOutbound = mockWa.sent.slice(beforeCount);
    const updatedConv = store.conversations.get(`${tenant.tenantId}::${convId}`);

    return reply.code(200).send({
      worker: workerRes.json(),
      outbound: newOutbound,
      state: updatedConv?.fsmState,
      collectedData: updatedConv?.collectedData,
      appointments: store.appointments,
    });
  });

  await appRef.listen({ port: env.PORT, host: '0.0.0.0' });

  console.log('\n======================================================');
  console.log(`  @agente DEV LOCAL escuchando en http://localhost:${env.PORT}`);
  console.log(`  IA activa: ${geminiApiKey ? 'Gemini real (GEMINI_API_KEY)' : 'OfflineDemoAiGateway (poné GEMINI_API_KEY en .env para IA real)'}`);
  console.log(`  WhatsApp:  ${useRealMeta ? 'Meta Cloud API REAL' : 'Simulador local (usá pnpm --filter @agente/backend run dev:chat)'}`);
  console.log(`  Calendar:  ${useRealCalendar ? 'Google Calendar OAuth REAL (conectá en http://localhost:5173/settings)' : 'InMemoryCalendarGateway (mock local)'}`);
  console.log(`  Tenant:    ${tenant.displayName} (áreas: laboral, familia, sucesiones)`);
  console.log('======================================================\n');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
