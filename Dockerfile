# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

COPY tsconfig.json vite.config.ts tailwind.config.js postcss.config.js index.html ./
COPY public ./public
COPY shared ./shared
COPY src ./src
COPY server ./server

RUN npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app

ARG INSTALL_POLYGLOT_TOOLCHAINS=false

RUN apt-get update && apt-get install -y --no-install-recommends \
    g++ \
    gdb \
    python3 \
    ca-certificates \
  && if [ "$INSTALL_POLYGLOT_TOOLCHAINS" = "true" ]; then \
       apt-get install -y --no-install-recommends default-jdk-headless golang-go rustc; \
     fi \
  && rm -rf /var/lib/apt/lists/*

RUN groupadd --system sandbox && useradd --system --gid sandbox --create-home sandbox

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
COPY shared ./shared
COPY server ./server
COPY sandbox ./sandbox
COPY workspace ./workspace

RUN chmod +x /app/sandbox/unix_sandbox.sh 2>/dev/null || true \
 && chown -R sandbox:sandbox /app/dist /app/workspace

ENV NODE_ENV=production \
    PORT=3001 \
    HOST=0.0.0.0 \
    PUBLIC_CLOUD_MODE=true \
    MAX_CONCURRENT_COMPILES=2

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "start"]
