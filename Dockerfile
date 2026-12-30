# =============================================================================
# Build Stage — Compile TypeScript & Bundle Vite Frontend
# =============================================================================
FROM node:24-bookworm-slim AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund

COPY tsconfig.json tsconfig.build.json vite.config.ts tailwind.config.js postcss.config.js index.html ./
COPY public ./public
COPY shared ./shared
COPY src ./src
COPY server ./server
COPY scripts/generate-changelog.mjs ./scripts/generate-changelog.mjs

ARG VITE_FIREBASE_API_KEY=
ARG VITE_FIREBASE_AUTH_DOMAIN=
ARG VITE_FIREBASE_PROJECT_ID=
ARG VITE_FIREBASE_APP_ID=
ARG GIT_CHANGELOG_REPO=Hanzo023/cpp-ai-ide
ARG GIT_CHANGELOG_TOKEN=
ENV VITE_FIREBASE_API_KEY=$VITE_FIREBASE_API_KEY \
    VITE_FIREBASE_AUTH_DOMAIN=$VITE_FIREBASE_AUTH_DOMAIN \
    VITE_FIREBASE_PROJECT_ID=$VITE_FIREBASE_PROJECT_ID \
    VITE_FIREBASE_APP_ID=$VITE_FIREBASE_APP_ID

RUN GIT_CHANGELOG_TOKEN="$GIT_CHANGELOG_TOKEN" \
    node scripts/generate-changelog.mjs --fetch-github --repo "${GIT_CHANGELOG_REPO:-Hanzo023/cpp-ai-ide}" --out /tmp/git-changelog.json \
 && GIT_CHANGELOG_FILE=/tmp/git-changelog.json npm run client:build \
 && rm -f /tmp/git-changelog.json

# =============================================================================
# Runtime Stage — Hardened Non-Root Node + g++ / gdb / python3 Container
# =============================================================================
FROM node:24-bookworm-slim AS runtime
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
  && g++ --version >/dev/null \
  && gdb --version >/dev/null \
  && rm -rf /var/lib/apt/lists/*

RUN groupadd --system sandbox && useradd --system --gid sandbox --create-home sandbox

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --no-audit --no-fund && rm -rf /root/.npm

COPY --from=builder /app/dist ./dist
COPY shared ./shared
COPY server ./server
COPY sandbox/unix_sandbox.sh ./sandbox/unix_sandbox.sh

RUN mkdir -p /app/workspace \
 && chown -R root:root /app/dist /app/sandbox /app/server /app/shared \
 && chmod -R a-w /app/dist /app/sandbox /app/server /app/shared \
 && chmod 0755 /app/sandbox/unix_sandbox.sh \
 && chown -R sandbox:sandbox /app/workspace

ENV NODE_ENV=production \
    PORT=3001 \
    HOST=0.0.0.0 \
    PUBLIC_CLOUD_MODE=true \
    MAX_CONCURRENT_COMPILES=2 \
    HOME=/home/sandbox

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

USER sandbox

CMD ["./node_modules/.bin/tsx", "server/index.ts"]
