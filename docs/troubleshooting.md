# Troubleshooting — problemas frecuentes

- **Fecha:** 2026-12-27
- **Alcance:** diagnóstico rápido en local y selfhost. Tablas específicas: [selfhost.md §13](selfhost.md#13-troubleshooting) y [sync.md §7](sync.md#7-troubleshooting).
- **Referencias:** [administration.md](administration.md) · [backup-restore.md](backup-restore.md) · [security-hardening.md](security-hardening.md) · [upgrade-rollback.md](upgrade-rollback.md).

## 1. Diagnóstico primero

```bash
memorium doctor --json          # DB, migraciones, integridad, FK, FTS, audit, backup, sync (read-only)
memorium health --json          # sonda persistente de ledger, backup reciente, sync
memorium audit --workspace <slug> --verify
memorium sync status --verify
```

- `doctor`/`health` con `healthy=false` ⇒ problema crítico (DB/migraciones/integridad/audit/sonda). `/health` responderá 503.
- `status=degraded` con `healthy=true` ⇒ solo falta backup reciente verificado (`memorium backup`).

## 2. Instalación y CLI

| Síntoma | Causa probable | Remedio |
|---|---|---|
| `notInitializedError` / base no existe | `memorium init` no ejecutado en ese `--data-dir` | `memorium init --data-dir <ruta>` |
| `WAL mode could not be enabled` / rechazo UNC | Directorio en NFS/SMB/red | Usa disco local; `assertLocalDataDir` rechaza UNC |
| `memorium: command not found` | No está instalado como binario o no hay build | `pnpm build`, usa `pnpm memorium` o enlaza `packages/cli/dist/index.js` |
| Error Node `node:sqlite` | Node < 22 | Usa Node ≥ 22 LTS (probado 22.23.2 y 24.22.3) |
| Salida CLI en inglés sin sistema en inglés | Locale no `es*` o `MEMORIUM_LANG`/`--lang` | Usa `--lang es` o `MEMORIUM_LANG=es`; `--lang en` fuerza inglés |
| `project_ambiguous` | Varios alias/repositorios resuelven al mismo nombre | Pasa `--project <nombre>` explícito o revisa `memorium project aliases` |
| `project_required` | Operación con ámbito `project` sin proyecto resoluble | Pasa `--project` o ejecuta desde el repo/config `.memorium/config.json` |
| `ambiguous_id` | Prefijo corto coincide con varios IDs | Usa un prefijo más largo o el ID completo |
| Tras actualizar no aparecen tools nuevas en el host | El host cachea `tools/list` | **Reinicia el host MCP** (no basta un chat nuevo); verifica `--profile` |

## 3. MCP y hosts

| Síntoma | Causa probable | Remedio |
|---|---|---|
| `forbidden` con `{tool, profile}` | Tool fuera del perfil (`core`/`agent`/`admin`) | Usa `--profile admin` o la tool permitida; `core` ≤ 8 tools |
| `setup` reporta conflicto y no cambia nada | Ya existe una entrada `memorium` distinta o JSON/TOML inválido | Corrige/elimina la entrada conflictiva; mira el detalle de `conflicts` |
| Hook no inyecta contexto | Runner sin permiso o ruta de `cliEntry` cambiada | Ejecuta `memorium hook <host> session-start` con JSON de prueba; es fail-open (código 0) |
| `memory_save_prompt` devuelve `privacy_blocked` | Captura de prompts off por defecto | Es opt-in explícito (`opt_in: true` y política del workspace) |
| Resultados `no_match: true` | Sin candidatos/cobertura < umbral o proyecto sin alias | Revisa `reason`/`suggested_queries`; usa `memory_list_projects` o `--project` |

## 4. Autenticación, servidor y UI

| Síntoma | Causa probable | Remedio |
|---|---|---|
| `401 invalid API token` | Token mal formado o secreto incorrecto | Usa formato `mrm_<prefix>_<secret>`; el secreto se muestra una vez |
| `401 token_revoked` | Token revocado/expirado, bootstrap ya usado o sesión expirada | Emite token nuevo (`token create`/`workspace bootstrap`) |
| `403 forbidden` tras cambio de rol/membership | El rol efectivo se deriva de la membership viva; el token antiguo ya no coincide | Reemite el token tras cambiar/eliminar membership (diseño de seguridad) |
| `403 CSRF token is required` | Mutación con cookie sin `x-memorium-csrf` | Envía el valor de la cookie `memorium_csrf` en el header (la UI ya lo hace) |
| `403 Origin is not allowed` | CORS allowlist no incluye el origen | Añade el origen a `MEMORIUM_CORS_ORIGINS` |
| `403 scope_forbidden` | `private`/`global` rechazados por política de servidor | No envíes privados al servidor; owner puede habilitar política (auditada) |
| `403 Vault path is outside the server allowlist` | Falta `MEMORIUM_VAULT_ROOTS` o la ruta está fuera | Configura la allowlist en el host y usa una ruta dentro |
| `403 Sync directory is outside the server allowlist` | `dir=` en `/api/v1/sync/status` fuera de data-dir/sync-dir | Usa `MEMORIUM_SYNC_DIR` o un dir dentro de `MEMORIUM_DATA_DIR` |
| `413 budget_exceeded` | Body > `MEMORIUM_BODY_LIMIT_BYTES` (1 MiB) o presupuesto de contexto/asist excedido | Reduce payload o sube el límite del operador |
| `422 secret_detected` | Secreto/`<private>` de alta confianza en captura | Redacta y reenvía; la previsualización ya viene redactada |
| `422 privacy_blocked` | PII pendiente/borrador en transporte compartido, o prompt | Decide la revisión de privacidad o aprueba; prompts requieren opt-in |
| `429 rate_limited` | Más de `MEMORIUM_RATE_LIMIT_PER_MINUTE` por IP | Espera `Retry-After` o ajusta el límite (rate limit por IP, no por token) |
| `503` en `/health` | DB/migraciones/integridad/FK/FTS/audit/sonda ledger fallan | `memorium doctor --json`; revisa permisos/volumen; restaura backup si corrupción |
| `status=degraded` en `/health` | Sin backup reciente verificado (>168 h) | `memorium backup`; el healthcheck Docker falla hasta tener backup reciente |
| `404` en `/api/v1/...` de otro workspace | Aislamiento por token/workspace | Usa un token del workspace dueño; el `workspace_id` del payload se ignora |
| UI muestra `Sesión expirada` | TTL de sesión (`MEMORIUM_UI_SESSION_TTL_HOURS`, 12 h) | Vuelve a entrar con bootstrap/token |

## 5. Búsqueda, skills y gobernanza

| Síntoma | Causa probable | Remedio |
|---|---|---|
| Skill creada no aparece en `assist`/`skill_search` | Nace `draft`; solo visible a su autor | `skill test <id>` y `skill promote <id> --approve` (gates + aprobador) |
| `skill_promote` `approval_required` | Falta `approve: true` o aprobador | Usa aprobador/owner; para `team`/`global` reúne ≥3 actores positivos y éxito ≥0.70 |
| `approval_required` en contextos/reglas compartidos | Nacen `draft` | `approval decide <id> --decision approve` (owner/approver) |
| `gate_failed` | `skill_test` roto, conflictos abiertos o evidencia insuficiente | Revisa `details.gates`; edita la skill (nueva versión vuelve a draft) |
| Outcome no sube el ranking | Mismo actor/día ya contado o procedencia baja | Usa actores distintos/`user_confirmed`; revisa `outcome_summary` |
| `revision_conflict` | `expected_revision`/`expected_version`/`expected_updated_at` obsoleto | Relee (`get`) y reintenta con la revisión actual |
| `fingerprint` caducado en consolidación | Cambió revisión/owner entre preview y confirm | Repite preview (`confirm:false`) y confirma con el nuevo fingerprint |
| `forget_subject` no borra algo | El sujeto aparece en otro formato/ámbito | Normaliza el término; `--dry-run` muestra recuentos; recuerda que es irreversible |

## 6. Sync, migración y Obsidian

- Sync: ver [sync.md §7](sync.md#7-troubleshooting) (`integrity_failed`, `delete_update_conflict`, `skill_approved_conflict`, cola atascada, `push privacy_blocked/scope_forbidden`).
- Migración Engram: ver [engram-migration.md](engram-migration.md) para el flujo sombra, cutover y rollback.
- Obsidian: el espejo solo escribe en `{vault}/memorium/`; si `memorium` es un symlink o un fichero, se rechaza (quítalo). El grafo se configura en `memorium/graph-config.json`, nunca en `.obsidian/`. Notas humanas editadas se preservan con `on_human_edit=preserve`; usa `force` solo si quieres sobrescribirlas.

## 7. Backup/restore y actualización

| Síntoma | Causa probable | Remedio |
|---|---|---|
| `EBUSY` al restaurar | Servicio aún abierto sobre la base | Detén `memorium serve`/contenedor y reintenta; se conserva `.pre-restore-<ts>` |
| Passphrase incorrecta / archivo manipulado | Hash/checksum no coincide | Restaura el `.mrmbk` **y** el manifest correctos; no edites el archivo |
| Backup rechazado por argv | Se intentó pasar la passphrase como flag | Usa env/`MEMORIUM_BACKUP_PASSPHRASE_FILE`/`--passphrase-file`/`--passphrase-stdin` |
| Restore rechaza esquema más nuevo | Backup de una versión posterior | Instala primero la versión que lo creó o usa el binario correspondiente |
| Upgrade con problemas | Migración/checksum inesperado | Sigue [upgrade-rollback.md](upgrade-rollback.md): detén, backup, actualiza, verifica; rollback = restore + binario anterior |

## 8. Rendimiento

| Síntoma | Causa probable | Remedio |
|---|---|---|
| Búsquedas amplias lentas en corpus grandes | `bm25` sobre muchos matches en un hilo Node | Acota términos/`limit`; usa filtros de proyecto/ámbito; revisa el roadmap de escalado |
| Guardado concurrente lento/`SQLITE_BUSY` | Un solo escritor WAL; procesos escribiendo a la vez | Evita NFS/SMB; transacciones cortas; no compartas un mismo data-dir entre procesos |
| `integrity_check` lento en `doctor` | Base grande | Es una operación de diagnóstico; `/health` público está cacheado y no ejecuta sonda de escritura |
| Arranque CLI lento en Windows | Antivirus escaneando procesos `node` | Excluye el workspace en Defender si aplica |
