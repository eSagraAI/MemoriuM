# Seguridad

## Estado

Versión estable `1.0.0`. La guía operativa de hardening está en [docs/security-hardening.md](docs/security-hardening.md); el contrato de amenazas y controles aplicados se resume en ese documento y en [docs/administration.md](docs/administration.md).

## Reportar una vulnerabilidad

- Usa el **GitHub Security Advisory privado** del repositorio (pestaña Security → Report a vulnerability). No abras un issue público con detalles explotables ni secretos reales.
- Incluye: impacto, alcance afectado (modo local/servidor, componente, versión), pasos de reproducción mínimos y, si puedes, una prueba de concepto con datos ficticios.
- No incluyas tokens, claves ni datos personales reales en el reporte; redáctalos o usa valores sintéticos.
- Los reportes se revisan con buena fe y se responde cuando es posible; no hay SLA publicado.

## En alcance

- Fugas de memoria entre workspaces, proyectos o ámbitos (`private`, `project`, `team`, `global`), incluidas métricas, export/sync del servidor y transportes MCP stdio/HTTP.
- Exposición de secretos o PII en captura, almacenamiento, búsquedas, previsualizaciones de privacidad, ledger, audit, logs, exports, sync o backups (`.mrmbk`/manifest/estado).
- Autenticación/autorización del servidor selfhosted: tokens `mrm_`/bootstrap, sesiones de UI, cookies/CSRF, RBAC/scopes, revocación/expiación y sesiones MCP ligadas a identidad.
- Manipulación del `audit_log` encadenado o de backups/restore; falsos OK en `/health`/`doctor` ante fallo de persistencia.
- Configuración insegura del reverse proxy/TLS/túnel (Caddy, Cloudflare Tunnel, Tailscale) o exposición de `/api/v1`/`/mcp` sin TLS.
- Inyección de prompts/contenido en memorias o skills que intente saltarse permisos o exfiltrar datos.
- Embeddings locales configurados a un endpoint no confiable: envío de contenido (redactado, nunca `private`/prompts/secretos) fuera del dispositivo; abuso del endpoint o respuestas maliciosas (se validan vectores y hay timeout + fallback léxico).
- Obsidian: escapes del namespace `{vault}/memorium/` por `..`/symlinks/rutas absolutas, sobrescritura de ediciones humanas, modificación de `.obsidian/` o archivos ajenos, o indexación de notas privadas/excluidas.
- Reglas de decisión/contextos/consolidación manipulados desde payloads: autorización derivada del token/sesión, aprobación compartida, fingerprint/owner/revisión y auditoría de consolidación.
- Señales de atascado/hooks que filtren argumentos de herramientas o intenten telemetría remota (el estado local solo guarda hashes; no hay red).
- Corrupción de datos, tombstones, migraciones o sync que pierda o mezcle registros.
- Sync/migración: gzip bombs/chunks corruptos o manifest manipulado (límites/hash/estado `rejected`), colisión de IDs entre workspaces (`identity_collision`), resurrección tras hard delete, sobrescritura silenciosa por `base_revision` caducada, conflicto de skill aprobada que reemplace la aprobada sin revisión, fuga de `private`/prompts/borradores/secretos por push/pull Git o servidor, passphrase de export en argv, repositorio Git público con datos compartidos, import de schema/versión Engram no soportados o rollback que borre filas preexistentes o modifique Engram.
- Ejecución de código no deseada a través de comandos, hooks, plantillas o dependencias.

## Fuera de alcance

- Ataques que requieran acceso físico o administrador a la máquina local con SQLite sin cifrar.
- Vulnerabilidades de hosts de terceros (Claude Code, Codex, Cursor, etc.) sin impacto directo en MemoriuM.
- Ingeniería social contra el operador.

## Prácticas del proyecto

- Secretos fuera del repositorio; tokens `mrm_` con `scrypt`+sal y prefijo indexado, secretos mostrados una vez; nunca en URLs, logs ni argumentos. Passphrase de backup solo env/fichero/stdin, jamás argv.
- Redacción/bloqueo duro antes de guardar y de sincronizar; prompts y ámbito privado excluidos/rechazados por defecto en transporte compartido; PII con revisión auditada y previsualización siempre redactada; `forget_subject` auditado por hash.
- Embeddings solo locales y desactivados por defecto; `private`, prompts y secretos nunca se envían al proveedor; textos re-redactados/truncados; fallback léxico sin errores no manejados ante fallo del proveedor; sin servicios externos de pago ni reranker.
- Obsidian: escritura atómica y solo dentro de `{vault}/memorium/`; rechazo de `..`/rutas absolutas ajenas/symlinks/escapes; `.obsidian/` nunca se modifica (grafo en `memorium/graph-config.json`); `preserve` respeta ediciones humanas; writeback solo notas gestionadas con hash y encola revisión sin sobrescribir; pruebas de frontera en la suite de tests.
- Hooks de atascado: estado local `0600` con hashes de argumentos (nunca args crudos/prompts), sin red/telemetría, oferta única por episodio; captura pasiva de subagentes solo opt-in y acotada; fail-open.
- Autorización siempre en el servicio desde token/sesión (nunca `workspace_id` del payload); comparación en tiempo constante; cookies `HttpOnly`/`SameSite=Lax`/`Secure` tras TLS + CSRF; headers de seguridad, CORS allowlist, body limit y rate limit; logs JSON sin contenido.
- `audit_log` append-only encadenado y verificado por `doctor`/`health`/endpoint/CLI; backup cifrado AES-256-GCM con manifest/checksum y restore validado (servicio parado).
- Pruebas de aislamiento entre workspaces (búsqueda, assist, ledger, métricas, export/sync, MCP), de fuga de secretos/PII, de tokens revocados/expirados/fuera de scope, de manipulación de audit y de backup/restore como puertas de calidad locales.
- Despliegue: bind loopback por defecto, TLS tras reverse proxy, Cloudflare Tunnel/Tailscale documentados; nunca publicar `/mcp` o `/api/v1` sin TLS; `MEMORIUM_COOKIE_SECURE=1` con HTTPS.
