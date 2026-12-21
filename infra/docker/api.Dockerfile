FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS deps
WORKDIR /app
# pnpm is cached in a fixed COREPACK_HOME so the final stage can copy it:
# runtime containers must never download their package manager.
ENV COREPACK_HOME=/opt/corepack
RUN corepack enable
# IMPORTANT: this `deps` stage must stay byte-identical to the one in
# worker.Dockerfile. BuildKit then reuses the same cached layers for both
# images, so the (slow, QEMU-emulated on arm64) install only runs once per
# release and the resulting layer is pushed once and shared by both tags.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY patches patches
COPY prisma.config.ts prisma.config.ts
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
# Install depends only on the manifests above, so it stays cached across
# schema changes and new migrations (which land on almost every feature).
RUN corepack install && pnpm install --frozen-lockfile
# Only schema.prisma is needed to generate the client; migrations/seed are
# copied in the final stage so adding a migration never re-runs generate.
COPY prisma/schema.prisma prisma/schema.prisma
RUN DIRECT_URL=postgresql://postgres:postgres@localhost:5432/postgres pnpm prisma:generate && \
    pnpm prune --prod

FROM --platform=$BUILDPLATFORM golang:1.26.9-alpine@sha256:3082400e369fa24d5fc60bca20edab3f6d604e0c5a690ec66b295eff4dd87ade AS secure-esbuild
ADD --checksum=sha256:04cb2d38fb6af093577aa8bf174add7286099b65ef7854480cbbb8ff061cef1f https://github.com/evanw/esbuild/archive/609683d892977362a0f99026cb74b96263d728a9.tar.gz /tmp/esbuild.tar.gz
WORKDIR /src
ARG TARGETARCH
RUN tar -xf /tmp/esbuild.tar.gz --strip-components=1 && CGO_ENABLED=0 GOOS=linux GOARCH=$TARGETARCH \
    go build -trimpath -ldflags="-s -w" -o /out/esbuild ./cmd/esbuild

FROM deps AS runtime-deps
# pnpm prune is not recursive across workspaces. Install the actual server closure.
RUN rm -rf /app/node_modules /app/apps/*/node_modules /app/packages/*/node_modules \
    && pnpm --filter runly-erp-starter --filter '@runly/api...' --filter '@runly/worker...' install --prod --offline --frozen-lockfile \
    && DIRECT_URL=postgresql://postgres:postgres@localhost:5432/postgres pnpm prisma:generate

FROM deps AS website-runtime
COPY packages packages
COPY apps/desktop/src apps/desktop/src
COPY apps/shared apps/shared
COPY scripts/build-website-public-runtime.mjs scripts/build-website-public-runtime.mjs
RUN node scripts/build-website-public-runtime.mjs apps/api/public/website-runtime

FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a
LABEL io.runly.installer.contract="studio-realtime-1" io.runly.runtime.launcher="node-1"
RUN apk upgrade --no-cache
WORKDIR /app
# Runtime uses Node and Prisma directly. Package managers remain in the builder.
ENV CHECKPOINT_DISABLE=1
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/pnpm /usr/local/bin/pnpx
# Alpine ships no fonts: sharp/librsvg needs at least one to draw text, otherwise
# the label PNG preview shows empty boxes. Liberation Sans is metric-compatible
# with Arial (the family the renderer asks for); DejaVu covers accents and symbols.
RUN apk add --no-cache fontconfig font-liberation ttf-dejavu && fc-cache -f
# Pruned production tree only — devDependencies stay behind in the deps stage.
COPY --from=runtime-deps /app /app
COPY --from=secure-esbuild /out/esbuild /usr/local/bin/runly-esbuild
RUN find /app/node_modules -path '*/@esbuild/*/bin/esbuild' -type f -delete \
    && find /app/node_modules -path '*/esbuild/bin/esbuild' -type f -exec cp /usr/local/bin/runly-esbuild '{}' \;
ENV ESBUILD_BINARY_PATH=/usr/local/bin/runly-esbuild
RUN node --version && test -f /app/node_modules/prisma/build/index.js
# Copy full sources after install: packages/* and modules/* change on nearly every
# commit but neither is needed for `pnpm install` (modules/ isn't even a workspace
# member), so copying them here keeps the expensive install+prisma layer cached.
COPY prisma prisma
COPY packages packages
COPY infra/installer/supabase/volumes/db/studio-realtime-role.sql infra/installer/supabase/volumes/db/studio-realtime-role.sql
COPY infra/installer/supabase/volumes/db/notes-private-storage-owner.sql infra/installer/supabase/volumes/db/notes-private-storage-owner.sql
COPY modules modules
COPY apps/api apps/api
# The template command reuses these pure JS blueprints; no administrative UI.
COPY apps/desktop/src/website/runlyTemplates apps/desktop/src/website/runlyTemplates
COPY apps/desktop/src/website/runlyBlocks/templates apps/desktop/src/website/runlyBlocks/templates
# Images packaged with built-in templates: applying one copies them into the company's Files.
COPY apps/desktop/public/website-templates apps/desktop/public/website-templates
COPY --from=website-runtime /app/apps/api/public/website-runtime apps/api/public/website-runtime
COPY apps/shared apps/shared
COPY scripts/diagnose-studio-catalog.mjs scripts/diagnose-studio-catalog.mjs
COPY apps/desktop/public/module-logos apps/desktop/public/module-logos
COPY apps/desktop/public/runly/runly-logo-email.png apps/desktop/public/runly/runly-logo-email.png
COPY infra/docker/api-entrypoint.sh /entrypoint.sh
COPY infra/docker/drop-privileges.sh /drop-privileges.sh
# Non-root runtime (F1B Stage 2): dedicated uid/gid 10001 (not 1000, which is
# often a real user on the host). Only the module and bundle directories are
# writable by it; the code tree stays root-owned and read-only for the process.
RUN sed -i 's/\r$//' /entrypoint.sh /drop-privileges.sh && chmod 0755 /entrypoint.sh /drop-privileges.sh \
  && apk add --no-cache su-exec \
  && addgroup -S -g 10001 runly && adduser -S -D -H -u 10001 -G runly runly \
  && mkdir -p /app/modules/custom /app/apps/api/bundles && chown -R runly:runly /app/modules/custom /app/apps/api/bundles
ARG RUNLY_BUILD_SHA=unknown
ENV RUNLY_BUILD_SHA=$RUNLY_BUILD_SHA
EXPOSE 4010
ENTRYPOINT ["/drop-privileges.sh"]
CMD ["/entrypoint.sh"]
