import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { AppEnv } from '../../config/env.js';
import type { CalendarGateway } from '../../gateways/calendar.gateway.js';
import { createRequireTenantAuth, type TokenVerifier } from '../../middleware/auth.js';
import type { AgentStore } from '../../repositories/store.interface.js';

export interface CalendarOAuthDeps {
  env: AppEnv;
  store: AgentStore;
  calendar: CalendarGateway;
  tokenVerifier: TokenVerifier;
}

function signState(tenantId: string, secret: string): string {
  const payload = Buffer.from(JSON.stringify({ tenantId, ts: Date.now() })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyState(state: string, secret: string): string | null {
  const parts = state.split('.');
  if (parts.length !== 2) return null;
  const [payload, receivedSig] = parts;
  if (!payload || !receivedSig) return null;

  const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const a = Buffer.from(receivedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      tenantId?: string;
    };
    return typeof decoded.tenantId === 'string' && decoded.tenantId ? decoded.tenantId : null;
  } catch {
    return null;
  }
}

export async function registerCalendarOAuthRoutes(
  app: FastifyInstance,
  deps: CalendarOAuthDeps,
): Promise<void> {
  const requireAuth = createRequireTenantAuth(deps.tokenVerifier);
  const stateSecret = deps.env.GOOGLE_OAUTH_CLIENT_SECRET || deps.env.WHATSAPP_APP_SECRET;

  app.get('/api/calendar/auth-url', { preHandler: requireAuth }, async (request) => {
    const tenantId = request.authUser!.tenantId;
    const state = signState(tenantId, stateSecret);
    return {
      authUrl: deps.calendar.getAuthUrl(state),
    };
  });

  app.get('/api/calendar/callback', async (request, reply) => {
    const query = request.query as Record<string, string | undefined>;
    const code = query.code;
    const state = query.state;

    if (!code || !state) {
      return reply.code(400).send({ error: 'Missing code or state' });
    }

    const tenantId = verifyState(state, stateSecret);
    if (!tenantId) {
      return reply.code(400).send({ error: 'Invalid OAuth state signature' });
    }

    const refreshToken = await deps.calendar.exchangeCodeForRefreshToken(code);
    await deps.store.saveCalendarCredentials(tenantId, {
      refreshToken,
      calendarId: 'primary',
    });

    const panelOrigin =
      deps.env.CORS_ALLOWED_ORIGINS.split(',')
        .map((s) => s.trim())
        .find((s) => s.startsWith('http')) ?? 'http://localhost:5173';
    const settingsUrl = `${panelOrigin.replace(/\/$/, '')}/settings?calendar=connected`;

    return reply
      .code(200)
      .type('text/html; charset=utf-8')
      .send(`<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Google Calendar Conectado</title>
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #e2e8f0; display: grid; place-items: center; min-height: 100vh; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 32px; max-width: 420px; text-align: center; }
    h1 { margin: 0 0 12px; font-size: 20px; color: #4ade80; }
    p { margin: 0 0 24px; color: #cbd5e1; font-size: 14px; line-height: 1.5; }
    a { display: inline-block; background: #0ea5e9; color: #082f49; text-decoration: none; font-weight: 700; padding: 10px 20px; border-radius: 8px; font-size: 14px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Google Calendar conectado</h1>
    <p>Tu agenda quedó vinculada correctamente con el asistente virtual.</p>
    <a href="${settingsUrl}">Volver al panel</a>
  </div>
</body>
</html>`);
  });
}
