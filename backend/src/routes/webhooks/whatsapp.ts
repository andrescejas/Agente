import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AppEnv } from '../../config/env.js';
import {
  extractInboundWhatsAppEvents,
  verifyMetaSignature,
} from '../../gateways/whatsapp.gateway.js';
import type { TasksGateway } from '../../gateways/tasks.gateway.js';
import type { AgentStore } from '../../repositories/store.interface.js';

declare module 'fastify' {
  interface FastifyRequest {
    rawBodyBuffer?: Buffer;
  }
}

export interface WhatsAppWebhookDeps {
  env: AppEnv;
  store: AgentStore;
  tasks: TasksGateway;
}

export async function registerWhatsAppWebhookRoutes(
  app: FastifyInstance,
  deps: WhatsAppWebhookDeps,
): Promise<void> {
  // Rate limit por contacto en ventana deslizante de 1 hora (anti-spam / anti-bucle de costos)
  const contactHits = new Map<string, number[]>();
  const RATE_WINDOW_MS = 60 * 60 * 1000;

  function isContactRateLimited(key: string, nowMs: number, limit: number): boolean {
    const timestamps = (contactHits.get(key) ?? []).filter((ts) => nowMs - ts < RATE_WINDOW_MS);
    if (timestamps.length >= limit) {
      contactHits.set(key, timestamps);
      return true;
    }
    timestamps.push(nowMs);
    contactHits.set(key, timestamps);
    return false;
  }

  // Parser encapsulado para capturar los bytes exactos del body (necesario para HMAC)
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
    req.rawBodyBuffer = buf;
    try {
      const parsed = buf.length > 0 ? JSON.parse(buf.toString('utf8')) : {};
      done(null, parsed);
    } catch (err) {
      done(err as Error);
    }
  });

  app.get('/webhooks/whatsapp', async (request, reply) => {
    const query = request.query as Record<string, string | undefined>;
    const mode = query['hub.mode'];
    const token = query['hub.verify_token'];
    const challenge = query['hub.challenge'];

    if (mode === 'subscribe' && token === deps.env.WHATSAPP_VERIFY_TOKEN && challenge) {
      return reply.code(200).type('text/plain').send(challenge);
    }
    return reply.code(403).send({ error: 'Invalid verify token' });
  });

  app.post('/webhooks/whatsapp', async (request: FastifyRequest, reply) => {
    const signature = request.headers['x-hub-signature-256'];
    const sigStr = Array.isArray(signature) ? signature[0] : signature;
    const rawBuf = request.rawBodyBuffer ?? Buffer.from(JSON.stringify(request.body ?? {}));

    if (!verifyMetaSignature(rawBuf, sigStr, deps.env.WHATSAPP_APP_SECRET)) {
      request.log.warn('Firma X-Hub-Signature-256 inválida');
      return reply.code(401).send({ error: 'Invalid signature' });
    }

    const events = extractInboundWhatsAppEvents(request.body);
    const nowIso = new Date().toISOString();

    for (const ev of events) {
      // Descartar reintentos obsoletos de Meta (> 2 minutos) para no contaminar un flujo activo
      const msgAgeMs = Date.now() - new Date(ev.timestampIso).getTime();
      if (deps.env.NODE_ENV !== 'test' && msgAgeMs > 120_000) {
        request.log.info(
          { messageId: ev.messageId, msgAgeSec: Math.round(msgAgeMs / 1000) },
          'Webhook obsoleto de Meta ignorado (>120s)',
        );
        continue;
      }

      const route = await deps.store.resolveChannelRoute(`wa_${ev.phoneNumberId}`);
      if (!route) {
        request.log.warn({ phoneNumberId: ev.phoneNumberId }, 'Canal sin tenant configurado');
        continue;
      }

      const tenant = await deps.store.getTenantConfig(route.tenantId);
      if (!tenant || !tenant.active) {
        continue;
      }

      if (
        deps.env.NODE_ENV !== 'test' &&
        isContactRateLimited(
          `${tenant.tenantId}:${ev.fromE164}`,
          Date.now(),
          deps.env.CONTACT_RATE_LIMIT_PER_HOUR,
        )
      ) {
        request.log.warn(
          { tenantId: tenant.tenantId, from: ev.fromE164 },
          'Rate limit por contacto excedido; mensaje ignorado para proteger cuota de IA',
        );
        continue;
      }

      const conversationId = `wa_${ev.fromE164.replace(/^\+/, '')}`;
      const saved = await deps.store.saveInboundMessageIdempotent({
        tenantId: tenant.tenantId,
        conversationId,
        contactPhoneE164: ev.fromE164,
        initialMode: tenant.handoffDelaySec > 0 ? 'WAITING_HUMAN' : 'BOT',
        message: {
          messageId: ev.messageId,
          direction: 'IN',
          sender: 'LEAD',
          type: ev.type,
          content: ev.buttonReplyId ? `[BUTTON:${ev.buttonReplyId}] ${ev.text}` : ev.text,
          processed: false,
          createdAtIso: ev.timestampIso,
        },
        nowIso,
      });

      if (saved.duplicate) {
        request.log.info({ messageId: ev.messageId }, 'Webhook duplicado ignorado (idempotente)');
        continue;
      }

      if (saved.conversation.mode === 'BOT') {
        await deps.tasks.enqueueTurnTask({
          tenantId: tenant.tenantId,
          conversationId,
          phoneNumberId: ev.phoneNumberId,
          expectedDebounceVersion: saved.conversation.debounceVersion,
          delaySeconds: ev.buttonReplyId ? 0 : tenant.debounceSec,
        });
      }
    }

    return reply.code(200).send({ ok: true, received: events.length });
  });
}
