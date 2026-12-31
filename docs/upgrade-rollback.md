# Actualización y rollback

- **Fecha:** 2026-12-27
- **Alcance:** procedimiento seguro para actualizar MemoriuM (local y selfhost) con backup previo, migraciones y rollback. Versión actual: `v1.2.0`.
- **Referencias:** [backup-restore.md](backup-restore.md) · [administration.md](administration.md) · [selfhost.md](selfhost.md) · [CHANGELOG.md](../CHANGELOG.md).

## 1. Antes de actualizar

1. Lee el [CHANGELOG](../CHANGELOG.md) de la versión destino.
2. Comprueba el estado actual: `memorium doctor --json` y `memorium health --json` (`healthy=true`; backup reciente).
3. **Backup cifrado fuera del data-dir:**
   ```bash
   MEMORIUM_BACKUP_PASSPHRASE_FILE=~/.memorium-backup-passphrase \
     memorium backup --out ./backups/pre-upgrade.mrmbk --json
   ```
   Copia `.mrmbk` **y** `.manifest.json` a otro medio. Verifica que el manifest existe y `verified_at` está relleno.
4. Anota la versión actual y el commit/estructura de despliegue:
   ```bash
   memorium --version
   node packages/cli/dist/index.js --version   # o el binario instalado
   ```
5. Revisa la compatibilidad de contratos: snapshot MCP congelado en [protocol/mcp-v1.json](protocol/mcp-v1.json) (retrocompatible con `mcp-v0`) y REST en [protocol/openapi-v1.json](protocol/openapi-v1.json). Un cambio incompatible exigiría nueva versión de contrato.

## 2. Actualizar una instalación local (monorepo Node)

```bash
git pull --ff-only
pnpm install --frozen-lockfile
pnpm build
pnpm lint && pnpm typecheck && pnpm test   # opcional pero recomendado antes de servir
# Alternativa empaquetada:
pnpm release:pack --no-check                # genera release-out/SHA256SUMS y tarballs locales
```

- Las migraciones SQLite son **ascendentes y con checksum**; se aplican al abrir la base (o `memorium init`/`doctor`). No edites migraciones existentes.
- Tras actualizar, **reinicia los hosts MCP** si cambió el contrato o el perfil (los clientes cachean `tools/list`).
- Verifica: `memorium doctor --json` (esquema/migraciones/integridad/audit), `memorium health --json` (`status=ok`).

## 3. Actualizar un selfhost Docker

```bash
# 1) Backup dentro del contenedor/datos (o desde el host montando el volumen)
docker compose -f deploy/docker-compose.yml exec memorium \
  node dist/index.js backup --out /data/backups/pre-upgrade.mrmbk --json
# Copia /data/backups/pre-upgrade.mrmbk* fuera del host

# 2) Nuevo código/imagen
git pull --ff-only
docker compose -f deploy/docker-compose.yml build --pull
docker compose -f deploy/docker-compose.yml up -d
docker compose -f deploy/docker-compose.yml ps
curl -fsS http://127.0.0.1:8787/health || true
```

- `docker compose stop` antes de cualquier `restore`.
- `pnpm deploy` (árbol de producción) puede usarse fuera de Docker: `pnpm release:pack` genera `memorium-<version>-node.tar.gz` con `dist/index.js` en la raíz del paquete; descomprime y ejecuta con Node ≥ 22 LTS.
- La imagen se puede construir multi-arquitectura localmente con `pnpm docker:multiarch` (OCI archive `linux/amd64`+`linux/arm64`, sin push a registro).

## 4. Verificación post-upgrade

```bash
memorium doctor --json                  # healthy=true; schema_version al día
memorium audit --verify                 # cadena de auditoría intacta
memorium health --json                  # status=ok (backup reciente) o degraded planificado
memorium sync status --verify           # chunks/cola/conflictos según corresponda
# Smoke funcional mínimo
memorium search "prueba de humo" --project <proyecto> --json
```

- Comprueba que el servidor responde con headers de seguridad (`curl -I`), que el bootstrap no está expuesto y que la UI carga sin errores.
- Revisa que backups/restore sigan funcionando con el binario nuevo (drill en un data-dir temporal si hubo cambio de esquema).
- Reintenta cualquier flujo crítico propio (sync, migración Engram sombra, Obsidian si se usa).

## 5. Rollback

### Opción A — Rollback de binario + base antigua (recomendado si el esquema cambió)

1. **Detén el servicio** (`docker compose stop memorium` / `systemctl stop memorium`).
2. Restaura la base previa con el binario **de la versión anterior** si el restore aplicara migraciones superiores:
   ```bash
   memorium restore ./backups/pre-upgrade.mrmbk \
     --passphrase-file ~/.memorium-backup-passphrase --data-dir <data-dir> --json
   ```
   El restore rechaza esquemas más nuevos; por eso conviene conservar el binario anterior hasta validar el upgrade.
3. Vuelve al código/imagen anterior (`git switch <commit-anterior>` + `pnpm build` o `docker compose` con la imagen previa).
4. Arranca y verifica con `doctor`/`health`.

### Opción B — Rollback sin restore (solo si no hay migraciones disruptivas)

- Vuelve al binario/código anterior y arranca sobre la base actual si `doctor` reporta compatibilidad de esquema. Si el esquema es más nuevo que el binario anterior, SQLite/MemoriuM rechaza operar con seguridad → usa la opción A.

### Opción C — Migración Engram (cutover)

- `memorium migrate rollback <batch-id> --data-dir <dir>` elimina solo las entidades insertadas por ese batch (conserva filas preexistentes y el export Engram). Ver [engram-migration.md](engram-migration.md).

### Opción D — Skills/observaciones individuales

- `delete` es soft delete (recuperable con admin/include-deleted); `--hard` y `forget-subject` son permanentes → restore desde backup/export si se necesitan.

## 6. Compatibilidad de contratos y datos

- **MCP:** `mcp-v1` mantiene todas las tools, esquemas y perfiles de `mcp-v0` (core 8, agent 48, admin 74 tras el cambio del 2026-12-31; en 1.1.0 eran 44 y 69). Cambios futuros incompatibles requieren `mcp-v2` y test de compatibilidad.
- **OpenAPI:** `openapi-v1.json` cubre todas las rutas REST `/api/v1` registradas por Fastify; el test falla si el servidor añade una ruta sin documentarla o si el snapshot diverge.
- **Export/import:** `schema_version: 2` con adaptador legacy v1; import transaccional con checksum/referencias. En servidor solo `owner` y sin reemplazar settings.
- **Esquema SQLite:** versión actual 8 (v7 añadió `work_leases`, `automation_runs`, `automation_decisions`; v8 añade `observations.pinned_at`/`pinned_by`, `project` en `sync_tombstones` y el trigger `projects_ad_requires_empty`; migración ascendente con checksum); toda migración nueva debe ser ascendente, con checksum y test de preservación.
- **Versión de producto:** `1.2.0`.

## 7. Release local (sin publicación automática)

```bash
pnpm release:check            # lint, typecheck, test, check:links, audit:deps
pnpm release:pack             # tarballs node+source, release-notes.md, SHA256SUMS, release-manifest.json
MEMORIUM_SIGN=1 MEMORIUM_GPG_KEY=<key-id> pnpm release:pack --no-check   # firma opcional (GPG/minisign); sin clave ⇒ skipped documentado
```

- `release-out/` está en `.gitignore`; no se versionan artefactos.
- `release:pack` marca `published: false`: no crea tags, releases, registros ni push.
- Firma: con `MEMORIUM_SIGN=1` usa GPG (`MEMORIUM_GPG_KEY` opcional) o minisign (`MEMORIUM_MINISIGN_KEY` ruta de clave); si no hay clave, firma `skipped` con motivo en el manifest. Nunca se guardan claves en el repo.

## 8. Checklist de rollback seguro

- [ ] Backup pre-upgrade verificado y copiado fuera del host.
- [ ] Binario/versión anterior disponible para restaurar con el servicio parado.
- [ ] Servicio detenido antes de `restore`.
- [ ] `doctor` + `health` + `audit --verify` en verde tras el rollback.
- [ ] Hosts MCP reiniciados tras volver a la versión anterior.
- [ ] Incidente/rollback registrado en el CHANGELOG o notas operativas (sin secretos).
