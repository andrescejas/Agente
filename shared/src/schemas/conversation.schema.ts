import { z } from 'zod';

export const FsmStateSchema = z.enum([
  'INTAKE',
  'EVALUATING',
  'OFFERING_SLOTS',
  'BOOKED',
  'DISQUALIFIED',
  'CANCELLED',
  'HANDOFF_HUMAN',
]);

export type FsmState = z.infer<typeof FsmStateSchema>;

export const ConversationModeSchema = z.enum([
  'WAITING_HUMAN',
  'BOT',
  'HUMAN',
  'CLOSED',
]);

export type ConversationMode = z.infer<typeof ConversationModeSchema>;

export const OfferedSlotSchema = z.object({
  slotId: z.string().min(1),
  label: z.string().min(1),
  startIso: z.string().datetime({ offset: true }),
  endIso: z.string().datetime({ offset: true }),
});

export type OfferedSlot = z.infer<typeof OfferedSlotSchema>;

export const CollectedDataSchema = z.record(
  z.string(),
  z.union([z.string(), z.boolean(), z.null()]),
);

export type CollectedData = z.infer<typeof CollectedDataSchema>;

export const ConversationSchema = z.object({
  conversationId: z.string().min(1),
  tenantId: z.string().min(1),
  contactPhoneE164: z.string().min(6),
  mode: ConversationModeSchema,
  fsmState: FsmStateSchema,
  debounceVersion: z.number().int().nonnegative().default(0),
  inactivityVersion: z.number().int().nonnegative().default(0),
  processingLockUntilIso: z.string().datetime({ offset: true }).nullable().default(null),
  collectedData: CollectedDataSchema.default({}),
  offeredSlots: z.array(OfferedSlotSchema).default([]),
  disqualificationReason: z.string().nullable().default(null),
  bookedSlot: OfferedSlotSchema.nullable().default(null),
  privacyNoticeSent: z.boolean().default(false),
  offTopicCount: z.number().int().nonnegative().optional(),
  createdAtIso: z.string().datetime({ offset: true }),
  updatedAtIso: z.string().datetime({ offset: true }),
});

export type Conversation = z.infer<typeof ConversationSchema>;

export const MessageDirectionSchema = z.enum(['IN', 'OUT']);
export const MessageSenderSchema = z.enum(['LEAD', 'BOT', 'HUMAN']);
export const MessageTypeSchema = z.enum(['TEXT', 'AUDIO', 'INTERACTIVE', 'TEMPLATE']);

export const MessageSchema = z.object({
  messageId: z.string().min(1),
  direction: MessageDirectionSchema,
  sender: MessageSenderSchema,
  type: MessageTypeSchema,
  content: z.string(),
  processed: z.boolean().default(false),
  createdAtIso: z.string().datetime({ offset: true }),
});

export type Message = z.infer<typeof MessageSchema>;
