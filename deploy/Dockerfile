# Memorium selfhost — imagen multi-stage Node 24 (node:sqlite + FTS5)
FROM node:24-bookworm-slim AS build

ENV CI=true

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@11.7.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json tsconfig.base.json ./
COPY packages ./packages

RUN pnpm install --frozen-lockfile --ignore-scripts \
  && pnpm build \
  && pnpm --filter @memorium/cli deploy --prod --legacy /app/prod

FROM node:24-bookworm-slim AS runtime

ENV NODE_ENV=production \
    MEMORIUM_MODE=server \
    MEMORIUM_DATA_DIR=/data \
    MEMORIUM_PORT=8787 \
    MEMORIUM_LOG_LEVEL=info
# Sin MEMORIUM_HOST el servidor escucha en loopback (127.0.0.1). En compose se
# fija 0.0.0.0 dentro del contenedor para publicar solo en 127.0.0.1 del host
# (o compartir red interna con Caddy).

WORKDIR /app

# pnpm deploy --prod --legacy genera un árbol autocontenido con las dependencias
# de producción y los paquetes del workspace (@memorium/*), sin devDependencies.
COPY --from=build /app/prod /app
RUN mkdir -p /data && chown -R node:node /app /data

USER node

EXPOSE 8787
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.MEMORIUM_PORT || 8787) + '/health').then(async (r) => { if (!r.ok) process.exit(1); const b = await r.json(); if (b?.data?.status !== 'ok') process.exit(1); }).catch(() => process.exit(1))"

CMD ["node", "dist/index.js", "serve"]
