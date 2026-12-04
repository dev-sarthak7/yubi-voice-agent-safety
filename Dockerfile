# syntax=docker/dockerfile:1
#
# Multi-stage build for the Voice Agent Safety API + worker.
# Node 20 (LTS) on a slim Debian base, pinned. The dashboard is built in a
# separate stage and copied into the image so a single container can serve both
# the API and the built SPA (see src/api/app.ts static handler).

# ---------------------------------------------------------------------------
FROM node:20.18.1-bookworm-slim AS base
ENV NODE_ENV=production
WORKDIR /app
# OpenSSL is needed by Prisma's engines on slim images.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# ---------------------------------------------------------------------------
# Backend dependencies + build
FROM base AS backend
COPY package.json package-lock.json ./
RUN npm ci
COPY prisma ./prisma
RUN npx prisma generate
COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
RUN npm run build

# ---------------------------------------------------------------------------
# Frontend build
FROM node:20.18.1-bookworm-slim AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# ---------------------------------------------------------------------------
# Runtime image
FROM base AS runtime
COPY --from=backend /app/node_modules ./node_modules
COPY --from=backend /app/dist ./dist
COPY --from=backend /app/prisma ./prisma
COPY --from=backend /app/scripts ./scripts
COPY --from=backend /app/package.json ./package.json
COPY --from=frontend /app/frontend/dist ./frontend/dist

# Drop privileges.
RUN useradd --create-home --uid 10001 appuser && chown -R appuser:appuser /app
USER appuser

EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:4000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Default command runs the API. The worker service in docker-compose overrides
# this with the worker entrypoint (`node dist/workers/worker-entry.js`).
CMD ["node", "dist/src/index.js"]
