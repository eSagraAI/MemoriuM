# Recibo de valor y punto de equilibrio de skills

El recibo de valor es una lectura local y determinista del retorno de MemoriuM construida con los eventos que ya guarda el ledger (`save`, `update`, `search`, `assist`, `context`, `no_match`, `skill_load`, `skill_outcome`, `skill_candidate`, `decision_evaluate`, …). No envía telemetría, no llama a servicios externos y **nunca** devuelve contenido de memorias, prompts ni evidencias: solo contadores, IDs, importes estimados y fórmulas.

Superficies:

- **CLI:** `memorium stats [--days N] [--project <nombre>] [--json]` (salida humana en inglés/español y envelope JSON estable).
- **MCP:** `memory_stats` acepta `{days?, project?, all_projects?}` y devuelve la estadística operativa habitual más `value_receipt`; no rompe la llamada sin argumentos.
- **API:** `GET /api/v1/value-receipt?days=30&project=<nombre>&all_projects=true`.
- **Dashboard:** sección **Sistema → Valor** (visible con permiso de lectura de memoria), con la muestra, el ahorro estimado y las fórmulas siempre a la vista.

## Ventana y muestra

- La ventana se mide en días UTC completos: fin del día actual UTC menos `days` días (por defecto 30, máximo 365).
- La muestra siempre declara `window_days`, eventos propios (`sample.own.events`) y, si el equipo no está suprimido, actores activos y eventos de equipo. `sample.own.active_actors` es 1 si hay actividad propia en la ventana y 0 si no.
- Los eventos se filtran por proyecto (`--project`) o allowlist de proyectos del token. En lectura sin proyecto se incluyen todos los proyectos visibles.
- Los eventos asociados a entidades `private` se excluyen del agregado de equipo. En el rastro propio solo aparece una entidad `private` propia y únicamente si los scopes efectivos permiten `private` (en transporte compartido la política sigue bloqueando/ocultando `private`).
- Los eventos administrativos y de seguridad (`approval`, `privacy_*`, `token_*`, `workspace_*`, `export`, `import`, `sync`, `audit`…) no forman parte del recibo de un actor; el perfil `agent` los excluye además del ledger legible.

## Fórmulas

Todas las cifras de tokens son **estimaciones** con la misma base que el resto de MemoriuM:

```
tokens(texto) = ceil(utf8_bytes(texto) / 4)
```

### Asistencia (`memory_assist`) y ahorro estimado

```
injected_tokens = Σ tokens_estimate de eventos assist de la ventana
baseline_dump_tokens_per_assist = ceil(Σ utf8_bytes(title + "\n" + content)
    de observaciones aprobadas y no borradas visibles para el actor/scope/proyecto) / 4)
baseline_dump_tokens = baseline_dump_tokens_per_assist × assist.calls
saved_tokens = max(0, baseline_dump_tokens − injected_tokens)
saved_percent = saved_tokens / baseline_dump_tokens × 100   (0 si baseline_dump_tokens = 0)
assist.hit_rate = (assist.calls − assist.no_match_calls) / assist.calls
```

El baseline de volcado es una referencia explícita: lo que habría costado volcar el corpus aprobado entero en cada asistencia atendida. Es una estimación de comparación, no una medición de un modelo real.

### Búsquedas, asistencia y `no_match`

```
memory.hits / memory.no_matches     eventos search / no_match con trigger ≠ skill_search
skill.hits / skill.no_matches       eventos search / no_match con trigger = skill_search
combined.attempts = hits + no_matches
combined.hit_rate = combined.hits / combined.attempts
no_match.rate = no_match events / combined.attempts
```

`assist.no_match_calls` cuenta eventos `assist` cuyo metadata `no_match` es `true`; `no_match.by_reason` agrupa los eventos `no_match` por `metadata.reason`.

### Uso y outcomes por skill y por actor

- `skill_load` suma cargas por `entity_id`; `skill_outcome` cuenta outcomes (`helped|not_helped|stale|passed|failed`) y positivos (`helped` + `passed`). Las skills `private` ajenas nunca entran en el agregado de equipo; las borradas o fuera de scope/proyecto se omiten.
- `by_actor` agrupa eventos, asistencias, tokens inyectados, búsquedas, `no_match`, cargas de skills, outcomes y guardados por `actor_id`.

## Supresión de equipo

Igual que `metrics/team`, los agregados de equipo usan `metrics_min_active_actors` (por defecto 3):

- Si en la ventana hay menos actores activos distintos que el mínimo, `team` es `null`, `suppression.team_suppressed` es `true`, `suppression.reason` es `insufficient_active_actors` y `sample.team` devuelve `{suppressed: true, events: null, active_actors: null}`.
- `own` y `sample.own` siguen siempre visibles: la supresión protege a terceros, no oculta el propio rastro.
- Con actores suficientes, `team` incluye los agregados y el desglose `by_actor`, siempre sin contenido.

## Punto de equilibrio de captura de un skill (estimación)

El coste de captura/revisión de un skill se estima con el tamaño de su texto canónico (resumen, trigger, pasos, checks, why, anti-patrones y referencias):

```
content_tokens = ceil(utf8_bytes(texto_canónico) / bytes_per_token)
capture_cost_tokens = content_tokens
review_cost_tokens = ceil(content_tokens × review_passes) + review_overhead_tokens
total_cost_tokens = capture_cost_tokens + review_cost_tokens
saving_per_reuse_tokens = max(0, baseline_without_skill_tokens − content_tokens)
break_even_reuses = saving_per_reuse_tokens > 0
    ? ceil(total_cost_tokens / saving_per_reuse_tokens)
    : null
recovered_estimate_tokens = saving_per_reuse_tokens × observed.loads
recovered_estimate_percent = recovered_estimate_tokens / total_cost_tokens × 100
```

Supuestos explícitos por defecto (visibles en `skill_break_even.assumptions` y en cada respuesta):

```json
{
  "bytes_per_token": 4,
  "review_passes": 1,
  "review_overhead_tokens": 200,
  "baseline_without_skill_tokens": 1200
}
```

- `content_tokens` es la aproximación de tokens inyectados al cargar la skill; `baseline_without_skill_tokens` es el coste estimado de redescubrir el procedimiento sin ella.
- Cada skill del recibo incluye `measured: false`, `estimated: true`, `basis: "estimate"`, la fórmula y sus supuestos. **Nunca** se presenta como coste medido del modelo.
- `break_even_positive_outcomes` usa la misma fórmula que `break_even_reuses`: cada outcome positivo es un reuso que compensa coste.

## Base de cálculo en la respuesta

El resultado incluye siempre `basis` con las cadenas de fórmula anteriores, `corpus` (`observations_approved`, `text_bytes`, `baseline_dump_tokens_per_assist`), `suppression` y `never_content: true`. En CLI y dashboard las fórmulas se muestran en un bloque desplegable o al pie, junto al tamaño de muestra.
