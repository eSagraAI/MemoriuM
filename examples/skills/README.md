# Paquete inicial de skills de ejemplo

`pack.json` contiene **8 skills curadas** (`memorium.skills.pack` v1) pensadas para un equipo que usa MemoriuM con agentes de código. No es un volcado de wiki: cada skill tiene un trigger reconocible, pasos concretos, checks verificables, un principio durable (`why`), anti-patrones y referencias internas.

## Importar

```bash
memorium init
memorium skill import examples/skills/pack.json --project demo
memorium skill test <skl_id>
memorium skill promote <skl_id> --approve
```

- La importación es **idempotente por slug**: repetirla devuelve los mismos borradores sin duplicar.
- Todas las skills nacen en **borrador** y quedan pendientes de aprobación; no aparecen en `memory_assist` ni `skill_search` para otros agentes hasta `skill_promote --approve`.
- Antes de promover a `team`/`global` ejecuta `skill test` y revisa privacidad, conflictos y evidencia (gates de `skill_promote`).
- El paquete se valida con el esquema Zod `SkillPackSchema` y está cubierto por la suite de tests (`tests/skills-pack.test.ts`).

## Contenido

| Slug | Cuándo dispara |
|---|---|
| `reproduce-bug-before-fix` | Fallo reportado o test que falla |
| `triage-failing-test` | Test que falla en local |
| `verify-local-before-merge` | Cambio listo para commit |
| `mcp-contract-compatibility` | Cambio de tools/perfiles MCP |
| `sqlite-upward-migration` | Nueva migración de esquema |
| `redact-before-persist` | Guardar contenido potencialmente sensible |
| `structured-session-handoff` | Cierre o compactación de sesión |
| `document-technical-decision` | Decisión técnica durable |

Para crear tu propio paquete, copia la estructura y ejecuta `memorium skill import <archivo.json> --project <proyecto>`.

## Intercambio portable (`SKILL.md`)

`SKILL.md` es el formato portable compatible con Agent Skills / Claude Code: frontmatter YAML (`name` y `description`; extensiones Memorium `slug`, `tags`, `language`) y secciones Markdown legibles (`When to fire`, `Steps`, `Checks`, `Why it works`, `Anti-patterns`, `References`). El ejemplo corresponde a la skill `reproduce-bug-before-fix`.

```bash
memorium skill import-md examples/skills/SKILL.md --project demo
memorium skill export-md <skl_id|slug> --out SKILL.md
```

- `import-md` valida el archivo, redacta secretos y `<private>` y **siempre crea un borrador** pendiente de aprobación; nunca publica ni aprueba. Mismo contenido repetido es idempotente; otro contenido con el mismo slug devuelve `revision_conflict` (o se omite con `--on-conflict skip`).
- `export-md` redacta antes de escribir y excluye `private` salvo `--include-private` explícito y autorizado (autor o aprobador).
- El mapeo y la compatibilidad se documentan en [docs/skills.md](../../docs/skills.md).
