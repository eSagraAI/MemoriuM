export const JS_VIEWS_CURATION = `
// ── Review queue ───────────────────────────────────────────────────────────
async function viewReview(route, seq) {
  const data = await api('/api/v1/reviews' + buildQuery(scopeParams({ limit: 100 })));
  if (!isCurrent(seq)) return;
  const due = data.due || [];
  const drafts = data.drafts || [];
  async function act(action, id, label) {
    if (!canWrite()) { showToast(t('Permisos insuficientes para esta acción.'), 'warn'); return; }
    const ok = await confirmDialog({ title: label, message: t('¿Aplicar la acción') + ' "' + t(label) + '" ' + t('a esta observación?'), confirmLabel: label, danger: action === 'archive' });
    if (!ok) return;
    try {
      await api('/api/v1/reviews', { method: 'POST', body: { action: action, id: id } });
      showToast(t('Revisión aplicada') + ' · ' + t(label), 'ok');
      renderRoute();
    } catch (err) { showErrorToast(err); }
  }
  function reviewRow(obs, kind) {
    const actions = [];
    if (kind === 'due' && canWrite()) actions.push(button(t('Confirmar'), function () { act('confirm', obs.id, 'Confirmar'); }, { small: true, kind: 'primary' }));
    if (kind === 'draft' && canApprove()) actions.push(button(t('Aprobar'), function () { act('approve', obs.id, 'Aprobar'); }, { small: true, kind: 'primary' }));
    if (canWrite()) actions.push(button(t('Archivar'), function () { act('archive', obs.id, 'Archivar'); }, { small: true }));
    const row = obsRow(obs, {});
    row.querySelector('.list-actions').append.apply(row.querySelector('.list-actions'), actions);
    return row;
  }
  const content = [
    pageHead({
      eyebrow: t('Curación'), title: 'Revisión',
      lede: t('Observaciones aprobadas con revisión vencida y borradores pendientes. La frescura nunca borra automáticamente: archivar es reversible y explícito.'),
      actions: [button(t('Actualizar'), function () { renderRoute(); })]
    }),
    !canWrite() ? noticeBox(t('Tu rol es de solo lectura: puedes consultar la cola, pero no confirmar, aprobar ni archivar.'), 'info') : null,
    el('div', { class: 'grid grid-kpi' },
      kpiCard({ label: 'Revisión vencida', value: fmtNumber(data.counts ? data.counts.due : due.length), icon: '✓', tone: due.length ? 'warn' : '' }),
      kpiCard({ label: 'Borradores', value: fmtNumber(data.counts ? data.counts.drafts : drafts.length), icon: '✎', tone: drafts.length ? 'info' : '' })
    ),
    card({ title: t('Por revisar'), sub: fmtNumber(due.length) + ' ' + t('observaciones aprobadas con review_after vencido'), body: due.length ? el('div', null, due.map(function (obs) { return reviewRow(obs, 'due'); })) : emptyState('✓', 'Nada vencido', t('No hay observaciones aprobadas pendientes de revisión.')) }),
    card({ title: t('Borradores'), sub: fmtNumber(drafts.length) + ' ' + t('borradores esperando aprobación'), body: drafts.length ? el('div', null, drafts.map(function (obs) { return reviewRow(obs, 'draft'); })) : emptyState('✎', 'Sin borradores', t('No hay borradores en la cola.')) })
  ];
  setView(seq, el('div', { class: 'stack' }, content));
}

// ── Skills ─────────────────────────────────────────────────────────────────
function skillCreateForm(prefill) {
  const p = prefill || {};
  const nameInput = input({ type: 'text', value: p.name || '', placeholder: t('Nombre de la skill') });
  const slugInput = input({ type: 'text', value: p.slug || '', placeholder: 'kebab-case', autocomplete: 'off' });
  const summaryInput = input({ type: 'text', value: p.summary || '', placeholder: t('Resumen breve') });
  const triggerInput = textarea({ rows: '3', placeholder: t('Cuándo debe activarse (trigger)') });
  const stepsInput = textarea({ rows: '5', placeholder: t('Un paso por línea') });
  const checksInput = textarea({ rows: '3', placeholder: t('Un check por línea') });
  const whyInput = textarea({ rows: '3', placeholder: t('Por qué funciona / evidencia') });
  const antiInput = textarea({ rows: '2', placeholder: t('Un anti-patrón por línea') });
  const refsInput = textarea({ rows: '2', placeholder: t('Una referencia por línea') });
  const tagsInput = input({ type: 'text', value: p.tags || '', placeholder: 'tag1, tag2' });
  const scopeSelect = selectBox(Object.keys(SCOPE_LABELS).map(function (k) { return { value: k, label: SCOPE_LABELS[k] }; }), p.scope || 'project', null);
  const projectField = projectInput(p.project || state.project || (state.projects[0] ? state.projects[0].name : 'general'));
  if (p.evidence) whyInput.value = p.evidence;
  openEditor({
    title: 'Nueva skill', submitLabel: 'Crear borrador',
    content: [el('div', { class: 'form-grid' },
      el('div', { class: 'span-all' }, field('Nombre', nameInput)),
      field('Slug', slugInput, t('Opcional; kebab-case')),
      field('Resumen', summaryInput),
      el('div', { class: 'span-all' }, field('Trigger', triggerInput)),
      el('div', { class: 'span-all' }, field('Pasos', stepsInput, t('Uno por línea'))),
      el('div', { class: 'span-all' }, field('Checks', checksInput, t('Uno por línea'))),
      el('div', { class: 'span-all' }, field('Por qué', whyInput)),
      field('Anti-patrones', antiInput, t('Uno por línea')),
      field('Referencias', refsInput, t('Una por línea')),
      field('Tags', tagsInput),
      field('Ámbito', scopeSelect),
      field('Proyecto', projectField)
    )],
    onSubmit: async function () {
      const body = {
        name: nameInput.value.trim(), trigger: triggerInput.value.trim(), why: whyInput.value.trim(),
        steps: splitLines(stepsInput.value), checks: splitLines(checksInput.value),
        tags: splitCsv(tagsInput.value), scope: scopeSelect.value,
        anti_patterns: splitLines(antiInput.value), references: splitLines(refsInput.value)
      };
      if (slugInput.value.trim()) body.slug = slugInput.value.trim();
      if (summaryInput.value.trim()) body.summary = summaryInput.value.trim();
      body.project = projectField.value.trim() || state.project || (state.projects[0] ? state.projects[0].name : 'general');
      const result = await api('/api/v1/skills', { method: 'POST', body: body });
      showToast(t('Skill creada') + ' · ' + result.skill.name, 'ok');
      navigate(skillHref(result.skill.id));
      return true;
    }
  });
}
async function viewSkills(route, seq) {
  const q = route.query.get('q') || '';
  const status = route.query.get('status') || '';
  const params = scopeParams({ query: q || undefined, statuses: status || undefined, include_drafts: 'true', limit: 50, mode: 'default' });
  const results = await Promise.all([
    api('/api/v1/skills' + buildQuery(params)),
    api('/api/v1/skills-candidates' + buildQuery(scopeParams({ limit: 50 })))
  ]);
  if (!isCurrent(seq)) return;
  const data = results[0];
  const candidatesData = results[1];
  const candidates = candidatesData.candidates || [];
  const skills = data.results || [];
  const apply = function (patch) {
    replaceHashQuery('skills', '', { q: patch.q !== undefined ? patch.q : q, status: patch.status !== undefined ? patch.status : status });
  };
  const searchInput = input({ type: 'search', value: q, placeholder: t('Buscar skills…'), 'data-search-focus': '1' });
  const searchForm = el('form', { class: 'toolbar', role: 'search', on: { submit: function (ev) { ev.preventDefault(); apply({ q: searchInput.value.trim() }); } } },
    searchInput, el('button', { type: 'submit', class: 'btn btn-primary' }, t('Buscar')),
    field('Estado', selectBox([{ value: '', label: 'Todos' }, { value: 'draft', label: 'Borrador' }, { value: 'approved', label: 'Aprobada' }, { value: 'deprecated', label: 'Deprecada' }, { value: 'archived', label: 'Archivada' }], status, function (v) { apply({ status: v }); }))
  );
  const actions = [];
  if (canWrite()) actions.push(button(t('Nueva skill'), function () { skillCreateForm(null); }, { kind: 'primary' }));
  const skillCards = skills.length === 0
    ? el('div', { class: 'stack' }, data.no_match ? noticeBox(t('Sin coincidencias') + ': ' + (data.reason || '—') + (data.suggested_queries && data.suggested_queries.length ? ' · ' + t('Sugerencias') + ': ' + data.suggested_queries.join(', ') : ''), 'warn') : null, emptyState('✦', 'Sin skills', canWrite() ? t('Crea una skill aprobada con evidencia o revisa los candidatos.') : t('No hay skills visibles.'), canWrite() ? button(t('Nueva skill'), function () { skillCreateForm(null); }, { kind: 'primary' }) : null))
    : el('div', { class: 'grid grid-2' }, skills.map(function (sk) {
        return el('article', { class: 'card stack' },
          el('div', { class: 'row-between' },
            el('div', { class: 'stack-sm' },
              el('div', { class: 'row' }, el('a', { class: 'list-title', href: skillHref(sk.id), text: sk.name }), badge(statusLabel(sk.status), statusTone(sk.status))),
              el('div', { class: 'list-meta' }, el('span', { class: 'mono tiny', text: sk.slug + ' · v' + sk.version }), el('span', { text: sk.project || t('Workspace') }), badge(scopeLabel(sk.scope), sk.scope === 'private' ? 'terra' : 'muted'))
            ),
            el('div', { class: 'list-actions' }, sk.needs_refresh ? badge(t('Por refrescar'), 'warn') : badge(t('Fresca'), 'ok'), copyIdButton(sk.id))
          ),
          sk.summary ? el('p', { class: 'snippet', text: sk.summary }) : el('p', { class: 'snippet', text: sk.trigger }),
          el('div', { class: 'row-between' },
            el('div', { class: 'row' }, badge(t('Fuerza') + ': ' + Number(sk.strength || 0).toFixed(2), 'accent'), sk.freshness && sk.freshness.state ? badge('freshness: ' + sk.freshness.state, sk.freshness.state === 'fresh' ? 'ok' : 'warn') : null, sk.outcome_summary ? badge(t('Resultados') + ': ' + (sk.outcome_summary.outcome_count || 0), 'info') : null),
            el('div', { class: 'chips' }, (sk.tags || []).slice(0, 5).map(function (tag) { return badge(tag, 'muted'); }))
          )
        );
      }));
  const candidateCard = card({
    title: t('Candidatos sugeridos'),
    sub: fmtNumber(candidates.length) + ' ' + t('candidatos') + ' · ' + t('triage humano obligatorio'),
    body: candidates.length === 0 ? emptyState('◇', 'Sin candidatos') : el('div', { class: 'list' }, candidates.map(function (cand) {
      const row = el('div', { class: 'list-item' },
        el('div', { class: 'list-main' },
          el('div', { class: 'row' }, el('span', { class: 'list-title', text: cand.dedupe_key }), statusBadge(cand.status), cand.project ? badge(cand.project, 'info') : null),
          el('div', { class: 'list-meta' }, el('span', { text: t('Ofrecido') + ': ' + fmtDate(cand.offered_at) }), cand.decided_at ? el('span', { text: t('Decidido') + ': ' + fmtDate(cand.decided_at) }) : null),
          jsonDetails('Evidencia', cand.evidence)
        )
      );
      if (canWrite() && cand.status === 'offered') {
        const decision = function (value, label) {
          return button(label, async function () {
            try {
              await api('/api/v1/skills-candidates', { method: 'POST', body: { dedupe_key: cand.dedupe_key, decision: value, ...(cand.project ? { project: cand.project } : {}) } });
              showToast(t('Candidato actualizado') + ' · ' + t(label), 'ok'); renderRoute();
            } catch (err) { showErrorToast(err); }
          }, { small: true });
        };
        row.querySelector('.list-main').appendChild(el('div', { class: 'row' },
          decision('dismissed', 'Descartar'),
          button(t('Crear skill'), function () {
            skillCreateForm({ name: cand.dedupe_key, summary: '', project: cand.project, evidence: typeof cand.evidence === 'string' ? cand.evidence : pretty(cand.evidence) });
          }, { small: true, kind: 'primary' })
        ));
      }
      return row;
    }))
  });
  setView(seq, el('div', { class: 'stack' },
    pageHead({ eyebrow: t('Curación'), title: 'Skills', lede: t('Procedimientos aprobados con trigger, pasos, checks y why. La aprobación exige compuertas de test, privacidad, conflictos y evidencia.'), actions: actions }),
    el('div', { class: 'card card-tight stack' }, searchForm, data.no_match && skills.length === 0 ? null : el('div', { class: 'small muted', text: t('Modo') + ': ' + (data.mode || 'default') + ' · ' + fmtNumber(skills.length) + ' ' + t('resultados') })),
    skillCards,
    candidateCard
  ));
}
async function viewSkillDetail(route, seq) {
  const id = route.id;
  const data = await api('/api/v1/skills/' + encodeURIComponent(id) + '?history=true');
  if (!isCurrent(seq)) return;
  const sk = data.skill;
  const outcomes = data.outcomes || [];
  const history = data.history;
  const actions = [link(t('Volver'), '#/skills', { kind: 'ghost' }), copyIdButton(sk.id), button(t('Actualizar'), function () { renderRoute(); })];
  if (canWrite()) {
    actions.push(button(t('Editar'), function () {
      const nameInput = input({ type: 'text', value: sk.name });
      const summaryInput = input({ type: 'text', value: sk.summary || '' });
      const triggerInput = textarea({ rows: '3' }); triggerInput.value = sk.trigger || '';
      const stepsInput = textarea({ rows: '6' }); stepsInput.value = (sk.steps || []).join(NL);
      const checksInput = textarea({ rows: '4' }); checksInput.value = (sk.checks || []).join(NL);
      const whyInput = textarea({ rows: '4' }); whyInput.value = sk.why || '';
      const antiInput = textarea({ rows: '3' }); antiInput.value = (sk.anti_patterns || []).join(NL);
      const refsInput = textarea({ rows: '3' }); refsInput.value = (sk.references || []).join(NL);
      const tagsInput = input({ type: 'text', value: (sk.tags || []).join(', ') });
      const reasonInput = input({ type: 'text', placeholder: t('Motivo del cambio'), autocomplete: 'off' });
      openEditor({
        title: 'Editar skill', submitLabel: 'Guardar cambios',
        content: [sk.status === 'approved' ? noticeBox(t('Editar una skill aprobada crea una nueva versión y la devuelve a borrador hasta nueva aprobación.'), 'warn') : null,
          el('div', { class: 'form-grid' },
            el('div', { class: 'span-all' }, field('Nombre', nameInput)),
            el('div', { class: 'span-all' }, field('Resumen', summaryInput)),
            el('div', { class: 'span-all' }, field('Trigger', triggerInput)),
            el('div', { class: 'span-all' }, field('Pasos', stepsInput)),
            el('div', { class: 'span-all' }, field('Checks', checksInput)),
            el('div', { class: 'span-all' }, field('Por qué', whyInput)),
            field('Anti-patrones', antiInput), field('Referencias', refsInput),
            field('Tags', tagsInput), field('Motivo', reasonInput)
          )],
        onSubmit: async function () {
          const body = {
            name: nameInput.value.trim(), summary: summaryInput.value.trim(), trigger: triggerInput.value.trim(),
            steps: splitLines(stepsInput.value), checks: splitLines(checksInput.value), why: whyInput.value.trim(),
            anti_patterns: splitLines(antiInput.value), references: splitLines(refsInput.value), tags: splitCsv(tagsInput.value),
            expected_version: sk.version
          };
          if (reasonInput.value.trim()) body.reason = reasonInput.value.trim();
          await api('/api/v1/skills/' + encodeURIComponent(sk.id), { method: 'PATCH', body: body });
          showToast(t('Skill actualizada'), 'ok'); renderRoute(); return true;
        }
      });
    }, { kind: 'primary' }));
    actions.push(button(t('Probar'), async function () {
      try {
        const result = await api('/api/v1/skills/' + encodeURIComponent(sk.id) + '/test', { method: 'POST', body: {} });
        const body = el('div', { class: 'stack' },
          el('div', { class: 'row' }, badge(result.passed ? t('Aprobado') : t('Fallido'), result.passed ? 'ok' : 'bad'), badge(t('Determinista'), 'muted'), el('span', { class: 'small muted', text: fmtBytes(result.bytes) + ' / ' + fmtBytes(result.max_bytes) })),
          el('ul', { class: 'checklist' }, result.checks.map(function (check) {
            return el('li', null, el('span', { class: 'check-icon ' + (check.ok ? 'ok' : 'bad'), text: check.ok ? '✓' : '✕' }), el('div', null, el('strong', { text: check.id }), el('div', { class: 'small muted', text: check.detail })));
          })),
          result.privacy ? jsonDetails('Privacidad', result.privacy) : null
        );
        openEditor({ title: 'Resultado del test', content: [body], submitLabel: 'Cerrar', cancelLabel: null, onSubmit: function () { return true; } });
      } catch (err) { showErrorToast(err); }
    }));
    actions.push(button(t('Reportar resultado'), function () {
      const outcomeSelect = selectBox([{ value: 'helped', label: 'helped (ayudó)' }, { value: 'not_helped', label: 'not_helped (no ayudó)' }, { value: 'stale', label: 'stale (obsoleta)' }, { value: 'passed', label: 'passed (check superado)' }, { value: 'failed', label: 'failed (check fallido)' }], 'helped', null);
      const sourceSelect = selectBox([{ value: 'user_confirmed', label: 'user_confirmed' }, { value: 'agent_reported', label: 'agent_reported' }, { value: 'inferred', label: 'inferred' }, { value: 'ci', label: 'ci' }], 'agent_reported', null);
      const evidenceInput = textarea({ rows: '3', placeholder: t('Evidencia (opcional, se redacta)') });
      const sessionInput = input({ type: 'text', placeholder: 'ses_…', autocomplete: 'off' });
      openEditor({
        title: 'Reportar resultado', submitLabel: 'Reportar',
        content: [el('div', { class: 'form-grid' }, field('Resultado', outcomeSelect), field('Fuente', sourceSelect), el('div', { class: 'span-all' }, field('Evidencia', evidenceInput)), field('Sesión', sessionInput))],
        onSubmit: async function () {
          const body = { outcome: outcomeSelect.value, source: sourceSelect.value };
          if (evidenceInput.value.trim()) body.evidence = evidenceInput.value.trim();
          if (sessionInput.value.trim()) body.session_id = sessionInput.value.trim();
          const result = await api('/api/v1/skills/' + encodeURIComponent(sk.id) + '/outcomes', { method: 'POST', body: body });
          showToast(t('Resultado registrado') + ' · ' + result.outcome.outcome, 'ok'); renderRoute(); return true;
        }
      });
    }));
  }
  if (canApprove()) {
    actions.push(button(t('Promover'), function () {
      const scopeSelect = selectBox([{ value: '', label: t('Mantener ámbito') }, { value: 'project', label: 'project' }, { value: 'team', label: 'team' }, { value: 'global', label: 'global' }], '', null);
      const reasonInput = input({ type: 'text', placeholder: t('Motivo'), autocomplete: 'off' });
      openEditor({
        title: 'Promover skill', submitLabel: 'Promover a aprobada',
        content: [noticeBox(t('La promoción evalúa test, privacidad, conflictos abiertos, evidencia de resultados y aprobación humana.'), 'info'),
          el('div', { class: 'form-grid' }, field('Ámbito destino', scopeSelect), field('Motivo', reasonInput))],
        onSubmit: async function () {
          const body = { approve: true };
          if (scopeSelect.value) body.target_scope = scopeSelect.value;
          if (reasonInput.value.trim()) body.reason = reasonInput.value.trim();
          const result = await api('/api/v1/skills/' + encodeURIComponent(sk.id) + '/promote', { method: 'POST', body: body });
          const gates = result.eligibility || {};
          const failed = [];
          if (gates.skill_test && !gates.skill_test.ok) failed.push('test');
          if (gates.privacy && !gates.privacy.ok) failed.push('privacidad');
          if (gates.conflicts && !gates.conflicts.ok) failed.push('conflictos (' + gates.conflicts.open + ')');
          if (gates.evidence && !gates.evidence.ok) failed.push('evidencia');
          if (gates.approval && !gates.approval.ok) failed.push('aprobación');
          if (result.outcome === 'approved') showToast(t('Skill aprobada'), 'ok');
          else showToast(t('Promoción no aplicada') + (failed.length ? ' · ' + t('Compuertas') + ': ' + failed.join(', ') : ''), 'warn');
          renderRoute(); return true;
        }
      });
    }));
    actions.push(button(t('Deprecar'), function () {
      const archiveBox = checkBox('Archivar en lugar de deprecar', false, null);
      const reasonInput = input({ type: 'text', placeholder: t('Motivo'), autocomplete: 'off' });
      openEditor({
        title: 'Deprecar skill', submitLabel: 'Deprecar', danger: true,
        content: [el('div', { class: 'stack' }, noticeBox(t('Deprecar o archivar no elimina la skill y conserva su historial.'), 'info'), archiveBox, field('Motivo', reasonInput))],
        onSubmit: async function () {
          const body = { archive: checkBoxChecked(archiveBox) };
          if (reasonInput.value.trim()) body.reason = reasonInput.value.trim();
          const result = await api('/api/v1/skills/' + encodeURIComponent(sk.id) + '/deprecate', { method: 'POST', body: body });
          showToast(t('Skill') + ' ' + result.outcome, 'ok'); renderRoute(); return true;
        }
      });
    }));
  }
  const fresh = sk.freshness || { blocks: [] };
  const summary = sk.outcome_summary || {};
  const blocks = fresh.blocks || [];
  const blockRows = blocks.length ? el('div', { class: 'table-wrap' }, el('table', null,
    el('thead', null, el('tr', null, el('th', { text: t('Bloque') }), el('th', { text: t('Verificado') }), el('th', { class: 'num', text: t('Días') }), el('th', { class: 'num', text: 'half_life' }), el('th', { text: t('Frescura') }))),
    el('tbody', null, blocks.map(function (block) {
      return el('tr', null,
        el('td', { text: block.block }), el('td', { text: fmtDate(block.verified_at) }), el('td', { class: 'num', text: String(block.days) }),
        el('td', { class: 'num', text: String(block.half_life_days) }), el('td', null, badge(block.freshness, block.freshness === 'fresh' ? 'ok' : block.freshness === 'stale' ? 'bad' : 'warn'))
      );
    }))
  )) : emptyState('◇', 'Sin bloques de frescura');
  const historyVersions = history && history.versions ? history.versions : [];
  setView(seq, el('div', { class: 'stack' },
    pageHead({ eyebrow: t('Skill') + ' · ' + (sk.project || t('Workspace')) + ' · ' + sk.slug + ' v' + sk.version, title: sk.name, lede: sk.summary || '', actions: actions }),
    el('div', { class: 'row' }, badge(statusLabel(sk.status), statusTone(sk.status)), badge(scopeLabel(sk.scope), sk.scope === 'private' ? 'terra' : 'muted'), sk.needs_refresh ? badge(t('Por refrescar'), 'warn') : badge(t('Fresca'), 'ok'), badge('v' + sk.version, 'muted'), badge(t('Fuerza') + ': ' + Number(sk.strength || 0).toFixed(2), 'accent'), (sk.tags || []).map(function (tag) { return badge(tag, 'muted'); })),
    sk.needs_refresh ? noticeBox(t('La skill necesita revisión: algún bloque superó su ventana de frescura. Revísala, pruébala y actualiza o depreca.'), 'warn') : null,
    sk.status === 'draft' ? noticeBox(t('Skill en borrador: solo las skills aprobadas se evalúan como reglas y se aplican en asistencia.'), 'info') : null,
    el('div', { class: 'grid grid-wide' },
      el('div', { class: 'stack' },
        card({ title: t('Definición'), body: el('div', { class: 'stack' },
          el('div', { class: 'skill-block' }, el('h3', { class: 'small muted', text: t('Trigger') }), el('pre', { class: 'pre', text: sk.trigger || '—' })),
          el('div', { class: 'skill-block' }, el('h3', { class: 'small muted', text: t('Pasos') }), (sk.steps || []).length ? el('ol', { class: 'steps-list' }, sk.steps.map(function (step) { return el('li', { text: step }); })) : el('span', { class: 'muted', text: '—' })),
          el('div', { class: 'skill-block' }, el('h3', { class: 'small muted', text: t('Checks') }), (sk.checks || []).length ? el('ul', { class: 'checklist' }, sk.checks.map(function (check) { return el('li', null, el('span', { class: 'check-icon ok', text: '✓' }), el('span', { text: check })); })) : el('span', { class: 'muted', text: '—' })),
          el('div', { class: 'skill-block' }, el('h3', { class: 'small muted', text: t('Por qué') }), el('p', { class: 'content-body', text: sk.why || '—' })),
          (sk.anti_patterns || []).length ? el('div', { class: 'skill-block' }, el('h3', { class: 'small muted', text: t('Anti-patrones') }), el('ul', { class: 'prose-list' }, sk.anti_patterns.map(function (item) { return el('li', { text: item }); }))) : null,
          (sk.references || []).length ? el('div', { class: 'skill-block' }, el('h3', { class: 'small muted', text: t('Referencias') }), el('ul', { class: 'prose-list' }, sk.references.map(function (item) { return el('li', { class: 'break', text: item }); }))) : null
        ) }),
        card({ title: t('Resultados'), sub: fmtNumber(outcomes.length) + ' ' + t('outcomes'), body: outcomes.length === 0 ? emptyState('◇', 'Sin resultados reportados') : el('div', { class: 'list' }, outcomes.slice().reverse().map(function (out) {
          return el('div', { class: 'list-item' },
            el('div', { class: 'list-main' },
              el('div', { class: 'row' }, badge(out.outcome, statusTone(out.outcome)), badge(out.source, 'muted'), el('span', { class: 'small muted', text: 'v' + out.skill_version + ' · ' + fmtDate(out.created_at) }), out.weight !== undefined ? el('span', { class: 'small muted', text: 'w=' + out.weight }) : null),
              out.evidence ? el('p', { class: 'snippet', text: out.evidence }) : null,
              out.session_id ? el('a', { class: 'small', href: sessionHref(out.session_id), text: t('Sesión') + ' ' + out.session_id }) : null
            )
          );
        })) }),
        card({ title: t('Historial'), body: historyVersions.length === 0 ? emptyState('◇', 'Sin historial') : el('div', { class: 'stack-sm' }, historyVersions.map(function (v) {
          return el('details', null, el('summary', null, t('Versión') + ' ' + v.version + ' · ' + fmtDate(v.created_at) + (v.reason ? ' · ' + v.reason : '')), el('pre', { class: 'pre', text: pretty(v.snapshot) }));
        })) })
      ),
      el('div', { class: 'stack' },
        card({ title: t('Frescura'), body: el('div', { class: 'stack' },
          kvList([['Estado', fresh.state || '—'], ['Necesita refresco', fresh.needs_refresh ? t('Sí') : t('No')], ['Bloque más antiguo', fresh.oldest_block || '—'], ['Verificado', fresh.oldest_verified_at ? fmtDate(fresh.oldest_verified_at) : '—'], ['Stale reportado', fresh.stale_reported ? t('Sí') : t('No')], ['Stale desde', fresh.stale_at ? fmtDate(fresh.stale_at) : '—']]),
          blockRows
        ) }),
        card({ title: t('Resumen de resultados'), body: kvList([
          ['Outcomes', fmtNumber(summary.outcome_count)], ['Positivos', fmtNumber(summary.positive_count)], ['Negativos', fmtNumber(summary.negative_count)],
          ['Éxito ponderado', summary.weighted_success !== undefined ? String(summary.weighted_success) : '—'], ['Éxito bruto', summary.raw_success_rate !== undefined ? String(summary.raw_success_rate) : '—'],
          ['Diversidad', summary.diversity !== undefined ? String(summary.diversity) : '—'], ['Recencia', summary.recency !== undefined ? String(summary.recency) : '—'],
          ['Fuerza', summary.strength !== undefined ? String(summary.strength) : '—'], ['Último outcome', summary.last_outcome_at ? fmtDate(summary.last_outcome_at) : '—']
        ]) }),
        card({ title: t('Metadatos'), body: kvList([
          ['ID', sk.id], ['Slug', sk.slug], ['Estado', sk.status], ['Ámbito', scopeLabel(sk.scope)], ['Proyecto', sk.project || '—'],
          ['Versión', String(sk.version)], ['Autor', sk.author_id], ['Aprobado por', sk.approved_by || '—'], ['Aprobado el', sk.approved_at ? fmtDate(sk.approved_at) : '—'],
          ['Promoción', sk.promotion_state || '—'], ['Creada', fmtDate(sk.created_at)], ['Actualizada', fmtDate(sk.updated_at)], ['Idioma', sk.language || '—']
        ]) })
      )
    )
  ));
}

// ── Project contexts ───────────────────────────────────────────────────────
function contextForm(ctx) {
  const projectField = projectInput(ctx && ctx.project ? ctx.project : (state.project || (state.projects[0] ? state.projects[0].name : 'general')));
  const nameInput = input({ type: 'text', value: ctx ? ctx.name : '', placeholder: t('Nombre del contexto') });
  const scopeSelect = selectBox(Object.keys(SCOPE_LABELS).map(function (k) { return { value: k, label: SCOPE_LABELS[k] }; }), ctx ? ctx.scope : 'project', null);
  const goalsInput = textarea({ rows: '4', placeholder: t('Un objetivo por línea') }); goalsInput.value = ctx ? (ctx.goals || []).join(NL) : '';
  const convInput = textarea({ rows: '4', placeholder: t('Una convención por línea') }); convInput.value = ctx ? (ctx.conventions || []).join(NL) : '';
  const consInput = textarea({ rows: '4', placeholder: t('Una restricción por línea') }); consInput.value = ctx ? (ctx.constraints || []).join(NL) : '';
  const refsInput = textarea({ rows: '3', placeholder: t('Una referencia por línea') }); refsInput.value = ctx ? (ctx.references || []).join(NL) : '';
  const reasonInput = input({ type: 'text', placeholder: t('Motivo'), autocomplete: 'off' });
  openEditor({
    title: ctx ? 'Editar contexto' : 'Nuevo contexto', submitLabel: t('Guardar'),
    content: [ctx ? noticeBox(t('Guardar sobre un contexto aprobado puede requerir nueva aprobación según las compuertas de gobernanza.'), 'info') : null,
      el('div', { class: 'form-grid' },
        field('Proyecto', projectField), field('Nombre', nameInput), field('Ámbito', scopeSelect),
        el('div', { class: 'span-all' }, field('Objetivos', goalsInput, t('Uno por línea'))),
        el('div', { class: 'span-all' }, field('Convenciones', convInput, t('Una por línea'))),
        el('div', { class: 'span-all' }, field('Restricciones', consInput, t('Una por línea'))),
        el('div', { class: 'span-all' }, field('Referencias', refsInput, t('Una por línea'))),
        field('Motivo', reasonInput)
      )],
    onSubmit: async function () {
      const body = {
        scope: scopeSelect.value, goals: splitLines(goalsInput.value), conventions: splitLines(convInput.value),
        constraints: splitLines(consInput.value), references: splitLines(refsInput.value)
      };
      if (projectField.value.trim()) body.project = projectField.value.trim();
      if (nameInput.value.trim()) body.name = nameInput.value.trim();
      if (reasonInput.value.trim()) body.reason = reasonInput.value.trim();
      if (ctx) body.expected_version = ctx.version;
      const result = await api('/api/v1/contexts', { method: 'POST', body: body });
      showToast(t('Contexto') + ' ' + result.outcome + (result.approval_required ? ' · ' + t('requiere aprobación') + ' ' + (result.approval_id || '') : ''), result.approval_required ? 'warn' : 'ok');
      renderRoute(); return true;
    }
  });
}
async function viewContexts(route, seq) {
  const data = await api('/api/v1/contexts' + buildQuery(scopeParams({})));
  if (!isCurrent(seq)) return;
  const contexts = data.contexts || [];
  const actions = [];
  if (canWrite()) actions.push(button(t('Nuevo contexto'), function () { contextForm(null); }, { kind: 'primary' }));
  const list = contexts.length === 0
    ? emptyState('▧', 'Sin contextos', t('Guarda objetivos, convenciones, restricciones y referencias por proyecto.'), canWrite() ? button(t('Nuevo contexto'), function () { contextForm(null); }, { kind: 'primary' }) : null)
    : el('div', { class: 'grid grid-2' }, contexts.map(function (ctx) {
        const items = function (title, values, cls) {
          if (!values || values.length === 0) return null;
          return el('div', { class: 'skill-block' }, el('h3', { class: 'small muted', text: t(title) }), el(values.length > 1 ? 'ul' : 'p', values.length > 1 ? { class: 'prose-list' } : { class: 'content-body' }, values.length > 1 ? values.map(function (v) { return el('li', { text: v }); }) : values[0]));
        };
        return el('article', { class: 'card stack' },
          el('div', { class: 'row-between' },
            el('div', { class: 'stack-sm' },
              el('div', { class: 'row' }, el('h2', { text: ctx.name }), statusBadge(ctx.status), badge('v' + ctx.version, 'muted')),
              el('div', { class: 'list-meta' }, el('span', { text: ctx.project || t('Workspace') }), badge(scopeLabel(ctx.scope), ctx.scope === 'private' ? 'terra' : 'muted'), el('span', { text: t('Actualizado') + ': ' + fmtDate(ctx.updated_at) }))
            ),
            el('div', { class: 'list-actions' }, copyIdButton(ctx.id))
          ),
          items('Objetivos', ctx.goals), items('Convenciones', ctx.conventions), items('Restricciones', ctx.constraints), items('Referencias', ctx.references),
          el('div', { class: 'row' },
            canWrite() ? button(t('Editar'), function () { contextForm(ctx); }, { small: true }) : null,
            ctx.project ? button(t('Ver historial'), async function () {
              try {
                const result = await api('/api/v1/contexts/current' + buildQuery({ project: ctx.project, scope: ctx.scope, history: 'true', history_limit: 20 }));
                const versions = result.history && result.history.versions ? result.history.versions : [];
                openEditor({
                  title: 'Historial del contexto', submitLabel: 'Cerrar', cancelLabel: null, onSubmit: function () { return true; },
                  content: [versions.length ? el('div', { class: 'stack-sm' }, versions.map(function (v) { return el('details', null, el('summary', null, t('Versión') + ' ' + v.version + ' · ' + fmtDate(v.created_at) + (v.reason ? ' · ' + v.reason : '')), el('pre', { class: 'pre', text: pretty(v.snapshot) })); })) : emptyState('◇', 'Sin historial')]
                });
              } catch (err) { showErrorToast(err); }
            }, { small: true, kind: 'ghost' }) : null,
            canApprove() ? button(t('Eliminar'), async function () {
              const reasonInput = input({ type: 'text', placeholder: t('Motivo'), autocomplete: 'off' });
              const ok = await confirmDialog({ title: 'Eliminar contexto', message: t('Se hará soft delete del contexto. ¿Continuar?'), confirmLabel: 'Eliminar', danger: true, body: [field('Motivo', reasonInput)] });
              if (!ok) return;
              try {
                await api('/api/v1/contexts/' + encodeURIComponent(ctx.id), { method: 'DELETE', body: reasonInput.value.trim() ? { reason: reasonInput.value.trim() } : {} });
                showToast(t('Contexto eliminado'), 'ok'); renderRoute();
              } catch (err) { showErrorToast(err); }
            }, { small: true, kind: 'ghost' }) : null
          )
        );
      }));
  setView(seq, el('div', { class: 'stack' },
    pageHead({ eyebrow: t('Curación'), title: 'Contextos', lede: t('Contexto de proyecto gobernado: objetivos, convenciones, restricciones y referencias con versión e historial.'), actions: actions }),
    list
  ));
}

// ── Decision rules ─────────────────────────────────────────────────────────
function decisionRuleForm(rule) {
  const ifInput = textarea({ rows: '3', placeholder: t('Si ocurre…') }); ifInput.value = rule ? rule.if_text : '';
  const tagsInput = input({ type: 'text', value: rule ? (rule.if_tags || []).join(', ') : '', placeholder: t('tags que activan la regla') });
  const thenInput = textarea({ rows: '3', placeholder: t('Entonces…') }); thenInput.value = rule ? rule.then_text : '';
  const actionSelect = selectBox([{ value: 'apply', label: 'apply (aplicar)' }, { value: 'ask', label: 'ask (preguntar)' }, { value: 'refresh', label: 'refresh (refrescar)' }], rule ? rule.action : 'apply', null);
  const priorityInput = input({ type: 'number', value: rule ? String(rule.priority) : '0' });
  const skillInput = input({ type: 'text', value: rule && rule.skill_id ? rule.skill_id : '', placeholder: 'skill_… (opcional)', autocomplete: 'off' });
  const projectField = rule ? null : projectInput(state.project);
  const reasonInput = input({ type: 'text', placeholder: t('Motivo'), autocomplete: 'off' });
  openEditor({
    title: rule ? 'Editar regla' : 'Nueva regla', submitLabel: t('Guardar'),
    content: [noticeBox(t('Las reglas nacen en borrador y solo evalúan tras aprobación humana (owner/approver).'), 'info'),
      el('div', { class: 'form-grid' },
        el('div', { class: 'span-all' }, field('Si…', ifInput)),
        field('Tags condicionales', tagsInput),
        field('Acción', actionSelect),
        el('div', { class: 'span-all' }, field('Entonces…', thenInput)),
        field('Prioridad', priorityInput),
        field('Skill', skillInput),
        rule ? (rule.project ? field('Proyecto', el('span', { class: 'small muted', text: rule.project })) : null) : field('Proyecto', projectField),
        field('Motivo', reasonInput)
      )],
    onSubmit: async function () {
      const priority = Number(priorityInput.value);
      const base = { if_text: ifInput.value.trim(), if_tags: splitCsv(tagsInput.value), then_text: thenInput.value.trim(), action: actionSelect.value, priority: Number.isFinite(priority) ? Math.round(priority) : 0 };
      if (reasonInput.value.trim()) base.reason = reasonInput.value.trim();
      let result;
      if (rule) {
        const body = Object.assign({}, base, { expected_updated_at: rule.updated_at, skill_id: skillInput.value.trim() ? skillInput.value.trim() : null });
        result = await api('/api/v1/decision-rules/' + encodeURIComponent(rule.id), { method: 'PATCH', body: body });
      } else {
        const body = Object.assign({}, base);
        if (skillInput.value.trim()) body.skill_id = skillInput.value.trim();
        if (projectField && projectField.value.trim()) body.project = projectField.value.trim();
        result = await api('/api/v1/decision-rules', { method: 'POST', body: body });
      }
      showToast(t('Regla') + ' ' + result.outcome + (result.approval_required ? ' · ' + t('requiere aprobación') : ''), result.approval_required ? 'warn' : 'ok');
      renderRoute(); return true;
    }
  });
}
async function viewDecisions(route, seq) {
  const tab = route.query.get('tab') || 'rules';
  const status = route.query.get('status') || '';
  const headActions = [];
  if (canWrite()) headActions.push(button(t('Nueva regla'), function () { decisionRuleForm(null); }, { kind: 'primary' }));
  const tabs = el('div', { class: 'tabs', role: 'tablist', 'aria-label': t('Secciones de reglas') },
    [['rules', 'Reglas'], ['evaluate', 'Evaluar'], ['journal', 'Journal']].map(function (pair) {
      return el('button', { type: 'button', class: 'tab', role: 'tab', 'aria-selected': tab === pair[0] ? 'true' : 'false', text: t(pair[1]), on: { click: function () { replaceHashQuery('decisions', '', { tab: pair[0] }); } } });
    })
  );
  const body = [];
  if (tab === 'rules') {
    const data = await api('/api/v1/decision-rules' + buildQuery(scopeParams({ include_workspace_wide: 'true', status: status || undefined, limit: 200 })));
    if (!isCurrent(seq)) return;
    const rules = data.rules || [];
    const filters = el('div', { class: 'filters' },
      field('Estado', selectBox([{ value: '', label: 'Todos' }, { value: 'draft', label: 'Borrador' }, { value: 'approved', label: 'Aprobada' }, { value: 'deprecated', label: 'Deprecada' }], status, function (v) { replaceHashQuery('decisions', '', { tab: 'rules', status: v }); }))
    );
    body.push(card({ title: t('Reglas de decisión'), sub: fmtNumber(rules.length) + ' ' + t('reglas') + ' · ' + t('solo las aprobadas evalúan'), body: el('div', { class: 'stack' }, filters, rules.length === 0 ? emptyState('⚖', 'Sin reglas', canWrite() ? t('Crea una regla IF/THEN para capturar criterio reutilizable.') : t('No hay reglas visibles.')) : el('div', { class: 'list' }, rules.map(function (rule) {
      const item = el('div', { class: 'list-item' },
        el('div', { class: 'list-main' },
          el('div', { class: 'row' }, statusBadge(rule.status), badge(rule.action, rule.action === 'apply' ? 'accent' : rule.action === 'ask' ? 'warn' : 'info'), badge('P' + rule.priority, 'muted'), rule.project ? badge(rule.project, 'info') : badge(t('Workspace'), 'muted')),
          el('div', { class: 'content-body', text: 'IF ' + rule.if_text }),
          el('div', { class: 'content-body', text: 'THEN ' + rule.then_text }),
          el('div', { class: 'list-meta' }, (rule.if_tags || []).length ? el('span', { text: 'tags: ' + rule.if_tags.join(', ') }) : null, rule.skill_id ? el('span', { class: 'mono', text: 'skill: ' + rule.skill_id }) : null, el('span', { text: t('Autor') + ': ' + rule.author_id }), el('span', { text: t('Actualizada') + ': ' + fmtDate(rule.updated_at) }), rule.reason ? el('span', { text: t('Motivo') + ': ' + rule.reason }) : null)
        ),
        el('div', { class: 'list-actions' }, copyIdButton(rule.id))
      );
      if (canWrite() || canApprove()) {
        const box = el('div', { class: 'row' });
        if (canWrite()) box.appendChild(button(t('Editar'), function () { decisionRuleForm(rule); }, { small: true }));
        if (canApprove() && rule.status !== 'deprecated') {
          box.appendChild(button(t('Aprobar'), async function () {
            try { await api('/api/v1/decision-rules/' + encodeURIComponent(rule.id) + '/decide', { method: 'POST', body: { decision: 'approve', reason: 'dashboard approve' } }); showToast(t('Regla aprobada'), 'ok'); renderRoute(); }
            catch (err) { showErrorToast(err); }
          }, { small: true, kind: 'primary' }));
        }
        if (canApprove() && rule.status !== 'deprecated') {
          box.appendChild(button(t('Deprecar'), async function () {
            const ok = await confirmDialog({ title: 'Deprecar regla', message: t('¿Deprecar esta regla? Dejará de evaluarse.'), confirmLabel: 'Deprecar', danger: true });
            if (!ok) return;
            try { await api('/api/v1/decision-rules/' + encodeURIComponent(rule.id) + '/decide', { method: 'POST', body: { decision: 'deprecate', reason: 'dashboard deprecate' } }); showToast(t('Regla deprecada'), 'ok'); renderRoute(); }
            catch (err) { showErrorToast(err); }
          }, { small: true }));
        }
        if (box.childNodes.length) item.querySelector('.list-main').appendChild(box);
      }
      return item;
    }))) }));
  } else if (tab === 'evaluate') {
    const situationInput = textarea({ rows: '4', placeholder: t('Describe la situación actual…') });
    const tagsInput = input({ type: 'text', placeholder: t('tags separados por comas'), autocomplete: 'off' });
    const projectField = projectInput(state.project);
    const resultBox = el('div', { class: 'stack' }, emptyState('⚖', 'Sin evaluación', t('Escribe una situación y evalúa las reglas aprobadas.')));
    const form = el('form', { class: 'stack', on: { submit: async function (ev) {
      ev.preventDefault();
      if (!canWrite()) { showToast(t('Permisos insuficientes para esta acción.'), 'warn'); return; }
      try {
        const payload = { situation: situationInput.value.trim(), tags: splitCsv(tagsInput.value) };
        if (projectField.value.trim()) payload.project = projectField.value.trim();
        const result = await api('/api/v1/decisions/evaluate', { method: 'POST', body: payload });
        const resultBits = [
          badge('action: ' + result.action, result.outcome === 'applied' ? 'ok' : result.outcome === 'ask' ? 'warn' : 'muted'),
          badge('outcome: ' + result.outcome, statusTone(result.outcome)),
          badge('confianza: ' + Number(result.confidence || 0).toFixed(2), 'info'),
          result.must_review ? badge(t('Requiere revisión'), 'warn') : null
        ];
        const content = [el('div', { class: 'row' }, resultBits)];
        content.push(result.reason ? el('p', { class: 'content-body', text: result.reason }) : null);
        if (result.question) content.push(noticeBox(t('Pregunta') + ': ' + result.question, 'warn'));
        if (result.rule) content.push(el('div', { class: 'notice' }, el('div', null, el('strong', { text: t('Regla aplicada') + ': ' + result.rule.id }), el('div', { text: 'IF ' + result.rule.if_text }), el('div', { text: 'THEN ' + result.rule.then_text }))));
        if (result.skill) content.push(el('div', { class: 'notice info' }, el('span', null, t('Skill sugerida') + ': ' + result.skill.name + ' · ' + result.skill.slug + ' v' + result.skill.version)));
        if (result.suggestions && result.suggestions.length) content.push(el('div', { class: 'stack-sm' }, el('h3', { class: 'small muted', text: t('Sugerencias') }), el('ul', { class: 'prose-list' }, result.suggestions.map(function (s) { return el('li', { text: s }); }))));
        if (result.warnings && result.warnings.length) content.push(noticeBox(result.warnings.join(' · '), 'warn'));
        if (result.candidates && result.candidates.length > 1) content.push(el('div', { class: 'stack-sm' }, el('h3', { class: 'small muted', text: t('Candidatas') + ' (' + result.candidates.length + ')' }), el('ul', { class: 'prose-list' }, result.candidates.map(function (r) { return el('li', { text: r.id + ' · P' + r.priority + ' · ' + r.if_text }); }))));
        content.push(kvList([['situation_hash', result.situation_hash], ['journal_id', result.journal_id]]));
        setChildren(resultBox, el('div', { class: 'card stack' }, el('h2', { text: t('Resultado') }), content));
      } catch (err) { setChildren(resultBox, errorBox(err, null)); }
    } } },
      el('div', { class: 'form-grid' }, el('div', { class: 'span-all' }, field('Situación', situationInput)), field('Tags', tagsInput), field('Proyecto', projectField)),
      el('div', { class: 'row' }, el('button', { type: 'submit', class: 'btn btn-primary' }, t('Evaluar'))),
      resultBox
    );
    body.push(card({ title: t('Evaluar reglas'), sub: t('Solo evalúan reglas aprobadas; la evaluación queda en el journal (hash, sin contenido)'), body: form }));
  } else {
    const data = await api('/api/v1/decisions/journal' + buildQuery({ limit: 200 }));
    if (!isCurrent(seq)) return;
    const events = data.events || [];
    body.push(card({ title: t('Decision journal'), sub: fmtNumber(events.length) + ' ' + t('eventos') + ' · ' + t('solo hashes y metadatos'), body: events.length === 0 ? emptyState('≡', 'Sin eventos') : el('div', { class: 'table-wrap' }, el('table', null,
      el('thead', null, el('tr', null, el('th', { text: t('Fecha') }), el('th', { text: t('Rama') }), el('th', { text: t('Resultado') }), el('th', { text: 'rule_id' }), el('th', { text: 'situation_hash' }), el('th', { text: t('Actor') }))),
      el('tbody', null, events.map(function (ev) {
        return el('tr', null,
          el('td', { text: fmtDate(ev.ts) }), el('td', null, badge(ev.branch, 'muted')), el('td', null, badge(ev.outcome, statusTone(ev.outcome))),
          el('td', { class: 'mono tiny', text: ev.rule_id || '—' }), el('td', { class: 'mono tiny', text: shortId(ev.situation_hash) }),
          el('td', { text: ev.actor_id + (ev.project_id ? ' · ' + ev.project_id : '') })
        );
      }))
    )) }));
  }
  setView(seq, el('div', { class: 'stack' },
    pageHead({ eyebrow: t('Curación'), title: 'Reglas', lede: t('Reglas IF/THEN con acción apply/ask/refresh, prioridad y aprobación. El journal conserva hashes para auditar decisiones sin almacenar situaciones.'), actions: headActions }),
    tabs,
    body
  ));
}

// ── Conflicts & relations ──────────────────────────────────────────────────
async function viewConflicts(route, seq) {
  const statusFilter = route.query.get('status') || 'pending';
  const data = await api('/api/v1/conflicts' + buildQuery(scopeParams({ include_not_conflict: 'false', limit: 200 })));
  if (!isCurrent(seq)) return;
  const all = data.relations || [];
  const pendingAll = all.filter(function (r) { return r.status === 'pending'; });
  const judged = all.filter(function (r) { return r.status === 'judged'; });
  const shown = statusFilter === 'all' ? all : statusFilter === 'judged' ? judged : pendingAll;
  const tabs = el('div', { class: 'tabs', role: 'tablist', 'aria-label': t('Filtrar conflictos') },
    [['pending', t('Pendientes') + ' (' + pendingAll.length + ')'], ['judged', t('Juzgados') + ' (' + judged.length + ')'], ['all', t('Todos') + ' (' + all.length + ')']].map(function (pair) {
      return el('button', { type: 'button', class: 'tab', role: 'tab', 'aria-selected': statusFilter === pair[0] ? 'true' : 'false', text: pair[1], on: { click: function () { replaceHashQuery('conflicts', '', { status: pair[0] }); } } });
    })
  );
  function judgeModal(rel) {
    const relationSelect = selectBox([
      { value: 'conflicts_with', label: 'conflicts_with' }, { value: 'not_conflict', label: 'not_conflict' },
      { value: 'related', label: 'related' }, { value: 'supersedes', label: 'supersedes' },
      { value: 'compatible', label: 'compatible' }, { value: 'scoped', label: 'scoped' }
    ], rel.relation, null);
    const confidenceInput = input({ type: 'number', min: '0', max: '1', step: '0.05', value: String(rel.confidence !== null && rel.confidence !== undefined ? rel.confidence : 0.8) });
    const reasonInput = textarea({ rows: '2', placeholder: t('Motivo del juicio') });
    const evidenceInput = textarea({ rows: '2', placeholder: t('Evidencia (opcional)') });
    openEditor({
      title: 'Juzgar relación', submitLabel: t('Guardar juicio'),
      content: [el('div', { class: 'stack' }, el('div', { class: 'small muted', text: (rel.source_title || rel.source_observation_id) + ' ↔ ' + (rel.target_title || rel.target_observation_id) }),
        el('div', { class: 'form-grid' }, field('Relación', relationSelect), field('Confianza (0-1)', confidenceInput), el('div', { class: 'span-all' }, field('Motivo', reasonInput)), el('div', { class: 'span-all' }, field('Evidencia', evidenceInput))))],
      onSubmit: async function () {
        const confidence = Number(confidenceInput.value);
        if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new Error(t('La confianza debe estar entre 0 y 1.'));
        const body = { relation_id: rel.id, relation: relationSelect.value, confidence: confidence };
        if (reasonInput.value.trim()) body.reason = reasonInput.value.trim();
        if (evidenceInput.value.trim()) body.evidence = evidenceInput.value.trim();
        const result = await api('/api/v1/relations/judge', { method: 'POST', body: body });
        showToast(t('Relación juzgada') + ' · ' + result.relation.relation, 'ok'); renderRoute(); return true;
      }
    });
  }
  function compareModal(rel) {
    openEditor({
      title: 'Comparar observaciones', submitLabel: t('Crear/actualizar comparación'),
      content: [noticeBox(t('Comparar registra una relación pendiente con confianza; requiere revisión humana para resolver el conflicto.'), 'info'),
        el('p', { class: 'small', text: (rel.source_title || shortId(rel.source_observation_id)) + ' ↔ ' + (rel.target_title || shortId(rel.target_observation_id)) })],
      onSubmit: async function () {
        const result = await api('/api/v1/relations/compare', { method: 'POST', body: { source_id: rel.source_observation_id, target_id: rel.target_observation_id, relation: rel.relation, confidence: rel.confidence !== null && rel.confidence !== undefined ? rel.confidence : 0.5, reason: 'dashboard compare' } });
        showToast(t('Comparación registrada') + ' · ' + result.relation.status + (result.must_confirm ? ' · ' + t('requiere confirmación') : ''), 'ok');
        renderRoute(); return true;
      }
    });
  }
  function consolidateModal(rel) {
    const sourceTitle = rel.source_title || shortId(rel.source_observation_id);
    const targetTitle = rel.target_title || shortId(rel.target_observation_id);
    const directionSelect = selectBox([{ value: 'source_to_target', label: targetTitle + ' ← ' + sourceTitle }, { value: 'target_to_source', label: sourceTitle + ' ← ' + targetTitle }], 'source_to_target', null);
    const titleInput = input({ type: 'text', placeholder: t('Título final (opcional)'), autocomplete: 'off' });
    const contentInput = textarea({ rows: '4', placeholder: t('Contenido final (opcional)') });
    const tagsInput = input({ type: 'text', placeholder: t('Tags finales separados por comas (opcional)'), autocomplete: 'off' });
    const reasonInput = input({ type: 'text', placeholder: t('Motivo'), autocomplete: 'off' });
    const previewBox = el('div', { class: 'notice' }, t('Calculando vista previa…'));
    let current = null;
    let currentDirection = 'source_to_target';
    async function loadPreview() {
      const dir = directionSelect.value;
      currentDirection = dir;
      const sourceId = dir === 'source_to_target' ? rel.source_observation_id : rel.target_observation_id;
      const targetId = dir === 'source_to_target' ? rel.target_observation_id : rel.source_observation_id;
      setChildren(previewBox, t('Calculando vista previa…'));
      try {
        const preview = await api('/api/v1/consolidate', { method: 'POST', body: { source_id: sourceId, target_id: targetId, confirm: false } });
        current = preview;
        setChildren(previewBox, el('div', { class: 'stack-sm' },
          el('strong', { text: t('Vista previa de consolidación') }),
          kvList([
            ['Source (se archiva)', preview.preview ? preview.preview.source_id : sourceId],
            ['Target (sobrevive)', preview.preview ? preview.preview.target_id : targetId],
            ['Target después', preview.preview ? preview.preview.target_after.title + ' · ' + fmtBytes(preview.preview.target_after.content_bytes) : '—'],
            ['Source después', preview.preview ? preview.preview.source_after.status + (preview.preview.source_after.archived ? ' · archivada' : '') : '—'],
            ['Fingerprint', preview.fingerprint]
          ])
        ));
      } catch (err) {
        current = null;
        setChildren(previewBox, errorBox(err, null));
      }
    }
    directionSelect.addEventListener('change', function () { loadPreview(); });
    const dialog = openEditor({
      title: 'Consolidar observaciones', submitLabel: t('Confirmar consolidación'), danger: true,
      content: [noticeBox(t('La consolidación archiva la observación source y actualiza la target con el título/contenido/tags indicados o los existentes. Usa el fingerprint para confirmar exactamente la vista previa.'), 'warn'),
        el('div', { class: 'form-grid' }, field('Dirección (target ← source)', directionSelect), field('Motivo', reasonInput), el('div', { class: 'span-all' }, field('Título final', titleInput)), el('div', { class: 'span-all' }, field('Contenido final', contentInput)), el('div', { class: 'span-all' }, field('Tags finales', tagsInput))),
        previewBox],
      onOpen: function () { loadPreview(); },
      onSubmit: async function () {
        if (!current) { throw new Error(t('Espera a que la vista previa esté lista.')); }
        const sourceId = currentDirection === 'source_to_target' ? rel.source_observation_id : rel.target_observation_id;
        const targetId = currentDirection === 'source_to_target' ? rel.target_observation_id : rel.source_observation_id;
        const body = { source_id: sourceId, target_id: targetId, confirm: true, fingerprint: current.fingerprint };
        if (titleInput.value.trim()) body.title = titleInput.value.trim();
        if (contentInput.value.trim()) body.content = contentInput.value.trim();
        if (tagsInput.value.trim()) body.tags = splitCsv(tagsInput.value);
        if (reasonInput.value.trim()) body.reason = reasonInput.value.trim();
        const result = await api('/api/v1/consolidate', { method: 'POST', body: body });
        if (result.wrote) showToast(t('Consolidación aplicada'), 'ok');
        else showToast(t('Consolidación no escrita') + (result.stale ? ' · ' + t('vista previa obsoleta (stale)') : result.uncertain ? ' · ' + t('resultado incierto') : result.already_completed ? ' · ' + t('ya completada') : ''), 'warn');
        renderRoute(); return true;
      }
    });
    return dialog;
  }
  const list = shown.length === 0
    ? emptyState('⚡', statusFilter === 'pending' ? 'Sin conflictos pendientes' : 'Sin conflictos', t('Los conflictos aparecen cuando una relación se marca conflicts_with. También puedes revisar todas las relaciones en el grafo.'), link(t('Ver grafo'), '#/graph', { kind: 'ghost' }))
    : el('div', { class: 'stack' }, shown.map(function (rel) {
        const actions = [];
        if (canWrite()) {
          actions.push(button(t('Juzgar'), function () { judgeModal(rel); }, { small: true, kind: 'primary' }));
          actions.push(button(t('Comparar'), function () { compareModal(rel); }, { small: true }));
        }
        if (canApprove()) actions.push(button(t('Consolidar'), function () { consolidateModal(rel); }, { small: true, kind: 'danger' }));
        return el('article', { class: 'card stack' },
          el('div', { class: 'row-between' },
            el('div', { class: 'row' }, badge(rel.relation, rel.relation === 'conflicts_with' ? 'bad' : rel.relation === 'supersedes' ? 'accent' : 'info'), statusBadge(rel.status), rel.confidence !== null && rel.confidence !== undefined ? badge('confianza: ' + rel.confidence, 'muted') : null, rel.score !== null && rel.score !== undefined ? badge('score: ' + rel.score, 'muted') : null),
            el('div', { class: 'list-actions' }, copyIdButton(rel.id))
          ),
          el('div', { class: 'stack-sm' },
            el('div', { class: 'small break' }, el('a', { href: observationHref(rel.source_observation_id), class: 'list-title', text: rel.source_title || rel.source_observation_id }), el('div', { class: 'muted', text: '↓ ' + rel.relation }), el('a', { href: observationHref(rel.target_observation_id), class: 'list-title', text: rel.target_title || rel.target_observation_id })),
            rel.reason ? el('p', { class: 'snippet', text: t('Motivo') + ': ' + rel.reason }) : null,
            rel.evidence ? el('p', { class: 'snippet mono', text: rel.evidence }) : null,
            el('div', { class: 'list-meta' }, el('span', { text: t('Marcado por') + ': ' + (rel.marked_by || '—') }), rel.detection_source ? el('span', { text: 'source: ' + rel.detection_source }) : null, el('span', { text: t('Creada') + ': ' + fmtDate(rel.created_at) }), el('span', { text: t('Actualizada') + ': ' + fmtDate(rel.updated_at) }))
          ),
          actions.length ? el('div', { class: 'row' }, actions) : null
        );
      }));
  setView(seq, el('div', { class: 'stack' },
    pageHead({ eyebrow: t('Curación'), title: 'Conflictos', lede: t('Relaciones conflicts_with y juicios pendientes. Juzga, compara o consolida con vista previa y fingerprint; nunca se fusiona nada sin confirmación.'), actions: [link(t('Ver grafo'), '#/graph', { kind: 'ghost' })] }),
    el('div', { class: 'grid grid-kpi' },
      kpiCard({ label: 'Conflictos pendientes', value: fmtNumber(data.pending !== undefined ? data.pending : pendingAll.length), icon: '⚡', tone: (data.pending || pendingAll.length) > 0 ? 'bad' : '' }),
      kpiCard({ label: 'Conflictos juzgados', value: fmtNumber(data.judged_conflicts !== undefined ? data.judged_conflicts : judged.length), icon: '✓' }),
      kpiCard({ label: 'Relaciones conflictivas', value: fmtNumber(all.length), icon: '⌘' })
    ),
    tabs,
    list
  ));
}
`;
