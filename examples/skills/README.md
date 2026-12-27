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
