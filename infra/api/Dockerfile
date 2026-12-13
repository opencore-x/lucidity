# Build from the repository root: docker build -f infra/api/Dockerfile .
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:0e0ff40c39bc087845bfb27465a0df4ea419520094bc35842ff83dd8cbe6f9b6

FROM ${NODE_IMAGE} AS build
WORKDIR /build
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
COPY packages/decisions/package.json packages/decisions/
COPY packages/typescript-config/package.json packages/typescript-config/
RUN pnpm install --filter @lucidity/api... --frozen-lockfile --ignore-scripts
COPY apps/api apps/api
COPY packages/db packages/db
COPY packages/shared packages/shared
COPY packages/decisions packages/decisions
COPY packages/typescript-config packages/typescript-config
COPY infra/api infra/api
RUN pnpm --filter @lucidity/api... build

# Same staging as build-release.sh, then drop everything the API does not load.
RUN set -eu; \
  for p in apps/api packages/db packages/shared packages/decisions packages/typescript-config infra/api; do \
    mkdir -p "/stage/$p"; \
  done; \
  cp package.json pnpm-lock.yaml /stage/; \
  cp -a infra/api/. /stage/infra/api/; \
  for p in apps/api packages/db packages/shared packages/decisions; do \
    cp -a "$p/package.json" "$p/dist" "$p/node_modules" "/stage/$p/"; \
  done; \
  cp -a packages/typescript-config/. /stage/packages/typescript-config/; \
  cp -a node_modules /stage/; \
  node infra/api/prune-release.mjs /stage; \
  rm -rf /stage/infra/api/test; \
  LUCIDITY_MIGRATOR_MODULE=/stage/infra/api/migrate.mjs \
    node --input-type=module -e 'await import(process.env.LUCIDITY_MIGRATOR_MODULE)'; \
  for banned in react-native @op-engineering+op-sqlite expo-sqlite; do \
    if ls /stage/node_modules/.pnpm | grep -q "^${banned}"; then echo "Release still contains ${banned}" >&2; exit 1; fi; \
  done

FROM ${NODE_IMAGE}
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=1000:1000 /stage/ ./
USER 1000:1000
EXPOSE 3001
CMD ["node", "apps/api/dist/index.js"]
