# Infraestructura de Referencia (Stack Mens → Proyecto Bot SaaS)

Documento base de infraestructura para replicar en el nuevo proyecto de Bot WhatsApp SaaS multi-tenant, manteniendo el mismo stack operativo de GCP + Firebase + TypeScript que ya funciona en Mens.

---

## 1. Cloud Provider y Separación de Ambientes
- **Cloud:** Google Cloud Platform (GCP) + Firebase.
- **Ambientes aislados:** 3 proyectos GCP independientes (`dev`, `qa`, `prod`), cada uno con su propia base de datos, autenticación, storage y secretos.
- **Región:**
  - Referencia actual (Mens DEV): `us-central1` (primaria) + `us-east1` (DR/backups).
  - Nota para proyectos nuevos con usuarios en Argentina/LATAM: evaluar `southamerica-east1` (San Pablo) desde el día 1 para reducir latencia 3×–4× (co-localizando siempre Firestore + Cloud Run en la misma región).
- **Infraestructura como Código (IaC):** Terraform (`infra/terraform/envs/{dev,qa,prod}` + `infra/terraform/modules/*`) con estado remoto en bucket GCS (`tfstate` con versioning).

---

## 2. Monorepo y Stack de Ejecución
- **Monorepo:** `pnpm` workspaces (`pnpm@10.15.1`):
  - `shared/` — contratos Zod y tipos TypeScript compartidos.
  - `backend/` — API / webhooks en Node.js 20 LTS + TypeScript estricto + Fastify 5 + `fastify-type-provider-zod` + Pino (logs JSON estructurados).
  - `frontend/` — panel web en React 18 + Vite 5 (SPA estático) + React Router 6 + TanStack Query 5 + Zustand + Tailwind CSS.
  - `infra/` — Terraform.
- **Contenedores:** Docker multi-stage (`node:20-slim` + `pnpm@10.15.1`), escuchando en `PORT=8080`.

---

## 3. Servicios GCP Utilizados

| Capa | Servicio GCP | Configuración base |
|---|---|---|
| **Compute (API / Webhooks)** | Google Cloud Run | Serverless sobre Docker. `min-instances = 0` en `dev` (scale-to-zero), `1` en `prod` (sin cold starts); 512 MiB–1 GiB RAM, 1 vCPU. |
| **Workers / Servicios internos** | Google Cloud Run (`--no-allow-unauthenticated`) | Solo invocables vía IAM `roles/run.invoker` + validación de OIDC Identity Token del Service Account llamador. |
| **Hosting Frontend** | Firebase Hosting | CDN global, SPA rewrite `** → /index.html`, headers `no-cache` en HTML e `immutable` (1 año) en `/assets/**`. |
| **Base de datos** | Cloud Firestore (Native Mode) | Multi-tenant lógico por `tenantId` en colecciones raíz. `firestore.rules` con denegación total a clientes directos (`allow read, write: if false;`); todo acceso pasa por backend (Firebase Admin SDK). PITR (7 días) + exports a GCS. |
| **Autenticación** | Firebase Authentication | JWT ID Tokens con custom claims (`{ tenantId, role }`) validados en middleware Fastify. |
| **Storage** | Google Cloud Storage (GCS) | Buckets separados por función con políticas de retención/lifecycle. |
| **Secretos** | Google Secret Manager | Inyectados en Cloud Run vía `--set-secrets` (ej. tokens de WhatsApp Cloud API, webhook verify token, claves de firma). |
| **Builds y Registry** | Cloud Build + Artifact Registry | Imágenes en `<region>-docker.pkg.dev/<project-id>/cloud-run-source-deploy/<service>:latest`. |
| **Tareas programadas** | Cloud Scheduler | Invoca endpoints internos de Cloud Run autenticados con OIDC. |
| **Observabilidad** | Cloud Logging + Cloud Monitoring | Logs JSON de Pino, métricas basadas en logs, uptime checks y alertas por email/SMS en `prod`. |

---

## 4. Patrón de Dockerfile (Multi-Stage Monorepo)

```dockerfile
FROM node:20-slim AS builder
WORKDIR /app
RUN npm install -g pnpm@10.15.1

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY shared/package.json ./shared/
COPY backend/package.json ./backend/
RUN pnpm install --frozen-lockfile

COPY shared ./shared
COPY backend ./backend
RUN pnpm --filter shared run build && pnpm --filter backend run build

FROM node:20-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080
RUN npm install -g pnpm@10.15.1

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY shared/package.json ./shared/
COPY backend/package.json ./backend/
RUN pnpm install --prod --frozen-lockfile

COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/backend/dist ./backend/dist

WORKDIR /app/backend
EXPOSE 8080
CMD ["node", "dist/server.js"]
```

---

## 5. Flujo de Despliegue y Calidad
- **Deploy Backend (Cloud Run):**
  ```bash
  gcloud run deploy <service-name> --source . --region <region> --project <project-id> --quiet
  ```
- **Deploy Frontend (Firebase Hosting):**
  ```bash
  pnpm --filter frontend run build
  firebase deploy --only hosting --project <project-id>
  ```
- **Orden obligatorio cuando cambian contratos `shared/`:** desplegar **Backend primero**, **Frontend segundo**.
- **Calidad local y Git Hooks:**
  - `husky` + `lint-staged` en `pre-commit` (Prettier + ESLint).
  - `pnpm -r --if-present run typecheck` en `pre-push`.
  - `Vitest` para tests unitarios y de integración.
