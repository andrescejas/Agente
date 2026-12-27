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
  /^(muchas|gracias|muchas gracias|mil gracias|ok|okay|dale|genial|perfecto|barbaro|bárbaro|listo|excelente|saludos|chau|adios|adiós|hasta luego|buenisimo|buenísimo|👍+|🙏+|👌+)[!.\s]*$/i;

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
  /(reprogramar|cancelar|anular|cambiar\s+(el\s+|la\s+|de\s+)?(horario|turno|cita|fecha|reuni[oó]n|d[ií]a)|mover\s+(el\s+|la\s+)?(horario|turno|cita|reuni[oó]n)|no\s+(puedo|voy\s+a\s+poder)|otro\s+(horario|d[ií]a)|otra\s+(fecha|hora)|me\s+equivoqu[eé]|eleg[ií]\s+mal|horario\s+equivocado|no\s+era\s+ese)/i;

/**
 * Detecta si un cliente que ya agendó (BOOKED) pide cambiar o cancelar el turno.
 */
export function isRescheduleOrCancelMessage(text: string): boolean {
  return RESCHEDULE_RE.test(text.trim());
}

const OTHER_SLOTS_RE =
  /^(\s*(otros?|m[aá]s(\s+horarios?)?|ningun[oa]?|siguiente|ver\s+m[aá]s|no\s+puedo|otro\s+d[ií]a|otra\s+(fecha|hora|opci[oó]n)|otros\s+horarios?)\s*[.!?]*)$/i;

/**
 * Detecta pedidos breves de otros horarios cuando el flujo ya está en OFFERING_SLOTS.
 */
export function isRequestOtherSlotsMessage(text: string): boolean {
  return OTHER_SLOTS_RE.test(text.trim());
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

const FULL_WEEKDAY_MAP: Record<string, string> = {
  Lun: 'Lunes',
  Mar: 'Martes',
  Mié: 'Miércoles',
  Jue: 'Jueves',
  Vie: 'Viernes',
  Sáb: 'Sábado',
  Dom: 'Domingo',
};

export function expandWeekdayInLabel(label: string): string {
  return label.replace(/^(Lun|Mar|Mié|Jue|Vie|Sáb|Dom)\b/, (m) => FULL_WEEKDAY_MAP[m] ?? m);
}

const GENERIC_SUMMARY_STOPWORDS = new Set([
  'consulta',
  'consultar',
  'tuve',
  'tengo',
  'necesito',
  'quiero',
  'un',
  'una',
  'unos',
  'unas',
  'el',
  'la',
  'los',
  'las',
  'de',
  'del',
  'por',
  'para',
  'sobre',
  'con',
  'en',
  'mi',
  'me',
  'tema',
  'caso',
  'problema',
  'asunto',
  'tramite',
  'asesoramiento',
  'ayuda',
  'legal',
  'juridico',
  'juridica',
  'abogado',
  'abogada',
  'paso',
  'ocurrio',
  'es',
  'fue',
  'son',
  'algo',
  'general',
  'motivo',
  'area',
]);

function normalizeToken(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim();
}

function matchesBroadCategory(word: string, broadOptions: string[]): boolean {
  for (const opt of broadOptions) {
    const normOpt = normalizeToken(opt);
    if (!normOpt) continue;
    if (word === normOpt) return true;
    // Raíz simple en español: accidente/accidentes, familia/familiar, sucesion/sucesiones, laboral/laborales
    const stemLen = Math.max(4, Math.min(normOpt.length, word.length) - 1);
    if (
      Math.abs(word.length - normOpt.length) <= 3 &&
      word.slice(0, stemLen) === normOpt.slice(0, stemLen)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Rechaza resúmenes vacíos o puramente genéricos que solo repiten una categoría amplia
 * del rubro (ej. "Tuve un accidente.", "Consulta por un accidente", "Tema laboral").
 * Acepta motivos concretos aunque sean cortos (ej. "Divorcio", "Despido", "Accidente laboral", "Choque en moto").
 */
export function isGenericSummary(rawSummary: string, fields: IntakeField[]): boolean {
  const broadOptions = fields
    .filter((f) => f.type === 'enum' && f.options && f.options.length > 2)
    .flatMap((f) => f.options ?? []);

  const tokens = normalizeToken(rawSummary)
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !GENERIC_SUMMARY_STOPWORDS.has(t));

  if (tokens.length === 0) return true;
  if (tokens.length === 1 && matchesBroadCategory(tokens[0]!, broadOptions)) {
    return true;
  }
  return false;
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

  let categoryChanged = false;
  let hasNewValidSummary = false;
  let hasNewUrgency = false;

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
        if (
          schema.options.length > 2 &&
          existing[key] &&
          String(existing[key]).toLowerCase() !== matched.toLowerCase()
        ) {
          categoryChanged = true;
        }
        if (key === 'urgency') {
          hasNewUrgency = true;
        }
        merged[key] = matched;
      }
      continue;
    }

    if (key === 'summary') {
      if (isGenericSummary(strVal, fields)) {
        continue;
      }
      hasNewValidSummary = true;
    }

    merged[key] = strVal;
  }

  // Si el usuario cambió de área/categoría en un chat abierto sin dar un nuevo resumen/urgencia,
  // limpiar los datos del tema anterior para no arrastrarlos al nuevo caso.
  if (categoryChanged && !hasNewValidSummary) {
    delete merged.summary;
  }
  if (categoryChanged && !hasNewUrgency) {
    delete merged.urgency;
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

/**
 * Determina de forma determinística si `processConversationTurn` va a necesitar
 * horarios reales de Google Calendar en este turno, evitando llamadas inútiles
 * a `freebusy` durante turnos incompletos, descartes, urgencias o saludos.
 */
export function willNeedSlotsForTurn(input: {
  tenant: TenantConfig;
  conversation: Conversation;
  agentOutput: AgentTurnOutput;
}): boolean {
  const { tenant, conversation, agentOutput } = input;
  if (
    agentOutput.intent === 'request_human' ||
    agentOutput.intent === 'cancel_or_exit' ||
    agentOutput.intent === 'pause_or_wait' ||
    agentOutput.intent === 'unclear_or_typo'
  ) {
    return false;
  }

  if (conversation.fsmState === 'OFFERING_SLOTS') {
    const selected = agentOutput.selectedSlotId
      ? conversation.offeredSlots.find((s) => s.slotId === agentOutput.selectedSlotId)
      : undefined;
    if (selected) return false;
    return agentOutput.intent === 'request_other_slots';
  }

  const mergedData = mergeValidatedFields(
    tenant.intakeFields,
    conversation.collectedData,
    agentOutput.extractedFields,
  );
  const ruleResult = evaluateQualificationRules(tenant.rules, mergedData);
  if (ruleResult.status === 'DISQUALIFY' || ruleResult.status === 'URGENT_HANDOFF') {
    return false;
  }

  const missingFields = getMissingRequiredFields(tenant.intakeFields, mergedData);
  return missingFields.length === 0;
}

function formatMissingFieldQuestion(field: IntakeField, verticalId: string): string {
  switch (field.key) {
    case 'summary':
      return verticalId === 'legal_ar'
        ? '¿podrías contarnos brevemente cuál es el motivo legal de tu consulta?'
        : '¿podrías contarnos brevemente cuál es el motivo de tu consulta?';
    case 'jurisdiction':
      return '¿en qué localidad o provincia te encontrás?';
    case 'fullName':
      return '¿cuál es tu nombre y apellido?';
    case 'practiceArea':
      return verticalId === 'legal_ar'
        ? '¿en qué área jurídica necesitás asesoramiento?'
        : '¿en qué área o servicio necesitás ayuda?';
    case 'urgency':
      return '¿se trata de una urgencia o de una consulta normal?';
    default:
      return `¿podrías indicarnos ${field.label.toLowerCase()}?`;
  }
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

function appendWelcomeIntroIfNeeded(
  text: string,
  tenant: TenantConfig,
  privacyNoticeSent: boolean,
): string {
  const intro = tenant.welcomeIntro?.trim();
  if (privacyNoticeSent || !intro) {
    return text;
  }
  return `${text}\n\n${intro}`;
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

  // 1b. El usuario decide cancelar, no agendar o salir del flujo actual
  if (agentOutput.intent === 'cancel_or_exit') {
    const firstName = getFirstName(mergedData);
    const namePrefix = firstName ? `, ${firstName}` : '';
    const preservedName = mergedData.fullName;
    return {
      nextConversation: {
        ...conversation,
        mode: 'CLOSED',
        fsmState: 'CANCELLED',
        collectedData: preservedName ? { fullName: preservedName } : {},
        offeredSlots: [],
        updatedAtIso: nowIso,
      },
      outbound: {
        text: `Sin problema${namePrefix}. Dejamos cancelada la gestión por ahora. Cuando quieras retomar la consulta o coordinar una reunión, escribinos nuevamente por acá.`,
      },
      sideEffect: { type: 'NONE' },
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
      const fullSlotLabel = expandWeekdayInLabel(selected.label);
      const slotText = fullSlotLabel.endsWith('hs') ? fullSlotLabel : `${fullSlotLabel} hs`;
      const confirmationText =
        tenant.bookingMode === 'direct'
          ? `Perfecto${namePrefix}, quedó confirmada tu consulta para el ${slotText} (${tzLabel}).`
          : `Perfecto${namePrefix}, dejamos pre-reservado el horario ${slotText} (${tzLabel}). El estudio te confirmará la cita a la brevedad.`;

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

    // Usuario pide pausa mientras revisa disponibilidad
    if (agentOutput.intent === 'pause_or_wait') {
      const firstName = getFirstName(mergedData);
      const namePrefix = firstName ? `, ${firstName}` : '';
      return {
        nextConversation: {
          ...conversation,
          collectedData: mergedData,
          updatedAtIso: nowIso,
        },
        outbound: {
          text: `Dale${namePrefix}, te espero sin problema. Cuando puedas, elegí uno de los horarios o avisanos si necesitás otras opciones:`,
          buttons: conversation.offeredSlots.slice(0, 3).map((s) => ({
            id: s.slotId,
            title: s.label,
          })),
        },
        sideEffect: { type: 'NONE' },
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

    const rawExtractedSummary = agentOutput.extractedFields.summary;
    const rejectedGenericSummary =
      typeof rawExtractedSummary === 'string' &&
      rawExtractedSummary.trim().length > 0 &&
      !mergedData.summary &&
      isGenericSummary(rawExtractedSummary, tenant.intakeFields);

    // Capa 4: manejo de pausas, typos y bloqueo determinístico de charla fuera de tema
    let nextOffTopicCount = 0;
    const firstName = getFirstName(mergedData);
    if (agentOutput.intent === 'pause_or_wait') {
      nextOffTopicCount = conversation.offTopicCount ?? 0;
      const namePrefix = firstName ? `, ${firstName}` : '';
      reply = `Dale${namePrefix}, te espero sin problema. Cuando puedas continuamos con tu consulta.`;
    } else if (agentOutput.intent === 'unclear_or_typo') {
      nextOffTopicCount = conversation.offTopicCount ?? 0;
      const nextQuestion = formatMissingFieldQuestion(missingFields[0]!, tenant.verticalId);
      const namePrefix = firstName ? ` ${firstName}` : '';
      reply = `Perdón${namePrefix}, no te entendí bien. Para poder ayudarte, ${nextQuestion}`;
    } else if (agentOutput.intent === 'other' && !extractedAnythingNew) {
      nextOffTopicCount = (conversation.offTopicCount ?? 0) + 1;
      const scopeLabel = tenant.verticalId === 'legal_ar' ? 'consultas jurídicas' : 'consultas';

      if (nextOffTopicCount >= 3) {
        const preservedName = mergedData.fullName;
        return {
          nextConversation: {
            ...conversation,
            mode: 'CLOSED',
            fsmState: 'INTAKE',
            collectedData: preservedName ? { fullName: preservedName } : {},
            offeredSlots: [],
            offTopicCount: 0,
            updatedAtIso: nowIso,
          },
          outbound: {
            text: `Este canal es exclusivo para ${scopeLabel} de ${tenant.displayName}, por lo que dejamos cerrada esta gestión por ahora. Si en algún momento necesitás ayuda con una consulta para ${tenant.displayName}, escribinos nuevamente por acá.`,
          },
          sideEffect: { type: 'NONE' },
        };
      }

      const nextQuestion = formatMissingFieldQuestion(missingFields[0]!, tenant.verticalId);
      reply = `Este canal es exclusivo para ${scopeLabel} de ${tenant.displayName}. Si necesitás asistencia, ${nextQuestion}`;
    } else if (rejectedGenericSummary && missingFields.length === 1 && missingFields[0]?.key === 'summary') {
      const areaVal = mergedData.practiceArea ? String(mergedData.practiceArea) : '';
      reply = areaVal
        ? `Entendido (${areaVal}). Para orientarte mejor con el profesional indicado, ¿podés contarme brevemente un poco más de detalle sobre tu consulta?`
        : 'Para orientarte mejor con el profesional indicado, ¿podés contarme brevemente un poco más de detalle sobre el motivo de tu consulta?';
    } else if (agentOutput.intent === 'ask_professional_advice') {
      // Guardrail obligatorio si el cliente pidió asesoramiento profesional
      reply = `${tenant.professionalDisclaimer}\n\n${reply}`;
    } else if (/(horarios\s+disponibles|(muestro|paso|ofre[cz]emos).*(otros\s+)?horarios)/i.test(reply)) {
      const nextQuestion = formatMissingFieldQuestion(missingFields[0]!, tenant.verticalId);
      reply = `Para poder avanzar con tu consulta, ${nextQuestion}`;
    }

    if (agentOutput.askedAboutPricing) {
      reply = `${tenant.pricingPolicyMessage}\n\n${reply}`;
    }

    reply = appendWelcomeIntroIfNeeded(reply, tenant, conversation.privacyNoticeSent);
    const withPrivacy = appendPrivacyIfNeeded(reply, tenant, conversation.privacyNoticeSent);

    return {
      nextConversation: {
        ...conversation,
        fsmState: 'INTAKE',
        collectedData: mergedData,
        privacyNoticeSent: withPrivacy.privacyNoticeSent,
        offTopicCount: nextOffTopicCount,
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
  const introBlock =
    !conversation.privacyNoticeSent && tenant.welcomeIntro?.trim()
      ? `\n\n${tenant.welcomeIntro.trim()}`
      : '';
  const slotBody = `${pricingPrefix}${thanksPrefix}${introBlock}\n\nTu consulta califica para coordinar una reunión. Elegí uno de los próximos horarios disponibles:`;

  return {
    nextConversation: {
      ...conversation,
      fsmState: 'OFFERING_SLOTS',
      collectedData: mergedData,
      offeredSlots: slots,
      privacyNoticeSent: true,
      updatedAtIso: nowIso,
    },
    outbound: {
      text: slotBody,
      buttons: slots.map((s) => ({ id: s.slotId, title: s.label })),
    },
    sideEffect: { type: 'NONE' },
  };
}
