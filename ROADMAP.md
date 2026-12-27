# Roadmap de MemoriuM

- **Fecha:** 2026-12-27
- **Estado:** dirección abierta tras `v1.0.0`. Nada de esta lista está implementado salvo lo indicado como existente.
- **Principio:** añadir complejidad solo cuando una necesidad real o evidencia de uso lo justifique, manteniendo local-first, selfhosted y sin SaaS obligatorio.
- **Referencias:** [README](README.md) · [docs/selfhost.md](docs/selfhost.md) · [docs/administration.md](docs/administration.md).

## 1. Escalado del backend

**Estado actual:** SQLite (`node:sqlite`, WAL, FTS5) para un nodo, con replicación cliente-servidor y sync Git.

**Dirección:** evaluar un adaptador Postgres y multi-nodo activo-activo si el uso real de equipos lo demanda: adaptador sobre la interfaz de repositorio, migraciones SQL equivalentes, búsqueda full-text, cola de escritura, tests de paridad y guía de migración con rollback.

## 2. Distribución simplificada

**Estado actual:** Docker multi-arquitectura (`amd64`+`arm64`), `pnpm deploy` y tarballs locales reproducibles.

**Dirección:** binario único (Node SEA o Bun) por plataforma con smoke de `init/save/search/mcp/hook/setup`, tamaño y arranque razonables, checksums y firma documentada; sin romper Docker ni `pnpm deploy`.

## 3. SSO y acceso corporativo

**Estado actual:** tokens `mrm_...`, bootstrap de un solo uso y sesiones UI; sin OIDC/OAuth ni recuperación de contraseña.

**Dirección:** OIDC Authorization Code + PKCE con proveedor configurable por entorno, mapeo de grupos a roles, vinculación con actors/memberships existentes, auditoría de login/logout y convivencia con tokens/bootstrap. El proveedor debe ser opcional y desactivable.

## 4. Conectores de chat y clientes remotos

**Estado actual:** cualquier agente-CLI vía MCP stdio o Streamable HTTP.

**Dirección:** clientes MCP de chat web/móvil con OAuth/OIDC o tokens de solo lectura de scopes mínimos (`projects`, `tools`, `profile`), consentimiento, revocación y límites claros de privacidad del proveedor. La captura de prompts sigue siendo opt-in.

## 5. Búsqueda híbrida y reranking local

**Estado actual:** embeddings locales opt-in (`ollama`/`openai-compatible`), coseno en proceso, RRF y fallback léxico; sin `sqlite-vec` empaquetado ni rerankers.

**Dirección:** mejorar calidad y velocidad de recall con índice incremental y límites de tamaño; evaluar `sqlite-vec` cuando exista distribución multiplataforma fiable y reranker local opt-in con presupuesto de tiempo y fallback. Nunca enviar `private`, prompts ni secretos; sin servicios de pago.

## 6. Federación `global` y multi-nodo

**Estado actual:** `scope=global` se aprueba dentro del workspace; sin federación entre workspaces; replicación de servidor de un nodo.

**Dirección:** catálogo global con referencias por workspace, aprobación del workspace receptor, auditoría de origen, exclusión de `private`/prompts y tests negativos de aislamiento. Multi-nodo ligado al escalado del backend y a la resolución de conflictos existente.

## 7. UI de curación y accesibilidad

**Estado actual:** UI estática completa sin frameworks ni recursos remotos, CSP estricta, en español.

**Dirección:** si el uso lo pide, filtros y paginación más ricos en búsqueda/ledger, exportación de vistas, atajos, modo oscuro e i18n de la UI manteniendo CSP estricta y pruebas de accesibilidad/XSS.

## 8. Observabilidad y operación

**Estado actual:** `/health` real, `metrics/team` con supresión de días con pocos actores, audit encadenado, backups cifrados locales.

**Dirección:** exportador Prometheus opcional sin contenido, retención configurable de ledger/audit con purga explícita auditada, backups incrementales o verificación remota opcional. Nunca borrar memorias automáticamente por frescura.

## 9. Calidad y compatibilidad

- Validación de hosts reales (Claude Code, Codex, OpenCode, Cursor, Gemini CLI, Windsurf) en Linux y macOS además de Windows.
- Cobertura de pruebas de integración en los tres sistemas operativos.
- Evaluaciones cualitativas de recuperación y coste de tokens con hosts reales, como práctica manual y no como puerta automática.
- Publicación de imagen multi-arquitectura en registro y release de GitHub cuando el proyecto lo decida; los scripts locales ya generan artefactos y checksums sin publicar.
