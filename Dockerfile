FROM oven/bun:1-slim AS base

WORKDIR /app

# Install production dependencies with frozen lockfile
COPY package.json bun.lock bunfig.toml ./
RUN bun install --frozen-lockfile --production

# Copy runtime source and public static assets
COPY src ./src
COPY scripts ./scripts
COPY public ./public
COPY LICENSE NOTICE ./

ENV NODE_ENV=production \
    DOLPHIN_ENV=prod \
    PORT=3000 \
    DOLPHIN_DATA_DIR=/data

RUN mkdir -p /data/uploads/thumbs && chown -R bun:bun /app /data

USER bun

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["bun", "src/index.ts"]
