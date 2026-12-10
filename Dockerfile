# syntax=docker/dockerfile:1

FROM oven/bun:1-slim AS deps

WORKDIR /app

# Install production dependencies only with frozen lockfile and no persisted cache
COPY package.json bun.lock bunfig.toml ./
RUN bun install --frozen-lockfile --production --no-cache


FROM oven/bun:1-slim AS runtime

WORKDIR /app

ENV NODE_ENV=production \
    DOLPHIN_ENV=prod \
    PORT=3000 \
    DOLPHIN_DATA_DIR=/data \
    MALLOC_ARENA_MAX=2

RUN mkdir -p /data/uploads/thumbs && chown -R bun:bun /app /data

# Copy production dependencies and minimal runtime files owned by non-root user
COPY --from=deps --chown=bun:bun /app/node_modules ./node_modules
COPY --chown=bun:bun package.json ./
COPY --chown=bun:bun src ./src
COPY --chown=bun:bun scripts/maintenance.ts ./scripts/maintenance.ts
COPY --chown=bun:bun public ./public
COPY --chown=bun:bun LICENSE NOTICE ./

USER bun

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health', { signal: AbortSignal.timeout(4000) }).then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["bun", "src/index.ts"]
