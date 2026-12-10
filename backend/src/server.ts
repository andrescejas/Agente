import type { OfferedSlot } from '@agente/shared';
import Fastify from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { loadEnv, type AppEnv } from './config/env.js';
import { VertexAiGateway, type AiGateway } from './gateways/ai.gateway.js';
import { GeminiApiKeyGateway } from './gateways/gemini-apikey.gateway.js';
import { GoogleCalendarGateway, type CalendarGateway } from './gateways/calendar.gateway.js';
import {
  CloudTasksGateway,
  InMemoryTasksGateway,
  type TasksGateway,
} from './gateways/tasks.gateway.js';
import { MetaWhatsAppGateway, type WhatsAppGateway } from './gateways/whatsapp.gateway.js';
import { FirebaseTokenVerifier, type TokenVerifier } from './middleware/auth.js';
import { FirestoreAgentStore } from './repositories/firestore.repository.js';
import type { AgentStore } from './repositories/store.interface.js';
import { registerCalendarOAuthRoutes } from './routes/api/calendar-oauth.js';
import { registerPanelRoutes } from './routes/api/panel.js';
import { registerWorkerRoutes } from './routes/internal/worker.js';
import { registerWhatsAppWebhookRoutes } from './routes/webhooks/whatsapp.js';

export interface ServerDeps {
  env: AppEnv;
  store: AgentStore;
  tasks: TasksGateway;
  ai: AiGateway;
  whatsapp: WhatsAppGateway;
  calendar?: CalendarGateway;
  tokenVerifier?: TokenVerifier;
  getAvailableSlots?: (tenantId: string) => Promise<OfferedSlot[]>;
  nowFn?: () => Date;
}

export function buildServer(deps: ServerDeps) {
  const app = Fastify({
    logger: deps.env.NODE_ENV !== 'test',
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // CORS estricto por lista de orígenes permitidos (Firebase Hosting + dev)
  const allowedOrigins = new Set(
    deps.env.CORS_ALLOWED_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  app.addHook('onRequest', async (request, reply) => {
    const origin = request.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Access-Control-Allow-Methods', 'GET,POST,PATCH,OPTIONS');
      reply.header('Access-Control-Allow-Headers', 'Authorization,Content-Type');
      reply.header('Vary', 'Origin');
    }
    if (request.method === 'OPTIONS') {
      return reply.code(204).send();
    }
  });

  app.get('/health', async () => {
    return {
      status: 'ok',
      service: deps.env.SERVICE_ROLE,
      timestamp: new Date().toISOString(),
    };
  });

  if (deps.env.SERVICE_ROLE === 'api' || deps.env.SERVICE_ROLE === 'all') {
    app.register(async (instance) => {
      await registerWhatsAppWebhookRoutes(instance, {
        env: deps.env,
        store: deps.store,
        tasks: deps.tasks,
      });
    });

    if (deps.tokenVerifier) {
      const tokenVerifier = deps.tokenVerifier;
      app.register(async (instance) => {
        await registerPanelRoutes(instance, {
          store: deps.store,
          tokenVerifier,
        });
      });

      if (deps.calendar) {
        const calendar = deps.calendar;
        app.register(async (instance) => {
          await registerCalendarOAuthRoutes(instance, {
            env: deps.env,
            store: deps.store,
            calendar,
            tokenVerifier,
          });
        });
      }
    }
  }

  if (deps.env.SERVICE_ROLE === 'worker' || deps.env.SERVICE_ROLE === 'all') {
    app.register(async (instance) => {
      await registerWorkerRoutes(instance, {
        store: deps.store,
        ai: deps.ai,
        whatsapp: deps.whatsapp,
        calendar: deps.calendar,
        getAvailableSlots: deps.getAvailableSlots,
        nowFn: deps.nowFn,
      });
    });
  }

  return app;
}

function createProductionDeps(env: AppEnv): ServerDeps {
  if (getApps().length === 0) {
    initializeApp({ credential: applicationDefault(), projectId: env.GCP_PROJECT_ID });
  }
  const db = getFirestore();
  db.settings({ ignoreUndefinedProperties: true });
  const store = new FirestoreAgentStore(db);

  const tasks: TasksGateway =
    env.WORKER_BASE_URL && env.WORKER_SERVICE_ACCOUNT_EMAIL
      ? new CloudTasksGateway({
          projectId: env.GCP_PROJECT_ID,
          location: env.GCP_LOCATION,
          queueName: env.CLOUD_TASKS_QUEUE,
          workerBaseUrl: env.WORKER_BASE_URL,
          serviceAccountEmail: env.WORKER_SERVICE_ACCOUNT_EMAIL,
        })
      : new InMemoryTasksGateway();

  const ai: AiGateway = env.GEMINI_API_KEY
    ? new GeminiApiKeyGateway(env.GEMINI_API_KEY, env.VERTEX_MODEL)
    : new VertexAiGateway({
        projectId: env.GCP_PROJECT_ID,
        location: env.VERTEX_LOCATION,
        model: env.VERTEX_MODEL,
      });

  const whatsapp = new MetaWhatsAppGateway(env.WHATSAPP_ACCESS_TOKEN, env.WHATSAPP_GRAPH_VERSION);

  const calendar = new GoogleCalendarGateway({
    clientId: env.GOOGLE_OAUTH_CLIENT_ID,
    clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET,
    redirectUri: env.GOOGLE_OAUTH_REDIRECT_URI,
  });

  const tokenVerifier = new FirebaseTokenVerifier();

  return { env, store, tasks, ai, whatsapp, calendar, tokenVerifier };
}

const isMain = process.argv[1]?.endsWith('server.js');
if (isMain) {
  const env = loadEnv();
  const app = buildServer(createProductionDeps(env));
  app.listen({ port: env.PORT, host: '0.0.0.0' }).catch((err) => {
    app.log.error(err);
    process.exit(1);
  });
}
