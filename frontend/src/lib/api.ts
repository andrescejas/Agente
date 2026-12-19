import type { Conversation, Message, TenantConfig } from '@agente/shared';
import { useAuthStore } from './auth';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8080').replace(/\/$/, '');

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await useAuthStore.getState().getIdToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      Authorization: `Bearer ${token}`,
      ...(init.headers ?? {}),
    },
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`API ${res.status}: ${body}`);
  }
  return res.json() as Promise<T>;
}

export interface TenantResponse {
  tenant: TenantConfig;
  calendarConnected: boolean;
}

export interface PatchTenantPayload {
  displayName?: string;
  tone?: string;
  pricingPolicyMessage?: string;
  welcomeIntro?: string;
  bookingMode?: 'direct' | 'pre_booking';
  handoffDelaySec?: number;
  urgentAlertContact?: string;
  acceptedAreas?: string[];
  businessHours?: TenantConfig['businessHours'];
}

export const panelApi = {
  getTenant: () => apiFetch<TenantResponse>('/api/tenant'),
  patchTenant: (payload: PatchTenantPayload) =>
    apiFetch<{ tenant: TenantConfig }>('/api/tenant', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  getCalendarAuthUrl: () => apiFetch<{ authUrl: string }>('/api/calendar/auth-url'),
  listConversations: () => apiFetch<{ conversations: Conversation[] }>('/api/conversations'),
  getConversationMessages: (conversationId: string) =>
    apiFetch<{ conversation: Conversation; messages: Message[] }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    ),
  setConversationMode: (conversationId: string, mode: 'BOT' | 'HUMAN') =>
    apiFetch<{ conversation: Conversation }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/mode`,
      {
        method: 'POST',
        body: JSON.stringify({ mode }),
      },
    ),
  resetConversation: (conversationId: string) =>
    apiFetch<{ conversation: Conversation }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/reset`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
    ),
};
