import { z } from 'zod';

export const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(8080),
  SERVICE_ROLE: z.enum(['api', 'worker', 'all']).default('all'),

  // GCP
  GCP_PROJECT_ID: z.string().min(1).default('agente-dev'),
  GCP_LOCATION: z.string().min(1).default('us-central1'),
  VERTEX_LOCATION: z.string().min(1).default('global'),
  VERTEX_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
  GEMINI_API_KEY: z.string().default(''),
  CONTACT_RATE_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(25),

  // Cloud Tasks -> Worker OIDC
  CLOUD_TASKS_QUEUE: z.string().min(1).default('conversation-turns'),
  WORKER_BASE_URL: z.string().url().optional(),
  WORKER_SERVICE_ACCOUNT_EMAIL: z.string().email().optional(),

  // Meta WhatsApp Cloud API
  WHATSAPP_VERIFY_TOKEN: z.string().min(1).default('dev-verify-token'),
  WHATSAPP_APP_SECRET: z.string().min(1).default('dev-app-secret'),
  WHATSAPP_ACCESS_TOKEN: z.string().default(''),
  WHATSAPP_GRAPH_VERSION: z.string().default('v21.0'),

  // Google Calendar OAuth2
  GOOGLE_OAUTH_CLIENT_ID: z.string().default(''),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().default(''),
  GOOGLE_OAUTH_REDIRECT_URI: z.string().default('http://localhost:8080/api/calendar/callback'),

  // CORS para Panel React (lista separada por comas)
  CORS_ALLOWED_ORIGINS: z.string().default('http://localhost:5173,http://localhost:8080'),
});

export type AppEnv = z.infer<typeof EnvSchema>;

export function loadEnv(raw: NodeJS.ProcessEnv = process.env): AppEnv {
  return EnvSchema.parse(raw);
}
