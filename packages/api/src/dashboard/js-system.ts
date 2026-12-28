export const JS_SYSTEM = String.raw`
const CHECKS = {
  database: msg('Base de datos accesible'), migrations: msg('Esquema al día'), schema: msg('Tablas completas'), integrity: msg('Datos íntegros'), foreign_keys: msg('Referencias correctas'),
  fts: msg('Índice de búsqueda'), audit_chain: msg('Cadena de auditoría intacta'), ledger: msg('Registro de actividad'), backup: msg('Copia de seguridad reciente'), sync: msg('Sincronización')
};
const EVENTS = {
  save: msg('Guardado'), update: msg('Editado'), delete: msg('Eliminado'), get: msg('Consultado'), pin: msg('Fijado'), search: msg('Búsqueda'), no_match: msg('Búsqueda sin resultado'), assist: msg('Contexto para un agente'), context: msg('Contexto leído'), review: msg('Revisión'),
  judge: msg('Relación decidida'), consolidate: msg('Memorias fusionadas'), consolidate_preview: msg('Vista previa de fusión'), timeline: msg('Línea de tiempo'), session_start: msg('Sesión iniciada'), session_end: msg('Sesión cerrada'), session_summary: msg('Resumen de sesión'), session_finalize: msg('Sesión cerrada con resumen'),
  skill_outcome: msg('Resultado de una skill'), skill_load: msg('Skill leída'), skill_candidate: msg('Idea de skill'), decision_evaluate: msg('Regla consultada'), decision_rule_save: msg('Regla guardada'), decision_rule_decide: msg('Regla decidida'), project_context_save: msg('Contexto guardado'), project_context_delete: msg('Contexto eliminado'),
  approval: msg('Aprobación'), automation_decision: msg('Decisión de la bandeja'), save_prompt: msg('Prompt guardado'), alias_add: msg('Alias añadido'), export: msg('Exportación'), import: msg('Importación'), health: msg('Comprobación de salud'), migration: msg('Migración'), sync: msg('Sincronización'), embeddings_reindex: msg('Índice por significado rehecho'), obsidian_export: msg('Copia a Obsidian'), vault_index: msg('Notas indexadas'), vault_search: msg('Búsqueda en notas'), vault_writeback: msg('Cambio desde Obsidian')
};
const FAULTS = {
  database: msg('No se puede abrir la base de datos'), migrations: msg('El esquema no coincide con esta versión. Reinicia MemoriuM.'), schema: msg('Faltan tablas'), integrity: msg('Hay datos dañados'), foreign_keys: msg('Hay referencias rotas'),
  fts: msg('El índice de búsqueda está desfasado'), audit_chain: msg('La cadena de auditoría está rota'), ledger: msg('El registro de actividad falla'), backup: msg('Falta una copia de seguridad reciente'), sync: msg('La sincronización necesita atención')
};
function eventLabel(value) { return EVENTS[value] ? t(EVENTS[value]) : String(value || '—'); }

async function viewSystem(route, seq) {
  const days = ['7', '90'].indexOf(route.query.get('days')) !== -1 ? route.query.get('days') : '30';
  const results = await Promise.all([settle(api('/api/v1/health', { lenient: true, quiet401: true })), api('/api/v1/dashboard/overview' + buildQuery(scoped({ days: days }))), settle(api('/api/v1/stats')), roleIs('owner', 'metrics') ? settle(api('/api/v1/metrics/team?days=30')) : Promise.resolve({ ok: false })]);
  if (!isCurrent(seq)) return;
  const health = results[0].ok ? results[0].value : null;
  const data = results[1];
  const totals = data.totals || {};
  const observations = data.observations || {};
  const checks = health ? health.checks || [] : [];
  const broken = checks.filter(function (item) { return !item.ok; });
  const serious = broken.some(function (item) { return item.critical; });
  const backup = (health && health.backup) || data.backup;
  const team = results[3].ok ? results[3].value : null;
  const line = function (item, detail) {
    const texts = item.ok ? CHECKS : FAULTS;
    return el('li', { class: item.ok ? 'ok' : item.critical ? 'no' : 'warn' }, icon(item.ok ? 'check' : 'alert'), el('span', null, texts[item.id] ? t(texts[item.id]) : item.id, detail ? el('small', { text: item.detail }) : null));
  };
  paint(seq, [pageHead([button(t('Comprobar de nuevo'), reload, { icon: 'refresh' })]), el('div', { class: 'columns' },
    el('div', { class: 'column-main' },
      el('section', { class: 'block' }, el('p', { class: 'lead', text: !health ? t('No se ha podido comprobar el estado.') : serious ? t('Hay un problema grave que conviene mirar ya.') : broken.length ? t('Todo funciona. Hay algo que mejorar.') : t('Todo funciona.') }), !health ? errorBox(results[0].error) : null,
        broken.length ? el('ul', { class: 'checks' }, broken.map(function (item) { return line(item, item.critical); })) : null, checks.length ? fold(tn(checks.length, t('Ver la comprobación'), t('Ver las {n} comprobaciones', { n: checks.length })), el('ul', { class: 'checks' }, checks.map(function (item) { return line(item, true); }))) : null),
      block(t('Actividad'), activityChart((data.activity && data.activity.series) || []), segmented(t('Periodo'), [['7', t('7 días')], ['30', t('30 días')], ['90', t('90 días')]], days, function (value) { setQuery({ days: value }); })),
      block(t('Qué hay guardado'), el('div', { class: 'thirds' },
        el('div', null, el('h3', { text: t('Por tipo') }), bars((observations.by_type || []).map(function (item) { return [typeLabel(item.type), item.count]; }))),
        el('div', null, el('h3', { text: t('Por ámbito') }), bars((observations.by_scope || []).map(function (item) { return [scopeLabel(item.scope), item.count]; })), el('h3', { text: t('Por estado') }), bars((observations.by_status || []).map(function (item) { return [STATUS_TEXT[item.status] ? t(STATUS_TEXT[item.status]) : item.status, item.count]; }))),
        el('div', null, el('h3', { text: t('Etiquetas más usadas') }), (data.top_tags || []).length ? el('p', { class: 'tags' }, data.top_tags.map(function (item) { return el('a', { class: 'tag', href: hrefTo('observations', '', { tag: item.tag }) }, item.tag, el('small', { text: fmtNumber(item.count) })); })) : el('p', { class: 'quiet', text: t('Ninguna todavía.') }))))),
    el('div', { class: 'column-side' },
      block(t('Copia de seguridad'), [el('p', { class: 'lead lead-small', text: !backup ? t('No se puede consultar.') : !backup.exists ? t('Aún no hay ninguna.') : backup.ok ? t('Al día.') : t('Se ha quedado antigua.') }), backup && backup.exists ? facts([[t('Última'), fmtDate(backup.created_at)], [t('Verificada'), backup.verified ? t('Sí') : t('No')], [t('Se avisa a las'), t('{n} horas', { n: backup.max_age_hours })]]) : null,
        isOwner() ? el('div', null, button(t('Crear copia'), openBackup, { kind: backup && backup.ok ? '' : 'primary' })) : el('p', { class: 'quiet', text: t('Solo un propietario puede crearla.') })]),
      block(t('En cifras'), facts([[t('Memorias'), fmtNumber(totals.observations)], [t('Proyectos'), fmtNumber(totals.projects)], [t('Sesiones'), fmtNumber(totals.sessions)], [t('Skills aprobadas'), t('{n} de {m}', { n: fmtNumber(totals.approved_skills), m: fmtNumber(totals.skills) })], [t('Relaciones'), fmtNumber(totals.relations)], [t('Búsquedas sin resultado'), fmtNumber((data.weak_topics || []).reduce(function (sum, item) { return sum + (Number(item.count) || 0); }, 0))]])),
      team ? block(t('Uso en equipo'), team.totals_suppressed ? el('p', { class: 'quiet', text: t('Hay pocas personas activas. Para no señalar a nadie, no se muestran cifras.') }) : facts([[t('Personas y agentes activos'), fmtNumber(team.totals.active_actors)], [t('Movimientos'), fmtNumber(team.totals.events)], [t('Búsquedas'), fmtNumber(team.totals.searches)], [t('Sin resultado'), fmtNumber(team.totals.no_matches)], [t('Guardados'), fmtNumber(team.totals.saves)], [t('Resultados de skills'), fmtNumber(team.totals.skill_outcomes)]])) : null,
      el('div', null, results[2].ok ? rawJson(t('Diagnóstico completo'), results[2].value) : null, team ? rawJson(t('Métricas completas'), team) : null)))]);
}
function openBackup() {
  if (!isOwner()) return;
  const phrase = input({ type: 'password', autocomplete: 'new-password', required: true, minlength: '8' });
  const again = input({ type: 'password', autocomplete: 'new-password', required: true });
  openDrawer({ title: t('Crear copia de seguridad'), submit: t('Crear copia'), content: [el('p', { class: 'quiet', text: t('Se guarda cifrada en este equipo. Sin la contraseña nadie puede abrirla, tampoco MemoriuM: apúntala en tu gestor.') }), field(t('Contraseña'), phrase, t('Mínimo 8 caracteres. No se guarda.')), field(t('Repítela'), again)], onSubmit: async function () {
    if (phrase.value.length < 8) throw new Error(t('La contraseña necesita al menos 8 caracteres.'));
    if (phrase.value !== again.value) throw new Error(t('Las contraseñas no coinciden.'));
    const result = await post('/api/v1/dashboard/backup', { passphrase: phrase.value });
    phrase.value = '';
    again.value = '';
    window.setTimeout(function () { openDrawer({ title: t('Copia creada y verificada'), content: [facts([[t('Archivo'), mono(result.file)], [t('Manifiesto'), mono(result.manifest_file)], [t('Tamaño'), fmtBytes(result.bytes)], [t('Creada'), fmtDate(result.created_at)], [t('Huella del archivo'), mono(result.encrypted_sha256)], [t('Huella de los datos'), mono(result.database_sha256)]]), el('p', { class: 'quiet', text: t('Para recuperarla, para MemoriuM y ejecuta "memorium restore" con la misma contraseña.') })], onClose: function () { afterChange().catch(toastError); } }); }, 0);
    return true;
  } });
}

async function viewSync(route, seq) {
  const results = await Promise.all([settle(api('/api/v1/sync/status')), settle(api('/api/v1/sync/conflicts?limit=200')), settle(api('/api/v1/sync/queue?limit=100')), canApprove() ? settle(api('/api/v1/migrations/batches')) : Promise.resolve({ ok: false })]);
  if (!isCurrent(seq)) return;
  if (!results[0].ok) throw results[0].error;
  const data = results[0].value;
  const conflicts = results[1].ok ? results[1].value.conflicts || [] : [];
  const queue = results[2].ok ? results[2].value.queue || [] : [];
  const batches = results[3].ok ? results[3].value.batches || [] : [];
  const open = conflicts.filter(function (item) { return item.status === 'open'; });
  const targets = data.targets || [];
  const failed = (data.queue && data.queue.failed) || 0;
  const resolve = function (conflict, resolution) { return async function () {
    if (resolution === 'take_remote' && !(await confirmBox({ title: t('¿Usar la versión que llega?'), message: t('Reemplaza la que tienes en este equipo. El historial conserva la anterior.'), confirm: t('Usar la que llega'), danger: true }))) return;
    await post('/api/v1/sync/conflicts/' + encodeURIComponent(conflict.id) + '/resolve', { resolution: resolution });
    toast(doneLabel(resolution));
    await afterChange();
  }; };
  paint(seq, [pageHead(canWrite() ? [busyButton(t('Ver qué se compartiría'), async function () {
    const pull = await api('/api/v1/sync/pull?since=0&limit=20');
    openDrawer({ title: t('Cambios disponibles para otros equipos'), wide: true, content: [el('p', { class: 'quiet', text: t('Solo es una consulta: no envía ni aplica nada.') }), (pull.items || []).length ? rows(pull.items.map(function (item) { const node = row({ title: entityLabel(item.entity) + ' ' + shortId(item.entity_id), meta: [item.op, timeNode(item.accepted_at), t('Número {n}', { n: item.server_seq })] }); node.appendChild(rawJson(t('Datos completos'), item.payload)); return node; })) : blank(t('Nada que compartir'), ''), rawJson(t('Qué se excluye siempre'), pull.policy)] });
  })] : []), el('div', { class: 'reading' },
    el('p', { class: 'lead', text: open.length ? tn(open.length, t('Hay una versión en conflicto.'), t('Hay {n} versiones en conflicto.', { n: open.length })) : failed ? tn(failed, t('Un envío ha fallado.'), t('{n} envíos han fallado.', { n: failed })) : targets.length ? t('Todo sincronizado.') : t('Este equipo trabaja solo. No envía nada a ningún sitio.') }),
    (data.corrupt_chunks || []).length ? notice(t('Hay archivos de sincronización dañados: {list}', { list: data.corrupt_chunks.map(function (item) { return item.chunk_id; }).join(', ') }), 'bad') : null,
    conflicts.length ? block(t('Versiones en conflicto'), conflicts.map(function (conflict) {
      return el('article', { class: 'paper' }, meta(entityLabel(conflict.entity), shortId(conflict.entity_id), statusOf(conflict.status), timeNode(conflict.created_at), conflict.resolution ? doneLabel(conflict.resolution) : null), el('div', { class: 'versus' }, versionCard(t('La tuya'), conflict.local_payload, conflict.local_revision), versionCard(t('La que llega'), conflict.incoming_payload, conflict.incoming_revision)),
        conflict.status === 'open' && canWrite() ? el('div', { class: 'decide-row' }, busyButton(t('Quedarme con la mía'), resolve(conflict, 'keep_local'), { kind: 'primary' }), busyButton(t('Usar la que llega'), resolve(conflict, 'take_remote')), busyButton(t('Descartar'), resolve(conflict, 'dismissed'))) : null);
    })) : null,
    targets.length ? block(t('Con quién se sincroniza'), table([t('Destino'), t('Tipo'), t('Dónde'), t('Última recepción'), t('Último envío')], targets.map(function (item) { return [mono(item.target_key), item.kind, item.location, item.last_pull_at ? timeNode(item.last_pull_at) : '', item.last_push_at ? timeNode(item.last_push_at) : '']; }))) : el('p', { class: 'quiet', text: t('Para compartir entre equipos usa "memorium sync". Puedes elegir una carpeta Git o tu propio servidor.') }),
    queue.length ? block(t('Cola de envío'), table([t('Qué'), t('Cambio'), t('Estado'), { num: t('Intentos') }, t('Error'), t('Desde')], queue.map(function (item) { return [entityLabel(item.entity) + ' ' + shortId(item.entity_id), item.op, statusOf(item.status), String(item.attempts), item.last_error, timeNode(item.created_at)]; }))) : null,
    batches.length ? block(t('Importaciones'), rows(batches.map(function (batch) {
      const node = row({ title: t('Importación de {source}', { source: batch.legacy_source || batch.kind }), meta: [statusOf(batch.status), timeNode(batch.created_at), batch.shadow ? t('De prueba') : null] });
      const undo = isOwner() && batch.status !== 'rolled_back' && String(batch.kind || '').indexOf('engram') !== -1;
      node.appendChild(el('span', { class: 'row-actions' }, undo ? button(t('Deshacer'), async function () {
        if (!(await confirmBox({ title: t('¿Deshacer esta importación?'), message: t('Se retira todo lo que trajo.'), confirm: t('Deshacer'), danger: true, typed: batch.id }))) return;
        try { await post('/api/v1/migrations/rollback', { batch_id: batch.id }); toast(t('Importación deshecha')); await afterChange(); } catch (err) { toastError(err); }
      }, { small: true, kind: 'danger' }) : null));
      node.appendChild(rawJson(t('Qué trajo'), batch.counts));
      return node;
    }))) : null,
    fold(t('Ficha técnica'), facts([[t('Este equipo'), mono(data.node_id || '—')], [t('Cambios registrados'), fmtNumber(data.mutations)], [t('En el manifiesto'), fmtNumber(data.manifest_entries)], [t('Bloques aplicados'), fmtNumber(data.applied_chunks)], [t('Bloques pendientes'), fmtNumber(data.pending_chunks)], [t('Marcas de borrado'), fmtNumber(data.tombstones)]])))]);
}

async function viewLedger(route, seq) {
  const get = function (key) { return route.query.get(key) || ''; };
  const data = await api('/api/v1/ledger' + buildQuery({ limit: 200, event_type: get('event_type'), entity_type: get('entity_type'), entity_id: get('entity_id') }));
  if (!isCurrent(seq)) return;
  const events = data.events || [];
  const id = input({ type: 'search', value: get('entity_id'), placeholder: t('Identificador'), 'aria-label': t('Identificador'), 'data-search': '1', on: { change: function () { setQuery({ entity_id: id.value.trim() }); } } });
  const any = t('Cualquiera');
  const days = {};
  events.forEach(function (event) { const day = new Date(event.ts).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }); (days[day] = days[day] || []).push(event); });
  paint(seq, [pageHead(), el('div', { class: 'reading' },
    el('div', { class: 'list-tools' }, select([['', t('Toda la actividad')]].concat(choices(EVENTS)), get('event_type'), function (value) { setQuery({ event_type: value }); }, { 'aria-label': t('Qué pasó') }), select([['', any]].concat(['observation', 'skill', 'session', 'project', 'workspace', 'prompt'].map(function (key) { return [key, entityLabel(key)]; })), get('entity_type'), function (value) { setQuery({ entity_type: value }); }, { 'aria-label': t('Sobre qué') }), id),
    events.length ? Object.keys(days).map(function (day) { return block(day, el('ol', { class: 'log log-wide' }, days[day].map(function (event) {
      const known = event.entity_id && ['observation', 'skill', 'session', 'project_context'].indexOf(event.entity_type) !== -1;
      return el('li', null, el('time', { datetime: event.ts, text: new Date(event.ts).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) }), el('details', { class: 'event' }, el('summary', null, eventLabel(event.event_type), known ? el('small', { text: entityLabel(event.entity_type) + ' ' + shortId(event.entity_id) }) : null),
        facts([[t('Entidad'), event.entity_id ? entityLink(event.entity_type, event.entity_id) : null], [t('Sesión'), event.session_id ? entityLink('session', event.session_id) : null], [t('Quién'), event.actor_id ? mono(event.actor_id) : null], [t('Proyecto'), event.project_id ? mono(event.project_id) : null], [t('Duración'), event.latency_ms === null || event.latency_ms === undefined ? null : Math.round(event.latency_ms) + ' ms'], [t('Tokens aproximados'), event.tokens_estimate ? fmtNumber(event.tokens_estimate) : null], [t('Huella de la consulta'), event.query_hash ? mono(shortId(event.query_hash)) : null], [t('Tipo interno'), mono(event.event_type)], event.metadata && Object.keys(event.metadata).length ? [t('Detalles'), el('pre', { class: 'code', text: pretty(event.metadata) })] : null])));
    }))); }) : blank(t('No hay actividad con esos filtros'), ''),
    el('p', { class: 'quiet', text: t('Se guarda qué pasó y cuándo, nunca el contenido. Se muestran los últimos {n} movimientos.', { n: fmtNumber(data.limit || 200) }) }))]);
}
async function viewAudit(route, seq) {
  const data = await api('/api/v1/audit?limit=200&verify=true');
  if (!isCurrent(seq)) return;
  const entries = data.entries || [];
  const proof = data.verification || {};
  paint(seq, [pageHead([button(t('Verificar de nuevo'), reload, { icon: 'refresh' })]), el('div', { class: 'reading' },
    el('p', { class: 'lead', text: proof.ok ? t('La cadena está intacta: nadie ha tocado el registro.') : t('La cadena está rota en la entrada {n}.', { n: proof.broken_at_seq }) }),
    proof.ok ? el('p', { class: 'quiet', text: t('{n} entradas verificadas. Cada una lleva la huella de la anterior.', { n: fmtNumber(proof.entries) }) }) : notice(t('Alguien o algo ha modificado el registro fuera de MemoriuM. Conserva una copia antes de seguir.') + (proof.reason ? ' ' + proof.reason : ''), 'bad'),
    entries.length ? el('ol', { class: 'log log-wide' }, entries.map(function (entry) {
      return el('li', null, el('time', { datetime: entry.ts, title: fmtDate(entry.ts), text: fmtDay(entry.ts) }), el('details', { class: 'event' }, el('summary', null, el('code', { class: 'mono', text: entry.action }), entry.entity_type ? el('small', { text: entityLabel(entry.entity_type) + ' ' + shortId(entry.entity_id) }) : null),
        facts([[t('Entrada'), String(entry.seq)], [t('Cuándo'), fmtDate(entry.ts)], [t('Quién'), mono(entry.actor_id || '—')], [t('Entidad'), entry.entity_id ? entityLink(entry.entity_type, entry.entity_id) : null], [t('Huella'), mono(entry.hash)], [t('Huella anterior'), mono(entry.prev_hash || '—')], entry.payload && Object.keys(entry.payload).length ? [t('Detalles'), el('pre', { class: 'code', text: pretty(entry.payload) })] : null])));
    })) : blank(t('Todavía no hay entradas'), ''))]);
}

const ROLE_HELP = { owner: msg('Todo, incluidos permisos y copias'), approver: msg('Aprueba y decide'), member: msg('Lee y escribe'), reader: msg('Solo lee'), metrics: msg('Solo cifras, sin contenido') };
function roleSelect(value) { return select(['member', 'reader', 'approver', 'metrics', 'owner'].map(function (role) { return [role, roleLabel(role) + ': ' + t(ROLE_HELP[role]).toLowerCase()]; }), value); }
async function viewAccess(route, seq) {
  const results = await Promise.all([api('/api/v1/tokens'), api('/api/v1/memberships')]);
  if (!isCurrent(seq)) return;
  const tokens = results[0].tokens || [];
  const live = tokens.filter(function (token) { return !token.revoked_at; });
  const members = results[1].memberships || [];
  const tokenRow = function (token) {
    const limits = token.scopes || {};
    const expired = token.expires_at && Date.parse(token.expires_at) < Date.now();
    const node = row({ title: token.label || token.prefix, tone: token.revoked_at || expired ? 'faint' : '', meta: [mono(token.prefix), token.revoked_at ? status(t('Revocado'), 'plain') : expired ? status(t('Caducado'), 'plain') : token.expires_at ? t('Caduca {when}', { when: fmtAgo(token.expires_at) }) : t('No caduca'), token.last_used_at ? t('Usado {when}', { when: fmtAgo(token.last_used_at) }) : t('Sin usar'), limits.projects ? t('Proyectos: {list}', { list: limits.projects.join(', ') }) : null, limits.scopes ? t('Ámbitos: {list}', { list: limits.scopes.map(scopeLabel).join(', ') }) : null, limits.profile ? t('Perfil {name}', { name: limits.profile }) : null] });
    if (!token.revoked_at) node.appendChild(el('span', { class: 'row-actions' }, button(t('Revocar'), async function () {
      if (!(await confirmBox({ title: t('¿Revocar este token?'), message: t('Quien lo use dejará de tener acceso al momento.'), confirm: t('Revocar'), danger: true }))) return;
      try { await post('/api/v1/tokens/' + encodeURIComponent(token.id) + '/revoke'); toast(t('Token revocado')); await reload(); } catch (err) { toastError(err); }
    }, { small: true, kind: 'danger' })));
    return node;
  };
  paint(seq, [pageHead([button(t('Crear token'), tokenForm, { icon: 'plus', kind: 'primary' })]), el('div', { class: 'reading' },
    block(t('Tokens'), [live.length ? rows(live.map(tokenRow)) : el('p', { class: 'quiet', text: t('Ninguno activo. Crea uno para conectar un agente u otro equipo.') }), tokens.length > live.length ? fold(t('Revocados ({n})', { n: tokens.length - live.length }), rows(tokens.filter(function (token) { return token.revoked_at; }).map(tokenRow))) : null]),
    block(t('Personas y agentes'), rows(members.map(function (member) {
      const self = state.me.actor && member.actor_id === state.me.actor.id;
      const node = row({ title: member.display_name || member.actor_key, meta: [roleLabel(member.role), mono(member.actor_key), self ? t('Tú') : null] });
      if (!self) node.appendChild(el('span', { class: 'row-actions' }, button(t('Quitar'), async function () {
        if (!(await confirmBox({ title: t('¿Quitar a {who}?', { who: member.display_name || member.actor_key }), message: t('Perderá el acceso a este espacio.'), confirm: t('Quitar'), danger: true }))) return;
        try { await api('/api/v1/memberships/' + encodeURIComponent(member.actor_id), { method: 'DELETE' }); toast(t('Acceso retirado')); await reload(); } catch (err) { toastError(err); }
      }, { small: true })));
      return node;
    })), button(t('Añadir'), memberForm, { small: true })),
    block(t('Entrar desde otro navegador'), [el('p', { class: 'quiet', text: t('Un token de arranque sirve una sola vez y caduca en minutos.') }), el('div', null, button(t('Crear token de arranque'), bootstrapForm))]))]);
}
function showSecret(title, secret) {
  window.setTimeout(function () { openDrawer({ title: title, content: [notice(t('Cópialo ahora. No se volverá a mostrar.'), 'warn'), el('pre', { class: 'code secret', text: secret }), el('div', null, button(t('Copiar'), function () { copy(secret); }, { kind: 'primary', icon: 'copy' }))], onClose: function () { reload(); } }); }, 0);
}
function ownRoleChange(key, role) {
  if (state.me.actor && key === state.me.actor.actor_key && role !== state.me.role) throw new Error(t('Ese identificador es el tuyo y perderías tu rol de {role}. Usa otro para dar menos permisos.', { role: roleLabel(state.me.role).toLowerCase() }));
}
function tokenForm() {
  const label = input({ placeholder: t('Portátil, servidor, agente') });
  const actor = input({ required: true, placeholder: 'claude-code' });
  const actorName = input({});
  const role = roleSelect('member');
  const days = input({ type: 'number', min: '1', value: '30' });
  const projects = input({});
  const scopes = input({ placeholder: 'project, team' });
  const profile = select([['', t('Según el rol')], ['core', 'core'], ['agent', 'agent'], ['admin', 'admin']], '');
  openDrawer({ title: t('Crear token'), submit: t('Crear token'), content: [formGrid(wide(field(t('Para qué es'), label)), wide(field(t('Qué puede hacer'), role)), field(t('Caduca en días'), days), field(t('Quién lo usa'), actor, t('Un identificador. Si ya existe, pasa a tener el rol que elijas.')), wide(el('details', { class: 'fold' }, el('summary', { text: t('Limitar el acceso') }), el('div', { class: 'fold-body form' }, wide(field(t('Solo estos proyectos'), projects, t('Separados por comas. Vacío: todos.'))), field(t('Solo estos ámbitos'), scopes), field(t('Perfil MCP'), profile), field(t('Nombre visible'), actorName)))))],
    onSubmit: async function () {
      ownRoleChange(actor.value.trim(), role.value);
      const body = { actor_key: actor.value.trim(), role: role.value };
      if (actorName.value.trim()) body.actor_name = actorName.value.trim();
      if (label.value.trim()) body.label = label.value.trim();
      if (Number(days.value) > 0) body.expires_in_days = Math.round(Number(days.value));
      const limits = {};
      if (splitCsv(projects.value).length) limits.projects = splitCsv(projects.value);
      if (splitCsv(scopes.value).length) limits.scopes = splitCsv(scopes.value);
      if (profile.value) limits.profile = profile.value;
      if (Object.keys(limits).length) body.scopes = limits;
      showSecret(t('Token creado'), (await post('/api/v1/tokens', body)).token);
      return true;
    } });
}
function bootstrapForm() {
  const actor = input({ value: state.me.actor ? state.me.actor.actor_key : 'local-user', required: true });
  const minutes = input({ type: 'number', min: '1', value: '15' });
  openDrawer({ title: t('Crear token de arranque'), submit: t('Crear'), content: [formGrid(field(t('Quién lo usa'), actor), field(t('Caduca en minutos'), minutes))], onSubmit: async function () {
    const body = { actor_key: actor.value.trim() };
    if (Number(minutes.value) > 0) body.expires_minutes = Math.round(Number(minutes.value));
    const result = await post('/api/v1/workspaces/bootstrap-token', body);
    showSecret(t('Token de arranque'), String(result.token || result.bootstrap_token));
    return true;
  } });
}
function memberForm() {
  const actor = input({ required: true });
  const name = input({});
  const role = roleSelect('member');
  const kind = select([['user', t('Persona')], ['agent', t('Agente')], ['service', t('Servicio')]], 'user');
  openDrawer({ title: t('Añadir a alguien'), submit: t('Añadir'), content: [formGrid(field(t('Identificador'), actor), field(t('Nombre visible'), name), field(t('Qué es'), kind), field(t('Qué puede hacer'), role))], onSubmit: async function () {
    ownRoleChange(actor.value.trim(), role.value);
    const body = { actor_key: actor.value.trim(), role: role.value, actor_kind: kind.value };
    if (name.value.trim()) body.actor_name = name.value.trim();
    await post('/api/v1/memberships', body);
    toast(t('Acceso concedido'));
    await reload();
    return true;
  } });
}

async function viewData(route, seq) {
  const repair = await settle(api('/api/v1/repair/preview'));
  if (!isCurrent(seq)) return;
  const project = select([['', t('Todos los proyectos')]].concat(state.projects.map(function (item) { return [item.name, item.name]; })), state.project);
  const drafts = check(t('Incluir borradores'), true);
  const archived = check(t('Incluir archivadas'), true);
  const prompts = check(t('Incluir prompts'), false, null, t('Solo si la política lo permite.'));
  const file = el('input', { type: 'file', accept: 'application/json,.json', class: 'input' });
  const pasted = textarea({ rows: '4', placeholder: '{ … }' });
  const plan = repair.ok ? repair.value : null;
  const actions = plan ? (plan.actions || []).filter(function (item) { return item.count > 0; }) : [];
  const REPAIRS = { requeue_offline_queue: t('Reintentar envíos que fallaron'), reset_rejected_chunks: t('Volver a leer bloques rechazados') };
  paint(seq, [pageHead(), el('div', { class: 'reading' },
    block(t('Llévate tus datos'), [el('p', { class: 'quiet', text: t('Un archivo JSON con su suma de comprobación. Lo privado nunca se incluye.') }), field(t('Proyecto'), project), el('div', { class: 'check-row' }, drafts, archived, prompts), el('div', null, busyButton(t('Descargar'), async function () {
      const data = await api('/api/v1/export' + buildQuery({ project: project.value, include_prompts: prompts.isOn() ? 'true' : '', include_drafts: drafts.isOn() ? 'true' : '', include_archived: archived.isOn() ? 'true' : '' }));
      const text = JSON.stringify(data, null, 2);
      download('memorium-export-' + new Date().toISOString().slice(0, 10) + '.json', 'application/json', text);
      toast(t('Descarga lista: {size}', { size: fmtBytes(new Blob([text]).size) }));
    }, { kind: 'primary' }))]),
    block(t('Trae datos de otro MemoriuM'), isOwner() ? [el('p', { class: 'quiet', text: t('Pensado para estrenar un MemoriuM vacío. Si algo del archivo ya existe aquí, no se importa nada.') }), field(t('Archivo exportado'), file), el('details', { class: 'fold' }, el('summary', { text: t('O pega el contenido') }), el('div', { class: 'fold-body' }, field(t('JSON'), pasted))), el('div', null, busyButton(t('Importar'), async function () {
      const text = file.files && file.files[0] ? await file.files[0].text() : pasted.value.trim();
      if (!text) { toast(t('Elige un archivo o pega su contenido.'), 'warn'); return; }
      let payload = null;
      try { payload = JSON.parse(text); } catch (err) { toast(t('Ese archivo no es un JSON válido.'), 'bad'); return; }
      if (!(await confirmBox({ title: t('¿Importar estos datos?'), message: t('Se comprueba el archivo y entra todo o nada.'), confirm: t('Importar'), danger: true }))) return;
      await post('/api/v1/import', { payload: payload });
      toast(t('Datos importados'));
      await refreshShellData();
      renderShell();
      await reload();
    }))] : el('p', { class: 'quiet', text: t('Solo un propietario puede importar.') })),
    block(t('Reparar'), !plan ? errorBox(repair.error) : [el('p', { class: 'quiet', text: actions.length ? t('Hay arreglos seguros que se pueden aplicar. No borran nada.') : t('No hay nada que reparar.') }), actions.length ? rows(actions.map(function (item) { return row({ title: REPAIRS[item.id] || item.id, text: item.description, meta: [tn(item.count, t('Un elemento'), t('{n} elementos', { n: item.count })), item.reversible ? t('Se puede deshacer') : null] }); })) : null,
      actions.length && isOwner() ? el('div', null, button(t('Aplicar arreglos'), async function () {
        if (!(await confirmBox({ title: t('¿Aplicar los arreglos?'), message: t('Solo se aplican los que son seguros.'), confirm: t('Aplicar') }))) return;
        try { await post('/api/v1/repair', { confirm: true }); toast(t('Arreglos aplicados')); await afterChange(); } catch (err) { toastError(err); }
      })) : null]))]);
}

const POLICIES = [
  ['auto_approve_local', msg('Aprobar solo lo que guardas aquí'), msg('Lo que escribes en este equipo no pasa por borrador.')],
  ['shared_approval_required', msg('Pedir aprobación en el servidor'), msg('Lo que llega de otros nace como borrador.')],
  ['shared_transport_allow_private', msg('Dejar salir lo privado'), msg('Lo marcado como privado podría viajar al servidor.'), true],
  ['shared_transport_allow_prompts', msg('Dejar salir los prompts'), msg('Los prompts guardados podrían viajar al servidor.'), true],
  ['shared_transport_allow_drafts', msg('Dejar salir los borradores'), msg('Otros verían memorias sin aprobar.'), true],
  ['global_sharing_enabled', msg('Permitir el ámbito global'), msg('Se podrían compartir memorias y skills con todos los equipos.'), true]
];
async function savePolicy(key, value) {
  const overrides = {};
  overrides[key] = value;
  await api('/api/v1/workspaces/settings', { method: 'PATCH', body: { overrides: overrides } });
  state.me = await api('/api/v1/me');
  toast(t('Ajuste guardado'));
}
async function viewSettings(route, seq) {
  const results = await Promise.all([settle(api('/api/v1/embeddings/status')), settle(api('/api/v1/obsidian/status')), settle(api('/api/v1/mcp-profile'))]);
  if (!isCurrent(seq)) return;
  const settings = (state.me && state.me.workspace_settings) || {};
  const owner = isOwner();
  const meaning = results[0].ok ? results[0].value : null;
  const vault = results[1].ok ? results[1].value : null;
  const mcp = results[2].ok ? results[2].value : null;
  const me = state.me;
  const number = function (key, label) {
    const node = input({ type: 'number', min: '1', value: String(settings[key] === undefined ? '' : settings[key]), 'aria-label': label, disabled: !owner, on: { change: function () { if (Number(node.value) > 0) savePolicy(key, Math.round(Number(node.value))).catch(function (err) { toastError(err); reload(); }); } } });
    return node;
  };
  paint(seq, [pageHead(), el('div', { class: 'reading' },
    owner ? null : notice(t('Puedes ver los ajustes. Solo un propietario puede cambiarlos.')),
    block(t('Qué entra y qué sale'), el('ul', { class: 'policy policy-switch' }, POLICIES.map(function (item) {
      const on = !!settings[item[0]];
      return el('li', null, el('div', null, el('strong', { text: t(item[1]) }), el('small', { text: t(item[2]) })), owner ? toggle(on ? t('Sí') : t('No'), on, async function (next) {
        if (next && item[3] && !(await confirmBox({ title: t(item[1]) + '. ' + t('¿Seguro?'), message: t(item[2]) + ' ' + t('El cambio queda en la auditoría.'), confirm: t('Permitir'), danger: true }))) { await reload(); return; }
        await savePolicy(item[0], next);
        await reload();
      }) : status(on ? t('Sí') : t('No')));
    }))),
    block(t('Búsqueda por significado'), [el('p', { class: 'quiet', text: t('Encuentra memorias aunque uses otras palabras. Funciona con un modelo en tu equipo. Lo privado y los prompts nunca se envían.') }), owner ? field(t('Modelo local'), select([['none', t('Apagada')], ['ollama', 'Ollama'], ['openai-compatible', t('Compatible con OpenAI, en local')]], settings.embedding_provider || 'none', function (value) { savePolicy('embedding_provider', value).then(reload).catch(function (err) { toastError(err); reload(); }); }), t('La dirección y el modelo se configuran con "memorium workspace settings".')) : null,
      meaning ? [meta(status(meaning.enabled ? t('Encendida') : t('Apagada'), meaning.enabled ? 'good' : 'plain'), t('{n} de {m} memorias preparadas', { n: fmtNumber(meaning.stored_vectors), m: fmtNumber(meaning.eligible_observations) })), canApprove() && meaning.enabled ? el('div', null, busyButton(t('Rehacer el índice'), async function () { const result = await post('/api/v1/embeddings/reindex', state.projectScoped ? { project: state.project } : { all_projects: true }); toast(t('{n} memorias preparadas', { n: fmtNumber(result.indexed) })); await reload(); })) : null, fold(t('Ficha técnica'), facts([[t('Modelo'), meaning.model], [t('Motivo'), meaning.reason], [t('Faltan'), fmtNumber(meaning.missing_vectors)], [t('Anticuadas'), fmtNumber(meaning.stale_vectors)], [t('Parecido mínimo'), String(meaning.min_cosine)], [t('Almacén'), meaning.storage]]))] : null]),
    block(t('Avisos y privacidad del equipo'), formGrid(field(t('Avisar si la copia tiene más de estas horas'), number('backup_max_age_hours', t('Avisar si la copia tiene más de estas horas'))), field(t('Personas mínimas para mostrar cifras'), number('metrics_min_active_actors', t('Personas mínimas para mostrar cifras')), t('Con menos, las cifras se ocultan para no señalar a nadie.')))),
    block(t('Obsidian'), vault ? [el('p', { class: 'quiet', text: vault.vault_path_configured ? t('Tus memorias se copian como notas en la carpeta "memorium" de tu bóveda. No toca nada más.') : t('No hay ninguna bóveda conectada. Usa "memorium obsidian export" para elegirla.') }), vault.pending_writebacks ? notice(tn(vault.pending_writebacks, t('Has editado una nota y falta incorporarla.'), t('Has editado {n} notas y falta incorporarlas.', { n: vault.pending_writebacks })), 'warn') : null, fold(t('Ficha técnica'), facts([[t('Carpeta creada'), vault.namespace_present ? t('Sí') : t('No')], [t('Notas copiadas'), vault.sync_state_entries === null ? null : fmtNumber(vault.sync_state_entries)], [t('Notas indexadas'), vault.index ? fmtNumber(vault.index.entry_count) + ', ' + fmtAgo(vault.index.last_scan_at) : t('Ninguna')], [t('Colores del grafo'), vault.graph_config_present ? t('Sí') : t('No')]]))] : errorBox(results[1].error)),
    block(t('Este espacio'), [facts([[t('Espacio'), (me.workspace.name || '') + ' (' + me.workspace.slug + ')'], [t('Tu rol'), roleLabel(me.role)], [t('Entras como'), (me.actor.display_name || '') + ' (' + me.actor.actor_key + ')'], [t('Límites de tu acceso'), me.scopes && Object.keys(me.scopes).length ? mono(JSON.stringify(me.scopes)) : t('Ninguno')], [t('Herramientas para agentes'), mcp ? t('Perfil {name}', { name: mcp.profile }) : null]]), rawJson(t('Todos los ajustes'), settings)]))]);
}
`;
