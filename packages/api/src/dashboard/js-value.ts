export const JS_VALUE = String.raw`
async function viewValue(route, seq) {
  const days = ['7', '30', '90'].indexOf(route.query.get('days')) !== -1 ? route.query.get('days') : '30';
  const data = await api('/api/v1/value-receipt' + buildQuery(scoped({ days: days })));
  if (!isCurrent(seq)) return;
  const own = data.own || {};
  const assist = own.assist || {};
  const search = own.search || {};
  const noMatch = own.no_match || {};
  const skills = (own.skills && own.skills.items) || [];
  const team = data.team;
  const suppression = data.suppression || {};
  const sample = data.sample || {};
  const basis = data.basis || {};
  const corpus = data.corpus || {};
  const breakEven = data.skill_break_even || {};
  const pct = function (value) { return value === null || value === undefined ? '—' : (Number(value) * 100).toFixed(1) + '%'; };
  const percent = function (value) { return value === null || value === undefined ? '—' : Number(value).toFixed(1) + '%'; };
  const teamSuppressed = !team || suppression.team_suppressed;
  const teamSample = teamSuppressed
    ? t('Suprimido')
    : t('{n} actores, {m} eventos', { n: fmtNumber(sample.team && sample.team.active_actors), m: fmtNumber(sample.team && sample.team.events) });

  const skillRows = skills.map(function (skill) {
    const be = skill.break_even;
    const breakEvenText = be && be.break_even_reuses !== null && be.break_even_reuses !== undefined
      ? tn(be.break_even_reuses, t('1 uso (est.)'), t('{n} usos (est.)', { n: fmtNumber(be.break_even_reuses) }))
      : '—';
    return [el('strong', { text: skill.name || skill.slug || skill.skill_id }), fmtNumber(skill.loads), fmtNumber(skill.outcomes), fmtNumber(skill.positive_outcomes), breakEvenText];
  });

  const noMatchReasons = (noMatch.by_reason || []).map(function (item) { return [item.reason, item.count]; });
  const actorRows = team && team.by_actor ? team.by_actor.slice(0, 10).map(function (actor) {
    return [mono(shortId(actor.actor_id)), fmtNumber(actor.events), fmtNumber(actor.assists), fmtNumber(actor.searches), fmtNumber(actor.no_matches), fmtNumber(actor.skill_outcomes)];
  }) : [];

  paint(seq, [
    pageHead([button(t('Actualizar datos'), reload, { icon: 'refresh' })]),
    el('div', { class: 'reading' },
      segmented(t('Periodo'), [['7', t('7 días')], ['30', t('30 días')], ['90', t('90 días')]], days, function (value) { setQuery({ days: value }); }),
      data.project && data.project.missing ? notice(t('No encuentro ese proyecto; no hay actividad que contar.'), 'warn') : null,
      el('p', { class: 'lead', text: assist.calls
        ? t('Con {calls} asistencias, volcar el corpus habría costado {baseline} tokens y se inyectaron {injected}: ahorro estimado del {percent}.', { calls: fmtNumber(assist.calls), baseline: fmtNumber(assist.baseline_dump_tokens), injected: fmtNumber(assist.injected_tokens), percent: percent(assist.saved_percent) })
        : t('Todavía no hay asistencias en esta ventana. El recibo mostrará el ahorro cuando un agente use memory_assist.') }),
      el('div', { class: 'thirds' },
        block(t('Tu uso'), facts([
          [t('Eventos'), fmtNumber(own.events)],
          [t('Asistencia'), fmtNumber(assist.calls)],
          [t('Tokens inyectados'), fmtNumber(assist.injected_tokens)],
          [t('Volcado de referencia'), fmtNumber(assist.baseline_dump_tokens)],
          [t('Ahorro estimado'), fmtNumber(assist.saved_tokens) + ' (' + percent(assist.saved_percent) + ')'],
          [t('Hit rate de asistencia'), pct(assist.hit_rate)],
          [t('No match en asistencia'), fmtNumber(assist.no_match_calls)],
          [t('Guardadas'), fmtNumber(own.saves)]
        ])),
        block(t('Búsquedas'), facts([
          [t('Aciertos de memoria'), fmtNumber(search.memory && search.memory.hits)],
          [t('Fallos de memoria'), fmtNumber(search.memory && search.memory.no_matches)],
          [t('Aciertos de skills'), fmtNumber(search.skill && search.skill.hits)],
          [t('Fallos de skills'), fmtNumber(search.skill && search.skill.no_matches)],
          [t('Hit rate combinado'), pct(search.combined && search.combined.hit_rate)],
          [t('Eventos no_match'), fmtNumber(noMatch.count)],
          [t('Tasa de no_match'), pct(noMatch.rate)]
        ])),
        block(t('Muestra y corpus'), facts([
          [t('Ventana'), t('{n} días', { n: fmtNumber(data.window && data.window.days) })],
          [t('Desde'), fmtDate(data.window && data.window.from)],
          [t('Hasta'), fmtDate(data.window && data.window.to)],
          [t('Eventos propios'), fmtNumber(sample.own && sample.own.events)],
          [t('Equipo'), teamSample],
          [t('Memorias aprobadas en el corpus'), fmtNumber(corpus.observations_approved)],
          [t('Tokens por volcado'), fmtNumber(corpus.baseline_dump_tokens_per_assist)]
        ]))
      ),
      block(t('Motivos de no_match'), noMatchReasons.length
        ? bars(noMatchReasons)
        : el('p', { class: 'quiet', text: t('Ninguna búsqueda se quedó sin resultado en esta ventana.') })),
      block(t('Skills y punto de equilibrio'), [
        skills.length
          ? table([t('Skill'), { num: t('Cargas') }, { num: t('Outcomes') }, { num: t('Positivos') }, t('Break-even')], skillRows)
          : el('p', { class: 'quiet', text: t('Todavía no hay uso de skills en esta ventana.') }),
        el('p', { class: 'quiet', text: t('El punto de equilibrio es una estimación explícita (tokens del contenido y supuestos de revisión frente a cargas observadas), no un coste medido del modelo.') }),
        fold(t('Supuestos del break-even'), el('pre', { class: 'code', text: pretty({ assumptions: breakEven.assumptions, note: breakEven.note }) }))
      ]),
      block(t('Equipo'), teamSuppressed
        ? el('p', { class: 'quiet', text: t('Hay menos de {n} actores activos en la ventana. Para no señalar a nadie, no se muestran cifras de equipo; tu rastro propio sigue visible.', { n: fmtNumber(suppression.min_active_actors) }) })
        : [
            facts([
              [t('Eventos'), fmtNumber(team.events)],
              [t('Actores activos'), fmtNumber(sample.team && sample.team.active_actors)],
              [t('Asistencia'), fmtNumber(team.assist && team.assist.calls)],
              [t('Ahorro estimado'), fmtNumber(team.assist && team.assist.saved_tokens) + ' (' + percent(team.assist && team.assist.saved_percent) + ')'],
              [t('Hit rate de asistencia'), pct(team.assist && team.assist.hit_rate)],
              [t('Tasa de no_match'), pct(team.no_match && team.no_match.rate)]
            ]),
            actorRows.length ? table([t('Actor'), { num: t('Eventos') }, { num: t('Asistencia') }, { num: t('Búsquedas') }, { num: t('Sin resultado') }, { num: t('Outcomes') }], actorRows) : null
          ]),
      fold(t('Base de cálculo y fórmulas'), el('div', null,
        el('p', { class: 'quiet', text: t('Las cifras de tokens son estimaciones; los recuentos se miden del ledger local. No incluye contenido de memorias ni prompts.') }),
        facts([
          [t('Recuentos'), basis.counts],
          [t('Tokens'), basis.tokens],
          [t('Baseline de volcado'), basis.baseline_dump],
          [t('Ahorro de asistencia'), basis.assist_savings],
          [t('Hit rate'), basis.search_hit_rate],
          [t('Tasa de no_match'), basis.no_match_rate],
          [t('Break-even'), basis.break_even]
        ])), true)
    )
  ]);
}
`;
