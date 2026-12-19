import {
  ConversationSchema,
  MessageSchema,
  TenantConfigSchema,
  type Appointment,
  type Conversation,
  type Message,
  type TenantConfig,
} from '@agente/shared';
import type { Firestore } from 'firebase-admin/firestore';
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

export class FirestoreAgentStore implements AgentStore {
  constructor(private readonly db: Firestore) {}

  async resolveChannelRoute(channelKey: string): Promise<ChannelRoute | null> {
    const snap = await this.db.collection('channelRoutes').doc(channelKey).get();
    if (!snap.exists) return null;
    const data = snap.data();
    if (!data || data.active !== true || typeof data.tenantId !== 'string') return null;
    return {
      channelKey,
      tenantId: data.tenantId,
      phoneNumberId: String(data.phoneNumberId ?? ''),
      active: true,
    };
  }

  async getTenantConfig(tenantId: string): Promise<TenantConfig | null> {
    const snap = await this.db.collection('tenants').doc(tenantId).get();
    if (!snap.exists) return null;
    return TenantConfigSchema.parse(snap.data());
  }

  async saveInboundMessageIdempotent(input: SaveInboundInput): Promise<SaveInboundResult> {
    const convRef = this.db
      .collection('tenants')
      .doc(input.tenantId)
      .collection('conversations')
      .doc(input.conversationId);
    const msgRef = convRef.collection('messages').doc(input.message.messageId);

    return this.db.runTransaction(async (tx) => {
      const [convSnap, msgSnap] = await Promise.all([tx.get(convRef), tx.get(msgRef)]);

      if (msgSnap.exists) {
        const existingConv = convSnap.exists
          ? ConversationSchema.parse(convSnap.data())
          : ConversationSchema.parse({
              conversationId: input.conversationId,
              tenantId: input.tenantId,
              contactPhoneE164: input.contactPhoneE164,
              mode: input.initialMode,
              fsmState: 'INTAKE',
              createdAtIso: input.nowIso,
              updatedAtIso: input.nowIso,
            });
        return { duplicate: true, conversation: existingConv };
      }

      let conversation: Conversation;
      if (!convSnap.exists) {
        conversation = ConversationSchema.parse({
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
      } else {
        const current = ConversationSchema.parse(convSnap.data());
        if (current.mode === 'CLOSED') {
          if (
            input.message.type === 'INTERACTIVE' ||
            input.message.type === 'AUDIO' ||
            isShortCourtesyMessage(input.message.content) ||
            (current.fsmState === 'BOOKED' && isRescheduleOrCancelMessage(input.message.content))
          ) {
            // Cortesía, botón vencido o pedido de reprogramación tras cierre: mantener estado/cita intactos
            conversation = {
              ...current,
              mode: 'BOT',
              debounceVersion: current.debounceVersion + 1,
              inactivityVersion: current.inactivityVersion + 1,
              updatedAtIso: input.nowIso,
            };
          } else {
            // Reapertura automática de nueva consulta tras cierre previo (BOOKED / DISQUALIFIED):
            // limpia datos del caso anterior pero conserva fullName si ya conocemos a la persona.
            const preservedName = current.collectedData.fullName;
            conversation = {
              ...current,
              mode: input.initialMode,
              fsmState: 'INTAKE',
              collectedData: preservedName ? { fullName: preservedName } : {},
              offeredSlots: [],
              disqualificationReason: null,
              bookedSlot: null,
              debounceVersion: current.debounceVersion + 1,
              inactivityVersion: current.inactivityVersion + 1,
              updatedAtIso: input.nowIso,
            };
          }
        } else {
          const INACTIVE_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
          const idleMs =
            new Date(input.nowIso).getTime() - new Date(current.updatedAtIso).getTime();
          const expiredActiveIntake =
            current.mode === 'BOT' &&
            (current.fsmState === 'INTAKE' || current.fsmState === 'OFFERING_SLOTS') &&
            input.message.type !== 'INTERACTIVE' &&
            idleMs >= INACTIVE_SESSION_TTL_MS;

          if (expiredActiveIntake) {
            const preservedName = current.collectedData.fullName;
            conversation = {
              ...current,
              mode: input.initialMode,
              fsmState: 'INTAKE',
              collectedData: preservedName ? { fullName: preservedName } : {},
              offeredSlots: [],
              disqualificationReason: null,
              bookedSlot: null,
              debounceVersion: current.debounceVersion + 1,
              inactivityVersion: current.inactivityVersion + 1,
              updatedAtIso: input.nowIso,
            };
          } else {
            conversation = {
              ...current,
              debounceVersion: current.debounceVersion + 1,
              inactivityVersion: current.inactivityVersion + 1,
              updatedAtIso: input.nowIso,
            };
          }
        }
      }

      tx.set(convRef, conversation);
      tx.set(msgRef, input.message);

      return { duplicate: false, conversation };
    });
  }

  async acquireProcessingLock(input: AcquireLockInput): Promise<AcquireLockResult> {
    const convRef = this.db
      .collection('tenants')
      .doc(input.tenantId)
      .collection('conversations')
      .doc(input.conversationId);

    const pendingQuery = convRef
      .collection('messages')
      .where('direction', '==', 'IN')
      .where('processed', '==', false)
      .orderBy('createdAtIso', 'asc');

    return this.db.runTransaction(async (tx) => {
      const [convSnap, pendingSnap] = await Promise.all([tx.get(convRef), tx.get(pendingQuery)]);
      if (!convSnap.exists) {
        return { acquired: false, reason: 'NOT_FOUND' };
      }

      const conversation = ConversationSchema.parse(convSnap.data());

      if (conversation.mode !== 'BOT') {
        return { acquired: false, reason: 'NOT_BOT_MODE' };
      }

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

      const pendingMessages: Message[] = pendingSnap.docs.map((d) => MessageSchema.parse(d.data()));
      if (pendingMessages.length === 0) {
        return { acquired: false, reason: 'NO_PENDING_MESSAGES' };
      }

      const lockUntilIso = new Date(nowMs + input.leaseSeconds * 1000).toISOString();
      const lockedConversation: Conversation = {
        ...conversation,
        processingLockUntilIso: lockUntilIso,
      };
      tx.update(convRef, { processingLockUntilIso: lockUntilIso });

      return {
        acquired: true,
        conversation: lockedConversation,
        pendingMessages,
      };
    });
  }

  async releaseProcessingLock(tenantId: string, conversationId: string): Promise<void> {
    const convRef = this.db
      .collection('tenants')
      .doc(tenantId)
      .collection('conversations')
      .doc(conversationId);
    await convRef.update({ processingLockUntilIso: null });
  }

  async commitTurnResult(input: CommitTurnInput): Promise<void> {
    const tenantRef = this.db.collection('tenants').doc(input.tenantId);
    const convRef = tenantRef.collection('conversations').doc(input.conversationId);
    const outMsgRef = convRef.collection('messages').doc(input.outboundMessage.messageId);
    const auditRef = tenantRef.collection('auditLogs').doc();

    const batch = this.db.batch();
    // Usar update sin tocar debounceVersion/inactivityVersion para evitar lost updates
    // si llega un mensaje nuevo mientras el LLM está procesando el turno actual.
    batch.update(convRef, {
      mode: input.nextConversation.mode,
      fsmState: input.nextConversation.fsmState,
      collectedData: input.nextConversation.collectedData,
      offeredSlots: input.nextConversation.offeredSlots,
      disqualificationReason: input.nextConversation.disqualificationReason,
      bookedSlot: input.nextConversation.bookedSlot,
      privacyNoticeSent: input.nextConversation.privacyNoticeSent,
      offTopicCount: input.nextConversation.offTopicCount ?? 0,
      updatedAtIso: input.nextConversation.updatedAtIso,
      processingLockUntilIso: null,
    });

    for (const msgId of input.processedMessageIds) {
      batch.update(convRef.collection('messages').doc(msgId), { processed: true });
    }

    batch.set(outMsgRef, input.outboundMessage);
    batch.set(auditRef, {
      conversationId: input.conversationId,
      ...input.auditEvent,
    });

    await batch.commit();
  }

  async getCalendarCredentials(tenantId: string): Promise<CalendarCredentials | null> {
    const snap = await this.db
      .collection('tenants')
      .doc(tenantId)
      .collection('integrations')
      .doc('google_calendar')
      .get();
    if (!snap.exists) return null;
    const data = snap.data();
    if (!data || typeof data.refreshToken !== 'string') return null;
    return {
      refreshToken: data.refreshToken,
      calendarId: typeof data.calendarId === 'string' ? data.calendarId : 'primary',
    };
  }

  async saveCalendarCredentials(tenantId: string, creds: CalendarCredentials): Promise<void> {
    await this.db
      .collection('tenants')
      .doc(tenantId)
      .collection('integrations')
      .doc('google_calendar')
      .set({
        refreshToken: creds.refreshToken,
        calendarId: creds.calendarId,
        updatedAtIso: new Date().toISOString(),
      });
  }

  async saveAppointment(appointment: Appointment): Promise<void> {
    await this.db
      .collection('tenants')
      .doc(appointment.tenantId)
      .collection('appointments')
      .doc(appointment.appointmentId)
      .set(appointment);
  }

  async updateTenantConfig(tenantId: string, nextConfig: TenantConfig): Promise<void> {
    await this.db.collection('tenants').doc(tenantId).set(nextConfig);
  }

  async listConversations(tenantId: string, limit = 50): Promise<Conversation[]> {
    const snap = await this.db
      .collection('tenants')
      .doc(tenantId)
      .collection('conversations')
      .orderBy('updatedAtIso', 'desc')
      .limit(limit)
      .get();
    return snap.docs.map((d) => ConversationSchema.parse(d.data()));
  }

  async getConversation(tenantId: string, conversationId: string): Promise<Conversation | null> {
    const snap = await this.db
      .collection('tenants')
      .doc(tenantId)
      .collection('conversations')
      .doc(conversationId)
      .get();
    return snap.exists ? ConversationSchema.parse(snap.data()) : null;
  }

  async listMessages(tenantId: string, conversationId: string): Promise<Message[]> {
    const snap = await this.db
      .collection('tenants')
      .doc(tenantId)
      .collection('conversations')
      .doc(conversationId)
      .collection('messages')
      .orderBy('createdAtIso', 'asc')
      .get();
    return snap.docs.map((d) => MessageSchema.parse(d.data()));
  }

  async setConversationMode(
    tenantId: string,
    conversationId: string,
    mode: 'BOT' | 'HUMAN',
    nowIso: string,
  ): Promise<Conversation | null> {
    const tenantRef = this.db.collection('tenants').doc(tenantId);
    const convRef = tenantRef.collection('conversations').doc(conversationId);

    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(convRef);
      if (!snap.exists) return null;
      const current = ConversationSchema.parse(snap.data());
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
      tx.set(convRef, updated);
      tx.set(tenantRef.collection('auditLogs').doc(), {
        conversationId,
        type: mode === 'HUMAN' ? 'BOT_PAUSED_BY_USER' : 'BOT_RESUMED_BY_USER',
        detail: { prevMode: current.mode, nextMode: mode },
        createdAtIso: nowIso,
      });
      return updated;
    });
  }

  async resetConversation(
    tenantId: string,
    conversationId: string,
    nowIso: string,
  ): Promise<Conversation | null> {
    const tenantRef = this.db.collection('tenants').doc(tenantId);
    const convRef = tenantRef.collection('conversations').doc(conversationId);
    const pendingQuery = convRef
      .collection('messages')
      .where('direction', '==', 'IN')
      .where('processed', '==', false);

    return this.db.runTransaction(async (tx) => {
      const [snap, pendingSnap] = await Promise.all([tx.get(convRef), tx.get(pendingQuery)]);
      if (!snap.exists) return null;
      const current = ConversationSchema.parse(snap.data());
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
      tx.set(convRef, updated);
      for (const doc of pendingSnap.docs) {
        tx.update(doc.ref, { processed: true });
      }
      tx.set(tenantRef.collection('auditLogs').doc(), {
        conversationId,
        type: 'CONVERSATION_RESET_BY_USER',
        detail: { prevMode: current.mode, prevState: current.fsmState },
        createdAtIso: nowIso,
      });
      return updated;
    });
  }
}
