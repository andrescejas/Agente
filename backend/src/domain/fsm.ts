import type {
  AgentTurnOutput,
  CollectedData,
  Conversation,
  IntakeField,
  OfferedSlot,
  TenantConfig,
} from '@agente/shared';
import { evaluateQualificationRules } from './rules.js';

export interface InteractiveButton {
  id: string;
  title: string;
}

export interface TurnOutboundMessage {
  text: string;
  buttons?: InteractiveButton[];
}

export type TurnSideEffect =
  | { type: 'NONE' }
  | { type: 'NOTIFY_LAWYER_URGENT'; reason: string }
  | { type: 'CREATE_BOOKING'; slot: OfferedSlot; bookingMode: 'direct' | 'pre_booking' };

export interface ProcessTurnInput {
  tenant: TenantConfig;
  conversation: Conversation;
  agentOutput: AgentTurnOutput;
  /** Slots reales calculados desde Google Calendar (solo usados si el turno pasa a OFFERING_SLOTS) */
  availableSlots?: OfferedSlot[];
  nowIso: string;
}

export interface ProcessTurnResult {
  nextConversation: Conversation;
  outbound: TurnOutboundMessage;
  sideEffect: TurnSideEffect;
}

const COURTESY_RE =
  /^(gracias|muchas gracias|mil gracias|ok|okay|dale|genial|perfecto|barbaro|bárbaro|listo|excelente|saludos|chau|adios|adiós|hasta luego|buenisimo|buenísimo|👍+|🙏+|👌+)[!.\s]*$/i;

/**
 * Detecta agradecimientos o cierres breves (ej. "gracias", "dale", "ok")
 * para no reabrir innecesariamente una consulta recién agendada o cerrada.
 */
export function isShortCourtesyMessage(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 35) return false;
  return COURTESY_RE.test(trimmed);
}

const RESCHEDULE_RE =
  /(reprogramar|cancelar|anular|cambiar\s+(el\s+|la\s+|de\s+)?(horario|turno|cita|fecha|reuni[oó]n|d[ií]a)|mover\s+(el\s+|la\s+)?(horario|turno|cita|reuni[oó]n)|no\s+(puedo|voy\s+a\s+poder)|otro\s+(horario|d[ií]a)|otra\s+(fecha|hora))/i;

/**
 * Detecta si un cliente que ya agendó (BOOKED) pide cambiar o cancelar el turno.
 */
export function isRescheduleOrCancelMessage(text: string): boolean {
  return RESCHEDULE_RE.test(text.trim());
}

/**
 * Extrae el primer nombre del usuario (si existe) para personalizar respuestas fijas.
 */
export function getFirstName(data: CollectedData): string | null {
  const raw = data.fullName;
  if (typeof raw !== 'string') return null;
  const first = raw.trim().split(/\s+/)[0];
  return first && first.length >= 2 ? first : null;
}

/**
 * Fusiona solo los campos declarados en tenant.intakeFields y valida opciones enum
 * para evitar que el LLM inyecte valores fuera de contrato.
 */
export function mergeValidatedFields(
  fields: IntakeField[],
  existing: CollectedData,
  extracted: CollectedData,
): CollectedData {
  const merged: CollectedData = { ...existing };
  const fieldMap = new Map(fields.map((f) => [f.key, f]));

  for (const [key, rawValue] of Object.entries(extracted)) {
    const schema = fieldMap.get(key);
    if (!schema || rawValue === null || rawValue === undefined || rawValue === '') {
      continue;
    }

    if (schema.type === 'boolean') {
      if (typeof rawValue === 'boolean') {
        merged[key] = rawValue;
      }
      continue;
    }

    const strVal = String(rawValue).trim();
    if (!strVal) continue;

    if (schema.type === 'enum' && schema.options) {
      const matched = schema.options.find((opt) => opt.toLowerCase() === strVal.toLowerCase());
      if (matched) {
        merged[key] = matched;
      }
      continue;
    }

    merged[key] = strVal;
  }

  return merged;
}

export function getMissingRequiredFields(
  fields: IntakeField[],
  collected: CollectedData,
): IntakeField[] {
  return fields.filter((f) => {
    if (!f.required) return false;
    const val = collected[f.key];
    return val === undefined || val === null || val === '';
  });
}

function appendPrivacyIfNeeded(
  text: string,
  tenant: TenantConfig,
  privacyNoticeSent: boolean,
): { text: string; privacyNoticeSent: boolean } {
  if (privacyNoticeSent) {
    return { text, privacyNoticeSent: true };
  }
  return {
    text: `${text}\n\n_${tenant.privacyNotice}_`,
    privacyNoticeSent: true,
  };
}

/**
 * Motor determinístico de transiciones (FSM).
 * El LLM nunca decide transiciones críticas ni inventa horarios.
 */
export function processConversationTurn(input: ProcessTurnInput): ProcessTurnResult {
  const { tenant, conversation, agentOutput, nowIso } = input;
  const mergedData = mergeValidatedFields(
    tenant.intakeFields,
    conversation.collectedData,
    agentOutput.extractedFields,
  );

  // 1. Solicitud explícita de hablar con un humano
  if (agentOutput.intent === 'request_human') {
    return {
      nextConversation: {
        ...conversation,
        mode: 'HUMAN',
        fsmState: 'HANDOFF_HUMAN',
        collectedData: mergedData,
        updatedAtIso: nowIso,
      },
      outbound: {
        text: 'Derivamos tu consulta a una persona del estudio. En breve se pondrán en contacto con vos.',
      },
      sideEffect: {
        type: 'NOTIFY_LAWYER_URGENT',
        reason: 'El cliente solicitó hablar directamente con un humano.',
      },
    };
  }

  // 2. Estado OFFERING_SLOTS: validar selección contra offeredSlots persistidos
  if (conversation.fsmState === 'OFFERING_SLOTS') {
    const selected = agentOutput.selectedSlotId
      ? conversation.offeredSlots.find((s) => s.slotId === agentOutput.selectedSlotId)
      : undefined;

    if (selected) {
      const firstName = getFirstName(mergedData);
      const namePrefix = firstName ? `, ${firstName}` : '';
      const tzLabel = tenant.businessHours.timezone.startsWith('America/Argentina/')
        ? 'hora Argentina'
        : tenant.businessHours.timezone;
      const confirmationText =
        tenant.bookingMode === 'direct'
          ? `Perfecto${namePrefix}, quedó confirmada tu consulta para el ${selected.label} hs (${tzLabel}).`
          : `Perfecto${namePrefix}, dejamos pre-reservado el horario ${selected.label} hs (${tzLabel}). El estudio te confirmará la cita a la brevedad.`;

      return {
        nextConversation: {
          ...conversation,
          mode: 'CLOSED',
          fsmState: 'BOOKED',
          collectedData: mergedData,
          bookedSlot: selected,
          updatedAtIso: nowIso,
        },
        outbound: { text: confirmationText },
        sideEffect: {
          type: 'CREATE_BOOKING',
          slot: selected,
          bookingMode: tenant.bookingMode,
        },
      };
    }

    // Usuario rechazó los horarios ofrecidos y pidió otras opciones
    if (agentOutput.intent === 'request_other_slots') {
      const nextSlots = (input.availableSlots ?? []).slice(0, 3);
      const pricingPrefix = agentOutput.askedAboutPricing
        ? `${tenant.pricingPolicyMessage}\n\n`
        : '';
      if (nextSlots.length > 0) {
        return {
          nextConversation: {
            ...conversation,
            fsmState: 'OFFERING_SLOTS',
            collectedData: mergedData,
            offeredSlots: nextSlots,
            updatedAtIso: nowIso,
          },
          outbound: {
            text: `${pricingPrefix}Sin problema. Te paso otros horarios disponibles:`,
            buttons: nextSlots.map((s) => ({ id: s.slotId, title: s.label })),
          },
          sideEffect: { type: 'NONE' },
        };
      }

      return {
        nextConversation: {
          ...conversation,
          mode: 'HUMAN',
          fsmState: 'HANDOFF_HUMAN',
          collectedData: mergedData,
          offeredSlots: [],
          updatedAtIso: nowIso,
        },
        outbound: {
          text: `${pricingPrefix}Entendido. No quedan más horarios automáticos cercanos disponibles, así que derivamos tu consulta al estudio para coordinar un horario manualmente con vos.`,
        },
        sideEffect: {
          type: 'NOTIFY_LAWYER_URGENT',
          reason: 'Lead calificado solicitó otros horarios fuera de las opciones ofrecidas.',
        },
      };
    }

    // Selección inválida o texto libre sin elegir botón -> re-ofrecer botones reales
    const pricingPrefix = agentOutput.askedAboutPricing
      ? `${tenant.pricingPolicyMessage}\n\n`
      : '';
    return {
      nextConversation: {
        ...conversation,
        collectedData: mergedData,
        updatedAtIso: nowIso,
      },
      outbound: {
        text: `${pricingPrefix}Por favor, elegí uno de los horarios disponibles usando los botones:`,
        buttons: conversation.offeredSlots.slice(0, 3).map((s) => ({
          id: s.slotId,
          title: s.label,
        })),
      },
      sideEffect: { type: 'NONE' },
    };
  }

  // 3. Estado INTAKE: evaluación temprana de reglas (descarte o urgencia inmediata)
  const ruleResult = evaluateQualificationRules(tenant.rules, mergedData);

  if (ruleResult.status === 'DISQUALIFY') {
    return {
      nextConversation: {
        ...conversation,
        mode: 'CLOSED',
        fsmState: 'DISQUALIFIED',
        collectedData: mergedData,
        disqualificationReason: ruleResult.reason,
        updatedAtIso: nowIso,
      },
      outbound: { text: tenant.disqualifiedMessage },
      sideEffect: { type: 'NONE' },
    };
  }

  if (ruleResult.status === 'URGENT_HANDOFF') {
    return {
      nextConversation: {
        ...conversation,
        mode: 'HUMAN',
        fsmState: 'HANDOFF_HUMAN',
        collectedData: mergedData,
        updatedAtIso: nowIso,
      },
      outbound: { text: tenant.urgentHandoffMessage },
      sideEffect: {
        type: 'NOTIFY_LAWYER_URGENT',
        reason: ruleResult.reason,
      },
    };
  }

  // 4. Verificar si faltan campos obligatorios
  const missingFields = getMissingRequiredFields(tenant.intakeFields, mergedData);
  if (missingFields.length > 0) {
    const extractedAnythingNew =
      Object.keys(mergedData).length > Object.keys(conversation.collectedData).length ||
      Object.entries(mergedData).some(([k, v]) => conversation.collectedData[k] !== v);

    let reply = agentOutput.replyText;

    // Capa 4: bloqueo determinístico de charla fuera de tema (fútbol, recetas, etc.)
    if (agentOutput.intent === 'other' && !extractedAnythingNew) {
      const nextFieldLabel = missingFields[0]!.label.toLowerCase();
      reply = `Solo puedo asistirte con consultas para ${tenant.displayName}. Para continuar, ¿me indicás tu ${nextFieldLabel}?`;
    } else if (agentOutput.intent === 'ask_professional_advice') {
      // Guardrail obligatorio si el cliente pidió asesoramiento profesional
      reply = `${tenant.professionalDisclaimer}\n\n${reply}`;
    }

    if (agentOutput.askedAboutPricing) {
      reply = `${tenant.pricingPolicyMessage}\n\n${reply}`;
    }

    const withPrivacy = appendPrivacyIfNeeded(reply, tenant, conversation.privacyNoticeSent);

    return {
      nextConversation: {
        ...conversation,
        fsmState: 'INTAKE',
        collectedData: mergedData,
        privacyNoticeSent: withPrivacy.privacyNoticeSent,
        updatedAtIso: nowIso,
      },
      outbound: { text: withPrivacy.text },
      sideEffect: { type: 'NONE' },
    };
  }

  // 5. Todos los campos completos y calificado -> ofrecer slots reales de Google Calendar
  const pricingPrefix = agentOutput.askedAboutPricing
    ? `${tenant.pricingPolicyMessage}\n\n`
    : '';
  const slots = (input.availableSlots ?? []).slice(0, 3);
  if (slots.length === 0) {
    return {
      nextConversation: {
        ...conversation,
        mode: 'HUMAN',
        fsmState: 'HANDOFF_HUMAN',
        collectedData: mergedData,
        updatedAtIso: nowIso,
      },
      outbound: {
        text: `${pricingPrefix}Gracias por los datos. En este momento no hay horarios automáticos disponibles en agenda; derivamos tu ficha al estudio para coordinar un turno.`,
      },
      sideEffect: {
        type: 'NOTIFY_LAWYER_URGENT',
        reason: 'Lead calificado sin slots disponibles en Google Calendar.',
      },
    };
  }

  const firstName = getFirstName(mergedData);
  const thanksPrefix = firstName ? `Gracias por la información, ${firstName}.` : 'Gracias por la información.';

  return {
    nextConversation: {
      ...conversation,
      fsmState: 'OFFERING_SLOTS',
      collectedData: mergedData,
      offeredSlots: slots,
      updatedAtIso: nowIso,
    },
    outbound: {
      text: `${pricingPrefix}${thanksPrefix} Tu consulta califica para coordinar una reunión. Elegí uno de los próximos horarios disponibles:`,
      buttons: slots.map((s) => ({ id: s.slotId, title: s.label })),
    },
    sideEffect: { type: 'NONE' },
  };
}
