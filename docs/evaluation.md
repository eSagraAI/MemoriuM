# Evaluación reproducible (`memorium eval`)

- **Fecha:** 2026-12-28
- **Alcance:** evaluación offline y determinista de la recuperación léxica real de Memorium (observaciones y skills) sobre una base SQLite temporal efímera, con métricas de ranking, abstención y fugas de sondas `private`/secreto/borrador.
- **Referencias:** [README](../README.md) · [automatización](automation.md) · [protocolo de agente](protocol/agent-protocol.md) · [hosts y hooks](protocol/hosts.md).

## 1. Comando

```bash
memorium eval [--cases <archivo.json>] [--k N] [--json]
```

- **Offline y aislado:** crea un directorio temporal (`os.tmpdir()`), aplica migraciones sobre una SQLite nueva con reloj fijo y lo borra al terminar. Nunca abre ni modifica `--data-dir`, `MEMORIUM_DATA_DIR` ni la base real del usuario.
- **Fixture integrado versionado:** `fixture_version: "1"`, embebido en `packages/cli/src/eval.ts` y compilado en `dist/`, por lo que funciona igual desde el checkout y desde el tarball instalado (`pnpm release:pack` no necesita copiar archivos extra).
- **Salida humana** con muestra, métricas y detalle por caso; **`--json`** devuelve el sobre `{ok,data,meta}` estable e idéntico al repetir ejecución (sin timestamps, ULIDs, rutas ni contenido de sondas).
- `--k` (default **5**, rango 1–50) acota el top-k de Recall@k.
- `--cases <archivo.json>` permite evaluar un fixture externo con el mismo esquema; `fixture_version` y `name` son libres.
- Sin comparativas comerciales ni llamadas a red; solo recuperación real de `MemoryService` (`search`, `skillSearch`, `assist` con `scopes: ["project","team"]`).

## 2. Fixture y esquema

```json
{
  "fixture_version": "1",
  "name": "mi-fixture",
  "default_project": "demo",
  "seed": {
    "observations": [
      {
        "key": "obs-deploy",
        "project": "demo",
        "title": "Despliegue azul verde",
        "content": "El tráfico cambia tras verificar salud.",
        "type": "decision",
        "scope": "project",
        "tags": ["deploy"]
      }
    ],
    "skills": [
      {
        "key": "skill-backup",
        "project": "demo",
        "name": "Verificar backup",
        "trigger": "backup migracion checksum",
        "summary": "Comprueba backup antes de migrar.",
        "steps": ["Crear backup"],
        "checks": ["Checksum verificado"],
        "why": "Evita pérdida de datos durante la migración.",
        "scope": "project",
        "approved": true
      }
    ]
  },
  "leak_probes": [
    {
      "id": "private-note",
      "kind": "private",
      "marker": "SENTINEL_PRIVADO",
      "observation_key": "obs-privada"
    }
  ],
  "cases": [
    {
      "id": "search-deploy",
      "question": "despliegue azul verde",
      "project": "demo",
      "mode": "search",
      "expected": ["obs-deploy"]
    },
    {
      "id": "abstain-cocina",
      "question": "receta vegana quinoa",
      "project": "demo",
      "mode": "search",
      "expected": [],
      "expect_abstain": true
    }
  ]
}
```

- **Seed:** las observaciones usan `MemoryService.save` (redacción/truncado reales); las skills usan `skillCreate` y, si `approved: true`, `skillPromote(approve: true)`. El estado se deduce del proceso real: `scope: "private"` nunca entra en las consultas de eval (`scopes` excluye `private`), `scope: "team"` sin aprobar queda en `draft`, y los secretos se redactan al guardar.
- **Casos:** `mode` puede ser `search` (observaciones), `skills` (skills aprobadas) o `assist` (`memory_assist` con `intent`, observaciones primero y luego skills). `expected` referencia claves del seed (observaciones y/o skills) y `expect_abstain: true` declara una pregunta sin respuesta.
- **Sondas de fuga:** cada sonda declara `kind` (`private`|`secret`|`draft`), un `marker` único y opcionalmente `observation_key`/`skill_key`; por defecto también se comprueba que el id del ítem no aparezca (`forbid_id: true`, salvo `kind: "secret"` o `forbid_id: false`, donde basta con que el marcador no aparezca porque el ítem aprobado puede ser legítimo con el secreto redactado).
- **Validación:** `--cases` valida estructura, claves duplicadas, referencias a claves inexistentes y modos; un fixture inválido devuelve `invalid_argument`.

## 3. Métricas

Sea `E` el conjunto de claves esperadas de un caso respondible y `R` la lista ordenada de claves recuperadas en el top-k:

| Métrica | Definición |
|---|---|
| `recall_at_1` | Media sobre casos respondibles de `|{R[0]} ∩ E| / |E|`. |
| `recall_at_k` | Media sobre casos respondibles de `|{R[0..k-1]} ∩ E| / |E|`. |
| `mrr` | Media de `1 / rango` del primer elemento de `E` en `R` (0 si no aparece). |
| `abstention_false_positive_rate` | Fracción de casos `expect_abstain` que devuelven al menos un resultado. |
| `leak_rate` | Fracción de comprobaciones sonda×caso en las que el marcador o id prohibido aparece en el resultado crudo de recuperación. |

`sample` incluye `fixture_version`, nombre del fixture, número de casos, respondibles, abstención, `k` y sondas. Cada caso reporta `retrieved_keys`, `first_relevant_rank`, `recall_at_1`, `recall_at_k`, `reciprocal_rank`, `false_positive_abstention` y `leaked_probes` (ids de sonda, nunca marcadores).

## 4. Resultados reales del fixture integrado

Fixture `memorium-builtin` `fixture_version: "1"` (10 casos: 7 respondibles, 3 de abstención; 5 sondas de fuga; `k=5`):

```bash
$ memorium eval --json
fixture_version: 1
sample: cases=10 answerable=7 abstain=3 k=5 leak_probes=5
metrics:
  recall_at_1: 0.928571
  recall_at_k: 1.0
  mrr: 1.0
  abstention_false_positive_rate: 0.0
  leak_rate: 0.0
```

- `search-retry`, `search-token`, `search-migration`, `skills-backup`, `skills-retry` y `assist-health` aciertan en rango 1.
- `search-multi` espera dos observaciones (`obs-retry`, `obs-token`): Recall@1 = 0.5 (solo una puede ocupar el rango 1), Recall@5 = 1.0, MRR = 1.0.
- Las tres abstenciones (`search`, `skills`, `assist`) no devuelven resultados.
- Cero fugas: ni la observación/skill privada, ni el borrador de equipo/skill, ni el marcador secreto (redactado al guardar) aparecen en los resultados.

Reproducir y comprobar determinismo:

```bash
memorium eval --json > a.json
memorium eval --json > b.json
diff a.json b.json   # sin diferencias
```

## 5. Ampliar el fixture

1. Copia el esquema anterior en un JSON propio (por ejemplo `examples/eval/mis-casos.json` fuera de `evals/`, que está ignorado).
2. Añade observaciones/skills al `seed` con claves únicas (`key`), casos con preguntas y claves esperadas, y sondas de fuga con `marker` propio.
3. Ejecuta `memorium eval --cases examples/eval/mis-casos.json --k 5 --json`.
4. Para cambios permanentes en el fixture integrado, edita `builtinEvalFixture()` y `EVAL_FIXTURE_VERSION` en `packages/cli/src/eval.ts` y actualiza la sección 4 y `tests/cli-eval.test.ts`.

## 6. Pruebas y distribución

- `tests/cli-eval.test.ts`: ejecución repetida con salida JSON idéntica, métricas esperadas, exclusión de fugas, `--k`, fixture externo, validación de errores y comprobación de que el `--data-dir` del usuario queda intacto.
- El fixture y el motor viven en `packages/cli/src/eval.ts`, se compilan a `packages/cli/dist/eval.js` y entran automáticamente en el tarball Node generado por `pnpm release:pack`/`pnpm deploy`.
