# syntax=docker/dockerfile:1
#
# Imagen del servidor (API + web) y de las copias de seguridad. Fase 2, paquete 2e.
#
#   docker buildx build --platform linux/amd64,linux/arm64 -f infra/api.Dockerfile .
#
# Etapas: `build` (compila), `runtime` (base común), `backup` (copias con rclone) y `api` (la
# última, la que sale si no se pide otra). `build` corre siempre en la plataforma de la máquina
# que construye: lo que produce es JavaScript, igual para amd64 y arm64. Así construir para arm64
# no emula pnpm ni Vite; solo las etapas finales son de la plataforma de destino.

FROM --platform=$BUILDPLATFORM node:22-alpine AS build
RUN npm install -g pnpm@10.28.0
WORKDIR /src
COPY . .
# Solo la API, la web y sus dependencias del workspace (sin la app móvil).
RUN --mount=type=cache,id=finanzas-pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile --store-dir /pnpm-store \
      --filter "@finanzas/api..." --filter "@finanzas/web..."
RUN pnpm --filter @finanzas/api build && pnpm --filter @finanzas/web build

# Lo que comparten la API y las copias: los bundles (autocontenidos, sin node_modules) y la web.
FROM node:22-alpine AS runtime
ENV NODE_ENV=production \
    FINANZAS_HOST=0.0.0.0 \
    FINANZAS_PORT=8787 \
    FINANZAS_DB_PATH=/data/finanzas.sqlite
WORKDIR /app/apps/api
COPY --from=build /src/apps/api/dist ./dist
COPY --from=build /src/apps/web/dist /app/apps/web/dist
# Con el dueño puesto aquí, un volumen con nombre nuevo nace del usuario `node`, no de root.
RUN mkdir -p /data && chown node:node /data

FROM runtime AS backup
RUN apk add --no-cache rclone && mkdir -p /backups && chown node:node /backups
COPY infra/backup-lib.mjs infra/backup.mjs infra/restore.mjs /app/infra/
ENV BACKUP_DIR=/backups \
    RCLONE_REMOTE=gdrive-crypt:finanzas \
    RCLONE_CONFIG_SRC=/config/rclone/rclone.conf
USER node
ENTRYPOINT ["node", "--disable-warning=ExperimentalWarning", "/app/infra/backup.mjs"]
CMD ["daemon"]

FROM runtime AS api
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.FINANZAS_PORT + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Si FINANZAS_MANIFEST apunta a un fichero que aún no existe (antes de 2f), la API arranca sin
# manifiesto en vez de fallar en bucle: todo funciona salvo importar.
CMD ["sh", "-c", "if [ -n \"$FINANZAS_MANIFEST\" ] && [ ! -f \"$FINANZAS_MANIFEST\" ]; then echo \"Aviso: no existe $FINANZAS_MANIFEST; la API arranca sin manifiesto y no podrá importar hasta que exista.\" >&2; unset FINANZAS_MANIFEST; fi; exec node --disable-warning=ExperimentalWarning dist/server.js"]
