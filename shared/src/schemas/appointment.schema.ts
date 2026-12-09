import { z } from 'zod';
import { CollectedDataSchema, OfferedSlotSchema } from './conversation.schema.js';
import { BookingModeSchema } from './tenant.schema.js';

export const AppointmentStatusSchema = z.enum([
  'CONFIRMED',
  'PENDING_APPROVAL',
  'CANCELLED',
]);

export type AppointmentStatus = z.infer<typeof AppointmentStatusSchema>;

export const AppointmentSchema = z.object({
  appointmentId: z.string().min(1),
  tenantId: z.string().min(1),
  conversationId: z.string().min(1),
  contactPhoneE164: z.string().min(6),
  slot: OfferedSlotSchema,
  bookingMode: BookingModeSchema,
  status: AppointmentStatusSchema,
  googleEventId: z.string().nullable().default(null),
  summary: z.string().min(1),
  collectedData: CollectedDataSchema,
  createdAtIso: z.string().datetime({ offset: true }),
});

export type Appointment = z.infer<typeof AppointmentSchema>;
