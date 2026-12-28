export const JS_SKILLS = String.raw`
async function viewSkills(route, seq) {
  const query = route.query.get('q') || '';
  const filter = route.query.get('status') || '';
  const search = input({ type: 'search', class: 'input search', value: query, placeholder: t('Buscar skills'), 'aria-label': t('Buscar skills'), 'aria-describedby': 'search-hint', 'data-search': '1' });
  await splitView(seq, {
    listLabel: t('Lista de skills'), detailLabel: t('Skill'),
    actions: canWrite() ? [button(t('Nueva skill'), function () { skillForm(null, {}); }, { icon: 'plus', kind: 'primary' })] : [],
    blank: blank(t('Elige una skill'), t('Una skill es un procedimiento probado: cuándo usarlo, qué pasos seguir y cómo saber que salió bien.')),
    list: async function () {
      const results = await Promise.all([api('/api/v1/skills' + buildQuery(scoped({ query: query, statuses: filter, include_drafts: !filter || filter === 'draft' ? 'true' : '', limit: 50, mode: 'default' }))), settle(api('/api/v1/skills-candidates' + buildQuery(scoped({ limit: 50 }))))]);
      const skills = results[0].results || [];
      const ideas = (results[1].ok ? results[1].value.candidates || [] : []);
      const open = ideas.filter(function (idea) { return idea.status === 'offered'; });
      return { first: skills[0] ? skills[0].id : '', nodes: [
        el('div', { class: 'list-tools' }, el('form', { role: 'search', on: { submit: function (ev) { ev.preventDefault(); setQuery({ q: search.value.trim() }); }, search: function () { if (!search.value && query) setQuery({ q: '' }); } } }, icon('search'), search, searchHint()),
          select([['', t('Cualquier estado')], ['approved', t('Aprobadas')], ['draft', t('Borradores')], ['deprecated', t('Retiradas')], ['archived', t('Archivadas')]], filter, function (value) { setQuery({ status: value }); }, { 'aria-label': t('Estado') })),
        open.length ? [el('h2', { class: 'list-head' }, t('Ideas de tus agentes'), el('span', { class: 'count', text: fmtNumber(open.length) })), rows(open.map(ideaRow)), el('h2', { class: 'list-head' }, t('Tus skills'))] : null,
        skills.length ? rows(skills.map(function (skill) { return row({ id: skill.id, href: hrefKeep('skills', skill.id), title: skill.name, text: skill.summary || skill.trigger, tone: skill.status === 'draft' || skill.needs_refresh ? 'hot' : skill.status === 'approved' ? '' : 'faint', meta: [state.project ? null : skill.project, t('Versión {n}', { n: skill.version }), skill.status === 'approved' ? null : statusOf(skill.status), skill.needs_refresh ? status(t('Por refrescar'), 'hot') : null] }); }))
          : blank(query ? t('Ninguna skill sobre "{query}"', { query: query }) : t('Todavía no hay skills'), query ? '' : t('Cuando repitas un procedimiento, conviértelo en skill y tus agentes lo seguirán.')),
        ideas.length > open.length ? fold(t('Ideas ya decididas ({n})', { n: ideas.length - open.length }), rows(ideas.filter(function (idea) { return idea.status !== 'offered'; }).map(ideaRow))) : null] };
    },
    detail: skillDetail
  });
}
function ideaRow(idea) {
  const proof = idea.evidence && typeof idea.evidence === 'object' && typeof idea.evidence.text === 'string' ? idea.evidence.text : typeof idea.evidence === 'string' ? idea.evidence : '';
  const node = row({ title: String(idea.dedupe_key).replace(/-/g, ' '), text: proof, tone: idea.status === 'offered' ? 'hot' : 'faint', meta: [idea.project, timeNode(idea.decided_at || idea.offered_at), idea.status === 'offered' ? null : statusOf(idea.status)] });
  const decide = function (decision) { const body = { dedupe_key: idea.dedupe_key, decision: decision }; if (idea.project) body.project = idea.project; return post('/api/v1/skills-candidates', body); };
  if (canWrite() && idea.status === 'offered') node.appendChild(el('span', { class: 'row-actions' }, button(t('Crear la skill'), function () { skillForm(null, { name: String(idea.dedupe_key).replace(/-/g, ' '), project: idea.project, why: proof, after: function () { return decide('drafted'); } }); }, { small: true }), busyButton(t('Descartar'), async function () { await decide('dismissed'); toast(t('Idea descartada')); await afterChange(); }, { small: true })));
  return node;
}
function skillForm(skill, preset) {
  if (!canWrite()) return;
  const from = skill || preset || {};
  const lines = function (values, count) { const node = textarea({ rows: String(count) }); node.value = (values || []).join('\n'); return node; };
  const text = function (value, count) { const node = textarea({ rows: String(count) }); node.value = value || ''; return node; };
  const name = input({ value: from.name || '', required: true });
  const summary = input({ value: from.summary || '' });
  const trigger = text(from.trigger, 2);
  const steps = lines(from.steps, 6);
  const checks = lines(from.checks, 3);
  const why = text(from.why, 3);
  const avoid = lines(from.anti_patterns, 2);
  const references = lines(from.references, 2);
  const tags = input({ value: (from.tags || []).join(', ') });
  const slug = input({ placeholder: 'publicar-version' });
  const project = projectInput(from.project || defaultProject());
  const scope = select(choices(SCOPES), 'project');
  const reason = input({});
  openDrawer({ title: skill ? t('Editar skill') : t('Nueva skill'), submit: skill ? t('Guardar cambios') : t('Crear borrador'), wide: true, content: [
    skill && skill.status === 'approved' ? notice(t('Al guardar se crea una versión nueva y vuelve a ser un borrador hasta que alguien la apruebe.'), 'warn') : null,
    formGrid(wide(field(t('Nombre'), name)), wide(field(t('En una frase'), summary)), wide(field(t('Cuándo usarla'), trigger, t('La señal que debe reconocer el agente'))), wide(field(t('Pasos'), steps, t('Uno por línea'))), wide(field(t('Comprobaciones'), checks, t('Cómo saber que salió bien. Una por línea.'))), wide(field(t('Por qué funciona'), why)),
      wide(el('details', { class: 'fold' }, el('summary', { text: t('Más opciones') }), el('div', { class: 'fold-body form' }, field(t('Qué evitar'), avoid, t('Uno por línea')), field(t('Referencias'), references, t('Una por línea')), field(t('Etiquetas'), tags, t('Separadas por comas')), skill ? field(t('Motivo del cambio'), reason) : [field(t('Proyecto'), project), field(t('Ámbito'), scope), field(t('Nombre corto'), slug)]))))],
    onSubmit: async function () {
      const body = { name: name.value.trim(), trigger: trigger.value.trim(), steps: splitLines(steps.value), checks: splitLines(checks.value), why: why.value.trim(), anti_patterns: splitLines(avoid.value), references: splitLines(references.value), tags: splitCsv(tags.value) };
      if (skill) {
        body.summary = summary.value.trim();
        body.expected_version = skill.version;
        if (reason.value.trim()) body.reason = reason.value.trim();
        await api('/api/v1/skills/' + encodeURIComponent(skill.id), { method: 'PATCH', body: body });
        toast(t('Cambios guardados'));
        await afterChange();
        return true;
      }
      if (summary.value.trim()) body.summary = summary.value.trim();
      if (slug.value.trim()) body.slug = slug.value.trim();
      body.scope = scope.value;
      body.project = project.value.trim() || defaultProject();
      const result = await post('/api/v1/skills', body);
      if (from.after) { const done = await settle(from.after()); if (!done.ok) toastError(done.error); }
      toast(t('Skill creada como borrador'));
      await refreshCounts();
      renderNav();
      state.force = true;
      go(hrefTo('skills', result.skill.id));
      return true;
    } });
}
async function skillDetail(id) {
  const path = '/api/v1/skills/' + encodeURIComponent(id);
  const data = await api(path + '?history=true');
  const skill = data.skill;
  const outcomes = (data.outcomes || []).slice().reverse();
  const versions = (data.history && data.history.versions) || [];
  const fresh = skill.freshness || {};
  const summary = skill.outcome_summary || {};
  const listOf = function (title, values, tag) { return values && values.length ? [el('h3', { text: title }), el(tag, null, values.map(function (value) { return el('li', null, inline(value)); }))] : null; };
  return [
    el('header', { class: 'doc-head' }, el('p', { class: 'kicker' }, skill.project || t('Todo el espacio'), ' · ', t('Versión {n}', { n: skill.version }), ' · ', timeNode(skill.updated_at)), el('h2', { class: 'doc-title', text: skill.name }), skill.summary ? el('p', { class: 'lede', text: skill.summary }) : null,
      el('div', { class: 'doc-bar' }, el('div', { class: 'meta' }, statusOf(skill.status), el('span', { text: scopeLabel(skill.scope) }), (skill.tags || []).map(function (tag) { return el('span', { class: 'tag', text: tag }); })),
        el('div', { class: 'doc-actions' }, skill.status === 'draft' && canApprove() ? button(t('Aprobar'), function () { promoteForm(skill); }, { kind: 'primary' }) : null, canWrite() ? button(t('Editar'), function () { skillForm(skill); }) : null, canWrite() && skill.status !== 'draft' ? button(t('Contar cómo fue'), function () { outcomeForm(skill); }) : null,
          moreMenu([canWrite() ? { label: t('Comprobar ahora'), run: function () { testSkill(skill).catch(toastError); } } : null, canWrite() && skill.status === 'draft' ? { label: t('Contar cómo fue'), run: function () { outcomeForm(skill); } } : null, canApprove() && skill.status === 'approved' ? { label: t('Compartir en otro ámbito'), run: function () { promoteForm(skill); } } : null,
            canApprove() ? { label: t('Buscar datos sensibles'), run: function () { scanEntity('skill', skill.id).catch(toastError); } } : null, { label: t('Copiar el identificador'), run: function () { copy(skill.id); } }, canApprove() && skill.status === 'approved' ? 'line' : null, canApprove() && skill.status === 'approved' ? { label: t('Retirar la skill'), danger: true, run: function () { retireForm(skill); } } : null])))),
    skill.status === 'draft' ? notice(t('Es un borrador: los agentes no la usan hasta que alguien la apruebe.'), 'warn') : null,
    skill.needs_refresh ? notice((skill.freshness && skill.freshness.expired_fields && skill.freshness.expired_fields.length) ? t('Puede haberse quedado antigua ({fields}). Úsala una vez y cuenta cómo fue, o refresca solo lo caducado.', { fields: skill.freshness.expired_fields.map(treeFieldLabel).join(', ') }) : t('Puede haberse quedado antigua. Úsala una vez y cuenta cómo fue, o edítala.'), 'warn') : null,
    el('div', { class: 'prose' }, el('h3', { text: t('Cuándo usarla') }), el('p', null, inline(skill.trigger || '—')), listOf(t('Pasos'), skill.steps, 'ol'), listOf(t('Cómo saber que salió bien'), skill.checks, 'ul'), el('h3', { text: t('Por qué funciona') }), el('p', null, inline(skill.why || '—')), listOf(t('Qué evitar'), skill.anti_patterns, 'ul'), listOf(t('Referencias'), skill.references, 'ul')),
    block(t('Cómo ha ido'), outcomes.length ? [el('p', { class: 'quiet', text: t('{a} veces bien, {b} mal.', { a: fmtNumber(summary.positive_count), b: fmtNumber(summary.negative_count) }) }), rows(outcomes.slice(0, 20).map(function (item) { return row({ title: outcomeLabel(item.outcome), text: item.evidence, tone: ['helped', 'passed'].indexOf(item.outcome) !== -1 ? 'good' : 'bad', meta: [SOURCES[item.source] ? t(SOURCES[item.source]) : item.source, t('Versión {n}', { n: item.skill_version }), timeNode(item.created_at)] }); }))] : el('p', { class: 'quiet', text: t('Nadie ha contado todavía si le sirvió.') })),
    (fresh.blocks || []).length ? fold(t('Vigencia por partes'), table([t('Parte'), t('Comprobada'), { num: t('Edad') }, { num: t('Vida media') }, t('Estado')], fresh.blocks.map(function (part) {
      const needsRefresh = part.needs_refresh === true;
      const unverified = !needsRefresh && skill.status === 'draft' && !Number(summary.outcome_count || 0);
      const state = part.state ? treeFieldState(part) : { label: needsRefresh ? t('Por refrescar') : unverified ? t('Sin verificar') : t('Al día'), tone: needsRefresh ? 'hot' : unverified ? 'plain' : 'good' };
      return [part.block, fmtDay(part.verified_at), fmtDays(part.days), fmtDays(part.half_life_days), el('span', null, status(state.label, state.tone), el('small', { class: 'tree-reason', text: treeFieldReason(part) }))];
    }))) : null,
    versions.length ? fold(historyLabel(versions.length), versions.map(function (version) { return rawJson(t('Versión {n}', { n: version.version }) + ' · ' + fmtDate(version.created_at) + (version.reason ? ' · ' + version.reason : ''), version.snapshot); })) : null,
    fold(t('Ficha técnica'), facts([[t('Identificador'), mono(skill.id)], [t('Nombre corto'), mono(skill.slug)], [t('Fuerza'), Number(skill.strength || 0).toFixed(2)], [t('Éxito ponderado'), summary.weighted_success === undefined || summary.weighted_success === null ? null : String(summary.weighted_success)], [t('Diversidad'), summary.diversity === undefined ? null : String(summary.diversity)], [t('Consenso'), summary.consensus === undefined ? null : Number(summary.consensus).toFixed(2)], [t('Sesiones positivas'), summary.positive_sessions === undefined ? null : fmtNumber(summary.positive_sessions)], [t('Campos caducados'), (fresh.expired_fields || []).length ? fresh.expired_fields.map(treeFieldLabel).join(', ') : t('Ninguno')], [t('Recencia'), summary.recency === undefined ? null : String(summary.recency)], [t('Autor'), mono(skill.author_id || '—')], [t('Aprobada por'), skill.approved_by ? mono(skill.approved_by) : null], [t('Aprobada el'), skill.approved_at ? fmtDate(skill.approved_at) : null], [t('Creada'), fmtDate(skill.created_at)], [t('Idioma'), skill.language]]))
  ];
}
const SOURCES = { user_confirmed: msg('Lo confirma una persona'), agent_reported: msg('Lo cuenta un agente'), inferred: msg('Deducido'), ci: msg('Prueba automática') };
async function testSkill(skill) {
  const result = await post('/api/v1/skills/' + encodeURIComponent(skill.id) + '/test');
  openDrawer({ title: result.passed ? t('Está bien escrita') : t('Le falta algo'), content: [el('p', { class: 'quiet', text: t('Comprueba la forma: que tenga pasos, comprobaciones y tamaño razonable. No ejecuta nada.') }),
    el('ul', { class: 'checks' }, (result.checks || []).map(function (item) { return el('li', { class: item.ok ? 'ok' : 'no' }, icon(item.ok ? 'check' : 'alert'), el('span', null, item.id, el('small', { text: item.detail }))); })), el('p', { class: 'quiet', text: t('{size} de {max}', { size: fmtBytes(result.bytes), max: fmtBytes(result.max_bytes) }) }), result.privacy ? rawJson(t('Datos sensibles'), result.privacy) : null] });
}
function outcomeForm(skill) {
  const outcome = select(choices(OUTCOMES), 'helped');
  const source = select(choices(SOURCES), 'user_confirmed');
  const evidence = textarea({ rows: '3', placeholder: t('Qué pasó al usarla') });
  const session = input({ placeholder: 'ses_…' });
  openDrawer({ title: t('¿Cómo fue con esta skill?'), content: [field(t('Resultado'), outcome), field(t('Cómo lo sabes'), source), field(t('Prueba'), evidence), field(t('Sesión'), session, t('Opcional'))], onSubmit: async function () {
    const body = { outcome: outcome.value, source: source.value };
    if (evidence.value.trim()) body.evidence = evidence.value.trim();
    if (session.value.trim()) body.session_id = session.value.trim();
    await post('/api/v1/skills/' + encodeURIComponent(skill.id) + '/outcomes', body);
    toast(t('Resultado registrado'));
    await afterChange();
    return true;
  } });
}
function promoteForm(skill) {
  const scope = select([['', t('El mismo: {scope}', { scope: scopeLabel(skill.scope) })], ['project', t('Proyecto')], ['team', t('Equipo')], ['global', t('Global')]], '');
  const reason = input({});
  openDrawer({ title: t('Aprobar "{name}"', { name: skill.name }), submit: t('Aprobar'), content: [el('p', { class: 'quiet', text: t('Antes de aprobarla se comprueba que esté bien escrita, sin datos sensibles y sin conflictos. Para compartirla con el equipo hacen falta además pruebas de uso.') }), field(t('Dónde estará disponible'), scope), field(t('Motivo'), reason, t('Opcional. Queda en la auditoría.'))], onSubmit: async function () {
    const body = { approve: true };
    if (scope.value) body.target_scope = scope.value;
    if (reason.value.trim()) body.reason = reason.value.trim();
    const result = await post('/api/v1/skills/' + encodeURIComponent(skill.id) + '/promote', body);
    if (result.outcome !== 'approved') {
      const gates = result.eligibility || {};
      const names = { skill_test: t('no pasa la comprobación'), privacy: t('tiene datos sensibles'), conflicts: t('hay conflictos sin decidir'), evidence: t('faltan pruebas de uso'), approval: t('falta una aprobación') };
      const missing = Object.keys(names).filter(function (key) { return gates[key] && !gates[key].ok; }).map(function (key) { return names[key]; });
      throw new Error(t('Aún no se puede aprobar: {why}.', { why: missing.join(', ') || String(result.outcome) }));
    }
    toast(t('Skill aprobada'));
    await afterChange();
    return true;
  } });
}
function retireForm(skill) {
  const archive = check(t('Archivarla también'), false);
  const reason = input({});
  openDrawer({ title: t('Retirar "{name}"', { name: skill.name }), submit: t('Retirar la skill'), danger: true, content: [el('p', { class: 'quiet', text: t('Los agentes dejan de usarla. Se conserva con todo su historial.') }), field(t('Motivo'), reason), archive], onSubmit: async function () {
    const body = { archive: archive.isOn() };
    if (reason.value.trim()) body.reason = reason.value.trim();
    await post('/api/v1/skills/' + encodeURIComponent(skill.id) + '/deprecate', body);
    toast(t('Skill retirada'));
    await afterChange();
    return true;
  } });
}

const TREE_FIELDS = { why: msg('Por qué'), trigger: msg('Cuándo'), steps: msg('Pasos'), checks: msg('Comprobaciones'), details: msg('Detalles') };
const TREE_BANDS = { strong: msg('Fuerte'), medium: msg('Media'), weak: msg('Débil') };
const TREE_FIELD_STATES = { fresh: msg('Al día'), aging: msg('Envejeciendo'), expired: msg('Caducado') };
const TREE_ACTIONS = {
  approve_draft: msg('Aprobar o promocionar el borrador'),
  refresh_field: msg('Refrescar el campo {field}'),
  report_outcome: msg('Usarla y registrar un resultado'),
  review_retirement: msg('Revisar si retirarla'),
  none: msg('Nada pendiente')
};
const TREE_RETIRE = {
  deprecated_or_archived: msg('Está retirada o archivada'),
  old_draft: msg('Borrador antiguo'),
  unused: msg('Antigua y sin uso'),
  persistent_needs_refresh: msg('Refresco caducado persistente'),
  low_strength: msg('Fuerza baja con varios resultados')
};
function treeFieldLabel(field) { return TREE_FIELDS[field] ? t(TREE_FIELDS[field]) : String(field || '—'); }
function treeActionLabel(action) {
  if (!action) return t(TREE_ACTIONS.none);
  if (action.action === 'refresh_field') return t(TREE_ACTIONS.refresh_field, { field: treeFieldLabel(action.field) });
  return TREE_ACTIONS[action.action] ? t(TREE_ACTIONS[action.action]) : String(action.action);
}
function treeRetireLabel(code) { return TREE_RETIRE[code] ? t(TREE_RETIRE[code]) : String(code); }
function treeFieldState(block) {
  return { label: TREE_FIELD_STATES[block.state] ? t(TREE_FIELD_STATES[block.state]) : String(block.state || '—'), tone: block.state === 'expired' ? 'hot' : block.state === 'aging' ? 'plain' : 'good' };
}
function treeFieldReason(block) {
  const f = Number(block.freshness || 0).toFixed(2);
  const d = fmtDays(block.days);
  const h = fmtDays(block.half_life_days);
  if (block.state === 'expired') return t('Caducado: frescura {f} tras {d} (vida media {h})', { f: f, d: d, h: h });
  if (block.state === 'aging') return t('Envejeciendo: frescura {f} tras {d} (vida media {h})', { f: f, d: d, h: h });
  return t('Al día: frescura {f} (vida media {h})', { f: f, h: h });
}
function treeSkillNode(skill) {
  const freshness = skill.freshness || {};
  const usage = skill.usage || {};
  const expired = skill.expired_fields || [];
  const candidate = skill.review_candidate || {};
  const band = TREE_BANDS[skill.band] ? t(TREE_BANDS[skill.band]) : String(skill.band || '—');
  const node = row({
    id: skill.id, href: hrefTo('skills', skill.id), title: skill.name, text: skill.summary || '',
    tone: skill.status === 'draft' || skill.needs_refresh ? 'hot' : skill.status === 'approved' ? '' : 'faint',
    meta: [
      statusOf(skill.status),
      t('Versión {n}', { n: skill.version }),
      status(t('Fuerza {n} · {band}', { n: Number(skill.strength || 0).toFixed(2), band: band }), skill.band === 'strong' ? 'good' : skill.band === 'weak' ? 'hot' : 'plain'),
      skill.needs_refresh ? status(t('Por refrescar'), 'hot') : status(t('Al día'), 'good'),
      usage.outcome_count ? t('{n} usos · {a} agentes · {s} sesiones', { n: fmtNumber(usage.outcome_count), a: fmtNumber(usage.positive_actors), s: fmtNumber(usage.positive_sessions) }) : t('Sin usos todavía'),
      candidate.eligible ? status(t('Candidata a retirada'), 'hot') : null
    ]
  });
  const detail = el('div', { class: 'tree-detail' },
    el('p', { class: 'tree-next' }, el('b', { text: t('Siguiente paso') }), ' ', treeActionLabel(skill.recommended_action)),
    expired.length ? el('p', { class: 'quiet', text: t('Campos caducados: {fields}', { fields: expired.map(function (field) { return treeFieldLabel(field); }).join(', ') }) }) : null,
    candidate.eligible ? el('p', { class: 'quiet', text: t('Motivos para revisar la retirada: {reasons}', { reasons: (candidate.reasons || []).map(function (reason) { return treeRetireLabel(reason.code); }).join(', ') }) }) : null,
    (freshness.blocks || []).length ? fold(t('Vigencia por campos'), table([t('Campo'), t('Estado'), { num: t('Días') }, { num: t('Vida media') }], freshness.blocks.map(function (block) {
      const state = treeFieldState(block);
      return [treeFieldLabel(block.block), el('span', null, status(state.label, state.tone), el('small', { class: 'tree-reason', text: treeFieldReason(block) })), fmtDays(block.days), fmtDays(block.half_life_days)];
    }))) : null
  );
  node.appendChild(detail);
  return node;
}
function treeGroupMatches(group, needle, flag, scopeFilter, statusFilter) {
  return {
    project_id: group.project_id, project: group.project,
    scopes: (group.scopes || []).map(function (scopeGroup) {
      const skills = (scopeGroup.skills || []).filter(function (skill) {
        if (needle) {
          const haystack = [skill.name, skill.slug, skill.summary].filter(Boolean).join(' ').toLowerCase();
          if (haystack.indexOf(needle) === -1) return false;
        }
        if (flag === 'refresh' && !skill.needs_refresh) return false;
        if (flag === 'retired' && !(skill.review_candidate && skill.review_candidate.eligible)) return false;
        if (scopeFilter && skill.scope !== scopeFilter) return false;
        if (statusFilter && skill.status !== statusFilter) return false;
        return true;
      });
      return { scope: scopeGroup.scope, skills: skills };
    }).filter(function (scopeGroup) { return scopeGroup.skills.length > 0; })
  };
}
async function viewSkillTree(route, seq) {
  const query = (route.query.get('q') || '').trim();
  const scope = route.query.get('scope') || '';
  const statusFilter = route.query.get('status') || '';
  const flag = route.query.get('flag') || '';
  const search = input({ type: 'search', class: 'input search', value: query, placeholder: t('Buscar en el árbol de skills'), 'aria-label': t('Buscar en el árbol de skills') });
  const tools = el('div', { class: 'list-tools' },
    el('form', { role: 'search', on: { submit: function (ev) { ev.preventDefault(); setQuery({ q: search.value.trim() }); }, search: function () { if (!search.value && query) setQuery({ q: '' }); } } }, icon('search'), search),
    select([['', t('Cualquier ámbito')]].concat(choices(SCOPES)), scope, function (value) { setQuery({ scope: value }); }, { 'aria-label': t('Ámbito') }),
    select([['', t('Cualquier estado')], ['draft', t('Borradores')], ['approved', t('Aprobadas')], ['deprecated', t('Retiradas')], ['archived', t('Archivadas')]], statusFilter, function (value) { setQuery({ status: value }); }, { 'aria-label': t('Estado') }),
    select([['', t('Todo')], ['refresh', t('Por refrescar')], ['retired', t('Candidatas a retirada')]], flag, function (value) { setQuery({ flag: value }); }, { 'aria-label': t('Filtro') })
  );
  const data = await api('/api/v1/skills/tree' + buildQuery(scoped({ scopes: scope, statuses: statusFilter })));
  const criteria = data.criteria || {};
  const totals = data.totals || {};
  const needle = query.toLowerCase();
  const groups = (data.groups || []).map(function (group) { return treeGroupMatches(group, needle, flag, scope, statusFilter); }).filter(function (group) { return group.scopes.length > 0; });
  const shown = groups.reduce(function (sum, group) { return sum + group.scopes.reduce(function (inner, scopeGroup) { return inner + scopeGroup.skills.length; }, 0); }, 0);
  const summary = el('div', { class: 'tree-summary' },
    el('p', { class: 'quiet', text: t('Solo lectura: señala qué necesita atención. No aprueba, archiva ni borra nada por su cuenta.') }),
    el('div', { class: 'meta' },
      status(t('{n} skills', { n: fmtNumber(totals.skills) }), 'plain'),
      status(t('{n} por refrescar', { n: fmtNumber(totals.needs_refresh) }), totals.needs_refresh ? 'hot' : 'plain'),
      status(t('{n} campos caducados', { n: fmtNumber(totals.expired_fields) }), totals.expired_fields ? 'hot' : 'plain'),
      status(t('{n} candidatas a retirada', { n: fmtNumber(totals.review_candidates) }), totals.review_candidates ? 'hot' : 'plain'),
      query || flag || scope || statusFilter ? t('Mostrando {n}', { n: fmtNumber(shown) }) : null
    )
  );
  const criteriaRows = [
    t('Fuerza fuerte desde {n}', { n: String(criteria.bands ? criteria.bands.strong_min : 1.2) }),
    t('Fuerza media desde {n}', { n: String(criteria.bands ? criteria.bands.medium_min : 0.7) }),
    t('Borrador antiguo: {n} días o más', { n: String(criteria.retirement && criteria.retirement.old_draft ? criteria.retirement.old_draft.days : 30) }),
    t('Aprobada sin uso: {n} días o más', { n: String(criteria.retirement && criteria.retirement.unused ? criteria.retirement.unused.days : 90) }),
    t('Refresco persistente: frescura menor que {n}', { n: String(criteria.retirement && criteria.retirement.persistent_needs_refresh ? criteria.retirement.persistent_needs_refresh.below : 0.25) }),
    t('Fuerza baja: menos de {n} con {m} resultados o más', { n: String(criteria.retirement && criteria.retirement.low_strength ? criteria.retirement.low_strength.below : 0.7), m: String(criteria.retirement && criteria.retirement.low_strength ? criteria.retirement.low_strength.min_outcomes : 3) }),
    t('Retirada o archivada siempre es candidata a revisión')
  ];
  const body = groups.length ? el('div', { class: 'tree', role: 'list', 'aria-label': t('Árbol de skills') }, groups.map(function (group) {
    const projectTitle = group.project || t('Sin proyecto');
    const headingId = 'tree-p-' + (group.project_id || 'global');
    return el('section', { class: 'tree-project', 'aria-labelledby': headingId }, el('h2', { id: headingId, text: projectTitle }),
      el('div', { class: 'tree-scopes' }, group.scopes.map(function (scopeGroup) {
        return el('section', { class: 'tree-scope' }, el('h3', null, scopeLabel(scopeGroup.scope), el('span', { class: 'count', text: fmtNumber(scopeGroup.skills.length) })),
          el('div', { class: 'rows' }, scopeGroup.skills.map(treeSkillNode)));
      })));
  })) : blank(t('No hay skills que mostrar'), query || flag || scope || statusFilter ? t('Quita algún filtro para ver más.') : t('Cuando crees o importes skills, aquí verás su salud y qué conviene hacer con cada una.'));
  paint(seq, [pageHead(), el('div', { class: 'reading tree-view' }, tools, summary,
    fold(t('Criterios de salud y retirada'), el('ul', { class: 'plain' }, criteriaRows.map(function (line) { return el('li', { text: line }); }))),
    body)]);
}

async function viewContexts(route, seq) {
  let contexts = [];
  await splitView(seq, {
    listLabel: t('Lista de contextos'), detailLabel: t('Contexto'), actions: canWrite() ? [button(t('Nuevo contexto'), function () { contextForm(null); }, { icon: 'plus', kind: 'primary' })] : [],
    blank: blank(t('Cuéntale a los agentes cómo es tu proyecto'), t('Objetivos, costumbres y límites que leerán siempre antes de empezar.')),
    list: async function () {
      contexts = (await api('/api/v1/contexts' + buildQuery(scoped({})))).contexts || [];
      return { first: contexts[0] ? contexts[0].id : '', nodes: [contexts.length ? rows(contexts.map(function (item) { return row({ id: item.id, href: hrefKeep('contexts', item.id), title: item.name, tone: item.status === 'draft' ? 'hot' : '', meta: [item.project || t('Todo el espacio'), item.status === 'approved' ? null : statusOf(item.status), timeNode(item.updated_at)] }); })) : blank(t('Ningún contexto todavía'), '')] };
    },
    detail: async function (id) {
      if (!contexts.length) contexts = (await api('/api/v1/contexts' + buildQuery(scoped({})))).contexts || [];
      const item = contexts.find(function (entry) { return entry.id === id; });
      if (!item) return [blank(t('Este contexto ya no existe'), '', linkButton(t('Volver a la lista'), '#/contexts'))];
      const part = function (title, values) { return values && values.length ? [el('h3', { text: title }), el('ul', null, values.map(function (value) { return el('li', null, inline(value)); }))] : null; };
      return [el('header', { class: 'doc-head' }, el('p', { class: 'kicker' }, item.project || t('Todo el espacio'), ' · ', t('Versión {n}', { n: item.version }), ' · ', timeNode(item.updated_at)), el('h2', { class: 'doc-title', text: item.name }),
        el('div', { class: 'doc-bar' }, meta(statusOf(item.status), scopeLabel(item.scope)), el('div', { class: 'doc-actions' }, canWrite() ? button(t('Editar'), function () { contextForm(item); }) : null, moreMenu([item.project ? { label: t('Ver historial'), run: function () { contextHistory(item).catch(toastError); } } : null, { label: t('Copiar el identificador'), run: function () { copy(item.id); } }, canApprove() ? { label: t('Eliminar'), danger: true, run: async function () {
          const reason = input({});
          if (!(await confirmBox({ title: t('¿Eliminar este contexto?'), message: t('Los agentes dejarán de leerlo. El registro se conserva.'), body: field(t('Motivo'), reason), confirm: t('Eliminar'), danger: true }))) return;
          try { await api('/api/v1/contexts/' + encodeURIComponent(item.id), { method: 'DELETE', body: reason.value.trim() ? { reason: reason.value.trim() } : {} }); toast(t('Contexto eliminado')); history.replaceState(null, '', '#/contexts'); await afterChange(); } catch (err) { toastError(err); }
        } } : null])))),
        item.status === 'draft' ? notice(t('Es un borrador: los agentes no lo leen hasta que alguien lo apruebe.'), 'warn', canApprove() ? linkButton(t('Ir a la bandeja'), hrefTo('inbox', '', { queue: 'approvals' })) : null) : null,
        el('div', { class: 'prose' }, part(t('Objetivos'), item.goals), part(t('Convenciones'), item.conventions), part(t('Límites'), item.constraints), part(t('Referencias'), item.references))];
    }
  });
}
async function contextHistory(item) {
  const result = await api('/api/v1/contexts/current' + buildQuery({ project: item.project, scope: item.scope, history: 'true', history_limit: 20 }));
  const versions = (result.history && result.history.versions) || [];
  openDrawer({ title: t('Historial'), wide: true, content: [versions.length ? versions.map(function (version) { return rawJson(t('Versión {n}', { n: version.version }) + ' · ' + fmtDate(version.created_at) + (version.reason ? ' · ' + version.reason : ''), version.snapshot); }) : blank(t('Solo hay una versión'), '')] });
}
function contextForm(item) {
  const from = item || {};
  const area = function (values) { const node = textarea({ rows: '4' }); node.value = (values || []).join('\n'); return node; };
  const name = input({ value: from.name || '' });
  const project = projectInput(from.project || defaultProject());
  const scope = select(choices(SCOPES), from.scope || 'project');
  const goals = area(from.goals);
  const conventions = area(from.conventions);
  const constraints = area(from.constraints);
  const references = area(from.references);
  const reason = input({});
  openDrawer({ title: item ? t('Editar contexto') : t('Nuevo contexto'), wide: true, content: [el('p', { class: 'quiet', text: t('Una idea por línea. Lo leerá cada agente que trabaje en el proyecto.') }), formGrid(field(t('Nombre'), name), field(t('Proyecto'), project), wide(field(t('Objetivos'), goals)), wide(field(t('Convenciones'), conventions)), wide(field(t('Límites'), constraints)), wide(field(t('Referencias'), references)), field(t('Ámbito'), scope), field(t('Motivo del cambio'), reason))],
    onSubmit: async function () {
      const body = { scope: scope.value, goals: splitLines(goals.value), conventions: splitLines(conventions.value), constraints: splitLines(constraints.value), references: splitLines(references.value) };
      if (project.value.trim()) body.project = project.value.trim();
      if (name.value.trim()) body.name = name.value.trim();
      if (reason.value.trim()) body.reason = reason.value.trim();
      if (item) body.expected_version = item.version;
      const result = await post('/api/v1/contexts', body);
      toast(result.approval_required ? t('Guardado. Falta que alguien lo apruebe.') : t('Contexto guardado'), result.approval_required ? 'warn' : 'good');
      await afterChange();
      return true;
    } });
}

const RULE_ACTIONS = { apply: msg('Hacerlo'), ask: msg('Preguntar antes'), refresh: msg('Comprobar antes') };
function ruleText(when, then, action) {
  return el('div', { class: 'rule' }, el('p', null, el('b', { text: t('Si') }), ' ', when), el('p', null, el('b', { text: t('Entonces') }), ' ', then), action ? el('p', { class: 'meta' }, status(RULE_ACTIONS[action] ? t(RULE_ACTIONS[action]) : action, action === 'ask' ? 'hot' : 'plain')) : null);
}
async function viewDecisions(route, seq) {
  const tab = route.query.get('tab') || 'rules';
  const filter = route.query.get('status') || '';
  const actions = canWrite() ? [button(t('Nueva regla'), function () { ruleForm(null); }, { icon: 'plus', kind: 'primary' })] : [];
  const switcher = el('div', { class: 'list-tools' }, segmented(t('Reglas'), [['rules', t('Reglas')], ['evaluate', t('Probar una situación')], ['journal', t('Registro')]], tab, function (value) { setQuery({ tab: value, status: '' }); }),
    tab === 'rules' ? select([['', t('Cualquier estado')], ['approved', t('Aprobadas')], ['draft', t('Borradores')], ['deprecated', t('Retiradas')]], filter, function (value) { setQuery({ status: value }); }, { 'aria-label': t('Estado') }) : null);
  let body = null;
  if (tab === 'journal') {
    const events = (await api('/api/v1/decisions/journal?limit=200')).events || [];
    body = events.length ? [el('p', { class: 'quiet', text: t('Guarda qué regla se aplicó, no qué se preguntó.') }), table([t('Cuándo'), t('Resultado'), t('Regla'), t('Situación'), t('Quién')], events.map(function (event) { return [timeNode(event.ts), DECISION_RESULTS[event.outcome] ? t(DECISION_RESULTS[event.outcome]) : event.outcome, event.rule_id ? mono(shortId(event.rule_id)) : '', mono(shortId(event.situation_hash)), mono(shortId(event.actor_id))]; }))] : blank(t('Nadie ha consultado las reglas todavía'), '');
  } else if (tab === 'evaluate') body = evaluateForm(seq);
  else {
    const list = (await api('/api/v1/decision-rules' + buildQuery(scoped({ include_workspace_wide: 'true', status: filter, limit: 200 })))).rules || [];
    body = list.length ? el('ul', { class: 'rules' }, list.map(function (rule) {
      const decide = function (decision, message) { return async function () { await post('/api/v1/decision-rules/' + encodeURIComponent(rule.id) + '/decide', { decision: decision, reason: 'dashboard ' + decision }); toast(message); await afterChange(); }; };
      return el('li', { class: rule.status === 'draft' ? 'rule-hot' : rule.status === 'deprecated' ? 'rule-faint' : null }, ruleText(rule.if_text, rule.then_text, rule.action), el('div', { class: 'doc-bar' }, meta(rule.status === 'approved' ? null : statusOf(rule.status), rule.project || t('Todo el espacio'), t('Prioridad {n}', { n: rule.priority }), (rule.if_tags || []).map(function (tag) { return tag; }).join(', '), rule.skill_id ? entityLink('skill', rule.skill_id) : null, rule.reason),
        el('div', { class: 'doc-actions' }, canApprove() && rule.status === 'draft' ? busyButton(t('Aprobar'), decide('approve', t('Regla aprobada')), { small: true, kind: 'primary' }) : null, canWrite() ? button(t('Editar'), function () { ruleForm(rule); }, { small: true }) : null, moreMenu([{ label: t('Copiar el identificador'), run: function () { copy(rule.id); } }, canApprove() && rule.status !== 'deprecated' ? { label: t('Retirar la regla'), danger: true, run: async function () { if (await confirmBox({ title: t('¿Retirar esta regla?'), message: t('Los agentes dejarán de tenerla en cuenta.'), confirm: t('Retirar'), danger: true })) decide('deprecate', t('Regla retirada'))().catch(toastError); } } : null]))));
    })) : blank(filter ? t('Nada con ese estado') : t('Todavía no hay reglas'), t('Escribe tu criterio una vez (si pasa esto, haz aquello) y tus agentes dejarán de preguntártelo.'), canWrite() ? button(t('Nueva regla'), function () { ruleForm(null); }, { kind: 'primary' }) : null);
  }
  paint(seq, [pageHead(actions), el('div', { class: 'reading' }, switcher, body)]);
}
const DECISION_RESULTS = { applied: msg('Hacerlo'), ask: msg('Preguntar antes'), refresh: msg('Comprobar antes'), no_match: msg('Ninguna regla encaja'), tie: msg('Dos reglas se contradicen') };
function evaluateForm(seq) {
  const situation = textarea({ rows: '3', placeholder: t('Por ejemplo: el usuario pide publicar la versión') });
  const tags = input({});
  const project = projectInput(state.project);
  const output = el('div', { 'aria-live': 'polite' });
  return el('form', { class: 'stack', on: { submit: async function (ev) {
    ev.preventDefault();
    const body = { situation: situation.value.trim(), tags: splitCsv(tags.value) };
    if (project.value.trim()) body.project = project.value.trim();
    try {
      const result = await post('/api/v1/decisions/evaluate', body);
      if (!isCurrent(seq)) return;
      put(output, el('article', { class: 'paper enter' }, el('h3', { text: DECISION_RESULTS[result.outcome] ? t(DECISION_RESULTS[result.outcome]) : String(result.outcome) }), result.reason && String(result.reason).indexOf(' ') !== -1 ? el('p', { text: result.reason }) : null, result.question ? notice(result.question, 'warn') : null, result.rule ? ruleText(result.rule.if_text, result.rule.then_text, '') : null,
        result.skill ? row({ href: hrefTo('skills', result.skill.id), title: result.skill.name, meta: [t('Skill sugerida')] }) : null, (result.suggestions || []).length ? el('ul', { class: 'plain' }, result.suggestions.map(function (item) { return el('li', { text: item }); })) : null, (result.warnings || []).map(function (item) { return notice(item, 'warn'); }),
        fold(t('Ficha técnica'), facts([[t('Confianza'), Number(result.confidence || 0).toFixed(2)], [t('Reglas que encajan'), fmtNumber((result.candidates || []).length)], [t('Registro'), result.journal_id ? mono(result.journal_id) : null], [t('Huella'), mono(result.situation_hash || '—')]]))));
    } catch (err) { put(output, errorBox(err)); }
  } } }, el('p', { class: 'quiet', text: t('Comprueba qué haría un agente. Solo cuentan las reglas aprobadas.') }), field(t('Situación'), situation), formGrid(field(t('Etiquetas'), tags, t('Separadas por comas')), field(t('Proyecto'), project)), canWrite() ? el('div', null, el('button', { type: 'submit', class: 'btn btn-primary', text: t('Probar') })) : notice(t('Tu rol no puede probar reglas.')), output);
}
function ruleForm(rule) {
  const when = textarea({ rows: '3', required: true, placeholder: t('pasa esto') });
  const then = textarea({ rows: '3', required: true, placeholder: t('haz aquello') });
  when.value = rule ? rule.if_text : '';
  then.value = rule ? rule.then_text : '';
  const action = select(choices(RULE_ACTIONS), rule ? rule.action : 'apply');
  const tags = input({ value: rule ? (rule.if_tags || []).join(', ') : '' });
  const priority = input({ type: 'number', value: rule ? String(rule.priority) : '0' });
  const skill = input({ value: rule && rule.skill_id ? rule.skill_id : '', placeholder: 'skl_…' });
  const project = projectInput(state.project);
  const reason = input({});
  openDrawer({ title: rule ? t('Editar regla') : t('Nueva regla'), content: [formGrid(wide(field(t('Si'), when)), wide(field(t('Entonces'), then)), field(t('El agente debe'), action), rule ? field(t('Motivo del cambio'), reason) : field(t('Proyecto'), project, t('Vacío: todos')), wide(el('details', { class: 'fold' }, el('summary', { text: t('Más opciones') }), el('div', { class: 'fold-body form' }, field(t('Etiquetas'), tags, t('Separadas por comas')), field(t('Prioridad'), priority, t('Gana la más alta')), field(t('Skill relacionada'), skill))))), el('p', { class: 'quiet', text: t('Nace como borrador. No cuenta hasta que un propietario o aprobador la aprueba.') })],
    onSubmit: async function () {
      const number = Number(priority.value);
      const body = { if_text: when.value.trim(), then_text: then.value.trim(), if_tags: splitCsv(tags.value), action: action.value, priority: Number.isFinite(number) ? Math.round(number) : 0 };
      if (reason.value.trim()) body.reason = reason.value.trim();
      let result;
      if (rule) result = await api('/api/v1/decision-rules/' + encodeURIComponent(rule.id), { method: 'PATCH', body: Object.assign(body, { expected_updated_at: rule.updated_at, skill_id: skill.value.trim() || null }) });
      else {
        if (skill.value.trim()) body.skill_id = skill.value.trim();
        if (project.value.trim()) body.project = project.value.trim();
        result = await post('/api/v1/decision-rules', body);
      }
      toast(result.approval_required ? t('Guardada. Falta que alguien la apruebe.') : t('Regla guardada'), result.approval_required ? 'warn' : 'good');
      await afterChange();
      return true;
    } });
}
`;
