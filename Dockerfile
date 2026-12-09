FROM node:20-slim AS builder
WORKDIR /app
RUN npm install -g pnpm@10.15.1

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY shared/package.json ./shared/
COPY backend/package.json ./backend/
RUN pnpm install --frozen-lockfile

COPY shared ./shared
COPY backend ./backend
RUN pnpm --filter @agente/shared run build && pnpm --filter @agente/backend run build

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
