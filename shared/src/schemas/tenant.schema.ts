import { z } from 'zod';

export const IntakeFieldTypeSchema = z.enum(['string', 'enum', 'boolean']);

export const IntakeFieldSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  description: z.string().min(1),
  type: IntakeFieldTypeSchema,
  options: z.array(z.string().min(1)).optional(),
  required: z.boolean().default(true),
});

export type IntakeField = z.infer<typeof IntakeFieldSchema>;

export const RuleOperatorSchema = z.enum(['equals', 'in', 'not_in', 'is_true']);

export const RuleOutcomeSchema = z.enum(['DISQUALIFY', 'URGENT_HANDOFF']);

export const QualificationRuleSchema = z.object({
  id: z.string().min(1),
  field: z.string().min(1),
  operator: RuleOperatorSchema,
  value: z.union([z.string(), z.boolean(), z.array(z.string())]),
  outcome: RuleOutcomeSchema,
  reason: z.string().min(1),
});

export type QualificationRule = z.infer<typeof QualificationRuleSchema>;

export const BusinessHoursSchema = z.object({
  timezone: z.string().default('America/Argentina/Buenos_Aires'),
  /** 0 = Domingo, 1 = Lunes ... 6 = Sábado */
  workingDays: z.array(z.number().int().min(0).max(6)).default([1, 2, 3, 4, 5]),
  /** Hora de inicio en formato 24h (ej. 9 para 09:00) */
  startHour: z.number().int().min(0).max(23).default(9),
  /** Hora de fin en formato 24h (ej. 18 para 18:00) */
  endHour: z.number().int().min(1).max(24).default(18),
  slotDurationMin: z.number().int().min(15).max(120).default(30),
  bufferMin: z.number().int().min(0).max(60).default(15),
});

export type BusinessHours = z.infer<typeof BusinessHoursSchema>;

export const BookingModeSchema = z.enum(['direct', 'pre_booking']);

export const TenantConfigSchema = z.object({
  tenantId: z.string().min(1),
  verticalId: z.string().min(1),
  displayName: z.string().min(1),
  tone: z.string().min(1),
  greetingTemplate: z.string().min(1),
  /** Disclaimer obligatorio inyectado si el usuario solicita consejo profesional */
  professionalDisclaimer: z.string().min(1),
  /** Aviso de privacidad (Ley 25.326 AR) */
  privacyNotice: z.string().min(1),
  /** Política oficial sobre costos/honorarios cuando el cliente pregunta precios */
  pricingPolicyMessage: z
    .string()
    .min(1)
    .max(400)
    .default(
      'Respecto a los costos, los honorarios y condiciones de la consulta se informan directamente en la reunión con el profesional.',
    ),
  /** Presentación inicial opcional en el primer mensaje (dirección, modalidad presencial/virtual, valor de consulta) */
  welcomeIntro: z.string().max(400).optional(),
  disqualifiedMessage: z.string().min(1),
  urgentHandoffMessage: z.string().min(1),
  intakeFields: z.array(IntakeFieldSchema).min(1),
  rules: z.array(QualificationRuleSchema),
  businessHours: BusinessHoursSchema,
  bookingMode: BookingModeSchema.default('pre_booking'),
  handoffDelaySec: z.number().int().min(0).max(1800).default(0),
  debounceSec: z.number().int().min(2).max(30).default(3),
  urgentAlertContact: z.string().optional(),
  active: z.boolean().default(true),
});

export type TenantConfig = z.infer<typeof TenantConfigSchema>;
