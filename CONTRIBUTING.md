# Contribuir a MemoriuM

Gracias por querer mejorar MemoriuM. Esta guía resume el flujo de contribución y las reglas que mantienen el proyecto local-first, seguro y compatible.

## Cómo proponer cambios

1. Abre un issue describiendo el problema observable, no solo la solución.
2. Mantén los cambios pequeños y enfocados; un PR no mezcla refactor, feature y rediseño.
3. Si cambias arquitectura, modelo de datos, seguridad o contratos públicos, documenta la decisión en el CHANGELOG y en la documentación de producto afectada.
4. Actualiza la documentación afectada ([READMEs](README.md), [docs/](docs/quickstart.md), [CHANGELOG.md](CHANGELOG.md)) cuando el comportamiento sea visible.

## Criterios para PRs

- TypeScript estricto, formato y lint sin errores; tests del área tocada en verde.
- Pruebas nuevas para comportamiento visible o bordes reales del cambio; evita tests tautológicos.
- Cambios de esquema SQLite con migración ascendente probada y compatibilidad de export/import.
- Cambios de tools MCP actualizan el snapshot de contrato (`pnpm contract:print` / `pnpm contract:print:v1`) y la documentación de perfiles.
- Cambios en fórmulas o umbrales de ranking, frescura, no-match o promoción actualizan los tests que congelan esos valores y la documentación de producto correspondiente.
- Skills: `skill_create` nace siempre `draft`; borradores solo visibles a su autor; editar una aprobada crea versión nueva y vuelve a borrador; nunca borrado automático por frescura; secretos/`<private>` se redactan en skills, outcomes y candidates.
- Contratos: `pnpm contract:print`, `pnpm contract:print:v1` y `pnpm contract:openapi:print` tras cambios intencionados; los tests de compatibilidad fallan si divergen.

## Áreas sensibles y reglas

- **Seguridad:** sin secretos en código/docs/fixtures/logs; entradas validadas con Zod en cada frontera; pruebas de aislamiento entre workspaces (búsqueda, assist, ledger, métricas, export/sync, MCP); sesiones MCP ligadas a identidad; headers, CORS allowlist, body limit, rate limit y logs JSON sin contenido. Cualquier hallazgo crítico/alto debe corregirse con test de regresión.
- **Privacidad:** `<private>` y secretos de alta confianza bloquean duro en servidor con previsualización siempre redactada; PII flags suaves con revisión auditada (`redact|keep|suppress`; `keep` prohibido con secretos); `private`/prompts/`global` rechazados por defecto en transporte compartido; `forget_subject` purga y audit solo guarda hash; nunca ampliar datos exportados por defecto.
- **Gobernanza:** contextos/reglas compartidos nacen borrador y pasan por `approval_decide`; reglas solo evalúan aprobadas (empate → `ask`, `refresh` obliga a revisar); `decision_journal`/ledger sin texto sensible; `not_conflict` suprime candidatos; consolidación exige argumentos repetidos + `fingerprint` y escribe atómicamente; embeddings desactivados por defecto, locales, redactados y fallback léxico; Obsidian nunca escribe fuera de `{vault}/memorium/` ni `.obsidian/`, preserva ediciones humanas y el writeback encola revisión.
- **Autorización:** siempre en el servicio desde token/sesión (ignorar `workspace_id` del payload); tokens `scrypt`+sal, expiración/revocación/scopes; decisiones de aprobación/privacidad/tokens en `audit_log`; gates de promoción re-evaluados al aprobar; `core` ≤ 8 tools sin regresión; cambiar rol/membership invalida tokens antiguos.
- **Sync:** Git y servidor comparten `applySyncMutation` (no dupliques semántica de tombstones/conflictos); `private`/prompts/borradores nunca cruzan transporte por defecto; `node_id` persistente; chunks inmutables con hash/límite gzip; `server_seq` monótono e idempotencia por id de mutación; hard delete terminal; conflicto de skill aprobada crea revisión humana sin sustituir la aprobada; migrador Engram solo JSON oficial (nunca SQLite interno), sombra por defecto, `--apply --confirm`, rollback por batch y origen intacto.
- **Backup/restore:** snapshot consistente con WAL + AES-256-GCM/scrypt + manifest/checksum; passphrase solo env/fichero/stdin, nunca argv; restore con servicio parado y validación de integridad/esquema; `health` no devuelve OK si falla la persistencia (sonda de ledger real).

## Validación local

Ejecuta las comprobaciones desde la raíz del repositorio:

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm lint
pnpm typecheck
pnpm test                 # build + Vitest: unit, integración MCP, e2e CLI
pnpm check:links          # enlaces relativos en docs
pnpm audit:deps           # inventario + pnpm audit (con red)
pnpm release:check        # lint, typecheck, test, enlaces y auditoría de dependencias
docker compose -f deploy/docker-compose.yml config   # si cambia el despliegue
```

Contratos: `pnpm contract:print`, `pnpm contract:print:v1` y `pnpm contract:openapi:print` tras cambios intencionados. `pnpm release:pack` genera artefactos locales (tarballs, notas, `SHA256SUMS` y manifest) en `release-out/`, que está ignorado; no publiques ni etiquetes artefactos como parte de un PR. No versiones artefactos, tags, releases, registros ni claves.

## Ramas, commits y revisión

- Trabaja en una rama de feature o fix a partir de la rama estable y envía un PR.
- Commits con Conventional Commits en inglés (`docs: ...`, `feat: ...`, `fix: ...`, `test: ...`, `chore: ...`); cuerpo opcional en español.
- No hagas force-push sobre ramas compartidas ni publiques releases o cambios de visibilidad sin coordinación con los responsables del proyecto.
- La revisión de PR se apoya en la suite local y en la documentación actualizada; adjunta los comandos ejecutados y sus resultados.

## Idioma

Documentación y UI en español; código, identificadores, APIs y mensajes de error estructurados en inglés. Las fuentes externas se citan con URL y fecha de acceso.

## Licencia

Al contribuir aceptas que tu aportación se publique bajo la licencia MIT del repositorio ([LICENSE](LICENSE)).
