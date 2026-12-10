# Multi-stage production build using node:22-slim (matching glibc for better-sqlite3)
FROM node:22-slim AS builder

WORKDIR /app

# Native build toolchain in case better-sqlite3 compiles from source
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.shared.json tsconfig.client.json tsconfig.build.json vite.config.ts ./
COPY src ./src

RUN npm run build && npm prune --omit=dev

# Minimal non-root runtime image
FROM node:22-slim AS runtime

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    DB_PATH=/data/fishtank.sqlite

# Keep /app code read-only (root:root) for USER node; only /data is writable by node
RUN mkdir -p /data && chown node:node /data

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "dist/server/index.js"]
