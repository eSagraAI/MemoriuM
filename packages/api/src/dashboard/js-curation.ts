export const JS_CURATION = String.raw`
const ENTITIES = { observation: msg('Memoria'), skill: msg('Skill'), project_context: msg('Contexto'), decision_rule: msg('Regla'), session: msg('Sesión'), prompt: msg('Prompt'), project: msg('Proyecto'), workspace: msg('Espacio de trabajo'), relation: msg('Relación'), skill_candidate: msg('Idea de skill'), api_token: msg('Token'), membership: msg('Miembro') };
function entityLabel(value) { return ENTITIES[value] ? t(ENTITIES[value]) : String(value || '—'); }
function knownTitles() {
  const titles = {};
  state.recent.rows.forEach(function (item) { titles[item.id] = item.title; });
  ((state.inbox && state.inbox.items) || []).forEach(function (item) { titles[item.entity_id] = workTitle(item); });
  return titles;
}

async function viewApprovals(route, seq) {
  const filter = route.query.has('status') ? route.query.get('status') : 'pending';
  const results = await Promise.all([api('/api/v1/approvals' + buildQuery({ status: filter === 'all' ? '' : filter, limit: 200 })), settle(loadRecent())]);
  if (!isCurrent(seq)) return;
  const list = results[0].approvals || [];
  const titles = knownTitles();
  const decide = function (approval, decision) {
    const must = decision === 'reject';
    const reason = textarea({ rows: '3', required: must });
    openDrawer({ title: decision === 'approve' ? t('Aprobar') : t('Rechazar'), submit: decision === 'approve' ? t('Aprobar') : t('Rechazar'), danger: decision === 'reject',
      content: [el('p', null, entityLabel(approval.entity_type), ': ', el('strong', { text: titles[approval.entity_id] || approval.entity_id })), field(t('Motivo'), reason, must ? t('Hace falta. Queda en la auditoría.') : t('Opcional. Queda en la auditoría.'))],
      onSubmit: async function () {
        const body = { decision: decision };
        if (reason.value.trim()) body.reason = reason.value.trim();
        await post('/api/v1/approvals/' + encodeURIComponent(approval.id) + '/decide', body);
        toast(decision === 'approve' ? t('Aprobado') : t('Rechazado'));
        await afterChange();
        return true;
      } });
  };
  paint(seq, [pageHead(), el('div', { class: 'reading' },
    el('div', { class: 'list-tools' }, segmented(t('Filtrar aprobaciones'), [['pending', t('Pendientes')], ['approved', t('Aprobadas')], ['rejected', t('Rechazadas')], ['cancelled', t('Canceladas')], ['all', t('Todas')]], filter, function (value) { setQuery({ status: value }); })),
    list.length ? rows(list.map(function (approval) {
      const node = row({ title: entityHref(approval) ? el('a', { href: entityHref(approval), text: titles[approval.entity_id] || entityLabel(approval.entity_type) + ' ' + shortId(approval.entity_id) }) : titles[approval.entity_id] || shortId(approval.entity_id), tone: approval.status === 'pending' ? 'hot' : '', text: approval.reason,
        meta: [entityLabel(approval.entity_type), approval.payload && approval.payload.scope ? scopeLabel(approval.payload.scope) : null, statusOf(approval.status), timeNode(approval.decided_at || approval.created_at)] });
      node.appendChild(el('span', { class: 'row-actions' }, approval.status === 'pending' ? [button(t('Aprobar'), function () { decide(approval, 'approve'); }, { small: true }), button(t('Rechazar'), function () { decide(approval, 'reject'); }, { small: true, kind: 'danger' })] : null,
        moreMenu([{ label: t('Ver los datos'), run: function () { openDrawer({ title: t('Datos de la solicitud'), content: [facts([[t('Identificador'), mono(approval.id)], [t('Acción'), approval.action], [t('Entidad'), entityLink(approval.entity_type, approval.entity_id)], [t('La pidió'), mono(approval.requested_by || '—')], [t('La decidió'), approval.decided_by ? mono(approval.decided_by) : null], [t('Creada'), fmtDate(approval.created_at)]]), el('pre', { class: 'code', text: pretty(approval.payload) })] }); } }, { label: t('Copiar el identificador'), run: function () { copy(approval.id); } }])));
      return node;
    })) : blank(filter === 'pending' ? t('No hay nada por aprobar') : t('Nada con ese estado'), t('Aquí llegan los borradores, contextos, reglas y skills que piden permiso.')))]);
}
function entityHref(item) {
  return item.entity_type === 'observation' ? hrefTo('observations', item.entity_id) : item.entity_type === 'skill' ? hrefTo('skills', item.entity_id) : item.entity_type === 'project_context' ? hrefTo('contexts', item.entity_id) : item.entity_type === 'decision_rule' ? '#/decisions' : '';
}

async function viewPrivacy(route, seq) {
  const filter = route.query.has('status') ? route.query.get('status') : 'pending';
  const results = await Promise.all([api('/api/v1/privacy/reviews' + buildQuery({ status: filter === 'all' ? '' : filter, limit: 200 })), settle(loadRecent())]);
  if (!isCurrent(seq)) return;
  const reviews = results[0].reviews || [];
  const titles = knownTitles();
  const decide = function (review, decision) {
    const copyText = { redact: [t('Censurar los datos'), t('Los datos sensibles se sustituyen por marcas dentro del texto guardado.')], keep: [t('Conservar tal cual'), t('El texto no cambia y queda constancia de que alguien lo ha revisado.')], suppress: [t('Suprimir'), t('El contenido deja de estar disponible.')] }[decision];
    const must = decision === 'keep';
    const reason = textarea({ rows: '3', required: must });
    openDrawer({ title: copyText[0], submit: copyText[0], danger: decision === 'suppress', content: [el('p', { text: copyText[1] }), field(t('Motivo'), reason, must ? t('Hace falta. Queda en la auditoría.') : t('Opcional. Queda en la auditoría.'))], onSubmit: async function () {
      const body = { decision: decision };
      if (reason.value.trim()) body.reason = reason.value.trim();
      await post('/api/v1/privacy/reviews/' + encodeURIComponent(review.id) + '/decide', body);
      toast(doneLabel(decision));
      await afterChange();
      return true;
    } });
  };
  paint(seq, [pageHead([button(t('Revisar un elemento'), scanForm), moreMenu([{ label: t('Olvidar a una persona'), danger: true, run: forgetForm }])]), el('div', { class: 'reading' },
    el('div', { class: 'list-tools' }, segmented(t('Filtrar revisiones'), [['pending', t('Pendientes')], ['redacted', t('Censuradas')], ['kept', t('Conservadas')], ['suppressed', t('Suprimidas')], ['all', t('Todas')]], filter, function (value) { setQuery({ status: value }); })),
    reviews.length ? reviews.map(function (review) {
      return el('article', { class: 'paper' }, el('h3', null, entityHref(review) ? el('a', { href: entityHref(review), text: titles[review.entity_id] || entityLabel(review.entity_type) + ' ' + shortId(review.entity_id) }) : shortId(review.entity_id)),
        meta(entityLabel(review.entity_type), statusOf(review.status), timeNode(review.decided_at || review.created_at), review.decision_reason), privacyFlags(review.flags), el('pre', { class: 'code', text: review.redacted_preview || '' }),
        review.status === 'pending' ? el('div', { class: 'decide-row' }, button(t('Censurar los datos'), function () { decide(review, 'redact'); }, { kind: 'primary' }), button(t('Conservar tal cual'), function () { decide(review, 'keep'); }), button(t('Suprimir'), function () { decide(review, 'suppress'); }, { kind: 'danger' })) : null);
    }) : blank(filter === 'pending' ? t('No hay datos sensibles por decidir') : t('Nada con ese estado'), t('MemoriuM bloquea los secretos al guardar y avisa aquí de los datos personales.')))]);
}
function scanForm() {
  const type = select([['observation', t('Memoria')], ['skill', t('Skill')]], 'observation');
  const id = input({ required: true, placeholder: 'obs_…' });
  openDrawer({ title: t('Revisar un elemento'), submit: t('Revisar'), content: [el('p', { class: 'quiet', text: t('Busca secretos y datos personales. No cambia nada hasta que decidas.') }), field(t('Qué es'), type), field(t('Identificador'), id)], onSubmit: async function () { await scanEntity(type.value, id.value.trim()); await afterChange(); return true; } });
}
function forgetForm() {
  const subject = input({ required: true, placeholder: t('Correo, usuario o nombre') });
  const word = input({ placeholder: 'FORGET' });
  const output = el('div', { 'aria-live': 'polite' });
  const real = check(t('Borrar de verdad'), false, function (on) { wordField.hidden = !on; }, t('Sin marcar, solo cuenta lo que se borraría.'));
  const wordField = field(t('Escribe FORGET para confirmar'), word);
  wordField.hidden = true;
  openDrawer({ title: t('Olvidar a una persona'), submit: t('Continuar'), danger: true, content: [notice(t('Borra las memorias, skills, prompts y pruebas donde aparezca. No se puede deshacer. Haz antes una simulación.'), 'warn'), field(t('A quién'), subject), real, wordField, output],
    onSubmit: async function () {
      const dry = !real.isOn();
      if (!dry && word.value.trim() !== 'FORGET') throw new Error(t('Escribe FORGET para confirmar.'));
      const result = await post('/api/v1/privacy/forget-subject', { subject: subject.value.trim(), dry_run: dry });
      const counts = result.counts || {};
      const text = t('{a} memorias, {b} skills, {c} prompts y {d} pruebas', { a: counts.observations || 0, b: counts.skills || 0, c: counts.prompts || 0, d: counts.outcome_evidence || 0 });
      if (result.dry_run) { put(output, notice(t('Se borrarían {what}.', { what: text }))); return false; }
      toast(t('Borrado: {what}', { what: text }));
      await afterChange();
      return true;
    } });
}

async function viewConflicts(route, seq) {
  const filter = route.query.get('status') || 'pending';
  const data = await api('/api/v1/conflicts' + buildQuery(scoped({ include_not_conflict: 'false', limit: 200 })));
  if (!isCurrent(seq)) return;
  const all = data.relations || [];
  const pending = all.filter(function (relation) { return relation.status === 'pending'; });
  const judged = all.filter(function (relation) { return relation.status !== 'pending'; });
  const shown = filter === 'all' ? all : filter === 'judged' ? judged : pending;
  paint(seq, [pageHead([linkButton(t('Ver en el grafo'), '#/graph')]), el('div', { class: 'reading' },
    el('div', { class: 'list-tools' }, segmented(t('Filtrar conflictos'), [['pending', t('Pendientes ({n})', { n: pending.length })], ['judged', t('Decididos ({n})', { n: judged.length })], ['all', t('Todos')]], filter, function (value) { setQuery({ status: value }); })),
    shown.length ? el('ul', { class: 'pairs' }, shown.map(function (relation) {
      return el('li', null, el('div', { class: 'pair' }, el('a', { href: hrefTo('observations', relation.source_observation_id), text: relation.source_title || shortId(relation.source_observation_id) }), el('span', { class: 'pair-link pair-' + relation.relation, text: relationLabel(relation.relation) }), el('a', { href: hrefTo('observations', relation.target_observation_id), text: relation.target_title || shortId(relation.target_observation_id) })),
        relation.reason ? el('p', { class: 'row-text', text: relation.reason }) : null,
        el('div', { class: 'doc-bar' }, meta(statusOf(relation.status), relation.confidence !== null && relation.confidence !== undefined ? t('Confianza {n}', { n: relation.confidence }) : null, timeNode(relation.updated_at), relation.marked_by ? t('Por {who}', { who: relation.marked_by }) : null),
          el('div', { class: 'doc-actions' }, canWrite() ? button(relation.status === 'pending' ? t('Decidir') : t('Cambiar'), function () { judgeForm(relation); }, { small: true }) : null, canApprove() ? button(t('Fusionar'), function () { mergeForm(relation); }, { small: true }) : null,
            moreMenu([canWrite() ? { label: t('Volver a ponerla en duda'), run: async function () {
              try { await post('/api/v1/relations/compare', { source_id: relation.source_observation_id, target_id: relation.target_observation_id, relation: relation.relation, confidence: relation.confidence === null || relation.confidence === undefined ? 0.5 : relation.confidence, reason: 'dashboard compare' }); toast(t('Vuelve a estar pendiente')); await afterChange(); } catch (err) { toastError(err); }
            } } : null, { label: t('Copiar el identificador'), run: function () { copy(relation.id); } }]))));
    })) : blank(filter === 'pending' ? t('Ninguna contradicción por resolver') : t('Nada con ese estado'), t('Aquí aparecen las memorias que afirman cosas distintas. El resto de relaciones está en la bandeja y en el grafo.')))]);
}
function judgeForm(relation) {
  let value = relation.relation;
  const confidence = select([['1', t('Lo sé con seguridad')], ['0.85', t('Bastante seguro')], ['0.7', t('Con alguna duda')]], '1');
  const reason = textarea({ rows: '2' });
  const evidence = textarea({ rows: '2' });
  openDrawer({ title: t('¿Cómo se relacionan?'), content: [el('ol', { class: 'plain two' }, el('li', { text: relation.source_title || relation.source_observation_id }), el('li', { text: relation.target_title || relation.target_observation_id })),
    el('fieldset', { class: 'choices choices-one' }, el('legend', { class: 'sr-only', text: t('Relación') }), Object.keys(RELATIONS).map(function (key) { return el('label', null, el('input', { type: 'radio', name: 'judge', value: key, checked: key === value, on: { change: function () { value = key; } } }), el('span', null, t(RELATIONS[key][0]), el('small', { text: t(RELATIONS[key][1]) }))); })),
    field(t('Seguridad'), confidence), field(t('Motivo'), reason), field(t('Prueba'), evidence)],
    onSubmit: async function () {
      const body = { relation_id: relation.id, relation: value, confidence: Number(confidence.value), reason: reason.value.trim() || t('Decisión tomada en el panel') };
      if (evidence.value.trim()) body.evidence = evidence.value.trim();
      await post('/api/v1/relations/judge', body);
      toast(t('Relación guardada'));
      await afterChange();
      return true;
    } });
}
function mergeForm(relation) {
  const ends = [[relation.source_observation_id, relation.source_title], [relation.target_observation_id, relation.target_title]].map(function (end) { return [end[0], end[1] || shortId(end[0])]; });
  const survivor = select(ends, ends[1][0]);
  const title = input({});
  const content = textarea({ rows: '5' });
  const tags = input({});
  const reason = input({});
  const output = el('div', { 'aria-live': 'polite' });
  let preview = null;
  const pair = function () { return { target_id: survivor.value, source_id: survivor.value === ends[0][0] ? ends[1][0] : ends[0][0] }; };
  const load = async function () {
    preview = null;
    put(output, skeleton(2));
    try {
      preview = await post('/api/v1/consolidate', Object.assign(pair(), { confirm: false }));
      const after = preview.preview || {};
      put(output, facts([[t('Se queda'), after.target_after ? after.target_after.title : survivor.value], [t('Se archiva'), ends.find(function (end) { return end[0] === pair().source_id; })[1]], [t('Huella de la vista previa'), mono(shortId(preview.fingerprint))]]));
    } catch (err) { put(output, errorBox(err)); }
  };
  survivor.addEventListener('change', load);
  openDrawer({ title: t('Fusionar dos memorias'), submit: t('Fusionar'), danger: true, onOpen: load, content: [el('p', { class: 'quiet', text: t('Una se queda y la otra pasa al archivo. Si algo cambia mientras decides, la fusión se cancela sola.') }), field(t('Cuál se queda'), survivor), output,
    el('details', { class: 'fold' }, el('summary', { text: t('Cambiar el texto final') }), el('div', { class: 'fold-body stack' }, field(t('Título'), title), field(t('Contenido'), content), field(t('Etiquetas'), tags))), field(t('Motivo'), reason)],
    onSubmit: async function () {
      if (!preview) throw new Error(t('Espera a que cargue la vista previa.'));
      const body = Object.assign(pair(), { confirm: true, fingerprint: preview.fingerprint });
      if (title.value.trim()) body.title = title.value.trim();
      if (content.value.trim()) body.content = content.value.trim();
      if (tags.value.trim()) body.tags = splitCsv(tags.value);
      if (reason.value.trim()) body.reason = reason.value.trim();
      const result = await post('/api/v1/consolidate', body);
      if (!result.wrote && result.stale) { await load(); throw new Error(t('Algo ha cambiado. Revisa la nueva vista previa y vuelve a confirmar.')); }
      toast(result.wrote ? t('Memorias fusionadas') : result.already_completed ? t('Ya estaban fusionadas') : t('No se ha podido confirmar el resultado'), result.wrote ? 'good' : 'warn');
      await afterChange();
      return true;
    } });
}

async function viewReview(route, seq) {
  const data = await api('/api/v1/reviews' + buildQuery(scoped({ limit: 100 })));
  if (!isCurrent(seq)) return;
  const due = data.due || [];
  const drafts = data.drafts || [];
  const act = function (item, action, message) { return busyButton(action === 'archive' ? t('Archivar') : action === 'approve' ? t('Aprobar') : t('Sigue siendo cierto'), async function () { await post('/api/v1/reviews', { action: action, id: item.id }); toast(message); await afterChange(); }, { small: true }); };
  const list = function (items, draft) { return rows(items.map(function (item) {
    const node = observationRow(item, null, true);
    put(node.querySelector('.row-title'), el('a', { href: hrefTo('observations', item.id), text: item.title }));
    node.appendChild(el('span', { class: 'row-actions' }, draft ? canApprove() ? act(item, 'approve', t('Memoria aprobada')) : null : canWrite() ? act(item, 'confirm', t('Vigencia confirmada')) : null, canWrite() ? act(item, 'archive', t('Memoria archivada')) : null));
    return node;
  })); };
  paint(seq, [pageHead(), el('div', { class: 'reading' },
    el('p', { class: 'lead', text: t('Una memoria no caduca sola. De vez en cuando conviene preguntarse si sigue siendo cierta.') }),
    due.length || drafts.length ? null : blank(t('Nada por revisar'), t('Todas tus memorias están al día.')),
    due.length ? block(t('Por comprobar ({n})', { n: fmtNumber(data.counts ? data.counts.due : due.length) }), list(due, false)) : null,
    drafts.length ? block(t('Borradores ({n})', { n: fmtNumber(data.counts ? data.counts.drafts : drafts.length) }), list(drafts, true)) : null)]);
}
`;
