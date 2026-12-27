import { z } from 'zod';
import { CollectedDataSchema } from './conversation.schema.js';

export const AgentIntentSchema = z.enum([
  'provide_info',
  'select_slot',
  'request_other_slots',
  'pause_or_wait',
  'unclear_or_typo',
  'cancel_or_exit',
  'request_human',
  'ask_professional_advice',
  'other',
]);

export type AgentIntent = z.infer<typeof AgentIntentSchema>;

export const AgentTurnOutputSchema = z.object({
  extractedFields: CollectedDataSchema.default({}),
  intent: AgentIntentSchema,
  selectedSlotId: z.string().nullable().default(null),
  askedAboutPricing: z.boolean().optional(),
  replyText: z.string().min(1),
});

export type AgentTurnOutput = z.infer<typeof AgentTurnOutputSchema>;
