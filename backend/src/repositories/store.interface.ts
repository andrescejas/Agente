import type { Appointment, Conversation, Message, TenantConfig } from '@agente/shared';
import type { CalendarCredentials } from '../gateways/calendar.gateway.js';

export interface ChannelRoute {
  channelKey: string;
  tenantId: string;
  phoneNumberId: string;
  active: boolean;
}

export interface SaveInboundInput {
  tenantId: string;
  conversationId: string;
  contactPhoneE164: string;
  initialMode: 'WAITING_HUMAN' | 'BOT';
  message: Message;
  nowIso: string;
}

export interface SaveInboundResult {
  duplicate: boolean;
  conversation: Conversation;
}

export interface AcquireLockInput {
  tenantId: string;
  conversationId: string;
  expectedDebounceVersion: number;
  leaseSeconds: number;
  nowIso: string;
}

export type AcquireLockResult =
  | {
      acquired: true;
      conversation: Conversation;
      pendingMessages: Message[];
    }
  | {
      acquired: false;
      reason: 'NOT_FOUND' | 'STALE_VERSION' | 'NOT_BOT_MODE' | 'LOCKED' | 'NO_PENDING_MESSAGES';
    };

export interface CommitTurnInput {
  tenantId: string;
  conversationId: string;
  nextConversation: Conversation;
  processedMessageIds: string[];
  outboundMessage: Message;
  auditEvent: {
    type: string;
    detail: Record<string, unknown>;
    createdAtIso: string;
  };
}

export interface AgentStore {
  resolveChannelRoute(channelKey: string): Promise<ChannelRoute | null>;
  getTenantConfig(tenantId: string): Promise<TenantConfig | null>;
  saveInboundMessageIdempotent(input: SaveInboundInput): Promise<SaveInboundResult>;
  acquireProcessingLock(input: AcquireLockInput): Promise<AcquireLockResult>;
  releaseProcessingLock(tenantId: string, conversationId: string): Promise<void>;
  commitTurnResult(input: CommitTurnInput): Promise<void>;
  getCalendarCredentials(tenantId: string): Promise<CalendarCredentials | null>;
  saveCalendarCredentials(tenantId: string, creds: CalendarCredentials): Promise<void>;
  saveAppointment(appointment: Appointment): Promise<void>;
  updateTenantConfig(tenantId: string, nextConfig: TenantConfig): Promise<void>;
  listConversations(tenantId: string, limit?: number): Promise<Conversation[]>;
  getConversation(tenantId: string, conversationId: string): Promise<Conversation | null>;
  listMessages(tenantId: string, conversationId: string): Promise<Message[]>;
  setConversationMode(
    tenantId: string,
    conversationId: string,
    mode: 'BOT' | 'HUMAN',
    nowIso: string,
  ): Promise<Conversation | null>;
  resetConversation(
    tenantId: string,
    conversationId: string,
    nowIso: string,
  ): Promise<Conversation | null>;
}
