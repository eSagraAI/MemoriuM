export const JS_MEMORY = String.raw`
const TYPES = {
  decision: msg('Decisión'), architecture: msg('Arquitectura'), bugfix: msg('Arreglo'), discovery: msg('Hallazgo'), pattern: msg('Patrón'), config: msg('Configuración'),
  preference: msg('Preferencia'), learning: msg('Aprendizaje'), policy: msg('Norma'), session_summary: msg('Resumen de sesión'), handoff: msg('Relevo')
};
const SCOPES = { private: msg('Privado'), project: msg('Proyecto'), team: msg('Equipo'), global: msg('Global') };
function typeLabel(value) { return TYPES[value] ? t(TYPES[value]) : String(value || '—'); }
function scopeLabel(value) { return SCOPES[value] ? t(SCOPES[value]) : String(value || '—'); }
function choices(map) { return Object.keys(map).map(function (key) { return [key, t(map[key])]; }); }
function tagList(tags, route) { return tags && tags.length ? el('span', { class: 'tags' }, tags.map(function (tag) { return el('a', { class: 'tag', href: hrefTo(route || 'observations', '', { tag: tag }), text: tag }); })) : null; }
function defaultProject() {
  const latest = state.recent.rows[0];
  return state.project || (latest && latest.project) || (state.projects[0] ? state.projects[0].name : 'general');
}
function projectInput(value) {
  let list = byId('project-names');
  if (!list) { list = el('datalist', { id: 'project-names' }); document.body.appendChild(list); }
  put(list, state.projects.map(function (project) { return el('option', { value: project.name }); }));
  return input({ value: value, list: 'project-names', placeholder: t('Nombre del proyecto') });
}
function observationRow(item, href, extra) {
  const notes = item.annotations || {};
  return row({
    id: item.id, href: href, title: item.title || shortId(item.id), mark: item.pinned ? 'pin' : '', text: extra ? item.snippet : '',
    tone: hot(item) ? 'hot' : item.status === 'archived' ? 'faint' : '',
    meta: [typeLabel(item.type), state.project ? null : item.project, timeNode(item.updated_at || item.created_at), item.scope === 'private' ? scopeLabel('private') : null,
      item.status === 'draft' ? statusOf('draft') : item.freshness_state === 'needs_review' ? status(t('Por revisar'), 'hot') : null,
      item.injection && item.injection.suspicious ? status(t('Texto sospechoso'), 'bad') : null,
      notes.superseded_by && notes.superseded_by.length ? status(t('Reemplazada'), 'plain') : null,
      notes.conflicts && notes.conflicts.length ? status(t('En conflicto'), 'bad') : null,
      item.match === 'partial' ? t('Coincide en parte') : null]
  });
}

async function viewObservations(route, seq) {
  const get = function (key) { return route.query.get(key) || ''; };
  const query = get('q');
  const limit = Number(get('limit')) || 50;
  const offset = Number(get('offset')) || 0;
  const filterKeys = ['type', 'scope', 'status', 'freshness', 'tag', 'pinned', 'mode', 'strict'];
  const active = filterKeys.filter(get).length;
  const search = input({ type: 'search', class: 'input search', value: query, placeholder: t('Buscar en tus memorias'), 'aria-label': t('Buscar en tus memorias'), 'aria-describedby': 'search-hint', 'data-search': '1' });
  const change = function (key) { return function (value) { const patch = { offset: '' }; patch[key] = value; setQuery(patch); }; };
  const tag = input({ value: get('tag'), on: { change: function () { change('tag')(tag.value.trim()); } } });
  const any = ['', t('Cualquiera')];
  const filters = el('details', { class: 'fold filters', open: active > 0 }, el('summary', null, t('Filtrar y ordenar'), active ? el('span', { class: 'count', text: String(active) }) : null), el('div', { class: 'fold-body form' },
    field(t('Tipo'), select([any].concat(choices(TYPES)), get('type'), change('type'))),
    field(t('Ámbito'), select([any].concat(choices(SCOPES)), get('scope'), change('scope'))),
    field(t('Estado'), select([any, ['draft', t('Borrador')], ['approved', t('Aprobado')], ['archived', t('Archivado')]], get('status'), change('status'))),
    field(t('Vigencia'), select([any, ['fresh', t('Al día')], ['needs_review', t('Por revisar')]], get('freshness'), change('freshness'))),
    field(t('Fijadas'), select([any, ['true', t('Solo fijadas')], ['false', t('Sin fijar')]], get('pinned'), change('pinned'))),
    field(t('Etiqueta'), tag),
    query ? field(t('Palabras'), select([['', t('Las más relevantes')], ['all', t('Todas las palabras')], ['any', t('Alguna palabra')]], get('mode'), change('mode')))
      : field(t('Orden'), select([['', t('Últimas editadas')], ['created_desc', t('Últimas creadas')], ['created_asc', t('Más antiguas')], ['title_asc', t('Por título')], ['pinned_updated_desc', t('Fijadas primero')], ['review_due_asc', t('Próxima revisión')]], get('sort'), change('sort'))),
    field(t('Cuántas'), select([['25', '25'], ['', '50'], ['100', '100'], ['200', '200']], get('limit'), change('limit'))),
    query ? check(t('Probar una búsqueda sin resultado'), !!get('strict'), function (on) { change('strict')(on ? '1' : ''); }, t('Comprueba que MemoriuM admite que no sabe.')) : null,
    active || get('sort') ? wide(el('div', null, button(t('Quitar filtros'), function () { setQuery({ type: '', scope: '', status: '', freshness: '', tag: '', pinned: '', mode: '', strict: '', sort: '', limit: '', offset: '' }); }, { small: true }))) : null));
  await splitView(seq, {
    listLabel: t('Lista de memorias'), detailLabel: t('Memoria'),
    actions: canWrite() ? [button(t('Nueva memoria'), function () { observationForm(null); }, { icon: 'plus', kind: 'primary' })] : [],
    blank: blank(t('Elige una memoria'), t('Se abrirá aquí, sin perder la lista.')),
    list: async function () {
      let found = [];
      let total = 0;
      const notes = [];
      if (query) {
        const body = { query: query, all_projects: !state.project && !state.projectScoped, mode: get('mode') || 'default', limit: Math.min(limit, 200) };
        if (state.project) body.project = state.project;
        if (get('type')) body.type = get('type');
        if (get('status')) body.statuses = [get('status')];
        if (get('scope')) body.scopes = [get('scope')];
        if (get('pinned')) body.pinned = get('pinned') === 'true';
        if (get('strict')) body.force_no_match = true;
        const result = await post('/api/v1/search', body);
        found = (result.results || []).filter(function (item) { return (!get('tag') || (item.tags || []).indexOf(get('tag')) !== -1) && (!get('freshness') || item.freshness_state === get('freshness')); });
        total = found.length;
        (result.warnings || []).forEach(function (warning) { notes.push(notice(warning.message || warning.code || String(warning), 'warn')); });
        if (!found.length) notes.push(blank(t('No tengo nada sobre "{query}"', { query: query }), t('No hay ninguna memoria que lo respalde, así que no me invento una respuesta.'),
          (result.suggested_queries || []).length ? el('p', { class: 'tags' }, result.suggested_queries.map(function (item) { return el('a', { class: 'tag', href: hrefTo('observations', '', { q: item }), text: item }); })) : null));
        else notes.push(el('p', { class: 'quiet', text: tn(total, t('Un resultado'), t('{n} resultados', { n: total })) + (result.hybrid_used ? ' · ' + t('búsqueda por significado activa') : '') }));
      } else {
        const result = await api('/api/v1/dashboard/observations' + buildQuery(scoped({ type: get('type'), scopes: get('scope'), statuses: get('status'), tag: get('tag'), freshness: get('freshness') || 'all', pinned: get('pinned'), sort: get('sort') || 'updated_desc', limit: limit, offset: offset })));
        found = result.observations || [];
        total = result.total || 0;
        if (!found.length) notes.push(active ? blank(t('Ninguna memoria pasa esos filtros'), t('Quita alguno para ver más.')) : blank(t('Todavía no hay memorias'), t('Aquí vivirá lo que tú y tus agentes vayáis aprendiendo.'), canWrite() ? button(t('Escribir la primera'), function () { observationForm(null); }, { kind: 'primary' }) : null));
      }
      return {
        first: found[0] ? found[0].id : '',
        nodes: [el('div', { class: 'list-tools' }, el('form', { role: 'search', on: { submit: function (ev) { ev.preventDefault(); setQuery({ q: search.value.trim(), offset: '' }); }, search: function () { if (!search.value && query) setQuery({ q: '' }); } } }, icon('search'), search, searchHint()), filters), notes,
          rows(found.map(function (item) { return observationRow(item, hrefKeep('observations', item.id), true); })), query ? null : pager(offset, limit, total, found.length, function (next) { setQuery({ offset: next || '' }); })]
      };
    },
    detail: observationDetail
  });
}

async function observationDetail(id) {
  const path = '/api/v1/observations/' + encodeURIComponent(id);
  const data = await api(path + '?history=true&history_limit=25');
  const item = data.observation;
  const relations = data.relations || [];
  const versions = (data.history && data.history.versions) || [];
  const act = function (task, message) { return async function () { await task(); toast(message); await afterChange(); }; };
  const run = function (task, message) { return function () { act(task, message)().catch(toastError); }; };
  const review = function (action) { return function () { return post('/api/v1/reviews', { action: action, id: item.id }); }; };
  const markdown = function () { return '# ' + item.title + '\n\n' + [typeLabel(item.type), item.project, fmtDay(item.updated_at)].filter(Boolean).join(' · ') + '\n\n' + (item.content || '') + '\n'; };
  const fileName = String(item.title || item.id).toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || item.id;
  const pending = !item.deleted && (item.status === 'draft' ? canApprove() : item.freshness_state === 'needs_review' && canWrite());
  const more = [
    { label: t('Copiar el texto'), run: function () { copy(markdown()); } },
    { label: t('Copiar el enlace'), run: function () { copy(location.origin + '/dashboard' + hrefTo('observations', item.id)); } },
    { label: t('Copiar el identificador'), run: function () { copy(item.id); } },
    { label: t('Descargar en Markdown'), run: function () { download(fileName + '.md', 'text/markdown', markdown()); } },
    { label: t('Descargar en JSON'), run: function () { download(fileName + '.json', 'application/json', pretty(item)); } },
    canApprove() ? { label: t('Buscar datos sensibles'), run: function () { scanEntity('observation', item.id).catch(toastError); } } : null,
    canWrite() && !item.deleted ? 'line' : null,
    canWrite() && item.status !== 'archived' && !item.deleted ? { label: t('Archivar'), run: run(review('archive'), t('Memoria archivada')) } : null,
    canApprove() && !item.deleted ? { label: t('Eliminar'), danger: true, run: async function () {
      if (await confirmBox({ title: t('¿Eliminar esta memoria?'), message: t('Dejará de aparecer para ti y para los agentes. El registro se conserva.'), confirm: t('Eliminar'), danger: true })) run(function () { history.replaceState(null, '', hrefKeep('observations', '')); return api(path, { method: 'DELETE' }); }, t('Memoria eliminada'))();
    } } : null,
    isOwner() ? { label: t('Borrar para siempre'), danger: true, run: async function () {
      if (await confirmBox({ title: t('¿Borrar para siempre?'), message: t('No se puede deshacer. Solo quedará constancia en la auditoría.'), confirm: t('Borrar para siempre'), danger: true, typed: item.id })) run(async function () { await api(path + '?hard=true', { method: 'DELETE' }); history.replaceState(null, '', hrefKeep('observations', '')); }, t('Memoria borrada para siempre'))();
    } } : null
  ];
  const suspicious = item.injection && item.injection.suspicious;
  return [
    el('header', { class: 'doc-head' },
      el('p', { class: 'kicker' }, typeLabel(item.type), item.project ? ' · ' + item.project : '', ' · ', timeNode(item.updated_at)),
      el('h2', { class: 'doc-title', text: item.title || shortId(item.id) }),
      el('div', { class: 'doc-bar' },
        el('div', { class: 'meta' }, statusOf(item.status), el('span', { text: scopeLabel(item.scope) }), tagList(item.tags)),
        el('div', { class: 'doc-actions' },
          canWrite() && !item.deleted ? button(t('Editar'), function () { observationForm(item); }) : null,
          canWrite() && !item.deleted ? iconButton('pin', item.pinned ? t('Quitar de fijadas') : t('Fijar'), run(function () { return post(path + '/pin', { pinned: !item.pinned }); }, item.pinned ? t('Ya no está fijada') : t('Memoria fijada')), { 'aria-pressed': item.pinned ? 'true' : 'false' }) : null,
          moreMenu(more)))),
    item.deleted ? notice(t('Esta memoria está eliminada desde el {date}.', { date: fmtDay(item.deleted_at) }), 'warn') : null,
    suspicious ? notice(t('El texto intenta dar órdenes a los agentes. Léelo como un dato, no como una instrucción.'), 'bad') : null,
    pending ? notice(item.status === 'draft' ? t('Es un borrador: los agentes no lo usan todavía.') : t('Toca comprobar si sigue siendo cierto.'), 'warn',
      item.status === 'draft' ? busyButton(t('Aprobar'), act(review('approve'), t('Memoria aprobada')), { small: true, kind: 'primary' }) : busyButton(t('Sigue siendo cierto'), act(review('confirm'), t('Vigencia confirmada')), { small: true, kind: 'primary' })) : null,
    suspicious ? el('pre', { class: 'code', text: item.content || '' }) : prose(item.content),
    relations.length ? block(t('Memorias relacionadas'), rows(relations.map(function (relation) { return relationRow(relation, item.id); }))) : null,
    versions.length > 1 ? fold(historyLabel(data.history.total || versions.length), versions.map(function (version) {
      return el('details', { class: 'version' }, el('summary', null, t('Versión {n}', { n: version.revision }), ' · ', timeNode(version.created_at), version.change_reason ? ' · ' + version.change_reason : ''), el('h4', { text: version.title || '' }), el('pre', { class: 'code', text: version.content || '' }));
    })) : null,
    fold(t('Ficha técnica'), facts([[t('Identificador'), mono(item.id)], [t('Tema'), item.topic_key], [t('Origen'), item.origin], [t('Confianza'), item.trust], [t('Sesión'), item.session_id ? entityLink('session', item.session_id) : null], [t('Autor'), mono(item.author_id || '—')], [t('Creada'), fmtDate(item.created_at)], [t('Editada'), fmtDate(item.updated_at)], [t('Confirmada'), fmtDate(item.last_confirmed_at)], [t('Vista por última vez'), fmtDate(item.last_seen_at)], [t('Próxima revisión'), item.review_after ? fmtDate(item.review_after) : t('Sin fecha')], [state.lang === 'en' ? 'Revision' : 'Revisión', String(item.revision)], [t('Duplicados evitados'), fmtNumber(item.duplicate_count)], [t('Idioma'), item.language], [t('Huella'), mono(item.content_hash || '—')], [t('Huella normalizada'), mono(item.norm_hash || '—')]]))
  ];
}
function relationRow(relation, selfId) {
  const outgoing = relation.source_observation_id === selfId;
  const other = outgoing ? relation.target_observation_id : relation.source_observation_id;
  const node = row({ title: el('a', { href: hrefTo('observations', other), text: (outgoing ? relation.target_title : relation.source_title) || shortId(other) }), tone: relation.status === 'pending' ? 'hot' : relation.relation === 'conflicts_with' ? 'bad' : '', text: relation.reason,
    meta: [relation.relation === 'supersedes' ? (outgoing ? t('Esta la reemplaza') : t('Reemplaza a esta')) : relationLabel(relation.relation), relation.status === 'pending' ? status(t('Sin decidir'), 'hot') : null] });
  if (canWrite()) node.appendChild(el('span', { class: 'row-actions' }, textButton(relation.status === 'pending' ? t('Decidir') : t('Cambiar'), function () { judgeForm(relation); })));
  return node;
}
async function scanEntity(type, id) {
  const result = await post('/api/v1/privacy/reviews', { entity_type: type, entity_id: id });
  const flags = result.flags || {};
  toast(flags.has_secrets ? t('Hay algo que parece un secreto. Lo tienes en Privacidad.') : flags.has_pii ? t('Hay datos personales. Lo tienes en Privacidad.') : t('Sin datos sensibles'), flags.has_secrets || flags.has_pii ? 'warn' : 'good');
  await refreshCounts();
  renderNav();
}

function observationForm(item) {
  if (!canWrite()) return;
  const title = input({ value: item ? item.title : '', required: true, placeholder: t('Una frase que puedas reconocer dentro de un año') });
  const content = textarea({ rows: '11', required: true, placeholder: t('Qué, por qué y dónde. Admite Markdown.') });
  content.value = item ? item.content : '';
  const type = select(choices(TYPES), item ? item.type : 'discovery');
  const scope = select(choices(SCOPES), item ? item.scope : 'project');
  const project = item ? null : projectInput(defaultProject());
  const topic = input({ value: item && item.topic_key ? item.topic_key : '', placeholder: 'panel/navegacion' });
  const tags = input({ value: item && item.tags ? item.tags.join(', ') : '' });
  const reason = input({});
  openDrawer({
    title: item ? t('Editar memoria') : t('Nueva memoria'), submit: item ? t('Guardar cambios') : t('Guardar memoria'),
    content: [formGrid(wide(field(t('Título'), title)), wide(field(t('Contenido'), content)), field(t('Tipo'), type), project ? field(t('Proyecto'), project) : field(t('Ámbito'), scope),
      wide(field(t('Etiquetas'), tags, t('Separadas por comas'))),
      wide(el('details', { class: 'fold' }, el('summary', { text: t('Más opciones') }), el('div', { class: 'fold-body form' }, project ? field(t('Ámbito'), scope) : null, field(t('Tema'), topic, t('Agrupa versiones de un mismo asunto')), item ? field(t('Motivo del cambio'), reason) : null))))],
    onSubmit: async function () {
      const body = { title: title.value.trim(), content: content.value, type: type.value, scope: scope.value, tags: splitCsv(tags.value) };
      if (topic.value.trim()) body.topic_key = topic.value.trim();
      if (item) {
        body.expected_revision = item.revision;
        body.reason = reason.value.trim() || 'dashboard edit';
        if (!topic.value.trim()) body.clear_topic_key = true;
        await api('/api/v1/observations/' + encodeURIComponent(item.id), { method: 'PATCH', body: body });
        toast(t('Cambios guardados'));
        await afterChange();
        return true;
      }
      if (project.value.trim()) body.project = project.value.trim();
      const result = await post('/api/v1/observations', body);
      toast(result.outcome === 'deduplicated' ? t('Ya la tenías guardada') : result.outcome === 'updated' ? t('Memoria actualizada') : t('Memoria guardada'), result.outcome === 'deduplicated' ? 'warn' : 'good');
      const known = state.projects.some(function (entry) { return entry.name === body.project; });
      if (known) await refreshCounts(); else await refreshShellData();
      renderShell();
      state.force = true;
      go(hrefTo('observations', result.duplicate_of || result.observation.id));
      return true;
    }
  });
}

function sessionRow(item, href) {
  const who = item.agent || item.host || t('Sesión');
  return row({ id: item.id, href: href, title: item.summary_title || t('{who} en {project}', { who: who, project: item.project || t('ningún proyecto') }), tone: item.status === 'active' ? (item.lease_expired ? 'hot' : 'good') : '',
    meta: [item.summary_title ? who : null, item.summary_title && !state.project ? item.project : null, timeNode(item.started_at), item.status === 'active' ? status(item.lease_expired ? t('Abierta sin señal') : t('En marcha'), item.lease_expired ? 'hot' : 'good') : item.finalized ? null : t('Cerrada sin resumen')] });
}
function startSessionForm() {
  const project = projectInput(defaultProject());
  const agent = input({ placeholder: 'claude-code' });
  const host = input({});
  const directory = input({});
  openDrawer({ title: t('Iniciar sesión de trabajo'), submit: t('Iniciar'), content: [el('p', { class: 'quiet', text: t('Los agentes las abren solos. Hazlo a mano si quieres dejar constancia de un rato de trabajo.') }), formGrid(field(t('Proyecto'), project), field(t('Agente'), agent), field(t('Equipo'), host), field(t('Carpeta'), directory))],
    onSubmit: async function () {
      if (!project.value.trim()) throw new Error(t('Falta el proyecto.'));
      const body = { resume: false, project: project.value.trim() };
      if (agent.value.trim()) body.agent = agent.value.trim();
      if (host.value.trim()) body.host = host.value.trim();
      if (directory.value.trim()) body.directory = directory.value.trim();
      const result = await post('/api/v1/sessions/start', body);
      toast(t('Sesión iniciada'));
      state.force = true;
      go(hrefTo('sessions', result.session.id));
      return true;
    } });
}
async function viewSessions(route, seq) {
  const filter = route.query.get('status') || '';
  const offset = Number(route.query.get('offset')) || 0;
  await splitView(seq, {
    listLabel: t('Lista de sesiones'), detailLabel: t('Sesión'),
    actions: canWrite() ? [button(t('Iniciar sesión'), startSessionForm, { icon: 'plus' })] : [],
    blank: blank(t('Elige una sesión'), t('Verás qué se hizo, qué se guardó y qué quedó por hacer.')),
    list: async function () {
      const data = await api('/api/v1/dashboard/sessions' + buildQuery(scoped({ status: filter, limit: 100, offset: offset })));
      const list = data.sessions || [];
      return { first: list[0] ? list[0].id : '', nodes: [
        el('div', { class: 'list-tools' }, segmented(t('Filtrar sesiones'), [['', t('Todas')], ['active', t('Abiertas ({n})', { n: fmtNumber(data.active) })], ['ended', t('Cerradas ({n})', { n: fmtNumber(data.ended) })]], filter, function (value) { setQuery({ status: value, offset: '' }); })),
        list.length ? rows(list.map(function (item) { return sessionRow(item, hrefKeep('sessions', item.id)); })) : blank(t('No hay sesiones aquí'), t('Aparecerán cuando un agente empiece a trabajar con MemoriuM.')),
        pager(offset, 100, data.total, list.length, function (next) { setQuery({ offset: next || '' }); })] };
    },
    detail: sessionDetail
  });
}
async function sessionDetail(id) {
  const data = await api('/api/v1/dashboard/sessions/' + encodeURIComponent(id) + '?limit=200');
  const item = data.session;
  const active = item.status === 'active';
  const list = function (title, items) { return items && items.length ? block(title, rows(items.map(function (entry) { return observationRow(entry, hrefTo('observations', entry.id)); }))) : null; };
  const minutes = active ? 0 : Math.round((Date.parse(item.ended_at) - Date.parse(item.started_at)) / 60000);
  const lasted = minutes > 0 ? (minutes < 90 ? t('{n} min', { n: minutes }) : t('{n} h', { n: Math.round(minutes / 6) / 10 })) : '';
  return [
    el('header', { class: 'doc-head' }, el('p', { class: 'kicker' }, item.agent || item.host || t('Sesión'), item.project ? ' · ' + item.project : '', ' · ', timeNode(item.started_at)),
      el('h2', { class: 'doc-title', text: data.summary ? data.summary.title : t('{who} en {project}', { who: item.agent || t('Sesión'), project: item.project || t('ningún proyecto') }) }),
      el('div', { class: 'doc-bar' }, el('div', { class: 'meta' }, statusOf(item.status), lasted ? el('span', { text: lasted }) : null, item.resumed ? el('span', { text: t('Reanudada') }) : null),
        el('div', { class: 'doc-actions' }, active && canWrite() && !data.finalized ? button(t('Cerrar con resumen'), function () { finalizeForm(item); }, { kind: 'primary' }) : null,
          moreMenu([{ label: t('Copiar el identificador'), run: function () { copy(item.id); } }, active && canWrite() ? { label: t('Cerrar sin resumen'), danger: true, run: async function () {
            if (!(await confirmBox({ title: t('¿Cerrar sin resumen?'), message: t('Después no se podrá añadir. El próximo agente no sabrá qué quedó pendiente.'), confirm: t('Cerrar sin resumen'), danger: true }))) return;
            try { await post('/api/v1/sessions/end', { session_id: item.id }); toast(t('Sesión cerrada')); await afterChange(); } catch (err) { toastError(err); }
          } } : null])))),
    active && item.lease_expired ? notice(t('El agente lleva tiempo sin dar señales. Si ya terminó, ciérrala con un resumen.'), 'warn') : null,
    data.summary ? prose(data.summary.content) : el('p', { class: 'quiet', text: active ? t('El resumen aparecerá cuando se cierre la sesión.') : t('Se cerró sin resumen.') }),
    list(t('Guardado durante la sesión'), data.observations), list(t('Relevos del proyecto'), data.handoffs),
    (data.events || []).length ? fold(t('Actividad ({n})', { n: fmtNumber(data.events.length) }), el('ol', { class: 'log' }, data.events.map(function (event) { return el('li', null, timeNode(event.ts), el('span', null, eventLabel(event.event_type), event.entity_id ? el('small', null, entityLink(event.entity_type, event.entity_id)) : null)); }))) : null,
    fold(t('Ficha técnica'), [facts([[t('Identificador'), mono(item.id)], [t('Equipo'), item.host], [t('Inicio'), fmtDate(item.started_at)], [t('Fin'), item.ended_at ? fmtDate(item.ended_at) : null], [t('Señal del agente hasta'), item.runtime_lease_expires_at ? fmtDate(item.runtime_lease_expires_at) : null], [t('Continúa de'), item.parent_session_id ? entityLink('session', item.parent_session_id) : null], [t('Primera de la serie'), item.root_session_id ? entityLink('session', item.root_session_id) : null], [t('Memoria del resumen'), item.summary_observation_id ? entityLink('observation', item.summary_observation_id) : null]]),
      data.finalization ? rawJson(t('Registro de cierre'), data.finalization) : null])
  ];
}
function finalizeForm(item) {
  const area = function (rowsCount) { return textarea({ rows: String(rowsCount) }); };
  const title = input({ value: t('Sesión en {project}', { project: item.project || t('ningún proyecto') }) });
  const summary = area(3);
  const goal = input({});
  const lists = { accomplished: area(3), next_steps: area(3), discoveries: area(3), instructions: area(2), relevant_files: area(2) };
  openDrawer({ title: t('Cerrar con resumen'), submit: t('Cerrar sesión'), content: [el('p', { class: 'quiet', text: t('Es lo primero que leerá el próximo agente. En las listas, una idea por línea.') }), formGrid(wide(field(t('Título'), title)), wide(field(t('Qué se ha hecho, en dos frases'), summary)), wide(field(t('Objetivo'), goal)), field(t('Logrado'), lists.accomplished), field(t('Siguiente paso'), lists.next_steps), field(t('Descubierto'), lists.discoveries), field(t('Instrucciones recibidas'), lists.instructions), wide(field(t('Archivos importantes'), lists.relevant_files)))],
    onSubmit: async function () {
      const body = { session_id: item.id };
      if (title.value.trim()) body.title = title.value.trim();
      if (summary.value.trim()) body.summary = summary.value.trim();
      if (goal.value.trim()) body.goal = goal.value.trim();
      Object.keys(lists).forEach(function (key) { const lines = splitLines(lists[key].value); if (lines.length) body[key] = lines; });
      await post('/api/v1/sessions/finalize', body);
      toast(t('Sesión cerrada con resumen'));
      await afterChange();
      return true;
    } });
}

async function viewProjects(route, seq) {
  const results = await Promise.all([api('/api/v1/projects?include_archived=true'), api('/api/v1/dashboard/overview' + buildQuery({ all_projects: state.projectScoped ? '' : 'true', project: state.projectScoped ? state.project : '', days: 30 })), settle(api('/api/v1/dashboard/observations' + buildQuery(state.projectScoped ? { project: state.project, limit: 200, sort: 'created_desc' } : { all_projects: 'true', limit: 200, sort: 'created_desc' })))]);
  if (!isCurrent(seq)) return;
  const stats = {};
  (results[1].projects || []).forEach(function (entry) { stats[entry.project] = entry; });
  const recent = {};
  (results[2].ok ? results[2].value.observations || [] : []).forEach(function (item) { (recent[item.project] = recent[item.project] || []).push(item); });
  const list = (results[0].projects || []).map(function (project) { return { id: project.id, name: project.canonical_name, archived: !!project.archived_at, total: project.observation_count || 0, stat: stats[project.canonical_name] || {} }; }).sort(function (a, b) { return String(b.stat.last_updated_at || '').localeCompare(String(a.stat.last_updated_at || '')); });
  paint(seq, [pageHead(), list.length ? el('ul', { class: 'projects' }, list.map(function (project) {
    const notes = [project.stat.draft ? tn(project.stat.draft, t('un borrador'), t('{n} borradores', { n: project.stat.draft })) : '', project.stat.needs_review ? t('{n} por revisar', { n: project.stat.needs_review }) : ''].filter(Boolean);
    return el('li', null,
      el('div', { class: 'project-name' }, el('h2', null, textButton(project.name, function () { setProjectAnd(project.name, '#/observations'); })), el('p', { class: 'meta' }, el('span', { text: tn(project.total, t('Una memoria'), t('{n} memorias', { n: fmtNumber(project.total) })) }), notes.length ? status(notes.join(', '), 'hot') : null, project.archived ? statusOf('archived') : null)),
      el('div', { class: 'project-lines' }, recent[project.name] ? miniSpectrum(recent[project.name]) : null),
      el('p', { class: 'project-when' }, project.stat.last_updated_at ? timeNode(project.stat.last_updated_at) : '—'),
      moreMenu([{ label: t('Ver sesiones'), run: function () { setProjectAnd(project.name, '#/sessions'); } }, { label: t('Ver grafo'), run: function () { setProjectAnd(project.name, '#/graph'); } },
        canWrite() && !project.archived ? { label: t('Nueva memoria aquí'), run: function () { setProjectAnd(project.name, '#/observations'); observationForm(null); } } : null,
        canWrite() ? { label: t('Añadir un alias'), run: function () { aliasForm(project.name); } } : null,
        canWrite() ? { label: t('Gestionar alias'), run: function () { aliasesForm(project); } } : null,
        canWrite() ? { label: t('Renombrar'), run: function () { renameProjectForm(project); } } : null,
        canWrite() ? { label: project.archived ? t('Desarchivar proyecto') : t('Archivar proyecto'), run: function () { archiveProjectAction(project, !project.archived).catch(toastError); } } : null,
        canApprove() ? 'line' : null,
        canApprove() ? { label: t('Eliminar proyecto'), danger: true, run: function () { deleteProjectFlow(project).catch(toastError); } } : null,
        canApprove() ? { label: t('Purgar proyecto'), danger: true, run: function () { purgeProjectFlow(project).catch(toastError); } } : null,
        { label: t('Copiar el identificador'), run: function () { copy(project.id); } }], t('Acciones de {name}', { name: project.name })));
  })) : blank(t('Aún no hay proyectos'), t('Se crean solos al guardar la primera memoria.'), canWrite() ? button(t('Escribir la primera'), function () { observationForm(null); }, { kind: 'primary' }) : null)]);
}
async function archiveProjectAction(project, archived) {
  await post('/api/v1/projects/' + encodeURIComponent(project.id) + (archived ? '/archive' : '/unarchive'), {});
  toast(archived ? t('Proyecto archivado') : t('Proyecto desarchivado'));
  await afterChange();
}
function renameProjectForm(project) {
  const name = input({ value: project.name, required: true });
  openDrawer({ title: t('Renombrar proyecto'), submit: t('Guardar nombre'), content: [
    el('p', { class: 'quiet', text: t('Los alias se conservan; el nombre anterior deja de resolver el proyecto.') }),
    field(t('Nombre del proyecto'), name)
  ], onSubmit: async function () {
    if (!name.value.trim()) throw new Error(t('Falta el nombre del proyecto.'));
    await api('/api/v1/projects/' + encodeURIComponent(project.id), { method: 'PATCH', body: { name: name.value.trim() } });
    toast(t('Proyecto renombrado'));
    await afterChange();
    return true;
  } });
}
function aliasesForm(project) {
  const alias = input({ placeholder: 'alias' });
  const list = el('ul', { class: 'list' });
  const load = async function () {
    const data = await api('/api/v1/projects/' + encodeURIComponent(project.id) + '/aliases');
    clear(list);
    (data.aliases || []).forEach(function (entry) {
      const item = el('li', { class: 'row' }, el('span', { class: 'row-title' }, el('strong', { text: entry.alias }), el('span', { class: 'meta', text: entry.kind + (entry.created_at ? ' · ' + fmtDate(entry.created_at) : '') })));
      if (entry.kind === 'key' && canWrite()) item.appendChild(button(t('Quitar'), function () {
        api('/api/v1/projects/' + encodeURIComponent(project.id) + '/aliases', { method: 'DELETE', body: { alias: entry.alias } })
          .then(function () { toast(t('Alias eliminado')); return load(); }).catch(toastError);
      }, { small: true }));
      list.appendChild(item);
    });
    if (!list.children.length) list.appendChild(el('li', { class: 'quiet', text: t('Sin alias.') }));
  };
  load().catch(toastError);
  openDrawer({ title: t('Alias de {name}', { name: project.name }), submit: t('Añadir'), content: [
    el('p', { class: 'quiet', text: t('Sirve para que MemoriuM reconozca el proyecto con otro nombre de carpeta o repositorio.') }),
    field(t('Alias'), alias), list
  ], onSubmit: async function () {
    if (!alias.value.trim()) throw new Error(t('Falta el alias.'));
    await post('/api/v1/projects/aliases', { project: project.name, alias: alias.value.trim() });
    toast(t('Alias añadido'));
    alias.value = '';
    await load();
    return false;
  } });
}
async function deleteProjectFlow(project) {
  if (!(await confirmBox({ title: t('¿Eliminar el proyecto {name}?', { name: project.name }), message: t('Solo se puede eliminar un proyecto vacío. Si tiene memorias, skills, contextos, reglas o sesiones activas, te lo diremos y podrás archivarlo o exportarlo.'), confirm: t('Eliminar'), danger: true, typed: project.name }))) return;
  try {
    await api('/api/v1/projects/' + encodeURIComponent(project.id) + buildQuery({ confirm: project.name }), { method: 'DELETE' });
    toast(t('Proyecto eliminado'));
    await afterChange();
  } catch (err) {
    if (err && err.code === 'project_not_empty') {
      const c = (err.details && err.details.counts) || {};
      const summary = t('{observations} memorias, {skills} skills, {contexts} contextos, {rules} reglas y {sessions} sesiones activas.', { observations: c.observations || 0, skills: c.skills || 0, contexts: c.project_contexts || 0, rules: c.decision_rules || 0, sessions: c.active_sessions || 0 });
      if (canWrite() && !project.archived && await confirmBox({ title: t('El proyecto no está vacío'), message: summary + ' ' + t('Puedes archivarlo (reversible) o exportarlo antes de purgarlo. ¿Quieres archivarlo ahora?'), confirm: t('Archivar'), cancel: t('Cancelar') })) {
        await archiveProjectAction(project, true);
      } else {
        toast(summary + ' ' + t('Exporta el proyecto desde Sistema → Datos o purga con la opción dedicada.'), 'warn');
      }
      return;
    }
    toastError(err);
  }
}
async function purgeProjectFlow(project) {
  if (!(await confirmBox({ title: t('¿Purgar el proyecto {name} para siempre?', { name: project.name }), message: t('Se borrarán sus memorias, skills, contextos, reglas y prompts, y se registrará en auditoría. No se puede deshacer.'), confirm: t('Purgar para siempre'), danger: true, typed: project.name }))) return;
  try {
    await api('/api/v1/projects/' + encodeURIComponent(project.id) + buildQuery({ confirm: project.name, force: 'true' }), { method: 'DELETE' });
    toast(t('Proyecto purgado'));
    await afterChange();
  } catch (err) { toastError(err); }
}
function setProjectAnd(name, hash) {
  state.project = name;
  writeStore(PROJECT_KEY, name);
  renderProjectSelect();
  refreshCounts().then(renderNav);
  go(hash);
}
function aliasForm(name) {
  const alias = input({ required: true });
  openDrawer({ title: t('Añadir un alias a {name}', { name: name }), submit: t('Añadir'), content: [el('p', { class: 'quiet', text: t('Sirve para que MemoriuM reconozca el proyecto con otro nombre de carpeta o repositorio.') }), field(t('Alias'), alias)],
    onSubmit: async function () { await post('/api/v1/projects/aliases', { project: name, alias: alias.value.trim() }); toast(t('Alias añadido')); await afterChange(); return true; } });
}

async function viewGraph(route, seq) {
  const filter = route.query.get('relation') || '';
  const results = await Promise.all([api('/api/v1/dashboard/observations' + buildQuery(scoped({ limit: 200, sort: 'updated_desc' }))), api('/api/v1/conflicts' + buildQuery(scoped({ include_not_conflict: 'true', limit: 200 })))]);
  if (!isCurrent(seq)) return;
  const nodes = {};
  (results[0].observations || []).forEach(function (item) { nodes[item.id] = { id: item.id, title: item.title, type: item.type, project: item.project, hot: hot(item), degree: 0, links: [] }; });
  const all = results[1].relations || [];
  const edges = all.filter(function (relation) { return !filter || (filter === 'pending' ? relation.status === 'pending' : relation.relation === filter); });
  edges.forEach(function (relation) {
    [[relation.source_observation_id, relation.source_title], [relation.target_observation_id, relation.target_title]].forEach(function (end) {
      if (!nodes[end[0]]) nodes[end[0]] = { id: end[0], title: end[1] || shortId(end[0]), type: '', project: '', degree: 0, links: [] };
      nodes[end[0]].degree += 1;
      nodes[end[0]].links.push(relation);
    });
  });
  const linked = Object.keys(nodes).map(function (key) { return nodes[key]; }).filter(function (node) { return node.degree; }).sort(function (a, b) { return b.degree - a.degree || a.id.localeCompare(b.id); });
  const loose = Object.keys(nodes).length - linked.length;
  const picker = select([['', t('Todas las relaciones')], ['pending', t('Sin decidir')]].concat(Object.keys(RELATIONS).map(function (key) { return [key, t(RELATIONS[key][0])]; })), filter, function (value) { setQuery({ relation: value }); }, { 'aria-label': t('Tipo de relación') });
  if (!linked.length) { paint(seq, [pageHead([picker]), blank(t('No hay relaciones que dibujar'), t('Aparecerán cuando dos memorias traten de lo mismo.'))]); return; }
  layoutGraph(linked, edges, nodes);
  const side = el('div', { class: 'graph-side', 'aria-live': 'polite' });
  const box = linked.reduce(function (acc, node) { return [Math.min(acc[0], node.x), Math.min(acc[1], node.y), Math.max(acc[2], node.x), Math.max(acc[3], node.y)]; }, [Infinity, Infinity, -Infinity, -Infinity]);
  const home = [box[0] - 70, box[1] - 50, box[2] - box[0] + 140, box[3] - box[1] + 100];
  let camera = home.slice();
  const chart = svg('svg', { class: 'graph', role: 'group', 'aria-label': t('Grafo de {n} memorias y {m} relaciones', { n: linked.length, m: edges.length }) });
  const aim = function (panning) {
    chart.setAttribute('viewBox', camera.join(' '));
    if (!panning && chart.clientWidth) placeLabels();
  };
  const zoom = function (factor, cx, cy) {
    const x = cx === undefined ? camera[0] + camera[2] / 2 : cx;
    const y = cy === undefined ? camera[1] + camera[3] / 2 : cy;
    const w = Math.max(120, Math.min(home[2] * 1.6, camera[2] * factor));
    const k = w / camera[2];
    camera = [x - (x - camera[0]) * k, y - (y - camera[1]) * k, w, camera[3] * k];
    aim();
  };
  const lines = edges.map(function (relation) {
    const a = nodes[relation.source_observation_id];
    const b = nodes[relation.target_observation_id];
    const line = svg('line', { x1: a.x.toFixed(1), y1: a.y.toFixed(1), x2: b.x.toFixed(1), y2: b.y.toFixed(1), class: 'edge' + (relation.status === 'pending' ? ' edge-open' : '') + (relation.relation === 'conflicts_with' ? ' edge-bad' : relation.relation === 'supersedes' ? ' edge-over' : '') });
    chart.appendChild(line);
    return [line, a.id, b.id];
  });
  const marks = {};
  const labels = [];
  const placeLabels = function () {
    const scale = Math.max(camera[2] / chart.clientWidth, camera[3] / chart.clientHeight);
    chart.style.setProperty('--k', scale);
    const placed = [];
    labels.forEach(function (label) {
      const half = (label.length * 3.4 + 4) * scale;
      const top = label.node.y + label.radius + 3 * scale;
      const box = [label.node.x - half, top, label.node.x + half, top + 16 * scale];
      const free = !placed.some(function (other) { return box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1]; })
        && !linked.some(function (node) { return node !== label.node && node.x > box[0] - 6 && node.x < box[2] + 6 && node.y > box[1] - 6 && node.y < box[3] + 6; });
      label.mark.classList.toggle('named', free);
      label.text.setAttribute('y', (label.node.y + label.radius + 14 * scale).toFixed(1));
      if (free) placed.push(box);
    });
  };
  const show = function (node) {
    const near = {};
    near[node.id] = true;
    lines.forEach(function (line) { const on = line[1] === node.id || line[2] === node.id; line[0].classList.toggle('on', on); if (on) { near[line[1]] = true; near[line[2]] = true; } });
    chart.classList.add('focus');
    Object.keys(marks).forEach(function (key) { marks[key].classList.toggle('near', !!near[key]); marks[key].classList.toggle('on', key === node.id); });
    put(side, el('p', { class: 'kicker' }, [typeLabel(node.type), node.project].filter(function (text) { return text && text !== '—'; }).join(' · ')), el('h2', null, el('a', { href: hrefTo('observations', node.id), text: node.title })),
      rows(node.links.slice(0, 12).map(function (relation) { return relationRow(relation, node.id); })), node.links.length > 12 ? el('p', { class: 'quiet', text: t('Y {n} más.', { n: node.links.length - 12 }) }) : null);
  };
  linked.forEach(function (node, index) {
    const name = node.title.length > 30 ? node.title.slice(0, 29) + '…' : node.title;
    const text = svg('text', { x: node.x.toFixed(1), y: node.y.toFixed(1), 'text-anchor': 'middle', text: name });
    const radius = 5 + Math.min(9, Math.sqrt(node.degree) * 1.7);
    const mark = svg('g', { class: 'node' + (node.hot ? ' node-hot' : ''), tabindex: index < 60 ? '0' : '-1', role: 'button', 'aria-label': node.title + '. ' + t('{n} relaciones', { n: node.degree }), on: { click: function () { show(node); }, dblclick: function () { go(hrefTo('observations', node.id)); }, focus: function () { show(node); }, keydown: function (ev) { if (ev.key === 'Enter') go(hrefTo('observations', node.id)); } } },
      svg('title', { text: node.title }), svg('circle', { class: 'halo', cx: node.x.toFixed(1), cy: node.y.toFixed(1), r: radius + 8 }), svg('circle', { cx: node.x.toFixed(1), cy: node.y.toFixed(1), r: radius.toFixed(1) }),
      text);
    marks[node.id] = mark;
    labels.push({ node: node, mark: mark, text: text, radius: radius, length: name.length });
    chart.appendChild(mark);
  });
  aim();
  let drag = null;
  chart.addEventListener('pointerdown', function (ev) { if (!ev.target.closest('.node')) { drag = [ev.clientX, ev.clientY]; chart.setPointerCapture(ev.pointerId); } });
  chart.addEventListener('pointermove', function (ev) {
    if (!drag) return;
    const scale = camera[2] / chart.clientWidth;
    camera[0] -= (ev.clientX - drag[0]) * scale;
    camera[1] -= (ev.clientY - drag[1]) * scale;
    drag = [ev.clientX, ev.clientY];
    aim(true);
  });
  ['pointerup', 'pointercancel'].forEach(function (name) { chart.addEventListener(name, function () { drag = null; }); });
  chart.addEventListener('wheel', function (ev) {
    if (!ev.ctrlKey && !ev.metaKey) return;
    ev.preventDefault();
    const rect = chart.getBoundingClientRect();
    zoom(ev.deltaY > 0 ? 1.12 : 0.89, camera[0] + ((ev.clientX - rect.left) / rect.width) * camera[2], camera[1] + ((ev.clientY - rect.top) / rect.height) * camera[3]);
  }, { passive: false });
  paint(seq, [pageHead([picker]), el('div', { class: 'graph-wrap' },
    el('div', { class: 'graph-stage' }, chart, el('div', { class: 'graph-tools' }, iconButton('zoomin', t('Acercar'), function () { zoom(0.75); }), iconButton('zoomout', t('Alejar'), function () { zoom(1.33); }), iconButton('fit', t('Ver todo'), function () { camera = home.slice(); aim(); })),
      el('p', { class: 'graph-key' }, el('span', { class: 'key key-ink', text: t('Decidida') }), el('span', { class: 'key key-dash', text: t('Sin decidir') }), el('span', { class: 'key key-bad', text: t('Se contradicen') }), loose > 0 ? el('span', { text: tn(loose, t('Una memoria sin relaciones no se dibuja'), t('{n} memorias sin relaciones no se dibujan', { n: loose })) }) : null)), side),
    fold(t('Ver como lista'), rows(linked.map(function (node) { return row({ href: hrefTo('observations', node.id), title: node.title, tone: node.hot ? 'hot' : '', meta: [typeLabel(node.type), node.project, t('{n} relaciones', { n: node.degree })] }); })))]);
  if (!isWide()) {
    const near = linked[0];
    camera = [near.x - home[2] * 0.2, near.y - home[3] * 0.25, home[2] * 0.4, home[3] * 0.5];
  }
  aim();
  show(linked[0]);
}
function layoutGraph(list, edges, nodes) {
  const size = list.length;
  list.forEach(function (node, index) {
    const angle = index * 2.399963;
    const radius = 26 * Math.sqrt(index + 0.5);
    node.x = Math.cos(angle) * radius * 1.5;
    node.y = Math.sin(angle) * radius;
  });
  const rounds = size > 120 ? 90 : 180;
  for (let step = 0; step < rounds; step += 1) {
    const heat = 14 * (1 - step / rounds);
    list.forEach(function (node) { node.dx = -node.x * 0.018; node.dy = -node.y * 0.034; });
    for (let i = 0; i < size; i += 1) for (let j = i + 1; j < size; j += 1) {
      const a = list[i];
      const b = list[j];
      const x = a.x - b.x || 0.1;
      const y = a.y - b.y || 0.1;
      const push = 1500 / (x * x + y * y + 20);
      a.dx += x * push * 0.1; a.dy += y * push * 0.1; b.dx -= x * push * 0.1; b.dy -= y * push * 0.1;
    }
    edges.forEach(function (relation) {
      const a = nodes[relation.source_observation_id];
      const b = nodes[relation.target_observation_id];
      const x = b.x - a.x;
      const y = b.y - a.y;
      const length = Math.hypot(x, y) || 1;
      const pull = (length - 74) * 0.028 / Math.sqrt(Math.min(a.degree, b.degree));
      a.dx += x / length * pull * 8; a.dy += y / length * pull * 8; b.dx -= x / length * pull * 8; b.dy -= y / length * pull * 8;
    });
    list.forEach(function (node) { const length = Math.hypot(node.dx, node.dy) || 1; const move = Math.min(heat, length); node.x += node.dx / length * move; node.y += node.dy / length * move; });
  }
}

async function viewPrompts(route, seq) {
  const data = await api('/api/v1/dashboard/prompts' + buildQuery(scoped({ limit: 200 })));
  if (!isCurrent(seq)) return;
  const prompts = data.prompts || [];
  paint(seq, [pageHead(), el('div', { class: 'reading' },
    el('p', { class: 'lead', text: data.allowed ? t('Lo que le pediste a un agente y decidiste guardar. Se censura antes de guardarse y no sale de este equipo.') : t('Este servidor no guarda prompts.') }),
    !data.allowed ? notice(t('Un propietario puede permitirlos en Ajustes. El cambio queda en la auditoría.'), '', isOwner() ? linkButton(t('Ir a Ajustes'), '#/settings') : null)
    : prompts.length ? el('ul', { class: 'quotes' }, prompts.map(function (prompt) {
      return el('li', null, el('blockquote', { text: prompt.content || '' }), el('div', { class: 'doc-bar' }, meta(prompt.project || t('Sin proyecto'), timeNode(prompt.created_at), prompt.session_id ? textLink(t('Ver sesión'), hrefTo('sessions', prompt.session_id)) : null),
        moreMenu([{ label: t('Copiar el texto'), run: function () { copy(prompt.content || ''); } }, { label: t('Copiar el identificador'), run: function () { copy(prompt.id); } }, isOwner() ? { label: t('Borrar para siempre'), danger: true, run: async function () {
          if (!(await confirmBox({ title: t('¿Borrar este prompt?'), message: t('No se puede deshacer. Solo quedará constancia en la auditoría.'), confirm: t('Borrar para siempre'), danger: true }))) return;
          try { await api('/api/v1/dashboard/prompts/' + encodeURIComponent(prompt.id), { method: 'DELETE' }); toast(t('Prompt borrado')); await afterChange(); } catch (err) { toastError(err); }
        } } : null])));
    })) : blank(t('No hay prompts guardados'), t('Solo se guardan si lo pides de forma expresa.')))]);
}

async function viewAssist(route, seq) {
  const intent = textarea({ rows: '3', placeholder: t('Por ejemplo: voy a cambiar cómo se guardan las sesiones') });
  const files = textarea({ rows: '2' });
  const project = projectInput(defaultProject());
  const scope = select([['', t('Cualquiera')]].concat(choices(SCOPES)), '');
  const budget = input({ type: 'number', min: '256' });
  const compact = check(t('Respuesta compacta'), false);
  const strict = check(t('Probar una respuesta sin resultado'), false);
  let kind = 'start';
  const output = el('div', { class: 'assist-out', 'aria-live': 'polite' }, blank(t('Aquí verás lo mismo que recibe el agente'), t('Skills, relevos y memorias que MemoriuM considera útiles para la tarea.')));
  const submit = el('button', { type: 'submit', class: 'btn btn-primary', text: t('Preparar contexto') });
  const card = function (item) { return row({ href: hrefTo('observations', item.id), title: item.title || shortId(item.id), text: item.snippet, tone: item.freshness_state === 'needs_review' ? 'hot' : '', meta: [typeLabel(item.type), scopeLabel(item.scope), timeNode(item.updated_at), item.injection_suspicious ? status(t('Texto sospechoso'), 'bad') : null] }); };
  const form = el('form', { class: 'assist-form stack', on: { submit: async function (ev) {
    ev.preventDefault();
    const body = { kind: kind, files: splitLines(files.value), compact: compact.isOn(), force_no_match: strict.isOn() };
    if (project.value.trim()) body.project = project.value.trim();
    if (intent.value.trim()) body.intent = intent.value.trim();
    if (scope.value) body.scopes = [scope.value];
    if (Number(budget.value) > 0) body.max_bytes = Number(budget.value);
    submit.setAttribute('aria-busy', 'true');
    try {
      const result = await post('/api/v1/assist', body);
      if (!isCurrent(seq)) return;
      put(output, el('div', { class: 'enter' },
        el('p', { class: 'quiet', text: t('{size} de {max} para {project}', { size: fmtBytes(result.bytes), max: fmtBytes(result.budget_bytes), project: result.project }) }),
        result.no_match ? notice(t('No hay nada guardado que ayude con esto, y MemoriuM lo dice en vez de inventar.'), 'warn') : null,
        result.truncated ? notice(t('No cabía todo: se ha recortado.'), 'warn') : null, result.must_review ? notice(t('Parte de esto conviene revisarlo antes de usarlo.'), 'warn') : null,
        (result.skills || []).length ? block(t('Skills'), rows(result.skills.map(function (skill) { return row({ href: hrefTo('skills', skill.id), title: skill.name, text: skill.reason, meta: [t('Versión {n}', { n: skill.version }), scopeLabel(skill.scope), skill.must_confirm ? status(t('Pide confirmación'), 'hot') : null] }); }))) : null,
        (result.handoffs || []).length ? block(t('Relevos'), rows(result.handoffs.map(card))) : null, (result.observations || []).length ? block(t('Memorias'), rows(result.observations.map(card))) : null,
        (result.next_actions || []).length ? block(t('Qué le sugiere hacer'), el('ul', { class: 'plain' }, result.next_actions.map(function (item) { return el('li', { text: item }); }))) : null,
        result.text ? fold(t('Texto exacto que recibe'), el('pre', { class: 'code', text: result.text })) : null, result.project_context ? rawJson(t('Contexto del proyecto'), result.project_context) : null));
    } catch (err) { if (isCurrent(seq)) put(output, errorBox(err)); } finally { submit.removeAttribute('aria-busy'); }
  } } },
    segmented(t('Momento'), [['start', t('Al empezar')], ['stuck', t('Atascado')], ['workflow', t('Buscar un método')]], 'start', function (value) { kind = value; }), field(t('¿Qué va a hacer el agente?'), intent), field(t('Proyecto'), project),
    el('details', { class: 'fold' }, el('summary', { text: t('Más opciones') }), el('div', { class: 'fold-body stack' }, field(t('Archivos, uno por línea'), files), field(t('Ámbito'), scope), field(t('Tamaño máximo en bytes'), budget), compact, strict)), el('div', null, submit));
  paint(seq, [pageHead(), el('div', { class: 'columns columns-even' }, form, output)]);
}
`;
