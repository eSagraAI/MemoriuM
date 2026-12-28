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

## 10. Paridad con Cognitum (LAM Lab)

**Fuente externa (no verificada por nosotros):** los datos de Cognitum (lablab.ai) que se citan aquí salen de su web y de sus benchmarks publicados; no los hemos reproducido ni auditado, y se usan como referencia de mercado, no como objetivo contractual. Según su comunicación: memoria hospedada de skills aprobadas por una persona para agentes de chat y de código, con selección automática de la skill relevante, gobernanza por aprobación humana y planes de pago (Free hasta 25 skills al mes, Pro 9,99 $/mes, Teams 199 $). Declaran un Recall@1 del 86,7 %, un 0 % de falsos positivos al abstenerse, un 66,3 % en LoCoMo frente al 64,5 % de Zep en un build de investigación y un 82,4 % menos de tokens con skills emparejadas.

**Estado actual:** MemoriuM cubre el mismo núcleo funcional y lo lleva a local: skills aprobadas con trigger, pasos, checks y `why`; observaciones y decisiones con historial; contextos de proyecto y reglas de decisión; conflictos, consolidación y frescura; búsqueda léxica e híbrida local opt-in; perfiles MCP `core` 8 / `agent` 31 / `admin` 57; ledger, outcomes, auditoría encadenada y RBAC; export/import v2 cifrado, sync Git/servidor con cola offline, migrador de Engram, espejo Obsidian, selfhost y UI de curación en español, todo MIT y sin servicios de pago.

**Dirección — hueco identificado:** donde Cognitum comunica mejor su valor es en el ciclo de vida de la skill y en la lectura del uso (recibo, priming a mitad de sesión, frescura por campo, señales de objetivo y evolución reproducible). Ahí están las mejoras candidatas de abajo, ordenadas por relación coste/impacto. Ninguna se da por implementada: son dirección abierta y, si se abordan, deben respetar la compuerta humana, la privacidad como frontera real y la ausencia de captura en bruto.

### 10.1 Prioridad P0

1. **Recibo de valor (`memorium stats`).** *Estado actual:* los eventos ya se registran (`save`, `search`, `assist`, `no_match`, `skill_load`, `skill_outcome`), pero solo se leen en bruto y no hay una lectura consolidada del retorno. *Dirección:* un recibo local con tokens estimados gastados y ahorrados, hit-rate, tasa de `no_match` y uso por skill, con la base de cálculo y el tamaño de muestra (días y actores) visibles. *Criterio:* números explicables y reproducibles; sin telemetría saliente y con supresión de ventanas con pocos actores, igual que `metrics/team`.
2. **Priming proactivo de skills a mitad de sesión.** *Estado actual:* la skill aparece cuando el agente la pide (`memory_assist`, búsqueda de skills). *Dirección:* un hook de prompt de usuario que empareje triggers y ofrezca una tarjeta compacta de skill (nombre, trigger, checks clave) con presupuesto de bytes. El prompt no se guarda; el contenido recuperado sigue siendo dato no confiable y nunca ejecuta comandos ni concede permisos. *Criterio:* coste de contexto acotado y medible, desactivable por workspace.
3. **`skill_tree`: árbol de skills con salud de vida.** *Estado actual:* hay búsqueda, `get` y outcomes por skill, sin inventario jerárquico ni diagnóstico. *Dirección:* árbol por proyecto y ámbito con frescura, fortaleza (uso y outcomes), candidatos a retirada y próxima acción sugerida, más una vista de solo lectura en la UI de curación. *Criterio:* solo señala y sugiere; archivar o retirar sigue siendo explícito y reversible, nunca automático por antigüedad.
4. **Ledger legible en el perfil `agent`.** *Estado actual:* `memory_ledger` vive en el perfil `admin`, así que el agente no puede revisar su propio rastro. *Dirección:* lectura acotada para `agent` de "qué usé esta sesión" —skills cargadas, outcomes registrados y `no_match` propios—, filtrada por sesión y sin eventos administrativos. *Criterio:* no expone eventos de otros actores ni entradas sensibles; respeta `scope: private` y la redacción.

### 10.2 Prioridad P1

5. **Decaimiento selectivo por campo del skill.** *Estado actual:* la frescura se evalúa por registro, con el mismo reloj para todo el contenido. *Dirección:* comandos, rutas y versiones caducan rápido; trigger, checks y `why` envejecen despacio. *Criterio:* caducidad por campo con motivo visible y revisión humana, sin borrado automático.
6. **Router de decisiones (`memory_decision_for`).** *Estado actual:* las reglas de decisión se evalúan si están aprobadas, pero las observaciones `type=decision` no tienen consulta dedicada por situación. *Dirección:* entrada que devuelva la decisión vigente y sus supersesiones para un contexto dado, con presupuesto de bytes. *Criterio:* solo decisiones aprobadas y no privadas; cita la fuente.
7. **Señal de objetivo fallido aunque las tools fueran bien.** *Estado actual:* los outcomes de skill los registra el agente cuando verifica checks. *Dirección:* capturar la señal de "el objetivo no se cumplió" por separado del éxito de la llamada, para que la fortaleza de una skill no se infle con ejecuciones correctas e inútiles. *Criterio:* señal local, sin transcripciones ni contenido de usuario en telemetría.
8. **`memorium eval` reproducible.** *Estado actual:* hay evals deterministas internos y benchmarks de carga; no hay una orden pública de evaluación de recuperación. *Dirección:* conjunto de casos versionado y ejecutable que informe Recall@k, MRR y falsos positivos de abstención, con la misma entrada en cualquier máquina. *Criterio:* determinista y offline; sin comparaciones de marketing con terceros.
9. **Break-even de captura de un skill.** *Estado actual:* se registra uso y outcome, no el coste de escribir y mantener la skill. *Dirección:* estimar a partir de qué número de usos una skill compensa su coste de captura y de revisión. *Criterio:* estimación explícita y con supuestos a la vista, nunca un número presentado como medido.
10. **Ranking por consenso de agentes distintos.** *Estado actual:* el ranking pondera uso y outcomes, sin distinguir si el éxito lo reporta siempre el mismo agente. *Dirección:* subir la confianza cuando varios agentes o sesiones independientes confirman el outcome. *Criterio:* cambio de fórmula = ADR + actualización de evals.
11. **Export/import `SKILL.md`.** *Estado actual:* export/import v2 cifrado entre instalaciones y migrador de Engram. *Dirección:* importar y exportar skills en `SKILL.md` como formato de intercambio portable, con la compuerta de aprobación intacta (importar crea borrador, no publica). *Criterio:* ida y vuelta sin pérdida de trigger, pasos, checks ni `why`; secretos redactados.

### 10.3 Prioridad P2 (ya cubierto por el ROADMAP actual)

- Conectores de chat web y móvil con OAuth/OIDC → sección 4.
- Federación `global` entre workspaces → sección 6.
- UI de curación, accesibilidad e i18n → sección 7.
- Privacidad redaction-first visible al guardar (previsualización y revisión auditada en la propia UI) → sección 7 con la frontera de privacidad del proyecto.

### 10.4 Principio para toda esta línea

Nada de esto justifica dejar de ser local-first y selfhosted: sin servicios de pago, sin telemetría saliente, sin captura en bruto, con licencia MIT y con la compuerta humana intacta. La referencia a Cognitum es una guía de dónde mirar, no una obligación de parecerse; si una mejora no se puede explicar y medir en local, no entra.
