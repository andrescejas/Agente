import { TenantConfigSchema, type TenantConfig } from '../schemas/tenant.schema.js';

export const LEGAL_PRACTICE_AREAS_AR = [
  'laboral',
  'familia',
  'civil',
  'penal',
  'sucesiones',
  'accidentes',
  'comercial',
  'otro',
] as const;

export type LegalPracticeAreaAr = (typeof LEGAL_PRACTICE_AREAS_AR)[number];

export interface CreateLegalArTenantInput {
  tenantId: string;
  displayName: string;
  acceptedAreas: LegalPracticeAreaAr[];
  tone?: string;
  bookingMode?: 'direct' | 'pre_booking';
  handoffDelaySec?: number;
  urgentAlertContact?: string;
}

export function createLegalArTenantConfig(input: CreateLegalArTenantInput): TenantConfig {
  return TenantConfigSchema.parse({
    tenantId: input.tenantId,
    verticalId: 'legal_ar',
    displayName: input.displayName,
    tone: input.tone ?? 'profesional, claro y empático (español rioplatense)',
    greetingTemplate: `Hola, te comunicás con el asistente virtual de ${input.displayName}. Te voy a hacer unas preguntas breves para derivar tu consulta al abogado indicado.`,
    professionalDisclaimer:
      'Aclaro que soy el asistente virtual del estudio y no puedo brindar asesoramiento legal ni evaluar el resultado de un caso; solo recopilo tus datos para que un abogado analice tu consulta.',
    privacyNotice:
      'Tus datos serán tratados de forma confidencial únicamente para gestionar tu consulta jurídica (Ley 25.326).',
    pricingPolicyMessage:
      'Respecto a los costos, los honorarios y condiciones de la consulta se informan directamente en la reunión con el profesional.',
    disqualifiedMessage:
      'Muchas gracias por escribirnos. En este momento nuestro estudio no trabaja esa especialidad, por lo que no podremos tomar el caso. Te sugerimos consultar con un especialista en el área.',
    urgentHandoffMessage:
      'Entendido, marcamos tu consulta como urgente. Acabamos de derivar tu resumen al equipo del estudio para que un abogado se comunique con vos a la brevedad.',
    intakeFields: [
      {
        key: 'practiceArea',
        label: 'Tipo de caso legal',
        description: 'Área jurídica principal de la consulta (laboral, familia, civil, penal, sucesiones, accidentes, comercial u otro).',
        type: 'enum',
        options: [...LEGAL_PRACTICE_AREAS_AR],
        required: true,
      },
      {
        key: 'jurisdiction',
        label: 'Jurisdicción',
        description: 'Ciudad o provincia donde ocurrió el hecho o tramita el caso (ej. CABA, Provincia de Buenos Aires, Córdoba).',
        type: 'string',
        required: true,
      },
      {
        key: 'urgency',
        label: 'Urgencia',
        description: 'Nivel de urgencia: "alta" solo si hay persona detenida, allanamiento, violencia actual o vencimiento judicial inminente (<48h); en caso contrario "normal".',
        type: 'enum',
        options: ['normal', 'alta'],
        required: true,
      },
      {
        key: 'summary',
        label: 'Resumen del hecho',
        description:
          'Motivo concreto del caso en 1-2 oraciones (NO repetir solo el nombre del área ni frases vacías como "consulta por un accidente"; ej. especificar accidente de tránsito vs laboral/ART, divorcio, despido, etc.).',
        type: 'string',
        required: true,
      },
      {
        key: 'fullName',
        label: 'Nombre y apellido',
        description: 'Nombre de la persona que consulta.',
        type: 'string',
        required: true,
      },
    ],
    rules: [
      {
        id: 'accepted_practice_areas',
        field: 'practiceArea',
        operator: 'not_in',
        value: input.acceptedAreas,
        outcome: 'DISQUALIFY',
        reason: 'Área legal fuera de las especialidades trabajadas por el estudio.',
      },
      {
        id: 'urgent_case_handoff',
        field: 'urgency',
        operator: 'equals',
        value: 'alta',
        outcome: 'URGENT_HANDOFF',
        reason: 'Caso marcado con urgencia alta (detención, violencia o plazo judicial inminente).',
      },
    ],
    businessHours: {
      timezone: 'America/Argentina/Buenos_Aires',
      workingDays: [1, 2, 3, 4, 5],
      startHour: 9,
      endHour: 18,
      slotDurationMin: 30,
      bufferMin: 15,
    },
    bookingMode: input.bookingMode ?? 'pre_booking',
    handoffDelaySec: input.handoffDelaySec ?? 0,
    debounceSec: 3,
    urgentAlertContact: input.urgentAlertContact,
    active: true,
  });
}
