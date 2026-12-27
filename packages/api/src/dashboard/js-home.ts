export const JS_HOME = String.raw`
async function viewToday(route, seq) {
  const results = await Promise.all([
    refreshCounts(1500),
    settle(loadRecent(true)),
    canRead() ? settle(api('/api/v1/automation/status')) : Promise.resolve({ ok: false }),
    canRead() ? settle(api('/api/v1/dashboard/sessions' + buildQuery(scoped({ status: 'active', limit: 5 })))) : Promise.resolve({ ok: false }),
    settle(api('/api/v1/health', { lenient: true, quiet401: true }))
  ]);
  if (!isCurrent(seq)) return;
  const overview = state.overview;
  const inbox = state.inbox;
  const recent = results[1].ok ? results[1].value : [];
  const automation = results[2].ok ? results[2].value : null;
  const sessions = results[3].ok ? results[3].value : null;
  const health = results[4].ok ? results[4].value : null;
  if (!overview) throw results[1].error || new Error(t('No se ha podido leer el estado de MemoriuM.'));
  renderNav();
  const totals = overview.totals || {};
  const windows = (overview.activity && overview.activity.windows) || {};
  const waiting = inbox ? inbox.waiting : 0;
  const saved = (windows.last_24h && windows.last_24h.saves) || 0;
  const missing = overview.project && overview.project.missing;

  const headline = missing ? t('No encuentro el proyecto {name}', { name: state.project })
    : !totals.observations ? t('Tu memoria está en blanco')
    : waiting ? tn(waiting, t('Una decisión te espera'), t('{n} decisiones te esperan', { n: fmtNumber(waiting) }))
    : t('Todo al día');
  const lede = missing ? t('Puede que cambiara de nombre. Elige otro proyecto arriba para seguir.')
    : !totals.observations ? t('Guarda la primera memoria o conecta un agente con "memorium setup". Todo se queda en este equipo.')
    : [state.project ? tn(totals.observations, t('Una memoria en {project}.', { project: state.project }), t('{n} memorias en {project}.', { n: fmtNumber(totals.observations), project: state.project }))
        : Number(totals.projects) === 1
          ? tn(totals.observations, t('{n} memoria en un proyecto.', { n: fmtNumber(totals.observations) }), t('{n} memorias en un proyecto.', { n: fmtNumber(totals.observations) }))
          : tn(totals.observations, t('{n} memoria en {m} proyectos.', { n: fmtNumber(totals.observations), m: fmtNumber(totals.projects) }), t('{n} memorias en {m} proyectos.', { n: fmtNumber(totals.observations), m: fmtNumber(totals.projects) })),
      ' ', saved ? tn(saved, t('Una guardada en las últimas 24 horas.'), t('{n} guardadas en las últimas 24 horas.', { n: fmtNumber(saved) })) : t('Nada nuevo en las últimas 24 horas.')];
  const hero = el('header', { class: 'hero' },
    el('div', null, el('h1', { class: 'display', text: headline }), el('p', { class: 'lede' }, lede)),
    el('div', { class: 'page-actions' }, canWrite() ? button(t('Nueva memoria'), function () { observationForm(null); }, { icon: 'plus', kind: waiting ? '' : 'primary' }) : null, waiting ? linkButton(t('Abrir la bandeja'), '#/inbox', 'primary') : null));

  paint(seq, [
    hero,
    recent.length ? spectrum(recent) : null,
    canRead() ? null : block(t('Actividad'), activityChart((overview.activity && overview.activity.series) || [])),
    el('div', { class: 'home' },
      el('div', { class: 'home-main' }, homeWaiting(inbox, overview), recent.length ? homeRecent(recent) : null),
      el('div', { class: 'home-side' }, automation ? homeAutomation(automation) : null, sessions ? homeSessions(sessions) : null)),
    homeHealth(health, overview)
  ]);
}

function homeWaiting(inbox, overview) {
  const notes = [];
  const backup = overview.backup;
  if (backup && !backup.ok && isOwner() && overview.totals.observations) notes.push(notice(backup.exists ? t('Tu última copia de seguridad es de {date}.', { date: fmtDay(backup.created_at) }) : t('Aún no hay ninguna copia de seguridad.'), 'warn', button(t('Crear copia'), openBackup, { small: true })));
  if (!inbox) return notes.length ? block(t('Te espera'), notes) : null;
  const mine = inbox.items.filter(function (item) { return !inbox.enabled || needsYou(item); }).slice(0, 5);
  const agents = inbox.total - inbox.waiting;
  return block(t('Te espera'), [
    notes,
    mine.length ? rows(mine.map(function (item) { return workRow(item, false); })) : el('p', { class: 'quiet', text: t('Nada necesita tu criterio ahora mismo.') }),
    agents > 0 ? el('p', { class: 'quiet' }, tn(agents, t('Hay otra tarea que puede resolver un agente.'), t('Hay otras {n} tareas que puede resolver un agente.', { n: fmtNumber(agents) })), ' ', textLink(t('Verlas'), '#/inbox?group=agent')) : null
  ], inbox.waiting > mine.length ? textLink(t('Ver las {n}', { n: fmtNumber(inbox.waiting) }), '#/inbox') : null);
}
function homeRecent(recent) {
  const latest = recent.slice().sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); }).slice(0, 6);
  return block(t('Lo último que se ha guardado'), rows(latest.map(function (item) { return observationRow(item, '#/observations/' + encodeURIComponent(item.id)); })), textLink(t('Ver todas'), '#/observations'));
}
function homeAutomation(statusData) {
  const policy = statusData.automation || {};
  const recent = (statusData.recent_decisions || []).slice(0, 4);
  const last = (statusData.last_runs || [])[0];
  return block(t('Mientras tanto'), [
    el('p', { class: 'quiet' }, automationSentence(policy, last)),
    recent.length ? el('ol', { class: 'log' }, recent.map(decisionLine)) : null,
    canApprove() && policy.enabled ? el('div', null, busyButton(t('Ejecutar ahora'), function () { return runAutomation(false); }, { small: true })) : null
  ], textLink(t('Automatización'), '#/automation'));
}
function automationSentence(policy, last) {
  if (!policy.enabled) return t('La automatización está apagada: nada se decide sin ti.');
  if (!last) return t('La automatización está activa y aún no ha hecho ninguna pasada.');
  const done = (last.summary && last.summary.counts && last.summary.counts.resolved) || 0;
  return [t('La automatización está activa.'), ' ', done ? tn(done, t('En la última pasada resolvió una tarea,'), t('En la última pasada resolvió {n} tareas,', { n: done })) : t('La última pasada no tuvo nada que resolver,'), ' ', timeNode(last.started_at), '.'];
}
function homeSessions(data) {
  const list = data.sessions || [];
  return block(t('Sesiones abiertas'), list.length ? rows(list.map(function (item) { return sessionRow(item, '#/sessions/' + encodeURIComponent(item.id)); })) : el('p', { class: 'quiet', text: t('Ningún agente tiene una sesión abierta.') }), textLink(t('Ver todas'), '#/sessions'));
}
function homeHealth(health, overview) {
  const broken = health ? (health.checks || []).filter(function (check) { return !check.ok; }) : [];
  const serious = broken.some(function (check) { return check.critical; });
  return el('footer', { class: 'vitals' },
    status(!health ? t('Estado desconocido') : serious ? t('Hay un problema grave') : broken.length ? tn(broken.length, t('Funciona, con un aviso'), t('Funciona, con {n} avisos', { n: broken.length })) : t('Todo funciona'), !health ? 'plain' : serious ? 'bad' : broken.length ? 'hot' : 'good'),
    el('span', { text: overview.local_device_mode ? t('Solo en este equipo') : t('Servidor compartido') }),
    el('span', { text: t('Versión {v}', { v: overview.version }) }),
    textLink(t('Ver estado'), '#/system'));
}
`;
