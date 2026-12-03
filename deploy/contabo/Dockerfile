# The CRM for a Contabo VPS: the built frontend + the Node.js server of deploy/contabo (docs/DEPLOYMENT_CONTABO.md).
# Build from the repository root:   docker build -f deploy/contabo/Dockerfile .      (docker-compose.yml does this for you)

# ---- 1. build the frontend and bundle the server ----
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# These are baked into the browser bundle WHEN IT IS BUILT (public values only), so they are build arguments, not runtime variables.
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ARG VITE_TURNSTILE_SITE_KEY
ARG VITE_CRM_ENVIRONMENT
ARG VITE_SENTRY_DSN
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL \
    VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY \
    VITE_TURNSTILE_SITE_KEY=$VITE_TURNSTILE_SITE_KEY \
    VITE_CRM_ENVIRONMENT=$VITE_CRM_ENVIRONMENT \
    VITE_SENTRY_DSN=$VITE_SENTRY_DSN \
    REQUIRE_BUILD_ENV=1
# stops the build when VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are missing (a frontend nobody can sign in to), see scripts/check-build-env.mjs
RUN npm run build
RUN npx esbuild deploy/contabo/main.ts --bundle --platform=node --format=esm --packages=external --outfile=dist-server/main.mjs --log-level=warning

# ---- 2. only the packages the server needs at run time ----
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# ---- 3. the image that runs ----
FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 DIST_DIR=/app/dist TZ=UTC
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist-server/main.mjs"]
