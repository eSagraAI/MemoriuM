# Administración de MemoriuM

- **Fecha:** 2026-12-27
- **Alcance:** operación diaria de un nodo local o selfhosted: workspaces, roles, tokens, aprobaciones, privacidad, auditoría, métricas, ajustes, mantenimiento y diagnóstico.
- **Referencias:** [selfhost.md](selfhost.md) · [security-hardening.md](security-hardening.md) · [backup-restore.md](backup-restore.md) · [sync.md](sync.md) · [troubleshooting.md](troubleshooting.md).

## 1. Modelo de identidad

- **Workspaces:** `personal | team | org`. El modo local crea un workspace por defecto; el servidor crea `default` (`team`) en el primer arranque si `MEMORIUM_AUTO_BOOTSTRAP=1`.
- **Actores:** `user | agent | service`, con `actor_key` único por workspace.
- **Roles:** `owner > approver > member > reader`; `metrics` es un rol aislado solo para agregados.
  - `owner`: workspaces, settings, memberships, tokens, import/export, rollback y repair.
  - `approver`: aprobaciones, privacidad, promoción/deprecación de skills, auditoría, export/obsidian, resolución de conflictos `take_remote`.
  - `member`: lectura/escritura de memoria, sesiones, outcomes, juicios, contexto propio; **no** publica aprobados por sync ni aprueba.
  - `reader`: solo lectura (MCP bloquea tools mutantes; REST bloquea mutaciones).
  - `metrics`: solo health/doctor/stats/team_metrics.
- **Tokens API:** `mrm_<prefix>_<secret>`, secreto mostrado una vez; en la base solo `scrypt`+sal y prefijo. Expiración/revocación inmediata. **El rol efectivo se deriva de la membership viva**: quitar una membership o cambiar su rol invalida los tokens antiguos (hay que reemitirlos).
- **Scopes de token:** `role`, `profile` (`core|agent|admin`), `projects` (allowlist aplicada también a operaciones por ID), `scopes` (`private|project|team|global`), `tools` (allowlist MCP).
- **Bandeja de trabajo y automatización:** cualquier token `member+` puede usar las work tools/endpoints para colas que su rol permite (relaciones, conflictos seguros, revisiones, candidatos, outcomes); aprobaciones, privacidad, promoción de skills y `take_remote` exigen `owner`/`approver`. `reader` no reclama/resuelve y `metrics` no accede. Las categorías en modo `human`, los ítems `needs_human` o los que agotan `max_claims` sólo los resuelve un owner/approver en sesión humana/UI (los tokens usan vista agente). Ver [automation.md](automation.md).
- **Bootstrap de admin:** token `mboot_...` de un solo uso, canjeado por sesión de UI (cookie `HttpOnly`/`SameSite=Lax`/`Secure` tras TLS + CSRF `x-memorium-csrf`).

```bash
memorium workspace create --slug acme --name "Acme" --kind team --owner-key owner --bootstrap
memorium workspace list
memorium workspace bootstrap --workspace acme
memorium membership add --workspace acme --actor-key ana --role approver --actor-name "Ana"
memorium membership list --workspace acme
memorium membership remove --workspace acme --actor-key ana     # invalida sus tokens
memorium token create --workspace acme --actor-key ci --role member --label ci \
  --scopes '{"profile":"agent","projects":["checkout-api"],"scopes":["project","team"]}'
memorium token list --workspace acme
memorium token revoke --workspace acme --id <tok_id|prefix>
```

## 2. Política de ámbito y privacidad

En servidor (`sharedTransport=true`, `strictPrivacy=true`):

| Entrada | Por defecto | Opt-in de owner (auditado) |
|---|---|---|
| `private` | Rechazada (`scope_forbidden`) | `shared_transport_allow_private=true` |
| Prompts | Rechazados (`privacy_blocked`) | `shared_transport_allow_prompts=true` |
| `global` | Desactivado (`scope_forbidden`) | `global_sharing_enabled=true` + aprobación |
| `project`/`team` observaciones | `draft` hasta aprobación (`shared_observation_auto_approve=false`) | `shared_observation_auto_approve=true` |
| Skills | Siempre `draft` | Promoción con gates + aprobador |
| Secretos de alta confianza / `<private>` | Bloqueo duro (`secret_detected`) | — |
| PII | Flag suave + `privacy_review` pendiente | Decisión `redact`/`keep`/`suppress` |
| Contenido con patrones de inyección | En transporte compartido se fuerza `draft` | Aprobación humana explícita |

- La previsualización de privacidad siempre está redactada ítem por ítem. `keep` exige razón y está prohibido si hay secretos/`<private>`.
- `forget_subject` (owner/approver) purga observaciones, skills, prompts y evidencia de outcomes que contengan el sujeto; deja tombstones `hard_delete`, limpia copias en `sync_mutations`, `sync_conflicts`, cola offline y tombstones, y audita solo el hash del sujeto. No es reversible: haz backup antes si hay duda.

```bash
memorium approval list --workspace acme --status pending
memorium approval decide <apr_id> --decision approve --reason "revisado" --workspace acme
memorium privacy list --workspace acme --status pending
memorium privacy scan observation <obs_id> --workspace acme
memorium privacy decide <prv_id> --decision redact --reason "PII" --workspace acme
memorium forget-subject persona --workspace acme --dry-run
```

## 3. Ajustes del workspace

Los settings están versionados en `workspaces.settings_json` y se validan con Zod. Se cambian con `memorium workspace settings --set '<json>'` o `PATCH /api/v1/workspaces/settings` (owner). Categorías: ámbitos/política de transporte, autonomía (`auto_approve_local`, `shared_observation_auto_approve`), presupuestos (`assist_*`, `context_*`, `max_*`), ventanas de revisión y dedupe, fórmulas de ranking/frescura/umbrales, evidencia de promoción, retención de ledger, embeddings locales, backup (`backup_max_age_hours`), métricas (`metrics_min_active_actors`) y automatización (`automation`: preset `personal|conservative`, `enabled`, `allowed_scopes`, `lease_seconds`, `max_claims`, `max_items_per_run`, `actor_key` y `categories[queue] {mode, min_confidence}`). Toda clave cambiada se audita; los cambios de `automation` incluyen el snapshot de la política con su `version` incrementada.

```bash
memorium automation policy --workspace acme --set '{"preset":"personal"}'
memorium automation policy --workspace acme --set '{"categories":{"approvals":{"mode":"agent","min_confidence":0.85}}}'
memorium automation policy --workspace acme --set '{"enabled":false}'
```

- Preset `personal` (por defecto en workspace `personal`): rutinas seguras locales en `auto` (`approvals`, `privacy_reviews`, `sync_conflicts`, `review_due`, `drafts`, `skill_refresh`), `skill_promotions`/`relations`/`skill_candidates` en `agent`, scopes `private+project`.
- Preset `conservative` (por defecto en `team`/`org`): sin determinista, todo en `agent` salvo `skill_promotions` en `human`, scopes `project`. Las acciones destructivas/irreversibles y las compuertas de privacidad/evidencia siguen prohibidas o exigidas en ambos presets. Detalle completo en [automation.md](automation.md).

## 4. Auditoría, ledger y métricas

- **Audit log:** append-only encadenado por hash (`seq`, `payload_hash`, `prev_hash`, `hash`). Verifícalo con `memorium audit --workspace acme --verify`, `audit --verify` y `doctor`. Una manipulación devuelve `healthy=false`, primer `seq` roto y exit 1.
- **Ledger:** eventos `save/update/delete/search/assist/context/timeline/get/no_match/skill_load/skill_outcome/approval/sync/...` con IDs, hashes de consulta, latencia y metadata acotada; **nunca** contenido. Consulta con `memorium ledger` o `memory_ledger` (admin). En el perfil `agent`, `memory_ledger` solo devuelve el rastro propio por sesión/actor (`session_id`, `actor_id`), excluye eventos administrativos/seguridad y entidades `private`, y redacta metadatos. La retención por defecto es 90 días (configurable; sin borrado automático no solicitado).
- **Recibo de valor:** `memorium stats [--days N] [--project X] [--json]`, `GET /api/v1/value-receipt`, `memory_stats` (incluye `value_receipt`) y dashboard **Sistema → Valor**. Tokens inyectados, baseline de volcado del corpus, ahorro estimado, hit rate de búsqueda/assist, tasa de `no_match`, uso/outcomes por skill y actor, y punto de equilibrio de captura por skill con supuestos visibles. Supresión de equipo con `metrics_min_active_actors`; el rastro propio siempre queda visible. Fórmulas en [value-receipt.md](value-receipt.md). Nunca incluye contenido ni telemetría saliente.
- **Router de decisiones:** tool `memory_decision_for`, `POST /api/v1/decisions/for` y `memorium decision for <situación>` buscan y rankean observaciones `type=decision` aprobadas y no privadas con FTS/ranking determinista, citan fuente (`id`, `title`, `revision`, `updated_at`), extraen aplicabilidad/alternativas si el contenido las guarda y marcan supersesiones; presupuesto de bytes configurable (4 KiB por defecto, 16 KiB máximo) y truncado UTF-8 limpio. Siguen `GET /api/v1/decision-rules`, `/api/v1/decisions/evaluate|journal`, `decision create|update|rules|decide|evaluate|journal`.
- **Métricas de equipo:** `memorium metrics --workspace acme --days 14`, `GET /api/v1/metrics/team`, `team_metrics`. Días UTC con <3 actores activos se suprimen sin cifras y los totales/`weak_topics` se anulan si hay supresión; `never_content: true`, `measured: true`, `basis` visible. Roles `metrics|owner`.

## 5. Operación y mantenimiento

```bash
memorium doctor --json                  # read-only: DB, migraciones, integridad, FTs, audit, backup, sync
memorium health --json                  # sonda persistente de ledger + backup reciente + sync
memorium repair                         # previsualiza reparaciones seguras (no escribe)
memorium repair --confirm               # reencola cola retry/failed y limpia chunks rejected; audita
memorium sync status --verify           # chunks/cola/conflictos/batches
memorium migrate batches                # batches de importación Engram
memorium embeddings status              # proveedor local opt-in (off por defecto)
```

- `repair` no borra observaciones/skills ni fusiona texto; conflictos abiertos se resuelven con `sync resolve` y batches con `migrate rollback`.
- `memorium doctor` y `/health` no simulan OK: si falla la persistencia, `healthy=false` y `/health` devuelve 503. `status=degraded` solo indica backup reciente ausente.
- **Logs:** `memorium serve` emite JSON por request (`method`, ruta sin query, `status`, `duration_ms`) y eventos de arranque; nunca tokens, cookies, cuerpos ni contenido. Redirige a `journald`/rotación local.

## 6. Salud y límites del servidor

- `/health` es público, cacheado (10 s) y sin sonda de escritura; `/api/v1/health` (autenticado) ejecuta la sonda persistente real.
- Rate limit por IP (ventana 60 s; `/health` exento por estar cacheado); CORS por allowlist; body limit 1 MiB; headers de seguridad y CSP estricta.
- Obsidian en servidor: `vault_path` debe estar dentro de `MEMORIUM_VAULT_ROOTS` (lista separada por `path.delimiter` o comas). Sin esa variable, export/index/writeback/status con ruta se rechazan (`403`).
- `sync/status?dir=` solo acepta directorios dentro de `MEMORIUM_DATA_DIR` o `MEMORIUM_SYNC_DIR`.
- Los `cwd` recibidos por REST/MCP en modo servidor se ignoran: el servidor nunca escanea rutas del cliente.

## 7. Aprobaciones y promoción de skills

- Observaciones/contextos/reglas compartidos en `draft` generan solicitud; `approval_decide` re-evalúa privacidad (secretos bloquean; PII requiere revisión `redacted|kept`) y scope.
- Skills: `skill_test` (estructura, concisión, frescura, trigger, privacidad), conflictos abiertos, evidencia para `team|global` (≥3 actores distintos, éxito bayesiano ≥0.70) y aprobador `owner|approver`.
- `memory_review`/`POST /api/v1/reviews` con `approve` exige `owner/approver` en servidor y respeta la revisión de PII (bloquea `privacy_blocked` si hay PII pendiente).
- `sync/conflicts/:id/resolve` con `take_remote` exige `owner/approver`; `keep_local`/`dismissed` puede hacerlo un `member`.

## 8. Tareas periódicas recomendadas

| Frecuencia | Tarea |
|---|---|
| Diaria/semanal | backup cifrado + copia fuera del host; revisar `health`/`doctor` |
| Semanal | revisar cola de aprobaciones, PII pendiente, conflictos de sync y temas débiles; revisar `memorium automation status` (últimas pasadas/decisiones) |
| Continua (opcional) | worker local `memorium automation run --loop --interval 60` o timer del servidor (`MEMORIUM_AUTOMATION_INTERVAL_SECONDS`); los agentes conectados pueden resolver la bandeja con `work_inbox`→`work_claim`→`work_resolve` |
| Mensual | drill de restore en un data-dir temporal; `audit --verify`; revisar tokens/memberships |
| Tras cambio de rol | reemitir tokens del actor afectado (los antiguos quedan inválidos por diseño) |
| Tras actualizar | `pnpm release:check`; backup; seguir [upgrade-rollback.md](upgrade-rollback.md) |
