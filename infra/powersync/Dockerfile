FROM node:24-bookworm-slim@sha256:0e0ff40c39bc087845bfb27465a0df4ea419520094bc35842ff83dd8cbe6f9b6
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force && mkdir -p /app/.probes && chown node:node /app/.probes
COPY service.yaml sync-rules.yaml ./
USER node
EXPOSE 8080
ENTRYPOINT ["node", "node_modules/@powersync/service-image/lib/entry.js"]
CMD ["start", "-c", "/app/service.yaml"]
