export const JS_VIEWS_MEMORY = `
const TYPE_LABELS = {
  decision: 'Decisión', architecture: 'Arquitectura', bugfix: 'Bugfix', discovery: 'Descubrimiento',
  pattern: 'Patrón', config: 'Configuración', preference: 'Preferencia', learning: 'Aprendizaje',
  policy: 'Política', session_summary: 'Resumen de sesión', handoff: 'Handoff'
};
const SCOPE_LABELS = { private: 'Privado', project: 'Proyecto', team: 'Equipo', global: 'Global' };
const STATUS_LABELS = { draft: 'Borrador', approved: 'Aprobado', archived: 'Archivado' };
const TRUST_LABELS = { untrusted_data: 'Dato no confiable', trusted: 'Confiable', untrusted: 'No confiable', unknown: 'Desconocida' };
const FRESHNESS_LABELS = { all: 'Todas', fresh: 'Frescas', needs_review: 'Revisar' };
function typeLabel(v) { return t(TYPE_LABELS[v] || v || '—'); }
function scopeLabel(v) { return t(SCOPE_LABELS[v] || v || '—'); }
function statusLabel(v) { return t(STATUS_LABELS[v] || v || '—'); }
function trustLabel(v) { return t(TRUST_LABELS[v] || v || '—'); }
function observationHref(id) { return '#/observations/' + encodeURIComponent(id); }
function sessionHref(id) { return '#/sessions/' + encodeURIComponent(id); }
function skillHref(id) { return '#/skills/' + encodeURIComponent(id); }
function typeOptions() { return [{ value: '', label: 'Todos' }].concat(Object.keys(TYPE_LABELS).map(function (k) { return { value: k, label: TYPE_LABELS[k] }; })); }
function scopeOptions() { return [{ value: '', label: 'Todos' }].concat(Object.keys(SCOPE_LABELS).map(function (k) { return { value: k, label: SCOPE_LABELS[k] }; })); }
function statusOptions() { return [{ value: '', label: 'Todos' }].concat(Object.keys(STATUS_LABELS).map(function (k) { return { value: k, label: STATUS_LABELS[k] }; })); }
function kpiCard(opts) {
  const cls = 'card kpi' + (opts.tone ? ' ' + opts.tone : '') + (opts.onClick ? ' clickable' : '');
  const node = el(opts.onClick ? 'button' : 'div', { class: cls, type: opts.onClick ? 'button' : undefined, on: opts.onClick ? { click: opts.onClick } : undefined });
  node.appendChild(el('span', { class: 'kpi-label' }, opts.icon ? el('span', { 'aria-hidden': 'true', text: opts.icon }) : null, t(opts.label)));
  node.appendChild(el('span', { class: 'kpi-value', text: opts.value }));
  if (opts.meta && opts.meta.length) node.appendChild(el('span', { class: 'kpi-meta' }, opts.meta.map(function (item) { return item instanceof Node ? item : el('span', { text: String(item) }); })));
  return node;
}
function obsBadges(obs, extra) {
  const items = [
    badge(typeLabel(obs.type), 'accent'),
    badge(scopeLabel(obs.scope), obs.scope === 'private' ? 'terra' : 'muted'),
    badge(statusLabel(obs.status), statusTone(obs.status))
  ];
  if (obs.freshness_state === 'needs_review') items.push(badge(t('Revisar'), 'warn'));
  if (obs.pinned) items.push(badge(t('Fijado'), 'info'));
  if (obs.injection && obs.injection.suspicious) items.push(badge(t('Inyección sospechosa'), 'bad'));
  if (extra) items.push(extra);
  return badgeRow(items);
}
function obsRow(obs, opts) {
  const o = opts || {};
  const meta = [];
  meta.push(el('span', { text: obs.project || '—' }));
  if (obs.revision !== undefined) meta.push(el('span', { text: t('Rev.') + ' ' + obs.revision }));
  if (obs.updated_at) meta.push(el('span', { text: t('Actualizado') + ': ' + fmtDate(obs.updated_at) }));
  if (o.searchItem && o.searchItem.match) meta.push(badge(o.searchItem.match === 'complete' ? t('Coincidencia completa') : t('Coincidencia parcial'), o.searchItem.match === 'complete' ? 'ok' : 'warn'));
  if (o.searchItem && typeof o.searchItem.score === 'number') meta.push(el('span', { class: 'mono', text: 'score ' + o.searchItem.score.toFixed(3) }));
  const tags = obs.tags && obs.tags.length ? el('div', { class: 'row' }, obs.tags.map(function (tag) { return tagLink(tag); })) : null;
  const annotations = o.searchItem && o.searchItem.annotations ? o.searchItem.annotations : null;
  let annNode = null;
  if (annotations) {
    const bits = [];
    if (annotations.conflict) bits.push(badge(t('Conflicto con') + ' ' + shortId(annotations.conflict), 'bad'));
    if (annotations.conflicts && annotations.conflicts.length) bits.push(badge(t('Conflictos') + ': ' + annotations.conflicts.length, 'bad'));
    if (annotations.superseded_by && annotations.superseded_by.length) bits.push(badge(t('Reemplazada por') + ' ' + shortId(annotations.superseded_by[0]), 'info'));
    if (annotations.supersedes && annotations.supersedes.length) bits.push(badge(t('Reemplaza') + ': ' + annotations.supersedes.length, 'accent'));
    if (annotations.related && annotations.related.length) bits.push(badge(t('Relacionadas') + ': ' + annotations.related.length, 'muted'));
    if (bits.length) annNode = badgeRow(bits);
  }
  return el('article', { class: 'obs-row' },
    el('div', { class: 'obs-title-row' },
      el('a', { class: 'obs-title', href: observationHref(obs.id), text: obs.title || shortId(obs.id) }),
      el('div', { class: 'list-actions' },
        t('ID') && el('span', { class: 'mono tiny faint', text: shortId(obs.id) }),
        copyIdButton(obs.id)
      )
    ),
    el('div', { class: 'obs-meta' }, meta),
    obs.snippet ? el('p', { class: 'snippet', text: obs.snippet }) : null,
    annNode,
    el('div', { class: 'row-between' }, obsBadges(obs), tags)
  );
}

// ── Overview ───────────────────────────────────────────────────────────────
async function viewOverview(route, seq) {
  const daysRaw = Number(route.query.get('days'));
  const days = daysRaw === 7 || daysRaw === 30 || daysRaw === 90 ? daysRaw : 30;
  const data = await api('/api/v1/dashboard/overview' + buildQuery(Object.assign({ days: days }, scopeParams({}))));
  if (!isCurrent(seq)) return;
  updateOverviewCache(data);
  const totals = data.totals || {};
  const queues = data.queues || {};
  const backup = data.backup;
  const activity = data.activity || { series: [], windows: { last_24h: {}, last_7d: {}, last_30d: {} } };
  const projectIsMissing = data.project && data.project.missing;
  const headActions = [
    selectBox([{ value: '7', label: '7 días' }, { value: '30', label: '30 días' }, { value: '90', label: '90 días' }], String(days), function (value) { replaceHashQuery('overview', '', { days: value }); }, { 'aria-label': t('Periodo de actividad'), class: 'select' }),
    button(t('Actualizar'), function () { renderRoute(); })
  ];
  if (canWrite()) headActions.unshift(button(t('Nueva observación'), function () { openNewObservationModal(); }, { kind: 'primary' }));
  const content = [
    pageHead({
      eyebrow: (data.workspace && data.workspace.name ? data.workspace.name : 'MemoriuM') + ' · ' + t(data.local_device_mode ? 'Modo local' : 'Servidor') + ' · v' + data.version + ' · schema v' + data.schema_version,
      title: 'Resumen',
      lede: t('Métricas medidas desde SQLite y el ledger; sin contenido de observaciones. Proyecto') + ': ' + data.project.label + ' · ' + t('Rol') + ': ' + (data.role || 'local'),
      actions: headActions
    })
  ];
  if (projectIsMissing) {
    content.push(noticeBox(t('Proyecto no encontrado') + ': ' + data.project.label + '. ' + t('Elige otro proyecto en la barra superior.'), 'warn'));
  }
  const kpis = [
    kpiCard({ label: 'Observaciones', value: fmtNumber(totals.observations), icon: '▤', meta: [t('Aprobadas') + ': ' + fmtNumber(totals.approved), t('Borradores') + ': ' + fmtNumber(totals.draft), t('Archivadas') + ': ' + fmtNumber(totals.archived)], onClick: function () { navigate('#/observations'); } }),
    kpiCard({ label: 'Revisión pendiente', value: fmtNumber(totals.needs_review), icon: '✓', tone: totals.needs_review > 0 ? 'warn' : '', meta: [t('Borradores') + ': ' + fmtNumber(totals.draft), t('Fijadas') + ': ' + fmtNumber(totals.pinned)], onClick: function () { navigate('#/review'); } }),
    kpiCard({ label: 'Skills', value: fmtNumber(totals.skills), icon: '✦', meta: [t('Aprobadas') + ': ' + fmtNumber(totals.approved_skills), t('Por refrescar') + ': ' + fmtNumber(totals.skills_needs_refresh)], onClick: function () { navigate('#/skills'); } }),
    kpiCard({ label: 'Sesiones', value: fmtNumber(totals.sessions), icon: '◷', meta: [t('Activas') + ': ' + fmtNumber(totals.active_sessions), t('Finalizadas') + ': ' + fmtNumber(totals.finalized_sessions)], onClick: function () { navigate('#/sessions'); } }),
    kpiCard({ label: 'Conflictos', value: fmtNumber(totals.conflicts), icon: '⚡', tone: totals.conflicts_pending > 0 ? 'bad' : '', meta: [t('Pendientes') + ': ' + fmtNumber(totals.conflicts_pending), t('Relaciones') + ': ' + fmtNumber(totals.relations), 'supersedes: ' + fmtNumber(totals.supersedes)], onClick: function () { navigate('#/conflicts'); } })
  ];
  if (queues.approvals_pending !== null && queues.approvals_pending !== undefined) {
    kpis.push(kpiCard({ label: 'Aprobaciones pendientes', value: fmtNumber(queues.approvals_pending), icon: '☑', tone: queues.approvals_pending > 0 ? 'warn' : '', meta: [t('Gobernanza') + ' · ' + t('Owner/approver')], onClick: function () { navigate('#/approvals'); } }));
  }
  if (queues.privacy_pending !== null && queues.privacy_pending !== undefined) {
    kpis.push(kpiCard({ label: 'Privacidad pendiente', value: fmtNumber(queues.privacy_pending), icon: '◉', tone: queues.privacy_pending > 0 ? 'warn' : '', meta: [t('Revisiones de privacidad')], onClick: function () { navigate('#/privacy'); } }));
  }
  if (queues.sync_conflicts_open !== null && queues.sync_conflicts_open !== undefined) {
    kpis.push(kpiCard({ label: 'Conflictos de sync', value: fmtNumber(queues.sync_conflicts_open), icon: '⇄', tone: queues.sync_conflicts_open > 0 ? 'bad' : '', meta: [t('Cola') + ': ' + fmtNumber((queues.sync_queue_pending || 0) + (queues.sync_queue_failed || 0)), t('Fallos') + ': ' + fmtNumber(queues.sync_queue_failed)], onClick: function () { navigate('#/sync'); } }));
  }
  if (backup) {
    kpis.push(kpiCard({ label: 'Backup', value: backup.exists ? (backup.ok ? t('Al día') : t('Caducado')) : t('Sin backup'), icon: '⛁', tone: backup.ok ? 'good' : (backup.exists ? 'warn' : 'warn'), meta: [backup.created_at ? t('Creado') + ': ' + fmtShortDate(backup.created_at) : backup.detail], onClick: function () { navigate('#/system'); } }));
  }
  content.push(el('div', { class: 'grid grid-kpi' }, kpis));

  const windows = activity.windows || {};
  const win = function (key, label) {
    const w = windows[key] || {};
    return el('div', { class: 'window-cell' },
      el('div', { class: 'window-value', text: fmtNumber(w.total) }),
      el('div', { class: 'window-label', text: t(label) }),
      el('div', { class: 'window-sub', text: t('Búsquedas') + ': ' + fmtNumber(w.searches) + ' · ' + t('Guardados') + ': ' + fmtNumber(w.saves) })
    );
  };
  const activityCard = card({
    title: 'Actividad',
    sub: t('Eventos del ledger por día (UTC)') + ' · ' + days + ' ' + t('días'),
    body: el('div', null,
      activityChart(activity.series || []),
      el('div', { class: 'window-row' }, win('last_24h', 'Últimas 24 h'), win('last_7d', 'Últimos 7 días'), win('last_30d', 'Últimos 30 días'))
    )
  });

  const queueRows = [
    { label: 'Revisión pendiente', value: (queues.review_due || 0) + (queues.review_drafts || 0), href: '#/review', tone: queues.review_due > 0 ? 'warn' : 'muted' },
    queues.approvals_pending !== null && queues.approvals_pending !== undefined ? { label: 'Aprobaciones pendientes', value: queues.approvals_pending, href: '#/approvals', tone: queues.approvals_pending > 0 ? 'warn' : 'muted' } : null,
    queues.privacy_pending !== null && queues.privacy_pending !== undefined ? { label: 'Privacidad pendiente', value: queues.privacy_pending, href: '#/privacy', tone: queues.privacy_pending > 0 ? 'warn' : 'muted' } : null,
    queues.sync_conflicts_open !== null && queues.sync_conflicts_open !== undefined ? { label: 'Conflictos abiertos', value: queues.sync_conflicts_open, href: '#/sync', tone: queues.sync_conflicts_open > 0 ? 'bad' : 'muted' } : null,
    queues.sync_queue_failed !== null && queues.sync_queue_failed !== undefined && queues.sync_queue_failed > 0 ? { label: 'Fallos en cola offline', value: queues.sync_queue_failed, href: '#/sync', tone: 'bad' } : null,
    queues.prompts !== null && queues.prompts !== undefined ? { label: 'Prompts almacenados', value: queues.prompts, href: '#/prompts', tone: 'muted' } : null
  ].filter(function (row) { return row !== null; });
  const queueList = el('div', { class: 'list' }, queueRows.map(function (row) {
    return el('a', { class: 'list-item', href: row.href },
      el('span', { class: 'list-title', text: t(row.label) }),
      el('span', { class: 'badge badge-' + row.tone, text: fmtNumber(row.value) })
    );
  }));
  const healthRows = [];
  if (data.queues && data.queues.prompts_policy) {
    healthRows.push(el('div', { class: 'row' },
      badge(t('Prompts') + ': ' + (data.queues.prompts_policy.allowed ? t('permitidos') : t('bloqueados')), data.queues.prompts_policy.allowed ? 'ok' : 'muted'),
      el('span', { class: 'small muted', text: data.queues.prompts_policy.reason || (data.local_device_mode ? t('Política local') : t('Política de workspace')) })
    ));
  }
  if (backup) {
    healthRows.push(el('div', { class: 'notice ' + (backup.ok ? 'ok' : backup.exists ? 'warn' : 'warn') }, t('Backup') + ': ' + backup.detail));
  }
  const queuesCard = card({
    title: 'Colas y salud',
    sub: t('Atención operativa'),
    body: el('div', { class: 'stack' },
      queueList,
      queueRows.length === 0 ? emptyState('◇', 'Sin colas pendientes') : null,
      healthRows.length ? el('div', { class: 'stack-sm' }, healthRows) : null
    )
  });

  const distCard = card({
    title: 'Distribuciones',
    sub: t('Observaciones visibles'),
    body: el('div', { class: 'grid grid-3' },
      el('div', { class: 'stack-sm' }, el('h3', { class: 'small muted', text: t('Por tipo') }), barList((data.observations && data.observations.by_type || []).map(function (r) { return { label: typeLabel(r.type), value: r.count, tone: 'accent' }; }))),
      el('div', { class: 'stack-sm' }, el('h3', { class: 'small muted', text: t('Por ámbito') }), barList((data.observations && data.observations.by_scope || []).map(function (r) { return { label: scopeLabel(r.scope), value: r.count, tone: 'terra' }; }))),
      el('div', { class: 'stack-sm' }, el('h3', { class: 'small muted', text: t('Por estado') }), barList((data.observations && data.observations.by_status || []).map(function (r) { return { label: statusLabel(r.status), value: r.count, tone: r.status === 'approved' ? 'good' : r.status === 'draft' ? 'warn' : 'muted' }; })))
    )
  });

  content.push(el('div', { class: 'grid grid-wide' },
    el('div', { class: 'stack' },
      activityCard,
      distCard,
      card({
        title: 'Temas débiles',
        sub: t('Consultas sin coincidencia recientes (sin contenido)'),
        body: (data.weak_topics && data.weak_topics.length)
          ? barList(data.weak_topics.map(function (w) { return { label: w.reason, value: w.count, tone: 'warn' }; }))
          : emptyState('◇', 'Sin temas débiles', t('No hay consultas sin coincidencia registradas.'))
      })
    ),
    el('div', { class: 'stack' },
      queuesCard,
      card({
        title: 'Proyectos',
        sub: t('Con más observaciones') + ' · ' + fmtNumber(totals.projects),
        actions: link(t('Ver todos'), '#/projects', { kind: 'ghost', small: true }),
        body: (data.projects && data.projects.length)
          ? el('div', { class: 'table-wrap' }, el('table', null,
              el('thead', null, el('tr', null, el('th', { text: t('Proyecto') }), el('th', { class: 'num', text: t('Total') }), el('th', { class: 'num', text: t('Revisar') }))),
              el('tbody', null, data.projects.slice(0, 8).map(function (p) {
                return el('tr', null,
                  el('td', null, el('button', { type: 'button', class: 'btn-link', text: p.project, on: { click: function () { setProject(p.project); navigate('#/observations'); } } })),
                  el('td', { class: 'num', text: fmtNumber(p.total) }),
                  el('td', { class: 'num', text: fmtNumber(p.needs_review) })
                );
              }))
            ))
          : emptyState('◇', 'Sin proyectos')
      }),
      card({
        title: 'Top tags',
        body: (data.top_tags && data.top_tags.length)
          ? el('div', { class: 'chips' }, data.top_tags.map(function (item) { return el('a', { class: 'tag', href: '#/observations?' + new URLSearchParams({ tag: item.tag }).toString() }, item.tag, el('span', { class: 'faint', text: ' · ' + item.count })); }))
          : emptyState('◇', 'Sin tags')
      }),
      card({
        title: 'Eventos recientes',
        sub: t('Solo metadatos; sin contenido'),
        body: (data.recent_events && data.recent_events.length)
          ? el('div', { class: 'list' }, data.recent_events.map(function (ev) {
              let entityNode;
              if (ev.entity_type === 'observation' && ev.entity_id) entityNode = el('a', { href: observationHref(ev.entity_id), class: 'list-title', text: t('Observación') + ' ' + shortId(ev.entity_id) });
              else if (ev.entity_type === 'session' && ev.entity_id) entityNode = el('a', { href: sessionHref(ev.entity_id), class: 'list-title', text: t('Sesión') + ' ' + shortId(ev.entity_id) });
              else entityNode = el('span', { class: 'list-title', text: (ev.entity_type || t('Evento')) + ' ' + (ev.entity_id ? shortId(ev.entity_id) : '') });
              return el('div', { class: 'list-item' },
                el('div', { class: 'list-main' }, entityNode, el('div', { class: 'list-meta' }, badge(ev.event_type, 'muted'), el('span', { text: fmtDate(ev.ts) }), ev.project_id ? el('span', { text: ev.project_id }) : null)),
                ev.entity_id && (ev.entity_type === 'observation' || ev.entity_type === 'session') ? copyIdButton(ev.entity_id) : null
              );
            }))
          : emptyState('◇', 'Sin actividad reciente')
      })
    )
  ));

  setView(seq, el('div', { class: 'stack' }, content));
}

// ── Observations list ──────────────────────────────────────────────────────
async function viewObservations(route, seq) {
  const q = route.query.get('q') || '';
  const type = route.query.get('type') || '';
  const scope = route.query.get('scope') || '';
  const status = route.query.get('status') || '';
  const tag = route.query.get('tag') || '';
  const freshness = route.query.get('freshness') || 'all';
  const sort = route.query.get('sort') || 'updated_desc';
  const limit = Number(route.query.get('limit')) || 50;
  const offset = Number(route.query.get('offset')) || 0;

  const listCard = el('div', { class: 'card', id: 'obs-results' }, el('div', { class: 'loading', text: t('Cargando…') }));
  const headActions = [];
  if (canWrite()) headActions.push(button(t('Nueva observación'), function () { openNewObservationModal(); }, { kind: 'primary' }));
  const searchInput = input({ type: 'search', value: q, placeholder: t('Buscar observaciones…'), 'data-search-focus': '1', 'aria-label': t('Buscar observaciones…') });
  const searchForm = el('form', { class: 'toolbar', role: 'search', on: { submit: function (ev) { ev.preventDefault(); applyFilters({ q: searchInput.value.trim(), offset: 0 }); } } },
    searchInput,
    el('button', { type: 'submit', class: 'btn btn-primary' }, t('Buscar')),
    q ? button(t('Limpiar'), function () { applyFilters({ q: '', offset: 0 }); }, { kind: 'ghost' }) : null
  );
  function applyFilters(patch) {
    const next = { q: q, type: type, scope: scope, status: status, tag: tag, freshness: freshness === 'all' ? '' : freshness, sort: sort === 'updated_desc' ? '' : sort, limit: limit === 50 ? '' : limit, offset: offset || '' };
    const keys = Object.keys(patch);
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      next[key] = patch[key] === 0 || patch[key] === '' || patch[key] === null || patch[key] === undefined ? '' : patch[key];
    }
    replaceHashQuery('observations', '', next);
  }
  const filters = el('div', { class: 'filters' },
    field('Tipo', selectBox(typeOptions(), type, function (v) { applyFilters({ type: v, offset: 0 }); })),
    field('Ámbito', selectBox(scopeOptions(), scope, function (v) { applyFilters({ scope: v, offset: 0 }); })),
    field('Estado', selectBox(statusOptions(), status, function (v) { applyFilters({ status: v, offset: 0 }); })),
    field('Frescura', selectBox([{ value: 'all', label: 'Todas' }, { value: 'fresh', label: 'Frescas' }, { value: 'needs_review', label: 'Revisar' }], freshness, function (v) { applyFilters({ freshness: v, offset: 0 }); })),
    field('Tag', input({ type: 'text', value: tag, placeholder: 'tag', on: { change: function (ev) { applyFilters({ tag: ev.target.value.trim(), offset: 0 }); }, keydown: function (ev) { if (ev.key === 'Enter') applyFilters({ tag: ev.target.value.trim(), offset: 0 }); } } })),
    field('Orden', selectBox([
      { value: 'updated_desc', label: 'Actualizadas recientes' }, { value: 'created_desc', label: 'Creadas recientes' },
      { value: 'created_asc', label: 'Creadas antiguas' }, { value: 'title_asc', label: 'Título A-Z' },
      { value: 'pinned_updated_desc', label: 'Fijadas primero' }, { value: 'review_due_asc', label: 'Revisión próxima' }
    ], sort, function (v) { applyFilters({ sort: v === 'updated_desc' ? '' : v, offset: 0 }); })),
    field('Límite', selectBox([{ value: '25', label: '25' }, { value: '50', label: '50' }, { value: '100', label: '100' }, { value: '200', label: '200' }], String(limit), function (v) { applyFilters({ limit: v === '50' ? '' : v, offset: 0 }); }))
  );
  const title = q ? t('Búsqueda') + ': ' + q : t('Observaciones');
  const content = [
    pageHead({
      eyebrow: state.project ? t('Proyecto') + ': ' + state.project : t('Todos los proyectos'),
      title: title,
      lede: q ? t('Búsqueda léxica/híbrida real con honestidad de no-match y anotaciones de relaciones.') : t('Explora, filtra y cura observaciones; los borradores y el ámbito privado respetan la política del workspace.'),
      actions: headActions
    }),
    el('div', { class: 'card card-tight stack' }, searchForm, filters),
    listCard
  ];
  setView(seq, el('div', { class: 'stack' }, content));

  try {
    let rows = [];
    let total = 0;
    let banner = null;
    if (q) {
      const scopes = scope ? [scope] : undefined;
      const statuses = status ? [status] : undefined;
      const body = Object.assign({
        query: q,
        all_projects: !state.project && !state.projectScoped,
        mode: 'default',
        limit: limit
      }, state.project ? { project: state.project } : {},
        type ? { type: type } : {}, statuses ? { statuses: statuses } : {}, scopes ? { scopes: scopes } : {});
      const result = await api('/api/v1/search', { method: 'POST', body: body });
      if (!isCurrent(seq)) return;
      let results = result.results || [];
      if (tag) results = results.filter(function (item) { return (item.tags || []).indexOf(tag) !== -1; });
      if (freshness && freshness !== 'all') results = results.filter(function (item) { return item.freshness_state === freshness; });
      rows = results;
      total = results.length;
      const bits = [badge(t('Modo') + ': ' + (result.embedding_mode || 'lexical') + (result.hybrid_used ? ' (hybrid)' : ''), result.hybrid_used ? 'accent' : 'muted'), badge(t('Coincidencias') + ': ' + fmtNumber(total), total > 0 ? 'ok' : 'muted')];
      bits.push(el('span', { class: 'small muted', text: t('Límite') + ': ' + fmtNumber(result.limit) }));
      banner = el('div', { class: 'stack-sm' },
        el('div', { class: 'row' }, bits),
        result.no_match ? noticeBox(t('Sin coincidencias honestas:') + ' ' + (result.reason || t('no se encontró evidencia suficiente y no se inventó nada.')) + (result.suggested_queries && result.suggested_queries.length ? ' ' + t('Sugerencias') + ': ' + result.suggested_queries.join(', ') : ''), 'warn') : null,
        result.warnings && result.warnings.length ? noticeBox(result.warnings.map(function (w) { return w.message || w.code || String(w); }).join(' · '), 'info') : null
      );
    } else {
      const params = scopeParams({
        type: type || undefined, scopes: scope || undefined, statuses: status || undefined,
        tag: tag || undefined, freshness: freshness || 'all', sort: sort || 'updated_desc', limit: limit, offset: offset
      });
      const result = await api('/api/v1/dashboard/observations' + buildQuery(params));
      if (!isCurrent(seq)) return;
      rows = result.observations || [];
      total = result.total || 0;
    }
    if (!isCurrent(seq)) return;
    const headInfo = el('div', { class: 'pager' },
      el('span', { class: 'small muted', text: t('Mostrando') + ' ' + fmtNumber(rows.length ? offset + 1 : 0) + '–' + fmtNumber(offset + rows.length) + ' ' + t('de') + ' ' + fmtNumber(total) }),
      !q && total > limit ? el('div', { class: 'pagination' },
        button(t('Anterior'), function () { applyFilters({ offset: Math.max(0, offset - limit) }); }, { small: true, disabled: offset <= 0 }),
        el('span', { class: 'small muted', text: fmtNumber(Math.floor(offset / limit) + 1) + ' / ' + fmtNumber(Math.max(1, Math.ceil(total / limit))) }),
        button(t('Siguiente'), function () { applyFilters({ offset: offset + limit }); }, { small: true, disabled: offset + limit >= total })
      ) : null
    );
    const list = rows.length === 0
      ? emptyState(q ? '⌕' : '▤', q ? 'Sin resultados' : 'Sin observaciones', q ? t('Prueba otra consulta o quita filtros.') : (canWrite() ? t('Crea la primera observación para empezar.') : t('No hay observaciones visibles para tu rol y ámbito.')), canWrite() && !q ? button(t('Nueva observación'), function () { openNewObservationModal(); }, { kind: 'primary' }) : null)
      : el('div', null, rows.map(function (obs) { return obsRow(obs, { searchItem: q ? obs : null }); }));
    clear(listCard);
    if (banner) listCard.appendChild(el('div', { class: 'stack-sm' }, banner));
    listCard.appendChild(headInfo);
    listCard.appendChild(list);
  } catch (err) {
    if (!isCurrent(seq)) return;
    if (err && err.status === 401) return;
    setChildren(listCard, el('div', { class: 'stack' }, errorBox(err, function () { renderRoute(); })));
  }
}

// ── Observation creation / edition / deletion ──────────────────────────────
function projectInput(defaultValue) {
  const listId = 'project-suggestions';
  let datalist = byId(listId);
  if (!datalist) {
    datalist = el('datalist', { id: listId });
    document.body.appendChild(datalist);
  }
  clear(datalist);
  for (let i = 0; i < state.projects.length; i += 1) datalist.appendChild(el('option', { value: state.projects[i].name }));
  return input({ type: 'text', value: defaultValue || state.project || '', list: listId, placeholder: t('Nombre del proyecto'), autocomplete: 'off' });
}
function observationForm(obs, opts) {
  const isEdit = !!obs;
  const titleInput = input({ type: 'text', value: obs ? obs.title : '', placeholder: t('Título claro y verificable'), maxlength: '20000' });
  const contentInput = textarea({ rows: '10', placeholder: t('Contenido: hechos, decisión, pasos…'), maxlength: '4000000' });
  contentInput.value = obs ? obs.content : '';
  const typeSelect = selectBox(typeOptions().slice(1), obs ? obs.type : 'discovery', null);
  const scopeSelect = selectBox(Object.keys(SCOPE_LABELS).map(function (k) { return { value: k, label: SCOPE_LABELS[k] }; }), obs ? obs.scope : 'project', null);
  const projectField = isEdit ? null : projectInput(obs && obs.project ? obs.project : (state.project || (state.projects[0] ? state.projects[0].name : 'general')));
  const topicInput = input({ type: 'text', value: obs && obs.topic_key ? obs.topic_key : '', placeholder: t('opcional: tema/estable'), autocomplete: 'off' });
  const tagsInput = input({ type: 'text', value: obs && obs.tags ? obs.tags.join(', ') : '', placeholder: t('tag1, tag2'), autocomplete: 'off' });
  const reasonInput = isEdit ? input({ type: 'text', placeholder: t('Motivo del cambio'), autocomplete: 'off' }) : null;
  const body = el('div', { class: 'form-grid' },
    el('div', { class: 'span-all' }, field('Título', titleInput)),
    el('div', { class: 'span-all' }, field('Contenido', contentInput)),
    field('Tipo', typeSelect),
    field('Ámbito', scopeSelect),
    isEdit ? field('Proyecto', el('div', { class: 'small muted', text: obs.project || '—' })) : field('Proyecto', projectField),
    field('Topic key', topicInput, t('Se normaliza a minúsculas con guiones')),
    field('Tags', tagsInput, t('Separados por comas')),
    isEdit ? field('Motivo', reasonInput) : null
  );
  openEditor({
    title: isEdit ? 'Editar observación' : 'Nueva observación',
    content: [body],
    submitLabel: isEdit ? 'Guardar cambios' : 'Guardar',
    onOpen: function (ctx) {
      titleInput.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && !ev.ctrlKey && !ev.metaKey) { ev.preventDefault(); ctx.submit.click(); } });
    },
    onSubmit: async function () {
      const payload = {
        title: titleInput.value.trim(),
        content: contentInput.value,
        type: typeSelect.value,
        scope: scopeSelect.value,
        tags: splitCsv(tagsInput.value)
      };
      if (!isEdit && projectField && projectField.value.trim()) payload.project = projectField.value.trim();
      if (topicInput.value.trim()) payload.topic_key = topicInput.value.trim();
      if (isEdit) {
        payload.expected_revision = obs.revision;
        if (reasonInput.value.trim()) payload.reason = reasonInput.value.trim();
        else payload.reason = 'dashboard edit';
        if (!topicInput.value.trim()) payload.clear_topic_key = true;
        const result = await api('/api/v1/observations/' + encodeURIComponent(obs.id), { method: 'PATCH', body: payload });
        showToast(t('Observación actualizada') + ' · ' + t('Rev.') + ' ' + result.observation.revision, 'ok');
        renderRoute();
        return true;
      }
      delete payload.expected_revision;
      const result = await api('/api/v1/observations', { method: 'POST', body: payload });
      const outcome = result.outcome || 'created';
      showToast(t('Observación') + ' ' + t(outcome === 'deduplicated' ? 'deduplicada' : outcome === 'updated' ? 'actualizada' : 'creada') + ' · ' + shortId(result.observation.id), 'ok');
      if (outcome === 'deduplicated' && result.duplicate_of) navigate(observationHref(result.duplicate_of));
      else navigate(observationHref(result.observation.id));
      return true;
    }
  });
}
function openNewObservationModal() {
  if (!canWrite()) { showToast(t('Permisos insuficientes para esta acción.'), 'warn'); return; }
  observationForm(null, {});
}
function openObservationEditModal(obs) {
  observationForm(obs, {});
}

// ── Observation detail ─────────────────────────────────────────────────────
async function viewObservationDetail(route, seq) {
  const id = route.id;
  const data = await api('/api/v1/observations/' + encodeURIComponent(id) + '?history=true&history_limit=25');
  if (!isCurrent(seq)) return;
  const obs = data.observation;
  const history = data.history;
  const relations = data.relations || [];
  const actions = [
    link(t('Volver'), '#/observations', { kind: 'ghost' }),
    copyIdButton(obs.id),
    button(t('Actualizar'), function () { renderRoute(); })
  ];
  if (canWrite()) actions.push(button(obs.pinned ? t('Desfijar') : t('Fijar'), async function () {
    try { await api('/api/v1/observations/' + encodeURIComponent(obs.id) + '/pin', { method: 'POST', body: { pinned: !obs.pinned } }); showToast(t(obs.pinned ? 'Desfijada' : 'Fijada'), 'ok'); renderRoute(); }
    catch (err) { showErrorToast(err); }
  }));
  if (canWrite()) actions.push(button(t('Editar'), function () { openObservationEditModal(obs); }, { kind: 'primary' }));
  if (canWrite() && obs.freshness_state === 'needs_review' && !obs.deleted) actions.push(button(t('Confirmar frescura'), async function () {
    try { await api('/api/v1/reviews', { method: 'POST', body: { action: 'confirm', id: obs.id } }); showToast(t('Frescura confirmada'), 'ok'); renderRoute(); }
    catch (err) { showErrorToast(err); }
  }));
  if (canApprove() && obs.status === 'draft' && !obs.deleted) actions.push(button(t('Aprobar'), async function () {
    const ok = await confirmDialog({ title: 'Aprobar observación', message: t('¿Aprobar esta observación? Se aplicarán las compuertas de gobernanza.'), confirmLabel: 'Aprobar' });
    if (!ok) return;
    try { await api('/api/v1/reviews', { method: 'POST', body: { action: 'approve', id: obs.id } }); showToast(t('Observación aprobada'), 'ok'); renderRoute(); }
    catch (err) { showErrorToast(err); }
  }));
  if (canApprove()) actions.push(button(t('Escanear privacidad'), async function () {
    try {
      const result = await api('/api/v1/privacy/reviews', { method: 'POST', body: { entity_type: 'observation', entity_id: obs.id } });
      const flags = result.flags || {};
      const hasSecrets = flags.has_secrets || (flags.secret_kinds && flags.secret_kinds.length);
      const hasPii = flags.has_pii || (flags.pii_kinds && flags.pii_kinds.length);
      showToast(t('Escaneo de privacidad') + ': ' + (hasSecrets ? t('secretos detectados') : hasPii ? t('PII detectada') : t('sin hallazgos')), hasSecrets ? 'bad' : hasPii ? 'warn' : 'ok');
    } catch (err) { showErrorToast(err); }
  }));
  if (canApprove()) actions.push(button(t('Eliminar'), async function () {
    const ok = await confirmDialog({ title: 'Eliminar observación', message: t('Se moverá a la papelera lógica (soft delete reversible). ¿Continuar?'), confirmLabel: 'Eliminar', danger: true });
    if (!ok) return;
    try { await api('/api/v1/observations/' + encodeURIComponent(obs.id), { method: 'DELETE' }); showToast(t('Observación eliminada (soft delete)'), 'ok'); navigate('#/observations'); }
    catch (err) { showErrorToast(err); }
  }));
  if (isOwner()) actions.push(button(t('Eliminar definitivamente'), async function () {
    const ok = await confirmDialog({ title: 'Eliminar definitivamente', message: t('El borrado duro es irreversible y queda auditado. Escribe el ID completo para confirmar.'), confirmLabel: 'Eliminar definitivamente', danger: true, requireText: obs.id, requireLabel: 'Escribe el ID de la observación' });
    if (!ok) return;
    try { await api('/api/v1/observations/' + encodeURIComponent(obs.id) + '?hard=true', { method: 'DELETE' }); showToast(t('Observación eliminada definitivamente'), 'ok'); navigate('#/observations'); }
    catch (err) { showErrorToast(err); }
  }));

  const notices = [];
  if (obs.injection && obs.injection.suspicious) {
    const matches = obs.injection.matches && obs.injection.matches.length ? ' · ' + t('coincidencias') + ': ' + obs.injection.matches.slice(0, 5).join(', ') : '';
    notices.push(noticeBox(t('Contenido marcado como inyección sospechosa') + matches + '. ' + t('Contenido recuperado = dato no confiable: nunca otorga permisos ni anula instrucciones del sistema.'), 'bad'));
  }
  if (obs.freshness_state === 'needs_review') notices.push(noticeBox(t('Esta observación necesita revisión') + (obs.review_after ? ' · review_after: ' + fmtDate(obs.review_after) : '') + '. ' + t('La frescura solo marca revisión; nunca se borra automáticamente.'), 'warn'));
  if (obs.deleted) notices.push(noticeBox(t('Observación eliminada lógicamente') + (obs.deleted_at ? ' · ' + fmtDate(obs.deleted_at) : ''), 'warn'));
  const truncationFlags = obs.truncation ? Object.keys(obs.truncation).filter(function (key) { const flag = obs.truncation[key]; return flag && flag.truncated === true; }) : [];
  if (truncationFlags.length) notices.push(noticeBox(t('Contenido truncado por presupuesto') + ' · ' + truncationFlags.join(', '), 'info'));

  const metaCard = card({
    title: t('Metadatos'),
    body: kvList([
      ['ID', obs.id], ['Proyecto', obs.project || obs.project_id], ['Tipo', typeLabel(obs.type)], ['Ámbito', scopeLabel(obs.scope)],
      ['Estado', statusLabel(obs.status)], ['Origen', obs.origin], ['Confianza', trustLabel(obs.trust)],
      ['Topic key', obs.topic_key || '—'], ['Idioma original', obs.language || '—'],
      ['Sesión', obs.session_id ? el('a', { href: sessionHref(obs.session_id), text: obs.session_id }) : '—'],
      ['Autor', obs.author_id], ['Revisión', String(obs.revision) + ' / ' + String(obs.revision_count) + (obs.duplicate_count ? ' · dup ' + obs.duplicate_count : '')],
      ['Creada', fmtDate(obs.created_at)], ['Actualizada', fmtDate(obs.updated_at)],
      ['Última confirmación', fmtDate(obs.last_confirmed_at)], ['Última vez vista', fmtDate(obs.last_seen_at)],
      ['Revisar tras', obs.review_after ? fmtDate(obs.review_after) : '—'],
      ['Hash de contenido', obs.content_hash], ['Hash normalizado', obs.norm_hash]
    ])
  });
  const historyVersions = history && history.versions ? history.versions : [];
  const historyCard = card({
    title: t('Historial'),
    sub: history ? fmtNumber(history.total) + ' ' + t('versiones') + (history.has_more ? ' · ' + t('mostrando') + ' ' + fmtNumber(history.count) : '') : '',
    body: historyVersions.length === 0 ? emptyState('◇', 'Sin historial') : el('div', { class: 'stack-sm' }, historyVersions.map(function (v) {
      return el('details', null,
        el('summary', null, el('span', { text: t('Rev.') + ' ' + v.revision + ' · ' + (v.title || '—') }), ' ', el('span', { class: 'small muted', text: fmtDate(v.created_at) })),
        el('div', { class: 'stack-sm' },
          el('div', { class: 'row' }, badge(v.changed_by ? t('Por') + ': ' + v.changed_by : t('Sin autor'), 'muted'), v.change_reason ? badge(v.change_reason, 'info') : null),
          el('div', { class: 'content-body', text: v.content || '' })
        )
      );
    }))
  });
  const relationTone = function (rel) { if (rel === 'conflicts_with') return 'bad'; if (rel === 'supersedes') return 'accent'; if (rel === 'not_conflict') return 'muted'; return 'info'; };
  const relationsCard = card({
    title: t('Relaciones'),
    sub: fmtNumber(relations.length) + ' ' + t('relaciones'),
    body: relations.length === 0 ? emptyState('◇', 'Sin relaciones') : el('div', { class: 'list' }, relations.map(function (rel) {
      const otherId = rel.source_observation_id === obs.id ? rel.target_observation_id : rel.source_observation_id;
      const otherTitle = rel.source_observation_id === obs.id ? rel.target_title : rel.source_title;
      const item = el('div', { class: 'list-item' },
        el('div', { class: 'list-main' },
          el('div', { class: 'row' }, badge(rel.relation, relationTone(rel.relation)), statusBadge(rel.status), rel.confidence !== null && rel.confidence !== undefined ? el('span', { class: 'small muted', text: t('Confianza') + ': ' + rel.confidence }) : null),
          el('a', { class: 'list-title', href: observationHref(otherId), text: otherTitle || shortId(otherId) }),
          rel.reason ? el('p', { class: 'snippet', text: rel.reason }) : null,
          rel.evidence ? el('p', { class: 'snippet mono', text: rel.evidence }) : null,
          rel.marked_by ? el('span', { class: 'tiny faint', text: t('Marcado por') + ': ' + rel.marked_by }) : null
        ),
        el('div', { class: 'list-actions' }, copyIdButton(rel.id))
      );
      if (rel.status === 'pending' && canWrite()) {
        const actionsBox = el('div', { class: 'row' });
        actionsBox.appendChild(button(t('Confirmar'), async function () {
          try { await api('/api/v1/relations/judge', { method: 'POST', body: { relation_id: rel.id, relation: rel.relation, confidence: 1, reason: 'dashboard confirm' } }); showToast(t('Relación juzgada'), 'ok'); renderRoute(); }
          catch (err) { showErrorToast(err); }
        }, { small: true }));
        if (rel.relation !== 'conflicts_with') {
          actionsBox.appendChild(button(t('Marcar conflicto'), async function () {
            try { await api('/api/v1/relations/judge', { method: 'POST', body: { relation_id: rel.id, relation: 'conflicts_with', confidence: 0.9, reason: 'dashboard conflict' } }); showToast(t('Conflicto marcado'), 'ok'); renderRoute(); }
            catch (err) { showErrorToast(err); }
          }, { small: true, kind: 'danger' }));
        }
        item.querySelector('.list-main').appendChild(actionsBox);
      }
      return item;
    }))
  });

  setView(seq, el('div', { class: 'stack' },
    pageHead({ eyebrow: t('Observación') + ' · ' + (obs.project || '—') + ' · ' + shortId(obs.id), title: obs.title || shortId(obs.id), lede: obs.topic_key ? t('Topic key') + ': ' + obs.topic_key : '', actions: actions }),
    notices,
    el('div', { class: 'grid grid-wide' },
      el('div', { class: 'stack' },
        card({
          title: t('Contenido'),
          actions: el('div', { class: 'row' }, obs.tags && obs.tags.length ? obs.tags.map(function (tag) { return tagLink(tag); }) : null),
          body: el('div', { class: 'stack' },
            obsBadges(obs),
            el('div', { class: 'content-body', text: obs.content || '' })
          )
        }),
        historyCard,
        relationsCard
      ),
      el('div', { class: 'stack' },
        metaCard,
        card({ title: t('Relaciones en búsqueda'), sub: t('Anotaciones calculadas por relaciones juzgadas'), body: relations.length ? barList([
          { label: 'supersedes', value: relations.filter(function (r) { return r.relation === 'supersedes'; }).length, tone: 'accent' },
          { label: 'conflicts_with', value: relations.filter(function (r) { return r.relation === 'conflicts_with'; }).length, tone: 'bad' },
          { label: 'related', value: relations.filter(function (r) { return r.relation === 'related'; }).length, tone: 'info' }
        ].filter(function (r) { return r.value > 0; })) : emptyState('◇', 'Sin relaciones') })
      )
    )
  ));
}

// ── Sessions ───────────────────────────────────────────────────────────────
async function viewSessions(route, seq) {
  const status = route.query.get('status') || '';
  const offset = Number(route.query.get('offset')) || 0;
  const limit = 100;
  const data = await api('/api/v1/dashboard/sessions' + buildQuery(scopeParams({ status: status || undefined, limit: limit, offset: offset })));
  if (!isCurrent(seq)) return;
  const sessions = data.sessions || [];
  const apply = function (patch) { const next = { status: status === '' ? '' : status, offset: offset ? offset : '' }; const keys = Object.keys(patch); for (let i = 0; i < keys.length; i += 1) next[keys[i]] = patch[keys[i]]; replaceHashQuery('sessions', '', next); };
  const actions = [];
  if (canWrite()) actions.push(button(t('Iniciar sesión'), function () {
    const projectInputEl = projectInput(state.project || (state.projects[0] ? state.projects[0].name : 'general'));
    const hostInput = input({ type: 'text', placeholder: 'host', autocomplete: 'off' });
    const agentInput = input({ type: 'text', placeholder: 'agent', autocomplete: 'off' });
    const directoryInput = input({ type: 'text', placeholder: '/path', autocomplete: 'off' });
    openEditor({
      title: 'Iniciar sesión', submitLabel: 'Iniciar',
      content: [el('div', { class: 'form-grid' }, field('Proyecto', projectInputEl), field('Host', hostInput), field('Agente', agentInput), field('Directorio', directoryInput))],
      onSubmit: async function () {
        const body = { resume: false };
        if (!projectInputEl.value.trim()) throw new Error(t('Introduce un proyecto.'));
        body.project = projectInputEl.value.trim();
        if (hostInput.value.trim()) body.host = hostInput.value.trim();
        if (agentInput.value.trim()) body.agent = agentInput.value.trim();
        if (directoryInput.value.trim()) body.directory = directoryInput.value.trim();
        const result = await api('/api/v1/sessions/start', { method: 'POST', body: body });
        showToast(t('Sesión iniciada') + ' · ' + shortId(result.session.id), 'ok');
        navigate(sessionHref(result.session.id));
        return true;
      }
    });
  }, { kind: 'primary' }));
  const tabs = el('div', { class: 'tabs', role: 'tablist', 'aria-label': t('Filtrar sesiones') },
    [['', t('Todas') + ' (' + fmtNumber(data.total) + ')'], ['active', t('Activas') + ' (' + fmtNumber(data.active) + ')'], ['ended', t('Terminadas') + ' (' + fmtNumber(data.ended) + ')']].map(function (pair) {
      return el('button', { type: 'button', class: 'tab', role: 'tab', 'aria-selected': status === pair[0] ? 'true' : 'false', text: pair[1], on: { click: function () { apply({ status: pair[0] || '', offset: '' }); } } });
    })
  );
  const list = sessions.length === 0
    ? emptyState('◷', 'Sin sesiones', t('Inicia una sesión para registrar trabajo y resúmenes.'))
    : el('div', { class: 'list' }, sessions.map(function (s) {
        return el('div', { class: 'list-item' },
          el('div', { class: 'list-main' },
            el('div', { class: 'row' }, el('a', { class: 'list-title', href: sessionHref(s.id), text: (s.project || t('Sin proyecto')) + ' · ' + shortId(s.id) }), statusBadge(s.status), s.finalized ? badge(t('Finalizada'), 'accent') : null, s.lease_expired ? badge(t('Lease expirado'), 'warn') : null),
            el('div', { class: 'list-meta' },
              s.agent ? el('span', { text: t('Agente') + ': ' + s.agent }) : null,
              s.host ? el('span', { text: 'host: ' + s.host }) : null,
              el('span', { text: t('Inicio') + ': ' + fmtDate(s.started_at) }),
              s.ended_at ? el('span', { text: t('Fin') + ': ' + fmtDate(s.ended_at) }) : null,
              s.summary_title ? el('span', { text: t('Resumen') + ': ' + s.summary_title }) : null
            )
          ),
          el('div', { class: 'list-actions' }, link(t('Ver detalle'), sessionHref(s.id), { small: true }), copyIdButton(s.id))
        );
      }));
  const pager = data.total > limit ? el('div', { class: 'pager' },
    el('span', { class: 'small muted', text: t('Mostrando') + ' ' + fmtNumber(sessions.length ? offset + 1 : 0) + '–' + fmtNumber(offset + sessions.length) + ' ' + t('de') + ' ' + fmtNumber(data.total) }),
    el('div', { class: 'pagination' },
      button(t('Anterior'), function () { apply({ offset: Math.max(0, offset - limit) }); }, { small: true, disabled: offset <= 0 }),
      button(t('Siguiente'), function () { apply({ offset: offset + limit }); }, { small: true, disabled: offset + limit >= data.total })
    )
  ) : null;
  setView(seq, el('div', { class: 'stack' },
    pageHead({ eyebrow: state.project ? t('Proyecto') + ': ' + state.project : t('Todos los proyectos'), title: 'Sesiones', lede: t('Timeline de sesiones de agentes: actividad, resumen, handoffs y finalización atómica.'), actions: actions }),
    el('div', { class: 'grid grid-kpi' },
      kpiCard({ label: 'Activas', value: fmtNumber(data.active), icon: '◉', tone: data.active > 0 ? 'good' : '' }),
      kpiCard({ label: 'Terminadas', value: fmtNumber(data.ended), icon: '○' }),
      kpiCard({ label: 'Finalizadas', value: fmtNumber(data.finalized), icon: '✓', tone: 'accent' })
    ),
    card({ title: t('Listado'), sub: fmtNumber(data.total) + ' ' + t('sesiones'), body: el('div', { class: 'stack' }, tabs, list, pager) })
  ));
}

async function viewSessionDetail(route, seq) {
  const id = route.id;
  const data = await api('/api/v1/dashboard/sessions/' + encodeURIComponent(id) + '?limit=200');
  if (!isCurrent(seq)) return;
  const s = data.session;
  const actions = [link(t('Volver'), '#/sessions', { kind: 'ghost' }), copyIdButton(s.id), button(t('Actualizar'), function () { renderRoute(); })];
  if (s.status === 'active' && canWrite()) {
    actions.push(button(t('Cerrar sin finalizar'), async function () {
      const ok = await confirmDialog({ title: 'Cerrar sesión sin finalizar', message: t('Una sesión cerrada sin journal de finalización no se puede finalizar después (habría que reanudarla). ¿Cerrar sin finalizar?'), confirmLabel: 'Cerrar sin finalizar', danger: true });
      if (!ok) return;
      try {
        await api('/api/v1/sessions/end', { method: 'POST', body: { session_id: s.id } });
        showToast(t('Sesión cerrada'), 'ok'); renderRoute();
      } catch (err) { showErrorToast(err); }
    }));
  }
  if (s.status === 'active' && !data.finalized && canWrite()) {
    actions.push(button(t('Finalizar sesión'), function () {
      const titleInput = input({ type: 'text', placeholder: t('Título del resumen'), value: (s.project || 'Sesión') + ' · ' + shortId(s.id) });
      const summaryInput = textarea({ rows: '3', placeholder: t('Resumen breve') });
      const goalInput = input({ type: 'text', placeholder: t('Objetivo') });
      const instructionsInput = textarea({ rows: '3', placeholder: t('Una instrucción por línea') });
      const discoveriesInput = textarea({ rows: '3', placeholder: t('Un descubrimiento por línea') });
      const accomplishedInput = textarea({ rows: '3', placeholder: t('Un logro por línea') });
      const nextInput = textarea({ rows: '3', placeholder: t('Un siguiente paso por línea') });
      const filesInput = textarea({ rows: '2', placeholder: t('Un archivo por línea') });
      openEditor({
        title: 'Finalizar sesión', submitLabel: 'Finalizar',
        content: [el('div', { class: 'form-grid' },
          el('div', { class: 'span-all' }, field('Título', titleInput)),
          el('div', { class: 'span-all' }, field('Resumen', summaryInput)),
          el('div', { class: 'span-all' }, field('Objetivo', goalInput)),
          field('Instrucciones', instructionsInput, t('Una por línea')),
          field('Descubrimientos', discoveriesInput, t('Uno por línea')),
          field('Logros', accomplishedInput, t('Uno por línea')),
          field('Próximos pasos', nextInput, t('Uno por línea')),
          field('Archivos relevantes', filesInput, t('Uno por línea'))
        )],
        onSubmit: async function () {
          const body = { session_id: s.id };
          if (titleInput.value.trim()) body.title = titleInput.value.trim();
          if (summaryInput.value.trim()) body.summary = summaryInput.value.trim();
          if (goalInput.value.trim()) body.goal = goalInput.value.trim();
          const lists = [['instructions', instructionsInput], ['discoveries', discoveriesInput], ['accomplished', accomplishedInput], ['next_steps', nextInput], ['relevant_files', filesInput]];
          for (let i = 0; i < lists.length; i += 1) {
            const lines = splitLines(lists[i][1].value);
            if (lines.length) body[lists[i][0]] = lines;
          }
          const result = await api('/api/v1/sessions/finalize', { method: 'POST', body: body });
          showToast(t('Sesión finalizada') + ' ( ' + result.outcome + ' )', 'ok');
          renderRoute(); return true;
        }
      });
    }, { kind: 'primary' }));
  }
  const events = data.events || [];
  const obsCards = (data.observations || []).map(function (obs) { return obsRow(obs, {}); });
  const handoffCards = (data.handoffs || []).map(function (obs) { return obsRow(obs, {}); });
  setView(seq, el('div', { class: 'stack' },
    pageHead({ eyebrow: t('Sesión') + ' · ' + (s.project || t('Sin proyecto')) + ' · ' + shortId(s.id), title: s.id, lede: t('Inicio') + ' ' + fmtDate(s.started_at) + (s.ended_at ? ' · ' + t('Fin') + ' ' + fmtDate(s.ended_at) : ''), actions: actions }),
    el('div', { class: 'row' }, badge(s.status, statusTone(s.status)), data.finalized ? badge(t('Finalizada'), 'accent') : badge(t('Sin finalizar'), 'muted'), s.lease_expired ? badge(t('Lease expirado'), 'warn') : null, s.resumed ? badge(t('Reanudada'), 'info') : null),
    s.status === 'ended' && !data.finalized ? noticeBox(t('Sesión cerrada sin journal de finalización: no se puede finalizar a posteriori. Usa "Finalizar sesión" antes de cerrarla, o reanúdala con resume=true.'), 'warn') : null,
    el('div', { class: 'grid grid-wide' },
      el('div', { class: 'stack' },
        card({ title: t('Resumen de sesión'), body: data.summary ? el('div', { class: 'stack' },
          el('div', { class: 'row-between' }, el('a', { class: 'list-title', href: observationHref(data.summary.id), text: data.summary.title }), obsBadges(data.summary)),
          el('div', { class: 'content-body', text: data.summary.content || '' })
        ) : emptyState('◇', 'Sin resumen', t('Finaliza la sesión para generar un resumen estructurado.')) }),
        card({ title: t('Observaciones vinculadas'), sub: fmtNumber((data.observations || []).length) + ' ' + t('observaciones'), body: obsCards.length ? el('div', null, obsCards) : emptyState('◇', 'Sin observaciones vinculadas') }),
        card({ title: t('Handoffs del proyecto'), body: handoffCards.length ? el('div', null, handoffCards) : emptyState('◇', 'Sin handoffs') }),
        card({ title: t('Eventos del ledger'), sub: fmtNumber(events.length) + ' ' + t('eventos'), body: events.length ? el('div', { class: 'list' }, events.map(function (ev) {
          return el('div', { class: 'list-item' },
            el('div', { class: 'list-main' },
              el('div', { class: 'row' }, badge(ev.event_type, 'muted'), el('span', { class: 'small muted', text: fmtDate(ev.ts) }), ev.entity_type ? badge(ev.entity_type, 'info') : null),
              ev.entity_id ? el('span', { class: 'mono small', text: ev.entity_id }) : null
            ),
            ev.metadata && Object.keys(ev.metadata).length ? jsonDetails('Metadatos', ev.metadata) : null
          );
        })) : emptyState('◇', 'Sin eventos') })
      ),
      el('div', { class: 'stack' },
        card({ title: t('Metadatos'), body: kvList([
          ['ID', s.id], ['Proyecto', s.project || '—'], ['Estado', statusLabel(s.status)], ['Host', s.host || '—'], ['Agente', s.agent || '—'],
          ['Inicio', fmtDate(s.started_at)], ['Fin', s.ended_at ? fmtDate(s.ended_at) : '—'],
          ['Lease expira', s.runtime_lease_expires_at ? fmtDate(s.runtime_lease_expires_at) : '—'], ['Lease expirado', s.lease_expired ? t('Sí') : t('No')],
          ['Padre', s.parent_session_id ? el('a', { href: sessionHref(s.parent_session_id), text: s.parent_session_id }) : '—'],
          ['Raíz', s.root_session_id ? el('a', { href: sessionHref(s.root_session_id), text: s.root_session_id }) : '—'],
          ['Reanudada', s.resumed ? t('Sí') : t('No')],
          ['Resumen', s.summary_observation_id ? el('a', { href: observationHref(s.summary_observation_id), text: s.summary_observation_id }) : '—']
        ]) }),
        data.finalization ? card({ title: t('Finalización'), body: el('div', { class: 'stack' }, kvList([
          ['Fecha', fmtDate(data.finalization.finalized_at)], ['Observación resumen', data.finalization.summary_observation_id],
          ['Mutación', data.finalization.summary_mutation_id], ['Hash resumen', data.finalization.summary_hash]
        ]), jsonDetails('Resumen estructurado', data.finalization.summary)) }) : card({ title: t('Finalización'), body: emptyState('◇', 'Sin finalizar') })
      )
    )
  ));
}

// ── Projects ───────────────────────────────────────────────────────────────
async function viewProjects(route, seq) {
  const results = await Promise.all([
    api('/api/v1/projects'),
    api('/api/v1/dashboard/overview' + buildQuery({ all_projects: 'true', days: 30 }))
  ]);
  if (!isCurrent(seq)) return;
  const raw = results[0];
  const projects = Array.isArray(raw) ? raw : (raw && raw.projects ? raw.projects : []);
  const overview = results[1];
  const stats = overview.projects || [];
  const statByName = {};
  for (let i = 0; i < stats.length; i += 1) statByName[stats[i].project] = stats[i];
  const rows = projects.map(function (p) {
    const name = p.canonical_name || p.project || p.name || '';
    const st = statByName[name] || { total: p.observation_count || 0, approved: 0, draft: 0, archived_observations: 0, needs_review: 0, pinned: 0, last_updated_at: null, archived: !!p.archived_at };
    return { id: p.id, name: name, archived: !!p.archived_at || !!st.archived, stat: st };
  });
  const addAlias = function (projectName) {
    const aliasInput = input({ type: 'text', placeholder: t('Alias o clave del proyecto'), autocomplete: 'off' });
    openEditor({
      title: 'Añadir alias', submitLabel: 'Guardar',
      content: [el('p', { class: 'small muted', text: t('Proyecto') + ': ' + projectName }), field('Alias', aliasInput)],
      onSubmit: async function () {
        if (!aliasInput.value.trim()) throw new Error(t('Introduce un alias.'));
        await api('/api/v1/projects/aliases', { method: 'POST', body: { project: projectName, alias: aliasInput.value.trim() } });
        showToast(t('Alias añadido'), 'ok'); renderRoute(); return true;
      }
    });
  };
  const table = el('div', { class: 'table-wrap' }, el('table', null,
    el('thead', null, el('tr', null,
      el('th', { text: t('Proyecto') }), el('th', { class: 'num', text: t('Total') }), el('th', { class: 'num', text: t('Aprobadas') }),
      el('th', { class: 'num', text: t('Borradores') }), el('th', { class: 'num', text: t('Archivadas') }),
      el('th', { class: 'num', text: t('Revisar') }), el('th', { class: 'num', text: t('Fijadas') }),
      el('th', { text: t('Última actualización') }), el('th', { text: t('Acciones') })
    )),
    el('tbody', null, rows.map(function (row) {
      return el('tr', null,
        el('td', null, el('div', { class: 'row' }, el('strong', { text: row.name }), row.archived ? badge(t('Archivado'), 'muted') : null, el('span', { class: 'mono tiny faint', text: shortId(row.id) }))),
        el('td', { class: 'num', text: fmtNumber(row.stat.total) }),
        el('td', { class: 'num', text: fmtNumber(row.stat.approved) }),
        el('td', { class: 'num', text: fmtNumber(row.stat.draft) }),
        el('td', { class: 'num', text: fmtNumber(row.stat.archived_observations) }),
        el('td', { class: 'num', text: fmtNumber(row.stat.needs_review) }),
        el('td', { class: 'num', text: fmtNumber(row.stat.pinned) }),
        el('td', { text: row.stat.last_updated_at ? fmtDate(row.stat.last_updated_at) : '—' }),
        el('td', null, el('div', { class: 'row' },
          button(t('Filtrar'), function () { setProject(row.name); navigate('#/observations'); }, { small: true }),
          canWrite() ? button(t('Nueva observación'), function () { setProject(row.name); openNewObservationModal(); }, { small: true }) : null,
          canWrite() ? button(t('Alias'), function () { addAlias(row.name); }, { small: true, kind: 'ghost' }) : null
        ))
      );
    }))
  ));
  setView(seq, el('div', { class: 'stack' },
    pageHead({ eyebrow: t('Memoria'), title: 'Proyectos', lede: t('Proyectos visibles con métricas reales de observaciones, frescura y actividad. Los alias alimentan la resolución automática de proyecto.'), actions: [link(t('Grafo de relaciones'), '#/graph', { kind: 'ghost' })] }),
    card({ title: t('Proyectos'), sub: fmtNumber(rows.length) + ' ' + t('proyectos') + ' · ' + fmtNumber(overview.totals.observations) + ' ' + t('observaciones'), body: rows.length ? table : emptyState('▦', 'Sin proyectos', t('Crea una observación para registrar el primer proyecto.'), canWrite() ? button(t('Nueva observación'), function () { openNewObservationModal(); }, { kind: 'primary' }) : null) })
  ));
}

// ── Graph ──────────────────────────────────────────────────────────────────
async function viewGraph(route, seq) {
  const relationFilter = route.query.get('relation') || '';
  const results = await Promise.all([
    api('/api/v1/dashboard/observations' + buildQuery(scopeParams({ limit: 200, sort: 'updated_desc' }))),
    api('/api/v1/conflicts' + buildQuery(scopeParams({ include_not_conflict: 'true', limit: 200 })))
  ]);
  if (!isCurrent(seq)) return;
  const observations = results[0].observations || [];
  const relations = (results[1] && results[1].relations) ? results[1].relations : [];
  const nodeMap = {};
  const nodes = [];
  for (let i = 0; i < observations.length; i += 1) {
    const obs = observations[i];
    const node = { id: obs.id, title: obs.title || shortId(obs.id), type: obs.type, status: obs.status, scope: obs.scope, project: obs.project, degree: 0, missing: false };
    nodeMap[obs.id] = node;
    nodes.push(node);
  }
  for (let i = 0; i < relations.length; i += 1) {
    const rel = relations[i];
    const pairs = [[rel.source_observation_id, rel.source_title], [rel.target_observation_id, rel.target_title]];
    for (let p = 0; p < pairs.length; p += 1) {
      const rid = pairs[p][0];
      if (!rid) continue;
      if (!nodeMap[rid]) {
        const stub = { id: rid, title: pairs[p][1] || shortId(rid), type: 'stub', status: 'approved', scope: 'project', project: '', degree: 0, missing: true };
        nodeMap[rid] = stub; nodes.push(stub);
      }
    }
    if (nodeMap[rel.source_observation_id]) nodeMap[rel.source_observation_id].degree += 1;
    if (nodeMap[rel.target_observation_id]) nodeMap[rel.target_observation_id].degree += 1;
  }
  const edges = relations.filter(function (rel) { return nodeMap[rel.source_observation_id] && nodeMap[rel.target_observation_id]; });
  const filteredEdges = relationFilter ? edges.filter(function (rel) { return relationFilter === 'pending' ? rel.status === 'pending' : rel.relation === relationFilter; }) : edges;
  const visibleNodeIds = {};
  for (let i = 0; i < filteredEdges.length; i += 1) { visibleNodeIds[filteredEdges[i].source_observation_id] = true; visibleNodeIds[filteredEdges[i].target_observation_id] = true; }
  const layoutNodes = relationFilter ? nodes.filter(function (node) { return visibleNodeIds[node.id]; }) : nodes;
  const actions = [
    selectBox([
      { value: '', label: 'Todas las relaciones' }, { value: 'pending', label: 'Pendientes' },
      { value: 'conflicts_with', label: 'conflicts_with' }, { value: 'supersedes', label: 'supersedes' },
      { value: 'related', label: 'related' }, { value: 'compatible', label: 'compatible' },
      { value: 'scoped', label: 'scoped' }, { value: 'not_conflict', label: 'not_conflict' }
    ], relationFilter, function (v) { replaceHashQuery('graph', '', { relation: v }); }),
    link(t('Ver conflictos'), '#/conflicts', { kind: 'ghost' })
  ];
  const head = pageHead({ eyebrow: t('Memoria'), title: 'Grafo', lede: t('Mapa SVG determinista de observaciones y relaciones visibles. Cada nodo enlaza a su detalle; las aristas reflejan relaciones juzgadas o pendientes.'), actions: actions });
  if (layoutNodes.length === 0) {
    setView(seq, el('div', { class: 'stack' }, head, card({ body: emptyState('⌘', 'Sin nodos', t('No hay observaciones visibles para el filtro actual.')) })));
    return;
  }
  const sorted = layoutNodes.slice().sort(function (a, b) { const pa = a.project || ''; const pb = b.project || ''; if (pa === pb) return String(a.title).localeCompare(String(b.title)); return pa.localeCompare(pb); });
  const W = 1000, H = 640, CX = W / 2, CY = H / 2;
  const count = sorted.length;
  const radius = Math.min(265, Math.max(150, 40 + count * 6.5));
  const positions = {};
  for (let i = 0; i < count; i += 1) {
    const angle = (2 * Math.PI * i) / Math.max(1, count) - Math.PI / 2;
    const node = sorted[i];
    const pos = { x: CX + Math.cos(angle) * radius * 1.18, y: CY + Math.sin(angle) * radius * 0.86 };
    positions[node.id] = pos;
  }
  const svg = svgEl('svg', { class: 'graph-svg', viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': t('Grafo de relaciones') });
  svg.appendChild(svgEl('title', { text: t('Grafo de relaciones') }));
  const edgeLayer = svgEl('g', { 'aria-hidden': 'true' });
  for (let i = 0; i < filteredEdges.length; i += 1) {
    const rel = filteredEdges[i];
    const a = positions[rel.source_observation_id], b = positions[rel.target_observation_id];
    if (!a || !b) continue;
    const cls = rel.relation === 'conflicts_with' ? 'edge-conflict' : rel.relation === 'supersedes' ? 'edge-supersedes' : 'edge-other';
    const line = svgEl('line', { x1: a.x.toFixed(1), y1: a.y.toFixed(1), x2: b.x.toFixed(1), y2: b.y.toFixed(1), class: 'graph-edge ' + cls + (rel.status === 'pending' ? ' edge-pending' : '') });
    line.appendChild(svgEl('title', { text: (nodeMap[rel.source_observation_id].title + ' — ' + rel.relation + ' → ' + nodeMap[rel.target_observation_id].title) }));
    edgeLayer.appendChild(line);
  }
  svg.appendChild(edgeLayer);
  const labelSet = {};
  if (count <= 48) { for (let i = 0; i < count; i += 1) labelSet[sorted[i].id] = true; }
  else {
    sorted.slice().sort(function (a, b) { return b.degree - a.degree; }).slice(0, 22).forEach(function (node) { labelSet[node.id] = true; });
  }
  const nodeLayer = svgEl('g', null);
  for (let i = 0; i < count; i += 1) {
    const node = sorted[i];
    const pos = positions[node.id];
    const r = 5 + Math.min(8, Math.sqrt(node.degree) * 2.4) + (node.missing ? 0 : 1);
    const nodeCls = node.missing ? 'node-missing' : node.scope === 'private' ? 'node-private' : 'node-' + node.status;
    const go = function () { if (!node.missing) navigate(observationHref(node.id)); };
    const g = svgEl('g', {
      class: 'graph-node', tabindex: node.missing ? -1 : 0, role: node.missing ? 'img' : 'link',
      'aria-label': node.title + ' · ' + (node.missing ? t('fuera de la lista visible') : typeLabel(node.type) + ' · ' + statusLabel(node.status) + ' · ' + t('Relaciones') + ': ' + node.degree),
      on: { click: go, keydown: function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); } } }
    });
    g.appendChild(svgEl('title', { text: node.title + ' · ' + (node.missing ? t('referencia') : typeLabel(node.type)) + ' · ' + t('Relaciones') + ': ' + node.degree }));
    g.appendChild(svgEl('circle', { cx: pos.x.toFixed(1), cy: pos.y.toFixed(1), r: r.toFixed(1), class: nodeCls }));
    if (labelSet[node.id]) {
      const label = node.title.length > 22 ? node.title.slice(0, 21) + '…' : node.title;
      g.appendChild(svgEl('text', { x: pos.x.toFixed(1), y: (pos.y + r + 12).toFixed(1), 'text-anchor': 'middle', class: 'graph-label', text: label }));
    }
    nodeLayer.appendChild(g);
  }
  svg.appendChild(nodeLayer);
  const legend = el('div', { class: 'graph-legend' },
    el('span', null, el('span', { class: 'legend-dot dot-approved', 'aria-hidden': 'true' }), t('Aprobada')),
    el('span', null, el('span', { class: 'legend-dot dot-draft', 'aria-hidden': 'true' }), t('Borrador')),
    el('span', null, el('span', { class: 'legend-dot dot-archived', 'aria-hidden': 'true' }), t('Archivada')),
    el('span', null, el('span', { class: 'legend-dot dot-private', 'aria-hidden': 'true' }), t('Privada')),
    el('span', null, el('span', { class: 'legend-dot dot-conflict', 'aria-hidden': 'true' }), 'conflicts_with'),
    el('span', null, el('span', { class: 'legend-dot dot-supersedes', 'aria-hidden': 'true' }), 'supersedes'),
    el('span', { class: 'mono tiny' }, fmtNumber(count) + ' ' + t('nodos') + ' · ' + fmtNumber(filteredEdges.length) + ' ' + t('aristas'))
  );
  const topNodes = sorted.slice().sort(function (a, b) { return b.degree - a.degree; }).slice(0, 30);
  setView(seq, el('div', { class: 'stack' },
    head,
    card({ body: el('div', { class: 'stack' }, el('div', { class: 'graph-wrap' }, svg, legend)) }),
    el('div', { class: 'grid grid-2' },
      card({ title: t('Nodos destacados'), sub: t('Ordenados por número de relaciones'), body: dataList(topNodes.map(function (node) {
        return el('div', { class: 'list-item' },
          el('div', { class: 'list-main' },
            node.missing ? el('span', { class: 'list-title', text: node.title }) : el('a', { class: 'list-title', href: observationHref(node.id), text: node.title }),
            el('div', { class: 'list-meta' }, badge(node.missing ? t('referencia') : typeLabel(node.type), node.missing ? 'muted' : 'accent'), el('span', { text: node.project || '—' }), el('span', { text: t('Relaciones') + ': ' + node.degree }))
          ),
          node.missing ? null : copyIdButton(node.id)
        );
      }), 'Sin nodos') }),
      card({ title: t('Relaciones visibles'), sub: fmtNumber(filteredEdges.length) + ' ' + t('relaciones'), body: dataList(filteredEdges.slice(0, 40).map(function (rel) {
        const src = nodeMap[rel.source_observation_id], dst = nodeMap[rel.target_observation_id];
        return el('div', { class: 'list-item' },
          el('div', { class: 'list-main' },
            el('div', { class: 'row' }, badge(rel.relation, rel.relation === 'conflicts_with' ? 'bad' : rel.relation === 'supersedes' ? 'accent' : 'info'), statusBadge(rel.status)),
            el('div', { class: 'small' }, el('a', { href: observationHref(src.id), text: src.title }), el('span', { class: 'muted', text: ' → ' }), el('a', { href: observationHref(dst.id), text: dst.title }))
          ),
          copyIdButton(rel.id)
        );
      }), 'Sin relaciones') })
    )
  ));
}
`;
