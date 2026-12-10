import { z } from 'zod';
import { CollectedDataSchema } from './conversation.schema.js';

export const AgentIntentSchema = z.enum([
  'provide_info',
  'select_slot',
  'request_human',
  'ask_professional_advice',
  'other',
]);

export type AgentIntent = z.infer<typeof AgentIntentSchema>;

export const AgentTurnOutputSchema = z.object({
  extractedFields: CollectedDataSchema.default({}),
  intent: AgentIntentSchema,
  selectedSlotId: z.string().nullable().default(null),
  askedAboutPricing: z.boolean().default(false),
  replyText: z.string().min(1),
});

export type AgentTurnOutput = z.infer<typeof AgentTurnOutputSchema>;
