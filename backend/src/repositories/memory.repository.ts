import {
  ConversationSchema,
  type Appointment,
  type Conversation,
  type Message,
  type TenantConfig,
} from '@agente/shared';
import { isRescheduleOrCancelMessage, isShortCourtesyMessage } from '../domain/fsm.js';
import type { CalendarCredentials } from '../gateways/calendar.gateway.js';
import type {
  AcquireLockInput,
  AcquireLockResult,
  AgentStore,
  ChannelRoute,
  CommitTurnInput,
  SaveInboundInput,
  SaveInboundResult,
} from './store.interface.js';

export class InMemoryAgentStore implements AgentStore {
  public readonly routes = new Map<string, ChannelRoute>();
  public readonly tenants = new Map<string, TenantConfig>();
  public readonly conversations = new Map<string, Conversation>();
  public readonly messages = new Map<string, Map<string, Message>>();
  public readonly auditLogs: Array<{ tenantId: string; conversationId: string; type: string }> = [];
  public readonly calendarCreds = new Map<string, CalendarCredentials>();
  public readonly appointments: Appointment[] = [];

  private convKey(tenantId: string, conversationId: string): string {
    return `${tenantId}::${conversationId}`;
  }

  seedTenant(tenant: TenantConfig, phoneNumberId: string): void {
    this.tenants.set(tenant.tenantId, tenant);
    this.routes.set(`wa_${phoneNumberId}`, {
      channelKey: `wa_${phoneNumberId}`,
      tenantId: tenant.tenantId,
      phoneNumberId,
      active: true,
    });
  }

  async resolveChannelRoute(channelKey: string): Promise<ChannelRoute | null> {
    const route = this.routes.get(channelKey);
    return route && route.active ? route : null;
  }

  async getTenantConfig(tenantId: string): Promise<TenantConfig | null> {
    return this.tenants.get(tenantId) ?? null;
  }

  async saveInboundMessageIdempotent(input: SaveInboundInput): Promise<SaveInboundResult> {
    const key = this.convKey(input.tenantId, input.conversationId);
    let msgMap = this.messages.get(key);
    if (!msgMap) {
      msgMap = new Map();
      this.messages.set(key, msgMap);
    }

    const existingConv = this.conversations.get(key);
    if (msgMap.has(input.message.messageId) && existingConv) {
      return { duplicate: true, conversation: existingConv };
    }

    const conversation: Conversation = existingConv
      ? existingConv.mode === 'CLOSED'
        ? input.message.type === 'INTERACTIVE' ||
          input.message.type === 'AUDIO' ||
          isShortCourtesyMessage(input.message.content) ||
          (existingConv.fsmState === 'BOOKED' && isRescheduleOrCancelMessage(input.message.content))
          ? {
              ...existingConv,
              mode: 'BOT',
              debounceVersion: existingConv.debounceVersion + 1,
              inactivityVersion: existingConv.inactivityVersion + 1,
              updatedAtIso: input.nowIso,
            }
          : {
              ...existingConv,
              mode: input.initialMode,
              fsmState: 'INTAKE',
              collectedData: existingConv.collectedData.fullName
                ? { fullName: existingConv.collectedData.fullName }
                : {},
              offeredSlots: [],
              disqualificationReason: null,
              bookedSlot: null,
              debounceVersion: existingConv.debounceVersion + 1,
              inactivityVersion: existingConv.inactivityVersion + 1,
              updatedAtIso: input.nowIso,
            }
        : existingConv.mode === 'BOT' &&
            (existingConv.fsmState === 'INTAKE' || existingConv.fsmState === 'OFFERING_SLOTS') &&
            input.message.type !== 'INTERACTIVE' &&
            new Date(input.nowIso).getTime() - new Date(existingConv.updatedAtIso).getTime() >=
              24 * 60 * 60 * 1000
          ? {
              ...existingConv,
              mode: input.initialMode,
              fsmState: 'INTAKE',
              collectedData: existingConv.collectedData.fullName
                ? { fullName: existingConv.collectedData.fullName }
                : {},
              offeredSlots: [],
              disqualificationReason: null,
              bookedSlot: null,
              debounceVersion: existingConv.debounceVersion + 1,
              inactivityVersion: existingConv.inactivityVersion + 1,
              updatedAtIso: input.nowIso,
            }
          : {
              ...existingConv,
              debounceVersion: existingConv.debounceVersion + 1,
              inactivityVersion: existingConv.inactivityVersion + 1,
              updatedAtIso: input.nowIso,
            }
      : ConversationSchema.parse({
          conversationId: input.conversationId,
          tenantId: input.tenantId,
          contactPhoneE164: input.contactPhoneE164,
          mode: input.initialMode,
          fsmState: 'INTAKE',
          debounceVersion: 1,
          inactivityVersion: 1,
          createdAtIso: input.nowIso,
          updatedAtIso: input.nowIso,
        });

    this.conversations.set(key, conversation);
    msgMap.set(input.message.messageId, input.message);

    return { duplicate: false, conversation };
  }

  async acquireProcessingLock(input: AcquireLockInput): Promise<AcquireLockResult> {
    const key = this.convKey(input.tenantId, input.conversationId);
    const conversation = this.conversations.get(key);
    if (!conversation) return { acquired: false, reason: 'NOT_FOUND' };
    if (conversation.mode !== 'BOT') return { acquired: false, reason: 'NOT_BOT_MODE' };
    if (conversation.debounceVersion !== input.expectedDebounceVersion) {
      return { acquired: false, reason: 'STALE_VERSION' };
    }

    const nowMs = new Date(input.nowIso).getTime();
    if (
      conversation.processingLockUntilIso &&
      new Date(conversation.processingLockUntilIso).getTime() > nowMs
    ) {
      return { acquired: false, reason: 'LOCKED' };
    }

    const msgMap = this.messages.get(key);
    const pendingMessages = msgMap
      ? [...msgMap.values()]
          .filter((m) => m.direction === 'IN' && !m.processed)
          .sort((a, b) => a.createdAtIso.localeCompare(b.createdAtIso))
      : [];

    if (pendingMessages.length === 0) {
      return { acquired: false, reason: 'NO_PENDING_MESSAGES' };
    }

    const lockUntilIso = new Date(nowMs + input.leaseSeconds * 1000).toISOString();
    const lockedConversation: Conversation = {
      ...conversation,
      processingLockUntilIso: lockUntilIso,
    };
    this.conversations.set(key, lockedConversation);

    return { acquired: true, conversation: lockedConversation, pendingMessages };
  }

  async releaseProcessingLock(tenantId: string, conversationId: string): Promise<void> {
    const key = this.convKey(tenantId, conversationId);
    const conv = this.conversations.get(key);
    if (conv) {
      this.conversations.set(key, { ...conv, processingLockUntilIso: null });
    }
  }

  async commitTurnResult(input: CommitTurnInput): Promise<void> {
    const key = this.convKey(input.tenantId, input.conversationId);
    const latest = this.conversations.get(key);
    this.conversations.set(key, {
      ...input.nextConversation,
      debounceVersion: latest
        ? Math.max(latest.debounceVersion, input.nextConversation.debounceVersion)
        : input.nextConversation.debounceVersion,
      inactivityVersion: latest
        ? Math.max(latest.inactivityVersion, input.nextConversation.inactivityVersion)
        : input.nextConversation.inactivityVersion,
      processingLockUntilIso: null,
    });
    const msgMap = this.messages.get(key) ?? new Map<string, Message>();
    for (const msgId of input.processedMessageIds) {
      const m = msgMap.get(msgId);
      if (m) msgMap.set(msgId, { ...m, processed: true });
    }
    msgMap.set(input.outboundMessage.messageId, input.outboundMessage);
    this.messages.set(key, msgMap);
    this.auditLogs.push({
      tenantId: input.tenantId,
      conversationId: input.conversationId,
      type: input.auditEvent.type,
    });
  }

  async getCalendarCredentials(tenantId: string): Promise<CalendarCredentials | null> {
    return this.calendarCreds.get(tenantId) ?? null;
  }

  async saveCalendarCredentials(tenantId: string, creds: CalendarCredentials): Promise<void> {
    this.calendarCreds.set(tenantId, creds);
  }

  async saveAppointment(appointment: Appointment): Promise<void> {
    this.appointments.push(appointment);
  }

  async updateTenantConfig(tenantId: string, nextConfig: TenantConfig): Promise<void> {
    this.tenants.set(tenantId, nextConfig);
  }

  async listConversations(tenantId: string, limit = 50): Promise<Conversation[]> {
    return [...this.conversations.values()]
      .filter((c) => c.tenantId === tenantId)
      .sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso))
      .slice(0, limit);
  }

  async getConversation(tenantId: string, conversationId: string): Promise<Conversation | null> {
    return this.conversations.get(this.convKey(tenantId, conversationId)) ?? null;
  }

  async listMessages(tenantId: string, conversationId: string): Promise<Message[]> {
    const msgMap = this.messages.get(this.convKey(tenantId, conversationId));
    if (!msgMap) return [];
    return [...msgMap.values()].sort((a, b) => a.createdAtIso.localeCompare(b.createdAtIso));
  }

  async setConversationMode(
    tenantId: string,
    conversationId: string,
    mode: 'BOT' | 'HUMAN',
    nowIso: string,
  ): Promise<Conversation | null> {
    const key = this.convKey(tenantId, conversationId);
    const current = this.conversations.get(key);
    if (!current) return null;
    const resumingFromHandoff = mode === 'BOT' && current.fsmState === 'HANDOFF_HUMAN';
    const nextCollectedData = { ...current.collectedData };
    if (resumingFromHandoff && nextCollectedData.urgency === 'alta') {
      delete nextCollectedData.urgency;
    }
    const updated: Conversation = {
      ...current,
      mode,
      fsmState: resumingFromHandoff ? 'INTAKE' : current.fsmState,
      collectedData: nextCollectedData,
      inactivityVersion: current.inactivityVersion + 1,
      updatedAtIso: nowIso,
    };
    this.conversations.set(key, updated);
    this.auditLogs.push({
      tenantId,
      conversationId,
      type: mode === 'HUMAN' ? 'BOT_PAUSED_BY_USER' : 'BOT_RESUMED_BY_USER',
    });
    return updated;
  }

  async resetConversation(
    tenantId: string,
    conversationId: string,
    nowIso: string,
  ): Promise<Conversation | null> {
    const key = this.convKey(tenantId, conversationId);
    const current = this.conversations.get(key);
    if (!current) return null;
    const preservedName = current.collectedData.fullName;
    const updated: Conversation = {
      ...current,
      mode: 'BOT',
      fsmState: 'INTAKE',
      collectedData: preservedName ? { fullName: preservedName } : {},
      offeredSlots: [],
      disqualificationReason: null,
      bookedSlot: null,
      offTopicCount: 0,
      processingLockUntilIso: null,
      inactivityVersion: current.inactivityVersion + 1,
      updatedAtIso: nowIso,
    };
    this.conversations.set(key, updated);
    const msgMap = this.messages.get(key);
    if (msgMap) {
      for (const [id, m] of msgMap.entries()) {
        if (m.direction === 'IN' && !m.processed) {
          msgMap.set(id, { ...m, processed: true });
        }
      }
    }
    this.auditLogs.push({
      tenantId,
      conversationId,
      type: 'CONVERSATION_RESET_BY_USER',
    });
    return updated;
  }
}
