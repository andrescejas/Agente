import {
  BookingModeSchema,
  BusinessHoursSchema,
  LEGAL_PRACTICE_AREAS_AR,
  TenantConfigSchema,
} from '@agente/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createRequireTenantAuth, type TokenVerifier } from '../../middleware/auth.js';
import type { AgentStore } from '../../repositories/store.interface.js';

const PatchTenantBodySchema = z.object({
  displayName: z.string().min(1).max(120).optional(),
  tone: z.string().min(1).max(300).optional(),
  pricingPolicyMessage: z.string().min(1).max(400).optional(),
  welcomeIntro: z.string().max(400).optional(),
  bookingMode: BookingModeSchema.optional(),
  handoffDelaySec: z.number().int().min(0).max(1800).optional(),
  urgentAlertContact: z.string().min(6).max(30).optional(),
  businessHours: BusinessHoursSchema.optional(),
  acceptedAreas: z.array(z.enum(LEGAL_PRACTICE_AREAS_AR)).min(1).optional(),
});

const SetModeBodySchema = z.object({
  mode: z.enum(['BOT', 'HUMAN']),
});

export interface PanelRoutesDeps {
  store: AgentStore;
  tokenVerifier: TokenVerifier;
}

export async function registerPanelRoutes(
  app: FastifyInstance,
  deps: PanelRoutesDeps,
): Promise<void> {
  const requireAuth = createRequireTenantAuth(deps.tokenVerifier);

  app.get('/api/tenant', { preHandler: requireAuth }, async (request, reply) => {
    const tenantId = request.authUser!.tenantId;
    const [tenant, calendarCreds] = await Promise.all([
      deps.store.getTenantConfig(tenantId),
      deps.store.getCalendarCredentials(tenantId),
    ]);

    if (!tenant) {
      return reply.code(404).send({ error: 'Tenant not found' });
    }

    return reply.code(200).send({
      tenant,
      calendarConnected: Boolean(calendarCreds),
    });
  });

  app.patch('/api/tenant', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = PatchTenantBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid payload', issues: parsed.error.issues });
    }

    const tenantId = request.authUser!.tenantId;
    const current = await deps.store.getTenantConfig(tenantId);
    if (!current) {
      return reply.code(404).send({ error: 'Tenant not found' });
    }

    const { acceptedAreas, ...directUpdates } = parsed.data;
    const nextRules = acceptedAreas
      ? current.rules.map((r) =>
          r.id === 'accepted_practice_areas' ? { ...r, value: acceptedAreas } : r,
        )
      : current.rules;

    // Invariantes: nunca permite sobreescribir tenantId, verticalId, disclaimers ni privacyNotice
    const nextConfig = TenantConfigSchema.parse({
      ...current,
      ...directUpdates,
      rules: nextRules,
      tenantId: current.tenantId,
      verticalId: current.verticalId,
      professionalDisclaimer: current.professionalDisclaimer,
      privacyNotice: current.privacyNotice,
    });

    await deps.store.updateTenantConfig(tenantId, nextConfig);
    return reply.code(200).send({ tenant: nextConfig });
  });

  app.get('/api/conversations', { preHandler: requireAuth }, async (request) => {
    const tenantId = request.authUser!.tenantId;
    const conversations = await deps.store.listConversations(tenantId, 50);
    return { conversations };
  });

  app.get('/api/conversations/:conversationId/messages', { preHandler: requireAuth }, async (request, reply) => {
    const tenantId = request.authUser!.tenantId;
    const { conversationId } = request.params as { conversationId: string };

    const conv = await deps.store.getConversation(tenantId, conversationId);
    if (!conv) {
      return reply.code(404).send({ error: 'Conversation not found' });
    }

    const messages = await deps.store.listMessages(tenantId, conversationId);
    return reply.code(200).send({ conversation: conv, messages });
  });

  app.post('/api/conversations/:conversationId/mode', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = SetModeBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid mode', issues: parsed.error.issues });
    }

    const tenantId = request.authUser!.tenantId;
    const { conversationId } = request.params as { conversationId: string };
    const updated = await deps.store.setConversationMode(
      tenantId,
      conversationId,
      parsed.data.mode,
      new Date().toISOString(),
    );

    if (!updated) {
      return reply.code(404).send({ error: 'Conversation not found' });
    }

    return reply.code(200).send({ conversation: updated });
  });

  app.post('/api/conversations/:conversationId/reset', { preHandler: requireAuth }, async (request, reply) => {
    const tenantId = request.authUser!.tenantId;
    const { conversationId } = request.params as { conversationId: string };
    const updated = await deps.store.resetConversation(
      tenantId,
      conversationId,
      new Date().toISOString(),
    );

    if (!updated) {
      return reply.code(404).send({ error: 'Conversation not found' });
    }

    return reply.code(200).send({ conversation: updated });
  });
}
