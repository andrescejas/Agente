import crypto from 'node:crypto';
import type { AgentTurnOutput, CollectedData, OfferedSlot, TenantConfig } from '@agente/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  getFirstName,
  isRequestOtherSlotsMessage,
  isRescheduleOrCancelMessage,
  isShortCourtesyMessage,
  processConversationTurn,
  willNeedSlotsForTurn,
} from '../../domain/fsm.js';
import { computeAvailableSlots } from '../../domain/slots.js';
import type { AiGateway } from '../../gateways/ai.gateway.js';
import type { CalendarGateway } from '../../gateways/calendar.gateway.js';
import type { WhatsAppGateway } from '../../gateways/whatsapp.gateway.js';
import type { AgentStore } from '../../repositories/store.interface.js';

const ProcessTurnPayloadSchema = z.object({
  tenantId: z.string().min(1),
  conversationId: z.string().min(1),
  phoneNumberId: z.string().min(1),
  expectedDebounceVersion: z.number().int().positive(),
});

export interface WorkerRouteDeps {
  store: AgentStore;
  ai: AiGateway;
  whatsapp: WhatsAppGateway;
  calendar?: CalendarGateway;
  getAvailableSlots?: (tenantId: string) => Promise<OfferedSlot[]>;
  nowFn?: () => Date;
}

const AUDIO_MARKER_RE = /^\[AUDIO:([^\]]+)\]$/;
const BUTTON_MARKER_RE = /^\[BUTTON:([^\]]+)\]/;

function formatLeadSummary(
  contactPhoneE164: string,
  data: CollectedData,
  intakeFields: TenantConfig['intakeFields'],
): string {
  const labelByKey = new Map(intakeFields.map((f) => [f.key, f.label]));
  const lines = [`Teléfono: ${contactPhoneE164}`];
  for (const [k, v] of Object.entries(data)) {
    if (v !== null && v !== undefined && v !== '') {
      const label = labelByKey.get(k) ?? k;
      lines.push(`- ${label}: ${String(v)}`);
    }
  }
  return lines.join('\n');
}

async function resolveSlotsForTenant(
  tenant: TenantConfig,
  deps: WorkerRouteDeps,
  now: Date,
  searchDays = 7,
): Promise<OfferedSlot[]> {
  if (deps.getAvailableSlots) {
    return deps.getAvailableSlots(tenant.tenantId);
  }
  if (!deps.calendar) {
    return [];
  }
  const creds = await deps.store.getCalendarCredentials(tenant.tenantId);
  if (!creds) {
    return [];
  }
  const timeMinIso = now.toISOString();
  const timeMaxIso = new Date(now.getTime() + searchDays * 24 * 60 * 60 * 1000).toISOString();
  try {
    const busyIntervals = await deps.calendar.getBusyIntervals(creds, timeMinIso, timeMaxIso);
    return computeAvailableSlots({
      now,
      businessHours: tenant.businessHours,
      busyIntervals,
      maxSlots: 3,
      searchDays,
    });
  } catch (err) {
    console.warn({ tenantId: tenant.tenantId, err }, 'Error consultando Google Calendar; derivando a humano');
    return [];
  }
}

export async function registerWorkerRoutes(
  app: FastifyInstance,
  deps: WorkerRouteDeps,
): Promise<void> {
  app.post('/internal/tasks/process-turn', async (request, reply) => {
    const parsed = ProcessTurnPayloadSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid task payload', issues: parsed.error.issues });
    }

    const { tenantId, conversationId, phoneNumberId, expectedDebounceVersion } = parsed.data;
    const nowDate = deps.nowFn ? deps.nowFn() : new Date();
    const nowIso = nowDate.toISOString();

    const lockResult = await deps.store.acquireProcessingLock({
      tenantId,
      conversationId,
      expectedDebounceVersion,
      leaseSeconds: 45,
      nowIso,
    });

    if (!lockResult.acquired) {
      if (lockResult.reason === 'LOCKED') {
        return reply.code(429).send({ status: 'retry_locked' });
      }
      return reply.code(200).send({ status: 'skipped', reason: lockResult.reason });
    }

    try {
      const tenant = await deps.store.getTenantConfig(tenantId);
      if (!tenant) {
        await deps.store.releaseProcessingLock(tenantId, conversationId);
        return reply.code(200).send({ status: 'skipped', reason: 'TENANT_NOT_FOUND' });
      }

      const { conversation, pendingMessages } = lockResult;

      const sendRescheduleHandoff = async (summaryMsg: string) => {
        const firstName = getFirstName(conversation.collectedData);
        const namePrefix = firstName ? `, ${firstName}` : '';
        const slotLabel = conversation.bookedSlot?.label ?? 'tu cita agendada';
        const replyText = `Entendido${namePrefix}. Avisamos al estudio para reprogramar o cancelar el horario (${slotLabel}) sin que tengas que volver a cargar tus datos. En breve se comunican con vos.`;

        if (tenant.urgentAlertContact) {
          try {
            await deps.whatsapp.sendText(
              phoneNumberId,
              tenant.urgentAlertContact,
              `[REPROGRAMACIÓN] El cliente solicita cambiar/cancelar su cita (${slotLabel}).\nMensaje: ${summaryMsg}\n${formatLeadSummary(
                conversation.contactPhoneE164,
                conversation.collectedData,
                tenant.intakeFields,
              )}`,
            );
          } catch (alertErr) {
            request.log.warn({ err: alertErr }, 'No se pudo enviar alerta de reprogramación');
          }
        }

        const sent = await deps.whatsapp.sendText(
          phoneNumberId,
          conversation.contactPhoneE164,
          replyText,
        );
        await deps.store.commitTurnResult({
          tenantId,
          conversationId,
          nextConversation: {
            ...conversation,
            mode: 'HUMAN',
            fsmState: 'HANDOFF_HUMAN',
            updatedAtIso: nowIso,
          },
          processedMessageIds: pendingMessages.map((m) => m.messageId),
          outboundMessage: {
            messageId: sent.messageId,
            direction: 'OUT',
            sender: 'BOT',
            type: 'TEXT',
            content: replyText,
            processed: true,
            createdAtIso: nowIso,
          },
          auditEvent: {
            type: 'RESCHEDULE_HANDOFF',
            detail: { previousSlot: slotLabel },
            createdAtIso: nowIso,
          },
        });
        return reply.code(200).send({
          status: 'processed',
          nextState: 'HANDOFF_HUMAN',
          sideEffect: 'NOTIFY_LAWYER_URGENT',
        });
      };

      // Atajo determinístico para cortesías breves, botones vencidos (en cualquier estado fuera de OFFERING_SLOTS) o reprogramación
      const isClosedPostFlow =
        conversation.fsmState === 'BOOKED' ||
        conversation.fsmState === 'DISQUALIFIED' ||
        conversation.fsmState === 'CANCELLED';
      const onlyExpiredButtons =
        conversation.fsmState !== 'OFFERING_SLOTS' &&
        pendingMessages.every((m) => m.type === 'INTERACTIVE');

      if (isClosedPostFlow || onlyExpiredButtons) {
        const onlyCourtesy =
          isClosedPostFlow && pendingMessages.every((m) => isShortCourtesyMessage(m.content));
        const wantsReschedule =
          conversation.fsmState === 'BOOKED' &&
          pendingMessages.some((m) => isRescheduleOrCancelMessage(m.content));

        if (wantsReschedule) {
          return sendRescheduleHandoff(pendingMessages.map((m) => m.content).join(' '));
        }

        if (onlyExpiredButtons || onlyCourtesy) {
          const firstName = getFirstName(conversation.collectedData);
          const replyText = onlyExpiredButtons
            ? 'Ese botón de horario ya no está activo. Si necesitás iniciar otra consulta, escribinos tu mensaje por acá.'
            : firstName
              ? `¡De nada, ${firstName}! Si en algún momento necesitás iniciar otra consulta, escribinos por acá.`
              : '¡De nada! Si en algún momento necesitás iniciar otra consulta, escribinos por acá.';

          const sent = await deps.whatsapp.sendText(
            phoneNumberId,
            conversation.contactPhoneE164,
            replyText,
          );
          await deps.store.commitTurnResult({
            tenantId,
            conversationId,
            nextConversation: {
              ...conversation,
              mode: 'CLOSED',
              updatedAtIso: nowIso,
            },
            processedMessageIds: pendingMessages.map((m) => m.messageId),
            outboundMessage: {
              messageId: sent.messageId,
              direction: 'OUT',
              sender: 'BOT',
              type: 'TEXT',
              content: replyText,
              processed: true,
              createdAtIso: nowIso,
            },
            auditEvent: {
              type: onlyExpiredButtons ? 'EXPIRED_BUTTON_AFTER_CLOSE' : 'COURTESY_AFTER_CLOSE',
              detail: { state: conversation.fsmState },
              createdAtIso: nowIso,
            },
          });
          return reply.code(200).send({
            status: 'processed',
            nextState: conversation.fsmState,
            sideEffect: 'NONE',
          });
        }
      }

      // Atajo determinístico para clics en botones de horarios o pedido breve de otros horarios (0 llamadas al LLM)
      let agentOutput: AgentTurnOutput | null = null;
      if (conversation.fsmState === 'OFFERING_SLOTS') {
        for (const m of pendingMessages) {
          const match = BUTTON_MARKER_RE.exec(m.content);
          if (match?.[1]) {
            agentOutput = {
              extractedFields: {},
              intent: 'select_slot',
              selectedSlotId: match[1],
              replyText: '',
            };
            break;
          }
        }
        if (
          !agentOutput &&
          pendingMessages.length > 0 &&
          pendingMessages.every((m) => m.type === 'TEXT' && isRequestOtherSlotsMessage(m.content))
        ) {
          agentOutput = {
            extractedFields: {},
            intent: 'request_other_slots',
            selectedSlotId: null,
            replyText: '',
          };
        }
      }

      if (!agentOutput) {
        const userTexts: string[] = [];
        const audioAttachments: Array<{ buffer: Buffer; mimeType: string }> = [];

        for (const m of pendingMessages) {
          const audioMatch = AUDIO_MARKER_RE.exec(m.content);
          if (audioMatch?.[1]) {
            const media = await deps.whatsapp.downloadMedia(audioMatch[1]);
            audioAttachments.push(media);
            userTexts.push('(El usuario envió una nota de voz adjunta; transcribila y extraé los datos).');
          } else {
            userTexts.push(m.content);
          }
        }

        agentOutput = await deps.ai.analyzeTurn({
          tenant,
          conversation,
          userMessages: userTexts,
          audioAttachments,
        });
      }

      // Si llegó una nota de voz con la conversación cerrada (BOOKED / DISQUALIFIED / CANCELLED),
      // decidir tras escuchar el audio si es reprogramación, despedida/cortesía o una consulta nueva
      let effectiveConversation = conversation;
      if (isClosedPostFlow) {
        const hasNewCaseData = Boolean(
          agentOutput.extractedFields.practiceArea || agentOutput.extractedFields.summary,
        );
        const mentionsRescheduleInReply =
          !hasNewCaseData &&
          (isRescheduleOrCancelMessage(agentOutput.replyText) ||
            /(otros\s+horarios|horarios\s+disponibles|reprogramar|cambiar\s+el\s+horario)/i.test(
              agentOutput.replyText,
            ));

        if (
          conversation.fsmState === 'BOOKED' &&
          (agentOutput.intent === 'cancel_or_exit' ||
            agentOutput.intent === 'request_other_slots' ||
            agentOutput.intent === 'request_human' ||
            mentionsRescheduleInReply)
        ) {
          return sendRescheduleHandoff('(Nota de voz del cliente solicitando cancelar/reprogramar)');
        }
        if (
          !hasNewCaseData &&
          (agentOutput.intent === 'cancel_or_exit' || agentOutput.intent === 'other')
        ) {
          const firstName = getFirstName(conversation.collectedData);
          const replyText = firstName
            ? `¡De nada, ${firstName}! Si en algún momento necesitás iniciar otra consulta, escribinos por acá.`
            : '¡De nada! Si en algún momento necesitás iniciar otra consulta, escribinos por acá.';
          const sent = await deps.whatsapp.sendText(
            phoneNumberId,
            conversation.contactPhoneE164,
            replyText,
          );
          await deps.store.commitTurnResult({
            tenantId,
            conversationId,
            nextConversation: {
              ...conversation,
              mode: 'CLOSED',
              updatedAtIso: nowIso,
            },
            processedMessageIds: pendingMessages.map((m) => m.messageId),
            outboundMessage: {
              messageId: sent.messageId,
              direction: 'OUT',
              sender: 'BOT',
              type: 'TEXT',
              content: replyText,
              processed: true,
              createdAtIso: nowIso,
            },
            auditEvent: {
              type: 'COURTESY_AFTER_CLOSE',
              detail: { state: conversation.fsmState, via: 'AUDIO' },
              createdAtIso: nowIso,
            },
          });
          return reply.code(200).send({ status: 'processed', nextState: conversation.fsmState });
        }

        const preservedName = conversation.collectedData.fullName;
        effectiveConversation = {
          ...conversation,
          mode: 'BOT',
          fsmState: 'INTAKE',
          collectedData: preservedName ? { fullName: preservedName } : {},
          offeredSlots: [],
          disqualificationReason: null,
          bookedSlot: null,
        };
      }

      let availableSlots: OfferedSlot[] = [];
      if (willNeedSlotsForTurn({ tenant, conversation: effectiveConversation, agentOutput })) {
        if (effectiveConversation.fsmState === 'OFFERING_SLOTS' && agentOutput.intent === 'request_other_slots') {
          const lastOffered = effectiveConversation.offeredSlots[effectiveConversation.offeredSlots.length - 1];
          const searchStart = lastOffered
            ? new Date(new Date(lastOffered.endIso).getTime() + 60_000)
            : nowDate;
          const maxHorizonMs = nowDate.getTime() + 14 * 24 * 60 * 60 * 1000;
          const remainingDays = Math.ceil((maxHorizonMs - searchStart.getTime()) / (24 * 60 * 60 * 1000));
          if (remainingDays > 0) {
            availableSlots = await resolveSlotsForTenant(tenant, deps, searchStart, remainingDays);
          }
        } else {
          availableSlots = await resolveSlotsForTenant(tenant, deps, nowDate);
        }
      }

      let turnResult = processConversationTurn({
        tenant,
        conversation: effectiveConversation,
        agentOutput,
        availableSlots,
        nowIso,
      });

      // Ejecución de side-effects (Calendar anti-colisión + alertas al abogado)
      if (turnResult.sideEffect.type === 'CREATE_BOOKING') {
        const { slot, bookingMode } = turnResult.sideEffect;
        const creds = deps.calendar ? await deps.store.getCalendarCredentials(tenantId) : null;
        let googleEventId: string | null = null;
        let slotCollision = false;
        let calendarFailed = false;

        if (deps.calendar && creds) {
          try {
            // Revalidación anti-colisión justo antes de insertar en Google Calendar
            const busyNow = await deps.calendar.getBusyIntervals(creds, slot.startIso, slot.endIso);
            if (busyNow.length > 0) {
              slotCollision = true;
            } else {
              const prefix = bookingMode === 'pre_booking' ? '[PRE-RESERVA] ' : '';
              const leadName = String(turnResult.nextConversation.collectedData.fullName ?? 'Lead');
              const summary = `${prefix}Consulta ${tenant.displayName} - ${leadName}`;
              const description = formatLeadSummary(
                conversation.contactPhoneE164,
                turnResult.nextConversation.collectedData,
                tenant.intakeFields,
              );
              const created = await deps.calendar.createEvent(creds, {
                summary,
                description,
                startIso: slot.startIso,
                endIso: slot.endIso,
                timezone: tenant.businessHours.timezone,
              });
              googleEventId = created.googleEventId;
            }
          } catch (calErr) {
            request.log.warn({ err: calErr, tenantId }, 'Error en Google Calendar al crear cita; derivando a humano');
            calendarFailed = true;
          }
        }

        if (calendarFailed) {
          turnResult = {
            nextConversation: {
              ...conversation,
              mode: 'HUMAN',
              fsmState: 'HANDOFF_HUMAN',
              collectedData: turnResult.nextConversation.collectedData,
              offeredSlots: [],
              bookedSlot: null,
              updatedAtIso: nowIso,
            },
            outbound: {
              text: 'Recibimos tu elección de horario, pero no pudimos acceder a la agenda automática en este momento. Derivamos tu ficha al estudio para confirmarte la cita a la brevedad.',
            },
            sideEffect: {
              type: 'NOTIFY_LAWYER_URGENT',
              reason: `Error al acceder a Google Calendar (revisar conexión/reconectar Calendar). Horario elegido: ${slot.label}.`,
            },
          };
        } else if (slotCollision) {
          const freshSlots = await resolveSlotsForTenant(tenant, deps, nowDate);
          turnResult = {
            nextConversation: {
              ...conversation,
              mode: freshSlots.length > 0 ? 'BOT' : 'HUMAN',
              fsmState: freshSlots.length > 0 ? 'OFFERING_SLOTS' : 'HANDOFF_HUMAN',
              offeredSlots: freshSlots,
              bookedSlot: null,
              updatedAtIso: nowIso,
            },
            outbound:
              freshSlots.length > 0
                ? {
                    text: 'Ese horario acaba de ocuparse en la agenda. Por favor elegí otra opción disponible:',
                    buttons: freshSlots.map((s) => ({ id: s.slotId, title: s.label })),
                  }
                : {
                    text: 'Ese horario acaba de ocuparse y no quedan huecos automáticos cercanos. Derivamos tu ficha al estudio para coordinar.',
                  },
            sideEffect: { type: 'NONE' },
          };
        } else {
          const leadName = String(turnResult.nextConversation.collectedData.fullName ?? 'Lead');
          const summary = `Consulta ${tenant.displayName} - ${leadName}`;
          await deps.store.saveAppointment({
            appointmentId: `appt_${crypto.randomUUID()}`,
            tenantId,
            conversationId,
            contactPhoneE164: conversation.contactPhoneE164,
            slot,
            bookingMode,
            status: bookingMode === 'direct' ? 'CONFIRMED' : 'PENDING_APPROVAL',
            googleEventId,
            summary,
            collectedData: turnResult.nextConversation.collectedData,
            createdAtIso: nowIso,
          });

          if (tenant.urgentAlertContact) {
            const tag = bookingMode === 'direct' ? '[CITA CONFIRMADA]' : '[PRE-RESERVA]';
            try {
              await deps.whatsapp.sendText(
                phoneNumberId,
                tenant.urgentAlertContact,
                `${tag} ${slot.label}\n${formatLeadSummary(
                  conversation.contactPhoneE164,
                  turnResult.nextConversation.collectedData,
                  tenant.intakeFields,
                )}`,
              );
            } catch (alertErr) {
              request.log.warn(
                { err: alertErr, urgentAlertContact: tenant.urgentAlertContact },
                'No se pudo enviar la alerta de cita al abogado (no bloquea confirmación al cliente)',
              );
            }
          }
        }
      } else if (
        turnResult.sideEffect.type === 'NOTIFY_LAWYER_URGENT' &&
        tenant.urgentAlertContact
      ) {
        try {
          await deps.whatsapp.sendText(
            phoneNumberId,
            tenant.urgentAlertContact,
            `[URGENTE] ${turnResult.sideEffect.reason}\n${formatLeadSummary(
              conversation.contactPhoneE164,
              turnResult.nextConversation.collectedData,
              tenant.intakeFields,
            )}`,
          );
        } catch (alertErr) {
          request.log.warn(
            { err: alertErr, urgentAlertContact: tenant.urgentAlertContact },
            'No se pudo enviar la alerta urgente al abogado',
          );
        }
      }

      const sent =
        turnResult.outbound.buttons && turnResult.outbound.buttons.length > 0
          ? await deps.whatsapp.sendInteractiveButtons(
              phoneNumberId,
              conversation.contactPhoneE164,
              turnResult.outbound.text,
              turnResult.outbound.buttons,
            )
          : await deps.whatsapp.sendText(
              phoneNumberId,
              conversation.contactPhoneE164,
              turnResult.outbound.text,
            );

      await deps.store.commitTurnResult({
        tenantId,
        conversationId,
        nextConversation: turnResult.nextConversation,
        processedMessageIds: pendingMessages.map((m) => m.messageId),
        outboundMessage: {
          messageId: sent.messageId,
          direction: 'OUT',
          sender: 'BOT',
          type: turnResult.outbound.buttons ? 'INTERACTIVE' : 'TEXT',
          content: turnResult.outbound.text,
          processed: true,
          createdAtIso: nowIso,
        },
        auditEvent: {
          type: `FSM_${turnResult.nextConversation.fsmState}`,
          detail: {
            prevState: conversation.fsmState,
            nextState: turnResult.nextConversation.fsmState,
            sideEffect: turnResult.sideEffect.type,
          },
          createdAtIso: nowIso,
        },
      });

      return reply.code(200).send({
        status: 'processed',
        nextState: turnResult.nextConversation.fsmState,
        sideEffect: turnResult.sideEffect.type,
      });
    } catch (err) {
      await deps.store.releaseProcessingLock(tenantId, conversationId);
      throw err;
    }
  });
}
