export const JS_VIEWS_OPS = `
async function safeCall(promise) {
  try { return { ok: true, value: await promise }; }
  catch (err) { return { ok: false, error: err }; }
}
const SETTINGS_FIELDS = [
  { key: 'auto_approve_local', label: 'Auto-aprobar en local', type: 'boolean' },
  { key: 'shared_transport_allow_private', label: 'Permitir private en servidor', type: 'boolean' },
  { key: 'shared_transport_allow_prompts', label: 'Permitir prompts en servidor', type: 'boolean' },
  { key: 'shared_transport_allow_drafts', label: 'Permitir borradores en servidor', type: 'boolean' },
  { key: 'global_sharing_enabled', label: 'Habilitar ámbito global', type: 'boolean' },
  { key: 'shared_approval_required', label: 'Exigir aprobación en servidor', type: 'boolean' },
  { key: 'embedding_provider', label: 'Proveedor de embeddings', type: 'select', options: ['none', 'ollama', 'openai-compatible'] },
  { key: 'backup_max_age_hours', label: 'Antigüedad máxima de backup (horas)', type: 'number' },
  { key: 'metrics_min_active_actors', label: 'Mínimo de actores para métricas', type: 'number' }
];

// ── Sync ───────────────────────────────────────────────────────────────────
async function viewSync(route, seq) {
  const results = await Promise.all([
    safeCall(api('/api/v1/sync/status')),
    safeCall(api('/api/v1/sync/conflicts?limit=200')),
    safeCall(api('/api/v1/sync/queue?limit=100')),
    canApprove() ? safeCall(api('/api/v1/migrations/batches')) : Promise.resolve({ ok: false, skipped: true })
  ]);
  if (!isCurrent(seq)) return;
  const status = results[0].ok ? results[0].value : null;
  const conflicts = results[1].ok ? (results[1].value.conflicts || []) : [];
  const queue = results[2].ok ? (results[2].value.queue || []) : [];
  const batches = results[3].ok ? (results[3].value.batches || []) : [];
  const actions = [button(t('Actualizar'), function () { renderRoute(); })];
  if (canWrite()) actions.push(button(t('Inspeccionar pull'), async function () {
    try {
      const result = await api('/api/v1/sync/pull?since=0&limit=20');
      openEditor({
        title: 'Pull del servidor', submitLabel: 'Cerrar', cancelLabel: null, onSubmit: function () { return true; },
        content: [el('div', { class: 'stack' },
          el('div', { class: 'row' }, badge(t('Elementos') + ': ' + result.count, 'accent'), badge('next_cursor: ' + result.next_cursor, 'muted'), result.has_more ? badge(t('Hay más'), 'warn') : null),
          jsonDetails('Política de exclusión', result.policy),
          result.items.length ? el('div', { class: 'list' }, result.items.map(function (item) {
            return el('div', { class: 'list-item' }, el('div', { class: 'list-main' }, el('div', { class: 'row' }, badge(item.entity, 'info'), badge(item.op, 'muted'), el('span', { class: 'mono tiny', text: item.entity_id })), el('div', { class: 'list-meta' }, el('span', { text: 'seq ' + item.server_seq }), el('span', { text: item.status }), el('span', { text: fmtDate(item.accepted_at) })), jsonDetails('Payload', item.payload)));
          })) : emptyState('◇', 'Sin mutaciones')
        )]
      });
    } catch (err) { showErrorToast(err); }
  }, { kind: 'ghost' }));
  function resolveConflict(conflict, resolution) {
    return async function () {
      const ok = await confirmDialog({ title: 'Resolver conflicto de sync', message: t('Resolución') + ': ' + resolution + ' · ' + t('Entidad') + ': ' + conflict.entity + ' ' + shortId(conflict.entity_id), confirmLabel: t('Resolver'), danger: resolution !== 'dismissed' });
      if (!ok) return;
      try {
        await api('/api/v1/sync/conflicts/' + encodeURIComponent(conflict.id) + '/resolve', { method: 'POST', body: { resolution: resolution } });
        showToast(t('Conflicto resuelto') + ' · ' + resolution, 'ok'); renderRoute();
      } catch (err) { showErrorToast(err); }
    };
  }
  const statusCard = status ? card({
    title: t('Estado de sincronización'),
    sub: t('Nodo') + ' ' + status.node_id + ' · ' + t('Cola') + ': ' + fmtNumber((status.queue && status.queue.pending) || 0) + ' pending',
    body: el('div', { class: 'stack' },
      el('div', { class: 'grid grid-kpi' },
        kpiCard({ label: 'Entradas de manifiesto', value: fmtNumber(status.manifest_entries), icon: '≡' }),
        kpiCard({ label: 'Chunks pendientes', value: fmtNumber(status.pending_chunks), icon: '⇄', tone: status.pending_chunks > 0 ? 'warn' : '' }),
        kpiCard({ label: 'Chunks aplicados', value: fmtNumber(status.applied_chunks), icon: '✓', tone: 'good' }),
        kpiCard({ label: 'Conflictos abiertos', value: fmtNumber(status.conflicts_open), icon: '⚡', tone: status.conflicts_open > 0 ? 'bad' : '' }),
        kpiCard({ label: 'Mutaciones', value: fmtNumber(status.mutations), icon: '▤' }),
        kpiCard({ label: 'Tombstones', value: fmtNumber(status.tombstones), icon: '✕' })
      ),
      (status.corrupt_chunks || []).length ? noticeBox(t('Chunks corruptos') + ': ' + status.corrupt_chunks.map(function (c) { return c.chunk_id + ' (' + c.reason + ')'; }).join(', '), 'bad') : null,
      el('div', { class: 'grid grid-2' },
        el('div', { class: 'stack-sm' }, el('h3', { class: 'small muted', text: t('Cola por estado') }), barList(Object.keys(status.queue || {}).map(function (k) { return { label: k, value: status.queue[k], tone: k === 'failed' ? 'bad' : k === 'pending' ? 'warn' : 'accent' }; }))),
        el('div', { class: 'stack-sm' }, el('h3', { class: 'small muted', text: t('Import batches') }), kvList([
          ['Completados', fmtNumber(status.import_batches && status.import_batches.completed)], ['Pendientes', fmtNumber(status.import_batches && status.import_batches.pending)],
          ['Fallidos', fmtNumber(status.import_batches && status.import_batches.failed)], ['Revertidos', fmtNumber(status.import_batches && status.import_batches.rolled_back)]
        ]))
      ),
      (status.targets || []).length ? el('div', { class: 'table-wrap' }, el('table', null,
        el('thead', null, el('tr', null, el('th', { text: 'target' }), el('th', { text: 'kind' }), el('th', { text: 'location' }), el('th', { class: 'num', text: 'cursor' }), el('th', { text: t('Último pull') }), el('th', { text: t('Último push') }))),
        el('tbody', null, status.targets.map(function (target) {
          return el('tr', null, el('td', { class: 'mono tiny', text: target.target_key }), el('td', { text: target.kind }), el('td', { class: 'break', text: target.location }), el('td', { class: 'num', text: fmtNumber(target.cursor_seq) }), el('td', { text: target.last_pull_at ? fmtDate(target.last_pull_at) : '—' }), el('td', { text: target.last_push_at ? fmtDate(target.last_push_at) : '—' }));
        }))
      )) : null
    )
  }) : card({ title: t('Estado de sincronización'), body: errorBox(results[0].error, function () { renderRoute(); }) });

  const conflictCards = conflicts.length === 0 ? emptyState('✓', 'Sin conflictos de sync', t('No hay conflictos abiertos en la cola de replicación.')) : el('div', { class: 'stack' }, conflicts.map(function (conflict) {
    const actionsBox = [];
    if (conflict.status === 'open' && canWrite()) {
      actionsBox.push(button('keep_local', resolveConflict(conflict, 'keep_local'), { small: true, kind: 'primary' }));
      actionsBox.push(button('take_remote', resolveConflict(conflict, 'take_remote'), { small: true }));
      actionsBox.push(button('dismissed', resolveConflict(conflict, 'dismissed'), { small: true, kind: 'ghost' }));
    }
    return el('article', { class: 'card stack' },
      el('div', { class: 'row-between' },
        el('div', { class: 'row' }, badge(String(conflict.entity || 'entity'), 'accent'), badge(String(conflict.kind || 'conflict'), 'info'), statusBadge(String(conflict.status)), el('span', { class: 'mono tiny', text: shortId(String(conflict.entity_id || '')) })),
        el('div', { class: 'list-actions' }, copyIdButton(String(conflict.id)))
      ),
      el('div', { class: 'list-meta' }, el('span', { text: 'local_rev: ' + (conflict.local_revision !== null && conflict.local_revision !== undefined ? conflict.local_revision : '—') }), el('span', { text: 'incoming_rev: ' + (conflict.incoming_revision !== null && conflict.incoming_revision !== undefined ? conflict.incoming_revision : '—') }), el('span', { text: t('Creado') + ': ' + fmtDate(conflict.created_at) }), conflict.resolved_by ? el('span', { text: t('Resuelto por') + ': ' + conflict.resolved_by + ' · ' + conflict.resolution }) : null),
      el('div', { class: 'grid grid-2' }, jsonDetails('Local', conflict.local_payload), jsonDetails('Incoming', conflict.incoming_payload)),
      actionsBox.length ? el('div', { class: 'row' }, actionsBox) : null
    );
  }));

  const queueCard = card({
    title: t('Cola offline'), sub: fmtNumber(queue.length) + ' ' + t('elementos'),
    body: queue.length === 0 ? emptyState('◇', 'Cola vacía') : el('div', { class: 'table-wrap' }, el('table', null,
      el('thead', null, el('tr', null, el('th', { text: 'seq' }), el('th', { text: t('Entidad') }), el('th', { text: 'op' }), el('th', { text: t('Estado') }), el('th', { class: 'num', text: 'attempts' }), el('th', { text: 'last_error' }), el('th', { text: t('Creado') }))),
      el('tbody', null, queue.map(function (row) {
        return el('tr', null,
          el('td', { class: 'num', text: String(row.seq) }),
          el('td', null, el('div', { class: 'mono tiny', text: row.entity + ' ' + shortId(row.entity_id) }), el('div', { class: 'tiny faint', text: 'target: ' + row.target_key })),
          el('td', null, badge(row.op, 'muted')),
          el('td', null, statusBadge(row.status)),
          el('td', { class: 'num', text: String(row.attempts) }),
          el('td', { class: 'small break', text: row.last_error || '—' }),
          el('td', { text: fmtDate(row.created_at) })
        );
      }))
    ))
  });
  const batchesCard = canApprove() ? card({
    title: t('Lotes de importación / migración'), sub: fmtNumber(batches.length) + ' batches',
    body: batches.length === 0 ? emptyState('◇', 'Sin lotes') : el('div', { class: 'stack' }, batches.map(function (batch) {
      const rollback = isOwner() && batch.status !== 'rolled_back' && batch.kind && String(batch.kind).indexOf('engram') !== -1 ? button(t('Rollback'), async function () {
        const ok = await confirmDialog({ title: 'Rollback de lote', message: t('Se revertirá el lote de migración Engram') + ' ' + batch.id + '. ' + t('¿Continuar?'), confirmLabel: t('Rollback'), danger: true, requireText: batch.id, requireLabel: t('Escribe el ID del lote') });
        if (!ok) return;
        try { await api('/api/v1/migrations/rollback', { method: 'POST', body: { batch_id: batch.id } }); showToast(t('Lote revertido'), 'ok'); renderRoute(); }
        catch (err) { showErrorToast(err); }
      }, { small: true, kind: 'danger' }) : null;
      return el('article', { class: 'card stack' },
        el('div', { class: 'row-between' },
          el('div', { class: 'row' }, badge(String(batch.kind || 'batch'), 'accent'), statusBadge(String(batch.status)), el('span', { class: 'mono tiny', text: shortId(batch.id) }), batch.shadow ? badge('shadow', 'muted') : null),
          el('div', { class: 'list-actions' }, copyIdButton(batch.id), rollback)
        ),
        el('div', { class: 'list-meta' }, el('span', { text: 'source: ' + (batch.legacy_source || '—') }), el('span', { text: t('Creado') + ': ' + fmtDate(batch.created_at) }), batch.completed_at ? el('span', { text: t('Completado') + ': ' + fmtDate(batch.completed_at) }) : null, batch.rolled_back_at ? el('span', { text: t('Revertido') + ': ' + fmtDate(batch.rolled_back_at) }) : null),
        jsonDetails('Counts', batch.counts)
      );
    }))
  }) : null;

  setView(seq, el('div', { class: 'stack' },
    pageHead({ eyebrow: t('Operaciones'), title: 'Sync', lede: t('Replicación local/remota: manifiesto, cola offline, conflictos y lotes de migración. Nada se resuelve ni se revierte sin acción explícita.'), actions: actions }),
    statusCard,
    card({ title: t('Conflictos de sincronización'), sub: fmtNumber(conflicts.length) + ' ' + t('conflictos'), body: conflictCards }),
    queueCard,
    batchesCard
  ));
}

// ── Ledger ─────────────────────────────────────────────────────────────────
async function viewLedger(route, seq) {
  const eventType = route.query.get('event_type') || '';
  const entityType = route.query.get('entity_type') || '';
  const entityId = route.query.get('entity_id') || '';
  const data = await api('/api/v1/ledger' + buildQuery({ limit: 200, event_type: eventType || undefined, entity_type: entityType || undefined, entity_id: entityId || undefined }));
  if (!isCurrent(seq)) return;
  const events = data.events || [];
  const apply = function () {
    replaceHashQuery('ledger', '', { event_type: eventInput.value.trim(), entity_type: entitySelect.value, entity_id: entityIdInput.value.trim() });
  };
  const eventInput = input({ type: 'text', value: eventType, placeholder: 'save, search, review…', list: 'ledger-event-types' });
  const eventList = el('datalist', { id: 'ledger-event-types' }, ['save', 'update', 'delete', 'pin', 'search', 'no_match', 'assist', 'context', 'review', 'skill_outcome', 'session_start', 'session_end', 'session_summary', 'session_finalize', 'decision_evaluate', 'sync_pull', 'sync_push'].map(function (v) { return el('option', { value: v }); }));
  const entitySelect = selectBox([{ value: '', label: 'Todas' }, { value: 'observation', label: 'observation' }, { value: 'skill', label: 'skill' }, { value: 'session', label: 'session' }, { value: 'project', label: 'project' }, { value: 'workspace', label: 'workspace' }, { value: 'prompt', label: 'prompt' }], entityType, null);
  const entityIdInput = input({ type: 'text', value: entityId, placeholder: 'obs_… / ses_… / skl_…', autocomplete: 'off' });
  const filters = el('form', { class: 'card card-tight filters', on: { submit: function (ev) { ev.preventDefault(); apply(); } } },
    field('Evento', eventInput, null), eventList, field('Tipo de entidad', entitySelect), el('div', { class: 'field wide' }, el('label', { text: t('ID de entidad') }), entityIdInput),
    el('div', { class: 'row' }, el('button', { type: 'submit', class: 'btn btn-primary' }, t('Filtrar')), button(t('Limpiar'), function () { replaceHashQuery('ledger', '', {}); }, { kind: 'ghost' }))
  );
  const entityCell = function (ev) {
    if (!ev.entity_id) return '—';
    if (ev.entity_type === 'observation') return el('a', { href: observationHref(ev.entity_id), class: 'mono tiny', text: ev.entity_id });
    if (ev.entity_type === 'session') return el('a', { href: sessionHref(ev.entity_id), class: 'mono tiny', text: ev.entity_id });
    return el('span', { class: 'mono tiny', text: ev.entity_id });
  };
  const table = events.length === 0 ? emptyState('≡', 'Sin eventos', t('No hay eventos del ledger para estos filtros.')) : el('div', { class: 'table-wrap' }, el('table', null,
    el('thead', null, el('tr', null,
      el('th', { text: t('Fecha') }), el('th', { text: 'event_type' }), el('th', { text: t('Entidad') }), el('th', { text: t('Proyecto') }), el('th', { text: t('Sesión') }), el('th', { text: t('Actor') }), el('th', { class: 'num', text: 'ms' }), el('th', { class: 'num', text: 'tokens' }), el('th', { text: 'query_hash' }), el('th', { text: t('Metadatos') })
    )),
    el('tbody', null, events.map(function (ev) {
      return el('tr', null,
        el('td', { class: 'nowrap small', text: fmtDate(ev.ts) }),
        el('td', null, badge(ev.event_type, ev.event_type === 'no_match' ? 'warn' : 'muted')),
        el('td', null, ev.entity_type ? el('div', null, el('span', { class: 'tiny faint', text: ev.entity_type }), el('div', null, entityCell(ev))) : '—'),
        el('td', { text: ev.project_id || '—' }),
        el('td', null, ev.session_id ? el('a', { href: sessionHref(ev.session_id), class: 'mono tiny', text: shortId(ev.session_id) }) : '—'),
        el('td', { class: 'small', text: ev.actor_id || '—' }),
        el('td', { class: 'num', text: ev.latency_ms !== null && ev.latency_ms !== undefined ? String(Math.round(ev.latency_ms)) : '—' }),
        el('td', { class: 'num', text: ev.tokens_estimate !== null && ev.tokens_estimate !== undefined ? fmtNumber(ev.tokens_estimate) : '—' }),
        el('td', { class: 'mono tiny', text: ev.query_hash ? shortId(ev.query_hash) : '—' }),
        el('td', null, ev.metadata && Object.keys(ev.metadata).length ? jsonDetails('JSON', ev.metadata) : '—')
      );
    }))
  ));
  setView(seq, el('div', { class: 'stack' },
    pageHead({ eyebrow: t('Operaciones'), title: 'Ledger', lede: t('Registro append-only de eventos con IDs, hashes y metadatos; nunca incluye contenido de observaciones ni prompts. Solo owner/approver.'), actions: [button(t('Actualizar'), function () { renderRoute(); })] }),
    filters,
    el('div', { class: 'card stack' }, el('div', { class: 'row-between' }, el('span', { class: 'small muted', text: t('Mostrando') + ' ' + fmtNumber(events.length) + ' ' + t('eventos') + ' · ' + t('límite') + ' ' + fmtNumber(data.limit || 200) }), badge(t('Retención') + ': ' + ((data.retention && data.retention.ledger_retention_days) || 90) + ' ' + t('días') + ' · ' + t('sin borrado automático'), 'muted')), table)
  ));
}

// ── Audit ──────────────────────────────────────────────────────────────────
async function viewAudit(route, seq) {
  const data = await api('/api/v1/audit?limit=200&verify=true');
  if (!isCurrent(seq)) return;
  const entries = data.entries || [];
  const verification = data.verification || {};
  const vTone = verification.ok ? 'ok' : 'bad';
  const verificationBox = noticeBox(
    (verification.ok ? t('Cadena de auditoría íntegra') : t('Cadena de auditoría rota en seq ') + verification.broken_at_seq)
    + ' · ' + t('entradas verificadas') + ': ' + fmtNumber(verification.entries) + ' · ' + t('primera') + ' ' + (verification.first_seq === null || verification.first_seq === undefined ? '—' : verification.first_seq) + ' · ' + t('última') + ' ' + (verification.last_seq === null || verification.last_seq === undefined ? '—' : verification.last_seq)
    + (verification.reason ? ' · ' + verification.reason : ''),
    vTone
  );
  const table = entries.length === 0 ? emptyState('⛨', 'Sin entradas de auditoría') : el('div', { class: 'table-wrap' }, el('table', null,
    el('thead', null, el('tr', null, el('th', { text: 'seq' }), el('th', { text: t('Fecha') }), el('th', { text: 'action' }), el('th', { text: t('Entidad') }), el('th', { text: t('Actor') }), el('th', { text: 'hash' }), el('th', { text: 'prev_hash' }), el('th', { text: t('Payload') }))),
    el('tbody', null, entries.map(function (entry) {
      return el('tr', null,
        el('td', { class: 'num', text: String(entry.seq) }),
        el('td', { class: 'nowrap small', text: fmtDate(entry.ts) }),
        el('td', null, badge(entry.action, entry.action.indexOf('auth.') === 0 ? 'info' : 'muted')),
        el('td', null, entry.entity_type ? el('div', null, el('span', { class: 'tiny faint', text: entry.entity_type }), el('div', { class: 'mono tiny', text: entry.entity_id || '—' })) : '—'),
        el('td', { class: 'small', text: entry.actor_id || '—' }),
        el('td', { class: 'mono tiny', title: entry.hash, text: shortId(entry.hash) }),
        el('td', { class: 'mono tiny', title: entry.prev_hash, text: shortId(entry.prev_hash) }),
        el('td', null, entry.payload && Object.keys(entry.payload).length ? jsonDetails('JSON', entry.payload) : '—')
      );
    }))
  ));
  setView(seq, el('div', { class: 'stack' },
    pageHead({ eyebrow: t('Gobernanza'), title: 'Auditoría', lede: t('Log encadenado por hash para decisiones administrativas, aprobaciones, privacidad y tokens. La verificación recorre la cadena completa.'), actions: [button(t('Actualizar'), function () { renderRoute(); }), button(t('Verificar de nuevo'), async function () { try { const r = await api('/api/v1/audit?limit=1&verify=true'); showToast(t('Verificación') + ': ' + (r.verification && r.verification.ok ? t('íntegra') : t('rota')), r.verification && r.verification.ok ? 'ok' : 'bad'); renderRoute(); } catch (err) { showErrorToast(err); } })] }),
    verificationBox,
    card({ title: t('Entradas'), sub: fmtNumber(entries.length) + ' ' + t('entradas (máx. 200)'), body: table })
  ));
}

// ── Search ─────────────────────────────────────────────────────────────────
async function viewSearch(route, seq) {
  const presetQuery = route.query.get('q') || '';
  const queryInput = input({ type: 'search', value: presetQuery, placeholder: t('Consulta léxica o híbrida…'), 'data-search-focus': '1', 'aria-label': t('Consulta') });
  const modeSelect = selectBox([{ value: 'default', label: 'default' }, { value: 'all', label: 'all (todas las palabras)' }, { value: 'any', label: 'any (alguna palabra)' }], 'default', null);
  const typeSelect = selectBox(typeOptions(), '', null);
  const statusSelect = selectBox(statusOptions(), '', null);
  const scopeSelect = selectBox(scopeOptions(), '', null);
  const limitInput = input({ type: 'number', min: '1', max: '50', value: '10' });
  const forceNoMatch = checkBox('Forzar no-match (prueba de honestidad)', false, null);
  const resultBox = el('div', { class: 'card', role: 'status', 'aria-live': 'polite' }, emptyState('⌕', 'Sin búsqueda', t('Introduce una consulta para buscar en la memoria visible.')));
  async function runSearch() {
    const query = queryInput.value.trim();
    if (!query) { showToast(t('Introduce una consulta.'), 'warn'); return; }
    setChildren(resultBox, el('div', { class: 'loading', text: t('Buscando…') }));
    try {
      const body = { query: query, all_projects: !state.project && !state.projectScoped, mode: modeSelect.value, force_no_match: checkBoxChecked(forceNoMatch), limit: Number(limitInput.value) || 10 };
      if (state.project) body.project = state.project;
      if (typeSelect.value) body.type = typeSelect.value;
      if (statusSelect.value) body.statuses = [statusSelect.value];
      if (scopeSelect.value) body.scopes = [scopeSelect.value];
      const result = await api('/api/v1/search', { method: 'POST', body: body });
      if (!isCurrent(seq)) return;
      const bits = [
        badge(t('Modo') + ': ' + (result.embedding_mode || 'lexical') + (result.hybrid_used ? ' (hybrid)' : ''), result.hybrid_used ? 'accent' : 'muted'),
        badge(t('Resultados') + ': ' + fmtNumber(result.count), result.count > 0 ? 'ok' : 'warn'),
        badge('limit ' + result.limit, 'muted')
      ];
      const suggested = (result.suggested_queries || []).map(function (suggestion) {
        return el('button', { type: 'button', class: 'tag', text: suggestion, on: { click: function () { queryInput.value = suggestion; runSearch(); } } });
      });
      const warnings = (result.warnings || []).map(function (w) { return noticeBox(w.message || w.code || String(w), 'info'); });
      const rows = result.results || [];
      const content = el('div', { class: 'stack' },
        el('div', { class: 'row' }, bits),
        result.no_match ? noticeBox(t('Sin coincidencias honestas') + ': ' + (result.reason || '—') + '. ' + t('No se inventó nada; prueba con otra consulta.'), 'warn') : null,
        suggested.length ? el('div', { class: 'row' }, el('span', { class: 'small muted', text: t('Sugerencias') + ':' }), suggested) : null,
        warnings,
        rows.length ? el('div', null, rows.map(function (row) { return obsRow(row, { searchItem: row }); })) : (result.no_match ? null : emptyState('⌕', 'Sin resultados'))
      );
      setChildren(resultBox, content);
      const qs = new URLSearchParams({ q: query }).toString();
      history.replaceState(null, '', '#/search?' + qs);
    } catch (err) {
      if (!isCurrent(seq)) return;
      setChildren(resultBox, errorBox(err, null));
    }
  }
  const form = el('form', { class: 'card stack', on: { submit: function (ev) { ev.preventDefault(); runSearch(); } } },
    el('div', { class: 'row' }, queryInput, el('button', { type: 'submit', class: 'btn btn-primary' }, t('Buscar'))),
    el('div', { class: 'filters' },
      field('Modo', modeSelect), field('Tipo', typeSelect), field('Estado', statusSelect), field('Ámbito', scopeSelect), field('Límite', limitInput),
      el('div', { class: 'field' }, el('span', { class: 'field-label', text: t('Opciones') }), forceNoMatch)
    )
  );
  setView(seq, el('div', { class: 'stack' },
    pageHead({ eyebrow: t('Explorar'), title: 'Búsqueda', lede: t('Búsqueda léxica FTS5 o híbrida local opt-in, con fusión RRF, cobertura de términos y no-match honesto. Aplicada sobre tu proyecto y ámbito visibles.') }),
    form,
    resultBox
  ));
  if (presetQuery) runSearch();
}

// ── Assist ─────────────────────────────────────────────────────────────────
async function viewAssist(route, seq) {
  const kindSelect = selectBox([{ value: 'start', label: 'start (arranque de tarea)' }, { value: 'stuck', label: 'stuck (desatascar)' }, { value: 'workflow', label: 'workflow (flujo)' }], 'start', null);
  const projectField = projectInput(state.project || (state.projects[0] ? state.projects[0].name : 'general'));
  const intentInput = textarea({ rows: '3', placeholder: t('Intención o problema actual') });
  const filesInput = textarea({ rows: '3', placeholder: t('Archivos relevantes, uno por línea') });
  const scopeSelect = selectBox(scopeOptions(), '', null);
  const budgetInput = input({ type: 'number', min: '256', placeholder: t('Presupuesto en bytes (opcional)') });
  const compactBox = checkBox('Formato compacto', false, null);
  const forceNoMatch = checkBox('Forzar no-match', false, null);
  const resultBox = el('div', { class: 'card', role: 'status', 'aria-live': 'polite' }, emptyState('✧', 'Sin resultado', t('Pide contexto presupuestado: skills, handoffs y observaciones relevantes.')));
  async function runAssist() {
    setChildren(resultBox, el('div', { class: 'loading', text: t('Preparando asistencia…') }));
    try {
      const body = { kind: kindSelect.value, files: splitLines(filesInput.value), compact: checkBoxChecked(compactBox), force_no_match: checkBoxChecked(forceNoMatch) };
      if (projectField.value.trim()) body.project = projectField.value.trim();
      if (intentInput.value.trim()) body.intent = intentInput.value.trim();
      if (scopeSelect.value) body.scopes = [scopeSelect.value];
      const budget = Number(budgetInput.value);
      if (Number.isFinite(budget) && budget > 0) body.max_bytes = budget;
      const result = await api('/api/v1/assist', { method: 'POST', body: body });
      if (!isCurrent(seq)) return;
      const bits = [
        badge('kind: ' + result.kind, 'accent'), badge(t('Proyecto') + ': ' + result.project, 'info'),
        badge(fmtBytes(result.bytes) + ' / ' + fmtBytes(result.budget_bytes), result.truncated ? 'warn' : 'ok'),
        result.compact ? badge('compact', 'muted') : null,
        badge(t('Modo') + ': ' + (result.embedding_mode || 'lexical'), 'muted'),
        result.no_match ? badge('no_match', 'warn') : null,
        result.must_review ? badge(t('Requiere revisión'), 'warn') : null
      ];
      const content = el('div', { class: 'stack' },
        el('div', { class: 'row' }, bits),
        result.truncated ? noticeBox(t('Contenido truncado') + ': ' + t('original') + ' ' + fmtBytes(result.original_bytes) + ' · ' + t('límite') + ' ' + fmtBytes(result.limit_bytes), 'warn') : null,
        result.no_match ? noticeBox(t('Sin coincidencias suficientes') + ': ' + (result.no_match_reason || '—') + (result.suggested_queries && result.suggested_queries.length ? ' · ' + t('Sugerencias') + ': ' + result.suggested_queries.join(', ') : ''), 'warn') : null,
        result.next_actions && result.next_actions.length ? el('div', { class: 'stack-sm' }, el('h3', { class: 'small muted', text: t('Próximas acciones') }), el('ul', { class: 'prose-list' }, result.next_actions.map(function (a) { return el('li', { text: a }); }))) : null,
        result.text ? el('pre', { class: 'pre', text: result.text }) : null,
        (result.skills && result.skills.length) ? el('div', { class: 'stack-sm' }, el('h3', { class: 'small muted', text: t('Skills sugeridas') }), el('div', { class: 'list' }, result.skills.map(function (sk) {
          return el('div', { class: 'list-item' }, el('div', { class: 'list-main' }, el('a', { class: 'list-title', href: skillHref(sk.id), text: sk.name }), el('div', { class: 'list-meta' }, badge('v' + sk.version, 'muted'), badge(sk.scope, 'muted'), sk.must_confirm ? badge(t('Confirmar antes de aplicar'), 'warn') : null, el('span', { text: sk.reason || '' }))), copyIdButton(sk.id));
        }))) : null,
        (result.handoffs && result.handoffs.length) ? el('div', { class: 'stack-sm' }, el('h3', { class: 'small muted', text: 'Handoffs' }), el('div', { class: 'list' }, result.handoffs.map(function (cardItem) { return assistCardRow(cardItem); }))) : null,
        (result.observations && result.observations.length) ? el('div', { class: 'stack-sm' }, el('h3', { class: 'small muted', text: t('Observaciones') }), el('div', { class: 'list' }, result.observations.map(function (cardItem) { return assistCardRow(cardItem); }))) : null,
        result.project_context ? jsonDetails('Project context', result.project_context) : null
      );
      setChildren(resultBox, content);
    } catch (err) {
      if (!isCurrent(seq)) return;
      setChildren(resultBox, errorBox(err, null));
    }
  }
  function assistCardRow(cardItem) {
    return el('div', { class: 'list-item' },
      el('div', { class: 'list-main' },
        el('a', { class: 'list-title', href: observationHref(cardItem.id), text: cardItem.title || shortId(cardItem.id) }),
        el('div', { class: 'list-meta' }, badge(typeLabel(cardItem.type), 'accent'), badge(scopeLabel(cardItem.scope), 'muted'), badge(cardItem.freshness_state === 'needs_review' ? t('Revisar') : t('Fresca'), cardItem.freshness_state === 'needs_review' ? 'warn' : 'ok'), cardItem.injection_suspicious ? badge(t('Inyección sospechosa'), 'bad') : null, el('span', { text: fmtDate(cardItem.updated_at) })),
        cardItem.snippet ? el('p', { class: 'snippet', text: cardItem.snippet }) : null
      ),
      copyIdButton(cardItem.id)
    );
  }
  const form = el('form', { class: 'card stack', on: { submit: function (ev) { ev.preventDefault(); runAssist(); } } },
    el('div', { class: 'form-grid' },
      field('Tipo', kindSelect), field('Proyecto', projectField), field('Ámbito', scopeSelect), field('Presupuesto (bytes)', budgetInput),
      el('div', { class: 'span-all' }, field('Intención', intentInput)),
      el('div', { class: 'span-all' }, field('Archivos', filesInput, t('Uno por línea'))),
      el('div', { class: 'span-all row' }, compactBox, forceNoMatch)
    ),
    el('div', { class: 'row' }, el('button', { type: 'submit', class: 'btn btn-primary' }, t('Preparar asistencia')))
  );
  setView(seq, el('div', { class: 'stack' },
    pageHead({ eyebrow: t('Explorar'), title: 'Asistencia', lede: t('Contexto presupuestado para agentes: skills aprobadas, handoffs, observaciones y contexto de proyecto, con truncado UTF-8 seguro y no-match honesto.') }),
    form,
    resultBox
  ));
}

// ── System ─────────────────────────────────────────────────────────────────
async function viewSystem(route, seq) {
  async function fetchHealth() {
    try {
      const response = await fetch('/api/v1/health', { credentials: 'same-origin', headers: { accept: 'application/json' } });
      const raw = await response.text();
      let payload = null;
      try { payload = JSON.parse(raw); } catch (err) { payload = null; }
      if (response.status === 401) { handleUnauthorized(); return null; }
      return payload && payload.data ? payload.data : null;
    } catch (err) { return null; }
  }
  const owner = isOwner();
  const approver = canApprove();
  const governanceRole = roleIs('owner', 'approver', 'metrics');
  const results = await Promise.all([
    fetchHealth(),
    safeCall(api('/api/v1/stats')),
    safeCall(api('/api/v1/embeddings/status')),
    safeCall(api('/api/v1/obsidian/status')),
    safeCall(api('/api/v1/mcp-profile')),
    approver ? safeCall(api('/api/v1/repair/preview')) : Promise.resolve({ ok: false, skipped: true }),
    governanceRole ? safeCall(api('/api/v1/metrics/team?days=30')) : Promise.resolve({ ok: false, skipped: true }),
    owner ? safeCall(api('/api/v1/tokens')) : Promise.resolve({ ok: false, skipped: true }),
    owner ? safeCall(api('/api/v1/memberships')) : Promise.resolve({ ok: false, skipped: true }),
    safeCall(api('/api/v1/automation/status'))
  ]);
  if (!isCurrent(seq)) return;
  const health = results[0];
  const stats = results[1].ok ? results[1].value : null;
  const embeddings = results[2].ok ? results[2].value : null;
  const obsidian = results[3].ok ? results[3].value : null;
  const mcpProfile = results[4].ok ? results[4].value : null;
  const repair = results[5].ok ? results[5].value : null;
  const teamMetrics = results[6].ok ? results[6].value : null;
  const tokens = results[7].ok ? (results[7].value.tokens || []) : [];
  const memberships = results[8].ok ? (results[8].value.memberships || []) : [];
  const automationStatus = results[9].ok ? results[9].value : null;
  const me = state.me;
  const settings = (me && me.workspace_settings) || {};

  // Health & backup
  const healthCard = card({
    title: t('Salud del sistema'),
    sub: health ? (t('Comprobado') + ': ' + fmtDate(health.checked_at)) : '',
    actions: health ? badge(health.status || (health.healthy ? 'ok' : 'unhealthy'), health.status === 'ok' ? 'ok' : health.status === 'degraded' ? 'warn' : 'bad') : null,
    body: health ? el('div', { class: 'stack' },
      kvList([['Versión', health.version], ['Schema', String(health.schema_version)], ['Perfil', health.profile || 'server'], ['Backup', health.backup && health.backup.detail ? health.backup.detail : '—']]),
      el('ul', { class: 'checklist' }, (health.checks || []).map(function (check) {
        return el('li', null, el('span', { class: 'check-icon ' + (check.ok ? 'ok' : 'bad'), text: check.ok ? '✓' : '✕' }), el('div', null, el('strong', { text: check.id + (check.critical ? ' · ' + t('crítico') : '') }), el('div', { class: 'small muted', text: check.detail })));
      }))
    ) : errorBox(new Error(t('No se pudo obtener el estado de salud.')), function () { renderRoute(); })
  });
  const backup = health && health.backup ? health.backup : null;
  const backupCard = card({
    title: t('Backup'),
    actions: owner ? button(t('Crear backup cifrado'), function () { openBackupModal(); }, { small: true, kind: 'primary' }) : null,
    body: el('div', { class: 'stack' },
      backup ? el('div', { class: 'stack-sm' },
        el('div', { class: 'row' }, badge(backup.ok ? t('Al día') : backup.exists ? t('Caducado') : t('Sin backup'), backup.ok ? 'ok' : 'warn'), backup.verified ? badge(t('Verificado'), 'accent') : null),
        el('p', { class: 'small muted', text: backup.detail }),
        kvList([['Existe', backup.exists ? t('Sí') : t('No')], ['Creado', backup.created_at ? fmtDate(backup.created_at) : '—'], ['Edad (h)', backup.age_hours !== null && backup.age_hours !== undefined ? String(Math.round(backup.age_hours * 10) / 10) : '—'], ['Máx. edad (h)', String(backup.max_age_hours)]])
      ) : emptyState('⛁', 'Sin datos de backup'),
      el('p', { class: 'small faint', text: t('Los backups se cifran con AES-256-GCM y scrypt. La passphrase se envía solo en el cuerpo y nunca se guarda. Restaura siempre con el servicio parado mediante "memorium restore".') }),
      !owner ? noticeBox(t('Solo owner puede crear backups.'), 'info') : null
    )
  });

  // Workspace & settings
  const settingsSummary = SETTINGS_FIELDS.map(function (spec) {
    const value = settings[spec.key];
    return el('div', { class: 'row-between' }, el('span', { class: 'small muted', text: t(spec.label) }), el('span', { class: 'badge badge-muted', text: value === undefined || value === null ? '—' : String(value) }));
  });
  function openSettingsModal() {
    if (!owner) { showToast(t('Permisos insuficientes para esta acción.'), 'warn'); return; }
    const controls = [];
    const body = el('div', { class: 'form-grid' });
    for (let i = 0; i < SETTINGS_FIELDS.length; i += 1) {
      const spec = SETTINGS_FIELDS[i];
      const current = settings[spec.key];
      if (spec.type === 'boolean') {
        const box = checkBox(spec.label + ' (actual: ' + String(current) + ')', !!current, null);
        const wrap = el('div', { class: 'field' }, box);
        wrap.appendChild(el('span', { class: 'hint', text: spec.key }));
        body.appendChild(wrap);
        controls.push({ spec: spec, control: box, original: !!current });
      } else if (spec.type === 'select') {
        const select = selectBox(spec.options.map(function (v) { return { value: v, label: v }; }), String(current || spec.options[0]), null);
        body.appendChild(field(spec.label, select, spec.key));
        controls.push({ spec: spec, control: select, original: current });
      } else {
        const numberInput = input({ type: 'number', min: '1', value: current !== undefined && current !== null ? String(current) : '' });
        body.appendChild(field(spec.label, numberInput, spec.key));
        controls.push({ spec: spec, control: numberInput, original: current });
      }
    }
    openEditor({
      title: 'Ajustes del workspace', submitLabel: 'Guardar ajustes',
      content: [noticeBox(t('Los cambios de política se aplican en servidor y quedan auditados. Cambiar prompts/private/drafts afecta la frontera de privacidad; revisa el impacto antes de guardar.'), 'warn'), body],
      onSubmit: async function () {
        const overrides = {};
        for (let i = 0; i < controls.length; i += 1) {
          const item = controls[i];
          if (item.spec.type === 'boolean') {
            const value = checkBoxChecked(item.control);
            if (value !== item.original) overrides[item.spec.key] = value;
          } else if (item.spec.type === 'select') {
            if (item.control.value !== String(item.original)) overrides[item.spec.key] = item.control.value;
          } else if (item.control.value !== '' && Number(item.control.value) !== Number(item.original)) {
            overrides[item.spec.key] = Number(item.control.value);
          }
        }
        if (Object.keys(overrides).length === 0) { showToast(t('Sin cambios'), 'info'); return true; }
        const result = await api('/api/v1/workspaces/settings', { method: 'PATCH', body: { overrides: overrides } });
        showToast(t('Ajustes guardados'), 'ok');
        try { state.me = await api('/api/v1/me'); } catch (err) { /* ignore */ }
        renderRoute(); return true;
      }
    });
  }
  const workspaceCard = card({
    title: t('Workspace y sesión'),
    actions: owner ? button(t('Editar ajustes'), function () { openSettingsModal(); }, { small: true }) : null,
    body: el('div', { class: 'stack' },
      kvList([
        ['Workspace', (me.workspace && me.workspace.name) + ' (' + (me.workspace && me.workspace.slug) + ')'],
        ['Tipo', (me.workspace && me.workspace.kind) || '—'], ['Rol', me.role], ['Actor', me.actor ? me.actor.display_name + ' (' + me.actor.actor_key + ')' : '—'],
        ['Auth', me.auth_kind], ['Token prefix', me.token_prefix || '—'],
        ['Scopes', me.scopes && Object.keys(me.scopes).length ? pretty(me.scopes) : t('Sin restricciones')],
        ['Modo', isLocalMode() ? t('Modo local (loopback, sin transporte compartido)') : t('Modo servidor (transporte compartido, privacidad estricta)')]
      ]),
      el('details', null, el('summary', { text: t('Resumen de ajustes') }), el('div', { class: 'stack-sm' }, settingsSummary), jsonDetails('Ajustes completos', settings))
    )
  });

  // Export / import
  const exportProject = projectInput(state.project);
  const includePrompts = checkBox('Incluir prompts (si la política lo permite)', false, null);
  const includeDrafts = checkBox('Incluir borradores', true, null);
  const includeArchived = checkBox('Incluir archivadas', true, null);
  const exportForm = el('div', { class: 'stack' },
    el('div', { class: 'form-grid' }, field('Proyecto', exportProject), el('div', { class: 'span-all row' }, includePrompts, includeDrafts, includeArchived)),
    el('div', { class: 'row' }, canApprove() ? button(t('Exportar JSON'), async function () {
      try {
        const query = buildQuery({ project: exportProject.value.trim() || undefined, include_prompts: checkBoxChecked(includePrompts) ? 'true' : undefined, include_drafts: checkBoxChecked(includeDrafts) ? 'true' : undefined, include_archived: checkBoxChecked(includeArchived) ? 'true' : undefined });
        const data = await api('/api/v1/export' + query);
        const json = JSON.stringify(data, null, 2);
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const linkEl = el('a', { href: url, download: 'memorium-export-' + new Date().toISOString().slice(0, 10) + '.json' });
        document.body.appendChild(linkEl);
        linkEl.click();
        document.body.removeChild(linkEl);
        window.setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
        showToast(t('Exportación preparada') + ' · ' + fmtBytes(blob.size), 'ok');
      } catch (err) { showErrorToast(err); }
    }, { kind: 'primary' }) : noticeBox(t('Tu rol no puede exportar (owner/approver).'), 'info'))
  );
  const importFile = el('input', { type: 'file', accept: 'application/json,.json', class: 'input' });
  const importArea = textarea({ rows: '4', placeholder: t('Pega aquí el JSON de exportación') });
  importFile.addEventListener('change', function () {
    const file = importFile.files && importFile.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function () { importArea.value = String(reader.result || ''); };
    reader.onerror = function () { showToast(t('No se pudo leer el archivo.'), 'bad'); };
    reader.readAsText(file);
  });
  const importForm = owner ? el('div', { class: 'stack' },
    noticeBox(t('La importación reemplaza/crea datos según el payload verificado y su checksum. Es una operación de owner y queda auditada; revisa el export antes de importar.'), 'warn'),
    el('div', { class: 'form-grid' }, field('Archivo JSON', importFile, t('O pega el contenido abajo')), el('div', { class: 'span-all' }, field('JSON de exportación', importArea))),
    el('div', { class: 'row' }, button(t('Importar JSON'), async function () {
      const text = importArea.value.trim();
      if (!text) { showToast(t('Pega o carga un JSON de exportación.'), 'warn'); return; }
      let payload;
      try { payload = JSON.parse(text); } catch (err) { showToast(t('JSON inválido: ' + err.message), 'bad'); return; }
      const ok = await confirmDialog({ title: 'Confirmar importación', message: t('Se importará el payload verificado en el workspace actual. ¿Continuar?'), confirmLabel: t('Importar'), danger: true });
      if (!ok) return;
      try {
        const result = await api('/api/v1/import', { method: 'POST', body: { payload: payload } });
        showToast(t('Importación completada') + ' · ' + (result.counts ? pretty(result.counts) : ''), 'ok');
        importArea.value = '';
        await refreshShellData();
        renderRoute();
      } catch (err) { showErrorToast(err); }
    }, { kind: 'danger' }))
  ) : noticeBox(t('Solo owner puede importar datos.'), 'info');
  const exportImportCard = card({
    title: t('Exportar e importar'),
    sub: t('Export v2 verificado por checksum; private y prompts excluidos por defecto'),
    body: el('div', { class: 'grid grid-2' },
      el('div', { class: 'stack-sm' }, el('h3', { class: 'small muted', text: t('Exportar') }), exportForm),
      el('div', { class: 'stack-sm' }, el('h3', { class: 'small muted', text: t('Importar') }), importForm)
    )
  });

  // Repair
  const repairBox = approver ? el('div', { class: 'stack' },
    repair ? el('div', { class: 'stack-sm' },
      el('div', { class: 'row' }, badge(t('Acciones seguras') + ': ' + fmtNumber(repair.total_actions), repair.total_actions > 0 ? 'warn' : 'ok'), badge(t('Conflictos abiertos') + ': ' + fmtNumber(repair.issues && repair.issues.open_conflicts), repair.issues && repair.issues.open_conflicts ? 'bad' : 'muted'), badge(t('Batches incompletos') + ': ' + fmtNumber(repair.issues && repair.issues.incomplete_batches), 'muted')),
      repair.actions && repair.actions.length ? el('div', { class: 'list' }, repair.actions.map(function (action) {
        return el('div', { class: 'list-item' }, el('div', { class: 'list-main' }, el('div', { class: 'row' }, el('span', { class: 'list-title', text: action.id }), badge(action.count + ' ' + t('entidades'), action.count > 0 ? 'warn' : 'muted'), action.safe ? badge(t('segura'), 'ok') : badge(t('no automática'), 'bad'), action.reversible ? badge(t('reversible'), 'muted') : null), el('p', { class: 'snippet', text: action.description })));
      })) : emptyState('✓', 'Nada que reparar'),
      noticeBox(t('Repair no borra contenido ni resuelve conflictos: solo acciones seguras y reversibles. Aplicar requiere confirmación explícita.'), 'info'),
      owner ? button(t('Aplicar repair'), async function () {
        const ok = await confirmDialog({ title: 'Aplicar repair', message: t('Se aplicarán las acciones seguras de repair. ¿Continuar?'), confirmLabel: 'Aplicar', danger: true });
        if (!ok) return;
        try { const result = await api('/api/v1/repair', { method: 'POST', body: { confirm: true } }); showToast(t('Repair aplicado') + (result && result.preview ? ' · ' + fmtNumber(result.preview.total_actions) + ' ' + t('acciones') : ''), 'ok'); renderRoute(); }
        catch (err) { showErrorToast(err); }
      }, { kind: 'danger', small: true }) : null
    ) : noticeBox(t('No se pudo cargar la vista previa de repair.'), 'warn')
  ) : noticeBox(t('Solo owner/approver pueden previsualizar repair.'), 'info');

  // Tokens & memberships
  function openCreateTokenModal() {
    const actorKeyInput = input({ type: 'text', value: me.actor ? me.actor.actor_key : 'local-user' });
    const actorNameInput = input({ type: 'text', placeholder: t('Nombre visible (opcional)'), autocomplete: 'off' });
    const roleSelect = selectBox([{ value: 'member', label: 'member' }, { value: 'reader', label: 'reader' }, { value: 'approver', label: 'approver' }, { value: 'metrics', label: 'metrics' }, { value: 'owner', label: 'owner' }], 'member', null);
    const labelInput = input({ type: 'text', placeholder: 'dashboard token', autocomplete: 'off' });
    const daysInput = input({ type: 'number', min: '1', placeholder: '30', value: '30' });
    const projectsInput = input({ type: 'text', placeholder: t('Proyectos permitidos (opcional, separados por comas)') });
    const scopesInput = input({ type: 'text', placeholder: t('Ámbitos permitidos (project, team, global)') });
    const profileSelect = selectBox([{ value: '', label: t('Perfil MCP automático') }, { value: 'core', label: 'core' }, { value: 'agent', label: 'agent' }, { value: 'admin', label: 'admin' }], '', null);
    const bodyEl = el('div', { class: 'form-grid' },
      field('Actor key', actorKeyInput), field('Nombre del actor', actorNameInput), field('Rol', roleSelect), field('Etiqueta', labelInput),
      field('Caduca en (días)', daysInput), el('div', { class: 'span-all' }, field('Proyectos', projectsInput)), el('div', { class: 'span-all' }, field('Scopes', scopesInput)), field('Perfil MCP', profileSelect)
    );
    openEditor({
      title: 'Crear token de API', submitLabel: 'Crear token',
      content: [noticeBox(t('El token se muestra una sola vez; se guarda solo su hash scrypt. No se almacena en el navegador ni en localStorage.'), 'warn'), bodyEl],
      onSubmit: async function () {
        const body = { actor_key: actorKeyInput.value.trim(), role: roleSelect.value };
        if (!body.actor_key) throw new Error(t('Actor key obligatorio.'));
        if (actorNameInput.value.trim()) body.actor_name = actorNameInput.value.trim();
        if (labelInput.value.trim()) body.label = labelInput.value.trim();
        const days = Number(daysInput.value);
        if (Number.isFinite(days) && days > 0) body.expires_in_days = Math.round(days);
        const scopes = {};
        if (splitCsv(projectsInput.value).length) scopes.projects = splitCsv(projectsInput.value);
        if (splitCsv(scopesInput.value).length) scopes.scopes = splitCsv(scopesInput.value);
        if (profileSelect.value) scopes.profile = profileSelect.value;
        if (Object.keys(scopes).length) body.scopes = scopes;
        const result = await api('/api/v1/tokens', { method: 'POST', body: body });
        window.setTimeout(function () {
          showSecretModal('Token creado', result.token, function () { refreshShellData().then(function () { renderRoute(); }).catch(function () { /* ignore */ }); });
        }, 0);
        return true;
      }
    });
  }
  function openCreateBootstrapModal() {
    const actorKeyInput = input({ type: 'text', value: me.actor ? me.actor.actor_key : 'local-user' });
    const expiresInput = input({ type: 'number', min: '1', value: '15' });
    openEditor({
      title: 'Crear bootstrap token', submitLabel: 'Crear bootstrap',
      content: [noticeBox(t('Token de un solo uso para canjear por una sesión de UI. Se muestra una vez y caduca.'), 'warn'), el('div', { class: 'form-grid' }, field('Actor key', actorKeyInput), field('Caduca en (minutos)', expiresInput))],
      onSubmit: async function () {
        const body = {};
        if (actorKeyInput.value.trim()) body.actor_key = actorKeyInput.value.trim();
        const minutes = Number(expiresInput.value);
        if (Number.isFinite(minutes) && minutes > 0) body.expires_minutes = Math.round(minutes);
        const result = await api('/api/v1/workspaces/bootstrap-token', { method: 'POST', body: body });
        const token = result.token || result.bootstrap_token;
        window.setTimeout(function () {
          showSecretModal('Bootstrap token', String(token), function () { renderRoute(); });
        }, 0);
        return true;
      }
    });
  }
  function openAddMembershipModal() {
    const actorKeyInput = input({ type: 'text', placeholder: 'actor-key', autocomplete: 'off' });
    const actorNameInput = input({ type: 'text', placeholder: t('Nombre visible'), autocomplete: 'off' });
    const roleSelect = selectBox([{ value: 'member', label: 'member' }, { value: 'reader', label: 'reader' }, { value: 'approver', label: 'approver' }, { value: 'metrics', label: 'metrics' }, { value: 'owner', label: 'owner' }], 'member', null);
    const kindSelect = selectBox([{ value: 'user', label: 'user' }, { value: 'agent', label: 'agent' }, { value: 'service', label: 'service' }], 'user', null);
    openEditor({
      title: 'Añadir miembro', submitLabel: 'Añadir',
      content: [el('div', { class: 'form-grid' }, field('Actor key', actorKeyInput), field('Nombre visible', actorNameInput), field('Rol', roleSelect), field('Tipo de actor', kindSelect))],
      onSubmit: async function () {
        if (!actorKeyInput.value.trim()) throw new Error(t('Actor key obligatorio.'));
        const body = { actor_key: actorKeyInput.value.trim(), role: roleSelect.value, actor_kind: kindSelect.value };
        if (actorNameInput.value.trim()) body.actor_name = actorNameInput.value.trim();
        await api('/api/v1/memberships', { method: 'POST', body: body });
        showToast(t('Miembro añadido/actualizado'), 'ok'); renderRoute(); return true;
      }
    });
  }
  const securityCard = owner ? card({
    title: t('Tokens y miembros'),
    sub: t('Metadatos solamente; los secretos se muestran una única vez'),
    actions: el('div', { class: 'row' }, button(t('Crear token'), openCreateTokenModal, { small: true, kind: 'primary' }), button(t('Bootstrap token'), openCreateBootstrapModal, { small: true, kind: 'ghost' }), button(t('Añadir miembro'), openAddMembershipModal, { small: true, kind: 'ghost' })),
    body: el('div', { class: 'stack' },
      el('h3', { class: 'small muted', text: 'Tokens (' + tokens.length + ')' }),
      tokens.length === 0 ? emptyState('◇', 'Sin tokens') : el('div', { class: 'table-wrap' }, el('table', null,
        el('thead', null, el('tr', null, el('th', { text: 'prefix' }), el('th', { text: t('Etiqueta') }), el('th', { text: 'scopes' }), el('th', { text: t('Caduca') }), el('th', { text: t('Revocado') }), el('th', { text: t('Último uso') }), el('th', { text: '' }))),
        el('tbody', null, tokens.map(function (token) {
          return el('tr', null,
            el('td', { class: 'mono tiny', text: token.prefix }), el('td', { text: token.label || '—' }),
            el('td', null, el('span', { class: 'mono tiny', text: Object.keys(token.scopes || {}).length ? JSON.stringify(token.scopes) : '—' })),
            el('td', { class: 'small', text: token.expires_at ? fmtDate(token.expires_at) : t('Sin caducidad') }),
            el('td', { class: 'small', text: token.revoked_at ? fmtDate(token.revoked_at) : '—' }),
            el('td', { class: 'small', text: token.last_used_at ? fmtDate(token.last_used_at) : '—' }),
            el('td', null, token.revoked_at ? null : button(t('Revocar'), async function () {
              const ok = await confirmDialog({ title: 'Revocar token', message: t('El token dejará de autenticar inmediatamente. ¿Continuar?'), confirmLabel: 'Revocar', danger: true });
              if (!ok) return;
              try { await api('/api/v1/tokens/' + encodeURIComponent(token.id) + '/revoke', { method: 'POST', body: {} }); showToast(t('Token revocado'), 'ok'); renderRoute(); }
              catch (err) { showErrorToast(err); }
            }, { small: true, kind: 'danger' }))
          );
        }))
      )),
      el('h3', { class: 'small muted', text: t('Miembros') + ' (' + memberships.length + ')' }),
      memberships.length === 0 ? emptyState('◇', 'Sin miembros') : el('div', { class: 'table-wrap' }, el('table', null,
        el('thead', null, el('tr', null, el('th', { text: 'actor_key' }), el('th', { text: t('Nombre') }), el('th', { text: 'kind' }), el('th', { text: t('Rol') }), el('th', { text: '' }))),
        el('tbody', null, memberships.map(function (membership) {
          return el('tr', null,
            el('td', { class: 'mono tiny', text: membership.actor_key }), el('td', { text: membership.display_name }), el('td', { text: membership.actor_kind }), el('td', null, badge(membership.role, membership.role === 'owner' ? 'accent' : 'muted')),
            el('td', null, membership.actor_id === (me.actor && me.actor.id) ? null : button(t('Quitar'), async function () {
              const ok = await confirmDialog({ title: 'Quitar miembro', message: t('¿Quitar a') + ' ' + membership.actor_key + '?', confirmLabel: t('Quitar'), danger: true });
              if (!ok) return;
              try { await api('/api/v1/memberships/' + encodeURIComponent(membership.actor_id), { method: 'DELETE' }); showToast(t('Miembro eliminado'), 'ok'); renderRoute(); }
              catch (err) { showErrorToast(err); }
            }, { small: true, kind: 'ghost' }))
          );
        }))
      ))
    )
  }) : null;

  // Embeddings / Obsidian / MCP / Metrics
  const embeddingsCard = card({
    title: 'Embeddings locales',
    sub: 'opt-in · sin proveedor externo por defecto',
    actions: approver && embeddings ? button(t('Reindexar'), async function () {
      const ok = await confirmDialog({ title: 'Reindexar embeddings', message: t('Se recalcularán los vectores locales para observaciones elegibles (private excluida). ¿Continuar?'), confirmLabel: 'Reindexar' });
      if (!ok) return;
      try { const result = await api('/api/v1/embeddings/reindex', { method: 'POST', body: { all_projects: true } }); showToast(t('Reindexado') + ': ' + result.indexed + ' ' + t('indexados') + ', ' + result.skipped_private + ' private', 'ok'); renderRoute(); }
      catch (err) { showErrorToast(err); }
    }, { small: true }) : null,
    body: embeddings ? el('div', { class: 'stack' }, el('div', { class: 'row' }, badge(embeddings.enabled ? t('Activado') : t('Desactivado'), embeddings.enabled ? 'ok' : 'muted'), badge('provider: ' + embeddings.provider, 'muted'), badge('storage: ' + embeddings.storage, 'muted')), kvList([
      ['Modelo', embeddings.model], ['base_url_configurada', embeddings.base_url_configured ? t('Sí') : t('No')], ['Motivo', embeddings.reason || '—'],
      ['Vectores almacenados', fmtNumber(embeddings.stored_vectors)], ['Elegibles', fmtNumber(embeddings.eligible_observations)], ['Faltantes', fmtNumber(embeddings.missing_vectors)], ['Obsoletos', fmtNumber(embeddings.stale_vectors)], ['min_cosine', String(embeddings.min_cosine)]
    ]), el('p', { class: 'small faint', text: t('Embeddings solo locales y opt-in: nunca se envían private, prompts ni secretos; ante fallo se usa fallback léxico.') })) : errorBox(new Error(t('No se pudo consultar embeddings.')), null)
  });
  const obsidianCard = card({
    title: 'Obsidian',
    sub: 'espejo en {vault}/memorium/ e índice de solo lectura',
    body: obsidian ? el('div', { class: 'stack' }, el('div', { class: 'row' }, badge(obsidian.vault_path_configured ? t('Vault configurado') : t('Sin vault'), obsidian.vault_path_configured ? 'ok' : 'muted'), badge(obsidian.namespace_present ? t('Namespace presente') : t('Namespace ausente'), obsidian.namespace_present ? 'ok' : 'muted'), badge('writebacks: ' + fmtNumber(obsidian.pending_writebacks), obsidian.pending_writebacks ? 'warn' : 'muted')), kvList([
      ['sync_state_entries', obsidian.sync_state_entries !== null && obsidian.sync_state_entries !== undefined ? fmtNumber(obsidian.sync_state_entries) : '—'], ['graph_config', obsidian.graph_config_present ? t('Presente') : t('Ausente')],
      ['Índice', obsidian.index ? fmtNumber(obsidian.index.entry_count) + ' ' + t('entradas') + ' · ' + fmtDate(obsidian.index.last_scan_at) : t('Sin indexar')]
    ]), el('p', { class: 'small faint', text: t('En servidor, el acceso al vault requiere MEMORIUM_VAULT_ROOTS. Export/importación y writeback se gestionan desde CLI o API autenticada.') })) : errorBox(new Error(t('No se pudo consultar Obsidian.')), null)
  });
  const mcpCard = card({
    title: 'MCP',
    body: mcpProfile ? el('div', { class: 'stack' }, el('div', { class: 'row' }, badge('profile: ' + mcpProfile.profile, 'accent'), badge(String(mcpProfile.tools || '—'), 'muted')), el('p', { class: 'small faint', text: t('Perfiles MCP: core 8, agent 38, admin 64 herramientas. El perfil se deriva del rol/scopes del token; el dashboard no amplía permisos.') })) : errorBox(new Error(t('No se pudo consultar MCP.')), null)
  });
  const automationPolicy = automationStatus ? (automationStatus.automation || {}) : null;
  const automationQueues = automationStatus ? (automationStatus.queues || {}) : {};
  const automationRuns = automationStatus ? (automationStatus.last_runs || []) : [];
  const automationPresetSelect = automationPolicy ? selectBox([{ value: 'personal', label: 'personal' }, { value: 'conservative', label: 'conservative' }], String(automationPolicy.preset === 'personal' ? 'personal' : 'conservative'), null) : null;
  const automationCard = automationPolicy ? card({
    title: t('Automatización'),
    sub: t('Política de automatización y bandeja de trabajo'),
    actions: owner ? el('div', { class: 'row' }, button(automationPolicy.enabled ? t('Desactivar') : t('Activar'), async function () {
      try {
        await api('/api/v1/workspaces/settings', { method: 'PATCH', body: { overrides: { automation: { enabled: !automationPolicy.enabled } } } });
        showToast(automationPolicy.enabled ? t('Automatización desactivada') : t('Automatización activada'), 'ok');
        try { state.me = await api('/api/v1/me'); } catch (err) { /* ignore */ }
        renderRoute();
      } catch (err) { showErrorToast(err); }
    }, { small: true, kind: 'ghost' }), button(t('Ejecutar automatización'), async function () {
      try {
        const result = await api('/api/v1/automation/run', { method: 'POST', body: { dry_run: false } });
        showToast(t('Automatización ejecutada') + ' · ' + String(result.counts && result.counts.resolved !== undefined ? result.counts.resolved : 0) + ' ' + t('decisiones'), 'ok');
        renderRoute();
      } catch (err) { showErrorToast(err); }
    }, { small: true, kind: 'primary' })) : (approver ? button(t('Ejecutar automatización'), async function () {
      try {
        const result = await api('/api/v1/automation/run', { method: 'POST', body: { dry_run: false } });
        showToast(t('Automatización ejecutada') + ' · ' + String(result.counts && result.counts.resolved !== undefined ? result.counts.resolved : 0) + ' ' + t('decisiones'), 'ok');
        renderRoute();
      } catch (err) { showErrorToast(err); }
    }, { small: true, kind: 'primary' }) : null),
    body: el('div', { class: 'stack' },
      el('div', { class: 'row' },
        badge(automationPolicy.enabled ? t('Activado') : t('Desactivado'), automationPolicy.enabled ? 'ok' : 'muted'),
        badge('preset: ' + String(automationPolicy.preset || '—'), 'accent'),
        badge('v' + String(automationPolicy.version || 1), 'muted'),
        badge(t('Cola de trabajo') + ': ' + fmtNumber(automationStatus.total_pending || 0), automationStatus.total_pending ? 'warn' : 'muted')
      ),
      el('div', { class: 'row' }, Object.keys(automationQueues).map(function (queue) {
        const info = automationQueues[queue] || {};
        return badge(queue + ': ' + fmtNumber(info.pending || 0) + ' · ' + String(info.mode || '—'), info.pending ? 'warn' : 'muted');
      })),
      el('div', { class: 'row' }, Object.keys(automationPolicy.categories || {}).map(function (queue) {
        const info = (automationPolicy.categories || {})[queue] || {};
        return badge(queue + '=' + String(info.mode || '—') + ' ≥' + String(info.min_confidence !== undefined ? info.min_confidence : '—'), info.mode === 'auto' ? 'accent' : 'muted');
      })),
      owner ? el('div', { class: 'row' },
        field('Preset', automationPresetSelect),
        button(t('Aplicar preset'), async function () {
          try {
            await api('/api/v1/workspaces/settings', { method: 'PATCH', body: { overrides: { automation: { preset: String((automationPresetSelect && automationPresetSelect.value) || 'conservative') } } } });
            showToast(t('Preset aplicado'), 'ok');
            try { state.me = await api('/api/v1/me'); } catch (err) { /* ignore */ }
            renderRoute();
          } catch (err) { showErrorToast(err); }
        }, { small: true })
      ) : null,
      automationRuns.length ? el('p', { class: 'small muted', text: t('Última ejecución') + ': ' + String(automationRuns[0].trigger || '—') + ' · ' + String(automationRuns[0].status || '—') + ' · ' + fmtDate(automationRuns[0].started_at || '') + ' · ' + JSON.stringify(automationRuns[0].summary && automationRuns[0].summary.counts ? automationRuns[0].summary.counts : {}) }) : el('p', { class: 'small faint', text: t('Sin ejecuciones todavía') }),
      noticeBox(t('La automatización determinista solo aplica categorías en modo auto según la política del workspace; las decisiones quedan auditadas.'), 'info')
    )
  }) : card({ title: t('Automatización'), body: errorBox(new Error(t('No se pudo consultar la automatización.')), null) });
  const metricsCard = teamMetrics ? card({
    title: 'Métricas de equipo (30 días)',
    sub: t('k-anonymity') + ': mínimo ' + ((teamMetrics.suppression && teamMetrics.suppression.min_active_actors) || '—') + ' ' + t('actores'),
    body: el('div', { class: 'stack' },
      teamMetrics.totals_suppressed ? noticeBox(t('Totales suprimidos por k-anonymity (pocos actores activos).'), 'warn') : el('div', { class: 'grid grid-kpi' },
        kpiCard({ label: 'Actores activos', value: teamMetrics.totals && teamMetrics.totals.active_actors !== null ? fmtNumber(teamMetrics.totals.active_actors) : '—' }),
        kpiCard({ label: 'Eventos', value: teamMetrics.totals && teamMetrics.totals.events !== null ? fmtNumber(teamMetrics.totals.events) : '—' }),
        kpiCard({ label: 'Búsquedas', value: teamMetrics.totals && teamMetrics.totals.searches !== null ? fmtNumber(teamMetrics.totals.searches) : '—' }),
        kpiCard({ label: 'No-match', value: teamMetrics.totals && teamMetrics.totals.no_matches !== null ? fmtNumber(teamMetrics.totals.no_matches) : '—' }),
        kpiCard({ label: 'Saves', value: teamMetrics.totals && teamMetrics.totals.saves !== null ? fmtNumber(teamMetrics.totals.saves) : '—' }),
        kpiCard({ label: 'Skill outcomes', value: teamMetrics.totals && teamMetrics.totals.skill_outcomes !== null ? fmtNumber(teamMetrics.totals.skill_outcomes) : '—' })
      ),
      el('p', { class: 'small faint', text: teamMetrics.basis || 'never_content' }),
      jsonDetails('Detalle', { suppression: teamMetrics.suppression, freshness: teamMetrics.freshness, weak_topics: teamMetrics.weak_topics, days: teamMetrics.suppressed_days })
    )
  }) : null;

  const content = [
    pageHead({ eyebrow: t('Operaciones'), title: 'Sistema', lede: t('Salud, backup, ajustes, export/import, seguridad, repair y diagnósticos. Todo reutiliza servicios reales de MemoriuM con RBAC y auditoría.'), actions: [button(t('Actualizar'), function () { renderRoute(); })] }),
    el('div', { class: 'grid grid-2' }, healthCard, backupCard),
    el('div', { class: 'grid grid-2' }, workspaceCard, card({ title: t('Diagnóstico'), body: el('div', { class: 'stack' }, stats ? kvList([
      ['Schema', String(stats.schema_version)], ['Workspace', stats.workspace_slug], ['Proyectos', fmtNumber(stats.projects)],
      ['Sesiones', fmtNumber(stats.sessions && stats.sessions.total) + ' · ' + t('activas') + ' ' + fmtNumber(stats.sessions && stats.sessions.active) + ' · ' + t('finalizadas') + ' ' + fmtNumber(stats.sessions && stats.sessions.finalized)],
      ['Ledger total', fmtNumber(stats.ledger && stats.ledger.total)], ['Retención', t('advisory') + ' · ' + t('sin borrado automático')]
    ]) : null, stats ? jsonDetails('Stats completos', stats) : null, el('p', { class: 'small faint', text: t('Las métricas son medidas desde SQLite y ledger_events; nunca incluyen contenido.') })) })),
    exportImportCard,
    automationCard,
    el('div', { class: 'grid grid-2' }, card({ title: 'Repair', sub: t('Solo acciones seguras y reversibles'), body: repairBox }), metricsCard),
    securityCard,
    el('div', { class: 'grid grid-3' }, embeddingsCard, obsidianCard, mcpCard)
  ];
  setView(seq, el('div', { class: 'stack' }, content));
}

function showSecretModal(title, token, onClose) {
  const dialog = openEditor({
    title: title,
    submitLabel: 'Hecho',
    cancelLabel: null,
    content: [
      noticeBox(t('Cópialo ahora: no se volverá a mostrar.'), 'ok'),
      field('Token', el('pre', { class: 'pre', text: token })),
      el('div', { class: 'row' }, button(t('Copiar token'), async function () {
        try { await navigator.clipboard.writeText(token); showToast(t('Copiado'), 'ok'); }
        catch (err) { showToast(t('No se pudo copiar al portapapeles.'), 'warn'); }
      }, { kind: 'primary' }))
    ],
    onSubmit: function () { return true; }
  });
  dialog.addEventListener('close', function () { if (onClose) onClose(); }, { once: true });
}

function openBackupModal() {
  if (!isOwner()) { showToast(t('Permisos insuficientes para esta acción.'), 'warn'); return; }
  const passInput = input({ type: 'password', autocomplete: 'new-password', placeholder: t('Mínimo 8 caracteres') });
  const resultBox = el('div', { class: 'stack-sm' });
  const dialog = openEditor({
    title: 'Crear backup cifrado', submitLabel: 'Crear backup',
    content: [
      noticeBox(t('El backup se cifra con AES-256-GCM y scrypt. La passphrase viaja solo en el cuerpo de la petición (loopback/TLS), no se guarda ni se registra. Para restaurar usa "memorium restore" con la misma passphrase y el servicio parado.'), 'info'),
      field('Contraseña de backup', passInput, t('Mínimo 8 caracteres. No se guarda ni se registra en logs.')),
      resultBox
    ],
    onSubmit: async function () {
      const passphrase = passInput.value;
      if (passphrase.length < 8) throw new Error(t('La contraseña debe tener al menos 8 caracteres.'));
      const result = await api('/api/v1/dashboard/backup', { method: 'POST', body: { passphrase: passphrase } });
      passInput.value = '';
      showToast(t('Backup creado') + ' · ' + result.file, 'ok');
      setChildren(resultBox, el('div', { class: 'notice ok stack-sm' },
        el('strong', { text: t('Backup creado y verificado') }),
        kvList([['Archivo', result.file], ['Manifiesto', result.manifest_file], ['Tamaño', fmtBytes(result.bytes)], ['Creado', fmtDate(result.created_at)], ['sha256 cifrado', result.encrypted_sha256], ['sha256 snapshot', result.database_sha256]])
      ));
      return false;
    }
  });
  dialog.addEventListener('close', function () {
    if (state.route.name === 'system') renderRoute();
  }, { once: true });
}
`;
