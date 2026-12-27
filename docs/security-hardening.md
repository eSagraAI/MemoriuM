# Seguridad y hardening — guía operativa

- **Fecha:** 2026-12-27
- **Alcance:** controles de seguridad aplicables en local y selfhost, lista de comprobación de despliegue y endurecimiento, cadena de suministro y respuesta a incidentes.
- **Referencias:** [SECURITY.md](../SECURITY.md) · [selfhost.md](selfhost.md) · [administration.md](administration.md) · [backup-restore.md](backup-restore.md).

## 1. Fronteras de seguridad

| Frontera | Control |
|---|---|
| Dispositivo local | SQLite en `MEMORIUM_DATA_DIR` (0700/0600); `private` y prompts nunca salen por export/sync por defecto; redacción antes de guardar; secretos de alta confianza redactados/bloqueados |
| Servidor selfhosted | Auth Bearer `mrm_...` o cookie de sesión + CSRF; RBAC y scopes (workspace/proyecto/rol/tools); `private`, prompts y `global` rechazados por defecto; aprobaciones humanas; audit encadenado |
| Transporte | TLS terminado en Caddy/Cloudflare Tunnel/Tailscale; `MEMORIUM_COOKIE_SECURE=1`; HSTS en Caddy; bind loopback por defecto; CORS allowlist; body limit; rate limit por IP |
| Contenido recuperado | Siempre dato no confiable (`trust: untrusted_data`): no concede permisos ni ejecuta; patrones de inyección se marcan y en servidor fuerzan `draft`; las skills requieren aprobación |
| Archivos del host | Obsidian confinado a `MEMORIUM_VAULT_ROOTS` en servidor; `cwd` de cliente ignorado; sync dir confinado a data-dir/`MEMORIUM_SYNC_DIR`; namespace `{vault}/memorium/` sin symlinks |
| Secretos de operación | Passphrases solo env/fichero/stdin; tokens mostrados una vez y hasheados con scrypt+sal; logs sin tokens/cuerpos/rutas de usuario |

## 2. Checklist de hardening del servidor

- [ ] `MEMORIUM_HOST=127.0.0.1` (o red interna de contenedor) detrás de TLS; nunca expongas `8787` a Internet sin proxy TLS.
- [ ] `MEMORIUM_COOKIE_SECURE=1` (o `MEMORIUM_PUBLIC_URL=https://...`).
- [ ] `MEMORIUM_CORS_ORIGINS` limitado a orígenes propios si usas UI/API desde otro origen (vacío = mismo origen).
- [ ] `MEMORIUM_AUTO_BOOTSTRAP=0` tras el primer bootstrap (o rota el bootstrap-token y no lo dejes en disco).
- [ ] `MEMORIUM_DATA_DIR` en disco local (no NFS/SMB), permisos 0700; volumen Docker propiedad de `node`.
- [ ] `MEMORIUM_BACKUP_PASSPHRASE_FILE`/`MEMORIUM_EXPORT_PASSPHRASE_FILE` fuera del data-dir, permisos 0600.
- [ ] `MEMORIUM_VAULT_ROOTS` con rutas absolutas allowlisted si usas Obsidian en servidor (sin ella, export/index/writeback/status se rechazan).
- [ ] `MEMORIUM_SYNC_DIR` y data-dir sin acceso de escritura para usuarios no confiables.
- [ ] `MEMORIUM_RATE_LIMIT_PER_MINUTE` y `MEMORIUM_BODY_LIMIT_BYTES` acordes al uso; rate limit por IP (no confíes en `X-Forwarded-*` salvo `MEMORIUM_TRUST_PROXY=1` con proxy propio).
- [ ] Tokens de mínimo privilegio con expiración y `projects`/`scopes`/`tools`; revocar tokens de exempleados y reemitir tras cambio de rol.
- [ ] `MEMORIUM_EMBEDDING_PROVIDER=none` salvo proveedor local de confianza; nunca endpoints de pago.
- [ ] Healthcheck del contenedor exige `status=ok`; programa backups para que pase de `degraded` a `ok`.
- [ ] Logs redirigidos a `journald`/rotación; nadie con acceso a logs ve contenido (solo IDs/rutas/métricas).

## 3. Endurecimiento de la aplicación (ya aplicado)

- **Auth:** `scrypt`+sal por token (`N=16384,r=8,p=1`), prefijo indexado, `timingSafeEqual`; caché acotada de verificaciones **correctas** (SHA-256 de secreto+hash) para evitar scrypt por request; revocación/expiración/membership se comprueban en DB en cada request; cambiar rol o quitar membership invalida tokens antiguos.
- **Sesiones UI:** token y CSRF solo como hashes; cookies `HttpOnly`/`SameSite=Lax`/`Secure`; CSRF double-submit obligatorio en mutaciones con cookie; logout revoca.
- **RBAC en servicio:** `owner` administra, `approver` aprueba/decide privacidad/promoción/conflictos, `member` escribe borradores y no publica aprobados por sync ni aprueba, `reader` solo lectura, `metrics` solo agregados. Se aplica también por MCP HTTP (denegación de tools admin/owner según rol) y por MCP stdio vía perfil.
- **Scopes:** `projects` se aplica también en operaciones por ID; `scopes` limita ámbitos visibles/capturables; `tools` es allowlist MCP.
- **Privacidad:** secretos de alta confianza y `<private>` bloqueo duro en servidor; PII flag suave con revisión `redact|keep|suppress` auditada; `keep` prohibido con secretos; `forget_subject` purga y deja tombstones `hard_delete` + limpia copias de sync; audit solo hash.
- **Inyección de prompts:** escáner multilingüe determinista en captura y actualización; en transporte compartido, contenido sospechoso va a `draft` aunque la auto-aprobación esté activa; respuestas llevan `trust: untrusted_data` y `injection`/`injection_suspicious`.
- **Sync:** push/pull por lotes atómico; no-aprobadores no publican `approved` (se demota a draft y autoría del actor autenticado); `take_remote` de conflictos exige owner/approver; tombstones `hard_delete` terminales y `delete_update_conflict` por timestamp en observaciones, skills, contextos, reglas y prompts; secretos/`<private>` bloqueados en cualquier campo de texto; chunks ≤ 4 MiB comprimidos/8 MiB descomprimidos y manifest ≤ 1 MiB/10 000 entradas; gzip bombs rechazadas.
- **Obsidian:** namespace `{vault}/memorium/` sin symlinks; `assertInsideRoot` rechaza `..`/absolutos/NUL/symlinks; índice solo lectura con límites; notas `private` ocultas a members/readers; writeback solo notas gestionadas con hash.
- **HTTP:** headers `nosniff`/`DENY`/`no-referrer`/COOP/Permissions-Policy/CSP estricta (`default-src 'self'`, sin inline); CORS allowlist; body limit; rate limit por IP con tope de buckets; `/health` público cacheado 10 s sin sonda de escritura; errores sin stack/rutas/secretos; JSON malformado/profundo/`__proto__` → 400 y nunca 500.
- **Ficheros/JSON:** `assertJsonDepth` (48 niveles) en export/import y sync; frontmatter null-prototype; Zod estricto en todas las fronteras; límites de tamaño en import JSON de CLI; respuestas de embeddings ≤ 8192 dims y ≤ 2 MiB.
- **Dependencias:** mínimas y justificadas (`zod`, `fastify`, `@modelcontextprotocol/sdk`; dev: TypeScript/ESLint/Vitest/@types/node); sin scripts de ciclo de vida en manifiestos; Docker instala con `--ignore-scripts`.

## 4. Auditoría de dependencias / cadena de suministro

Ejecuta localmente `pnpm audit:deps` (con red; reporte JSON en stdout):

- `pnpm audit --json` informa de vulnerabilidades conocidas; el script falla si hay avisos `high` o `critical`.
- Manifiestos del workspace sin `preinstall/install/postinstall/prepare`; lockfile `pnpm-lock.yaml` versionado.
- Si no hay red, `pnpm audit:deps` sale 0 con `audit.available=false` y mantiene el inventario de dependencias; `--strict` falla si la auditoría no está disponible.

Riesgos residuales conocidos en v1.0: imagen base Docker sin digest pin (revisar en cada bump), `pnpm audit` depende de la base de advisories de npm, y no hay firma de artefactos por defecto (GPG/minisign opcionales fuera del repo).

## 5. Pruebas de seguridad y fuzzing

- La suite `pnpm test` incluye pruebas de inyección inerte, fuzzing de FTS/export/sync, gzip bomb, path traversal/frontmatter/globs, regresiones de seguridad, fuzzing de JSON/TOML de setup, XSS/CSP/CSRF, fuzzing HTTP, rate limit por IP, Obsidian confinado y aislamiento/replay.
- `pnpm check:links` verifica enlaces relativos de la documentación.

## 6. Respuesta a incidentes (resumen)

1. **Aislar:** rota `MEMORIUM_HTTP_TOKEN`/tokens afectados (`memorium token revoke`), detén el servicio si hay corrupción.
2. **Preservar evidencia:** copia el volumen/base y logs JSON (sin contenido sensible); no edites `audit_log`.
3. **Evaluar:** `memorium audit --verify`, `memorium doctor --json`, `memorium health --json`, revisa tokens/memberships y backups recientes.
4. **Remediar:** revoca tokens/memberships, restaura backup verificado con el servicio parado si hay integridad rota, rota passphrases y bootstrap.
5. **Comunicar:** sigue [SECURITY.md](../SECURITY.md) para reportes privados; no incluyas secretos reales.

## 7. Reportar vulnerabilidades

Usa el GitHub Security Advisory privado del repositorio (ver [SECURITY.md](../SECURITY.md)); incluye impacto, alcance, reproducción mínima con datos ficticios y versión. No publiques detalles explotables ni secretos reales.
