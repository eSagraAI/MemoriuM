# Despliegue selfhost de MemoriuM

- **Fecha:** 2026-12-27
- **Alcance:** servidor Fastify de un nodo SQLite (`memorium serve`), volumen `/data`, reverse proxy opcional, acceso sin coste vía Cloudflare Tunnel o Tailscale, imagen multi-arquitectura (`amd64`+`arm64`) y release local reproducible. Guía de hardening: [docs/security-hardening.md](../docs/security-hardening.md).
- **Guía operativa completa:** [docs/selfhost.md](../docs/selfhost.md)

## Archivos

| Archivo | Uso |
|---|---|
| `Dockerfile` | Imagen multi-stage `node:24-bookworm-slim` (Node 24 con `node:sqlite` + FTS5; el paquete local/MCP requiere Node ≥ 22 LTS). Instala con `--frozen-lockfile --ignore-scripts`, compila `packages/core`, `packages/mcp`, `packages/api` y `packages/cli`, empaqueta con `pnpm deploy --prod --legacy` y ejecuta `memorium serve`. Construible para `linux/amd64` y `linux/arm64` con BuildKit (`pnpm docker:multiarch`). |
| `docker-compose.yml` | Servicio `memorium` con volumen `memorium-data` montado en `/data`, bind en `127.0.0.1:8787` y healthcheck `/health` (solo `status=ok` cuenta como sano; `degraded` sin backup reciente verificado marca el contenedor `unhealthy`). Servicio `caddy` opcional bajo `--profile tls`. |
| `Caddyfile` | Reverse proxy de ejemplo con TLS automático; MemoriuM escucha HTTP en la red interna. |

## Inicio rápido

```bash
# 1) Build + arranque (solo MemoriuM, loopback)
docker compose -f deploy/docker-compose.yml up -d --build

# 2) Estado y health real
docker compose -f deploy/docker-compose.yml ps
curl -sS http://127.0.0.1:8787/health | python -m json.tool   # o jq

# 3) Token de bootstrap del primer arranque (se muestra una vez, un solo uso)
docker compose -f deploy/docker-compose.yml exec memorium cat /data/bootstrap-token

# 4) Login UI: abrir http://127.0.0.1:8787/ y canjear el token, o por API:
curl -sS -c cookies.txt -X POST http://127.0.0.1:8787/api/v1/auth/bootstrap \
  -H 'content-type: application/json' -d '{"token":"mboot_..."}'
curl -sS -b cookies.txt http://127.0.0.1:8787/api/v1/me

# 5) MCP Streamable HTTP autenticado (token API creado por UI/CLI)
curl -sS -X POST http://127.0.0.1:8787/mcp \
  -H 'authorization: Bearer mrm_...' \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

El primer arranque sin workspaces crea el workspace `default` (`team`) con owner `admin` y escribe el token bootstrap de un solo uso en `/data/bootstrap-token` (permisos `0600`, nunca en logs). Desactívalo con `MEMORIUM_AUTO_BOOTSTRAP=0` si prefieres bootstrappear desde CLI (`memorium workspace create ...`).

## TLS y acceso remoto sin coste

- **Caddy (incluido):** `MEMORIUM_COOKIE_SECURE=1 MEMORIUM_DOMAIN=memorium.example.com docker compose -f deploy/docker-compose.yml --profile tls up -d --build`. Caddy obtiene el certificado; MemoriuM queda solo en la red interna de Compose.
- **Cloudflare Tunnel:** expón el servicio interno con `cloudflared tunnel` (sin abrir puertos). No hace falta publicar 8787; el tráfico sale por el daemon local. Cookies `Secure` activables con `MEMORIUM_COOKIE_SECURE=1` y `MEMORIUM_PUBLIC_URL=https://...`.
- **Tailscale:** usa `tailscale serve`/`tailscale funnel` o una IP tailnet; restringe el bind a la interfaz tailnet si no quieres loopback.
- **Nunca** publiques `/api/v1` o `/mcp` sin TLS ni sin allowlist; CORS por defecto está vacío (mismo origen) y se configura con `MEMORIUM_CORS_ORIGINS=https://a,https://b`.

## Backup y restore (operación)

El backup usa la API de backup de SQLite (consistente con WAL) y cifra con AES-256-GCM + scrypt. La passphrase se pasa por variable/fichero/stdin, **jamás por argv**, y **nunca** debe guardarse dentro del volumen `/data` (junto al backup cifrado): mantenla en un gestor de secretos o en un fichero `0600` fuera del volumen:

```bash
# passphrase en TU máquina, fuera del volumen (0600); entra por stdin, no queda en /data
printf '%s' "$YOUR_PASSPHRASE" | docker compose -f deploy/docker-compose.yml exec -T memorium \
  node dist/index.js backup --passphrase-stdin --out /data/backups/manual.mrmbk --json

# copiar el .mrmbk y su .manifest.json fuera del host/volumen (y guardar la passphrase aparte)
docker cp "$(docker compose -f deploy/docker-compose.yml ps -q memorium):/data/backups/manual.mrmbk" ./manual.mrmbk
docker cp "$(docker compose -f deploy/docker-compose.yml ps -q memorium):/data/backups/manual.mrmbk.manifest.json" ./manual.mrmbk.manifest.json

# restore: detener el servicio primero para no retener la base; el fichero de passphrase
# se monta solo lectura desde fuera del volumen de datos
docker compose -f deploy/docker-compose.yml stop memorium
docker compose -f deploy/docker-compose.yml run --rm --no-deps -T \
  -v "$PWD:/restore:ro" -v "$HOME/.memorium-backup-passphrase:/run/secret/passphrase:ro" memorium \
  node dist/index.js restore /restore/manual.mrmbk \
  --passphrase-file /run/secret/passphrase --json
docker compose -f deploy/docker-compose.yml start memorium
```

- El **healthcheck** de `memorium` comprueba la API interna (`/health`, `status=ok`); con el perfil `tls`, verifica aparte DNS/certificado/TLS con `curl -fsS https://<dominio>/health` o un monitor externo (Uptime Kuma, healthchecks.io, etc.).

Notas:

- El **restore requiere que el servicio esté parado** (en Windows/POSIX renombrar la base abierta falla con `EBUSY`). La base previa se conserva como `/data/memorium.db.pre-restore-<timestamp>`.
- `meta`/`manifest` no contienen la passphrase; `backup-state.json` (0600) guarda el backup reciente verificado que usan `/health` y `doctor`.
- `chmod 0700` del directorio y `0600` de ficheros se aplica en POSIX; en Windows se ignoran los bits POSIX (se recomienda NTFS con ACL restringidas).
- No uses NFS/SMB para `/data`: WAL no es seguro en red; `assertLocalDataDir` rechaza rutas UNC y el arranque falla si WAL no está disponible.

## Empaquetado multi-arquitectura y release local

```bash
# OCI archive local para linux/amd64 + linux/arm64 (sin push a registro)
pnpm docker:multiarch
# -> release-out/memorium-linux-amd64-arm64-oci.tar + docker-build-metadata.json

# Release local (tarballs node/source + release-notes.md + SHA256SUMS + manifest; firma opcional)
pnpm release:check
pnpm release:pack
```

Los artefactos son locales (`release-out/` está ignorado): ni se publican en registros ni se crean tags o releases desde estos scripts. El binario único (Node SEA/Bun) no se distribuye en v1.0.

## Verificación local

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm lint && pnpm typecheck && pnpm test
pnpm check:links
docker compose -f deploy/docker-compose.yml config
docker compose -f deploy/docker-compose.yml build
docker compose -f deploy/docker-compose.yml up -d
# smoke: /health, bootstrap, setup/init/save en /tmp/clean, backup, health=ok
docker compose -f deploy/docker-compose.yml down -v
```

Los tests de integración cubren el servidor, RBAC, privacidad, sync, migraciones, backup/restore y el contrato OpenAPI.
