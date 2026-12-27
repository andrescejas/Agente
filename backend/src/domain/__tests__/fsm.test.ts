import { describe, expect, it } from 'vitest';
import { createLegalArTenantConfig, type Conversation, type OfferedSlot } from '@agente/shared';
import { processConversationTurn } from '../fsm.js';

const NOW = '2026-12-08T10:00:00-03:00';

const tenant = createLegalArTenantConfig({
  tenantId: 'estudio_lopez',
  displayName: 'Estudio López',
  acceptedAreas: ['laboral', 'familia'],
  bookingMode: 'pre_booking',
});

function baseConversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    conversationId: 'wa_5491112345678',
    tenantId: tenant.tenantId,
    contactPhoneE164: '+5491112345678',
    mode: 'BOT',
    fsmState: 'INTAKE',
    debounceVersion: 1,
    inactivityVersion: 1,
    processingLockUntilIso: null,
    collectedData: {},
    offeredSlots: [],
    disqualificationReason: null,
    bookedSlot: null,
    privacyNoticeSent: false,
    createdAtIso: NOW,
    updatedAtIso: NOW,
    ...overrides,
  };
}

const sampleSlots: OfferedSlot[] = [
  {
    slotId: 'slot_1',
    label: 'Mié 09/12 10:00',
    startIso: '2026-12-09T10:00:00-03:00',
    endIso: '2026-12-09T10:30:00-03:00',
  },
  {
    slotId: 'slot_2',
    label: 'Mié 09/12 11:00',
    startIso: '2026-12-09T11:00:00-03:00',
    endIso: '2026-12-09T11:30:00-03:00',
  },
];

describe('processConversationTurn (FSM)', () => {
  it('inyecta disclaimer profesional y aviso Ley 25.326 en el primer turno si el usuario pide consejo legal', () => {
    const res = processConversationTurn({
      tenant,
      conversation: baseConversation(),
      agentOutput: {
        extractedFields: { practiceArea: 'laboral' },
        intent: 'ask_professional_advice',
        selectedSlotId: null,
        replyText: '¿En qué ciudad o provincia trabajabas?',
      },
      nowIso: NOW,
    });

    expect(res.nextConversation.fsmState).toBe('INTAKE');
    expect(res.nextConversation.privacyNoticeSent).toBe(true);
    expect(res.outbound.text).toContain(tenant.professionalDisclaimer);
    expect(res.outbound.text).toContain('Ley 25.326');
  });

  it('ignora valores enum inventados por el LLM fuera de contrato', () => {
    const res = processConversationTurn({
      tenant,
      conversation: baseConversation({ privacyNoticeSent: true }),
      agentOutput: {
        extractedFields: { practiceArea: 'derecho_espacial', campoInventado: 'x' },
        intent: 'provide_info',
        selectedSlotId: null,
        replyText: '¿De qué tipo de caso se trata?',
      },
      nowIso: NOW,
    });

    expect(res.nextConversation.collectedData).toEqual({});
  });

  it('bloquea charla fuera de tema (intent=other) ignorando el replyText libre del LLM', () => {
    const res = processConversationTurn({
      tenant,
      conversation: baseConversation({ privacyNoticeSent: true }),
      agentOutput: {
        extractedFields: {},
        intent: 'other',
        selectedSlotId: null,
        replyText: '¡Boca ganó 2 a 0 ayer! ¿Querés la receta de empanadas?',
      },
      nowIso: NOW,
    });

    expect(res.nextConversation.fsmState).toBe('INTAKE');
    expect(res.outbound.text).not.toContain('Boca');
    expect(res.outbound.text).toContain('Este canal es exclusivo para consultas jurídicas de Estudio López');
  });

  it('descalifica tempranamente si el área no es aceptada sin hacer preguntas innecesarias', () => {
    const res = processConversationTurn({
      tenant,
      conversation: baseConversation({ privacyNoticeSent: true }),
      agentOutput: {
        extractedFields: { practiceArea: 'penal' },
        intent: 'provide_info',
        selectedSlotId: null,
        replyText: 'Contame más.',
      },
      nowIso: NOW,
    });

    expect(res.nextConversation.fsmState).toBe('DISQUALIFIED');
    expect(res.nextConversation.mode).toBe('CLOSED');
    expect(res.outbound.text).toBe(tenant.disqualifiedMessage);
  });

  it('pasa a OFFERING_SLOTS con botones generados por backend al completar todos los campos', () => {
    const res = processConversationTurn({
      tenant,
      conversation: baseConversation({
        privacyNoticeSent: true,
        collectedData: {
          practiceArea: 'laboral',
          jurisdiction: 'CABA',
          urgency: 'normal',
          summary: 'Despido sin causa',
        },
      }),
      agentOutput: {
        extractedFields: { fullName: 'Juan Pérez' },
        intent: 'provide_info',
        selectedSlotId: null,
        replyText: 'Gracias.',
      },
      availableSlots: sampleSlots,
      nowIso: NOW,
    });

    expect(res.nextConversation.fsmState).toBe('OFFERING_SLOTS');
    expect(res.outbound.buttons).toHaveLength(2);
    expect(res.outbound.buttons?.[0]).toEqual({ id: 'slot_1', title: 'Mié 09/12 10:00' });
  });

  it('rechaza un slotId alucinado en OFFERING_SLOTS y vuelve a mostrar los botones válidos', () => {
    const res = processConversationTurn({
      tenant,
      conversation: baseConversation({
        fsmState: 'OFFERING_SLOTS',
        offeredSlots: sampleSlots,
        privacyNoticeSent: true,
      }),
      agentOutput: {
        extractedFields: {},
        intent: 'select_slot',
        selectedSlotId: 'slot_99_inventado',
        replyText: 'Listo te agendé el domingo.',
      },
      nowIso: NOW,
    });

    expect(res.nextConversation.fsmState).toBe('OFFERING_SLOTS');
    expect(res.sideEffect.type).toBe('NONE');
    expect(res.outbound.buttons).toHaveLength(2);
  });

  it('confirma pre-reserva y emite sideEffect CREATE_BOOKING cuando el usuario elige un slot válido', () => {
    const res = processConversationTurn({
      tenant,
      conversation: baseConversation({
        fsmState: 'OFFERING_SLOTS',
        offeredSlots: sampleSlots,
        privacyNoticeSent: true,
      }),
      agentOutput: {
        extractedFields: {},
        intent: 'select_slot',
        selectedSlotId: 'slot_2',
        replyText: 'Confirmado.',
      },
      nowIso: NOW,
    });

    expect(res.nextConversation.fsmState).toBe('BOOKED');
    expect(res.nextConversation.bookedSlot?.slotId).toBe('slot_2');
    expect(res.sideEffect).toEqual({
      type: 'CREATE_BOOKING',
      slot: sampleSlots[1],
      bookingMode: 'pre_booking',
    });
  });

  it('ofrece nuevos slots ante request_other_slots y deriva a humano si no quedan más', () => {
    const nextSlots: OfferedSlot[] = [
      {
        slotId: 'slot_1',
        label: 'Vie 11/12 10:00',
        startIso: '2026-12-11T10:00:00-03:00',
        endIso: '2026-12-11T10:30:00-03:00',
      },
    ];

    const moreRes = processConversationTurn({
      tenant,
      conversation: baseConversation({
        fsmState: 'OFFERING_SLOTS',
        offeredSlots: sampleSlots,
        privacyNoticeSent: true,
      }),
      agentOutput: {
        extractedFields: {},
        intent: 'request_other_slots',
        selectedSlotId: null,
        askedAboutPricing: true,
        replyText: 'Te busco otros horarios.',
      },
      availableSlots: nextSlots,
      nowIso: NOW,
    });

    expect(moreRes.nextConversation.fsmState).toBe('OFFERING_SLOTS');
    expect(moreRes.nextConversation.offeredSlots).toEqual(nextSlots);
    expect(moreRes.outbound.text).toContain(tenant.pricingPolicyMessage);
    expect(moreRes.outbound.buttons?.[0]?.title).toBe('Vie 11/12 10:00');

    const exhaustedRes = processConversationTurn({
      tenant,
      conversation: moreRes.nextConversation,
      agentOutput: {
        extractedFields: {},
        intent: 'request_other_slots',
        selectedSlotId: null,
        replyText: 'No quedan más.',
      },
      availableSlots: [],
      nowIso: NOW,
    });

    expect(exhaustedRes.nextConversation.fsmState).toBe('HANDOFF_HUMAN');
    expect(exhaustedRes.nextConversation.mode).toBe('HUMAN');
    expect(exhaustedRes.sideEffect.type).toBe('NOTIFY_LAWYER_URGENT');
  });

  it('rechaza determinísticamente resúmenes genéricos como "Tuve un accidente." pero acepta motivos concretos', () => {
    const tenantWithAccidents = createLegalArTenantConfig({
      tenantId: 'estudio_acc',
      displayName: 'Estudio Accidentes',
      acceptedAreas: ['laboral', 'familia', 'accidentes'],
      bookingMode: 'pre_booking',
    });

    const genericRes = processConversationTurn({
      tenant: tenantWithAccidents,
      conversation: baseConversation({ privacyNoticeSent: true }),
      agentOutput: {
        extractedFields: {
          practiceArea: 'accidentes',
          jurisdiction: 'Río Cuarto, Córdoba',
          urgency: 'normal',
          summary: 'Tuve un accidente.',
          fullName: 'Andrés Cejas',
        },
        intent: 'provide_info',
        selectedSlotId: null,
        replyText: 'Perfecto, te paso los horarios.',
      },
      availableSlots: sampleSlots,
      nowIso: NOW,
    });

    expect(genericRes.nextConversation.fsmState).toBe('INTAKE');
    expect(genericRes.nextConversation.collectedData.summary).toBeUndefined();
    expect(genericRes.outbound.text).toContain('detalle');

    const concreteRes = processConversationTurn({
      tenant: tenantWithAccidents,
      conversation: genericRes.nextConversation,
      agentOutput: {
        extractedFields: {
          summary: 'Accidente en moto',
        },
        intent: 'provide_info',
        selectedSlotId: null,
        replyText: 'Gracias.',
      },
      availableSlots: sampleSlots,
      nowIso: NOW,
    });

    expect(concreteRes.nextConversation.fsmState).toBe('OFFERING_SLOTS');
    expect(concreteRes.nextConversation.collectedData.summary).toBe('Accidente en moto');

    // Si cambia de categoría en el mismo chat abierto ("familia"), borra el summary y urgency viejos
    const switchedRes = processConversationTurn({
      tenant: tenantWithAccidents,
      conversation: {
        ...concreteRes.nextConversation,
        fsmState: 'INTAKE',
        collectedData: {
          ...concreteRes.nextConversation.collectedData,
          urgency: 'alta',
        },
      },
      agentOutput: {
        extractedFields: {
          practiceArea: 'familia',
          summary: 'Consulta de familia',
        },
        intent: 'provide_info',
        selectedSlotId: null,
        replyText: 'Te ayudo con familia.',
      },
      availableSlots: sampleSlots,
      nowIso: NOW,
    });

    expect(switchedRes.nextConversation.fsmState).toBe('INTAKE');
    expect(switchedRes.nextConversation.collectedData.practiceArea).toBe('familia');
    expect(switchedRes.nextConversation.collectedData.summary).toBeUndefined();
    expect(switchedRes.nextConversation.collectedData.urgency).toBeUndefined();
  });

  it('permite salir limpiamente de OFFERING_SLOTS ante cancel_or_exit cerrando el flujo', () => {
    const exitRes = processConversationTurn({
      tenant,
      conversation: baseConversation({
        fsmState: 'OFFERING_SLOTS',
        offeredSlots: sampleSlots,
        collectedData: { fullName: 'Andrés Cejas' },
        privacyNoticeSent: true,
      }),
      agentOutput: {
        extractedFields: {},
        intent: 'cancel_or_exit',
        selectedSlotId: null,
        replyText: 'Ok',
      },
      nowIso: NOW,
    });

    expect(exitRes.nextConversation.mode).toBe('CLOSED');
    expect(exitRes.nextConversation.offeredSlots).toEqual([]);
    expect(exitRes.outbound.buttons).toBeUndefined();
    expect(exitRes.outbound.text).toContain('Andrés');
    expect(exitRes.outbound.text).toContain('cancelada');
  });

  it('usa redacción natural ante mensajes fuera de tema y cierra limpiamente tras 3 intentos seguidos', () => {
    const startConv = baseConversation({
      fsmState: 'INTAKE',
      privacyNoticeSent: true,
      collectedData: {
        fullName: 'Andrés Cejas',
        practiceArea: 'laboral',
        jurisdiction: 'Villa de Soto',
        urgency: 'normal',
      },
    });

    const offTopicOutput = {
      extractedFields: {},
      intent: 'other' as const,
      selectedSlotId: null,
      replyText: 'ok',
    };

    const r1 = processConversationTurn({ tenant, conversation: startConv, agentOutput: offTopicOutput, nowIso: NOW });
    expect(r1.nextConversation.mode).toBe('BOT');
    expect(r1.nextConversation.offTopicCount).toBe(1);
    expect(r1.outbound.text).toContain('consultas jurídicas');
    expect(r1.outbound.text).not.toContain('tu resumen del hecho');

    const r2 = processConversationTurn({ tenant, conversation: r1.nextConversation, agentOutput: offTopicOutput, nowIso: NOW });
    expect(r2.nextConversation.mode).toBe('BOT');
    expect(r2.nextConversation.offTopicCount).toBe(2);

    const r3 = processConversationTurn({ tenant, conversation: r2.nextConversation, agentOutput: offTopicOutput, nowIso: NOW });
    expect(r3.nextConversation.mode).toBe('CLOSED');
    expect(r3.nextConversation.offTopicCount).toBe(0);
    expect(r3.nextConversation.collectedData).toEqual({ fullName: 'Andrés Cejas' });
    expect(r3.outbound.text).toContain('cerrada esta gestión');
  });

  it('antepone welcomeIntro solo en el primer turno cuando está configurado', () => {
    const tenantWithIntro = {
      ...tenant,
      welcomeIntro:
        'Atendemos presencial en Av. Colón 500 (Córdoba) y virtual. Valor consulta: $80.000.',
    };

    const first = processConversationTurn({
      tenant: tenantWithIntro,
      conversation: baseConversation({ privacyNoticeSent: false }),
      agentOutput: {
        extractedFields: { fullName: 'Martín' },
        intent: 'greeting',
        selectedSlotId: null,
        replyText: '¡Hola Martín! ¿En qué área legal podemos ayudarte?',
      },
      nowIso: NOW,
    });

    expect(first.outbound.text).toContain('Av. Colón 500');
    expect(first.outbound.text).toContain('$80.000');
    expect(first.outbound.text.indexOf('¡Hola Martín!')).toBeLessThan(
      first.outbound.text.indexOf('Av. Colón 500'),
    );
    expect(first.nextConversation.privacyNoticeSent).toBe(true);

    const second = processConversationTurn({
      tenant: tenantWithIntro,
      conversation: first.nextConversation,
      agentOutput: {
        extractedFields: { practiceArea: 'laboral' },
        intent: 'provide_info',
        selectedSlotId: null,
        replyText: '¿En qué localidad estás?',
      },
      nowIso: NOW,
    });

    expect(second.outbound.text).not.toContain('Av. Colón 500');
  });

  it('cierra en estado CANCELLED cuando el usuario cancela', () => {
    const res = processConversationTurn({
      tenant,
      conversation: baseConversation({ collectedData: { fullName: 'Andrés Cejas' } }),
      agentOutput: {
        extractedFields: {},
        intent: 'cancel_or_exit',
        selectedSlotId: null,
        replyText: 'ok',
      },
      nowIso: NOW,
    });

    expect(res.nextConversation.mode).toBe('CLOSED');
    expect(res.nextConversation.fsmState).toBe('CANCELLED');
    expect(res.outbound.text).toContain('Dejamos cancelada la gestión');
  });

  it('responde cordial sin sumar offTopic ante pause_or_wait y unclear_or_typo, y bloquea promesas falsas de horarios en INTAKE', () => {
    const pauseRes = processConversationTurn({
      tenant,
      conversation: baseConversation({ collectedData: { fullName: 'Andrés Cejas' }, offTopicCount: 1 }),
      agentOutput: {
        extractedFields: {},
        intent: 'pause_or_wait',
        selectedSlotId: null,
        replyText: 'ok',
      },
      nowIso: NOW,
    });
    expect(pauseRes.nextConversation.mode).toBe('BOT');
    expect(pauseRes.nextConversation.offTopicCount).toBe(1);
    expect(pauseRes.outbound.text).toContain('te espero sin problema');

    const typoRes = processConversationTurn({
      tenant,
      conversation: baseConversation({ collectedData: { fullName: 'Andrés Cejas' }, offTopicCount: 1 }),
      agentOutput: {
        extractedFields: {},
        intent: 'unclear_or_typo',
        selectedSlotId: null,
        replyText: 'ok',
      },
      nowIso: NOW,
    });
    expect(typoRes.nextConversation.mode).toBe('BOT');
    expect(typoRes.nextConversation.offTopicCount).toBe(1);
    expect(typoRes.outbound.text).toContain('no te entendí bien');
    expect(typoRes.outbound.text).not.toContain('exclusivo');

    const fakeSlotsRes = processConversationTurn({
      tenant,
      conversation: baseConversation({ collectedData: { fullName: 'Andrés Cejas' } }),
      agentOutput: {
        extractedFields: {},
        intent: 'provide_info',
        selectedSlotId: null,
        replyText: 'Enseguida le muestro otros horarios disponibles.',
      },
      nowIso: NOW,
    });
    expect(fakeSlotsRes.outbound.text).not.toContain('horarios disponibles');
  });
});
