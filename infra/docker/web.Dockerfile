# check=skip=SecretsUsedInArgOrEnv
# Build stage always runs on the host platform (amd64) — Vite output is
# platform-agnostic static files so there is no need to emulate arm64 here.
# Only the final nginx stage produces the platform-specific image layer.
FROM --platform=$BUILDPLATFORM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS build
WORKDIR /app
RUN corepack enable
# Copy workspace manifests and lockfile for deterministic install
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY patches patches
COPY apps/api/package.json apps/api/package.json
COPY apps/desktop/package.json apps/desktop/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/local-identity/package.json packages/local-identity/package.json
COPY packages/module-compiler/package.json packages/module-compiler/package.json
COPY packages/module-engine/package.json packages/module-engine/package.json
COPY packages/offline/package.json packages/offline/package.json
COPY packages/pos-ui/package.json packages/pos-ui/package.json
COPY packages/preview-runtime/package.json packages/preview-runtime/package.json
COPY packages/sdk/package.json packages/sdk/package.json
COPY packages/storefront-sdk/package.json packages/storefront-sdk/package.json
COPY packages/studio-interchange/package.json packages/studio-interchange/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY packages/validators/package.json packages/validators/package.json
COPY packages/website-blocks/package.json packages/website-blocks/package.json
RUN pnpm install --frozen-lockfile
# Copy full sources after install: apps/desktop, packages/* and modules/* change on
# nearly every commit but none of them are needed for `pnpm install` itself (modules/
# isn't even a workspace member) — copying them here keeps the install layer cached.
# modules/ is still needed before the vite build below (see vite.config.js).
COPY packages packages
COPY apps/desktop apps/desktop
COPY apps/shared apps/shared
COPY modules modules

# VITE_ args are only needed for local dev builds — the distributed image
# leaves them empty. At runtime, web-entrypoint.sh injects real values via
# SUPABASE_URL / SUPABASE_ANON_KEY / RUNLY_API_URL container env vars.
ARG VITE_ATLAS_API_URL=""
ARG VITE_RUNLY_API_URL
ARG VITE_SUPABASE_URL=""
ARG VITE_SUPABASE_ANON_KEY=""
ARG VITE_BASE_PATH=/app/
ENV VITE_RUNLY_API_URL=${VITE_RUNLY_API_URL:-$VITE_ATLAS_API_URL}
ENV VITE_ATLAS_API_URL=$VITE_RUNLY_API_URL
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL
ENV VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY
ENV VITE_BASE_PATH=$VITE_BASE_PATH
ARG RUNLY_BUILD_SHA=unknown
ENV RUNLY_BUILD_SHA=$RUNLY_BUILD_SHA

RUN pnpm --filter @runly/desktop build:web

FROM nginx:alpine@sha256:7fc0fb4af7bf006aeb31aea88069976060f8f0a0a86b667126742cc17f4e31ae
RUN apk upgrade --no-cache
LABEL io.runly.installer.contract="studio-realtime-1"
COPY --from=build /app/apps/desktop/dist /usr/share/nginx/html
COPY infra/nginx/spa.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
COPY infra/nginx/web-entrypoint.sh /docker-entrypoint.sh
RUN chmod +x /docker-entrypoint.sh
ENTRYPOINT ["/docker-entrypoint.sh"]
