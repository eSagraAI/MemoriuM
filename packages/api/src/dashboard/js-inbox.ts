export const JS_INBOX = String.raw`
const QUEUES = {
  privacy_reviews: { label: msg('Datos personales'), ask: msg('Contiene datos sensibles. ¿Qué hacemos con ellos?'), why: msg('Las memorias con datos personales o secretos esperan a que alguien decida.'), tab: 'privacy' },
  approvals: { label: msg('Aprobaciones'), ask: msg('¿Lo das por bueno?'), why: msg('Los borradores no llegan a los agentes hasta que alguien los aprueba.'), tab: 'approvals' },
  skill_promotions: { label: msg('Skills por aprobar'), ask: msg('¿Apruebas esta skill?'), why: msg('Una skill aprobada se sugiere a los agentes como procedimiento fiable.'), tab: 'skills' },
  sync_conflicts: { label: msg('Versiones en conflicto'), ask: msg('Hay dos versiones distintas. ¿Cuál se queda?'), why: msg('Dos equipos cambiaron lo mismo y hay que elegir una versión.'), tab: 'sync' },
  relations: { label: msg('Relaciones entre memorias'), ask: msg('¿Cómo se relacionan estas dos memorias?'), why: msg('Memorias parecidas que podrían repetirse, completarse o contradecirse.'), tab: 'conflicts' },
  review_due: { label: msg('Memorias por revisar'), ask: msg('¿Sigue siendo cierto?'), why: msg('Ha pasado tiempo desde la última vez que alguien confirmó esta memoria.'), tab: 'review' },
  drafts: { label: msg('Borradores sueltos'), ask: msg('¿Apruebas este borrador?'), why: msg('Borradores que nadie ha enviado a aprobar.'), tab: 'review' },
  skill_candidates: { label: msg('Ideas de skill'), ask: msg('¿Merece convertirse en una skill?'), why: msg('Un agente ha visto un procedimiento que se repite.'), tab: 'skills' },
  skill_refresh: { label: msg('Skills por refrescar'), ask: msg('¿Sigue funcionando esta skill?'), why: msg('Lleva tiempo sin comprobarse o alguien avisó de que ha cambiado.'), tab: 'skills' }
};
const ACTIONS = {
  approve: [msg('Aprobar'), msg('Aprobado')], reject: [msg('Rechazar'), msg('Rechazado')],
  redact: [msg('Censurar los datos'), msg('Datos censurados')], keep: [msg('Conservar tal cual'), msg('Conservado tal cual')], suppress: [msg('Suprimir'), msg('Suprimido')],
  judge: [msg('Guardar relación'), msg('Relación guardada')],
  keep_local: [msg('Quedarme con la mía'), msg('Se queda tu versión')], take_remote: [msg('Usar la que llega'), msg('Se usa la versión que llega')], dismissed: [msg('Descartar'), msg('Descartado')],
  confirm: [msg('Sigue siendo cierto'), msg('Confirmado')], archive: [msg('Archivar'), msg('Archivado')],
  drafted: [msg('Ya tiene su skill'), msg('Marcado como hecho')], report_outcome: [msg('Registrar resultado'), msg('Resultado registrado')], deprecate: [msg('Retirar la skill'), msg('Skill retirada')]
};
const RISKY = ['reject', 'suppress', 'deprecate', 'take_remote', 'archive'];
const RELATIONS = {
  related: [msg('Relacionadas'), msg('Tratan de lo mismo')], compatible: [msg('Se complementan'), msg('Las dos valen a la vez')], scoped: [msg('Cada una en su ámbito'), msg('Valen en contextos distintos')],
  conflicts_with: [msg('Se contradicen'), msg('No pueden ser ciertas las dos')], supersedes: [msg('La primera reemplaza a la segunda'), msg('La segunda queda anticuada')], not_conflict: [msg('No tienen que ver'), msg('No volver a proponerlas')]
};
const MODES = { auto: msg('Se resuelve sola'), agent: msg('La lleva un agente'), human: msg('Solo una persona'), off: msg('Apagada') };
const OUTCOMES = { helped: msg('Ayudó'), not_helped: msg('No ayudó'), stale: msg('Está anticuada'), passed: msg('Pasó las comprobaciones'), failed: msg('Falló las comprobaciones') };
function queueInfo(queue) { return QUEUES[queue] || { label: queue, ask: queue, why: '', tab: 'inbox' }; }
function relationLabel(value) { return RELATIONS[value] ? t(RELATIONS[value][0]) : String(value || '—'); }
function actionLabel(value) { return ACTIONS[value] ? t(ACTIONS[value][0]) : String(value || '—'); }
function doneLabel(value) { return ACTIONS[value] ? t(ACTIONS[value][1]) : String(value || '—'); }
function outcomeLabel(value) { return OUTCOMES[value] ? t(OUTCOMES[value]) : String(value || '—'); }
function workTitle(item) { return /^Missing \w+ /.test(item.title || '') ? t('Ya no existe') + ' (' + shortId(item.entity_id) + ')' : String(item.title || item.id).replace(/^(Privacidad|Relación pendiente|Candidato de skill|Sync): /, ''); }
function workPath(item) { return '/api/v1/work/items/' + encodeURIComponent(item.queue) + '/' + encodeURIComponent(item.id); }

function workRow(item, inside) {
  const lease = item.lease && item.lease.active ? item.lease : null;
  return row({
    id: item.work_id, href: inside ? hrefKeep('inbox', item.work_id) : hrefTo('inbox', item.work_id), tone: item.exhausted || (item.needs_human && item.mode !== 'human') ? 'hot' : '', title: workTitle(item),
    meta: [t(queueInfo(item.queue).label), item.project, timeNode(item.created_at), lease ? status(lease.held_by_me ? t('Reservada por ti') : t('En manos de {who}', { who: lease.holder_actor_key || t('otro agente') }), 'plain') : null, item.needs_human && item.mode !== 'human' ? status(t('Un agente pide ayuda'), 'hot') : null]
  });
}

async function viewInbox(route, seq) {
  let items = [];
  const queue = route.query.get('queue') || '';
  await splitView(seq, {
    listLabel: t('Tareas pendientes'), detailLabel: t('Decisión'),
    actions: canApprove() ? [busyButton(t('Ejecutar automatización'), function () { return runAutomation(false); }, { icon: 'refresh' })] : [],
    blank: blank(t('Elige una tarea'), t('Aquí verás el contexto y podrás decidir.')),
    list: async function () {
      const data = await api('/api/v1/work/inbox' + buildQuery({ limit: 200, project: state.project, queues: queue }));
      const summary = summarizeInbox(data);
      items = summary.items;
      if (!queue) { state.inbox = summary; renderNav(); }
      const mine = items.filter(function (item) { return !summary.enabled || needsYou(item); });
      const shared = items.filter(function (item) { return mine.indexOf(item) === -1; });
      const nodes = [];
      const present = Object.keys(QUEUES).filter(function (key) { return summary.counts[key] || key === queue; });
      if (present.length > 1 || queue) nodes.push(el('div', { class: 'list-tools' }, select([['', t('Todas las tareas')]].concat(present.map(function (key) { return [key, t(QUEUES[key].label) + (summary.counts[key] ? ' (' + fmtNumber(summary.counts[key]) + ')' : '')]; })), queue, function (value) { setQuery({ queue: value }); }, { 'aria-label': t('Tipo de tarea') })));
      if (!summary.enabled) nodes.push(notice(t('La automatización está apagada. Puedes ver las tareas; para decidir desde aquí hay que encenderla.'), 'warn', isOwner() ? busyButton(t('Encender'), function () { return setAutomation({ enabled: true }, t('Automatización encendida')); }, { small: true }) : null));
      if (!items.length) nodes.push(blank(t('Todo al día'), t('No hay nada pendiente. Cuando algo necesite una decisión, aparecerá aquí.')));
      if (mine.length) nodes.push(el('h2', { class: 'list-head' }, summary.enabled ? t('Te esperan a ti') : t('Pendientes'), el('span', { class: 'count', text: fmtNumber(mine.length) })), rows(mine.map(function (item) { return workRow(item, true); })));
      const groups = {};
      shared.forEach(function (item) { (groups[item.queue] = groups[item.queue] || []).push(item); });
      const keys = Object.keys(groups);
      if (keys.length) nodes.push(el('h2', { class: 'list-head' }, t('También puede un agente')));
      keys.forEach(function (key) {
        const group = groups[key];
        const total = summary.counts[key] || group.length;
        const holds = group.some(function (item) { return item.work_id === route.id; });
        nodes.push(el('details', { class: 'group', open: holds || !!queue || !mine.length && keys.length === 1 || route.query.get('group') === 'agent' && key === keys[0] },
          el('summary', null, t(queueInfo(key).label), el('span', { class: 'count', text: fmtNumber(total) })), rows(group.map(function (item) { return workRow(item, true); })),
          total > group.length ? el('p', { class: 'quiet', text: t('Se muestran las {n} primeras.', { n: group.length }) }) : null));
      });
      return { nodes: nodes, first: mine[0] ? mine[0].work_id : shared[0] ? shared[0].work_id : '' };
    },
    detail: async function (workId) {
      const cut = workId.indexOf(':');
      const ref = { queue: workId.slice(0, cut), id: workId.slice(cut + 1) };
      const found = await settle(api(workPath(ref) + '/context'));
      if (!found.ok) {
        if (found.error.status !== 404) throw found.error;
        const past = await settle(api(workPath(ref)));
        const decisions = past.ok ? past.value.decisions || [] : [];
        return [blank(t('Esta tarea ya no está pendiente'), decisions.length ? t('Se decidió: {what}, {when}.', { what: doneLabel(decisions[0].action).toLowerCase(), when: fmtAgo(decisions[0].created_at) }) : t('Alguien la ha resuelto o ha dejado de hacer falta.'), linkButton(t('Volver a la bandeja'), '#/inbox'))];
      }
      return decisionPanel(found.value);
    }
  });
}

function decisionPanel(data) {
  const item = data.item;
  const info = queueInfo(item.queue);
  const context = data.context || {};
  const enabled = !!(data.policy && data.policy.enabled);
  const lease = item.lease && item.lease.active ? item.lease : null;
  const taken = lease && !lease.held_by_me;
  const actions = item.actions || [];
  const reason = input({ placeholder: t('Por qué (opcional)'), 'aria-label': t('Motivo de la decisión'), maxlength: '500' });
  const evidence = textarea({ rows: '2', placeholder: t('Un dato, una prueba o un enlace que lo respalde') });
  const sure = select([['1', t('Lo sé con seguridad')], ['0.85', t('Bastante seguro')], ['0.7', t('Con alguna duda')]], '1');
  const problem = el('div', null);
  const extra = {};
  const parts = [];
  if (item.queue === 'relations') {
    const current = (context.relation && context.relation.relation) || 'related';
    extra.relation = current;
    parts.push(el('fieldset', { class: 'choices' }, el('legend', { class: 'sr-only', text: t(info.ask) }), Object.keys(RELATIONS).map(function (key) {
      return el('label', null, el('input', { type: 'radio', name: 'relation', value: key, checked: key === current, on: { change: function () { extra.relation = key; } } }), el('span', null, t(RELATIONS[key][0]), el('small', { text: t(RELATIONS[key][1]) })));
    })));
  }
  if (item.queue === 'skill_refresh') {
    extra.outcome = 'helped';
    extra.source = 'user_confirmed';
    parts.push(field(t('¿Qué pasó la última vez que se usó?'), select(Object.keys(OUTCOMES).map(function (key) { return [key, t(OUTCOMES[key])]; }), 'helped', function (value) { extra.outcome = value; })));
  }
  const submit = async function (action) {
    clear(problem);
    const payload = { action: action, reason: reason.value.trim() || t('Decisión tomada en el panel: {what}', { what: actionLabel(action).toLowerCase() }), confidence: Number(sure.value) };
    if (evidence.value.trim()) payload.evidence = evidence.value.trim();
    if (action === 'judge') payload.relation = extra.relation;
    if (action === 'report_outcome') { payload.outcome = extra.outcome; payload.source = extra.source; }
    try { await resolveWork(item, payload); }
    catch (err) { put(problem, errorBox(err)); return; }
    toast(doneLabel(action));
    await leaveItem(item);
  };
  const buttons = enabled && !taken ? actions.map(function (action, index) {
    return busyButton(actionLabel(action), async function () {
      if (action === 'suppress' && !(await confirmBox({ title: t('¿Suprimir por completo?'), message: t('El contenido deja de estar disponible. La decisión queda en la auditoría.'), confirm: t('Suprimir'), danger: true }))) return;
      await submit(action);
    }, { kind: index === 0 ? 'primary' : RISKY.indexOf(action) !== -1 ? 'danger' : '' });
  }) : [];
  if (item.queue === 'skill_candidates' && enabled && !taken && canWrite()) buttons.unshift(button(t('Crear la skill'), function () {
    const candidate = context.candidate || {};
    const proof = context.evidence || {};
    skillForm(null, { name: previewText(candidate.dedupe_key), project: candidate.project, why: typeof proof.text === 'string' ? proof.text : '', after: async function () { await resolveWork(item, { action: 'drafted', reason: t('Skill creada desde el panel'), confidence: 1 }); } });
  }, { kind: 'primary' }));
  if (buttons.length > 1 && item.queue === 'skill_candidates') buttons.slice(1).forEach(function (node) { node.classList.remove('btn-primary'); });

  return [
    el('p', { class: 'kicker' }, t(info.label), item.project ? ' · ' + item.project : '', ' · ', timeNode(item.created_at)),
    el('h2', { class: 'ask', text: t(info.ask) }),
    el('p', { class: 'quiet', text: t(info.why) }),
    workContext(item, context),
    el('div', { class: 'decide' },
      taken ? notice(t('{who} la tiene reservada hasta las {time}.', { who: lease.holder_actor_key || t('Otro agente'), time: new Date(lease.expires_at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) })) : null,
      !enabled ? notice(t('Con la automatización apagada no se puede decidir desde la bandeja.'), 'warn', linkButton(t('Abrir {place}', { place: t(info.label) }), '#/' + info.tab)) : null,
      enabled && !taken && !actions.length ? notice(t('Tu rol puede ver esta tarea, pero no resolverla.')) : null,
      buttons.length ? [parts, el('div', { class: 'decide-row' }, buttons), reason,
        el('details', { class: 'fold' }, el('summary', { text: t('Añadir prueba o grado de seguridad') }), el('div', { class: 'fold-body stack' }, field(t('Prueba'), evidence), field(t('Seguridad'), sure, t('Queda en la auditoría junto a tu decisión.'))))] : null,
      problem, leaseTools(item, lease, enabled, actions)),
    fold(t('Ficha técnica'), facts([[t('Identificador'), mono(item.work_id)], [t('Entidad'), entityLink(item.entity_type, item.entity_id)], [t('Quién la lleva'), MODES[item.mode] ? t(MODES[item.mode]) : item.mode], [t('Confianza mínima para agentes'), String(data.policy ? data.policy.min_confidence : '—')], [t('Intentos'), fmtNumber(item.attempts)], [t('Prioridad'), String(item.priority)]]))
  ];
}
function leaseTools(item, lease, enabled, actions) {
  if (!enabled || !actions.length || !canWrite() || (lease && !lease.held_by_me)) return null;
  const held = state.leases[item.work_id];
  if (!held || Date.parse(held.expires_at) <= Date.now()) {
    return el('p', { class: 'quiet' }, t('¿Necesitas pensarlo?'), ' ', textButton(t('Resérvala para que nadie más la toque'), async function () {
      try { state.leases[item.work_id] = (await post(workPath(item) + '/claim')).lease; toast(t('Reservada para ti')); await reload(); } catch (err) { toastError(err); }
    }));
  }
  const clock = el('b', null);
  const tick = function () {
    const left = Math.max(0, Math.round((Date.parse(held.expires_at) - Date.now()) / 1000));
    clock.textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
    if (!clock.isConnected && left < 1) return;
    if (left <= 0) { delete state.leases[item.work_id]; if (clock.isConnected) reload(); return; }
    window.setTimeout(tick, 1000);
  };
  tick();
  const release = function (outcome, message) {
    return async function () {
      try { await post(workPath(item) + '/release', { lease_token: held.token, outcome: outcome }); delete state.leases[item.work_id]; toast(message); await afterChange(); } catch (err) { toastError(err); }
    };
  };
  return el('div', { class: 'lease' }, el('span', null, t('Reservada para ti'), ' ', clock), textButton(t('Soltarla'), release('released', t('Tarea liberada'))), textButton(t('Dejarla para una persona'), release('needs_human', t('Marcada para una persona'))));
}
async function resolveWork(item, payload) {
  const held = state.leases[item.work_id];
  const own = held && Date.parse(held.expires_at) > Date.now() + 1500;
  const lease = own ? held : (await post(workPath(item) + '/claim')).lease;
  try { await post(workPath(item) + '/resolve', Object.assign({ lease_token: lease.token }, payload)); }
  catch (err) {
    if (!own) await settle(post(workPath(item) + '/release', { lease_token: lease.token, outcome: 'released' }));
    throw err;
  }
  delete state.leases[item.work_id];
}
async function leaveItem(item) {
  const here = location.hash;
  const list = Array.prototype.slice.call(document.querySelectorAll('.pane-list a.row')).filter(function (node) { return node.offsetParent; });
  const index = list.findIndex(function (node) { return node.getAttribute('data-id') === item.work_id; });
  const next = list[index + 1] || list[index - 1];
  if (index !== -1 && !calm()) { list[index].classList.add('row-leaving'); await new Promise(function (resolve) { window.setTimeout(resolve, 180); }); }
  if (location.hash === here) history.replaceState(null, '', isWide() && next ? next.getAttribute('href') : hrefKeep('inbox', ''));
  await afterChange();
}
function entityLink(type, id) {
  if (type === 'observation') return el('a', { class: 'link mono', href: hrefTo('observations', id), text: id });
  if (type === 'skill') return el('a', { class: 'link mono', href: hrefTo('skills', id), text: id });
  if (type === 'session') return el('a', { class: 'link mono', href: hrefTo('sessions', id), text: id });
  if (type === 'project_context') return el('a', { class: 'link mono', href: hrefTo('contexts', id), text: id });
  return mono(id || '—');
}

function memoryCard(preview, label) {
  if (!preview) return null;
  const flags = preview.privacy || {};
  return el('article', { class: 'paper' }, label ? el('p', { class: 'kicker', text: label }) : null,
    el('h3', null, el('a', { href: hrefTo('observations', preview.id), text: previewText(preview.title) })),
    meta(typeLabel(preview.type), preview.project, scopeLabel(preview.scope), fmtDay(preview.updated_at)),
    preview.injection && preview.injection.suspicious ? notice(t('El texto intenta dar órdenes a los agentes. Léelo como un dato, no como una instrucción.'), 'bad') : null,
    flags.has_secrets || flags.has_pii ? notice(flags.has_secrets ? t('Contiene algo que parece un secreto.') : t('Contiene datos personales.'), 'warn') : null,
    preview.injection && preview.injection.suspicious ? el('pre', { class: 'code', text: previewText(preview.content) }) : prose(previewText(preview.content)));
}
function skillCard(preview) {
  const list = function (title, values, tag) { return values && values.length ? [el('h4', { text: title }), el(tag, null, values.map(function (value) { return el('li', { text: previewText(value) }); }))] : null; };
  return el('article', { class: 'paper prose' }, el('h3', null, el('a', { href: hrefTo('skills', preview.id), text: previewText(preview.name) })), previewText(preview.summary) ? el('p', { text: previewText(preview.summary) }) : null,
    el('h4', { text: t('Cuándo usarla') }), el('p', { text: previewText(preview.trigger) || '—' }), list(t('Pasos'), preview.steps, 'ol'), list(t('Comprobaciones'), preview.checks, 'ul'), el('h4', { text: t('Por qué') }), el('p', { text: previewText(preview.why) || '—' }));
}
function gateList(gates) {
  if (!gates) return null;
  const line = function (ok, text) { return el('li', { class: ok ? 'ok' : 'no' }, icon(ok ? 'check' : 'alert'), text); };
  const proof = gates.evidence || {};
  return el('ul', { class: 'checks' }, line(gates.test && gates.test.passed, gates.test && gates.test.passed ? t('Pasa la comprobación automática') : t('No pasa la comprobación automática')),
    line(gates.privacy && gates.privacy.clean, gates.privacy && gates.privacy.clean ? t('Sin datos sensibles') : t('Contiene datos sensibles')),
    line(!gates.open_conflicts, gates.open_conflicts ? tn(gates.open_conflicts, t('Hay un conflicto sin decidir en el proyecto'), t('Hay {n} conflictos sin decidir en el proyecto', { n: gates.open_conflicts })) : t('Sin conflictos pendientes')),
    proof.required ? line(proof.ok, tn(proof.positive_actors, t('Pruebas de uso de una persona o agente, hacen falta {m}', { m: proof.min_positive_actors }), t('Pruebas de uso de {n} personas o agentes, hacen falta {m}', { n: proof.positive_actors, m: proof.min_positive_actors }))) : null);
}
function workContext(item, context) {
  if (item.queue === 'relations') return el('div', { class: 'versus' }, memoryCard(context.source, t('Primera')), memoryCard(context.target, t('Segunda')));
  if (context.observation) return memoryCard(context.observation);
  if (context.skill) return [skillCard(context.skill), gateList(context.gates)];
  if (context.privacy_review) return el('article', { class: 'paper' }, el('h3', { text: workTitle(item) }), privacyFlags(context.privacy_review.flags), el('p', { class: 'quiet', text: t('Así quedaría con los datos censurados:') }), el('pre', { class: 'code', text: context.privacy_review.redacted_preview || '' }));
  if (context.conflict) return el('div', { class: 'versus' }, versionCard(t('La tuya'), context.local, context.conflict.local_revision), versionCard(t('La que llega'), context.incoming, context.conflict.incoming_revision));
  if (context.project_context) {
    const bundle = context.project_context;
    return el('article', { class: 'paper prose' }, el('h3', { text: previewText(bundle.name) }), [[t('Objetivos'), bundle.goals], [t('Convenciones'), bundle.conventions], [t('Límites'), bundle.constraints], [t('Referencias'), bundle.references]].map(function (part) {
      return part[1] && part[1].length ? [el('h4', { text: part[0] }), el('ul', null, part[1].map(function (value) { return el('li', { text: previewText(value) }); }))] : null;
    }));
  }
  if (context.decision_rule) return el('article', { class: 'paper' }, ruleText(previewText(context.decision_rule.if_text), previewText(context.decision_rule.then_text), context.decision_rule.action));
  if (context.candidate) return el('article', { class: 'paper' }, el('h3', { text: previewText(context.candidate.dedupe_key) }), context.evidence && typeof context.evidence.text === 'string' ? el('p', { text: context.evidence.text }) : el('pre', { class: 'code', text: pretty(context.evidence) }));
  return null;
}
function versionCard(title, payload, revision) {
  const data = payload || {};
  const name = previewText(data.title || data.name);
  return el('article', { class: 'paper' }, el('p', { class: 'kicker', text: title + (revision !== null && revision !== undefined ? ' · ' + t('revisión {n}', { n: revision }) : '') }), name ? el('h3', { text: name }) : null, data.content ? prose(previewText(data.content)) : null, rawJson(t('Datos completos'), data));
}
function privacyFlags(flags) {
  const f = flags || {};
  const kinds = [].concat(f.secret_kinds || [], f.pii_kinds || []);
  return el('p', null, status(f.has_secrets ? t('Secretos') : f.has_pii ? t('Datos personales') : t('Sin hallazgos'), f.has_secrets ? 'bad' : f.has_pii ? 'hot' : 'good'), kinds.length ? ' ' + kinds.join(', ') : '');
}

async function setAutomation(patch, message) {
  await api('/api/v1/workspaces/settings', { method: 'PATCH', body: { overrides: { automation: patch } } });
  const me = await settle(api('/api/v1/me'));
  if (me.ok) state.me = me.value;
  toast(message);
  await afterChange();
}
async function runAutomation(dryRun) {
  const result = await post('/api/v1/automation/run', { dry_run: dryRun });
  const counts = result.counts || {};
  if (!dryRun) {
    toast(!result.enabled ? t('La automatización está apagada') : counts.resolved ? tn(counts.resolved, t('Una tarea resuelta'), t('{n} tareas resueltas', { n: counts.resolved })) : t('No había nada que pudiera resolver sola'), result.enabled ? 'good' : 'warn');
    await afterChange();
  }
  return result;
}
const SKIP_REASONS = { not_applicable: msg('ninguna regla segura encaja'), already_decided: msg('ya estaban decididas'), below_threshold: msg('no llega a la confianza mínima') };
function decisionLine(decision) {
  const who = decision.actor && typeof decision.actor === 'object' ? decision.actor.display_name || decision.actor.actor_key : decision.actor;
  return el('li', null, timeNode(decision.created_at), el('span', null, el('strong', { text: doneLabel(decision.action) }), ' ', t(queueInfo(decision.queue).label), el('small', { text: (decision.mode === 'deterministic' ? t('Automático') : who || decision.mode || '') + (decision.reason ? ' · ' + decision.reason : '') })));
}

async function viewAutomation(route, seq) {
  const data = await api('/api/v1/automation/status');
  if (!isCurrent(seq)) return;
  const policy = data.automation || {};
  const queues = data.queues || {};
  const owner = isOwner();
  const runs = data.last_runs || [];
  const decisions = data.recent_decisions || [];
  const plan = el('div', { 'aria-live': 'polite' });
  const simulate = async function () {
    const result = await runAutomation(true);
    const counts = result.counts || {};
    const reasons = {};
    Object.keys(result.queues || {}).forEach(function (key) { const part = result.queues[key].reasons || {}; Object.keys(part).forEach(function (name) { reasons[name] = (reasons[name] || 0) + part[name]; }); });
    put(plan, el('div', { class: 'paper enter' }, el('h3', { text: counts.planned ? tn(counts.planned, t('Resolvería una tarea'), t('Resolvería {n} tareas', { n: counts.planned })) : t('Ahora mismo no resolvería nada sola') }),
      el('p', { class: 'quiet', text: tn(counts.checked, t('Es una simulación: no se ha cambiado nada. Ha mirado una tarea.'), t('Es una simulación: no se ha cambiado nada. Ha mirado {n} tareas.', { n: fmtNumber(counts.checked) })) }),
      (result.decisions || []).length ? el('ul', { class: 'plain' }, result.decisions.slice(0, 20).map(function (item) { return el('li', null, el('strong', { text: actionLabel(item.action) }), ' ', t(queueInfo(item.queue).label), item.reason ? el('small', { text: item.reason }) : null); })) : null,
      Object.keys(reasons).length ? el('p', { class: 'quiet', text: t('Lo que deja pasar:') + ' ' + Object.keys(reasons).map(function (name) { return (SKIP_REASONS[name] ? t(SKIP_REASONS[name]) : name) + ' (' + reasons[name] + ')'; }).join(', ') }) : null));
  };
  const presets = [['personal', t('Personal')], ['conservative', t('Prudente')]];
  if (policy.preset === 'custom') presets.push(['custom', t('A tu medida')]);
  const presetText = { personal: t('Resuelve sola lo rutinario y seguro. Las skills y las relaciones quedan para un agente o para ti.'), conservative: t('No resuelve nada sola. Todo pasa por un agente o por una persona.'), custom: t('Has ajustado algún tipo de tarea a mano.') };
  paint(seq, [
    pageHead(canApprove() ? [busyButton(t('Simular'), simulate), busyButton(t('Ejecutar ahora'), function () { return runAutomation(false); }, { kind: 'primary', disabled: !policy.enabled })] : []),
    el('div', { class: 'columns' },
      el('div', { class: 'column-main' },
        el('section', { class: 'block' },
          el('div', { class: 'lead-row' }, el('p', { class: 'lead' }, automationSentence(policy, runs[0])), owner ? toggle(policy.enabled ? t('Encendida') : t('Apagada'), policy.enabled, function (on) { return setAutomation({ enabled: on }, on ? t('Automatización encendida') : t('Automatización apagada')); }) : null),
          plan),
        block(t('Quién se ocupa de qué'), [
          owner ? el('div', { class: 'preset' }, segmented(t('Estilo de automatización'), presets, policy.preset, function (value) { if (value !== 'custom') setAutomation({ preset: value }, t('Estilo aplicado')).catch(toastError); }), el('p', { class: 'quiet', text: presetText[policy.preset] || '' })) : null,
          el('ul', { class: 'policy' }, Object.keys(QUEUES).filter(function (key) { return queues[key]; }).map(function (key) {
            const rule = (policy.categories || {})[key] || {};
            const pending = queues[key].pending || 0;
            const save = function (patch) { const categories = {}; categories[key] = Object.assign({ mode: rule.mode, min_confidence: rule.min_confidence }, patch); return setAutomation({ categories: categories }, t('Cambio guardado')).catch(function (err) { toastError(err); reload(); }); };
            const level = input({ type: 'number', min: '0', max: '1', step: '0.05', value: String(rule.min_confidence), 'aria-label': t('Confianza mínima para {what}', { what: t(QUEUES[key].label) }), on: { change: function () { save({ min_confidence: Number(level.value) }); } } });
            return el('li', null, el('div', null, el('strong', null, t(QUEUES[key].label), pending ? el('a', { class: 'count', href: hrefTo('inbox', '', { queue: key }), 'aria-label': t('{n} pendientes', { n: pending }), text: fmtNumber(pending) }) : null), el('small', { text: t(QUEUES[key].why) })),
              owner ? select(Object.keys(MODES).map(function (mode) { return [mode, t(MODES[mode])]; }), rule.mode, function (value) { save({ mode: value }); }, { 'aria-label': t('Quién lleva {what}', { what: t(QUEUES[key].label) }) }) : status(MODES[rule.mode] ? t(MODES[rule.mode]) : rule.mode),
              owner ? level : el('span', { class: 'mono', text: String(rule.min_confidence) }));
          })),
          el('p', { class: 'quiet', text: t('El número es la confianza mínima, de 0 a 1, que un agente debe declarar para poder decidir.') })
        ])),
      el('div', { class: 'column-side' },
        block(t('Últimas decisiones'), decisions.length ? el('ol', { class: 'log' }, decisions.slice(0, 15).map(decisionLine)) : el('p', { class: 'quiet', text: t('Aún no se ha decidido nada desde la bandeja.') })),
        block(t('Últimas pasadas'), runs.length ? el('ol', { class: 'log' }, runs.map(function (run) {
          const counts = (run.summary && run.summary.counts) || {};
          return el('li', null, timeNode(run.started_at), el('span', null, run.status === 'failed' ? status(t('Falló'), 'bad') : counts.resolved ? tn(counts.resolved, t('Una resuelta'), t('{n} resueltas', { n: counts.resolved })) : t('Nada que resolver'), el('small', { text: run.error || t('Tareas miradas: {n}. Sin tocar: {m}.', { n: fmtNumber(counts.checked), m: fmtNumber(counts.skipped) }) })));
        })) : el('p', { class: 'quiet', text: t('Todavía no ha habido ninguna.') })),
        fold(t('Límites'), facts([[t('Ámbitos permitidos'), (policy.allowed_scopes || []).map(scopeLabel).join(', ')], [t('Reserva máxima por tarea'), t('{n} segundos', { n: policy.lease_seconds })], [t('Intentos antes de pedir ayuda'), String(policy.max_claims)], [t('Tareas por pasada'), String(policy.max_items_per_run)], [t('Reservas activas'), fmtNumber(data.active_leases)], [t('Versión de la política'), String(policy.version)]]))))
  ]);
}
`;
